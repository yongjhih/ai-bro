import fs from 'node:fs';
import { EventEmitter } from 'node:events';

const INITIAL_BATCH_SIZE = 30;
const BACKFILL_CHUNK_SIZE = 20;

export class SessionIndex extends EventEmitter {
  constructor({ registry, store, pollIntervalMs = 4000 }) {
    super();
    this.registry = registry;
    this.store = store;
    this.pollIntervalMs = pollIntervalMs;

    this.descriptors = new Map(); // sessionId -> descriptor
    this.summaries = new Map(); // sessionId -> { mtimeMs, size, data }
    this.details = new Map(); // sessionId -> { mtimeMs, size, data }
    this.runtimes = new Map(); // sessionId -> runtime

    this.progress = {
      total: 0,
      indexed: 0,
      complete: false,
      lastScanAt: null,
    };

    this._backfillTimer = null;
    this._pollTimer = null;
    this._watchers = [];
    this._activeWatch = null; // { sessionId, watcher, debounce }
    this._scanning = false;
    this._closed = false;
  }

  async start() {
    this._closed = false;
    await this.scan({ progressive: true });
    this._setupWatchers();
    if (this.pollIntervalMs > 0) {
      this._pollTimer = setInterval(() => {
        if (!this._closed) {
          this.scan({ progressive: false }).catch(() => {});
        }
      }, this.pollIntervalMs);
      this._pollTimer.unref?.();
    }
  }

  stop() {
    this._closed = true;
    if (this._backfillTimer) {
      clearImmediate(this._backfillTimer);
      this._backfillTimer = null;
    }
    if (this._pollTimer) {
      clearInterval(this._pollTimer);
      this._pollTimer = null;
    }
    if (this._activeWatch) {
      if (this._activeWatch.debounce) clearTimeout(this._activeWatch.debounce);
      try {
        this._activeWatch.watcher.close();
      } catch {
        // ignore
      }
      this._activeWatch = null;
    }
    for (const w of this._watchers) {
      try {
        w.close();
      } catch {
        // ignore
      }
    }
    this._watchers = [];
  }

  _setupWatchers() {
    let debounce = null;
    const trigger = () => {
      if (this._closed) return;
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => {
        this.scan({ progressive: false }).catch(() => {});
      }, 150);
      debounce.unref?.();
    };

