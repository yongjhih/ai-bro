import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const FORBIDDEN_MCP_TOOL_RE = /(reply|send_?msg|send_?message|approve|deny|permission|shell|exec|run_?cmd|run_?command)/i;
const VALID_EXT_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/i;
const SUPPORTED_HOOKS = new Set([
  'server.ready',
  'session.attention_changed',
  'queue.enqueued',
  'queue.updated',
  'shell.finished',
  'index.updated',
]);

function normalizeSubPath(subPath) {
  const s = String(subPath || '/').trim();
  if (!s || s === '/') return '/';
  return `/${s.replace(/^\/+|\/+$/g, '')}`;
}

/**
 * Fault-isolated server Extension & Lifecycle Hook Manager.
 *
 * Allows third-party developers to extend ai-chat via `~/.ai-chat/plugins/extensions/*.mjs`
 * (or `export function createExtension(ctx)` in `~/.ai-chat/plugins/*.mjs`) without forking:
 * - Lifecycle hooks (`session.attention_changed`, `queue.updated`, `shell.finished`, `server.ready`, `index.updated`)
 * - Isolated HTTP routes mounted at `/api/v1/ext/<extId>/*` (inherits localhost + Passkey auth!)
 * - Read-only custom MCP tools (`ext_<extId>_<tool>`, strictly enforcing readOnlyHint & blocking reply/approve/shell)
 * - Namespaced SSE broadcast events (`ext.<extId>.<event>`)
 */
export class ExtensionManager {
  constructor({ config, store, index, registry, broadcast }) {
    this.config = config;
    this.store = store;
    this.index = index;
    this.registry = registry;
    this._broadcast = broadcast || (() => {});
    this.extensions = new Map(); // id -> { id, name, version, description, routes, hooks, mcpTools, dispose }
    this.routes = []; // { extId, method, subPath, handler }
    this.hooks = new Map(); // eventName -> Array<{ extId, handler }>
    this.mcpTools = new Map(); // fullName -> { extId, definition, handler }
    this.errors = [];
  }

  registerExtension(rawExt, source = 'programmatic') {
    const id = String(rawExt?.id || '').trim();
    if (!id || !VALID_EXT_ID_RE.test(id)) {
      throw new Error(`Invalid extension id "${id}"`);
    }
    const record = {
      id,
      name: String(rawExt.name || id),
      version: String(rawExt.version || '0.1.0'),
      description: String(rawExt.description || ''),
      source,
      routes: [],
      hooks: [],
      mcpTools: [],
      dispose: typeof rawExt.dispose === 'function' ? rawExt.dispose : null,
    };

    const api = {
      config: this.config,
      store: this.store,
      index: this.index,
      registry: this.registry,
      registerRoute: (method, subPath, handler) => {
        const m = String(method || 'GET').toUpperCase();
        const p = normalizeSubPath(subPath);
        if (typeof handler !== 'function') {
          throw new Error(`Extension "${id}" route handler must be a function`);
        }
        this.routes.push({ extId: id, method: m, subPath: p, handler });
        record.routes.push({ method: m, path: `/api/v1/ext/${id}${p === '/' ? '' : p}` });
      },
      on: (eventName, handler) => {
        if (!SUPPORTED_HOOKS.has(eventName)) {
          throw new Error(`Unsupported hook event "${eventName}"`);
        }
        if (typeof handler !== 'function') {
          throw new Error(`Hook handler for "${eventName}" must be a function`);
        }
        if (!this.hooks.has(eventName)) this.hooks.set(eventName, []);
        this.hooks.get(eventName).push({ extId: id, handler });
        if (!record.hooks.includes(eventName)) record.hooks.push(eventName);
      },
      registerMcpTool: ({ name, description = '', inputSchema = { type: 'object', properties: {} }, handler }) => {
        const rawName = String(name || '').trim();
        if (!rawName || !/^[a-z0-9_]{1,48}$/i.test(rawName)) {
          throw new Error(`Invalid MCP tool name "${rawName}"`);
        }
        if (FORBIDDEN_MCP_TOOL_RE.test(rawName)) {
          throw new Error(
            `Extension "${id}" cannot register MCP tool "${rawName}": reply, approval, and shell execution tools are strictly forbidden.`,
          );
        }
        if (typeof handler !== 'function') {
          throw new Error(`MCP tool "${rawName}" requires a handler function`);
        }
        const fullName = `ext_${id.replace(/-/g, '_')}_${rawName}`;
        const definition = {
          name: fullName,
          description: description || `Extension ${id}: ${rawName}`,
          inputSchema,
          // Non-negotiable safety policy: extension MCP tools are always read-only
          annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
        };
        this.mcpTools.set(fullName, { extId: id, definition, handler });
        record.mcpTools.push(fullName);
      },
      broadcast: (eventName, payload) => {
        this._broadcast(`ext.${id}.${String(eventName)}`, payload);
      },
    };

    if (typeof rawExt.setup === 'function') {
      rawExt.setup(api);
    }

    this.extensions.set(id, record);
    return record;
  }

