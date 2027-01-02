import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SENSITIVE_DIR_SEGMENTS = new Set([
  '.ssh',
  '.gnupg',
  '.aws',
  '.kube',
  '.azure',
  '.password-store',
  'keychains',
]);

const SENSITIVE_SUBPATHS = [
  '/.config/gh/',
  '/.config/gcloud/',
  '/.docker/config.json',
  '/library/keychains/',
  '/etc/shadow',
  '/etc/gshadow',
  '/etc/sudoers',
  '/etc/master.passwd',
  '/private/etc/master.passwd',
  '/private/etc/sudoers',
  '/private/etc/shadow',
];

const SENSITIVE_BASENAMES = new Set([
  '.env',
  '.netrc',
  '.npmrc',
  '.pypirc',
  '.git-credentials',
  '.pgpass',
  '.my.cnf',
  'id_rsa',
  'id_ed25519',
  'id_ecdsa',
  'id_dsa',
  'auth.json',
  'credentials.json',
  'secrets.json',
  'secrets.yaml',
  'secrets.yml',
  'hosts.yml',
]);

const SENSITIVE_EXTENSIONS = new Set([
  '.pem',
  '.key',
  '.p12',
  '.pfx',
  '.jks',
  '.keystore',
  '.kdbx',
  '.ovpn',
]);

const SAFE_ENV_TEMPLATE_RE = /^\.env\.(example|sample|template|dist)$/i;

export function isRunningInContainer() {
  if (process.env.AI_CHAT_IN_CONTAINER === '1') return true;
  try {
    return fs.existsSync('/.dockerenv') || fs.existsSync('/run/.containerenv');
  } catch {
    return false;
  }
}

/**
 * Resolves a path to its canonical real path (following symlinks when the path or parent exists)
 * so symlink escapes (`safe/readme.txt -> ~/.ssh/id_ed25519`) cannot bypass path policies.
 */
export function resolveCanonicalPath(rawPath) {
  const abs = path.resolve(String(rawPath || ''));
  try {
    return fs.realpathSync(abs);
  } catch {
    // If file doesn't exist yet, resolve parent directory symlinks if possible
    try {
      const parentReal = fs.realpathSync(path.dirname(abs));
      return path.join(parentReal, path.basename(abs));
    } catch {
      return abs;
    }
  }
}

function normalizePosixLower(p) {
  return String(p || '').replace(/\\/g, '/').toLowerCase();
}

function matchesGlobPattern(candidatePosix, pattern) {
  const normPattern = String(pattern || '').trim().replace(/\\/g, '/').toLowerCase();
  if (!normPattern) return false;
  const escaped = normPattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '::DOUBLE_STAR::')
    .replace(/\*/g, '[^/]*')
    .replace(/::DOUBLE_STAR::/g, '.*');
  const re = new RegExp(`(?:^|/)${escaped}(?:$|/)`, 'i');
  return re.test(candidatePosix);
}

function checkSingleSensitivePath(candidatePath, { config = null, extraDenyPatterns = [] } = {}) {
  const posix = normalizePosixLower(candidatePath);
  const parts = posix.split('/').filter(Boolean);
  const base = parts[parts.length - 1] || '';

  // 1. Protect ai-chat's own auth & TLS private key files
  if (config?.authFile) {
    const authCanon = normalizePosixLower(resolveCanonicalPath(config.authFile));
    if (posix === authCanon) {
      return { sensitive: true, reason: 'ai-chat auth credential file is protected' };
    }
  }
  if (config?.tlsDir) {
    const tlsCanon = normalizePosixLower(resolveCanonicalPath(config.tlsDir));
    if (posix === tlsCanon || posix.startsWith(`${tlsCanon}/`)) {
      return { sensitive: true, reason: 'ai-chat TLS private key directory is protected' };
    }
  }

  // 2. Hard-denied credential / OS secret subpaths
  for (const sub of SENSITIVE_SUBPATHS) {
    if (posix === sub || posix.includes(sub) || posix.endsWith(sub.replace(/\/$/, ''))) {
      return { sensitive: true, reason: `Protected sensitive path (${sub.replace(/^\/|\/$/g, '')})` };
    }
  }

  // 3. Hard-denied directory segments (.ssh, .aws, .gnupg, .kube, etc.)
  for (const seg of parts) {
    if (SENSITIVE_DIR_SEGMENTS.has(seg)) {
      return { sensitive: true, reason: `Protected sensitive directory (${seg})` };
    }
  }

  // 4. Hard-denied basenames (.env, .env.*, id_rsa, .netrc, auth.json, etc.)
  if (SENSITIVE_BASENAMES.has(base)) {
    return { sensitive: true, reason: `Protected sensitive file (${base})` };
  }
  if (base.startsWith('.env.') && !SAFE_ENV_TEMPLATE_RE.test(base)) {
    return { sensitive: true, reason: `Protected environment secret file (${base})` };
  }
  if (base.startsWith('service-account') && base.endsWith('.json')) {
    return { sensitive: true, reason: `Protected service account key (${base})` };
  }

  // 5. Private key / keystore extensions (allow .pub public keys)
  const ext = path.extname(base).toLowerCase();
  if (SENSITIVE_EXTENSIONS.has(ext) && !base.endsWith('.pub')) {
    return { sensitive: true, reason: `Protected private key or certificate file (${ext})` };
  }

  // 6. User-configured extra deny patterns (AI_CHAT_DENY_PATTERNS / --deny-pattern)
  for (const pat of extraDenyPatterns || []) {
    if (matchesGlobPattern(posix, pat)) {
      return { sensitive: true, reason: `Blocked by custom deny pattern (${pat})` };
    }
  }

  return { sensitive: false, reason: null };
}

