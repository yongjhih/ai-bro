import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { BaseAdapter } from './interface.js';
import { resolveCliBinary, resolveSafeCwd } from '../services/cli-spawn.js';
import { shellQuote } from '../services/terminal-launcher.js';

function expandHome(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') return '';
  if (rawPath === '~') return os.homedir();
  if (rawPath.startsWith('~/') || rawPath.startsWith('~\\')) {
    return path.join(os.homedir(), rawPath.slice(2));
  }
  return rawPath;
}

function interpolateTemplate(template, vars) {
  return String(template).replace(/\{(prompt|model|mode|sessionId|cwd)\}/g, (_, key) =>
    vars[key] !== undefined && vars[key] !== null ? String(vars[key]) : '',
  );
}

function interpolateArgs(argTemplates, vars) {
  const out = [];
  for (const tpl of argTemplates || []) {
    const raw = String(tpl);
    // Drop optional placeholder args when the referenced variable is empty
    const singlePlaceholder = raw.match(/^\{(prompt|model|mode|sessionId|cwd)\}$/);
    if (singlePlaceholder && !vars[singlePlaceholder[1]]) continue;
    out.push(interpolateTemplate(raw, vars));
  }
  return out;
}

function extractTextFromContent(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object') {
          if (typeof part.text === 'string') return part.text;
          if (typeof part.content === 'string') return part.content;
        }
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }
  if (content && typeof content === 'object' && typeof content.text === 'string') {
    return content.text;
  }
  return '';
}

function parseGenericTranscriptFile(filePath, adapterId) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const trimmed = raw.trim();
  if (!trimmed) return { messages: [], cwd: '', model: null, gitBranch: null, usage: null };

  let records = [];
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.json') {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        records = parsed;
      } else if (parsed && typeof parsed === 'object') {
        if (Array.isArray(parsed.messages)) {
          records = [parsed, ...parsed.messages];
        } else {
          records = [parsed];
        }
      }
    } catch {
      records = [];
    }
  } else {
    for (const line of trimmed.split('\n')) {
      const s = line.trim();
      if (!s) continue;
      try {
        records.push(JSON.parse(s));
      } catch {
        // skip malformed lines
      }
    }
  }

  let cwd = '';
  let model = null;
  let gitBranch = null;
  let inputTokens = 0;
  let outputTokens = 0;
  const messages = [];

  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    if (!rec || typeof rec !== 'object') continue;
    if (!cwd && typeof rec.cwd === 'string' && rec.cwd.trim()) cwd = rec.cwd.trim();
    if (!cwd && typeof rec.projectPath === 'string' && rec.projectPath.trim()) {
      cwd = rec.projectPath.trim();
    }
    if (!gitBranch && typeof rec.gitBranch === 'string') gitBranch = rec.gitBranch;
    if (typeof rec.model === 'string' && rec.model.trim()) model = rec.model.trim();
    if (rec.message && typeof rec.message.model === 'string' && rec.message.model.trim()) {
      model = rec.message.model.trim();
    }
    const usageObj = rec.usage || rec.message?.usage;
    if (usageObj && typeof usageObj === 'object') {
      inputTokens += Number(usageObj.input_tokens || usageObj.inputTokens || usageObj.prompt_tokens || 0);
      outputTokens += Number(usageObj.output_tokens || usageObj.outputTokens || usageObj.completion_tokens || 0);
    }

    const msgObj = rec.message && typeof rec.message === 'object' ? rec.message : rec;
    const rawRole = String(msgObj.role || rec.role || rec.type || '').toLowerCase();
    const isUser = rawRole === 'user' || rawRole === 'human';
    const isAssistant = rawRole === 'assistant' || rawRole === 'model' || rawRole === 'ai';
    if (!isUser && !isAssistant) continue;

    const text = extractTextFromContent(msgObj.content ?? msgObj.text ?? rec.text ?? '').trim();
    if (!text) continue;
    const timestamp =
      typeof rec.timestamp === 'string'
        ? rec.timestamp
        : typeof rec.createdAt === 'string'
          ? rec.createdAt
          : typeof rec.created_at === 'string'
            ? rec.created_at
            : null;
    messages.push({
      id: String(rec.id || rec.uuid || `${adapterId}-m-${i}`),
      parentId: rec.parentUuid || rec.parentId || null,
      role: isUser ? 'user' : 'assistant',
      side: isUser ? 'right' : 'left',
      timestamp,
      text,
      blocks: [{ type: 'text', text }],
      model: isAssistant ? model || adapterId : null,
      costUSD: 0,
      isError: false,
    });
  }

  return {
    messages,
    cwd,
    model,
    gitBranch,
    usage: {
      inputTokens,
      outputTokens,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      totalTokens: inputTokens + outputTokens,
      costUSD: 0,
    },
  };
}

