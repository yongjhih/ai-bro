import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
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

function probeHealthJson(protocol, host, port, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const mod = protocol === 'https' ? https : http;
    const req = mod.request(
      {
        hostname: host,
        port,
        path: '/api/health',
        method: 'GET',
        timeout: timeoutMs,
        ...(protocol === 'https' ? { rejectUnauthorized: false } : {}),
      },
      (res) => {
        if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          resolve(null);
          return;
        }
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          } catch {
            resolve(null);
          }
        });
      },
    );
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
    req.on('error', () => resolve(null));
    req.end();
  });
}

export async function fetchServerHealth(config) {
  const probeHost = getHealthProbeHost(config.host);
  const preferred = config.tls ? 'https' : 'http';
  const fallback = config.tls ? 'http' : 'https';
  const first = await probeHealthJson(preferred, probeHost, config.port);
  if (first && first.ok) return first;
  const second = await probeHealthJson(fallback, probeHost, config.port);
  return second && second.ok ? second : null;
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
  if (config.customWebDir && config.webDistDir) {
    daemonArgs.push('--web-dir', config.webDistDir);
  }
  if (!config.serveWeb) {
    daemonArgs.push('--no-web');
  }
  if (config.tls) {
    daemonArgs.push('--tls');
  }
  if (config.tlsCert) {
    daemonArgs.push('--tls-cert', config.tlsCert);
  }
  if (config.tlsKey) {
    daemonArgs.push('--tls-key', config.tlsKey);
  }
  if (config.openaiCompat) {
    daemonArgs.push('--openai-compat');
  }
  if (Array.isArray(config.allowedRoots) && config.allowedRoots.length > 0) {
    daemonArgs.push('--allow-root', config.allowedRoots.join(','));
  }
  if (Array.isArray(config.denyPatterns) && config.denyPatterns.length > 0) {
    daemonArgs.push('--deny-pattern', config.denyPatterns.join(','));
  }
  if (config.allowLanShell) {
    daemonArgs.push('--allow-lan-shell');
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

  // Wait up to 6s for server health (TLS cert generation on first start may take ~1s)
  const expectedProto = config.tls ? 'https' : 'http';
  for (let i = 0; i < 60; i += 1) {
    await new Promise((r) => setTimeout(r, 100));
    const health = await fetchServerHealth(config);
    if (health && health.ok) {
      return {
        started: true,
        pid: health.pid,
        url: health.apiUrl || `http://${getHealthProbeHost(config.host)}:${config.port}`,
        httpsUrl: health.httpsApiUrl || (config.tls ? `https://${getHealthProbeHost(config.host)}:${config.port}` : null),
        webUrl: health.webUrl ?? null,
        lanUrls: Array.isArray(health.lanUrls) ? health.lanUrls : [],
        httpLanUrls: Array.isArray(health.httpLanUrls) ? health.httpLanUrls : [],
        tls: health.tls || null,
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
