/**
 * Pluggable Adapter Contract
 *
 * Strictly separates four responsibilities so ai-chat can support Claude Code today
 * and Codex, opencode, or other AI coding tools without rewriting core server/UI logic:
 *
 * 1. discoverSessions() -> fast metadata & recency-ordered descriptors
 * 2. readSession(sessionId, opts) -> normalized messages, timeline events, usage stats
 * 3. classifyState(summary, runtime) -> canonical attention state + pending prompts
 * 4. deliverMessage(session, queueItem) / controlSession(session, action) -> safe I/O
 */
export class BaseAdapter {
  constructor(id, displayName) {
    this.id = id;
    this.displayName = displayName;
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
      provider: 'unknown',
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
