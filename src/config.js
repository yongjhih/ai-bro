import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const CANONICAL_ATTENTION_STATES = Object.freeze([
  'needs_input',
  'needs_approval',
  'running',
  'idle',
  'ended',
  'error',
]);

export const CANONICAL_DELIVERY_STATES = Object.freeze([
  'sending',
  'queued',
  'delivered',
  'read_by_ai',
  'failed',
]);

export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 3847;

export function resolveConfig(overrides = {}) {
  const home = os.homedir();
  const dataDir = path.resolve(
    overrides.dataDir || process.env.AI_BRO_HOME || path.join(home, '.ai-bro'),
  );
  const claudeDir = path.resolve(
    overrides.claudeDir || process.env.AI_BRO_CLAUDE_HOME || path.join(home, '.claude'),
  );
  const host = overrides.host || process.env.AI_BRO_HOST || DEFAULT_HOST;
  const port = Number(overrides.port ?? process.env.AI_BRO_PORT ?? DEFAULT_PORT);
  const rawWebPort =
    overrides.webPort !== undefined
      ? overrides.webPort
      : process.env.AI_BRO_WEB_PORT !== undefined
        ? Number(process.env.AI_BRO_WEB_PORT)
        : null;
  const webPort = rawWebPort !== null && rawWebPort !== '' && !Number.isNaN(Number(rawWebPort))
    ? Number(rawWebPort)
    : null;
  const serveWeb =
    overrides.serveWeb !== undefined
      ? Boolean(overrides.serveWeb)
      : process.env.AI_BRO_NO_WEB !== '1';
  const webDistDir = path.resolve(
    overrides.webDistDir || fileURLToPath(new URL('../web/dist', import.meta.url)),
  );

  return Object.freeze({
    dataDir,
    stateFile: path.join(dataDir, 'state.json'),
    authFile: path.join(dataDir, 'auth.json'),
    pidFile: path.join(dataDir, 'server.pid'),
    logDir: path.join(dataDir, 'logs'),
    logFile: path.join(dataDir, 'logs', 'server.log'),
    claudeDir,
    host,
    port,
    webPort,
    serveWeb,
    webDistDir,
    version: '0.1.0',
  });
}

/**
 * Ensures ai-bro's own mutable directory exists.
 * NEVER touches or creates anything inside claudeDir (~/.claude is strictly read-only).
 */
export function ensureDataDirs(config) {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(config.logDir, { recursive: true });
}
