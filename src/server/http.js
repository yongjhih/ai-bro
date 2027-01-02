import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { URL } from 'node:url';
import { CANONICAL_CHAT_THEMES, resolveConfig } from '../config.js';
import { StateStore } from '../state/store.js';
import { PasskeyAuthManager } from '../auth/passkey.js';
import { createDefaultRegistry } from '../adapters/default-registry.js';
import { SessionIndex } from '../services/session-index.js';
import { DeliveryQueueService } from '../services/delivery-queue.js';
import { searchWorkspace } from '../services/search.js';
import { searchSessionMessages } from '../services/session-search.js';
import { getTimeline, getUsageAnalytics } from '../services/analytics.js';
import { detectCapabilities } from '../services/capabilities.js';
import {
  detectGithubRepoFromPath,
  extractMentionedPrs,
  extractSessionResources,
  getGithubPrDetail,
  getIntegrationsStatus,
  listGithubItems,
  listJiraIssues,
} from '../services/integrations.js';
import { buildNewSessionCommand, launchInTerminal } from '../services/terminal-launcher.js';
import { startHeadlessNewSession } from '../services/cli-spawn.js';
import { resolveUploadedFile, saveUploadedFile } from '../services/uploads.js';
import { fetchLinkPreview } from '../services/link-preview.js';
import {
  buildLanUrls,
  extractClientInfo,
  getHealthProbeHost,
  getMdnsHostname,
  isLoopbackHost,
} from '../services/network.js';
import { buildAppleMobileConfig, ensureTlsCredentials } from '../services/tls.js';
import { discoverLocalSkills } from '../services/skills.js';
import { ShellRunnerService } from '../services/shell-runner.js';
import {
  checkPathAccess,
  getSecuritySummary,
  isDirectLoopbackRequest,
} from '../services/security-policy.js';
import { ExtensionManager } from '../plugins/extensions.js';
import { buildAssistantBootstrapPrompt, buildAssistantInfo } from '../services/assistant.js';
import { API_VERSION, buildOpenApiSpec } from './openapi.js';
import { handleOpenAiCompatRequest } from './openai-compat.js';
import { handleMcpJsonRpc } from '../mcp/server.js';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

async function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw Object.assign(new Error('Request body too large'), { statusCode: 413 });
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw Object.assign(new Error('Invalid JSON body'), { statusCode: 400 });
  }
}

function isLocalOrigin(origin) {
  if (!origin) return true;
  try {
    const u = new URL(origin);
    return u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]';
  } catch {
    return false;
  }
}

/**
 * Returns true when the browser's `Origin` header matches the server's own `Host` + protocol
 * (e.g. a phone opening `https://192.168.86.157:3847` directly and fetching same-origin
 * `<script type="module" crossorigin>` assets or POSTing same-origin API requests).
 */
function isSameOriginRequest(origin, reqHost, reqProtocol) {
  if (!origin || !reqHost) return false;
  try {
    const originUrl = new URL(origin);
    const hostUrl = new URL(`${reqProtocol}://${String(reqHost).trim()}`);
    return originUrl.origin.toLowerCase() === hostUrl.origin.toLowerCase();
  } catch {
    return false;
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const BUILT_IN_LOGO_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><defs><linearGradient id="g" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#3B82F6"/><stop offset="52%" stop-color="#2563EB"/><stop offset="100%" stop-color="#3730A3"/></linearGradient></defs><rect x="2" y="2" width="60" height="60" rx="15" fill="url(#g)"/><path d="M24 14.5H40C46.35 14.5 51.5 19.65 51.5 26V32.5C51.5 38.85 46.35 44 40 44H25.2L16.3 49.75C14.95 50.62 13.28 49.35 13.78 47.82L15.95 41.25C13.8 39.05 12.5 35.95 12.5 32.5V26C12.5 19.65 17.65 14.5 24 14.5Z" fill="#FFF"/><path d="M20.5 23.8L27.8 29.25L20.5 34.7" stroke="#1E40AF" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M39.5 21.4C40.55 25.85 42.4 28.2 46.85 29.25C42.4 30.3 40.55 32.65 39.5 37.1C38.45 32.65 36.6 30.3 32.15 29.25C36.6 28.2 38.45 25.85 39.5 21.4Z" fill="#2563EB"/></svg>';
const BUILT_IN_FAVICON_URI = `data:image/svg+xml,${encodeURIComponent(BUILT_IN_LOGO_SVG)}`;

function renderBuiltInAuthorizePage(origin, code, device = '', ip = '') {
  const safeOrigin = escapeHtml(origin || '');
  const safeCode = escapeHtml(code || '');
  const safeDevice = escapeHtml(device || '');
  const safeIp = escapeHtml(ip || '');
  const deviceLine =
    safeDevice || safeIp
      ? `<div style="margin-top:6px;font-size:12px;color:#cbd5e1;font-family:ui-monospace,monospace">${safeDevice}${safeDevice && safeIp ? ' · ' : ''}${safeIp}</div>`
      : '';
  return `<!doctype html><html lang="zh-TW"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><link rel="icon" type="image/svg+xml" href="${BUILT_IN_FAVICON_URI}"><title>ai-chat Local Authorization</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang TC",sans-serif;background:#0b1120;color:#f1f5f9}main{width:min(440px,92vw);background:#111827;border:1px solid #1e293b;border-radius:14px;padding:24px}.hdr{display:flex;align-items:center;gap:10px;margin:0 0 8px}.hdr svg{width:28px;height:28px;flex-shrink:0}h1{font-size:18px;margin:0}p{font-size:13px;color:#94a3b8;margin:0 0 16px;line-height:1.5}.box{background:#0f172a;border:1px solid #1e293b;border-radius:10px;padding:12px 14px;margin-bottom:16px}.origin{font-family:ui-monospace,monospace;font-size:13px;word-break:break-all}.code{font-family:ui-monospace,monospace;font-size:28px;font-weight:700;letter-spacing:.2em;margin-top:8px}.row{display:flex;gap:8px;justify-content:flex-end}button{padding:9px 14px;border-radius:8px;font-weight:600;font-size:13px;cursor:pointer;border:1px solid #334155;background:#1e293b;color:#f1f5f9}.primary{background:#2563eb;border-color:#2563eb;color:#fff}#msg{margin-top:12px;font-size:13px}</style></head><body><main><div class="hdr">${BUILT_IN_LOGO_SVG}<h1>外部網站請求連線至本機 ai-chat</h1></div><p>請確認來源網址、連線裝置與 6 位數核對碼一致。同意後對方瀏覽器將自動彈出 Passkey 完成登入。</p><div class="box"><div class="origin">${safeOrigin}</div>${deviceLine}<div class="code">${safeCode}</div></div><div class="row"><button id="deny" type="button">拒絕</button><button id="approve" class="primary" type="button">同意連線並繼續 Passkey</button></div><div id="msg"></div><script>const origin=${JSON.stringify(origin || '')};const msg=document.getElementById('msg');async function act(ep,okText){const r=await fetch('/api/auth/'+ep,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({origin})});msg.textContent=r.ok?okText:'操作失敗';}document.getElementById('approve').onclick=()=>act('origin-approve','已同意授權！請切回原本的網站分頁完成 Passkey 驗證。');document.getElementById('deny').onclick=()=>act('origin-deny','已拒絕本次連線請求。');</script></body></html>`;
}

function serveStaticWeb(config, pathname, res, extraHeaders = {}) {
  if (fs.existsSync(config.webDistDir)) {
    const safeRel = path
      .normalize(pathname === '/' ? '/index.html' : pathname)
      .replace(/^(\.\.(\/|\\|$))+/, '');
    let filePath = path.join(config.webDistDir, safeRel);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(config.webDistDir, 'index.html');
    }
    if (fs.existsSync(filePath)) {
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        ...extraHeaders,
      });
      fs.createReadStream(filePath).pipe(res);
      return true;
    }
  }
  return false;
}

function openLocalBrowser(url) {
  const onDone = (err) => {
    if (err) {
      console.error(`[ai-chat] Failed to auto-open local browser for ${url}: ${err.message}`);
    }
  };
  if (process.platform === 'win32') {
    execFile('cmd', ['/c', 'start', '', url], onDone);
  } else if (process.platform === 'darwin') {
    // Always invoke macOS's native /usr/bin/open directly so terminal PATH shims (e.g. cmux) never hijack it
    const openBin = fs.existsSync('/usr/bin/open') ? '/usr/bin/open' : 'open';
    execFile(openBin, [url], onDone);
  } else {
    execFile('xdg-open', [url], onDone);
  }
}

/**
 * Multiplexes plain HTTP and TLS HTTPS on the exact same TCP port by peeking the first byte
 * (0x16 = TLS ClientHello Handshake). This keeps existing http://localhost tabs warning-free
 * while simultaneously serving https://<LAN_IP> for GitHub Pages /app + Passkey.
 */
function createDualProtocolServer(tlsCredentials, requestHandler) {
  const httpServer = http.createServer(requestHandler);
  const httpsServer = https.createServer(
    { key: tlsCredentials.key, cert: tlsCredentials.cert },
    requestHandler,
  );
  const activeSockets = new Set();
  const netServer = net.createServer((socket) => {
    activeSockets.add(socket);
    socket.once('close', () => activeSockets.delete(socket));
    let routed = false;
    const onError = () => {
      if (!socket.destroyed) socket.destroy();
    };
    socket.on('error', onError);
    socket.once('readable', () => {
      if (routed) return;
      const chunk = socket.read(1);
      if (chunk === null) return;
      routed = true;
      socket.off('error', onError);
      socket.unshift(chunk);
      if (chunk[0] === 0x16) {
        httpsServer.emit('connection', socket);
      } else {
        httpServer.emit('connection', socket);
      }
    });
  });
  netServer._httpServer = httpServer;
  netServer._httpsServer = httpsServer;
  netServer._activeSockets = activeSockets;
  return netServer;
}

function closeServerCleanly(srv) {
  if (!srv) return Promise.resolve();
  try {
    srv._httpServer?.closeAllConnections?.();
    srv._httpsServer?.closeAllConnections?.();
    srv.closeAllConnections?.();
    if (srv._activeSockets) {
      for (const s of srv._activeSockets) {
        try {
          s.destroy();
        } catch {
          // ignore
        }
      }
      srv._activeSockets.clear();
    }
  } catch {
    // ignore
  }
  return new Promise((resolve) => srv.close(() => resolve()));
}

