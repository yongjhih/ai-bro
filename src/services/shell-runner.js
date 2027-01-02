import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { resolveSafeCwd } from './cli-spawn.js';
import { normalizeTerminalOutput } from './terminal-output.js';

export const DEFAULT_SHELL_TIMEOUT_MS = 120_000;
export const MAX_SHELL_TIMEOUT_MS = 600_000;
export const MAX_SHELL_OUTPUT_BYTES = 256 * 1024;
const STREAM_FLUSH_INTERVAL_MS = 150;

export function buildShellEnv(baseEnv = process.env, platform = process.platform) {
  const env = { ...baseEnv };
  const home = os.homedir();
  const extraDirs =
    platform === 'win32'
      ? [path.join(home, '.local', 'bin'), path.join(home, 'AppData', 'Roaming', 'npm')]
      : [path.join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'];

  const currentParts = String(env.PATH || '')
    .split(path.delimiter)
    .filter(Boolean);
  const seen = new Set(currentParts);
  for (const dir of extraDirs) {
    if (!seen.has(dir)) {
      currentParts.push(dir);
      seen.add(dir);
    }
  }
  env.PATH = currentParts.join(path.delimiter);
  env.TERM = env.TERM || 'xterm-256color';
  env.FORCE_COLOR = '0';
  env.NO_COLOR = '1';
  return env;
}

export function resolveShellInvocation(
  command,
  { platform = process.platform, env = process.env } = {},
) {
  if (platform === 'win32') {
    return {
      bin: env.ComSpec || 'cmd.exe',
      args: ['/d', '/s', '/c', command],
    };
  }
  const candidates = [env.SHELL, platform === 'darwin' ? '/bin/zsh' : '/bin/bash', '/bin/sh'].filter(
    Boolean,
  );
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        return { bin: candidate, args: ['-c', command] };
      }
    } catch {
      // try next shell
    }
  }
  return { bin: '/bin/sh', args: ['-c', command] };
}

function killProcessTree(child, signal = 'SIGTERM') {
  if (!child || child.killed || !child.pid) return;
  if (process.platform !== 'win32') {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch {
      // fallback to direct pid
    }
  }
  try {
    child.kill(signal);
  } catch {
    // ignore already exited
  }
}

export class ShellRunnerService extends EventEmitter {
  constructor({ store, defaultTimeoutMs = DEFAULT_SHELL_TIMEOUT_MS, maxOutputBytes = MAX_SHELL_OUTPUT_BYTES }) {
    super();
    this.store = store;
    this.defaultTimeoutMs = defaultTimeoutMs;
    this.maxOutputBytes = maxOutputBytes;
    this.activeRuns = new Map(); // runId -> { child, cancelRequested, timedOut, timer, flushTimer, killGraceTimer }
  }

