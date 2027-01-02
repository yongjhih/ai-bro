import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { BaseAdapter } from '../interface.js';
import { splitAgySystemMessages } from '../../services/terminal-output.js';
import {
  deliverAgyMessage,
  focusAgyTerminal,
  hibernateAgySession,
  inspectAgyRuntimes,
  wakeAgySession,
} from './runtime.js';

function safeJson(line) {
  if (!line || line[0] !== '{') return null;
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

/**
 * Read-only adapter for Antigravity (`agy`) conversations stored in
 * ~/.gemini/antigravity-cli/brain/<conversationId>/.system_generated/logs/transcript_full.jsonl
 */
export class AgyAdapter extends BaseAdapter {
  constructor(config = {}) {
    super('agy', 'Antigravity (agy)');
    this.brainDir = path.resolve(
      config.agyBrainDir ||
        process.env.AI_CHAT_AGY_HOME ||
        path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain'),
    );
  }

  getWatchPaths() {
    return fs.existsSync(this.brainDir) ? [this.brainDir] : [];
  }

  async listSessionFiles() {
    const descriptors = [];
    if (!fs.existsSync(this.brainDir)) return descriptors;

    let dirs;
    try {
      dirs = await fs.promises.readdir(this.brainDir, { withFileTypes: true });
    } catch {
      return descriptors;
    }

    for (const d of dirs) {
      if (!d.isDirectory() || d.name.startsWith('.')) continue;
      const transcriptPath = path.join(
        this.brainDir,
        d.name,
        '.system_generated',
        'logs',
        'transcript_full.jsonl',
      );
      try {
        const stat = await fs.promises.stat(transcriptPath);
        descriptors.push({
          adapterId: this.id,
          sessionId: `agy:${d.name}`,
          conversationId: d.name,
          filePath: transcriptPath,
          size: stat.size,
          mtimeMs: stat.mtimeMs,
        });
      } catch {
        // no transcript file yet
      }
    }

    descriptors.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return descriptors;
  }

  async _parseTranscript(filePath, { full = false } = {}) {
    let firstPrompt = null;
    let lastPreview = '';
    let startedAt = null;
    let lastActivityAt = null;
    let lastConversationAt = null;
    let lastRole = null;
    let lastStatus = null;
    let lastEventHasToolCalls = false;
    let workspaceHint = null;
    let parentSessionId = null;
    let inputTokens = 0;
    let outputTokens = 0;
    let cacheReadTokens = 0;
    let model = 'antigravity';
    const messages = [];
    const timeline = [];

    const rl = readline.createInterface({
      input: fs.createReadStream(filePath, { encoding: 'utf8' }),
      crlfDelay: Infinity,
    });
    let idx = 0;

    for await (const line of rl) {
      idx += 1;
      const obj = safeJson(line);
      if (!obj) continue;
      const ts = obj.created_at || null;
      if (ts) {
        if (!startedAt) startedAt = ts;
        lastActivityAt = ts;
      }
      lastStatus = obj.status || lastStatus;

      // Detect subagent parent from the opening SYSTEM_MESSAGE (`sender=<parentUuid>`)
      if (
        !parentSessionId &&
        idx <= 3 &&
        (obj.source === 'SYSTEM' || obj.type === 'SYSTEM_MESSAGE') &&
        typeof obj.content === 'string'
      ) {
        const senderMatch = obj.content.match(/sender=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\s|$)/i);
        if (senderMatch) {
          parentSessionId = `agy:${senderMatch[1]}`;
          const contentMatch = obj.content.match(/content=([^\n]+)/);
          if (contentMatch && !firstPrompt) {
            firstPrompt = contentMatch[1].trim();
          }
          const wsMatch = obj.content.match(/(\/Users\/[^/\s]+\/works\/[^/\s.,;:'"]+)/);
          if (wsMatch && !workspaceHint) {
            workspaceHint = wsMatch[1];
          }
        }
      }

      if (obj.source === 'USER_EXPLICIT' || obj.type === 'USER_INPUT') {
        const text = String(obj.content || '')
          .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '')
          .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, '')
          .replace(/<\/?USER_REQUEST>/gi, '')
          .trim();
        if (!text) continue;
        if (!firstPrompt) firstPrompt = text;
        lastPreview = text.slice(0, 140);
        lastRole = 'user';
        lastEventHasToolCalls = false;
        if (ts) lastConversationAt = ts;
        if (full) {
          messages.push({
            id: `agy-u-${obj.step_index ?? idx}`,
            parentId: null,
            role: 'user',
            side: 'right',
            timestamp: ts,
            text,
            blocks: [{ type: 'text', text }],
          });
          timeline.push({
            id: `agy-tl-${idx}`,
            type: 'user_message',
            timestamp: ts,
            summary: text.slice(0, 100),
          });
        }
      } else if (obj.source === 'MODEL' && obj.type === 'PLANNER_RESPONSE') {
        if (obj.model) model = obj.model;
        inputTokens += Number(obj.input_tokens || 0);
        outputTokens += Number(obj.output_tokens || 0);
        cacheReadTokens += Number(obj.cache_read_tokens || 0);

        const { visibleText: text, systemBlocks } = splitAgySystemMessages(obj.content || '');
        const blocks = [];
        if (text) blocks.push({ type: 'text', text });
        if (obj.thinking) blocks.push({ type: 'thinking', text: String(obj.thinking) });
        if (Array.isArray(obj.tool_calls)) {
          for (const tc of obj.tool_calls) {
            if (!workspaceHint && typeof tc.args?.Path === 'string') {
              const m = tc.args.Path.match(/^(\/Users\/[^/]+\/works\/[^/]+)/);
              if (m) workspaceHint = m[1];
            }
            blocks.push({
              type: 'tool_use',
              id: null,
              name: tc.name || 'tool',
              input: tc.args || {},
            });
          }
        }
        for (const sb of systemBlocks) {
          blocks.push(sb);
        }
        if (text) {
          lastPreview = text.slice(0, 140);
          lastRole = 'assistant';
          if (ts) lastConversationAt = ts;
        }
        lastEventHasToolCalls = Array.isArray(obj.tool_calls) && obj.tool_calls.length > 0;
        if (full && (text || blocks.length > 0)) {
          messages.push({
            id: `agy-a-${obj.step_index ?? idx}`,
            parentId: null,
            role: 'assistant',
            side: 'left',
            timestamp: ts,
            text,
            blocks,
            model,
          });
        }
      }
    }

    return {
      firstPrompt,
      lastPreview,
      startedAt,
      lastActivityAt: lastConversationAt || lastActivityAt,
      lastRole,
      lastStatus,
      lastEventHasToolCalls,
      workspaceHint,
      parentSessionId,
      model,
      usage: {
        inputTokens,
        outputTokens,
        cacheReadTokens,
        cacheCreationTokens: 0,
        totalTokens: inputTokens + outputTokens + cacheReadTokens,
        costUSD: 0,
        byModel:
          inputTokens + outputTokens > 0
            ? [{ model, inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens: 0, costUSD: 0 }]
            : [],
      },
      messages,
      timeline,
    };
  }

  async readSessionSummary(descriptor) {
    const parsed = await this._parseTranscript(descriptor.filePath, { full: false });
    const projectPath = parsed.workspaceHint || 'antigravity';
    const projectName = parsed.workspaceHint ? path.basename(parsed.workspaceHint) : 'Antigravity';
    return {
      sessionId: descriptor.sessionId,
      parentSessionId: parsed.parentSessionId,
      isSubagent: Boolean(parsed.parentSessionId),
      adapterId: this.id,
      filePath: descriptor.filePath,
      size: descriptor.size,
      mtimeMs: descriptor.mtimeMs,
      projectId: projectPath,
      projectPath,
      projectName,
      gitBranch: null,
      defaultTitle: (parsed.firstPrompt || descriptor.conversationId).replace(/\s+/g, ' ').slice(0, 80),
      lastPreview: parsed.lastPreview,
      startedAt: parsed.startedAt || new Date(descriptor.mtimeMs).toISOString(),
      lastActivityAt: parsed.lastActivityAt || new Date(descriptor.mtimeMs).toISOString(),
      model: parsed.model,
      permissionMode: 'default',
      usage: parsed.usage,
      lastEventRole: parsed.lastRole,
      lastStatus: parsed.lastStatus,
      lastEventHasToolCalls: parsed.lastEventHasToolCalls,
      pendingTools: [],
      pendingChoice: null,
    };
  }

  async readSessionDetail(descriptor) {
    const parsed = await this._parseTranscript(descriptor.filePath, { full: true });
    return {
      cwd: parsed.workspaceHint,
      gitBranch: null,
      permissionMode: 'default',
      model: parsed.model,
      messages: parsed.messages,
      timeline: parsed.timeline,
      pendingTools: [],
      pendingChoice: null,
      usage: parsed.usage,
    };
  }

  classifyState(summary) {
    const ageMs = Date.now() - (summary.mtimeMs || 0);
    if (
      (ageMs < 90_000 && summary.lastEventHasToolCalls) ||
      (ageMs < 20_000 && (summary.lastStatus === 'RUNNING' || summary.lastEventRole === 'user'))
    ) {
      return { attention: 'running', pendingPrompt: null, reason: 'Antigravity turn active' };
    }
    if (summary.lastEventRole === 'assistant' && /[?？]\s*$/.test(summary.lastPreview || '')) {
      return {
        attention: 'needs_input',
        pendingPrompt: { kind: 'reply', question: summary.lastPreview },
        reason: 'Antigravity ended with a question',
      };
    }
    return { attention: 'idle', pendingPrompt: null, reason: 'Antigravity conversation ready' };
  }

  async inspectRuntimes() {
    return inspectAgyRuntimes({ brainDir: this.brainDir });
  }

  async deliverMessage(session, queueItem, hooks = {}) {
    return deliverAgyMessage({
      session,
      item: queueItem,
      onBackgroundComplete: hooks.onBackgroundComplete || null,
      onBackgroundFailure: hooks.onBackgroundFailure || null,
    });
  }

  async controlSession(session, action) {
    if (action.type === 'hibernate') {
      return hibernateAgySession({
        session,
        closeTerminal: action.closeTerminal !== false,
        store: action.store,
      });
    }
    if (action.type === 'wake') {
      return wakeAgySession({ session, store: action.store });
    }
    if (action.type === 'jump_to_terminal' || action.type === 'focus_iterm') {
      return focusAgyTerminal({ session });
    }
    if (action.type === 'interrupt') {
      const pid = Number(session.runtime?.pid);
      if (Number.isInteger(pid) && pid > 1 && pid !== process.pid) {
        try {
          process.kill(pid, 'SIGINT');
          return { ok: true, data: { interrupted: true, pid } };
        } catch (err) {
          return { ok: false, error: `Failed to interrupt agy process: ${err.message}` };
        }
      }
      return { ok: false, error: 'No live agy process PID found to interrupt.' };
    }
    if (action.type === 'switch_model' && action.model) {
      action.store?.updateSessionMeta(session.id, { modelOverride: String(action.model) });
      return { ok: true, data: { model: action.model, appliesOnNextTurn: true } };
    }
    if (action.type === 'switch_mode' && action.mode) {
      action.store?.updateSessionMeta(session.id, { permissionModeOverride: String(action.mode) });
      return { ok: true, data: { mode: action.mode, appliesOnNextTurn: true } };
    }
    return { ok: false, error: `Unsupported action "${action.type}" for adapter "agy"` };
  }

  detectBilling() {
    return { mode: 'subscription', provider: 'google-antigravity', detail: 'Google Antigravity', includedInPlan: true };
  }
}