export async function createApp(overrides = {}) {
  const config = resolveConfig(overrides);
  const tlsCredentials = config.tls
    ? overrides.tlsCredentials || ensureTlsCredentials(config)
    : null;
  const dualProtocol = Boolean(tlsCredentials);
  const lanProtocol = tlsCredentials ? 'https' : 'http';
  const store = new StateStore(config);
  const auth = new PasskeyAuthManager(config);
  const registry = overrides.registry || createDefaultRegistry(config, overrides);
  if (typeof registry.loadPlugins === 'function') {
    await registry.loadPlugins(config);
  }
  const autoOpenAuth =
    overrides.autoOpenAuth ??
    (process.env.AI_CHAT_AUTO_OPEN_AUTH !== '0' && !process.env.NODE_TEST_CONTEXT);
  const openAuthPrompt = overrides.openAuthPrompt || openLocalBrowser;
  const terminalLauncher = overrides.launchTerminal || launchInTerminal;
  const headlessStarter = overrides.startHeadlessNewSession || startHeadlessNewSession;
  const lastAuthPopupByOrigin = new Map();

  const index = new SessionIndex({
    registry,
    store,
    pollIntervalMs: overrides.pollIntervalMs ?? 2000,
  });
  const deliveryQueue = new DeliveryQueueService({
    store,
    index,
    registry,
    drainIntervalMs: overrides.drainIntervalMs ?? 2500,
  });
  const shellRunner =
    overrides.shellRunner ||
    new ShellRunnerService({
      store,
      defaultTimeoutMs: overrides.shellTimeoutMs,
      maxOutputBytes: overrides.shellMaxOutputBytes,
    });
  const capabilities = await detectCapabilities();
  const sseClients = new Map(); // res -> { origin, jti, credentialId, format: 'legacy' | 'v1' }
  let sseSeq = 0;
  const sseHistory = []; // ring buffer of last 200 { seq, eventName, payload, envelope }
  const SSE_HISTORY_MAX = 200;

  function formatSseMessage(entry, format = 'legacy') {
    const data = format === 'v1' ? entry.envelope : entry.payload;
    return `id: ${entry.seq}\nevent: ${entry.eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  }

  function broadcast(eventName, payload) {
    const seq = ++sseSeq;
    const envelope = {
      id: String(seq),
      type: eventName,
      version: '1',
      ts: new Date().toISOString(),
      sessionId:
        (payload &&
          typeof payload === 'object' &&
          (payload.sessionId || payload.item?.sessionId || payload.run?.sessionId)) ||
        null,
      payload,
    };
    const entry = { seq, eventName, payload, envelope };
    // Never buffer auth consent requests in replayable history
    if (!eventName.startsWith('auth.')) {
      sseHistory.push(entry);
      if (sseHistory.length > SSE_HISTORY_MAX) {
        sseHistory.splice(0, sseHistory.length - SSE_HISTORY_MAX);
      }
    }
    for (const [res, meta] of sseClients.entries()) {
      try {
        res.write(formatSseMessage(entry, meta.format));
      } catch {
        sseClients.delete(res);
      }
    }
  }

  function disconnectSseClients(predicate) {
    for (const [res, meta] of sseClients.entries()) {
      if (!predicate(meta)) continue;
      try {
        const revokedPayload = { reason: 'revoked' };
        const data =
          meta.format === 'v1'
            ? {
                id: String(++sseSeq),
                type: 'auth.revoked',
                version: '1',
                ts: new Date().toISOString(),
                sessionId: null,
                payload: revokedPayload,
              }
            : revokedPayload;
        res.write(`event: auth.revoked\ndata: ${JSON.stringify(data)}\n\n`);
        res.end();
      } catch {
        // ignore
      }
      sseClients.delete(res);
    }
  }

  index.on('index.updated', (p) => broadcast('index.updated', p));
  index.on('index.progress', (p) => broadcast('index.progress', p));
  index.on('session.updated', (p) => broadcast('session.updated', p));
  store.on('session.meta', (p) => broadcast('session.meta', p));
  store.on('queue.updated', (p) => broadcast('queue.updated', p));
  store.on('shell.updated', (p) => broadcast('shell.updated', p));
  store.on('todo.updated', (p) => broadcast('todo.updated', p));
  store.on('hibernation.updated', (p) => broadcast('hibernation.updated', p));
  store.on('settings.updated', (p) => broadcast('settings.updated', p));

  const extensionManager =
    overrides.extensionManager ||
    new ExtensionManager({ config, store, index, registry, broadcast });
  if (Array.isArray(overrides.extensions)) {
    for (const ext of overrides.extensions) {
      extensionManager.registerExtension(ext, 'programmatic');
    }
  }
  if (overrides.loadExternalAdapters !== false) {
    await extensionManager.loadFromDirectories([
      overrides.extensionsDir || config.extensionsDir,
      overrides.pluginsDir || config.pluginsDir,
    ]);
  }

  // Track attention state transitions so extensions receive `session.attention_changed`
  const prevAttentionBySession = new Map();
  const emitAttentionDiffs = () => {
    for (const s of index.listSessions()) {
      const prev = prevAttentionBySession.get(s.id);
      if (prev !== undefined && prev !== s.attention) {
        extensionManager
          .emitHook('session.attention_changed', {
            sessionId: s.id,
            previousAttention: prev,
            attention: s.attention,
            session: s,
          })
          .catch(() => {});
      }
      prevAttentionBySession.set(s.id, s.attention);
    }
  };
  index.on('index.updated', (p) => {
    emitAttentionDiffs();
    extensionManager.emitHook('index.updated', p).catch(() => {});
  });
  store.on('queue.updated', (p) => {
    extensionManager.emitHook('queue.updated', p).catch(() => {});
  });
  shellRunner.on('run.finished', (run) => {
    extensionManager
      .emitHook('shell.finished', { sessionId: run?.sessionId || null, run })
      .catch(() => {});
  });

  const handleRequest = async (req, res) => {
    const reqProtocol = req.socket?.encrypted ? 'https' : 'http';
    const origin = req.headers.origin;
    const localOrigin = isLocalOrigin(origin);
    const sameOrigin = isSameOriginRequest(origin, req.headers.host, reqProtocol);
    const trustedLocalOrSameOrigin = localOrigin || sameOrigin;
    const approvedExternalOrigin = Boolean(
      origin && !trustedLocalOrSameOrigin && auth.isOriginApproved(origin),
    );
    const reqUrl = new URL(
      req.url || '/',
      `${reqProtocol}://${req.headers.host || `${config.host}:${config.port}`}`,
    );
    const rawPathname = reqUrl.pathname;
    const isV1Api = rawPathname === '/api/v1' || rawPathname.startsWith('/api/v1/');
    const pathname = isV1Api ? `/api${rawPathname.slice('/api/v1'.length)}` : rawPathname;
    const isAuthHandshakeRoute =
      pathname === '/api/discover' ||
      pathname === '/api/openapi.json' ||
      pathname === '/openapi.json' ||
      pathname === '/api/tls/ca.pem' ||
      pathname === '/api/tls/ca.crt' ||
      pathname === '/api/tls/ca.mobileconfig' ||
      pathname === '/api/auth/origin-request' ||
      pathname === '/api/auth/origin-status' ||
      pathname.startsWith('/api/auth/passkey/');
    const corsHeaders = isV1Api ? { 'X-AI-Chat-API-Version': API_VERSION } : {};
    const authErrorCorsHeaders = origin
      ? {
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization, Last-Event-ID',
          'Access-Control-Allow-Private-Network': 'true',
          Vary: 'Origin',
        }
      : {};
    if (origin && (trustedLocalOrSameOrigin || approvedExternalOrigin || isAuthHandshakeRoute)) {
      Object.assign(corsHeaders, authErrorCorsHeaders);
    }

    if (req.method === 'OPTIONS') {
      // Always respond cleanly to CORS preflight so revoked origins can read the 401/403 status instead of seeing an opaque CORS network error!
      res.writeHead(204, authErrorCorsHeaders);
      res.end();
      return;
    }

    // Cross-origin protection: external origins MUST have local consent + valid Passkey token
    // except for the public origin-request / origin-status / passkey handshake endpoints.
    // Same-origin requests (e.g. phone opening https://<LAN_IP>:3847 directly and fetching
    // <script type="module" crossorigin> or same-origin API calls) are NOT cross-origin.
    let verifiedToken = null;
    if (origin && !trustedLocalOrSameOrigin && !isAuthHandshakeRoute) {
      if (!approvedExternalOrigin) {
        const cooldown = auth.getOriginCooldown(origin);
        return sendJson(
          res,
          403,
          {
            error: `Origin "${origin}" requires local approval first (POST /api/auth/origin-request).`,
            code: cooldown ? 'ORIGIN_COOLDOWN' : 'ORIGIN_NOT_APPROVED',
            ...(cooldown
              ? { cooldownUntil: cooldown.cooldownUntil, retryAfterSec: cooldown.retryAfterSec }
              : {}),
          },
          authErrorCorsHeaders,
        );
      }
      const authHeader = String(req.headers.authorization || '');
      const bearer = authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : pathname === '/api/events' ||
            pathname.startsWith('/api/uploads/') ||
            pathname === '/api/attachments/preview'
          ? String(reqUrl.searchParams.get('token') || '').trim()
          : '';
      verifiedToken = auth.verifyToken(bearer, origin);
      if (!verifiedToken) {
        return sendJson(
          res,
          401,
          {
            error: 'Passkey login required for cross-origin access.',
            code: 'AUTH_REQUIRED',
          },
          authErrorCorsHeaders,
        );
      }
    }

    try {
      // --- Auth & Origin Consent routes ---
      if (pathname === '/api/auth/origins' && req.method === 'GET') {
        if (origin && !localOrigin) {
          return sendJson(res, 403, { error: 'Origin management is localhost-only.' }, corsHeaders);
        }
        return sendJson(res, 200, auth.listOrigins(), corsHeaders);
      }

      if (pathname === '/api/auth/origin-status' && req.method === 'GET') {
        const targetOrigin = origin || reqUrl.searchParams.get('origin');
        if (!targetOrigin) return sendJson(res, 400, { error: 'origin is required' }, corsHeaders);
        const clientInfo = extractClientInfo(req);
        const lanAccessPolicy = store.getSettings().lanAccessPolicy || 'ask';
        return sendJson(
          res,
          200,
          {
            ...auth.getOriginStatus(targetOrigin),
            lanAccessPolicy,
            clientInfo: {
              ip: clientInfo.ip,
              deviceName: clientInfo.deviceName,
              isLanClient: clientInfo.isLanClient,
            },
          },
          corsHeaders,
        );
      }

      if (pathname === '/api/auth/origin-request' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const targetOrigin = origin || body.origin;
        if (!targetOrigin) return sendJson(res, 400, { error: 'Origin is required' }, corsHeaders);
        const clientInfo = extractClientInfo(req);
        const lanAccessPolicy = store.getSettings().lanAccessPolicy || 'ask';
        const result = auth.requestOriginAccess(targetOrigin, {
          userAgent: clientInfo.userAgent,
          clientIp: clientInfo.ip,
          deviceName: clientInfo.deviceName,
          isLanClient: clientInfo.isLanClient,
          autoApproveLan: lanAccessPolicy === 'allow',
        });
        const clientSummary = {
          ip: clientInfo.ip,
          deviceName: clientInfo.deviceName,
          isLanClient: clientInfo.isLanClient,
        };
        if (result.status === 'blocked_forever') {
          broadcast('auth.clients_updated', { type: 'request_blocked_forever', origin: result.origin });
          return sendJson(
            res,
            403,
            {
              ...result,
              lanAccessPolicy,
              clientInfo: clientSummary,
              error: `Origin "${result.origin}" is permanently blocked locally.`,
            },
            corsHeaders,
          );
        }
        if (result.status === 'cooldown') {
          broadcast('auth.clients_updated', { type: 'request_blocked_cooldown', origin: result.origin });
          // Strict anti-spam lockout: NEVER open a local browser popup or emit consent toast during cooldown!
          return sendJson(
            res,
            429,
            {
              ...result,
              lanAccessPolicy,
              clientInfo: clientSummary,
              error: `Origin "${result.origin}" was recently revoked or denied. Please wait ${result.retryAfterSec}s before requesting access again.`,
            },
            { ...corsHeaders, 'Retry-After': String(result.retryAfterSec) },
          );
        }
        if (result.status === 'approved' && result.autoApproved) {
          broadcast('auth.clients_updated', { type: 'origin_auto_approved', origin: result.origin });
        }
        let authorizeUrl = null;
        if (result.status === 'pending') {
          const addr = server.address();
          const boundPort = typeof addr === 'object' && addr ? addr.port : config.port;
          const localHost = getHealthProbeHost(config.host);
          const q = new URLSearchParams({
            origin: result.origin,
            code: result.code || '',
            device: clientInfo.deviceName,
            ip: clientInfo.ip,
          });
          // Always open local authorization popup over http:// on localhost so desktop browsers never hit a cert warning
          authorizeUrl = `http://${localHost}:${boundPort}/authorize?${q.toString()}`;
          broadcast('auth.origin_requested', { ...result, clientInfo: clientSummary });
          broadcast('auth.clients_updated', { type: 'origin_requested', origin: result.origin });
          const now = Date.now();
          const lastPopup = lastAuthPopupByOrigin.get(result.origin) || 0;
          if (
            autoOpenAuth &&
            (result.isNewRequest || body.forceOpen === true || now - lastPopup > 5_000)
          ) {
            lastAuthPopupByOrigin.set(result.origin, now);
            openAuthPrompt(authorizeUrl, result);
          }
        }
        return sendJson(
          res,
          200,
          { ...result, authorizeUrl, lanAccessPolicy, clientInfo: clientSummary },
          corsHeaders,
        );
      }

      if (pathname === '/api/auth/origin-approve' && req.method === 'POST') {
        if (origin && !localOrigin) {
          return sendJson(res, 403, { error: 'Origin approval MUST happen locally.' }, corsHeaders);
        }
        const body = await readJsonBody(req);
        if (!body.origin) return sendJson(res, 400, { error: 'origin is required' }, corsHeaders);
        const grant = auth.approveOrigin(body.origin, 'local-web');
        broadcast('auth.origin_approved', grant);
        return sendJson(res, 200, { ok: true, grant }, corsHeaders);
      }

      if (pathname === '/api/auth/origin-deny' && req.method === 'POST') {
        if (origin && !localOrigin) {
          return sendJson(res, 403, { error: 'Origin denial MUST happen locally.' }, corsHeaders);
        }
        const body = await readJsonBody(req);
        if (!body.origin) return sendJson(res, 400, { error: 'origin is required' }, corsHeaders);
        const denied = auth.denyOrigin(body.origin, {
          cooldownSec: body.cooldownSec ?? null,
          forever: Boolean(body.forever),
        });
        broadcast('auth.origin_denied', denied);
        broadcast('auth.clients_updated', { type: 'origin_denied', origin: denied.origin });
        return sendJson(res, 200, { ok: true, ...denied }, corsHeaders);
      }

      if (pathname === '/api/auth/origin-revoke' && req.method === 'POST') {
        if (origin && !localOrigin) {
          return sendJson(res, 403, { error: 'Origin revocation MUST happen locally.' }, corsHeaders);
        }
        const body = await readJsonBody(req);
        if (!body.origin) return sendJson(res, 400, { error: 'origin is required' }, corsHeaders);
        const normOrigin = auth.normalizeOrigin(body.origin);
        const ok = auth.revokeOrigin(normOrigin, {
          cooldownSec: body.cooldownSec ?? null,
          forever: Boolean(body.forever),
        });
        disconnectSseClients((m) => m.origin === normOrigin);
        broadcast('auth.clients_updated', { type: 'origin_revoked', origin: normOrigin });
        return sendJson(res, 200, { ok }, corsHeaders);
      }

      if (pathname === '/api/auth/passkey-revoke' && req.method === 'POST') {
        if (origin && !localOrigin) {
          return sendJson(res, 403, { error: 'Passkey revocation MUST happen locally.' }, corsHeaders);
        }
        const body = await readJsonBody(req);
        if (!body.credentialId) {
          return sendJson(res, 400, { error: 'credentialId is required' }, corsHeaders);
        }
        const ok = auth.revokePasskey(body.credentialId);
        disconnectSseClients((m) => m.credentialId === String(body.credentialId));
        broadcast('auth.clients_updated', { type: 'passkey_revoked', credentialId: body.credentialId });
        return sendJson(res, 200, { ok }, corsHeaders);
      }

      if (pathname === '/api/auth/session-revoke' && req.method === 'POST') {
        if (origin && !localOrigin) {
          return sendJson(res, 403, { error: 'Client session revocation MUST happen locally.' }, corsHeaders);
        }
        const body = await readJsonBody(req);
        if (!body.sessionId) {
          return sendJson(res, 400, { error: 'sessionId is required' }, corsHeaders);
        }
        const ok = auth.revokeClientSession(body.sessionId);
        disconnectSseClients((m) => m.jti === String(body.sessionId));
        broadcast('auth.clients_updated', { type: 'session_revoked', sessionId: body.sessionId });
        return sendJson(res, 200, { ok }, corsHeaders);
      }

      if (pathname === '/api/auth/revoke-all' && req.method === 'POST') {
        if (origin && !localOrigin) {
          return sendJson(res, 403, { error: 'Client revocation MUST happen locally.' }, corsHeaders);
        }
        const body = await readJsonBody(req);
        const summary = auth.revokeAll({
          cooldownSec: body.cooldownSec ?? null,
          forever: Boolean(body.forever),
        });
        disconnectSseClients((m) => Boolean(m.origin && !isLocalOrigin(m.origin)));
        broadcast('auth.clients_updated', { type: 'revoked_all', summary });
        return sendJson(res, 200, { ok: true, ...summary }, corsHeaders);
      }

      if (pathname === '/api/auth/cooldown-set' && req.method === 'POST') {
        if (origin && !localOrigin) {
          return sendJson(res, 403, { error: 'Cooldown management MUST happen locally.' }, corsHeaders);
        }
        const body = await readJsonBody(req);
        if (!body.origin) return sendJson(res, 400, { error: 'origin is required' }, corsHeaders);
        const normOrigin = auth.normalizeOrigin(body.origin);
        const cooldown = auth.setOriginCooldown(normOrigin, {
          cooldownSec: body.cooldownSec ?? null,
          forever: Boolean(body.forever),
          reason: body.reason || 'manual_block',
        });
        disconnectSseClients((m) => m.origin === normOrigin);
        broadcast('auth.clients_updated', { type: 'cooldown_set', origin: normOrigin, cooldown });
        return sendJson(res, 200, { ok: true, cooldown }, corsHeaders);
      }

      if (pathname === '/api/auth/cooldown-clear' && req.method === 'POST') {
        if (origin && !localOrigin) {
          return sendJson(res, 403, { error: 'Cooldown management MUST happen locally.' }, corsHeaders);
        }
        const body = await readJsonBody(req);
        auth.clearCooldown(body.origin || null);
        broadcast('auth.clients_updated', { type: 'cooldown_cleared', origin: body.origin || null });
        return sendJson(res, 200, { ok: true }, corsHeaders);
      }

      if (pathname === '/api/auth/passkey/register/options' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const targetOrigin = origin || body.origin;
        return sendJson(res, 200, auth.createRegistrationOptions(targetOrigin), corsHeaders);
      }

      if (pathname === '/api/auth/passkey/register/verify' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const targetOrigin = origin || body.origin;
        const clientInfo = extractClientInfo(req);
        const result = auth.verifyRegistration({
          ...body,
          origin: targetOrigin,
          userAgent: clientInfo.userAgent,
          clientIp: clientInfo.ip,
          deviceName: clientInfo.deviceName,
        });
        broadcast('auth.clients_updated', { type: 'passkey_registered', origin: targetOrigin });
        return sendJson(res, 200, result, corsHeaders);
      }

      if (pathname === '/api/auth/passkey/login/options' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const targetOrigin = origin || body.origin;
        return sendJson(res, 200, auth.createLoginOptions(targetOrigin), corsHeaders);
      }

      if (pathname === '/api/auth/passkey/login/verify' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const targetOrigin = origin || body.origin;
        const clientInfo = extractClientInfo(req);
        const result = auth.verifyLogin({
          ...body,
          origin: targetOrigin,
          userAgent: clientInfo.userAgent,
          clientIp: clientInfo.ip,
          deviceName: clientInfo.deviceName,
        });
        broadcast('auth.clients_updated', { type: 'client_logged_in', origin: targetOrigin });
        return sendJson(res, 200, result, corsHeaders);
      }

      // --- Streamable HTTP MCP endpoint ---
      if (pathname === '/mcp' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const rpcRes = await handleMcpJsonRpc(body, {
          index,
          store,
          registry,
          extensionManager,
          onOpenView: (target) => broadcast('ui.navigate', target),
        });
        if (!rpcRes) {
          res.writeHead(204, corsHeaders);
          res.end();
          return;
        }
        return sendJson(res, 200, rpcRes, corsHeaders);
      }

      // --- Local file uploads (saved under ~/.ai-chat/uploads, never ~/.claude) ---
      if (pathname === '/api/uploads' && req.method === 'POST') {
        const body = await readJsonBody(req, 22 * 1024 * 1024);
        const uploaded = saveUploadedFile(config, body);
        return sendJson(res, 201, { upload: uploaded }, corsHeaders);
      }

      const uploadMatch = pathname.match(/^\/api\/uploads\/([^/]+)\/([^/]+)$/);
      if (uploadMatch && req.method === 'GET') {
        const id = decodeURIComponent(uploadMatch[1]);
        const name = decodeURIComponent(uploadMatch[2]);
        const filePath = resolveUploadedFile(config, id, name);
        if (!filePath) return sendJson(res, 404, { error: 'Upload not found' }, corsHeaders);
        const ext = path.extname(filePath).toLowerCase();
        const isUnsafeInline = ext === '.html' || ext === '.svg' || ext === '.js' || ext === '.mjs';
        res.writeHead(200, {
          'Content-Type': isUnsafeInline ? 'application/octet-stream' : MIME_TYPES[ext] || 'application/octet-stream',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox",
          'Cache-Control': 'private, max-age=3600',
          ...corsHeaders,
        });
        fs.createReadStream(filePath).pipe(res);
        return;
      }

      // --- Hover-only Link Preview ---
      if (pathname === '/api/link-preview' && req.method === 'GET') {
        const targetUrl = reqUrl.searchParams.get('url') || '';
        const data = await fetchLinkPreview(targetUrl);
        return sendJson(res, 200, data, corsHeaders);
      }

      // --- Optional Jira & GitHub integrations ---
      if (pathname === '/api/integrations/status' && req.method === 'GET') {
        return sendJson(res, 200, await getIntegrationsStatus(), corsHeaders);
      }

      if (pathname === '/api/integrations/github/pr' && req.method === 'GET') {
        const repo = reqUrl.searchParams.get('repo') || '';
        const number = Number(reqUrl.searchParams.get('number') || 0);
        return sendJson(res, 200, await getGithubPrDetail({ repo, number }), corsHeaders);
      }

      if (pathname === '/api/integrations/github/issues' && req.method === 'GET') {
        const repo = reqUrl.searchParams.get('repo') || null;
        return sendJson(res, 200, await listGithubItems({ repo }), corsHeaders);
      }

      if (pathname === '/api/integrations/jira/issues' && req.method === 'GET') {
        const jql = reqUrl.searchParams.get('jql') || undefined;
        return sendJson(res, 200, await listJiraIssues({ jql }), corsHeaders);
      }
      // --- Public TLS CA certificate & Apple .mobileconfig profile for mobile trust setup ---
      if ((pathname === '/api/tls/ca.pem' || pathname === '/api/tls/ca.crt') && req.method === 'GET') {
        if (!tlsCredentials?.caCertPath || !fs.existsSync(tlsCredentials.caCertPath)) {
          return sendJson(res, 404, { error: 'TLS CA certificate is not available.' }, corsHeaders);
        }
        const pem = fs.readFileSync(tlsCredentials.caCertPath);
        const forceDownload = reqUrl.searchParams.get('download') === '1';
        res.writeHead(200, {
          'Content-Type': 'application/x-x509-ca-cert',
          'Content-Disposition': forceDownload
            ? 'attachment; filename="ai-chat-ca.pem"'
            : 'inline; filename="ai-chat-ca.crt"',
          'Cache-Control': 'no-store',
          ...corsHeaders,
        });
        res.end(pem);
        return;
      }

      if (pathname === '/api/tls/ca.mobileconfig' && req.method === 'GET') {
        if (!tlsCredentials?.caCertPath || !fs.existsSync(tlsCredentials.caCertPath)) {
          return sendJson(res, 404, { error: 'TLS CA certificate is not available.' }, corsHeaders);
        }
        const pem = fs.readFileSync(tlsCredentials.caCertPath, 'utf8');
        const profileXml = buildAppleMobileConfig(pem, getMdnsHostname() || os.hostname());
        res.writeHead(200, {
          'Content-Type': 'application/x-apple-aspen-config; charset=utf-8',
          'Content-Disposition': 'inline; filename="ai-chat-ca.mobileconfig"',
          'Cache-Control': 'no-store',
          ...corsHeaders,
        });
        res.end(profileXml);
        return;
      }

      // --- Public lightweight discovery beacon for localhost / LAN auto-scan ---
      if (pathname === '/api/discover' && req.method === 'GET') {
        const apiAddr = server.address();
        const apiPort = typeof apiAddr === 'object' && apiAddr ? apiAddr.port : config.port;
        const webAddr = webServer?.address?.();
        const resolvedWebPort = !config.serveWeb
          ? null
          : webServer
            ? typeof webAddr === 'object' && webAddr
              ? webAddr.port
              : config.webPort
            : apiPort;
        const lanBound = !isLoopbackHost(config.host);
        const lanUrls = buildLanUrls({ host: config.host, port: apiPort, protocol: lanProtocol });
        const httpLanUrls = buildLanUrls({ host: config.host, port: apiPort, protocol: 'http' });
        const displayHost = getHealthProbeHost(config.host);
        const clientInfo = extractClientInfo(req);
        const lanAccessPolicy = store.getSettings().lanAccessPolicy || 'ask';
        return sendJson(
          res,
          200,
          {
            ok: true,
            service: 'ai-chat',
            name: 'ai-chat',
            version: config.version,
            hostname: getMdnsHostname() || os.hostname(),
            host: config.host,
            port: apiPort,
            protocol: reqProtocol,
            dualProtocol,
            tls: Boolean(tlsCredentials),
            tlsSource: tlsCredentials?.source || null,
            caCertUrl: tlsCredentials?.caCertAvailable ? '/api/tls/ca.pem' : null,
            mobileConfigUrl: tlsCredentials?.caCertAvailable ? '/api/tls/ca.mobileconfig' : null,
            lanBound,
            lanUrls,
            httpLanUrls,
            lanAccessPolicy,
            clientInfo: {
              ip: clientInfo.ip,
              deviceName: clientInfo.deviceName,
              isLanClient: clientInfo.isLanClient,
            },
            mode: !config.serveWeb ? 'api-only' : webServer ? 'split' : 'combined',
            apiUrl: lanUrls[0] || `${reqProtocol}://${displayHost}:${apiPort}`,
            webUrl:
              resolvedWebPort !== null
                ? (lanBound ? buildLanUrls({ host: config.host, port: resolvedWebPort, protocol: reqProtocol })[0] : null) ||
                  `http://${displayHost}:${resolvedWebPort}`
                : null,
          },
          corsHeaders,
        );
      }

      // --- API routes ---
      if (pathname === '/api/health' && req.method === 'GET') {
        const defaultAdapter = registry.get('claude-code');
        const apiAddr = server.address();
        const apiPort = typeof apiAddr === 'object' && apiAddr ? apiAddr.port : config.port;
        const webAddr = webServer?.address?.();
        const resolvedWebPort = !config.serveWeb
          ? null
          : webServer
            ? typeof webAddr === 'object' && webAddr
              ? webAddr.port
              : config.webPort
            : apiPort;
        const lanBound = !isLoopbackHost(config.host);
        const lanUrls = buildLanUrls({ host: config.host, port: apiPort, protocol: lanProtocol });
        const httpLanUrls = buildLanUrls({ host: config.host, port: apiPort, protocol: 'http' });
        const displayHost = getHealthProbeHost(config.host);
        const lanAccessPolicy = store.getSettings().lanAccessPolicy || 'ask';
        return sendJson(
          res,
          200,
          {
            ok: true,
            name: 'ai-chat',
            version: config.version,
            hostname: getMdnsHostname() || os.hostname(),
            host: config.host,
            port: apiPort,
            protocol: reqProtocol,
            dualProtocol,
            tls: {
              enabled: Boolean(tlsCredentials),
              dualProtocol,
              source: tlsCredentials?.source || null,
              caCertAvailable: Boolean(tlsCredentials?.caCertAvailable),
              sans: tlsCredentials?.sans?.all || [],
            },
            lanBound,
            lanUrls,
            httpLanUrls,
            lanAccessPolicy,
            mode: !config.serveWeb ? 'api-only' : webServer ? 'split' : 'combined',
            serveWeb: config.serveWeb,
            apiUrl: `http://${displayHost}:${apiPort}`,
            httpsApiUrl: tlsCredentials ? `https://${displayHost}:${apiPort}` : null,
            webUrl: resolvedWebPort !== null ? `http://${displayHost}:${resolvedWebPort}` : null,
            pid: process.pid,
            uptimeSec: Math.round(process.uptime()),
            adapters: registry.list().map((a) => ({ id: a.id, name: a.displayName })),
            progress: index.progress,
            runningSessions: index.getRunningSessions().length,
            billing: defaultAdapter ? defaultAdapter.detectBilling() : null,
            authSummary: (() => {
              const info = auth.listOrigins();
              return {
                approvedOrigins: info.approved.length,
                pendingOrigins: info.pending.length,
                passkeys: info.passkeys.length,
                activeSessions: info.sessions.length,
              };
            })(),
            capabilities,
          },
          corsHeaders,
        );
      }

      if ((pathname === '/openapi.json' || pathname === '/api/openapi.json') && req.method === 'GET') {
        const apiAddr = server.address();
        const apiPort = typeof apiAddr === 'object' && apiAddr ? apiAddr.port : config.port;
        const hostHeader = req.headers.host || `${getHealthProbeHost(config.host)}:${apiPort}`;
        const spec = buildOpenApiSpec({
          version: config.version,
          serverUrl: `${reqProtocol}://${hostHeader}`,
          adapters: registry.listManifests ? registry.listManifests() : [],
          extensions: extensionManager.listManifests(),
        });
        return sendJson(res, 200, spec, corsHeaders);
      }

      if (pathname === '/api/capabilities' && req.method === 'GET') {
        const lanAccessPolicy = store.getSettings().lanAccessPolicy || 'ask';
        return sendJson(
          res,
          200,
          {
            apiVersion: API_VERSION,
            serverVersion: config.version,
            openapiUrl: '/api/v1/openapi.json',
            eventsUrl: '/api/v1/events',
            mcpUrl: '/mcp',
            customWebDir: Boolean(config.customWebDir),
            auth: {
              passkey: true,
              originConsent: true,
              lanAccessPolicy,
            },
            transports: {
              http: true,
              https: Boolean(tlsCredentials),
              dualProtocol,
              sse: true,
              sseLastEventId: true,
            },
            features: {
              shellCommands: true,
              queuePause: true,
              hibernation: true,
              pluggableAdapters: true,
              extensions: true,
              acp: true,
              mcpResources: true,
              openaiCompat: Boolean(config.openaiCompat),
            },
            adapters: registry.listManifests ? registry.listManifests() : [],
            extensions: extensionManager.listManifests(),
            security: getSecuritySummary(config),
            system: capabilities,
          },
          corsHeaders,
        );
      }

      if (pathname === '/api/events' && req.method === 'GET') {
        const format = isV1Api ? 'v1' : 'legacy';
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          ...corsHeaders,
        });
        const connectedSeq = ++sseSeq;
        const connectedPayload = {
          pid: process.pid,
          progress: index.progress,
          ...(isV1Api ? { apiVersion: API_VERSION } : {}),
        };
        const connectedData =
          format === 'v1'
            ? {
                id: String(connectedSeq),
                type: 'connected',
                version: '1',
                ts: new Date().toISOString(),
                sessionId: null,
                payload: connectedPayload,
              }
            : connectedPayload;
        res.write(`id: ${connectedSeq}\nevent: connected\ndata: ${JSON.stringify(connectedData)}\n\n`);

        // Replay buffered events strictly after Last-Event-ID (header or ?lastEventId query param)
        const rawLastId =
          req.headers['last-event-id'] ?? reqUrl.searchParams.get('lastEventId') ?? null;
        const lastIdNum = rawLastId !== null ? Number(rawLastId) : NaN;
        if (Number.isFinite(lastIdNum) && lastIdNum >= 0) {
          for (const entry of sseHistory) {
            if (entry.seq > lastIdNum) {
              res.write(formatSseMessage(entry, format));
            }
          }
        }

        sseClients.set(res, {
          origin: verifiedToken?.origin || origin || null,
          jti: verifiedToken?.jti || null,
          credentialId: verifiedToken?.credentialId || null,
          format,
        });
        const keepalive = setInterval(() => {
          try {
            res.write(': keepalive\n\n');
          } catch {
            clearInterval(keepalive);
            sseClients.delete(res);
          }
        }, 20_000);
        keepalive.unref?.();
        req.on('close', () => {
          clearInterval(keepalive);
          sseClients.delete(res);
        });
        return;
      }

      if (pathname === '/api/tree' && req.method === 'GET') {
        return sendJson(res, 200, index.getTree(), corsHeaders);
      }

      if (pathname === '/api/hibernation' && req.method === 'GET') {
        const all = index.listSessions();
        const active = all.filter((s) => Boolean(s.hibernated));
        const idleCandidates = all.filter(
          (s) => s.attention === 'idle' && s.runtimeKind !== 'ended' && !s.hibernated,
        );
        return sendJson(
          res,
          200,
          {
            active,
            idleCandidates,
            history: store.listHibernationHistory(),
          },
          corsHeaders,
        );
      }

      if (pathname === '/api/sessions/hibernate-idle' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const closeTerminal = body.closeTerminal !== false;
        const targetIds = Array.isArray(body.sessionIds) ? new Set(body.sessionIds) : null;
        const candidates = index.listSessions().filter((s) => {
          if (s.hibernated) return false;
          if (targetIds) return targetIds.has(s.id);
          return s.attention === 'idle' && s.runtimeKind !== 'ended';
        });

        const hibernated = [];
        const skipped = [];
        for (const s of candidates) {
          const adapter = registry.get(s.adapterId);
          if (!adapter) {
            skipped.push({ sessionId: s.id, reason: 'Adapter unavailable' });
            continue;
          }
          const detail = await index.getSessionDetail(s.id);
          const result = await adapter.controlSession(detail || s, {
            type: 'hibernate',
            closeTerminal,
            store,
          });
          if (result.ok) hibernated.push({ sessionId: s.id, title: s.title, data: result.data });
          else skipped.push({ sessionId: s.id, title: s.title, reason: result.error });
        }
        if (hibernated.length > 0) {
          await index.scan({ progressive: false }).catch(() => {});
        }
        return sendJson(res, 200, { hibernated, skipped }, corsHeaders);
      }

      // --- Dedicated AI Assistant Session & built-in MCP info (works on desktop & remote clients without ai-proxy) ---
      if (pathname === '/api/assistant' && req.method === 'GET') {
        const activePort = server?.address?.()?.port || config.port;
        const info = buildAssistantInfo({
          config,
          store,
          index,
          extensionManager,
          actualPort: activePort,
        });
        return sendJson(res, 200, info, corsHeaders);
      }

      if (pathname === '/api/assistant/session' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const activePort = server?.address?.()?.port || config.port;

        // 1. Unbind dedicated assistant session
        if (body.action === 'unbind' || ('sessionId' in body && !body.sessionId)) {
          store.updateSettings({ assistantSessionId: null });
          const info = buildAssistantInfo({ config, store, index, extensionManager, actualPort: activePort });
          return sendJson(res, 200, { ok: true, mode: 'unbound', ...info }, corsHeaders);
        }

        // 2. Bind an existing session as the dedicated AI Assistant session
        if (typeof body.sessionId === 'string' && body.sessionId.trim()) {
          const targetId = body.sessionId.trim();
          const summary = index.getSessionSummary(targetId);
          if (!summary) {
            return sendJson(res, 404, { ok: false, error: `Session not found: ${targetId}` }, corsHeaders);
          }
          store.updateSettings({ assistantSessionId: summary.id });
          const info = buildAssistantInfo({ config, store, index, extensionManager, actualPort: activePort });
          return sendJson(res, 200, { ok: true, mode: 'bound', ...info }, corsHeaders);
        }

        // 3. Start a dedicated new AI Assistant session wired directly to ai-chat's built-in MCP server
        const currentSettings = store.getSettings();
        const requestedAdapterId =
          typeof body.adapterId === 'string' && body.adapterId.trim()
            ? body.adapterId.trim()
            : currentSettings.defaultAdapter || 'claude-code';
        const selectedAdapter =
          registry.get(requestedAdapterId) || registry.get('claude-code') || registry.list()[0] || null;
        const adapterId = selectedAdapter ? selectedAdapter.id : requestedAdapterId;
        const rawPath =
          String(body.projectPath || '').trim() ||
          currentSettings.lastUsedWorkdir ||
          currentSettings.defaultWorkdirPath ||
          process.cwd();
        const projectPath = path.resolve(rawPath);
        const pathGuard = checkPathAccess(projectPath, { config });
        if (!pathGuard.ok) {
          return sendJson(res, 403, { ok: false, error: pathGuard.error, code: pathGuard.code }, corsHeaders);
        }
        if (!fs.existsSync(projectPath) || !fs.statSync(projectPath).isDirectory()) {
          return sendJson(
            res,
            400,
            { ok: false, error: `Project directory does not exist: ${projectPath}` },
            corsHeaders,
          );
        }

        const assistantMeta = buildAssistantInfo({
          config,
          store,
          index,
          extensionManager,
          actualPort: activePort,
        });
        const bootstrapPrompt = buildAssistantBootstrapPrompt({
          userPrompt: body.prompt,
          mcpUrl: assistantMeta.mcpUrl,
          mcpTools: assistantMeta.mcpTools.map((t) => t.name),
        });
        const model = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : '';
        const permissionMode =
          typeof body.permissionMode === 'string' && body.permissionMode.trim()
            ? body.permissionMode.trim()
            : '';

        let started = null;
        if (typeof selectedAdapter?.startNewSession === 'function') {
          started = await selectedAdapter.startNewSession({
            projectPath,
            prompt: bootstrapPrompt,
            model: model || null,
            permissionMode: permissionMode || null,
          });
        } else {
          started = await headlessStarter({
            adapter: selectedAdapter,
            adapterId,
            projectPath,
            prompt: bootstrapPrompt,
            model: model || null,
            permissionMode: permissionMode || null,
            mcpConfigPath: assistantMeta.mcpConfigPath,
            index,
            onComplete: () => {
              index.scan({ progressive: false }).catch(() => {});
            },
          });
        }

        if (!started?.ok || !started.sessionId) {
          const code = started?.code === 'ENOENT' ? 'CLI_NOT_AVAILABLE' : started?.code || 'LAUNCH_FAILED';
          return sendJson(
            res,
            code === 'CLI_NOT_AVAILABLE' ? 422 : 500,
            {
              ok: false,
              code,
              error:
                started?.error ||
                `Could not start dedicated AI Assistant session with adapter "${adapterId}". You can bind an existing session instead.`,
            },
            corsHeaders,
          );
        }

        await index.scan({ progressive: false }).catch(() => {});
        const resolvedSession = index.getSessionSummary(started.sessionId);
        const finalSessionId = resolvedSession ? resolvedSession.id : started.sessionId;
        store.updateSettings({ assistantSessionId: finalSessionId });
        if (!store.getSessionMeta(finalSessionId).title) {
          store.updateSessionMeta(finalSessionId, { title: 'AI 助理 · Workspace Assistant' });
        }
        const updatedInfo = buildAssistantInfo({
          config,
          store,
          index,
          extensionManager,
          actualPort: activePort,
        });
        return sendJson(
          res,
          200,
          {
            ok: true,
            mode: 'headless',
            adapterId,
            projectPath,
            ...updatedInfo,
          },
          corsHeaders,
        );
      }

      if (pathname === '/api/sessions/new' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const requestedAdapterId =
          typeof body.adapterId === 'string' && body.adapterId.trim()
            ? body.adapterId.trim()
            : 'claude-code';
        const selectedAdapter =
          registry.get(requestedAdapterId) || registry.get('claude-code') || registry.list()[0] || null;
        const adapterId = selectedAdapter ? selectedAdapter.id : requestedAdapterId;
        const rawPath = String(body.projectPath || '').trim() || process.cwd();
        const projectPath = path.resolve(rawPath);
        const pathGuard = checkPathAccess(projectPath, { config });
        if (!pathGuard.ok) {
          return sendJson(
            res,
            403,
            { error: pathGuard.error, code: pathGuard.code },
            corsHeaders,
          );
        }
        if (!fs.existsSync(projectPath) || !fs.statSync(projectPath).isDirectory()) {
          return sendJson(
            res,
            400,
            { error: `Project directory does not exist: ${projectPath}` },
            corsHeaders,
          );
        }
        const prompt = String(body.prompt || '').trim();
        const model = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : '';
        const permissionMode =
          typeof body.permissionMode === 'string' && body.permissionMode.trim()
            ? body.permissionMode.trim()
            : '';
        const mode = body.mode === 'headless' ? 'headless' : 'terminal';
        const command = buildNewSessionCommand({
          adapter: selectedAdapter,
          adapterId,
          cwd: projectPath,
          prompt,
          model,
          permissionMode,
        });
        const title = `${path.basename(projectPath)} · ${adapterId}`;

        // Remember last used working directory automatically for global New Chat defaults
        store.updateSettings({ lastUsedWorkdir: projectPath });

        // Direct-in-Messenger headless new conversation (no terminal window required!)
        if (mode === 'headless' && prompt) {
          if (typeof selectedAdapter?.startNewSession === 'function') {
            const started = await selectedAdapter.startNewSession({
              projectPath,
              prompt,
              model: model || null,
              permissionMode: permissionMode || null,
            });
            if (started?.ok) {
              await index.scan({ progressive: false }).catch(() => {});
              return sendJson(
                res,
                200,
                {
                  ok: true,
                  mode: 'headless',
                  sessionId: started.sessionId || null,
                  adapterId,
                  projectPath,
                  projectName: path.basename(projectPath),
                  launchedIn: 'acp',
                  command,
                  error: null,
                },
                corsHeaders,
              );
            }
            return sendJson(
              res,
              500,
              {
                ok: false,
                mode: 'headless',
                sessionId: null,
                adapterId,
                projectPath,
                projectName: path.basename(projectPath),
                launchedIn: null,
                command,
                error: started?.error || `Failed to start ${adapterId} session`,
              },
              corsHeaders,
            );
          }
          const started = await headlessStarter({
            adapter: selectedAdapter,
            adapterId,
            projectPath,
            prompt,
            model: model || null,
            permissionMode: permissionMode || null,
            index,
            onComplete: () => {
              index.scan({ progressive: false }).catch(() => {});
            },
          });
          if (started.ok) {
            return sendJson(
              res,
              200,
              {
                ok: true,
                mode: 'headless',
                sessionId: started.sessionId || null,
                adapterId,
                projectPath,
                projectName: path.basename(projectPath),
                launchedIn: 'headless',
                command,
                error: null,
              },
              corsHeaders,
            );
          }
          // If headless failed (and binary wasn't missing), auto-fallback to launching in terminal!
          if (started.code !== 'ENOENT') {
            const launch = await terminalLauncher({ cwd: projectPath, command, title });
            if (launch.ok) {
              setTimeout(() => {
                index.scan({ progressive: false }).catch(() => {});
              }, 1200).unref?.();
              return sendJson(
                res,
                200,
                {
                  ok: true,
                  mode: 'terminal',
                  sessionId: null,
                  adapterId,
                  projectPath,
                  projectName: path.basename(projectPath),
                  launchedIn: launch.launchedIn,
                  command,
                  error: null,
                },
                corsHeaders,
              );
            }
          }
          return sendJson(
            res,
            500,
            {
              ok: false,
              mode: 'headless',
              sessionId: null,
              adapterId,
              projectPath,
              projectName: path.basename(projectPath),
              launchedIn: null,
              command,
              error: started.error || 'Failed to start new conversation',
            },
            corsHeaders,
          );
        }

        const launch = await terminalLauncher({
          cwd: projectPath,
          command,
          title,
        });
        // Trigger background refresh shortly after launch so the new session appears promptly
        setTimeout(() => {
          index.scan({ progressive: false }).catch(() => {});
        }, 1200).unref?.();
        return sendJson(
          res,
          launch.ok ? 200 : 500,
          {
            ok: launch.ok,
            mode: 'terminal',
            sessionId: null,
            adapterId,
            projectPath,
            projectName: path.basename(projectPath),
            launchedIn: launch.launchedIn,
            command,
            error: launch.error || null,
          },
          corsHeaders,
        );
      }

      if (pathname === '/api/extensions' && req.method === 'GET') {
        return sendJson(
          res,
          200,
          {
            extensions: extensionManager.listManifests(),
            pluginDirs: {
              extensions: config.extensionsDir,
              plugins: config.pluginsDir,
            },
            errors: extensionManager.errors,
          },
          corsHeaders,
        );
      }

      const extRouteMatch = pathname.match(/^\/api\/ext\/([^/]+)(\/.*)?$/);
      if (extRouteMatch) {
        const extId = decodeURIComponent(extRouteMatch[1]);
        const subPath = extRouteMatch[2] || '/';
        const query = Object.fromEntries(reqUrl.searchParams.entries());
        const extRes = await extensionManager.handleHttpRoute({
          extId,
          subPath,
          method: req.method,
          req,
          query,
          readJsonBody,
        });
        if (!extRes) {
          return sendJson(res, 404, { error: `Extension route not found: ${extId}${subPath}` }, corsHeaders);
        }
        return sendJson(res, extRes.statusCode || 200, extRes.body, corsHeaders);
      }

      if (pathname === '/api/adapters' && req.method === 'GET') {
        return sendJson(
          res,
          200,
          {
            adapters: registry.listManifests
              ? registry.listManifests()
              : registry.list().map((a) => ({ id: a.id, displayName: a.displayName })),
            pluginDirs: {
              json: config.adaptersDir,
              plugins: config.pluginsDir,
            },
            errors: Array.isArray(registry.pluginErrors) ? registry.pluginErrors : [],
          },
          corsHeaders,
        );
      }

      if (pathname === '/api/skills' && req.method === 'GET') {
        const projectPath = reqUrl.searchParams.get('projectPath') || null;
        const skills = discoverLocalSkills({
          projectPath,
          claudeDir: config.claudeDir,
        });
        return sendJson(res, 200, { skills }, corsHeaders);
      }

      if (pathname === '/api/sessions' && req.method === 'GET') {
        const filters = {
          projectId: reqUrl.searchParams.get('projectId') || null,
          attention: reqUrl.searchParams.get('attention') || null,
          unread: reqUrl.searchParams.get('unread') === 'true' ? true : null,
          waiting: reqUrl.searchParams.get('waiting') === 'true' ? true : null,
          pinned: reqUrl.searchParams.get('pinned') === 'true' ? true : null,
        };
        return sendJson(
          res,
          200,
          {
            sessions: index.listSessions(filters),
            progress: index.progress,
          },
          corsHeaders,
        );
      }

      const sessionSearchMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/search$/);
      if (sessionSearchMatch && req.method === 'GET') {
        const sessionId = decodeURIComponent(sessionSearchMatch[1]);
        const detail = await index.getSessionDetail(sessionId);
        if (!detail) return sendJson(res, 404, { error: 'Session not found' }, corsHeaders);
        const result = searchSessionMessages(detail.messages, {
          query: reqUrl.searchParams.get('q') || '',
          role: reqUrl.searchParams.get('role') || 'all',
          includeThinking: reqUrl.searchParams.get('includeThinking') === 'true',
          offset: Number(reqUrl.searchParams.get('offset') || 0),
          limit: Number(reqUrl.searchParams.get('limit') || 30),
        });
        return sendJson(res, 200, result, corsHeaders);
      }

      const sessionMatch = pathname.match(/^\/api\/sessions\/([^/]+)$/);
      if (sessionMatch) {
        const sessionId = decodeURIComponent(sessionMatch[1]);
        if (req.method === 'GET') {
          const detail = await index.getSessionDetail(sessionId);
          if (!detail) return sendJson(res, 404, { error: 'Session not found' }, corsHeaders);
          index.watchActiveSession(sessionId);
          const mentionedPrs = extractMentionedPrs(detail.messages, detail.projectPath);
          const githubRepo = detectGithubRepoFromPath(detail.projectPath);
          const resources = extractSessionResources(detail.messages, detail.projectPath, {
            queue: detail.queue || [],
            uploadsDir: config.uploadsDir,
            sessionId,
          });

          const allMessages = detail.messages || [];
          const totalMessages = allMessages.length;
          const limitParam = reqUrl.searchParams.get('limit');
          const beforeParam = reqUrl.searchParams.get('before');
          const fromIndexParam = reqUrl.searchParams.get('fromIndex');

          let startIndex = 0;
          let endIndex = totalMessages;
          let slicedMessages = allMessages;

          if (fromIndexParam !== null) {
            const parsedFrom = Number(fromIndexParam);
            if (Number.isFinite(parsedFrom)) {
              startIndex = Math.max(0, Math.min(totalMessages, Math.floor(parsedFrom)));
              slicedMessages = allMessages.slice(startIndex, totalMessages);
            }
          } else if (limitParam !== null) {
            const limitNum = Math.min(500, Math.max(1, Number(limitParam) || 120));
            const beforeNum =
              beforeParam !== null && Number.isFinite(Number(beforeParam))
                ? Math.max(0, Math.min(totalMessages, Math.floor(Number(beforeParam))))
                : totalMessages;
            endIndex = beforeNum;
            startIndex = Math.max(0, endIndex - limitNum);
            slicedMessages = allMessages.slice(startIndex, endIndex);
          }

          return sendJson(
            res,
            200,
            {
              ...detail,
              messages: slicedMessages,
              pagination: {
                totalMessages,
                startIndex,
                endIndex,
                hasMoreBefore: startIndex > 0,
              },
              githubRepo,
              mentionedPrs,
              resources,
              shellRuns: store.listShellRuns(sessionId),
            },
            corsHeaders,
          );
        }
        if (req.method === 'PATCH') {
          const body = await readJsonBody(req);
          // Editing a non-empty draft in the composer also counts as reading the conversation
          if (typeof body.draft === 'string' && body.draft.length > 0 && body.unread === undefined) {
            body.unread = false;
          }
          if (body.unread === false && !body.lastReadAt) {
            const current = index.getSessionSummary(sessionId);
            const activityMs = current?.lastActivityAt ? new Date(current.lastActivityAt).getTime() : 0;
            body.lastReadAt = new Date(Math.max(Date.now(), Number.isFinite(activityMs) ? activityMs : 0)).toISOString();
          }
          const meta = store.updateSessionMeta(sessionId, body);
          return sendJson(res, 200, { sessionId, meta }, corsHeaders);
        }
      }

      const shellCancelMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/shell\/([^/]+)\/cancel$/);
      if (shellCancelMatch && req.method === 'POST') {
        const sessionId = decodeURIComponent(shellCancelMatch[1]);
        const runId = decodeURIComponent(shellCancelMatch[2]);
        const existing = store.getShellRun(runId);
        if (!existing || existing.sessionId !== sessionId) {
          return sendJson(res, 404, { error: 'Shell run not found' }, corsHeaders);
        }
        const cancelled = shellRunner.cancelRun(runId);
        return sendJson(
          res,
          200,
          { ok: true, cancelled, run: store.getShellRun(runId) },
          corsHeaders,
        );
      }

      const shellItemMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/shell\/([^/]+)$/);
      if (shellItemMatch && req.method === 'DELETE') {
        const sessionId = decodeURIComponent(shellItemMatch[1]);
        const runId = decodeURIComponent(shellItemMatch[2]);
        const existing = store.getShellRun(runId);
        if (!existing || existing.sessionId !== sessionId) {
          return sendJson(res, 404, { error: 'Shell run not found' }, corsHeaders);
        }
        if (shellRunner.isRunning(runId)) {
          shellRunner.cancelRun(runId);
        }
        const ok = store.removeShellRun(runId);
        return sendJson(res, ok ? 200 : 404, { ok }, corsHeaders);
      }

      const sessionShellMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/shell$/);
      if (sessionShellMatch) {
        const sessionId = decodeURIComponent(sessionShellMatch[1]);
        if (req.method === 'GET') {
          return sendJson(res, 200, { runs: store.listShellRuns(sessionId) }, corsHeaders);
        }
        if (req.method === 'POST') {
          if (!isDirectLoopbackRequest(req) && !config.allowLanShell) {
            return sendJson(
              res,
              403,
              {
                error:
                  'Shell execution from LAN or remote browser clients is disabled by default for host safety. Run inside Docker or pass --allow-lan-shell to opt in.',
                code: 'LAN_SHELL_DISABLED',
              },
              corsHeaders,
            );
          }
          const summary = index.getSessionSummary(sessionId);
          if (!summary) return sendJson(res, 404, { error: 'Session not found' }, corsHeaders);
          const body = await readJsonBody(req);
          const command = String(body.command ?? '').trim();
          if (!command) {
            return sendJson(res, 400, { error: 'Command cannot be empty' }, corsHeaders);
          }
          const settings = store.getSettings();
          const targetCwd = body.cwd || summary.projectPath;
          if (targetCwd && path.isAbsolute(targetCwd)) {
            const cwdGuard = checkPathAccess(targetCwd, { config });
            if (!cwdGuard.ok) {
              return sendJson(
                res,
                403,
                { error: cwdGuard.error, code: cwdGuard.code },
                corsHeaders,
              );
            }
          }
          const run = shellRunner.runCommand({
            sessionId,
            command,
            cwd: targetCwd,
            fallbackCwd: settings.defaultWorkdirPath || settings.lastUsedWorkdir || null,
            timeoutMs: body.timeoutMs,
          });
          // Mark session read & clear draft just like submitting a message
          const activityMs = summary.lastActivityAt ? new Date(summary.lastActivityAt).getTime() : 0;
          const metaUpdate = {
            unread: false,
            lastReadAt: new Date(
              Math.max(Date.now(), Number.isFinite(activityMs) ? activityMs : 0),
            ).toISOString(),
          };
          if (body.clearDraft !== false) {
            metaUpdate.draft = '';
            metaUpdate.draftQuoteId = null;
          }
          store.updateSessionMeta(sessionId, metaUpdate);
          return sendJson(res, 200, { ok: true, run }, corsHeaders);
        }
      }

      const sendMsgMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/messages$/);
      if (sendMsgMatch && req.method === 'POST') {
        const sessionId = decodeURIComponent(sendMsgMatch[1]);
        const body = await readJsonBody(req);
        const result = await deliveryQueue.sendMessage(sessionId, {
          text: body.text ?? '',
          quoteId: body.quoteId || null,
          kind: body.kind || 'reply',
          payload: body.payload || null,
        });
        // Atomically mark session as read and clear persisted draft & attachments once the message is sent
        const current = index.getSessionSummary(sessionId);
        const activityMs = current?.lastActivityAt ? new Date(current.lastActivityAt).getTime() : 0;
        const metaUpdate = {
          unread: false,
          lastReadAt: new Date(Math.max(Date.now(), Number.isFinite(activityMs) ? activityMs : 0)).toISOString(),
        };
        if (body.clearDraft !== false) {
          metaUpdate.draft = '';
          metaUpdate.draftQuoteId = null;
          metaUpdate.draftAttachments = [];
        }
        store.updateSessionMeta(sessionId, metaUpdate);
        return sendJson(res, result.ok ? 200 : 409, result, corsHeaders);
      }

      const controlMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/control$/);
      if (controlMatch && req.method === 'POST') {
        const sessionId = decodeURIComponent(controlMatch[1]);
        const detail = await index.getSessionDetail(sessionId);
        if (!detail) return sendJson(res, 404, { error: 'Session not found' }, corsHeaders);
        const adapter = registry.get(detail.adapterId);
        if (!adapter) return sendJson(res, 400, { error: 'Adapter unavailable' }, corsHeaders);
        const body = await readJsonBody(req);
        const result = await adapter.controlSession(detail, { ...body, store });
        if (result.ok && (body.type === 'hibernate' || body.type === 'wake')) {
          await index.scan({ progressive: false }).catch(() => {});
        }
        return sendJson(res, result.ok ? 200 : 409, result, corsHeaders);
      }

      const sessionQueueMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/queue$/);
      if (sessionQueueMatch && req.method === 'DELETE') {
        const sessionId = decodeURIComponent(sessionQueueMatch[1]);
        const deliveryFilter = reqUrl.searchParams.get('delivery') || null;
        const items = store.listQueue(sessionId);
        let removed = 0;
        for (const item of items) {
          if (deliveryFilter && item.delivery !== deliveryFilter) continue;
          if (item.delivery === 'queued' || item.delivery === 'failed') {
            if (store.removeQueueItem(item.id)) removed += 1;
          }
        }
        return sendJson(res, 200, { ok: true, removed }, corsHeaders);
      }

      const queueMatch = pathname.match(/^\/api\/queue\/([^/]+)$/);
      if (queueMatch) {
        const queueId = decodeURIComponent(queueMatch[1]);
        if (req.method === 'PATCH') {
          const existing = store.listQueue().find((q) => q.id === queueId);
          if (!existing) return sendJson(res, 404, { error: 'Queue item not found' }, corsHeaders);
          if (existing.delivery !== 'queued' && existing.delivery !== 'failed') {
            return sendJson(
              res,
              409,
              { error: `Cannot edit queue item in "${existing.delivery}" state` },
              corsHeaders,
            );
          }
          const body = await readJsonBody(req);
          const patch = {};
          if ('text' in body) {
            const nextText = String(body.text ?? '').trim();
            if (!nextText) {
              return sendJson(res, 400, { error: 'Queue message text cannot be empty' }, corsHeaders);
            }
            patch.text = nextText;
          }
          if (typeof body.paused === 'boolean') {
            patch.paused = body.paused;
            if (body.paused) {
              patch.pausedReason =
                body.pausedReason === 'editing' || body.pausedReason === 'manual'
                  ? body.pausedReason
                  : 'manual';
            } else {
              patch.pausedReason = null;
            }
          }
          if (body.retry === true) {
            patch.delivery = 'queued';
            patch.error = null;
            patch.paused = false;
            patch.pausedReason = null;
          }
          const item = store.updateQueueItem(queueId, patch);
          if (body.retry === true || (body.paused === false && existing.paused)) {
            deliveryQueue.drainAll().catch(() => {});
          }
          return sendJson(res, 200, { ok: true, item }, corsHeaders);
        }
        if (req.method === 'DELETE') {
          const ok = store.removeQueueItem(queueId);
          return sendJson(res, ok ? 200 : 404, { ok }, corsHeaders);
        }
      }

      if (pathname === '/api/search' && req.method === 'GET') {
        const q = reqUrl.searchParams.get('q') || '';
        const sessionId = reqUrl.searchParams.get('sessionId') || null;
        const limit = Math.min(200, Math.max(1, Number(reqUrl.searchParams.get('limit') || 50)));
        const result = await searchWorkspace({ index, store, query: q, sessionId, limit });
        return sendJson(res, 200, result, corsHeaders);
      }

      if (pathname === '/api/timeline' && req.method === 'GET') {
        const sessionId = reqUrl.searchParams.get('sessionId') || null;
        const limit = Math.min(500, Math.max(1, Number(reqUrl.searchParams.get('limit') || 200)));
        const data = await getTimeline({ index, sessionId, limit });
        if (!data) return sendJson(res, 404, { error: 'Session not found' }, corsHeaders);
        return sendJson(res, 200, data, corsHeaders);
      }

      if (pathname === '/api/usage' && req.method === 'GET') {
        const sessionId = reqUrl.searchParams.get('sessionId') || null;
        const data = await getUsageAnalytics({ index, registry, sessionId });
        if (!data) return sendJson(res, 404, { error: 'Session not found' }, corsHeaders);
        return sendJson(res, 200, data, corsHeaders);
      }

      if (pathname === '/api/settings' && req.method === 'GET') {
        return sendJson(res, 200, { settings: store.getSettings() }, corsHeaders);
      }

      if (pathname === '/api/settings' && req.method === 'PATCH') {
        const body = await readJsonBody(req);
        const allowed = {};
        if (['zh-TW', 'en', 'ja', 'ko'].includes(body.locale)) allowed.locale = body.locale;
        if (body.theme === 'light' || body.theme === 'dark' || body.theme === 'system') {
          allowed.theme = body.theme;
        }
        if (body.sendShortcut === 'enter' || body.sendShortcut === 'shift_enter') {
          allowed.sendShortcut = body.sendShortcut;
        }
        if (typeof body.defaultAdapter === 'string' && registry.get(body.defaultAdapter.trim())) {
          allowed.defaultAdapter = body.defaultAdapter.trim();
        }
        if (body.defaultWorkdirMode === 'last_used' || body.defaultWorkdirMode === 'fixed') {
          allowed.defaultWorkdirMode = body.defaultWorkdirMode;
        }
        if (typeof body.defaultWorkdirPath === 'string') {
          allowed.defaultWorkdirPath = body.defaultWorkdirPath.trim();
        }
        if (typeof body.lastUsedWorkdir === 'string') {
          allowed.lastUsedWorkdir = body.lastUsedWorkdir.trim();
        }
        if (typeof body.defaultModel === 'string') {
          allowed.defaultModel = body.defaultModel.trim();
        }
        if (typeof body.defaultPermissionMode === 'string') {
          allowed.defaultPermissionMode = body.defaultPermissionMode.trim() || 'default';
        }
        if (body.sendShortcut === 'enter' || body.sendShortcut === 'shift_enter') {
          allowed.sendShortcut = body.sendShortcut;
        }
        if (typeof body.defaultChatTheme === 'string' && CANONICAL_CHAT_THEMES.includes(body.defaultChatTheme)) {
          allowed.defaultChatTheme = body.defaultChatTheme;
        }
        if (
          (body.lanAccessPolicy === 'ask' || body.lanAccessPolicy === 'allow') &&
          (!origin || localOrigin)
        ) {
          allowed.lanAccessPolicy = body.lanAccessPolicy;
        }
        if (body.composerMaxHeight !== undefined) {
          const parsedMax = Number(body.composerMaxHeight);
          if (Number.isFinite(parsedMax)) {
            allowed.composerMaxHeight = Math.min(500, Math.max(100, Math.round(parsedMax)));
          }
        }
        if (typeof body.showSidebarAvatars === 'boolean') {
          allowed.showSidebarAvatars = body.showSidebarAvatars;
        }
        if (typeof body.showChatAvatars === 'boolean') {
          allowed.showChatAvatars = body.showChatAvatars;
        }
        const settings = store.updateSettings(allowed);
        return sendJson(res, 200, { settings }, corsHeaders);
      }

      if (pathname === '/api/todos' && req.method === 'GET') {
        return sendJson(res, 200, { todos: store.listTodos() }, corsHeaders);
      }

      if (pathname === '/api/todos' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const todo = store.addTodo(body);
        return sendJson(res, 201, { todo }, corsHeaders);
      }

      const todoMatch = pathname.match(/^\/api\/todos\/([^/]+)$/);
      if (todoMatch) {
        const todoId = decodeURIComponent(todoMatch[1]);
        if (req.method === 'PATCH') {
          const body = await readJsonBody(req);
          const todo = store.updateTodo(todoId, body);
          if (!todo) return sendJson(res, 404, { error: 'Todo not found' }, corsHeaders);
          return sendJson(res, 200, { todo }, corsHeaders);
        }
        if (req.method === 'DELETE') {
          const ok = store.deleteTodo(todoId);
          if (!ok) return sendJson(res, 404, { error: 'Todo not found' }, corsHeaders);
          return sendJson(res, 200, { ok: true }, corsHeaders);
        }
      }

      if (pathname === '/api/attachments/preview' && req.method === 'GET') {
        const rawPath = reqUrl.searchParams.get('path') || '';
        const sessionId = reqUrl.searchParams.get('sessionId') || '';
        const format = reqUrl.searchParams.get('format') || 'raw';
        if (!rawPath) {
          return sendJson(res, 400, { error: 'path parameter is required' }, corsHeaders);
        }
        const resolved = path.resolve(rawPath);
        const normalizedUploads = config.uploadsDir ? path.resolve(config.uploadsDir) : null;
        const legacyUploads = path.resolve(os.homedir(), '.ai-bro', 'uploads');

        const isUploadedFile =
          Boolean(normalizedUploads && resolved.startsWith(normalizedUploads + path.sep)) ||
          resolved.startsWith(legacyUploads + path.sep);

        // Always enforce sensitive-file denylist (with symlink realpath resolution) before any read!
        // Uploaded attachments in ~/.ai-chat/uploads bypass allowedRoots, while session file links obey allowedRoots.
        const pathGuard = checkPathAccess(resolved, {
          config,
          bypassAllowedRoots: isUploadedFile,
        });
        if (!pathGuard.ok) {
          return sendJson(
            res,
            403,
            { error: pathGuard.error, code: pathGuard.code },
            corsHeaders,
          );
        }

        let allowed = isUploadedFile;

        if (!allowed && sessionId) {
          const detail = await index.getSessionDetail(sessionId);
          if (detail) {
            const resObj = extractSessionResources(detail.messages, detail.projectPath, {
              queue: detail.queue || [],
              uploadsDir: config.uploadsDir,
              sessionId,
            });
            allowed = resObj.attachments.some((a) => path.resolve(a.path) === resolved);
          }
        }

        if (!allowed) {
          return sendJson(res, 403, { error: 'Attachment preview not authorized for this path' }, corsHeaders);
        }
        if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
          return sendJson(res, 404, { error: 'Attachment file not found' }, corsHeaders);
        }

        const stat = fs.statSync(resolved);
        const ext = path.extname(resolved).toLowerCase();
        const name = path.basename(resolved);
        const previewMimeMap = {
          ...MIME_TYPES,
          '.jpeg': 'image/jpeg',
          '.gif': 'image/gif',
          '.bmp': 'image/bmp',
          '.avif': 'image/avif',
          '.pdf': 'application/pdf',
          '.txt': 'text/plain; charset=utf-8',
          '.md': 'text/markdown; charset=utf-8',
          '.ts': 'text/plain; charset=utf-8',
          '.tsx': 'text/plain; charset=utf-8',
          '.py': 'text/plain; charset=utf-8',
          '.go': 'text/plain; charset=utf-8',
          '.rs': 'text/plain; charset=utf-8',
          '.yaml': 'text/plain; charset=utf-8',
          '.yml': 'text/plain; charset=utf-8',
          '.log': 'text/plain; charset=utf-8',
          '.csv': 'text/csv; charset=utf-8',
        };
        const mimeType = previewMimeMap[ext] || 'application/octet-stream';
        const isImage = /^\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(ext);
        const isPdf = ext === '.pdf';

        if (format === 'json') {
          const rawUrl = `/api/attachments/preview?sessionId=${encodeURIComponent(sessionId)}&path=${encodeURIComponent(rawPath)}`;
          if (isImage) {
            return sendJson(
              res,
              200,
              { kind: 'image', name, path: rawPath, size: stat.size, mimeType, rawUrl },
              corsHeaders,
            );
          }
          if (isPdf) {
            return sendJson(
              res,
              200,
              { kind: 'pdf', name, path: rawPath, size: stat.size, mimeType, rawUrl },
              corsHeaders,
            );
          }
          const MAX_BYTES = 128 * 1024;
          const fd = fs.openSync(resolved, 'r');
          try {
            const toRead = Math.min(stat.size, MAX_BYTES);
            const buf = Buffer.alloc(toRead);
            fs.readSync(fd, buf, 0, toRead, 0);
            const isBinary = buf.includes(0);
            if (isBinary) {
              return sendJson(
                res,
                200,
                { kind: 'binary', name, path: rawPath, size: stat.size, mimeType, rawUrl },
                corsHeaders,
              );
            }
            return sendJson(
              res,
              200,
              {
                kind: 'text',
                name,
                path: rawPath,
                size: stat.size,
                mimeType,
                rawUrl,
                content: buf.toString('utf8'),
                truncated: stat.size > MAX_BYTES,
              },
              corsHeaders,
            );
          } finally {
            fs.closeSync(fd);
          }
        }

        res.writeHead(200, {
          'Content-Type': mimeType,
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
          'Cache-Control': 'private, max-age=300',
          ...corsHeaders,
        });
        fs.createReadStream(resolved).pipe(res);
        return;
      }

      if (pathname === '/api/settings' && req.method === 'GET') {
        return sendJson(res, 200, { settings: store.getSettings() }, corsHeaders);
      }

      if (pathname === '/api/settings' && req.method === 'PATCH') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, { settings: store.updateSettings(body) }, corsHeaders);
      }

      // --- Optional Opt-In OpenAI-compatible /v1/* gateway (disabled by default; zero Web UI impact) ---
      if (pathname === '/v1' || pathname.startsWith('/v1/')) {
        if (!config.openaiCompat) {
          return sendJson(
            res,
            404,
            {
              error:
                'OpenAI-compatible /v1 gateway is disabled by default. Start with --openai-compat or AI_CHAT_OPENAI_COMPAT=1 to enable it.',
              code: 'OPENAI_COMPAT_DISABLED',
            },
            corsHeaders,
          );
        }
        return await handleOpenAiCompatRequest({
          pathname,
          method: req.method,
          req,
          res,
          corsHeaders,
          readJsonBody,
          sendJson,
          index,
          registry,
          deliveryQueue,
          store,
        });
      }

      if (pathname.startsWith('/api/')) {
        return sendJson(res, 404, { error: 'API route not found' }, corsHeaders);
      }

      // In API-only mode (--no-web) or split-port mode, keep /authorize working directly on API port
      if (!config.serveWeb || webServer) {
        if (pathname === '/authorize' && req.method === 'GET') {
          const authOrigin = reqUrl.searchParams.get('origin') || '';
          const authCode = reqUrl.searchParams.get('code') || '';
          const authDevice = reqUrl.searchParams.get('device') || '';
          const authIp = reqUrl.searchParams.get('ip') || '';
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(renderBuiltInAuthorizePage(authOrigin, authCode, authDevice, authIp));
          return;
        }
        return sendJson(
          res,
          200,
          {
            ok: true,
            name: 'ai-chat',
            mode: !config.serveWeb ? 'api-only' : 'split-api',
            api: '/api/health',
            mcp: '/mcp',
          },
          corsHeaders,
        );
      }

      // --- Static Web UI (SPA fallback on combined port) ---
      if (serveStaticWeb(config, pathname, res, corsHeaders)) return;

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body style="font-family:system-ui;padding:2rem"><h1>ai-chat server running</h1><p>API available at <code>/api/health</code>. Build the Web UI with <code>npm run web:build</code>.</p></body></html>`);
    } catch (err) {
      const code = err.statusCode || 500;
      sendJson(res, code, { error: err.message || 'Internal server error' }, corsHeaders);
    }
  };

  const server = tlsCredentials
    ? createDualProtocolServer(tlsCredentials, handleRequest)
    : http.createServer(handleRequest);

  // Optional dedicated WebApp server when `--web-port` is set distinctly from `--port`
  const useSplitWebServer =
    config.serveWeb &&
    config.webPort !== null &&
    (config.webPort !== config.port || config.webPort === 0);

  const handleSplitWebRequest = (req, res) => {
    const reqProto = req.socket?.encrypted ? 'https' : 'http';
    const reqUrl = new URL(req.url || '/', `${reqProto}://${req.headers.host || config.host}`);
    const pathname = reqUrl.pathname;
    // Transparently proxy /api/*, /v1/* (when enabled), and /mcp (including SSE) to the API port over loopback HTTP
    if (
      pathname.startsWith('/api/') ||
      pathname === '/mcp' ||
      (config.openaiCompat && pathname.startsWith('/v1/'))
    ) {
      const apiAddr = server.address();
      const targetPort = typeof apiAddr === 'object' && apiAddr ? apiAddr.port : config.port;
      const targetHost = getHealthProbeHost(config.host);
      const proxyReq = http.request(
        {
          hostname: targetHost,
          port: targetPort,
          path: req.url,
          method: req.method,
          headers: {
            ...req.headers,
            host: `${targetHost}:${targetPort}`,
          },
        },
        (proxyRes) => {
          res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
          proxyRes.pipe(res);
        },
      );
      proxyReq.on('error', (err) => {
        if (!res.headersSent) {
          sendJson(res, 502, { error: `Proxy to API failed: ${err.message}` });
        }
      });
      req.pipe(proxyReq);
      return;
    }
    if (serveStaticWeb(config, pathname, res)) return;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><body><h1>ai-chat WebApp</h1><p>Build web UI with <code>npm run web:build</code>.</p></body></html>');
  };

  const webServer = useSplitWebServer
    ? tlsCredentials
      ? createDualProtocolServer(tlsCredentials, handleSplitWebRequest)
      : http.createServer(handleSplitWebRequest)
    : null;

  await index.start();
  deliveryQueue.start();

  return {
    config,
    store,
    auth,
    registry,
    index,
    deliveryQueue,
    shellRunner,
    extensionManager,
    server,
    webServer,
    async listen() {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(config.port, config.host, () => {
          server.off('error', reject);
          resolve();
        });
      });
      const addr = server.address();
      const apiPort = typeof addr === 'object' && addr ? addr.port : config.port;
      let boundWebPort = config.serveWeb ? apiPort : null;

      if (webServer) {
        await new Promise((resolve, reject) => {
          webServer.once('error', reject);
          webServer.listen(config.webPort, config.host, () => {
            webServer.off('error', reject);
            resolve();
          });
        });
        const wAddr = webServer.address();
        boundWebPort = typeof wAddr === 'object' && wAddr ? wAddr.port : config.webPort;
      }

      const displayHost = getHealthProbeHost(config.host);
      const lanBound = !isLoopbackHost(config.host);
      const lanUrls = buildLanUrls({ host: config.host, port: apiPort, protocol: lanProtocol });
      const httpLanUrls = buildLanUrls({ host: config.host, port: apiPort, protocol: 'http' });
      extensionManager
        .emitHook('server.ready', {
          host: config.host,
          port: apiPort,
          apiUrl: `http://${displayHost}:${apiPort}`,
        })
        .catch(() => {});
      return {
        host: config.host,
        port: apiPort,
        webPort: boundWebPort,
        protocol: lanProtocol,
        dualProtocol,
        tls: {
          enabled: Boolean(tlsCredentials),
          dualProtocol,
          source: tlsCredentials?.source || null,
          caCertAvailable: Boolean(tlsCredentials?.caCertAvailable),
          caCertPath: tlsCredentials?.caCertPath || null,
          sans: tlsCredentials?.sans?.all || [],
        },
        lanBound,
        lanUrls,
        httpLanUrls,
        apiUrl: `http://${displayHost}:${apiPort}`,
        httpsApiUrl: tlsCredentials ? `https://${displayHost}:${apiPort}` : null,
        webUrl: boundWebPort !== null ? `http://${displayHost}:${boundWebPort}` : null,
      };
    },
    async close() {
      await extensionManager.close();
      shellRunner.stop();
      deliveryQueue.stop();
      index.stop();
      for (const res of sseClients.keys()) {
        try {
          res.end();
        } catch {
          // ignore
        }
      }
      sseClients.clear();
      if (webServer) {
        await closeServerCleanly(webServer);
      }
      await closeServerCleanly(server);
    },
  };
}