/**
 * Reusable, zero-boilerplate declarative CLI adapter.
 *
 * Allows plugging in any new AI coding CLI agent (e.g. `grok`, `gemini`, `aider`,
 * `goose`, `qwen-code`) via either a 15-line JSON descriptor in `~/.ai-chat/adapters/*.json`
 * or a lightweight JS preset — strictly read-only on the tool's transcript directory.
 */
export class GenericCliAdapter extends BaseAdapter {
  constructor(spec = {}) {
    const id = String(spec.id || '').trim();
    if (!id || !/^[a-z0-9][a-z0-9_-]{0,31}$/i.test(id)) {
      throw new Error(`Invalid adapter id "${id}" (expected alphanumeric/dash/underscore)`);
    }
    const displayName = String(spec.displayName || id).trim();
    super(id, displayName);

    this.cliBinary = String(spec.cliBinary || id).trim();
    this.source = spec.source || 'json';
    const envDir = spec.transcriptsEnvVar ? process.env[spec.transcriptsEnvVar] : '';
    const rawDir = envDir || spec.transcriptsDir || '';
    this.transcriptsDir = rawDir ? path.resolve(expandHome(rawDir)) : '';
    this.transcriptFormat = spec.transcriptFormat === 'json' ? 'json' : 'jsonl';
    this.modelFlag = spec.modelFlag === undefined ? '--model' : String(spec.modelFlag);
    this.modeFlag = spec.modeFlag ? String(spec.modeFlag) : '';
    this.terminalArgs = Array.isArray(spec.terminalArgs) ? spec.terminalArgs : ['{prompt}'];
    this.headlessArgs = Array.isArray(spec.headlessArgs)
      ? spec.headlessArgs
      : ['-p', '{prompt}'];
    this.resumeArgs = Array.isArray(spec.resumeArgs)
      ? spec.resumeArgs
      : ['--resume', '{sessionId}', '-p', '{prompt}'];
    this.models = Array.isArray(spec.models)
      ? spec.models
          .filter((m) => m && typeof m.value === 'string')
          .map((m) => ({ value: m.value, label: String(m.label || m.value) }))
      : [];
    this.permissionModes = Array.isArray(spec.permissionModes)
      ? spec.permissionModes
          .filter((m) => m && typeof m.value === 'string')
          .map((m) => ({ value: m.value, label: String(m.label || m.value) }))
      : [];
    this.provider = String(spec.provider || displayName);
    this.description = typeof spec.description === 'string' ? spec.description : '';
  }

  getManifest() {
    return {
      id: this.id,
      displayName: this.displayName,
      cliBinary: this.cliBinary,
      source: this.source,
      description: this.description,
      models: this.models,
      permissionModes: this.permissionModes,
      capabilities: {
        discover: Boolean(this.transcriptsDir),
        reply: Boolean(this.cliBinary && this.resumeArgs.length > 0),
        headlessNewSession: Boolean(this.cliBinary && this.headlessArgs.length > 0),
        terminalNewSession: Boolean(this.cliBinary),
        hibernate: false,
      },
    };
  }

  getWatchPaths() {
    return this.transcriptsDir && fs.existsSync(this.transcriptsDir) ? [this.transcriptsDir] : [];
  }

  buildNewSessionCommand({ cwd, prompt = '', model = '', permissionMode = '' }) {
    const safeCwd = cwd || process.cwd();
    const parts = [this.cliBinary];
    const trimmedModel = String(model || '').trim();
    const trimmedMode = String(permissionMode || '').trim();
    const trimmedPrompt = String(prompt || '').trim();

    if (trimmedModel && this.modelFlag) {
      parts.push(this.modelFlag, shellQuote(trimmedModel));
    }
    if (trimmedMode && trimmedMode !== 'default' && this.modeFlag) {
      parts.push(this.modeFlag, shellQuote(trimmedMode));
    }
    const extraArgs = interpolateArgs(this.terminalArgs, {
      prompt: trimmedPrompt,
      model: trimmedModel,
      mode: trimmedMode,
      cwd: safeCwd,
    });
    for (const arg of extraArgs) {
      parts.push(shellQuote(arg));
    }
    return `cd ${shellQuote(safeCwd)} && ${parts.join(' ')}`;
  }

  buildHeadlessSpawn({ cwd, prompt = '', model = '', permissionMode = '' }) {
    const trimmedModel = String(model || '').trim();
    const trimmedMode = String(permissionMode || '').trim();
    const trimmedPrompt = String(prompt || '').trim();
    const args = [];
    if (trimmedModel && this.modelFlag) {
      args.push(this.modelFlag, trimmedModel);
    }
    if (trimmedMode && trimmedMode !== 'default' && this.modeFlag) {
      args.push(this.modeFlag, trimmedMode);
    }
    args.push(
      ...interpolateArgs(this.headlessArgs, {
        prompt: trimmedPrompt,
        model: trimmedModel,
        mode: trimmedMode,
        cwd: cwd || process.cwd(),
      }),
    );
    return {
      bin: this.cliBinary,
      args,
    };
  }

