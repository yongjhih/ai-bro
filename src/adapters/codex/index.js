import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { BaseAdapter } from '../interface.js';
import { resolveCliBinary, resolveSafeCwd } from '../../services/cli-spawn.js';

function walkJsonl(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walkJsonl(full, out);
    else if (e.isFile() && e.name.endsWith('.jsonl')) out.push(full);
  }
  return out;
}

function safeJson(line) {
  if (!line || line[0] !== '{') return null;
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

function extractSessionIdFromName(filePath) {
  const base = path.basename(filePath, '.jsonl');
  const uuidMatch = base.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i);
  return uuidMatch ? `codex:${uuidMatch[1]}` : `codex:${base}`;
}

/**
 * Read-only adapter for OpenAI Codex CLI sessions (~/.codex/sessions).
 * Never mutates ~/.codex directly; replies use `codex exec resume`.
 */
export class CodexAdapter extends BaseAdapter {
  constructor(config = {}) {
    super('codex', 'Codex');
    this.codexDir = path.resolve(
      config.codexDir || process.env.AI_CHAT_CODEX_HOME || path.join(os.homedir(), '.codex'),
    );
    this.sessionsDir = path.join(this.codexDir, 'sessions');
  }

  getWatchPaths() {
    return fs.existsSync(this.sessionsDir) ? [this.sessionsDir] : [];
  }

  async listSessionFiles() {
    const files = walkJsonl(this.sessionsDir);
    const descriptors = [];
    for (const filePath of files) {
      try {
        const stat = await fs.promises.stat(filePath);
        descriptors.push({
          adapterId: this.id,
          sessionId: extractSessionIdFromName(filePath),
          filePath,
          size: stat.size,
          mtimeMs: stat.mtimeMs,
        });
      } catch {
        // ignore transient file
      }
    }
    descriptors.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return descriptors;
  }

  async _parseFile(filePath, { full = false } = {}) {
    let rawId = null;
    let parentSessionId = null;
    let cwd = null;
    let gitBranch = null;
    let model = null;
    let approvalMode = 'default';
    let firstPrompt = null;
    let lastPreview = '';
    let startedAt = null;
    let lastActivityAt = null;
    let lastConversationAt = null;
    let lastEventRole = null;
    let inputTokens = 0;
    let outputTokens = 0;
    let cacheReadTokens = 0;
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
      if (obj.timestamp) {
        if (!startedAt) startedAt = obj.timestamp;
        lastActivityAt = obj.timestamp;
      }

      if (obj.type === 'session_meta' && obj.payload) {
        rawId = obj.payload.id || rawId;
        cwd = obj.payload.cwd || cwd;
        gitBranch = obj.payload.git?.branch || gitBranch;
        model = obj.payload.model || model;
        const parentRaw =
          obj.payload.parent_thread_id ||
          obj.payload.source?.subagent?.thread_spawn?.parent_thread_id ||
          null;
        if (parentRaw) parentSessionId = `codex:${parentRaw}`;
      } else if (obj.type === 'turn_context' && obj.payload) {
        cwd = obj.payload.cwd || cwd;
        model = obj.payload.model || model;
        approvalMode = obj.payload.approval_policy || approvalMode;
      } else if (obj.type === 'event_msg' && obj.payload) {
        const pt = obj.payload.type;
        if (pt === 'user_message') {
          const text = String(obj.payload.message || obj.payload.text || '').trim();
          if (text) {
            if (!firstPrompt) firstPrompt = text;
            lastPreview = text.slice(0, 140);
            lastEventRole = 'user';
            if (obj.timestamp) lastConversationAt = obj.timestamp;
            if (full) {
              messages.push({
                id: `cx-u-${idx}`,
                parentId: null,
                role: 'user',
                side: 'right',
                timestamp: obj.timestamp || null,
                text,
                blocks: [{ type: 'text', text }],
              });
              timeline.push({
                id: `cx-tl-${idx}`,
                type: 'user_message',
                timestamp: obj.timestamp || null,
                summary: text.slice(0, 100),
              });
            }
          }
        } else if (pt === 'agent_message') {
          const text = String(obj.payload.message || obj.payload.text || '').trim();
          if (text) {
            lastPreview = text.slice(0, 140);
            lastEventRole = 'assistant';
            if (obj.timestamp) lastConversationAt = obj.timestamp;
            if (full) {
              messages.push({
                id: `cx-a-${idx}`,
                parentId: null,
                role: 'assistant',
                side: 'left',
                timestamp: obj.timestamp || null,
                text,
                blocks: [{ type: 'text', text }],
                model,
              });
            }
          }
        } else if (pt === 'token_count' && obj.payload.info?.total_token_usage) {
          const u = obj.payload.info.total_token_usage;
          inputTokens = Number(u.input_tokens || inputTokens);
          outputTokens = Number(u.output_tokens || outputTokens);
          cacheReadTokens = Number(u.cached_input_tokens || cacheReadTokens);
        }
      }
    }

