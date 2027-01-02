import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { createApp } from '../src/server/http.js';
import { startMcpStdioServer } from '../src/mcp/server.js';

function writeMockAcpAgent(filePath) {
  fs.writeFileSync(
    filePath,
    `#!/usr/bin/env node
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const s = line.trim();
  if (!s) return;
  const msg = JSON.parse(s);
  const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');
  if (msg.method === 'initialize') send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
  else if (msg.method === 'session/new') send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'oa-1' } });
  else if (msg.method === 'session/load') send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: msg.params.sessionId } });
  else if (msg.method === 'session/prompt') {
    const t = msg.params?.prompt?.[0]?.text || '';
    send({ jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'agent_message_chunk', content: { text: 'ACP Reply: ' + t } } } });
    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn', usage: { inputTokens: 10, outputTokens: 5 } } });
  }
});
`,
    'utf8',
  );
  fs.chmodSync(filePath, 0o755);
}

test('Phase 3: MCP exposes Resources, Templates, Subscriptions (live notifications), and Prompts while preserving human-only safety', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-phase3-mcp-'));
  const claudeDir = path.join(root, 'claude');
  const projDir = path.join(root, 'demo-proj');
  fs.mkdirSync(path.join(claudeDir, 'projects', '-tmp-demo-proj'), { recursive: true });
  fs.mkdirSync(projDir, { recursive: true });
  const sid = '33333333-1111-4222-8333-444444444444';
  fs.writeFileSync(
    path.join(claudeDir, 'projects', '-tmp-demo-proj', `${sid}.jsonl`),
    [
      { type: 'user', uuid: 'u1', sessionId: sid, cwd: projDir, timestamp: '2027-01-02T00:00:00Z', message: { role: 'user', content: 'Review PR #9' } },
      { type: 'assistant', uuid: 'a1', parentUuid: 'u1', sessionId: sid, cwd: projDir, timestamp: '2027-01-02T00:01:00Z', message: { role: 'assistant', model: 'claude-sonnet-4-5', content: [{ type: 'text', text: 'Reviewed PR #9; looks clean.' }] } },
    ]
      .map((l) => JSON.stringify(l))
      .join('\n') + '\n',
  );

  const app = await createApp({
    dataDir: path.join(root, 'data'),
    claudeDir,
    codexDir: path.join(root, 'codex'),
    agyDir: path.join(root, 'agy'),
    opencodeDir: path.join(root, 'opencode'),
    grokDir: path.join(root, 'grok'),
    port: 0,
    serveWeb: false,
    pollIntervalMs: 0,
    drainIntervalMs: 0,
  });

  try {
    await app.index.scan({ progressive: false });
    const info = await app.listen();

    const rpc = async (method, params = {}) => {
      const res = await fetch(`${info.apiUrl}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      return res.json();
    };

    // 1. initialize advertises resources.subscribe + prompts + tools
    const init = await rpc('initialize');
    assert.equal(init.result.capabilities.resources.subscribe, true);
    assert.ok(init.result.capabilities.prompts);

    // 2. resources/list & resources/templates/list
    const listRes = await rpc('resources/list');
    assert.ok(listRes.result.resources.some((r) => r.uri === 'aichat://sessions'));
    assert.ok(listRes.result.resources.some((r) => r.uri === 'aichat://usage'));
    assert.ok(listRes.result.resources.some((r) => r.uri === 'aichat://adapters'));

    const tplRes = await rpc('resources/templates/list');
    assert.ok(tplRes.result.resourceTemplates.some((t) => t.uriTemplate === 'aichat://sessions/{id}'));
    assert.ok(tplRes.result.resourceTemplates.some((t) => t.uriTemplate === 'aichat://sessions/{id}/messages'));

    // 3. resources/read static & templated URIs
    const readSessions = await rpc('resources/read', { uri: 'aichat://sessions' });
    const sessionsData = JSON.parse(readSessions.result.contents[0].text);
    assert.ok(sessionsData.some((s) => s.id === sid));

    const readMsgs = await rpc('resources/read', { uri: `aichat://sessions/${sid}/messages` });
    const msgsData = JSON.parse(readMsgs.result.contents[0].text);
    assert.equal(msgsData.messages.length, 2);

    // 4. prompts/list & prompts/get
    const promptsList = await rpc('prompts/list');
    assert.ok(promptsList.result.prompts.some((p) => p.name === 'triage_waiting_sessions'));
    const handoff = await rpc('prompts/get', { name: 'session_handoff', arguments: { sessionId: sid } });
    assert.match(handoff.result.messages[0].content.text, /Reviewed PR #9/);

    // 5. stdio resources/subscribe pushes notifications/resources/updated on todo.updated
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const lines = [];
    stdout.on('data', (chunk) => {
      for (const l of chunk.toString('utf8').split('\n')) {
        if (l.trim()) lines.push(JSON.parse(l));
      }
    });
    const rl = startMcpStdioServer({ index: app.index, store: app.store, registry: app.registry }, stdin, stdout);
    stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'resources/subscribe', params: { uri: 'aichat://todos' } }) + '\n');
    await new Promise((r) => setTimeout(r, 40));
    app.store.addTodo({ title: 'Verify MCP resource notification' });
    await new Promise((r) => setTimeout(r, 40));
    rl.close();
    assert.ok(
      lines.some((m) => m.method === 'notifications/resources/updated' && m.params?.uri === 'aichat://todos'),
      'Expected MCP resources/updated notification for subscribed URI',
    );
  } finally {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Phase 3: OpenAI /v1 gateway is disabled by default and works cleanly (JSON + SSE stream) when opted in via openaiCompat', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-phase3-openai-'));
  const dataDir = path.join(root, 'data');
  const adaptersDir = path.join(dataDir, 'adapters');
  const projDir = path.join(root, 'repo');
  const mockAcp = path.join(root, 'mock-acp.mjs');
  fs.mkdirSync(adaptersDir, { recursive: true });
  fs.mkdirSync(projDir, { recursive: true });
  writeMockAcpAgent(mockAcp);
  fs.writeFileSync(
    path.join(adaptersDir, 'mock-acp.json'),
    JSON.stringify({ id: 'mock-acp', displayName: 'Mock ACP', protocol: 'acp', cliBinary: process.execPath, acpArgs: [mockAcp] }),
  );

  // 1. Default app has openaiCompat disabled -> /v1/models returns 404 with clear opt-in code
  const disabledApp = await createApp({
    dataDir: path.join(root, 'data-off'),
    claudeDir: path.join(root, 'claude'),
    codexDir: path.join(root, 'codex'),
    agyDir: path.join(root, 'agy'),
    opencodeDir: path.join(root, 'opencode'),
    grokDir: path.join(root, 'grok'),
    port: 0,
    serveWeb: false,
    pollIntervalMs: 0,
    drainIntervalMs: 0,
  });
  try {
    const infoOff = await disabledApp.listen();
    const resOff = await fetch(`${infoOff.apiUrl}/v1/models`);
    assert.equal(resOff.status, 404);
    const bodyOff = await resOff.json();
    assert.equal(bodyOff.code, 'OPENAI_COMPAT_DISABLED');
  } finally {
    await disabledApp.close();
  }

  // 2. Opt-in app (`openaiCompat: true`) serves /v1/models and /v1/chat/completions (JSON + SSE stream)
  const app = await createApp({
    dataDir,
    claudeDir: path.join(root, 'claude'),
    codexDir: path.join(root, 'codex'),
    agyDir: path.join(root, 'agy'),
    opencodeDir: path.join(root, 'opencode'),
    grokDir: path.join(root, 'grok'),
    openaiCompat: true,
    port: 0,
    serveWeb: false,
    pollIntervalMs: 0,
    drainIntervalMs: 0,
  });
  try {
    await app.index.scan({ progressive: false });
    const info = await app.listen();

    // Capabilities advertises openaiCompat: true
    const capRes = await fetch(`${info.apiUrl}/api/v1/capabilities`);
    const cap = await capRes.json();
    assert.equal(cap.features.openaiCompat, true);
    assert.equal(cap.features.mcpResources, true);

    // GET /v1/models lists agent:mock-acp
    const modelsRes = await fetch(`${info.apiUrl}/v1/models`);
    assert.equal(modelsRes.status, 200);
    const modelsBody = await modelsRes.json();
    assert.equal(modelsBody.object, 'list');
    assert.ok(modelsBody.data.some((m) => m.id === 'agent:mock-acp'));

    // POST /v1/chat/completions (non-streaming)
    const compRes = await fetch(`${info.apiUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'agent:mock-acp',
        cwd: projDir,
        messages: [{ role: 'user', content: 'Hello via OpenAI /v1' }],
      }),
    });
    assert.equal(compRes.status, 200);
    const comp = await compRes.json();
    assert.equal(comp.object, 'chat.completion');
    assert.equal(comp.choices[0].message.content, 'ACP Reply: Hello via OpenAI /v1');
    assert.ok(comp.ai_chat_session_id?.startsWith('mock-acp:'));

    // POST /v1/chat/completions (stream: true) targeting existing session:<id>
    const streamRes = await fetch(`${info.apiUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: `session:${comp.ai_chat_session_id}`,
        stream: true,
        messages: [{ role: 'user', content: 'Follow-up stream' }],
      }),
    });
    assert.equal(streamRes.status, 200);
    const sseText = await streamRes.text();
    assert.match(sseText, /chat\.completion\.chunk/);
    assert.match(sseText, /ACP Reply: Follow-up stream/);
    assert.match(sseText, /data: \[DONE\]/);
  } finally {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