  async loadFromDirectories(dirs = []) {
    const visited = new Set();
    for (const dir of dirs) {
      if (!dir || visited.has(dir) || !fs.existsSync(dir)) continue;
      visited.add(dir);
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch (err) {
        this.errors.push({ file: dir, error: err.message });
        continue;
      }

      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.mjs')) continue;
        const fullPath = path.join(dir, entry.name);
        try {
          const mod = await import(`${pathToFileURL(fullPath).href}?t=${Date.now()}`);
          const extFactory =
            typeof mod.createExtension === 'function'
              ? mod.createExtension
              : dir.endsWith('extensions') && typeof mod.default === 'function'
                ? mod.default
                : null;
          if (!extFactory && !(dir.endsWith('extensions') && mod.default && typeof mod.default === 'object')) {
            continue;
          }
          const produced = extFactory
            ? await extFactory({
                config: this.config,
                store: this.store,
                index: this.index,
                registry: this.registry,
              })
            : mod.default;
          const list = Array.isArray(produced) ? produced : produced ? [produced] : [];
          for (const item of list) {
            if (item && typeof item === 'object' && item.id) {
              this.registerExtension(item, 'plugin');
            }
          }
        } catch (err) {
          this.errors.push({
            file: fullPath,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }
  }

  async emitHook(eventName, payload) {
    const list = this.hooks.get(eventName);
    if (!list || list.length === 0) return;
    for (const entry of list) {
      try {
        await entry.handler(payload);
      } catch (err) {
        this.errors.push({
          file: `extension:${entry.extId}:${eventName}`,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  async handleHttpRoute({ extId, subPath, method, req, query, readJsonBody }) {
    const normSub = normalizeSubPath(subPath);
    const m = String(method || 'GET').toUpperCase();
    const matched = this.routes.find(
      (r) => r.extId === extId && r.method === m && r.subPath === normSub,
    );
    if (!matched) return null;
    const body = m === 'POST' || m === 'PATCH' || m === 'PUT' ? await readJsonBody(req) : null;
    const result = await matched.handler({
      method: m,
      path: normSub,
      query,
      body,
      headers: req.headers,
      store: this.store,
      index: this.index,
      registry: this.registry,
    });
    if (result && typeof result === 'object' && 'statusCode' in result && 'body' in result) {
      return result;
    }
    return { statusCode: 200, body: result ?? { ok: true } };
  }

  getMcpToolDefinitions() {
    return [...this.mcpTools.values()].map((t) => t.definition);
  }

  async callMcpTool(name, args) {
    const entry = this.mcpTools.get(name);
    if (!entry) return { found: false };
    const result = await entry.handler(args || {}, {
      store: this.store,
      index: this.index,
      registry: this.registry,
    });
    return { found: true, result };
  }

  listManifests() {
    return [...this.extensions.values()].map((e) => ({
      id: e.id,
      name: e.name,
      version: e.version,
      description: e.description,
      source: e.source,
      routes: e.routes,
      hooks: e.hooks,
      mcpTools: e.mcpTools,
    }));
  }

  async close() {
    for (const ext of this.extensions.values()) {
      if (typeof ext.dispose === 'function') {
        try {
          await ext.dispose();
        } catch {
          // ignore teardown errors
        }
      }
    }
  }
}
