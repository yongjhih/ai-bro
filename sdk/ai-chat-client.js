/**
 * Zero-dependency universal ESM SDK for building custom Web UIs, mobile apps,
 * TUIs, Raycast/IDE extensions, and automation clients against ai-chat `/api/v1/*`.
 *
 * Works in modern browsers and Node.js >= 20 using standard Fetch + ReadableStream.
 */

export class AiChatError extends Error {
  constructor(message, { status = 0, code = null, payload = null } = {}) {
    super(message);
    this.name = 'AiChatError';
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

function buildQuery(params = {}) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    qs.set(k, String(v));
  }
  const str = qs.toString();
  return str ? `?${str}` : '';
}

function parseSseFrames(buffer, onFrame) {
  let remaining = buffer;
  for (;;) {
    const splitIdx = remaining.indexOf('\n\n');
    const crlfIdx = remaining.indexOf('\r\n\r\n');
    let idx = -1;
    let sepLen = 2;
    if (splitIdx !== -1 && (crlfIdx === -1 || splitIdx < crlfIdx)) {
      idx = splitIdx;
      sepLen = 2;
    } else if (crlfIdx !== -1) {
      idx = crlfIdx;
      sepLen = 4;
    }
    if (idx === -1) break;

    const rawFrame = remaining.slice(0, idx);
    remaining = remaining.slice(idx + sepLen);

    let id = null;
    let event = 'message';
    const dataLines = [];
    for (const rawLine of rawFrame.split(/\r?\n/)) {
      if (!rawLine || rawLine.startsWith(':')) continue;
      const colon = rawLine.indexOf(':');
      const field = colon === -1 ? rawLine : rawLine.slice(0, colon);
      const val = colon === -1 ? '' : rawLine.slice(colon + 1).replace(/^ /, '');
      if (field === 'id') id = val;
      else if (field === 'event') event = val;
      else if (field === 'data') dataLines.push(val);
    }
    if (dataLines.length > 0) {
      const dataStr = dataLines.join('\n');
      let parsed = dataStr;
      try {
        parsed = JSON.parse(dataStr);
      } catch {
        // leave raw string
      }
      onFrame({ id, event, data: parsed });
    }
  }
  return remaining;
}

export class AiChatClient {
  constructor({ baseUrl = 'http://127.0.0.1:3847', token = null, fetchImpl = globalThis.fetch } = {}) {
    this.baseUrl = String(baseUrl || '').replace(/\/+$/, '');
    this.token = token || null;
    this._fetch = fetchImpl;
  }

  setToken(token) {
    this.token = token || null;
  }

  _headers(extra = {}) {
    return {
      'Content-Type': 'application/json',
      ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
      ...extra,
    };
  }

  async request(path, init = {}) {
    const url = `${this.baseUrl}${path}`;
    const res = await this._fetch(url, {
      ...init,
      headers: this._headers(init.headers),
    });
    if (!res.ok) {
      let payload = null;
      let message = `HTTP ${res.status}`;
      try {
        payload = await res.json();
        if (payload?.error) message = String(payload.error);
      } catch {
        // ignore non-json error bodies
      }
      throw new AiChatError(message, {
        status: res.status,
        code: payload?.code || null,
        payload,
      });
    }
    return res.json();
  }

  // --- Meta & Discovery ---
  health() {
    return this.request('/api/v1/health');
  }

  capabilities() {
    return this.request('/api/v1/capabilities');
  }

  openapi() {
    return this.request('/api/v1/openapi.json');
  }

  adapters() {
    return this.request('/api/v1/adapters');
  }

  extensions() {
    return this.request('/api/v1/extensions');
  }

  extRequest(extId, subPath = '/', init = {}) {
    const norm = subPath.startsWith('/') ? subPath : `/${subPath}`;
    return this.request(`/api/v1/ext/${encodeURIComponent(extId)}${norm === '/' ? '' : norm}`, init);
  }

  extensions() {
    return this.request('/api/v1/extensions');
  }

  extensionRequest(extId, subPath = '/', init = {}) {
    const cleanSub = `/${String(subPath || '').replace(/^\/+/, '')}`;
    return this.request(`/api/v1/ext/${encodeURIComponent(extId)}${cleanSub === '/' ? '' : cleanSub}`, init);
  }

  skills(projectPath) {
    return this.request(`/api/v1/skills${buildQuery({ projectPath })}`);
  }

  // --- Workspace & Sessions ---
  tree() {
    return this.request('/api/v1/tree');
  }

  listSessions(filters = {}) {
    return this.request(`/api/v1/sessions${buildQuery(filters)}`);
  }

  getSession(sessionId, opts = {}) {
    return this.request(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}${buildQuery(opts)}`,
    );
  }

  patchSession(sessionId, patch) {
    return this.request(`/api/v1/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  }