  runCommand({ sessionId, command, cwd, fallbackCwd = null, timeoutMs = null }) {
    const trimmed = String(command ?? '').trim();
    if (!trimmed) {
      throw Object.assign(new Error('Shell command cannot be empty'), { statusCode: 400 });
    }
    const resolvedCwd = resolveSafeCwd(cwd, fallbackCwd);
    const clampedTimeout = Math.min(
      MAX_SHELL_TIMEOUT_MS,
      Math.max(1000, Number(timeoutMs) || this.defaultTimeoutMs),
    );

    const run = this.store.addShellRun({
      sessionId,
      command: trimmed,
      cwd: resolvedCwd,
      status: 'running',
    });

    const startedAtMs = Date.now();
    const { bin, args } = resolveShellInvocation(trimmed);
    const child = spawn(bin, args, {
      cwd: resolvedCwd,
      env: buildShellEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    });

    let rawOutput = '';
    let outputBytes = 0;
    let truncated = false;
    let dirty = false;

    const entry = {
      child,
      cancelRequested: false,
      timedOut: false,
      timer: null,
      flushTimer: null,
      killGraceTimer: null,
    };
    this.activeRuns.set(run.id, entry);

    const flushLive = () => {
      entry.flushTimer = null;
      if (!dirty) return;
      dirty = false;
      this.store.updateShellRun(
        run.id,
        {
          output: normalizeTerminalOutput(rawOutput),
          truncated,
          durationMs: Date.now() - startedAtMs,
        },
        { persist: false },
      );
    };

    const appendChunk = (chunk) => {
      if (truncated) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
      const remaining = this.maxOutputBytes - outputBytes;
      if (buf.length <= remaining) {
        rawOutput += buf.toString('utf8');
        outputBytes += buf.length;
      } else {
        if (remaining > 0) {
          rawOutput += buf.subarray(0, remaining).toString('utf8');
          outputBytes += remaining;
        }
        truncated = true;
      }
      dirty = true;
      if (!entry.flushTimer) {
        entry.flushTimer = setTimeout(flushLive, STREAM_FLUSH_INTERVAL_MS);
        entry.flushTimer.unref?.();
      }
    };

    child.stdout?.on('data', appendChunk);
    child.stderr?.on('data', appendChunk);

    const finalize = ({ exitCode = null, signal = null, error = null } = {}) => {
      if (!this.activeRuns.has(run.id)) return;
      this.activeRuns.delete(run.id);
      if (entry.timer) clearTimeout(entry.timer);
      if (entry.flushTimer) clearTimeout(entry.flushTimer);
      if (entry.killGraceTimer) clearTimeout(entry.killGraceTimer);

      const durationMs = Math.max(0, Date.now() - startedAtMs);
      let status = 'completed';
      if (entry.cancelRequested) {
        status = 'cancelled';
      } else if (entry.timedOut) {
        status = 'timed_out';
      } else if (error || (exitCode !== null && exitCode !== 0) || signal) {
        status = 'failed';
      }

      const finalRun = this.store.updateShellRun(
        run.id,
        {
          status,
          output: normalizeTerminalOutput(rawOutput),
          truncated,
          exitCode: typeof exitCode === 'number' ? exitCode : null,
          signal: signal || null,
          error: error
            ? String(error)
            : entry.timedOut
              ? `Command timed out after ${Math.round(clampedTimeout / 1000)}s`
              : null,
          durationMs,
          finishedAt: new Date().toISOString(),
        },
        { persist: true },
      );
      this.emit('run.finished', finalRun);
    };

    entry.timer = setTimeout(() => {
      entry.timedOut = true;
      killProcessTree(child, 'SIGTERM');
      entry.killGraceTimer = setTimeout(() => killProcessTree(child, 'SIGKILL'), 2000);
      entry.killGraceTimer.unref?.();
    }, clampedTimeout);
    entry.timer.unref?.();

    child.once('error', (err) => {
      finalize({ exitCode: null, signal: null, error: err?.message || String(err) });
    });

    child.once('close', (code, signal) => {
      finalize({ exitCode: code, signal });
    });

    return run;
  }

  cancelRun(runId) {
    const entry = this.activeRuns.get(runId);
    if (!entry) return false;
    entry.cancelRequested = true;
    killProcessTree(entry.child, 'SIGTERM');
    entry.killGraceTimer = setTimeout(() => killProcessTree(entry.child, 'SIGKILL'), 1500);
    entry.killGraceTimer.unref?.();
    return true;
  }

  isRunning(runId) {
    return this.activeRuns.has(runId);
  }

  stop() {
    for (const [runId, entry] of this.activeRuns.entries()) {
      entry.cancelRequested = true;
      if (entry.timer) clearTimeout(entry.timer);
      if (entry.flushTimer) clearTimeout(entry.flushTimer);
      if (entry.killGraceTimer) clearTimeout(entry.killGraceTimer);
      killProcessTree(entry.child, 'SIGKILL');
      this.activeRuns.delete(runId);
    }
  }
}