    return {
      rawId,
      parentSessionId,
      cwd,
      gitBranch,
      model,
      approvalMode,
      firstPrompt,
      lastPreview,
      startedAt,
      lastActivityAt: lastConversationAt || lastActivityAt,
      lastEventRole,
      messages,
      timeline,
      usage: {
        inputTokens,
        outputTokens,
        cacheReadTokens,
        cacheCreationTokens: 0,
        totalTokens: inputTokens + outputTokens + cacheReadTokens,
        costUSD: 0,
        byModel: model
          ? [
              {
                model,
                inputTokens,
                outputTokens,
                cacheReadTokens,
                cacheCreationTokens: 0,
                costUSD: 0,
              },
            ]
          : [],
      },
    };
  }

  async readSessionSummary(descriptor) {
    const parsed = await this._parseFile(descriptor.filePath, { full: false });
    const projectPath = parsed.cwd || this.codexDir;
    const projectName = path.basename(projectPath.replace(/\/+$/, '')) || 'codex';
    return {
      sessionId: descriptor.sessionId,
      parentSessionId: parsed.parentSessionId || null,
      isSubagent: Boolean(parsed.parentSessionId),
      rawSessionId: parsed.rawId,
      adapterId: this.id,
      filePath: descriptor.filePath,
      size: descriptor.size,
      mtimeMs: descriptor.mtimeMs,
      projectId: projectPath,
      projectPath,
      projectName,
      gitBranch: parsed.gitBranch,
      defaultTitle: (parsed.firstPrompt || descriptor.sessionId).replace(/\s+/g, ' ').slice(0, 80),
      lastPreview: parsed.lastPreview,
      startedAt: parsed.startedAt || new Date(descriptor.mtimeMs).toISOString(),
      lastActivityAt: parsed.lastActivityAt || new Date(descriptor.mtimeMs).toISOString(),
      model: parsed.model || 'codex',
      permissionMode: parsed.approvalMode,
      usage: parsed.usage,
      lastEventRole: parsed.lastEventRole,
      pendingTools: [],
      pendingChoice: null,
    };
  }

  async readSessionDetail(descriptor) {
    return this._parseFile(descriptor.filePath, { full: true });
  }

  classifyState(summary) {
    const ageMs = Date.now() - (summary.mtimeMs || 0);
    if (ageMs < 15_000 && summary.lastEventRole === 'user') {
      return { attention: 'running', pendingPrompt: null, reason: 'Codex turn active' };
    }
    if (summary.lastEventRole === 'assistant' && /[?？]\s*$/.test(summary.lastPreview || '')) {
      return {
        attention: 'needs_input',
        pendingPrompt: { kind: 'reply', question: summary.lastPreview },
        reason: 'Codex ended with a question',
      };
    }
    return { attention: 'ended', pendingPrompt: null, reason: 'Codex session recorded' };
  }

  detectBilling() {
    if (process.env.OPENAI_BASE_URL) {
      return { mode: 'gateway', provider: process.env.OPENAI_BASE_URL, detail: 'OpenAI Gateway', includedInPlan: false };
    }
    if (process.env.OPENAI_API_KEY) {
      return { mode: 'api_key', provider: 'openai-api', detail: 'OpenAI API Key', includedInPlan: false };
    }
    return { mode: 'subscription', provider: 'chatgpt-codex', detail: 'ChatGPT / Codex Plan', includedInPlan: true };
  }

  async deliverMessage(session, item) {
    const rawId = session.id.replace(/^codex:/, '');
    const cwd = resolveSafeCwd(session.projectPath);
    const bin = resolveCliBinary('codex');
    return new Promise((resolve) => {
      const child = spawn(bin, ['exec', 'resume', rawId, item.text], {
        cwd,
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: process.platform === 'win32',
      });
      let stderr = '';
      child.stderr?.on('data', (c) => (stderr += c.toString('utf8')));
      child.on('error', (err) => resolve({ ok: false, error: `Codex CLI unavailable: ${err.message}` }));
      child.on('close', (code) => {
        if (code === 0) {
          resolve({ ok: true, status: 'read_by_ai', deliveryMethod: 'headless', wokeIn: 'headless_delivery' });
        } else {
          resolve({ ok: false, error: stderr.trim().slice(0, 400) || `codex exited with ${code}` });
        }
      });
    });
  }
}
