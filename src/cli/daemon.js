import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { ensureDataDirs } from '../config.js';
import { getHealthProbeHost } from '../services/network.js';

export function readPid(config) {
  try {
    if (!fs.existsSync(config.pidFile)) return null;
    const pid = Number(fs.readFileSync(config.pidFile, 'utf8').trim());
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

export function isProcessAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function writePid(config, pid = process.pid) {
  ensureDataDirs(config);
  fs.writeFileSync(config.pidFile, `${pid}\n`, 'utf8');
}

export function clearPid(config, expectedPid = process.pid) {
  try {
    const current = readPid(config);
    if (current === expectedPid && fs.existsSync(config.pidFile)) {
      fs.unlinkSync(config.pidFile);
    }
  } catch {
    // ignore
  }
}

export async function fetchServerHealth(config) {
  try {
    const probeHost = getHealthProbeHost(config.host);
    const res = await fetch(`http://${probeHost}:${config.port}/api/health`, {
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function stopDaemon(config) {
  const pid = readPid(config);
  if (!pid || !isProcessAlive(pid)) {
    if (fs.existsSync(config.pidFile)) fs.unlinkSync(config.pidFile);
    return { stopped: false, reason: 'not_running' };
  }
  process.kill(pid, 'SIGTERM');
  for (let i = 0; i < 30; i += 1) {
    if (!isProcessAlive(pid)) {
      if (fs.existsSync(config.pidFile)) fs.unlinkSync(config.pidFile);
      return { stopped: true, pid };
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // ignore
  }
  if (fs.existsSync(config.pidFile)) fs.unlinkSync(config.pidFile);
  return { stopped: true, pid, forced: true };
}

/**
 * Spawns `ai-chat serve` as a truly detached daemon that outlives parent shells/subagents.
 */
export async function startDetachedDaemon(config, binPath) {
  ensureDataDirs(config);
  const out = fs.openSync(config.logFile, 'a');
  const err = fs.openSync(config.logFile, 'a');

  const daemonArgs = [
    binPath,
    'serve',
    '--foreground',
    '--no-open',
    '--host',
    config.host,
    '--port',
    String(config.port),
  ];
  if (config.webPort !== null && config.webPort !== undefined) {
    daemonArgs.push('--web-port', String(config.webPort));
  }
  if (!config.serveWeb) {
    daemonArgs.push('--no-web');
  }

  const child = spawn(process.execPath, daemonArgs, {
    detached: true,
    stdio: ['ignore', out, err],
    env: {
      ...process.env,
      AI_CHAT_HOME: config.dataDir,
      AI_CHAT_CLAUDE_HOME: config.claudeDir,
    },
  });
  child.unref();
  fs.closeSync(out);
  fs.closeSync(err);

  // Wait up to 4s for server health
  for (let i = 0; i < 40; i += 1) {
    await new Promise((r) => setTimeout(r, 100));
    const health = await fetchServerHealth(config);
    if (health && health.ok) {
      return {
        started: true,
        pid: health.pid,
        url: health.apiUrl || `http://${getHealthProbeHost(config.host)}:${config.port}`,
        webUrl: health.webUrl ?? null,
        lanUrls: Array.isArray(health.lanUrls) ? health.lanUrls : [],
        mode: health.mode || 'combined',
      };
    }
  }
  return {
    started: false,
    pid: child.pid,
    logFile: config.logFile,
    error: 'Server did not become healthy within 4s; check log file',
  };
}
