import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { URL } from 'node:url';
import { resolveConfig } from '../config.js';
import { StateStore } from '../state/store.js';
import { createDefaultRegistry } from '../adapters/default-registry.js';
import { SessionIndex } from '../services/session-index.js';
import { DeliveryQueueService } from '../services/delivery-queue.js';
import { searchWorkspace } from '../services/search.js';
import { getTimeline, getUsageAnalytics } from '../services/analytics.js';
import { detectCapabilities } from '../services/capabilities.js';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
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

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 2 * 1024 * 1024) {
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

export async function createApp(overrides = {}) {
  const config = resolveConfig(overrides);
  const store = new StateStore(config);
  const registry = overrides.registry || createDefaultRegistry(config, overrides);

  const index = new SessionIndex({
    registry,
    store,
    pollIntervalMs: overrides.pollIntervalMs ?? 4000,
  });
  const deliveryQueue = new DeliveryQueueService({
    store,
    index,
    registry,
    drainIntervalMs: overrides.drainIntervalMs ?? 2500,
  });
  const capabilities = await detectCapabilities();
  const sseClients = new Set();

  function broadcast(eventName, payload) {
    const data = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(data);
      } catch {
        sseClients.delete(res);
      }
    }
  }

  index.on('index.updated', (p) => broadcast('index.updated', p));
  index.on('index.progress', (p) => broadcast('index.progress', p));
  store.on('session.meta', (p) => broadcast('session.meta', p));
  store.on('queue.updated', (p) => broadcast('queue.updated', p));
  store.on('todo.updated', (p) => broadcast('todo.updated', p));
  store.on('settings.updated', (p) => broadcast('settings.updated', p));

  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    const corsHeaders = {};
    if (origin && isLocalOrigin(origin)) {
      corsHeaders['Access-Control-Allow-Origin'] = origin;
      corsHeaders['Access-Control-Allow-Methods'] = 'GET, POST, PATCH, DELETE, OPTIONS';
      corsHeaders['Access-Control-Allow-Headers'] = 'Content-Type, Authorization';
      corsHeaders['Vary'] = 'Origin';
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || `${config.host}:${config.port}`}`);
    const pathname = reqUrl.pathname;

    try {
      // --- API routes ---
      if (pathname === '/api/health' && req.method === 'GET') {
        const defaultAdapter = registry.get('claude-code');
        return sendJson(
          res,
          200,
          {
            ok: true,
            name: 'ai-bro',
            version: config.version,
            pid: process.pid,
            uptimeSec: Math.round(process.uptime()),
            progress: index.progress,
            runningSessions: index.getRunningSessions().length,
            billing: defaultAdapter ? defaultAdapter.detectBilling() : null,
            capabilities,
          },
          corsHeaders,
        );
      }

      if (pathname === '/api/events' && req.method === 'GET') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          ...corsHeaders,
        });
        res.write(`event: connected\ndata: ${JSON.stringify({ pid: process.pid, progress: index.progress })}\n\n`);
        sseClients.add(res);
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

      const sessionMatch = pathname.match(/^\/api\/sessions\/([^/]+)$/);
      if (sessionMatch) {
        const sessionId = decodeURIComponent(sessionMatch[1]);
        if (req.method === 'GET') {
          const detail = await index.getSessionDetail(sessionId);
          if (!detail) return sendJson(res, 404, { error: 'Session not found' }, corsHeaders);
          return sendJson(res, 200, detail, corsHeaders);
        }
        if (req.method === 'PATCH') {
          const body = await readJsonBody(req);
          const meta = store.updateSessionMeta(sessionId, body);
          return sendJson(res, 200, { sessionId, meta }, corsHeaders);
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
        return sendJson(res, result.ok ? 200 : 409, result, corsHeaders);
      }

      const queueDelMatch = pathname.match(/^\/api\/queue\/([^/]+)$/);
      if (queueDelMatch && req.method === 'DELETE') {
        const ok = store.removeQueueItem(decodeURIComponent(queueDelMatch[1]));
        return sendJson(res, ok ? 200 : 404, { ok }, corsHeaders);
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

      if (pathname === '/api/settings' && req.method === 'GET') {
        return sendJson(res, 200, { settings: store.getSettings() }, corsHeaders);
      }

      if (pathname === '/api/settings' && req.method === 'PATCH') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, { settings: store.updateSettings(body) }, corsHeaders);
      }

      if (pathname.startsWith('/api/')) {
        return sendJson(res, 404, { error: 'API route not found' }, corsHeaders);
      }

      // --- Static Web UI (SPA fallback) ---
      if (fs.existsSync(config.webDistDir)) {
        const safeRel = path.normalize(pathname === '/' ? '/index.html' : pathname).replace(/^(\.\.(\/|\\|$))+/, '');
        let filePath = path.join(config.webDistDir, safeRel);
        if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
          filePath = path.join(config.webDistDir, 'index.html');
        }
        if (fs.existsSync(filePath)) {
          const ext = path.extname(filePath).toLowerCase();
          res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
          fs.createReadStream(filePath).pipe(res);
          return;
        }
      }

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body style="font-family:system-ui;padding:2rem"><h1>ai-bro server running</h1><p>API available at <code>/api/health</code>. Build the Web UI with <code>npm run web:build</code>.</p></body></html>`);
    } catch (err) {
      const code = err.statusCode || 500;
      sendJson(res, code, { error: err.message || 'Internal server error' }, corsHeaders);
    }
  });

  await index.start();
  deliveryQueue.start();

  return {
    config,
    store,
    registry,
    index,
    deliveryQueue,
    server,
    async listen() {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(config.port, config.host, () => {
          server.off('error', reject);
          resolve();
        });
      });
      const addr = server.address();
      return {
        host: config.host,
        port: typeof addr === 'object' && addr ? addr.port : config.port,
      };
    },
    async close() {
      deliveryQueue.stop();
      index.stop();
      for (const res of sseClients) {
        try {
          res.end();
        } catch {
          // ignore
        }
      }
      sseClients.clear();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
