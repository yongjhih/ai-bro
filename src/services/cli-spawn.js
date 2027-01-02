import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

/**
 * Returns the first candidate path that actually exists and is a directory.
 * Prevents `spawn(..., { cwd })` from throwing misleading ENOENT errors when
 * a session's `projectPath` is a placeholder (e.g. "antigravity") or a deleted folder.
 */
export function resolveSafeCwd(...candidates) {
  for (const cand of candidates) {
    if (!cand || typeof cand !== 'string') continue;
    const trimmed = cand.trim();
    if (!trimmed) continue;
    try {
      if (fs.existsSync(trimmed) && fs.statSync(trimmed).isDirectory()) {
        return trimmed;
      }
    } catch {
      // try next candidate
    }
  }
  try {
    const cwd = process.cwd();
    if (fs.existsSync(cwd) && fs.statSync(cwd).isDirectory()) return cwd;
  } catch {
    // ignore
  }
  return os.homedir();
}

/**
 * Resolves a CLI binary (e.g. `agy`, `claude`, `codex`, `opencode`) across PATH
 * plus common user install locations (`~/.local/bin`, `~/.gemini/antigravity-cli/bin`,
 * `/opt/homebrew/bin`, `/usr/local/bin`) so detached daemons never fail due to a stripped PATH.
 */
export function resolveCliBinary(name, { env = process.env, platform = process.platform } = {}) {
  if (!name) return name;
  if (path.isAbsolute(name)) return name;

  const home = os.homedir();
  const pathDirs = String(env.PATH || '')
    .split(path.delimiter)
    .filter(Boolean);
  const extraDirs =
    platform === 'win32'
      ? [
          path.join(home, '.local', 'bin'),
          path.join(home, 'AppData', 'Roaming', 'npm'),
          path.join(home, 'AppData', 'Local', 'Programs'),
        ]
      : [
          path.join(home, '.local', 'bin'),
          path.join(home, '.gemini', 'antigravity-cli', 'bin'),
          '/opt/homebrew/bin',
          '/usr/local/bin',
          '/usr/bin',
        ];

  const exts = platform === 'win32' ? ['.cmd', '.exe', '.bat', ''] : [''];
  const seen = new Set();
  for (const dir of [...pathDirs, ...extraDirs]) {
    if (!dir || seen.has(dir)) continue;
    seen.add(dir);
    for (const ext of exts) {
      const full = path.join(dir, `${name}${ext}`);
      try {
        const stat = fs.statSync(full);
        if (stat.isFile()) {
          if (platform === 'win32' || (stat.mode & 0o111) !== 0) {
            return full;
          }
        }
      } catch {
        // continue searching
      }
    }
  }
  return name;
}

/**
 * Starts a brand-new conversation headlessly (without opening a terminal window)
 * so the Messenger can transition directly into the live conversation thread.
 *
 * Returns `{ ok, sessionId, output?, background?, error?, code? }`.
 */