  createSession(payload) {
    return this.request('/api/v1/sessions/new', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  sendMessage(sessionId, payload) {
    return this.request(`/api/v1/sessions/${encodeURIComponent(sessionId)}/messages`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  controlSession(sessionId, action) {
    return this.request(`/api/v1/sessions/${encodeURIComponent(sessionId)}/control`, {
      method: 'POST',
      body: JSON.stringify(action),
    });
  }

  searchSession(sessionId, opts) {
    return this.request(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/search${buildQuery(opts)}`,
    );
  }

  // --- Queue ---
  patchQueueItem(queueId, patch) {
    return this.request(`/api/v1/queue/${encodeURIComponent(queueId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  }

  deleteQueueItem(queueId) {
    return this.request(`/api/v1/queue/${encodeURIComponent(queueId)}`, {
      method: 'DELETE',
    });
  }

  clearFailedQueue(sessionId) {
    return this.request(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/queue?delivery=failed`,
      { method: 'DELETE' },
    );
  }

  // --- Local `!` Shell Commands ---
  listShellRuns(sessionId) {
    return this.request(`/api/v1/sessions/${encodeURIComponent(sessionId)}/shell`);
  }

  runShell(sessionId, command, opts = {}) {
    return this.request(`/api/v1/sessions/${encodeURIComponent(sessionId)}/shell`, {
      method: 'POST',
      body: JSON.stringify({ command, ...opts }),
    });
  }

  cancelShell(sessionId, runId) {
    return this.request(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/shell/${encodeURIComponent(runId)}/cancel`,
      { method: 'POST' },
    );
  }

  deleteShell(sessionId, runId) {
    return this.request(
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/shell/${encodeURIComponent(runId)}`,
      { method: 'DELETE' },
    );
  }

  // --- Search, Usage, Hibernation, Todos, Settings ---
  search(q, opts = {}) {
    return this.request(`/api/v1/search${buildQuery({ q, ...opts })}`);
  }

  usage(sessionId) {
    return this.request(`/api/v1/usage${buildQuery({ sessionId })}`);
  }

  hibernation() {
    return this.request('/api/v1/hibernation');
  }

  hibernateIdle(payload = { closeTerminal: true }) {
    return this.request('/api/v1/sessions/hibernate-idle', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  listTodos() {
    return this.request('/api/v1/todos');
  }

  addTodo(payload) {
    return this.request('/api/v1/todos', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  patchTodo(id, patch) {
    return this.request(`/api/v1/todos/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  }

  deleteTodo(id) {
    return this.request(`/api/v1/todos/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }

  settings() {
    return this.request('/api/v1/settings');
  }

  patchSettings(patch) {
    return this.request('/api/v1/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  }

  /**
   * Subscribes to `/api/v1/events` unified SSE envelopes using Fetch streaming
   * (supports custom Authorization Bearer headers and Last-Event-ID replay in both Node and browsers).
   * Returns an unsubscribe `() => void` handle.
   */
  subscribe(onEvent, { lastEventId = null, signal = null, reconnect = false, reconnectDelayMs = 1500, onError = null } = {}) {
    const controller = new AbortController();
    let closed = false;
    let cursorId = lastEventId !== null && lastEventId !== undefined ? String(lastEventId) : null;

    if (signal) {
      if (signal.aborted) {
        closed = true;
        controller.abort();
      } else {
        signal.addEventListener(
          'abort',
          () => {
            closed = true;
            controller.abort();
          },
          { once: true },
        );
      }
    }

    const connectLoop = async () => {
      while (!closed) {
        try {
          const headers = {
            Accept: 'text/event-stream',
            ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
            ...(cursorId ? { 'Last-Event-ID': cursorId } : {}),
          };
          const url = `${this.baseUrl}/api/v1/events${buildQuery({ lastEventId: cursorId })}`;
          const res = await this._fetch(url, { headers, signal: controller.signal });
          if (!res.ok || !res.body) {
            throw new AiChatError(`SSE connection failed (HTTP ${res.status})`, {
              status: res.status,
            });
          }

          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';

          while (!closed) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            buffer = parseSseFrames(buffer, (frame) => {
              if (frame.id) cursorId = frame.id;
              const envelope =
                frame.data && typeof frame.data === 'object' && frame.data.version === '1'
                  ? frame.data
                  : {
                      id: frame.id,
                      type: frame.event,
                      version: '1',
                      ts: new Date().toISOString(),
                      sessionId: null,
                      payload: frame.data,
                    };
              onEvent(envelope);
            });
          }
        } catch (err) {
          if (closed || err?.name === 'AbortError') break;
          onError?.(err);
        }

        if (!reconnect || closed) break;
        await new Promise((r) => setTimeout(r, reconnectDelayMs));
      }
    };

    connectLoop();

    return () => {
      closed = true;
      controller.abort();
    };
  }
}
