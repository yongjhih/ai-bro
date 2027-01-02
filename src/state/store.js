import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  CANONICAL_ATTENTION_STATES,
  CANONICAL_AVATAR_PALETTES,
  CANONICAL_CHAT_THEMES,
  CANONICAL_DELIVERY_STATES,
  ensureDataDirs,
} from '../config.js';

function createDefaultState() {
  return {
    version: 1,
    sessions: {},
    queue: [],
    shellRuns: [],
    todos: [],
    hibernationHistory: [],
    settings: {
      locale: 'zh-TW',
      theme: 'system',
      defaultAdapter: 'agy',
      defaultWorkdirMode: 'last_used', // 'last_used' | 'fixed'
      defaultWorkdirPath: '',
      lastUsedWorkdir: '',
      defaultModel: '',
      defaultPermissionMode: 'default',
      sendShortcut: 'enter', // 'enter' | 'shift_enter'
      defaultChatTheme: 'classic',
      lanAccessPolicy: 'ask', // 'ask' | 'allow'
      composerMaxHeight: 220, // px (100..500)
      showSidebarAvatars: true,
      showChatAvatars: true,
      assistantSessionId: null,
    },
  };
}

function sanitizeDraftAttachments(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const a of list) {
    if (!a || typeof a !== 'object' || !a.id || !a.localPath || !a.url) continue;
    const id = String(a.id);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      filename: String(a.filename || 'file'),
      mimeType: String(a.mimeType || 'application/octet-stream'),
      size: Number(a.size || 0),
      localPath: String(a.localPath),
      url: String(a.url),
      isImage: Boolean(a.isImage),
    });
  }
  return out;
}

function sanitizeAvatarOverride(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 32) : null;
  const variantNum = raw.variant !== null && raw.variant !== undefined && raw.variant !== '' ? Number(raw.variant) : NaN;
  const variant = Number.isInteger(variantNum) && variantNum >= 0 && variantNum <= 7 ? variantNum : null;
  const palette =
    typeof raw.palette === 'string' && CANONICAL_AVATAR_PALETTES.includes(raw.palette)
      ? raw.palette
      : null;
  const emoji =
    typeof raw.emoji === 'string' && raw.emoji.trim() ? raw.emoji.trim().slice(0, 8) : null;
  if (name === null && variant === null && palette === null && emoji === null) return null;
  return { name, variant, palette, emoji };
}

function normalizeSessionMeta(meta = {}) {
  return {
    title: typeof meta.title === 'string' && meta.title.trim() ? meta.title.trim() : null,
    unreadOverride: typeof meta.unreadOverride === 'boolean' ? meta.unreadOverride : null,
    lastReadAt: typeof meta.lastReadAt === 'string' ? meta.lastReadAt : null,
    attentionOverride:
      meta.attentionOverride && CANONICAL_ATTENTION_STATES.includes(meta.attentionOverride)
        ? meta.attentionOverride
        : null,
    pinned: Boolean(meta.pinned),
    snoozedUntil: typeof meta.snoozedUntil === 'string' ? meta.snoozedUntil : null,
    hibernated: meta.hibernated && typeof meta.hibernated === 'object' ? meta.hibernated : null,
    draft: typeof meta.draft === 'string' ? meta.draft : '',
    draftQuoteId: typeof meta.draftQuoteId === 'string' ? meta.draftQuoteId : null,
    draftAttachments: sanitizeDraftAttachments(meta.draftAttachments),
    pinnedMessageIds: Array.isArray(meta.pinnedMessageIds) ? [...new Set(meta.pinnedMessageIds)] : [],
    modelOverride: typeof meta.modelOverride === 'string' && meta.modelOverride.trim() ? meta.modelOverride.trim() : null,
    permissionModeOverride:
      typeof meta.permissionModeOverride === 'string' && meta.permissionModeOverride.trim()
        ? meta.permissionModeOverride.trim()
        : null,
    chatTheme:
      typeof meta.chatTheme === 'string' && CANONICAL_CHAT_THEMES.includes(meta.chatTheme)
        ? meta.chatTheme
        : null,
    avatar: sanitizeAvatarOverride(meta.avatar),
  };
}

export class StateStore extends EventEmitter {
  constructor(config) {
    super();
    this.config = config;
    this.state = createDefaultState();
    ensureDataDirs(config);
    this.load();
  }

