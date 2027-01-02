import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { BaseAdapter } from './interface.js';
import { resolveCliBinary, resolveSafeCwd } from '../services/cli-spawn.js';

const DEFAULT_ACP_TIMEOUT_MS = 120_000;

/**
 * Low-level zero-dependency JSON-RPC 2.0 over stdio client for ACP (Agent Client Protocol).
 * Speaks newline-delimited JSON-RPC 2.0:
 *   initialize -> session/new (or session/load) -> session/prompt (+ session/update notifications)
 */
export async function runAcpTurn({
  bin,
  args = [],
  cwd,
  prompt,
  sessionId = null,
  model = null,
  env = process.env,
  timeoutMs = DEFAULT_ACP_TIMEOUT_MS,
  spawnFn = spawn,
  onUpdate = null,
}) {
  const resolvedBin = spawnFn === spawn ? resolveCliBinary(bin) : bin;
  const safeCwd = resolveSafeCwd(cwd);

  return new Promise((resolve, reject) => {
    let settled = false;
    let nextId = 1;
    const pending = new Map();
    const collectedText = [];
    const collectedBlocks = [];
    let stderr = '';
    let activeSessionId = sessionId || null;

    let child;
    try {
      child = spawnFn(resolvedBin, args, {
        cwd: safeCwd,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        shell: process.platform === 'win32',
      });
    } catch (err) {
      reject(new Error(`Failed to spawn ACP agent "${bin}": ${err.message}`));
      return;
    }

    const cleanup = () => {
      clearTimeout(timer);
      try {
        child.stdin?.end();
      } catch {
        // ignore
      }
      if (!child.killed) {
        try {
          child.kill('SIGTERM');
        } catch {
          // ignore
        }
      }
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      for (const p of pending.values()) {
        p.reject(err);
      }
      pending.clear();
      cleanup();
      reject(err);
    };

    const succeed = (result) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const timer = setTimeout(() => {
      fail(new Error(`ACP agent "${bin}" timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);
    timer.unref?.();

    const sendRequest = (method, params = {}) =>
      new Promise((res, rej) => {
        if (settled) return rej(new Error('ACP process already closed'));
        const id = nextId++;
        pending.set(id, { resolve: res, reject: rej });
        const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params });
        try {
          child.stdin.write(`${payload}\n`, 'utf8');
        } catch (err) {
          pending.delete(id);
          rej(err);
        }
      });

    child.stderr?.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      fail(new Error(`ACP agent "${bin}" unavailable: ${err.message}`));
    });

    child.on('close', (code) => {
      if (!settled) {
        fail(
          new Error(
            stderr.trim().slice(0, 400) || `ACP agent "${bin}" exited unexpectedly with code ${code}`,
          ),
        );
      }
    });

    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let msg;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        return;
      }

      // Response to an outbound request
      if (msg.id !== undefined && pending.has(msg.id)) {
        const entry = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) {
          entry.reject(new Error(msg.error.message || `ACP error ${msg.error.code || ''}`));
        } else {
          entry.resolve(msg.result);
        }
        return;
      }

      // Streaming `session/update` notification from ACP agent
      if (msg.method === 'session/update' && msg.params) {
        const update = msg.params.update || msg.params;
        const kind = update.sessionUpdate || update.type || '';
        if (kind === 'agent_message_chunk' || kind === 'text') {
          const chunkText =
            typeof update.content === 'string'
              ? update.content
              : typeof update.content?.text === 'string'
                ? update.content.text
                : typeof update.text === 'string'
                  ? update.text
                  : '';
          if (chunkText) collectedText.push(chunkText);
        } else if (kind === 'agent_thought_chunk' || kind === 'thinking') {
          const thought =
            typeof update.content?.text === 'string'
              ? update.content.text
              : typeof update.text === 'string'
                ? update.text
                : '';
          if (thought) collectedBlocks.push({ type: 'thinking', text: thought });
        } else if (kind === 'tool_call') {
          collectedBlocks.push({
            type: 'tool_use',
            id: update.toolCallId || null,
            name: update.title || update.name || 'tool',
            input: update.rawInput || {},
          });
        } else if (kind === 'tool_call_update' && update.rawOutput !== undefined) {
          collectedBlocks.push({
            type: 'tool_result',
            toolUseId: update.toolCallId || null,
            isError: update.status === 'failed',
            text:
              typeof update.rawOutput === 'string'
                ? update.rawOutput
                : JSON.stringify(update.rawOutput),
          });
        }
        onUpdate?.(update);
      }
    });

    (async () => {
      try {
        await sendRequest('initialize', {
          protocolVersion: 1,
          clientInfo: { name: 'ai-chat', version: '0.1.0' },
          clientCapabilities: {},
        });

        if (activeSessionId) {
          try {
            await sendRequest('session/load', { sessionId: activeSessionId, cwd: safeCwd, mcpServers: [] });
          } catch {
            const created = await sendRequest('session/new', { cwd: safeCwd, mcpServers: [] });
            activeSessionId = created?.sessionId || activeSessionId;
          }
        } else {
          const created = await sendRequest('session/new', { cwd: safeCwd, mcpServers: [] });
          activeSessionId = created?.sessionId || crypto.randomUUID();
        }

        if (model) {
          try {
            await sendRequest('session/set_model', { sessionId: activeSessionId, modelId: model });
          } catch {
            // optional ACP capability
          }
        }

        const promptRes = await sendRequest('session/prompt', {
          sessionId: activeSessionId,
          prompt: [{ type: 'text', text: String(prompt || '') }],
        });

        const finalText =
          collectedText.join('') ||
          (typeof promptRes?.text === 'string' ? promptRes.text : '') ||
          '';

        succeed({
          sessionId: activeSessionId,
          text: finalText.trim(),
          blocks: [
            ...(finalText.trim() ? [{ type: 'text', text: finalText.trim() }] : []),
            ...collectedBlocks,
          ],
          stopReason: promptRes?.stopReason || 'end_turn',
          usage: promptRes?.usage || null,
        });
      } catch (err) {
        fail(err);
      }
    })();
  });
}

/**
 * Universal Agent Client Protocol (ACP) adapter.
 *
 * Connects ai-chat to ANY ACP-compliant coding agent (Zed/JetBrains ecosystem or custom
 * stdio JSON-RPC 2.0 agents). Local transcripts are stored strictly under
 * `~/.ai-chat/acp-sessions/<adapterId>/` — never modifying `~/.claude` or other tool dirs.
 */
export class AcpAdapter extends BaseAdapter {
  constructor(spec = {}) {
    const id = String(spec.id || '').trim();
    if (!id || !/^[a-z0-9][a-z0-9_-]{0,31}$/i.test(id)) {
      throw new Error(`Invalid ACP adapter id "${id}"`);
    }
    const displayName = String(spec.displayName || id).trim();
    super(id, displayName, {
      cliBinary: String(spec.cliBinary || id).trim(),
      source: spec.source || 'json',
      billingProvider: spec.provider || displayName,
      models: Array.isArray(spec.models) ? spec.models : [],
      permissionModes: Array.isArray(spec.permissionModes)
        ? spec.permissionModes
        : [{ value: 'default', label: 'Default' }],
      capabilities: {
        discover: true,
        reply: true,
        headlessNewSession: true,
        terminalNewSession: false,
        hibernate: false,
        acp: true,
      },
    });

    this.cliBinary = String(spec.cliBinary || id).trim();
    this.acpArgs = Array.isArray(spec.acpArgs) ? spec.acpArgs.map(String) : ['--acp'];
    this.source = spec.source || 'json';
    this.description = String(spec.description || `${displayName} (ACP)`);
    this.sessionsDir = path.resolve(
      spec.sessionsDir ||
        (spec.dataDir
          ? path.join(spec.dataDir, 'acp-sessions', id)
          : path.join(spec.acpSessionsDir || path.join(os.homedir(), '.ai-chat', 'acp-sessions'), id)),
    );
    this.timeoutMs = Number(spec.timeoutMs) || DEFAULT_ACP_TIMEOUT_MS;
    this.spawnFn = spec.spawnFn || spawn;
  }

  getManifest() {
    return {
      ...super.getManifest(),
      protocol: 'acp',
      source: this.source,
      description: this.description,
    };
  }

  getWatchPaths() {
    return fs.existsSync(this.sessionsDir) ? [this.sessionsDir] : [];
  }

  _sessionFile(rawId) {
    const safe = String(rawId).replace(/[^a-zA-Z0-9._-]/g, '_');
    return path.join(this.sessionsDir, `${safe}.jsonl`);
  }

  _appendRecords(rawId, records) {
    fs.mkdirSync(this.sessionsDir, { recursive: true });
    const file = this._sessionFile(rawId);
    const lines = records.map((r) => JSON.stringify(r)).join('\n') + '\n';
    fs.appendFileSync(file, lines, 'utf8');
    return file;
  }

  _parseFile(filePath) {
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    if (!raw) return { cwd: '', model: null, messages: [], usage: null };
    let cwd = '';
    let model = null;
    let inputTokens = 0;
    let outputTokens = 0;
    const messages = [];

    for (const line of raw.split('\n')) {
      const s = line.trim();
      if (!s) continue;
      let rec;
      try {
        rec = JSON.parse(s);
      } catch {
        continue;
      }
      if (!cwd && rec.cwd) cwd = rec.cwd;
      if (rec.model) model = rec.model;
      if (rec.usage) {
        inputTokens += Number(rec.usage.inputTokens || rec.usage.input_tokens || 0);
        outputTokens += Number(rec.usage.outputTokens || rec.usage.output_tokens || 0);
      }
      if (rec.role === 'user' || rec.role === 'assistant') {
        messages.push({
          id: rec.id || crypto.randomUUID(),
          parentId: null,
          role: rec.role,
          side: rec.role === 'user' ? 'right' : 'left',
          timestamp: rec.timestamp || null,
          text: String(rec.text || ''),
          blocks: Array.isArray(rec.blocks) && rec.blocks.length > 0
            ? rec.blocks
            : [{ type: 'text', text: String(rec.text || '') }],
          model: rec.role === 'assistant' ? rec.model || model || this.id : null,
          costUSD: 0,
          isError: false,
        });
      }
    }

    return {
      cwd,
      model,
      messages,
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

  async listSessionFiles() {
    if (!fs.existsSync(this.sessionsDir)) return [];
    let entries;
    try {
      entries = fs.readdirSync(this.sessionsDir, { withFileTypes: true });
    } catch {
      return [];
    }
    const results = [];
    for (const e of entries) {
      if (!e.isFile() || !e.name.endsWith('.jsonl')) continue;
      const full = path.join(this.sessionsDir, e.name);
      try {
        const st = fs.statSync(full);
        const rawId = path.basename(e.name, '.jsonl');
        results.push({
          adapterId: this.id,
          sessionId: `${this.id}:${rawId}`,
          rawSessionId: rawId,
          filePath: full,
          mtimeMs: st.mtimeMs,
          size: st.size,
        });
      } catch {
        // ignore
      }
    }
    results.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return results;
  }

  async readSessionSummary(descriptor) {
    try {
      const parsed = this._parseFile(descriptor.filePath);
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
        gitBranch: null,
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
      const parsed = this._parseFile(descriptor.filePath);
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
    return { attention: 'idle', pendingPrompt: null, reason: 'acp_ready' };
  }

  async startNewSession({ projectPath, prompt, model = null }) {
    const nowUser = new Date().toISOString();
    try {
      const res = await runAcpTurn({
        bin: this.cliBinary,
        args: this.acpArgs,
        cwd: projectPath,
        prompt,
        model,
        timeoutMs: this.timeoutMs,
        spawnFn: this.spawnFn,
      });
      const rawId = res.sessionId || crypto.randomUUID();
      this._appendRecords(rawId, [
        {
          id: crypto.randomUUID(),
          role: 'user',
          cwd: projectPath,
          model: model || this.id,
          timestamp: nowUser,
          text: String(prompt || ''),
        },
        {
          id: crypto.randomUUID(),
          role: 'assistant',
          cwd: projectPath,
          model: model || this.id,
          timestamp: new Date().toISOString(),
          text: res.text,
          blocks: res.blocks,
          usage: res.usage || null,
        },
      ]);
      return {
        ok: true,
        sessionId: `${this.id}:${rawId}`,
        text: res.text,
        usage: res.usage || null,
      };
    } catch (err) {
      return {
        ok: false,
        sessionId: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async deliverMessage(session, queueItem) {
    const prefix = `${this.id}:`;
    const fullId = String(session.id || queueItem.sessionId || '');
    const rawId = fullId.startsWith(prefix) ? fullId.slice(prefix.length) : fullId;
    const cwd = resolveSafeCwd(session.projectPath);
    const model = session.modelOverride || (session.model !== this.id ? session.model : null);
    const nowUser = new Date().toISOString();

    try {
      const res = await runAcpTurn({
        bin: this.cliBinary,
        args: this.acpArgs,
        cwd,
        prompt: queueItem.text,
        sessionId: rawId,
        model,
        timeoutMs: this.timeoutMs,
        spawnFn: this.spawnFn,
      });
      this._appendRecords(rawId, [
        {
          id: crypto.randomUUID(),
          role: 'user',
          cwd,
          model: model || this.id,
          timestamp: nowUser,
          text: String(queueItem.text || ''),
        },
        {
          id: crypto.randomUUID(),
          role: 'assistant',
          cwd,
          model: model || this.id,
          timestamp: new Date().toISOString(),
          text: res.text,
          blocks: res.blocks,
          usage: res.usage || null,
        },
      ]);
      return { ok: true, status: 'delivered' };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
