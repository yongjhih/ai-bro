/**
 * Pluggable Adapter Contract
 *
 * Strictly separates four responsibilities so ai-chat can support Claude Code,
 * Antigravity (agy), Codex, opencode, Grok CLI, and any user-defined CLI agent
 * without modifying core server or Web UI code:
 *
 * 1. discoverSessions() -> fast metadata & recency-ordered descriptors
 * 2. readSession(sessionId, opts) -> normalized messages, timeline events, usage stats
 * 3. classifyState(summary, runtime) -> canonical attention state + pending prompts
 * 4. deliverMessage(session, queueItem) / controlSession(session, action) -> safe I/O
 *
 * Each adapter also self-describes via `getManifest()` so `/api/adapters`,
 * `/api/sessions/new`, model/permission pickers, and Settings update automatically.
 */
export class BaseAdapter {
  constructor(id, displayName, meta = {}) {
    this.id = id;
    this.displayName = displayName;
    this.meta = meta;
  }

  /**
   * Self-describing manifest exposed by `GET /api/adapters` so the Web UI,
   * CLI, and third-party clients discover supported tools, models, and modes dynamically.
   */
  getManifest() {
    return {
      id: this.id,
      displayName: this.displayName,
      shortLabel: this.meta.shortLabel || this.displayName,
      cliBinary: this.meta.cliBinary || this.id,
      source: this.meta.source || 'builtin',
      builtin: this.meta.builtin !== false,
      capabilities: {
        discover: true,
        reply: true,
        headlessNewSession: true,
        terminalNewSession: true,
        hibernate: Boolean(this.meta.capabilities?.hibernate),
        ...(this.meta.capabilities || {}),
      },
      models: Array.isArray(this.meta.models) ? this.meta.models : [],
      permissionModes: Array.isArray(this.meta.permissionModes) ? this.meta.permissionModes : [],
    };
  }

  /**
   * Optional override for interactive terminal launch command (`POST /api/sessions/new`).
   * Returning null falls back to built-in `buildNewSessionCommand`.
   * @returns {string|null}
   */
  buildNewSessionCommand(_opts) {
    return null;
  }

  /**
   * Optional override for headless CLI spawn (`POST /api/sessions/new` with `mode: 'headless'`).
   * Returning null falls back to built-in `startHeadlessNewSession`.
   * @returns {{ bin: string, args: string[], knownSessionId?: string|null }|null}
   */
  buildHeadlessSpawn(_opts) {
    return null;
  }

  /** @returns {Promise<Array<object>>} */
  async listSessionFiles() {
    throw new Error(`${this.id}: listSessionFiles() not implemented`);
  }

  /** @returns {Promise<object|null>} */
  async readSessionSummary(_descriptor) {
    throw new Error(`${this.id}: readSessionSummary() not implemented`);
  }

  /** @returns {Promise<object|null>} */
  async readSessionDetail(_descriptor) {
    throw new Error(`${this.id}: readSessionDetail() not implemented`);
  }

  /** @returns {Promise<Map<string, object>>} */
  async inspectRuntimes() {
    return new Map();
  }

  /** @returns {object} */
  classifyState(_summary, _runtime) {
    return {
      attention: 'idle',
      pendingPrompt: null,
      reason: 'default',
    };
  }

  /** @returns {object} */
  detectBilling(_summary) {
    return {
      mode: 'subscription',
      provider: this.meta.billingProvider || 'unknown',
      detail: '',
    };
  }

  /** @returns {Promise<{ ok: boolean, status?: string, error?: string, screenBefore?: string, screenAfter?: string }>} */
  async deliverMessage(_session, _queueItem) {
    return {
      ok: false,
      error: `Delivery is not yet implemented for adapter "${this.id}"`,
    };
  }

  /** @returns {Promise<{ ok: boolean, error?: string, data?: object }>} */
  async controlSession(_session, _action) {
    return {
      ok: false,
      error: `Control action is not yet implemented for adapter "${this.id}"`,
    };
  }

  /** Watch paths for live updates (strictly read-only). */
  getWatchPaths() {
    return [];
  }
}
