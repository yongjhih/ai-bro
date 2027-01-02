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

export const CANONICAL_CHAT_THEMES = Object.freeze([
  'classic',
  'ocean',
  'lavender',
  'sunset',
  'forest',
  'berry',
  'midnight',
  'mono',
]);

export const CANONICAL_AVATAR_PALETTES = Object.freeze([
  'ocean',
  'sunset',
  'violet',
  'emerald',
  'berry',
  'amber',
  'indigo',
  'teal',
  'coral',
  'cobalt',
  'plum',
  'sage',
]);

export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 3847;

export function resolveConfig(overrides = {}) {
  const home = os.homedir();
  const legacyDir = path.join(home, '.ai-bro');
  const defaultDir = path.join(home, '.ai-chat');
  const dataDir = path.resolve(
    overrides.dataDir || process.env.AI_CHAT_HOME || process.env.AI_BRO_HOME || defaultDir,
  );
  const claudeDir = path.resolve(
    overrides.claudeDir ||
      process.env.AI_CHAT_CLAUDE_HOME ||
      process.env.AI_BRO_CLAUDE_HOME ||
      path.join(home, '.claude'),
  );
  const host = overrides.host || process.env.AI_CHAT_HOST || process.env.AI_BRO_HOST || DEFAULT_HOST;
  const port = Number(
    overrides.port ?? process.env.AI_CHAT_PORT ?? process.env.AI_BRO_PORT ?? DEFAULT_PORT,
  );
  const envWebPort = process.env.AI_CHAT_WEB_PORT ?? process.env.AI_BRO_WEB_PORT;
  const rawWebPort =
    overrides.webPort !== undefined
      ? overrides.webPort
      : envWebPort !== undefined
        ? Number(envWebPort)
        : null;
  const webPort = rawWebPort !== null && rawWebPort !== '' && !Number.isNaN(Number(rawWebPort))
    ? Number(rawWebPort)
    : null;
  const serveWeb =
    overrides.serveWeb !== undefined
      ? Boolean(overrides.serveWeb)
      : process.env.AI_CHAT_NO_WEB !== '1' && process.env.AI_BRO_NO_WEB !== '1';
  const defaultWebDistDir = fileURLToPath(new URL('../web/dist', import.meta.url));
  const rawCustomWebDir = overrides.webDistDir || overrides.webDir || process.env.AI_CHAT_WEB_DIR || null;
  const webDistDir = path.resolve(rawCustomWebDir || defaultWebDistDir);
  const customWebDir = Boolean(rawCustomWebDir);
  const rawCooldown =
    overrides.authRevokeCooldownMs ?? process.env.AI_CHAT_AUTH_COOLDOWN_MS ?? 60_000;
  const authRevokeCooldownMs = Number.isFinite(Number(rawCooldown))
    ? Math.max(0, Number(rawCooldown))
    : 60_000;
  const rawTlsCert = overrides.tlsCert ?? process.env.AI_CHAT_TLS_CERT ?? null;
  const rawTlsKey = overrides.tlsKey ?? process.env.AI_CHAT_TLS_KEY ?? null;
  const tlsCert = rawTlsCert ? path.resolve(String(rawTlsCert)) : null;
  const tlsKey = rawTlsKey ? path.resolve(String(rawTlsKey)) : null;
  const tls =
    overrides.tls !== undefined
      ? Boolean(overrides.tls)
      : process.env.AI_CHAT_TLS === '1' || Boolean(tlsCert || tlsKey);
  const rawOpenAiCompat = overrides.openaiCompat ?? process.env.AI_CHAT_OPENAI_COMPAT;
  const openaiCompat =
    rawOpenAiCompat === true || rawOpenAiCompat === '1' || rawOpenAiCompat === 'true';

  const rawAllowedRoots = overrides.allowedRoots ?? process.env.AI_CHAT_ALLOWED_ROOTS ?? '';
  const allowedRoots = (
    Array.isArray(rawAllowedRoots)
      ? rawAllowedRoots
      : String(rawAllowedRoots || '')
          .split(',')
          .map((s) => s.trim())
  )
    .filter(Boolean)
    .map((p) => path.resolve(p.startsWith('~/') ? path.join(home, p.slice(2)) : p));

  const rawDenyPatterns = overrides.denyPatterns ?? process.env.AI_CHAT_DENY_PATTERNS ?? '';
  const denyPatterns = (
    Array.isArray(rawDenyPatterns)
      ? rawDenyPatterns
      : String(rawDenyPatterns || '')
          .split(',')
          .map((s) => s.trim())
  ).filter(Boolean);

  const rawAllowLanShell = overrides.allowLanShell ?? process.env.AI_CHAT_ALLOW_LAN_SHELL;
  const allowLanShell =
    rawAllowLanShell === true || rawAllowLanShell === '1' || rawAllowLanShell === 'true';

  return Object.freeze({
    dataDir,
    legacyDataDir: dataDir === path.resolve(defaultDir) ? path.resolve(legacyDir) : null,
    stateFile: path.join(dataDir, 'state.json'),
    authFile: path.join(dataDir, 'auth.json'),
    pidFile: path.join(dataDir, 'server.pid'),
    uploadsDir: path.join(dataDir, 'uploads'),
    adaptersDir: path.join(dataDir, 'adapters'),
    pluginsDir: path.join(dataDir, 'plugins'),
    extensionsDir: path.join(dataDir, 'plugins', 'extensions'),
    tlsDir: path.join(dataDir, 'tls'),
    logDir: path.join(dataDir, 'logs'),
    logFile: path.join(dataDir, 'logs', 'server.log'),
    claudeDir,
    host,
    port,
    webPort,
    serveWeb,
    webDistDir,
    customWebDir,
    authRevokeCooldownMs,
    tls,
    tlsCert,
    tlsKey,
    openaiCompat,
    allowedRoots: Object.freeze(allowedRoots),
    denyPatterns: Object.freeze(denyPatterns),
    allowLanShell,
    version: '0.1.0',
  });
}

/**
 * Ensures ai-chat's own mutable directory exists, and non-destructively copies
 * legacy ~/.ai-bro state/auth/uploads on first launch if ~/.ai-chat is brand new.
 * NEVER touches or creates anything inside claudeDir (~/.claude is strictly read-only).
 */
export function ensureDataDirs(config) {
  const existed = fs.existsSync(config.dataDir);
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(config.logDir, { recursive: true });

  if (!existed && config.legacyDataDir && fs.existsSync(config.legacyDataDir)) {
    for (const fileName of ['state.json', 'auth.json']) {
      const src = path.join(config.legacyDataDir, fileName);
      const dst = path.join(config.dataDir, fileName);
      if (fs.existsSync(src) && !fs.existsSync(dst)) {
        try {
          fs.copyFileSync(src, dst);
        } catch {
          // ignore copy failure
        }
      }
    }
    const legacyUploads = path.join(config.legacyDataDir, 'uploads');
    const targetUploads = path.join(config.dataDir, 'uploads');
    if (fs.existsSync(legacyUploads) && !fs.existsSync(targetUploads)) {
      try {
        fs.cpSync(legacyUploads, targetUploads, { recursive: true });
      } catch {
        // ignore copy failure
      }
    }
  }
}
