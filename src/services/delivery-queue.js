/**
 * Persistent Delivery Queue Manager
 *
 * - Immediately inserts outbound messages into StateStore so they appear in the conversation
 *   and survive browser refresh & server restart.
 * - Tracks lifecycle: sending -> queued -> delivered -> read_by_ai (or failed with clear reason).
 * - Automatically wakes hibernated sessions when a new message is sent.
 * - Drains queued messages FIFO when busy sessions become ready.
 */
export class DeliveryQueueService {
  constructor({ store, index, registry, drainIntervalMs = 2500 }) {
    this.store = store;
    this.index = index;
    this.registry = registry;
    this.drainIntervalMs = drainIntervalMs;
    this._draining = new Set();
    this._timer = null;

    // On startup after a server restart, any stuck 'sending' items revert to 'queued' so nothing is lost
    for (const item of this.store.listQueue()) {
      if (item.delivery === 'sending') {
        this.store.updateQueueItem(item.id, { delivery: 'queued' });
      }
    }
  }

  start() {
    if (this._timer || this.drainIntervalMs <= 0) return;
    this._timer = setInterval(() => {
      this.drainAll().catch(() => {});
    }, this.drainIntervalMs);
    this._timer.unref?.();
    this.index.on('index.updated', () => {
      this.reconcileDelivered();
      this.drainAll().catch(() => {});
    });
  }