  async listSessionFiles() {
    if (!this.transcriptsDir || !fs.existsSync(this.transcriptsDir)) return [];
    const results = [];
    const walk = (dir, depth = 0) => {
      if (depth > 4) return;
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          walk(full, depth + 1);
        } else if (e.isFile() && (e.name.endsWith('.jsonl') || e.name.endsWith('.json'))) {
          try {
            const st = fs.statSync(full);
            const rawId = path.basename(e.name, path.extname(e.name));
            results.push({
              adapterId: this.id,
              sessionId: `${this.id}:${rawId}`,
              rawSessionId: rawId,
              filePath: full,
              mtimeMs: st.mtimeMs,
              size: st.size,
            });
          } catch {
            // ignore unreadable files
          }
        }
      }
    };
    walk(this.transcriptsDir);
    results.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return results;
  }

  async readSessionSummary(descriptor) {
    try {
      const parsed = parseGenericTranscriptFile(descriptor.filePath, this.id);
      const firstUser = parsed.messages.find((m) => m.role === 'user');
      const lastMsg = parsed.messages[parsed.messages.length - 1];
      const projectPath = parsed.cwd || this.id;
      const mtimeIso = new Date(descriptor.mtimeMs).toISOString();
      return {
        id: descriptor.sessionId,
        sessionId: descriptor.sessionId,
        adapterId: this.id,
        filePath: descriptor.filePath,
        projectId: projectPath,
        projectPath,
        projectName: path.basename(projectPath.replace(/[\\/]+$/, '')) || this.displayName,
        gitBranch: parsed.gitBranch || null,
        defaultTitle: (firstUser?.text || descriptor.rawSessionId).replace(/\s+/g, ' ').slice(0, 72),
        lastPreview: (lastMsg?.text || '').replace(/\s+/g, ' ').slice(0, 120),
        startedAt: parsed.messages[0]?.timestamp || mtimeIso,
        lastActivityAt: lastMsg?.timestamp || mtimeIso,
        model: parsed.model || this.id,
        permissionMode: 'default',
        usage: parsed.usage,
      };
    } catch {
      return null;
    }
  }

  async readSessionDetail(descriptor) {
    try {
      const summary = await this.readSessionSummary(descriptor);
      if (!summary) return null;
      const parsed = parseGenericTranscriptFile(descriptor.filePath, this.id);
      return {
        summary,
        messages: parsed.messages,
        usage: parsed.usage,
        timeline: [],
        pendingPrompt: null,
        model: summary.model,
      };
    } catch {
      return null;
    }
  }

  classifyState() {
    return { attention: 'ended', pendingPrompt: null, reason: `${this.id}_transcript` };
  }

  detectBilling() {
    return { mode: 'api_key', provider: this.provider, detail: this.displayName };
  }

  async deliverMessage(session, queueItem) {
    const prefix = `${this.id}:`;
    const rawId = String(session.id || '').startsWith(prefix)
      ? String(session.id).slice(prefix.length)
      : String(session.id || '');
    const cwd = resolveSafeCwd(session.projectPath);
    const model = String(session.modelOverride || session.model || '').trim();
    const mode = String(session.permissionModeOverride || session.permissionMode || '').trim();

    const args = [];
    if (model && model !== this.id && this.modelFlag) {
      args.push(this.modelFlag, model);
    }
    if (mode && mode !== 'default' && this.modeFlag) {
      args.push(this.modeFlag, mode);
    }
    args.push(
      ...interpolateArgs(this.resumeArgs, {
        sessionId: rawId,
        prompt: String(queueItem.text || ''),
        model,
        mode,
        cwd,
      }),
    );

    const bin = resolveCliBinary(this.cliBinary);
    return new Promise((resolve) => {
      let stderr = '';
      const child = spawn(bin, args, {
        cwd,
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: process.platform === 'win32',
      });
      child.stderr?.on('data', (c) => {
        stderr += c.toString('utf8');
      });
      child.on('error', (err) => {
        resolve({ ok: false, error: `${this.cliBinary} CLI unavailable: ${err.message}` });
      });
      child.on('close', (code) => {
        if (code === 0) {
          resolve({ ok: true, status: 'delivered' });
        } else {
          resolve({
            ok: false,
            error: stderr.trim().slice(0, 400) || `${this.cliBinary} exited with ${code}`,
          });
        }
      });
    });
  }
}