  load() {
    try {
      if (!fs.existsSync(this.config.stateFile)) {
        this.state = createDefaultState();
        return;
      }
      const raw = fs.readFileSync(this.config.stateFile, 'utf8');
      const parsed = JSON.parse(raw);
      const rawShellRuns = Array.isArray(parsed.shellRuns) ? parsed.shellRuns : [];
      const sanitizedShellRuns = rawShellRuns.map((run) =>
        run && run.status === 'running'
          ? {
              ...run,
              status: 'cancelled',
              error: run.error || 'Interrupted by server restart',
              finishedAt: run.finishedAt || new Date().toISOString(),
            }
          : run,
      );
      this.state = {
        ...createDefaultState(),
        ...parsed,
        sessions: parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {},
        queue: Array.isArray(parsed.queue) ? parsed.queue : [],
        shellRuns: sanitizedShellRuns,
        todos: Array.isArray(parsed.todos) ? parsed.todos : [],
        hibernationHistory: Array.isArray(parsed.hibernationHistory) ? parsed.hibernationHistory : [],
        settings: {
          ...createDefaultState().settings,
          ...(parsed.settings || {}),
        },
      };
    } catch {
      this.state = createDefaultState();
    }
  }

  save() {
    ensureDataDirs(this.config);
    const tmp = `${this.config.stateFile}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmp, this.config.stateFile);
  }

  getSessionMeta(sessionId) {
    return normalizeSessionMeta(this.state.sessions[sessionId]);
  }

  updateSessionMeta(sessionId, patch = {}) {
    const current = this.getSessionMeta(sessionId);
    const next = { ...current };

    if ('title' in patch) {
      next.title = typeof patch.title === 'string' && patch.title.trim() ? patch.title.trim() : null;
    }
    if ('unread' in patch) {
      if (patch.unread === null) {
        next.unreadOverride = null;
      } else if (patch.unread === false) {
        // Explicit mark-read clears manual override and advances lastReadAt so
        // future messages arriving later automatically mark the session unread again!
        next.unreadOverride = null;
        next.lastReadAt = patch.lastReadAt || new Date().toISOString();
      } else {
        next.unreadOverride = true;
      }
    }
    if ('lastReadAt' in patch && !('unread' in patch)) {
      next.lastReadAt = patch.lastReadAt || null;
      next.unreadOverride = null;
    }
    if ('attentionOverride' in patch) {
      if (patch.attentionOverride === null || patch.attentionOverride === '') {
        next.attentionOverride = null;
      } else if (CANONICAL_ATTENTION_STATES.includes(patch.attentionOverride)) {
        next.attentionOverride = patch.attentionOverride;
      } else {
        throw new Error(`Invalid attention state: ${patch.attentionOverride}`);
      }
    }
    if ('pinned' in patch) {
      next.pinned = Boolean(patch.pinned);
    }
    if ('snoozedUntil' in patch) {
      next.snoozedUntil = patch.snoozedUntil || null;
    }
    if ('hibernated' in patch) {
      next.hibernated = patch.hibernated || null;
    }
    if ('draft' in patch) {
      next.draft = typeof patch.draft === 'string' ? patch.draft : '';
    }
    if ('draftQuoteId' in patch) {
      next.draftQuoteId = typeof patch.draftQuoteId === 'string' ? patch.draftQuoteId : null;
    }
    if ('draftAttachments' in patch) {
      next.draftAttachments = sanitizeDraftAttachments(patch.draftAttachments);
    }
    if ('pinnedMessageIds' in patch && Array.isArray(patch.pinnedMessageIds)) {
      next.pinnedMessageIds = [...new Set(patch.pinnedMessageIds.map(String))];
    }
    if ('modelOverride' in patch) {
      next.modelOverride =
        typeof patch.modelOverride === 'string' && patch.modelOverride.trim()
          ? patch.modelOverride.trim()
          : null;
    }
    if ('permissionModeOverride' in patch) {
      next.permissionModeOverride =
        typeof patch.permissionModeOverride === 'string' && patch.permissionModeOverride.trim()
          ? patch.permissionModeOverride.trim()
          : null;
    }
    if ('chatTheme' in patch) {
      if (patch.chatTheme === null || patch.chatTheme === '' || patch.chatTheme === 'default') {
        next.chatTheme = null;
      } else if (CANONICAL_CHAT_THEMES.includes(patch.chatTheme)) {
        next.chatTheme = patch.chatTheme;
      } else {
        throw new Error(`Invalid chat theme: ${patch.chatTheme}`);
      }
    }
    if ('avatar' in patch) {
      next.avatar = sanitizeAvatarOverride(patch.avatar);
    }
    if ('togglePinMessageId' in patch && patch.togglePinMessageId) {
      const id = String(patch.togglePinMessageId);
      const set = new Set(next.pinnedMessageIds);
      if (set.has(id)) set.delete(id);
      else set.add(id);
      next.pinnedMessageIds = [...set];
    }

    this.state.sessions[sessionId] = next;
    this.save();
    this.emit('session.meta', { sessionId, meta: next });
    return next;
  }

  // --- Queue management (persisted across server restarts) ---

  listQueue(sessionId = null) {
    if (!sessionId) return [...this.state.queue];
    return this.state.queue.filter((item) => item.sessionId === sessionId);
  }

  enqueueMessage({
    sessionId,
    text,
    quoteId = null,
    kind = 'reply',
    payload = null,
    delivery = 'queued',
  }) {
    if (!CANONICAL_DELIVERY_STATES.includes(delivery)) {
      throw new Error(`Invalid delivery state: ${delivery}`);
    }
    const now = new Date().toISOString();
    const item = {
      id: crypto.randomUUID(),
      sessionId,
      text: String(text ?? ''),
      quoteId: quoteId || null,
      kind,
      payload,
      delivery,
      paused: false,
      pausedReason: null,
      error: null,
      screenBefore: null,
      screenAfter: null,
      createdAt: now,
      updatedAt: now,
    };
    this.state.queue.push(item);
    this.save();
    this.emit('queue.updated', { sessionId, item });
    return item;
  }

  updateQueueItem(id, patch = {}) {
    const idx = this.state.queue.findIndex((q) => q.id === id);
    if (idx === -1) return null;
    const prev = this.state.queue[idx];
    const normalizedPatch = { ...patch };
    if ('paused' in normalizedPatch) {
      normalizedPatch.paused = Boolean(normalizedPatch.paused);
      if (!normalizedPatch.paused) {
        normalizedPatch.pausedReason = null;
      } else if (!('pausedReason' in normalizedPatch) && !prev.pausedReason) {
        normalizedPatch.pausedReason = 'manual';
      }
    }
    const next = {
      ...prev,
      ...normalizedPatch,
      updatedAt: new Date().toISOString(),
    };
    if (patch.delivery && !CANONICAL_DELIVERY_STATES.includes(patch.delivery)) {
      throw new Error(`Invalid delivery state: ${patch.delivery}`);
    }
    this.state.queue[idx] = next;
    this.save();
    this.emit('queue.updated', { sessionId: next.sessionId, item: next });
    return next;
  }

  removeQueueItem(id) {
    const idx = this.state.queue.findIndex((q) => q.id === id);
    if (idx === -1) return false;
    const [removed] = this.state.queue.splice(idx, 1);
    this.save();
    this.emit('queue.updated', { sessionId: removed.sessionId, removedId: id });
    return true;
  }

  // --- Shell command runs (`!command` executed locally per session) ---

  listShellRuns(sessionId = null) {
    const runs = Array.isArray(this.state.shellRuns) ? this.state.shellRuns : [];
    if (!sessionId) return [...runs];
    return runs.filter((r) => r.sessionId === sessionId);
  }

  getShellRun(id) {
    const runs = Array.isArray(this.state.shellRuns) ? this.state.shellRuns : [];
    return runs.find((r) => r.id === id) || null;
  }

  addShellRun({ sessionId, command, cwd, status = 'running' }) {
    if (!Array.isArray(this.state.shellRuns)) this.state.shellRuns = [];
    const now = new Date().toISOString();
    const run = {
      id: crypto.randomUUID(),
      sessionId,
      command: String(command ?? ''),
      cwd: String(cwd ?? ''),
      status,
      output: '',
      truncated: false,
      exitCode: null,
      signal: null,
      error: null,
      durationMs: 0,
      createdAt: now,
      finishedAt: null,
    };
    this.state.shellRuns.push(run);
    // Keep at most 50 runs per session and 300 total so state.json stays compact
    const perSession = this.state.shellRuns.filter((r) => r.sessionId === sessionId);
    if (perSession.length > 50) {
      const dropIds = new Set(perSession.slice(0, perSession.length - 50).map((r) => r.id));
      this.state.shellRuns = this.state.shellRuns.filter((r) => !dropIds.has(r.id));
    }
    if (this.state.shellRuns.length > 300) {
      this.state.shellRuns = this.state.shellRuns.slice(this.state.shellRuns.length - 300);
    }
    this.save();
    this.emit('shell.updated', { sessionId, run });
    return run;
  }

  updateShellRun(id, patch = {}, { persist = true } = {}) {
    if (!Array.isArray(this.state.shellRuns)) return null;
    const idx = this.state.shellRuns.findIndex((r) => r.id === id);
    if (idx === -1) return null;
    const prev = this.state.shellRuns[idx];
    const next = {
      ...prev,
      ...patch,
    };
    this.state.shellRuns[idx] = next;
    if (persist) {
      this.save();
    }
    this.emit('shell.updated', { sessionId: next.sessionId, run: next });
    return next;
  }

  removeShellRun(id) {
    if (!Array.isArray(this.state.shellRuns)) return false;
    const idx = this.state.shellRuns.findIndex((r) => r.id === id);
    if (idx === -1) return false;
    const [removed] = this.state.shellRuns.splice(idx, 1);
    this.save();
    this.emit('shell.updated', { sessionId: removed.sessionId, removedId: id });
    return true;
  }

  // --- Workspace items (todos / snoozed / pinned alongside sessions) ---

  listTodos(filter = {}) {
    return this.state.todos.filter((t) => {
      if (filter.projectId && t.projectId !== filter.projectId) return false;
      if (typeof filter.done === 'boolean' && t.done !== filter.done) return false;
      return true;
    });
  }

  addTodo({ title, projectId = null, sessionId = null, pinned = false, snoozedUntil = null, links = [] }) {
    if (!title || !String(title).trim()) {
      throw new Error('Todo title is required');
    }
    const now = new Date().toISOString();
    const todo = {
      id: crypto.randomUUID(),
      title: String(title).trim(),
      projectId: projectId || null,
      sessionId: sessionId || null,
      done: false,
      pinned: Boolean(pinned),
      snoozedUntil: snoozedUntil || null,
      links: Array.isArray(links) ? links : [],
      createdAt: now,
      updatedAt: now,
    };
    this.state.todos.unshift(todo);
    this.save();
    this.emit('todo.updated', { todo });
    return todo;
  }

  updateTodo(id, patch = {}) {
    const idx = this.state.todos.findIndex((t) => t.id === id);
    if (idx === -1) return null;
    const prev = this.state.todos[idx];
    const next = {
      ...prev,
      ...('title' in patch ? { title: String(patch.title).trim() } : {}),
      ...('projectId' in patch ? { projectId: patch.projectId || null } : {}),
      ...('sessionId' in patch ? { sessionId: patch.sessionId || null } : {}),
      ...('done' in patch ? { done: Boolean(patch.done) } : {}),
      ...('pinned' in patch ? { pinned: Boolean(patch.pinned) } : {}),
      ...('snoozedUntil' in patch ? { snoozedUntil: patch.snoozedUntil || null } : {}),
      ...('links' in patch && Array.isArray(patch.links) ? { links: patch.links } : {}),
      updatedAt: new Date().toISOString(),
    };
    this.state.todos[idx] = next;
    this.save();
    this.emit('todo.updated', { todo: next });
    return next;
  }

  deleteTodo(id) {
    const idx = this.state.todos.findIndex((t) => t.id === id);
    if (idx === -1) return false;
    this.state.todos.splice(idx, 1);
    this.save();
    this.emit('todo.updated', { removedId: id });
    return true;
  }

  // --- Hibernation history log (persisted for terminal close & recall) ---

  listHibernationHistory(limit = 100) {
    return this.state.hibernationHistory.slice(0, limit);
  }

  recordHibernation({
    sessionId,
    title,
    projectName,
    projectPath,
    adapterId = 'claude-code',
    runtimeKind = 'iterm',
    closedTerminal = true,
    previousAttention = 'idle',
    itermWindowId = null,
    itermTabIndex = null,
    resumeCommand = null,
    hibernatedAt = new Date().toISOString(),
  }) {
    const entry = {
      id: crypto.randomUUID(),
      sessionId,
      title: title || sessionId.slice(0, 8),
      projectName: projectName || '',
      projectPath: projectPath || '',
      adapterId,
      runtimeKind,
      closedTerminal: Boolean(closedTerminal),
      previousAttention,
      itermWindowId,
      itermTabIndex,
      resumeCommand,
      hibernatedAt,
      wokenAt: null,
      wokeIn: null,
    };
    this.state.hibernationHistory.unshift(entry);
    if (this.state.hibernationHistory.length > 500) {
      this.state.hibernationHistory.length = 500;
    }
    this.save();
    this.emit('hibernation.updated', { entry });
    return entry;
  }

  markHibernationWoken(sessionId, wokeIn = null) {
    const entry = this.state.hibernationHistory.find(
      (e) => e.sessionId === sessionId && !e.wokenAt,
    );
    if (!entry) return null;
    entry.wokenAt = new Date().toISOString();
    entry.wokeIn = wokeIn;
    this.save();
    this.emit('hibernation.updated', { entry });
    return entry;
  }

  getSettings() {
    return { ...this.state.settings };
  }

  updateSettings(patch = {}) {
    this.state.settings = {
      ...this.state.settings,
      ...patch,
    };
    this.save();
    this.emit('settings.updated', { settings: this.state.settings });
    return this.getSettings();
  }
}