  stop() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }

  /**
   * Promotes 'delivered' messages to 'read_by_ai' when the session transcript advances
   * after the message timestamp, and prunes completed 'read_by_ai' items once the turn
   * has finished so stale outbound bubbles never remain stuck at the bottom of a chat.
   */
  reconcileDelivered() {
    const queue = this.store.listQueue();
    if (queue.length === 0) return;
    const byId = new Map(this.index.listSessions().map((s) => [s.id, s]));
    const now = Date.now();

    for (const item of queue) {
      const s = byId.get(item.sessionId);
      if (!s) continue;
      const createdMs = new Date(item.createdAt).getTime();
      const updatedMs = new Date(item.updatedAt).getTime();
      const sessionMs = new Date(s.lastActivityAt).getTime();

      if (item.delivery === 'delivered') {
        if (sessionMs > updatedMs + 200 || s.attention === 'running') {
          this.store.updateQueueItem(item.id, { delivery: 'read_by_ai' });
        }
      } else if (item.delivery === 'read_by_ai') {
        // Once the AI has finished replying past this message (or after 3 min past synced activity),
        // prune the completed queue record so it cannot get stuck below newer replies.
        const repliedAfter =
          Number.isFinite(sessionMs) &&
          Number.isFinite(updatedMs) &&
          sessionMs > updatedMs + 1500 &&
          s.attention !== 'running';
        const staleSynced =
          Number.isFinite(createdMs) &&
          Number.isFinite(sessionMs) &&
          sessionMs >= createdMs - 5000 &&
          now - updatedMs > 3 * 60 * 1000 &&
          s.attention !== 'running';
        if (repliedAfter || staleSynced) {
          this.store.removeQueueItem(item.id);
        }
      }
    }
  }

  async sendMessage(sessionId, { text, quoteId = null, kind = 'reply', payload = null }) {
    const detail = await this.index.getSessionDetail(sessionId);
    if (!detail) {
      throw Object.assign(new Error(`Session not found: ${sessionId}`), { statusCode: 404 });
    }

    let finalText = String(text ?? '');
    if (quoteId) {
      const quoted = detail.messages.find((m) => m.id === quoteId);
      if (quoted?.text) {
        const snippet = quoted.text.replace(/\s+/g, ' ').slice(0, 120);
        finalText = `> ${snippet}\n\n${finalText}`;
      }
    }

    // Check if session is already busy or has earlier active (non-paused) queued messages -> enqueue immediately
    const existingQueued = this.store
      .listQueue(sessionId)
      .some((q) => (q.delivery === 'queued' && !q.paused) || q.delivery === 'sending');
    const isBusy = detail.attention === 'running';

    const item = this.store.enqueueMessage({
      sessionId,
      text: finalText,
      quoteId,
      kind,
      payload,
      delivery: isBusy || existingQueued ? 'queued' : 'sending',
    });

    if (item.delivery === 'queued') {
      return { ok: true, item };
    }

    return this._dispatchItem(detail, item);
  }

  async _dispatchItem(session, item) {
    // Re-check live state so an item paused for editing can NEVER race into delivery
    const liveItem = this.store.listQueue(session.id).find((q) => q.id === item.id);
    if (!liveItem || liveItem.paused) {
      return { ok: true, item: liveItem || item };
    }

    if (this._draining.has(session.id)) {
      this.store.updateQueueItem(item.id, { delivery: 'queued' });
      return { ok: true, item: this.store.listQueue(session.id).find((q) => q.id === item.id) };
    }

    this._draining.add(session.id);
    try {
      const adapter = this.registry.get(session.adapterId);
      if (!adapter) {
        const updated = this.store.updateQueueItem(item.id, {
          delivery: 'failed',
          error: `No adapter found for "${session.adapterId}"`,
        });
        return { ok: false, item: updated, error: updated.error };
      }

      this.store.updateQueueItem(item.id, { delivery: 'sending', error: null });
      const res = await adapter.deliverMessage(session, item, {
        onBackgroundComplete: () => {
          this.index.refreshSingleSession?.(session.id).catch(() => {});
          this.index.scan({ progressive: false }).catch(() => {});
        },
        onBackgroundFailure: (errMsg) => {
          this.store.updateQueueItem(item.id, {
            delivery: 'failed',
            error: errMsg || 'Background delivery failed',
          });
          this.index.scan({ progressive: false }).catch(() => {});
        },
      });

      if (res.shouldQueue) {
        const updated = this.store.updateQueueItem(item.id, {
          delivery: 'queued',
          screenBefore: res.screenBefore || null,
        });
        return { ok: true, item: updated };
      }

      if (!res.ok) {
        // Never clear `hibernated` state if delivery failed — preserve recovery info & wake button!
        const updated = this.store.updateQueueItem(item.id, {
          delivery: 'failed',
          error: res.error || 'Delivery failed',
          screenBefore: res.screenBefore || null,
          screenAfter: res.screenAfter || null,
        });
        return { ok: false, item: updated, error: updated.error };
      }

      // Only clear hibernated mark AFTER delivery actually succeeded
      if (session.hibernated) {
        this.store.updateSessionMeta(session.id, { hibernated: null });
        this.store.markHibernationWoken(session.id, res.wokeIn || 'message_delivery');
      }

      const updated = this.store.updateQueueItem(item.id, {
        delivery: res.status || 'delivered',
        error: null,
        screenBefore: res.screenBefore || null,
        screenAfter: res.screenAfter || null,
      });

      // Trigger refresh so transcript picks up new turn promptly
      this.index.scan({ progressive: false }).catch(() => {});
      return { ok: true, item: updated };
    } finally {
      this._draining.delete(session.id);
    }
  }

  async drainAll() {
    // Skip paused items (e.g. currently being edited) so they are safely detached from auto-drain
    // and never block non-paused messages behind them.
    const queued = this.store.listQueue().filter((q) => q.delivery === 'queued' && !q.paused);
    if (queued.length === 0) return;

    // Pick oldest queued item per session
    const oldestBySession = new Map();
    for (const q of queued) {
      if (!oldestBySession.has(q.sessionId)) {
        oldestBySession.set(q.sessionId, q);
      }
    }

    for (const [sessionId, item] of oldestBySession.entries()) {
      if (this._draining.has(sessionId)) continue;
      const detail = await this.index.getSessionDetail(sessionId);
      if (!detail || detail.attention === 'running') continue;
      await this._dispatchItem(detail, item);
    }
  }
}