    for (const adapter of this.registry.list()) {
      for (const watchPath of adapter.getWatchPaths()) {
        try {
          const watcher = fs.watch(watchPath, { recursive: true }, trigger);
          watcher.on('error', () => {});
          this._watchers.push(watcher);
        } catch {
          // recursive watch unsupported on some platforms; polling handles updates
        }
      }
    }
  }

  /**
   * Scans all adapters newest-first.
   * When progressive=true, indexes the newest INITIAL_BATCH_SIZE sessions immediately
   * so the UI renders fast even with hundreds of sessions, then backfills the rest asynchronously.
   */
  async scan({ progressive = false } = {}) {
    if (this._scanning) {
      this._rescanPending = true;
      if (this._scanPromise) {
        await this._scanPromise;
      }
      return;
    }
    this._scanning = true;
    const runPass = async (prog) => {
      const allDescriptors = [];
      const nextRuntimes = new Map();

      for (const adapter of this.registry.list()) {
        const [files, runtimes] = await Promise.all([
          adapter.listSessionFiles(),
          adapter.inspectRuntimes(),
        ]);
        for (const f of files) allDescriptors.push(f);
        for (const [sid, rt] of runtimes.entries()) nextRuntimes.set(sid, rt);
      }

      allDescriptors.sort((a, b) => b.mtimeMs - a.mtimeMs);
      this.runtimes = nextRuntimes;

      const seenIds = new Set();
      const staleDescriptors = [];

      for (const desc of allDescriptors) {
        seenIds.add(desc.sessionId);
        this.descriptors.set(desc.sessionId, desc);
        const cached = this.summaries.get(desc.sessionId);
        if (!cached || cached.mtimeMs !== desc.mtimeMs || cached.size !== desc.size) {
          staleDescriptors.push(desc);
        }
      }

      // Remove deleted descriptors from cache
      for (const existingId of this.descriptors.keys()) {
        if (!seenIds.has(existingId)) {
          this.descriptors.delete(existingId);
          this.summaries.delete(existingId);
          this.details.delete(existingId);
        }
      }

      this.progress.total = allDescriptors.length;

      const immediateBatch = prog
        ? staleDescriptors.slice(0, INITIAL_BATCH_SIZE)
        : staleDescriptors;
      const deferredBatch = prog ? staleDescriptors.slice(INITIAL_BATCH_SIZE) : [];

      for (const desc of immediateBatch) {
        await this._indexOne(desc);
      }

      this.progress.indexed = this.summaries.size;
      this.progress.complete = deferredBatch.length === 0;
      this.progress.lastScanAt = new Date().toISOString();

      this.emit('index.updated', { progress: { ...this.progress } });

      if (deferredBatch.length > 0 && !this._closed) {
        this._scheduleBackfill(deferredBatch);
      }
    };

    this._scanPromise = (async () => {
      try {
        await runPass(progressive);
        while (this._rescanPending && !this._closed) {
          this._rescanPending = false;
          await runPass(false);
        }
      } finally {
        this._scanning = false;
        this._scanPromise = null;
      }
    })();

    return this._scanPromise;
  }

  _scheduleBackfill(queue) {
    let offset = 0;
    const step = async () => {
      if (this._closed) return;
      const chunk = queue.slice(offset, offset + BACKFILL_CHUNK_SIZE);
      offset += BACKFILL_CHUNK_SIZE;
      for (const desc of chunk) {
        if (this._closed) return;
        await this._indexOne(desc);
      }
      this.progress.indexed = this.summaries.size;
      this.progress.complete = offset >= queue.length;
      this.progress.lastScanAt = new Date().toISOString();
      this.emit('index.progress', { progress: { ...this.progress } });

      if (offset < queue.length && !this._closed) {
        this._backfillTimer = setImmediate(step);
      } else {
        this._backfillTimer = null;
        this.emit('index.updated', { progress: { ...this.progress } });
      }
    };
    this._backfillTimer = setImmediate(step);
  }

  async _indexOne(desc) {
    const adapter = this.registry.get(desc.adapterId);
    if (!adapter) return;
    try {
      const summary = await adapter.readSessionSummary(desc);
      if (summary) {
        this.summaries.set(desc.sessionId, {
          mtimeMs: desc.mtimeMs,
          size: desc.size,
          data: summary,
        });
        // Invalidate cached full detail if file changed
        const cachedDetail = this.details.get(desc.sessionId);
        if (cachedDetail && (cachedDetail.mtimeMs !== desc.mtimeMs || cachedDetail.size !== desc.size)) {
          this.details.delete(desc.sessionId);
        }
      }
    } catch {
      // skip unreadable file
    }
  }

  _composeSession(summary) {
    const adapter = this.registry.get(summary.adapterId);
    const runtime = this.runtimes.get(summary.sessionId) || null;
    const meta = this.store.getSessionMeta(summary.sessionId);
    const classified = adapter
      ? adapter.classifyState(summary, runtime)
      : { attention: 'idle', pendingPrompt: null, reason: '' };

    const attention = meta.attentionOverride || classified.attention;
    const attentionAuto = classified.attention;

    // Independent unread flag: explicit manual override wins; otherwise:
    // - If the user authored the latest conversational message, the session is already read.
    // - Otherwise compare lastActivityAt vs lastReadAt (or treat waiting/error as unread if never read).
    let unread = false;
    if (meta.unreadOverride !== null) {
      unread = meta.unreadOverride;
    } else if (summary.lastEventRole === 'user') {
      unread = false;
    } else if (!meta.lastReadAt) {
      // Treat sessions waiting for user action or active recently as unread initially
      unread = attention === 'needs_input' || attention === 'needs_approval' || attention === 'error';
    } else {
      unread = new Date(summary.lastActivityAt).getTime() > new Date(meta.lastReadAt).getTime();
    }

    const now = Date.now();
    const snoozed = Boolean(meta.snoozedUntil && new Date(meta.snoozedUntil).getTime() > now);
    const queue = this.store.listQueue(summary.sessionId);
    const pendingQueueCount = queue.filter((q) => q.delivery === 'queued' || q.delivery === 'sending').length;
    const failedQueueCount = queue.filter((q) => q.delivery === 'failed').length;

    const effectiveProjectPath =
      (!summary.projectPath || summary.projectPath === 'antigravity') && runtime?.cwd
        ? runtime.cwd
        : summary.projectPath;
    const effectiveProjectName =
      effectiveProjectPath && effectiveProjectPath !== summary.projectPath
        ? effectiveProjectPath.split(/[\\/]/).filter(Boolean).pop() || summary.projectName
        : summary.projectName;

    return {
      id: summary.sessionId,
      parentSessionId: summary.parentSessionId || null,
      isSubagent: Boolean(summary.isSubagent || summary.parentSessionId),
      adapterId: summary.adapterId,
      projectId: effectiveProjectPath || summary.projectId,
      projectPath: effectiveProjectPath,
      projectName: effectiveProjectName,
      gitBranch: summary.gitBranch,
      // Single canonical title field — rename updates meta.title directly
      title: meta.title || summary.defaultTitle,
      defaultTitle: summary.defaultTitle,
      isRenamed: Boolean(meta.title),
      lastPreview: summary.lastPreview,
      startedAt: summary.startedAt,
      lastActivityAt: summary.lastActivityAt,
      model: meta.modelOverride || summary.model,
      modelOverride: meta.modelOverride || null,
      permissionMode: meta.permissionModeOverride || summary.permissionMode,
      permissionModeOverride: meta.permissionModeOverride || null,
      chatTheme: meta.chatTheme || null,
      avatar: meta.avatar || null,
      usage: summary.usage,
      // Orthogonal marks: attention, unread, and hibernated never overwrite each other
      attention,
      attentionAuto,
      attentionOverridden: Boolean(meta.attentionOverride),
      attentionReason: classified.reason,
      pendingPrompt: classified.pendingPrompt,
      unread,
      hibernated: meta.hibernated,
      pinned: meta.pinned,
      snoozed,
      snoozedUntil: meta.snoozedUntil,
      runtimeKind: runtime ? runtime.runtimeKind : 'ended',
      runtime,
      hasDraft: Boolean(
        (meta.draft && meta.draft.trim()) ||
          (Array.isArray(meta.draftAttachments) && meta.draftAttachments.length > 0),
      ),
      pendingQueueCount,
      failedQueueCount,
      fileSize: summary.size,
      mtimeMs: summary.mtimeMs,
    };
  }

  getSessionSummary(sessionId) {
    const cached = this.summaries.get(sessionId);
    return cached ? this._composeSession(cached.data) : null;
  }

  listSessions(filters = {}) {
    const items = [];
    for (const cached of this.summaries.values()) {
      const s = this._composeSession(cached.data);
      if (filters.projectId && s.projectId !== filters.projectId) continue;
      if (filters.attention && s.attention !== filters.attention) continue;
      if (filters.unread === true && !s.unread) continue;
      if (filters.waiting === true && s.attention !== 'needs_input' && s.attention !== 'needs_approval') {
        continue;
      }
      if (filters.pinned === true && !s.pinned) continue;
      items.push(s);
    }

    items.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return new Date(b.lastActivityAt).getTime() - new Date(a.lastActivityAt).getTime();
    });
    return items;
  }

  /**
   * Builds the messenger left sidebar tree: projects grouping primary sessions
   * (with child subagent sessions nested under their parent) + todos together.
   */
  getTree() {
    const sessions = this.listSessions();
    const todos = this.store.listTodos();

    // Group subagent sessions under their parent session when the parent exists
    const byId = new Map(sessions.map((s) => [s.id, { ...s, subagents: [] }]));
    const topLevelSessions = [];

    for (const s of byId.values()) {
      if (s.parentSessionId && byId.has(s.parentSessionId)) {
        byId.get(s.parentSessionId).subagents.push(s);
      } else {
        topLevelSessions.push(s);
      }
    }

    // Sort nested subagents newest-first under each parent
    for (const s of topLevelSessions) {
      if (s.subagents.length > 1) {
        s.subagents.sort(
          (a, b) => new Date(b.lastActivityAt).getTime() - new Date(a.lastActivityAt).getTime(),
        );
      }
    }

    const projectsMap = new Map();

    for (const s of topLevelSessions) {
      let proj = projectsMap.get(s.projectId);
      if (!proj) {
        proj = {
          id: s.projectId,
          name: s.projectName,
          path: s.projectPath,
          sessions: [],
          todos: [],
          unreadCount: 0,
          waitingCount: 0,
          runningCount: 0,
          lastActivityAt: s.lastActivityAt,
        };
        projectsMap.set(s.projectId, proj);
      }
      proj.sessions.push(s);

      // Include nested subagent urgency in project rollups so nothing waiting is hidden
      const group = [s, ...s.subagents];
      for (const item of group) {
        if (item.unread) proj.unreadCount += 1;
        if (item.attention === 'needs_input' || item.attention === 'needs_approval') {
          proj.waitingCount += 1;
        }
        if (item.attention === 'running') proj.runningCount += 1;
        if (new Date(item.lastActivityAt) > new Date(proj.lastActivityAt)) {
          proj.lastActivityAt = item.lastActivityAt;
        }
      }
    }

    const unassignedTodos = [];
    for (const t of todos) {
      if (t.projectId && projectsMap.has(t.projectId)) {
        projectsMap.get(t.projectId).todos.push(t);
      } else {
        unassignedTodos.push(t);
      }
    }

    const projects = [...projectsMap.values()].sort(
      (a, b) => new Date(b.lastActivityAt).getTime() - new Date(a.lastActivityAt).getTime(),
    );

    const idleLiveSessions = sessions.filter(
      (s) => s.attention === 'idle' && s.runtimeKind !== 'ended' && !s.hibernated,
    );
    const idleRamMb = Math.round(
      idleLiveSessions.reduce((acc, s) => acc + Number(s.runtime?.rssKb || 0), 0) / 1024,
    );

    const usageSummary = {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      totalTokens: 0,
      costUSD: 0,
    };
    for (const s of sessions) {
      const u = s.usage;
      if (!u) continue;
      usageSummary.inputTokens += Number(u.inputTokens || 0);
      usageSummary.outputTokens += Number(u.outputTokens || 0);
      usageSummary.cacheReadTokens += Number(u.cacheReadTokens || 0);
      usageSummary.cacheCreationTokens += Number(u.cacheCreationTokens || 0);
      usageSummary.costUSD += Number(u.costUSD || 0);
    }
    usageSummary.totalTokens =
      usageSummary.inputTokens +
      usageSummary.outputTokens +
      usageSummary.cacheReadTokens +
      usageSummary.cacheCreationTokens;
    usageSummary.costUSD = Number(usageSummary.costUSD.toFixed(4));

    return {
      projects,
      unassignedTodos,
      counts: {
        total: topLevelSessions.length,
        totalWithSubagents: sessions.length,
        waiting: sessions.filter((s) => s.attention === 'needs_input' || s.attention === 'needs_approval').length,
        unread: sessions.filter((s) => s.unread).length,
        running: sessions.filter((s) => s.attention === 'running').length,
        pinned: topLevelSessions.filter((s) => s.pinned).length,
        snoozed: topLevelSessions.filter((s) => s.snoozed).length,
        hibernated: topLevelSessions.filter((s) => Boolean(s.hibernated)).length,
        idleTerminals: idleLiveSessions.length,
        idleRamMb,
        todosOpen: todos.filter((t) => !t.done).length,
      },
      usageSummary,
      progress: { ...this.progress },
    };
  }

  /**
   * Watches the currently viewed session's transcript file directly so live thinking / tool /
   * reply lines push targeted `session.updated` SSE events in <150ms without full rescans.
   */
  watchActiveSession(sessionId) {
    if (this._closed || !sessionId) return;
    if (this._activeWatch?.sessionId === sessionId) return;

    if (this._activeWatch) {
      if (this._activeWatch.debounce) clearTimeout(this._activeWatch.debounce);
      try {
        this._activeWatch.watcher.close();
      } catch {
        // ignore
      }
      this._activeWatch = null;
    }

    const desc = this.descriptors.get(sessionId);
    if (!desc?.filePath || !fs.existsSync(desc.filePath)) return;

    try {
      const state = { sessionId, watcher: null, debounce: null };
      const trigger = () => {
        if (this._closed) return;
        if (state.debounce) clearTimeout(state.debounce);
        state.debounce = setTimeout(() => {
          this.refreshSingleSession(sessionId).catch(() => {});
        }, 120);
        state.debounce.unref?.();
      };
      state.watcher = fs.watch(desc.filePath, trigger);
      state.watcher.on('error', () => {});
      this._activeWatch = state;
    } catch {
      // fallback to directory watcher & poll
    }
  }

  async refreshSingleSession(sessionId) {
    const desc = this.descriptors.get(sessionId);
    if (!desc?.filePath) return false;
    try {
      const stat = await fs.promises.stat(desc.filePath);
      if (stat.mtimeMs === desc.mtimeMs && stat.size === desc.size) return false;
      const updatedDesc = { ...desc, mtimeMs: stat.mtimeMs, size: stat.size };
      this.descriptors.set(sessionId, updatedDesc);
      await this._indexOne(updatedDesc);
      this.emit('session.updated', { sessionId, mtimeMs: stat.mtimeMs });
      return true;
    } catch {
      return false;
    }
  }

  _computeLiveActivity(attention, messages) {
    if (attention !== 'running') return null;

    // Find start of current turn (after the last user message)
    let turnStart = 0;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === 'user') {
        turnStart = i + 1;
        break;
      }
    }

    let latestThought = null;
    let latestSteps = null;
    let primaryKind = 'thinking';
    let primaryTool = null;
    let primaryDetail = null;
    const rawActions = [];

    const basenameOf = (p) => {
      const s = String(p || '').trim();
      if (!s) return '';
      const parts = s.split(/[\\/]/).filter(Boolean);
      return parts[parts.length - 1] || s;
    };

    for (let i = turnStart; i < messages.length; i += 1) {
      const m = messages[i];
      const blocks = m.blocks || [];
      for (const b of blocks) {
        if (b.type === 'thinking' && b.text) {
          const clean = String(b.text).replace(/\s+/g, ' ').trim();
          if (clean) {
            latestThought = clean.slice(0, 180);
            primaryKind = 'thinking';
            primaryTool = null;
            primaryDetail = clean.slice(-120);
          }
        } else if (b.type === 'tool_use') {
          const name = String(b.name || 'tool');
          const inp = b.input || {};

          if (name === 'update_steps' && Array.isArray(inp.steps)) {
            latestSteps = inp.steps
              .filter((st) => st && st.title)
              .map((st) => ({ title: String(st.title), status: String(st.status || 'pending') }));
            continue;
          }
          if (name === 'TodoWrite' && Array.isArray(inp.todos)) {
            latestSteps = inp.todos
              .filter((st) => st && (st.content || st.title))
              .map((st) => ({
                title: String(st.content || st.title),
                status: st.status === 'completed' ? 'done' : String(st.status || 'pending'),
              }));
            continue;
          }

          primaryKind = 'tool';
          primaryTool = name;
          primaryDetail = null;

          if (name === 'read_file' || name === 'Read' || name === 'view_file') {
            rawActions.push({
              kind: 'read',
              target: basenameOf(inp.Path || inp.file_path || inp.AbsolutePath || 'file'),
            });
          } else if (name === 'edit_file' || name === 'Edit' || name === 'write_file' || name === 'Write') {
            rawActions.push({
              kind: 'edit',
              target: basenameOf(inp.Path || inp.file_path || inp.TargetFile || 'file'),
            });
          } else if (name === 'run_command' || name === 'Bash') {
            const cmd = String(inp.toolSummary || inp.description || inp.CommandLine || inp.command || '').trim();
            rawActions.push({
              kind: 'run',
              target: cmd.replace(/\s+/g, ' ').slice(0, 88),
            });
          } else if (name === 'manage_task') {
            const tid = basenameOf(inp.TaskId || '');
            rawActions.push({
              kind: 'task',
              target: tid || String(inp.Action || 'task'),
            });
          } else if (name === 'search_web' || name === 'Grep' || name === 'Glob') {
            rawActions.push({
              kind: 'search',
              target: String(inp.query || inp.pattern || '').slice(0, 72),
            });
          } else {
            rawActions.push({
              kind: 'tool',
              target: name,
            });
          }
        }
      }
      if (m.text && blocks.every((b) => b.type === 'text')) {
        primaryKind = 'replying';
        primaryTool = null;
        primaryDetail = m.text.replace(/\s+/g, ' ').trim().slice(-120);
      }
    }

    // Group consecutive file reads/edits cleanly just like CLI live feed:
    // "Explored 4 files (App.tsx, store.js, +2)"
    const grouped = [];
    for (const act of rawActions) {
      const prev = grouped[grouped.length - 1];
      if (prev && prev.kind === act.kind && (act.kind === 'read' || act.kind === 'edit' || act.kind === 'task')) {
        if (act.target && !prev.targets.includes(act.target)) prev.targets.push(act.target);
        prev.count += 1;
      } else {
        grouped.push({
          kind: act.kind,
          count: 1,
          targets: act.target ? [act.target] : [],
        });
      }
    }

    const actions = grouped.slice(-10).map((g, idx, arr) => {
      const isLast = idx === arr.length - 1 && primaryKind === 'tool';
      const shown = g.targets.slice(0, 3).join(', ');
      const extra = g.targets.length > 3 ? `, +${g.targets.length - 3}` : '';
      let label = '';
      let detail = shown ? `${shown}${extra}` : '';
      if (g.kind === 'read') {
        label = `Explored ${g.count} file${g.count === 1 ? '' : 's'}`;
      } else if (g.kind === 'edit') {
        label = `Edited ${g.count} file${g.count === 1 ? '' : 's'}`;
      } else if (g.kind === 'run') {
        label = 'Ran';
      } else if (g.kind === 'task') {
        label = `Checked ${g.count} task${g.count === 1 ? '' : 's'}`;
      } else if (g.kind === 'search') {
        label = 'Searched';
      } else {
        label = g.targets[0] || 'Tool';
        detail = '';
      }
      return {
        id: `la-${idx}`,
        kind: g.kind,
        label,
        detail,
        status: isLast ? 'running' : 'done',
      };
    });

    return {
      kind: primaryKind,
      toolName: primaryTool,
      detail: primaryDetail,
      thought: latestThought,
      actions,
      steps: latestSteps,
    };
  }

  async getSessionDetail(sessionId) {
    let desc = this.descriptors.get(sessionId);
    if (!desc) {
      await this.scan({ progressive: false });
      desc = this.descriptors.get(sessionId);
    }
    if (!desc) return null;

    // Ensure summary exists
    if (!this.summaries.has(sessionId)) {
      await this._indexOne(desc);
    }
    const summaryEntry = this.summaries.get(sessionId);
    if (!summaryEntry) return null;

    const adapter = this.registry.get(desc.adapterId);
    let detailEntry = this.details.get(sessionId);
    if (!detailEntry || detailEntry.mtimeMs !== desc.mtimeMs || detailEntry.size !== desc.size) {
      const parsed = await adapter.readSessionDetail(desc);
      detailEntry = { mtimeMs: desc.mtimeMs, size: desc.size, data: parsed };
      this.details.set(sessionId, detailEntry);
    }

    const session = this._composeSession(summaryEntry.data);
    const meta = this.store.getSessionMeta(sessionId);
    const queue = this.store.listQueue(sessionId);
    const billing = adapter.detectBilling(summaryEntry.data);

    return {
      ...session,
      billing,
      liveActivity: this._computeLiveActivity(session.attention, detailEntry.data.messages),
      draft: meta.draft,
      draftQuoteId: meta.draftQuoteId,
      draftAttachments: meta.draftAttachments || [],
      pinnedMessageIds: meta.pinnedMessageIds,
      queue,
      messages: detailEntry.data.messages,
      timeline: detailEntry.data.timeline,
      usage: detailEntry.data.usage,
      pendingPrompt: detailEntry.data.pendingChoice || session.pendingPrompt,
    };
  }

  getRunningSessions() {
    return this.listSessions().filter((s) => s.attention === 'running');
  }
}