export async function startHeadlessNewSession({
  adapter = null,
  adapterId,
  projectPath,
  prompt,
  model = null,
  permissionMode = null,
  mcpConfigPath = null,
  index = null,
  spawnFn = spawn,
  discoveryTimeoutMs = 3000,
  onComplete = null,
}) {
  const cwd = resolveSafeCwd(projectPath);
  const existingIds = new Set((index?.listSessions?.() || []).map((s) => s.id));

  let binName = 'claude';
  let args = [];
  let knownSessionId = null;

  const customSpawn =
    adapter && typeof adapter.buildHeadlessSpawn === 'function'
      ? adapter.buildHeadlessSpawn({ cwd, prompt, model, permissionMode })
      : null;

  if (customSpawn && customSpawn.bin) {
    binName = customSpawn.bin;
    args = Array.isArray(customSpawn.args) ? customSpawn.args : [];
    knownSessionId = customSpawn.knownSessionId || null;
  } else if (adapterId === 'claude-code') {
    binName = 'claude';
    knownSessionId = crypto.randomUUID();
    args = ['--session-id', knownSessionId, '-p', prompt, '--output-format', 'json'];
    if (mcpConfigPath) args.push('--mcp-config', mcpConfigPath);
    if (model) args.push('--model', model);
    if (permissionMode && permissionMode !== 'default') {
      args.push('--permission-mode', permissionMode);
    }
  } else if (adapterId === 'agy') {
    binName = 'agy';
    args = ['-p', prompt, '--output-format', 'json'];
    if (model) args.push('--model', model);
    if (permissionMode === 'bypassPermissions' || permissionMode === 'dangerously-skip-permissions') {
      args.push('--dangerously-skip-permissions');
    } else if (permissionMode && ['accept-edits', 'auto', 'plan'].includes(permissionMode)) {
      args.push('--mode', permissionMode);
    }
  } else if (adapterId === 'codex') {
    binName = 'codex';
    args = ['exec', prompt];
    if (model) args.push('--model', model);
  } else if (adapterId === 'opencode') {
    binName = 'opencode';
    args = ['run', prompt];
  }

  const bin = spawnFn === spawn ? resolveCliBinary(binName) : binName;

  const findNewSessionId = async () => {
    if (knownSessionId) return knownSessionId;
    if (!index) return null;
    try {
      await index.scan({ progressive: false });
      const current = index.listSessions();
      const added = current.find((s) => s.adapterId === adapterId && !existingIds.has(s.id));
      return added ? added.id : null;
    } catch {
      return null;
    }
  };

  return new Promise((resolve) => {
    let settled = false;
    let pollTimer = null;
    let timeoutTimer = null;

    const cleanupTimers = () => {
      if (pollTimer) clearInterval(pollTimer);
      if (timeoutTimer) clearTimeout(timeoutTimer);
      pollTimer = null;
      timeoutTimer = null;
    };

    const finish = (res) => {
      if (settled) return;
      settled = true;
      cleanupTimers();
      resolve(res);
    };

    let child;
    try {
      child = spawnFn(bin, args, {
        cwd,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: process.env,
        shell: process.platform === 'win32',
      });
    } catch (err) {
      finish({ ok: false, code: err.code || 'SPAWN_ERROR', error: `Failed to start ${binName}: ${err.message}` });
      return;
    }

    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (c) => {
      stdout += c.toString('utf8');
    });
    child.stderr?.on('data', (c) => {
      stderr += c.toString('utf8');
    });

    child.on('error', (err) => {
      finish({ ok: false, code: err.code || 'SPAWN_ERROR', error: `Failed to start ${binName}: ${err.message}` });
    });

    child.on('close', async (code) => {
      let parsedId = knownSessionId;
      let parsedErr = '';
      try {
        const j = JSON.parse(stdout.trim());
        if (j?.conversation_id && adapterId === 'agy') parsedId = `agy:${j.conversation_id}`;
        else if (j?.session_id && adapterId === 'claude-code') parsedId = j.session_id;
        if (j?.error) parsedErr = String(j.error);
      } catch {
        // ignore non-json stdout
      }

      if (index) {
        await index.scan({ progressive: false }).catch(() => {});
      }
      if (!parsedId) parsedId = await findNewSessionId();

      if (code === 0) {
        if (!settled) {
          finish({ ok: true, sessionId: parsedId, output: stdout.slice(0, 4000) });
        }
        onComplete?.({ ok: true, sessionId: parsedId });
      } else {
        const errMsg = (parsedErr || stderr || stdout || `${binName} exited with code ${code}`).trim().slice(0, 500);
        if (!settled) {
          finish({ ok: false, code: `EXIT_${code}`, error: errMsg });
        }
        onComplete?.({ ok: false, error: errMsg });
      }
    });

    // Poll briefly for the newly created transcript so we can return sessionId immediately while AI thinks!
    if (discoveryTimeoutMs > 0) {
      pollTimer = setInterval(async () => {
        if (settled) return;
        const found = await findNewSessionId();
        if (found) {
          // For knownSessionId (claude-code), wait until file actually appears in index OR 600ms grace passes
          if (knownSessionId && index) {
            const exists = Boolean(index.getSessionSummary?.(knownSessionId));
            if (!exists) return;
          }
          finish({ ok: true, sessionId: found, background: true });
        }
      }, 250);
      pollTimer.unref?.();

      timeoutTimer = setTimeout(async () => {
        if (settled) return;
        const found = await findNewSessionId();
        finish({ ok: true, sessionId: found || knownSessionId, background: true });
      }, discoveryTimeoutMs);
    }
  });
}
