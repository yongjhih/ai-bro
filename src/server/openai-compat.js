import crypto from 'node:crypto';
import { resolveSafeCwd } from '../services/cli-spawn.js';

function extractLastUserText(messages = []) {
  if (!Array.isArray(messages)) return '';
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!m || m.role !== 'user') continue;
    if (typeof m.content === 'string') return m.content.trim();
    if (Array.isArray(m.content)) {
      return m.content
        .map((p) => (typeof p === 'string' ? p : p?.text || ''))
        .filter(Boolean)
        .join('\n')
        .trim();
    }
  }
  return '';
}

export function buildOpenAiModelsList({ index, registry }) {
  const created = Math.floor(Date.now() / 1000);
  const models = [];

  for (const adapter of registry.list()) {
    models.push({
      id: `agent:${adapter.id}`,
      object: 'model',
      created,
      owned_by: 'ai-chat',
      metadata: {
        kind: 'adapter',
        adapterId: adapter.id,
        displayName: adapter.displayName,
      },
    });
  }

  for (const s of index.listSessions()) {
    const ts = s.startedAt ? Math.floor(Date.parse(s.startedAt) / 1000) : created;
    models.push({
      id: `session:${s.id}`,
      object: 'model',
      created: Number.isFinite(ts) ? ts : created,
      owned_by: s.adapterId,
      metadata: {
        kind: 'session',
        sessionId: s.id,
        title: s.title,
        projectName: s.projectName,
        attention: s.attention,
      },
    });
  }

  return { object: 'list', data: models };
}

/**
 * Handles opt-in OpenAI-compatible `/v1/models` and `/v1/chat/completions` requests
 * without altering or degrading ai-chat's native Messenger API or Web UI/UX.
 */
export async function handleOpenAiCompatRequest({
  pathname,
  method,
  req,
  res,
  corsHeaders,
  readJsonBody,
  sendJson,
  index,
  registry,
  deliveryQueue,
  store,
}) {
  if (pathname === '/v1/models' && method === 'GET') {
    return sendJson(res, 200, buildOpenAiModelsList({ index, registry }), corsHeaders);
  }

  if (pathname === '/v1/chat/completions' && method === 'POST') {
    const body = await readJsonBody(req);
    const model = String(body.model || '').trim();
    const prompt = extractLastUserText(body.messages);
    const stream = Boolean(body.stream);

    if (!model) {
      return sendJson(
        res,
        400,
        { error: { message: 'model is required (use "session:<id>" or "agent:<adapterId>")', type: 'invalid_request_error' } },
        corsHeaders,
      );
    }
    if (!prompt) {
      return sendJson(
        res,
        400,
        { error: { message: 'messages must include at least one non-empty user message', type: 'invalid_request_error' } },
        corsHeaders,
      );
    }

    let replyText = '';
    let sessionId = null;
    let usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };

    if (model.startsWith('session:')) {
      sessionId = model.slice('session:'.length);
      const before = await index.getSessionDetail(sessionId);
      if (!before) {
        return sendJson(
          res,
          404,
          { error: { message: `Session not found: ${sessionId}`, type: 'invalid_request_error' } },
          corsHeaders,
        );
      }
      const prevCount = before.messages.length;
      const delivered = await deliveryQueue.sendMessage(sessionId, { text: prompt, kind: 'reply' });
      if (!delivered.ok) {
        return sendJson(
          res,
          502,
          { error: { message: delivered.error || 'Delivery failed', type: 'server_error' } },
          corsHeaders,
        );
      }
      await index.scan({ progressive: false }).catch(() => {});
      const after = await index.getSessionDetail(sessionId);
      const newAssistant = after?.messages
        ?.slice(prevCount)
        .reverse()
        .find((m) => m.role === 'assistant' && m.text?.trim());
      replyText =
        newAssistant?.text ||
        (delivered.item?.delivery === 'queued'
          ? `[ai-chat] Queued message for session ${sessionId} (delivery: queued).`
          : `[ai-chat] Delivered message to session ${sessionId} (delivery: ${delivered.item?.delivery || 'delivered'}).`);
    } else if (model.startsWith('agent:')) {
      const adapterId = model.slice('agent:'.length);
      const adapter = registry.get(adapterId);
      if (!adapter) {
        return sendJson(
          res,
          404,
          { error: { message: `Adapter not found: ${adapterId}`, type: 'invalid_request_error' } },
          corsHeaders,
        );
      }
      const settings = store.getSettings();
      const cwd = resolveSafeCwd(body.cwd, settings.defaultWorkdirPath, settings.lastUsedWorkdir);
      if (typeof adapter.startNewSession === 'function') {
        const started = await adapter.startNewSession({
          projectPath: cwd,
          prompt,
          model: body.agent_model || null,
        });
        if (!started.ok) {
          return sendJson(
            res,
            502,
            { error: { message: started.error || 'Agent execution failed', type: 'server_error' } },
            corsHeaders,
          );
        }
        sessionId = started.sessionId || null;
        replyText = started.text || `[ai-chat] Started ${adapterId} session ${sessionId || ''}`.trim();
        if (started.usage) {
          const pt = Number(started.usage.inputTokens || started.usage.input_tokens || 0);
          const ct = Number(started.usage.outputTokens || started.usage.output_tokens || 0);
          usage = { prompt_tokens: pt, completion_tokens: ct, total_tokens: pt + ct };
        }
        await index.scan({ progressive: false }).catch(() => {});
      } else {
        return sendJson(
          res,
          400,
          {
            error: {
              message: `Adapter "${adapterId}" does not support synchronous /v1/chat/completions directly; target an existing "session:<id>" or use an ACP adapter.`,
              type: 'invalid_request_error',
            },
          },
          corsHeaders,
        );
      }
    } else {
      return sendJson(
        res,
        400,
        {
          error: {
            message: `Unsupported model "${model}". Expected "session:<id>" or "agent:<adapterId>".`,
            type: 'invalid_request_error',
          },
        },
        corsHeaders,
      );
    }

    const completionId = `chatcmpl-${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`;
    const created = Math.floor(Date.now() / 1000);

    if (stream) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        ...corsHeaders,
      });
      const chunk1 = {
        id: completionId,
        object: 'chat.completion.chunk',
        created,
        model,
        choices: [{ index: 0, delta: { role: 'assistant', content: replyText }, finish_reason: null }],
      };
      const chunk2 = {
        id: completionId,
        object: 'chat.completion.chunk',
        created,
        model,
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
      };
      res.write(`data: ${JSON.stringify(chunk1)}\n\n`);
      res.write(`data: ${JSON.stringify(chunk2)}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }

    return sendJson(
      res,
      200,
      {
        id: completionId,
        object: 'chat.completion',
        created,
        model,
        ...(sessionId ? { ai_chat_session_id: sessionId } : {}),
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: replyText },
            finish_reason: 'stop',
          },
        ],
        usage,
      },
      corsHeaders,
    );
  }

  return sendJson(
    res,
    404,
    { error: { message: `Unknown OpenAI-compatible route: ${method} ${pathname}`, type: 'invalid_request_error' } },
    corsHeaders,
  );
}