/**
 * Checks BOTH the requested path and its symlink-resolved canonical realpath against
 * the sensitive file denylist.
 */
export function evaluateSensitivePath(targetPath, opts = {}) {
  const abs = path.resolve(String(targetPath || ''));
  const first = checkSingleSensitivePath(abs, opts);
  if (first.sensitive) return { ...first, canonicalPath: abs };

  const canonical = resolveCanonicalPath(abs);
  if (canonical !== abs) {
    const second = checkSingleSensitivePath(canonical, opts);
    if (second.sensitive) return { ...second, canonicalPath: canonical };
  }

  return { sensitive: false, reason: null, canonicalPath: canonical };
}

/**
 * Verifies `targetPath` resides strictly within at least one configured allowed workspace root.
 * When `allowedRoots` is empty, all non-sensitive paths are allowed.
 */
export function evaluateAllowedRoots(targetPath, allowedRoots = []) {
  if (!Array.isArray(allowedRoots) || allowedRoots.length === 0) {
    return { allowed: true, matchedRoot: null };
  }
  const canonicalTarget = resolveCanonicalPath(targetPath);
  for (const root of allowedRoots) {
    if (!root) continue;
    const canonicalRoot = resolveCanonicalPath(root);
    if (
      canonicalTarget === canonicalRoot ||
      canonicalTarget.startsWith(`${canonicalRoot}${path.sep}`)
    ) {
      return { allowed: true, matchedRoot: canonicalRoot };
    }
  }
  return {
    allowed: false,
    matchedRoot: null,
    reason: `Path is outside allowed workspace roots (${allowedRoots.join(', ')})`,
  };
}

/**
 * Combined path access check used by `/api/attachments/preview`, `/api/sessions/new`,
 * and `/api/sessions/:id/shell`.
 */
export function checkPathAccess(
  targetPath,
  {
    config = null,
    allowedRoots = null,
    extraDenyPatterns = null,
    bypassAllowedRoots = false,
  } = {},
) {
  const roots = allowedRoots ?? config?.allowedRoots ?? [];
  const denyPatterns = extraDenyPatterns ?? config?.denyPatterns ?? [];

  const sens = evaluateSensitivePath(targetPath, { config, extraDenyPatterns: denyPatterns });
  if (sens.sensitive) {
    return {
      ok: false,
      code: 'SENSITIVE_PATH_DENIED',
      error: `Access denied: ${sens.reason}`,
      canonicalPath: sens.canonicalPath,
    };
  }

  if (!bypassAllowedRoots) {
    const rootCheck = evaluateAllowedRoots(targetPath, roots);
    if (!rootCheck.allowed) {
      return {
        ok: false,
        code: 'PATH_OUTSIDE_ALLOWED_ROOTS',
        error: `Access denied: ${rootCheck.reason}`,
        canonicalPath: sens.canonicalPath,
      };
    }
  }

  return { ok: true, code: null, error: null, canonicalPath: sens.canonicalPath };
}

/**
 * Returns true ONLY when the TCP peer is loopback AND (if Origin header is sent)
 * the Origin is also localhost. Used to gate high-privilege host actions (like `!` shell)
 * away from LAN / external browser clients by default.
 */
export function isDirectLoopbackRequest(req) {
  const remote = String(req?.socket?.remoteAddress || '').trim();
  const peerIsLoopback =
    remote === '127.0.0.1' ||
    remote === '::1' ||
    remote === '::ffff:127.0.0.1' ||
    remote === 'localhost';
  if (!peerIsLoopback) return false;

  const origin = req?.headers?.origin;
  if (!origin) return true;
  try {
    const u = new URL(origin);
    return u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]';
  } catch {
    return false;
  }
}

export function getSecuritySummary(config) {
  return {
    inContainer: isRunningInContainer(),
    sensitiveFileDenylist: true,
    symlinkRealpathCheck: true,
    allowedRoots: Array.isArray(config?.allowedRoots) ? config.allowedRoots : [],
    denyPatternsCount: Array.isArray(config?.denyPatterns) ? config.denyPatterns.length : 0,
    allowLanShell: Boolean(config?.allowLanShell),
    homeDirProtected: path.join(os.homedir(), '.ssh'),
  };
}
