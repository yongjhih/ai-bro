import { useCallback, useEffect, useRef, useState } from 'react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { SidebarTree, type AppView } from '@/components/SidebarTree';
import type { NewSessionPreset } from '@/components/NewSessionDialog';
import { NewConversationPane } from '@/components/NewConversationPane';
import { ResizeHandle } from '@/components/ResizeHandle';
import { ConversationPane } from '@/components/ConversationPane';
import { AiChatView, HibernationView, SearchView, TimelineView, UsageView } from '@/components/WorkspaceViews';
import { RemoteConnectGate, isRemoteHost } from '@/components/RemoteConnectGate';
import { StatusBar } from '@/components/StatusBar';
import { MobileBottomDock } from '@/components/MobileBottomDock';
import { AuthorizedClientsDialog } from '@/components/AuthorizedClientsDialog';
import { SettingsDialog } from '@/components/SettingsDialog';
import { AvatarPersonaDialog } from '@/components/AvatarPersonaDialog';
import {
  LocalAuthorizePage,
  LocalConsentDialog,
  type PendingOriginRequest,
} from '@/components/LocalConsentDialog';
import { api } from '@/lib/api';
import { registerRuntimeAdapters } from '@/lib/model-options';
import { registerWebUiMcpTools } from '@/lib/webmcp';
import { isImeEvent } from '@/lib/ime';
import { detectInitialLocale, isSupportedLocale, type Locale } from '@/lib/i18n';
import { computeEffectiveSidebarWidth, useViewportLayout } from '@/lib/use-viewport';
import type {
  AppSettings,
  AssistantInfo,
  HealthInfo,
  SessionDetail,
  SessionSummary,
  ShellRun,
  WorkspaceTodo,
  WorkspaceTree,
} from '@/lib/types';

const DEFAULT_SETTINGS: AppSettings = {
  locale: 'zh-TW',
  theme: 'system',
  defaultAdapter: 'agy',
  defaultWorkdirMode: 'last_used',
  defaultWorkdirPath: '',
  lastUsedWorkdir: '',
  defaultModel: '',
  defaultPermissionMode: 'default',
  sendShortcut: 'enter',
  defaultChatTheme: 'classic',
  showSidebarAvatars: true,
  showChatAvatars: true,
};

const BASE_PATH = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '');

function stripBase(pathname: string): string {
  if (BASE_PATH && pathname.startsWith(BASE_PATH)) {
    const rest = pathname.slice(BASE_PATH.length);
    return rest.startsWith('/') ? rest : `/${rest}`;
  }
  return pathname || '/';
}

function withBase(subpath: string): string {
  const clean = subpath.startsWith('/') ? subpath : `/${subpath}`;
  return `${BASE_PATH}${clean}` || '/';
}

function parseRoute(pathname: string): { view: AppView; sessionId: string | null } {
  const rel = stripBase(pathname);
  if (rel.startsWith('/s/')) {
    return { view: 'chat', sessionId: decodeURIComponent(rel.slice(3)) };
  }
  if (rel === '/new') return { view: 'new-chat', sessionId: null };
  if (rel === '/search') return { view: 'search', sessionId: null };
  if (rel === '/timeline') return { view: 'timeline', sessionId: null };
  if (rel === '/usage') return { view: 'usage', sessionId: null };
  if (rel === '/ai-chat') return { view: 'ai-chat', sessionId: null };
  if (rel === '/hibernation') return { view: 'hibernation', sessionId: null };
  return { view: 'chat', sessionId: null };
}

export default function App() {
  const initialRoute = parseRoute(window.location.pathname);
  const viewport = useViewportLayout();
  const prevFormFactorRef = useRef(viewport.formFactor);
  const [view, setView] = useState<AppView>(initialRoute.view);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(initialRoute.sessionId);
  const activeSessionIdRef = useRef<string | null>(activeSessionId);
  activeSessionIdRef.current = activeSessionId;
  const loadedSliceRef = useRef<{ sessionId: string; startIndex: number } | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [highlightMessageId, setHighlightMessageId] = useState<string | null>(null);
  const [tree, setTree] = useState<WorkspaceTree | null>(null);
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [clientsDialogOpen, setClientsDialogOpen] = useState(false);
  const [settingsDialogOpen, setSettingsDialogOpen] = useState(false);
  const [editingAvatarSession, setEditingAvatarSession] = useState<SessionSummary | null>(null);
  const [activeSession, setActiveSession] = useState<SessionDetail | null>(null);
  const [loadingTree, setLoadingTree] = useState(true);
  const [loadingSession, setLoadingSession] = useState(false);
  // On phone (<640px): start on full-width chat list unless user opened a direct session/sub-view URL
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 640) {
      return initialRoute.view === 'chat' && !initialRoute.sessionId;
    }
    return true;
  });
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    const saved = Number(window.localStorage.getItem('ai-chat:sidebar-width'));
    return Number.isFinite(saved) && saved >= 240 && saved <= 480 ? saved : 312;
  });
  const [sidebarResizing, setSidebarResizing] = useState(false);
  const [pendingConsent, setPendingConsent] = useState<PendingOriginRequest | null>(null);
  const [newSessionPreset, setNewSessionPreset] = useState<NewSessionPreset | null>(null);
  const [searchInitialQuery, setSearchInitialQuery] = useState('');
  const [assistantInfo, setAssistantInfo] = useState<AssistantInfo | null>(null);
  const [managingAssistant, setManagingAssistant] = useState(false);
  const [webmcpState, setWebmcpState] = useState<{
    nativeModelContextSupported: boolean;
    tools: Array<{ name: string; description: string; readOnly: boolean }>;
  }>({ nativeModelContextSupported: false, tools: [] });
  const [authorizeRouteReq, setAuthorizeRouteReq] = useState<PendingOriginRequest | null>(() => {
    if (isRemoteHost()) return null;
    if (stripBase(window.location.pathname) === '/authorize') {
      const params = new URLSearchParams(window.location.search);
      const originParam = params.get('origin');
      if (originParam) {
        return {
          origin: originParam,
          code: params.get('code') || '',
          deviceName: params.get('device') || undefined,
          clientIp: params.get('ip') || undefined,
        };
      }
    }
    return null;
  });
  const [remoteConnected, setRemoteConnected] = useState<boolean>(() => {
    if (!isRemoteHost()) return true;
    return Boolean(window.sessionStorage.getItem('ai-chat:auth-token'));
  });
  const [revokedNotice, setRevokedNotice] = useState(false);
  const [locale, setLocale] = useState<Locale>(() => detectInitialLocale());
  const [dark, setDark] = useState<boolean>(() => {
    const saved = window.localStorage.getItem('ai-chat:theme');
    if (saved) return saved === 'dark';
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches || false;
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    window.localStorage.setItem('ai-chat:theme', dark ? 'dark' : 'light');
  }, [dark]);

  useEffect(() => {
    document.documentElement.lang = locale;
    window.localStorage.setItem('ai-chat:locale', locale);
  }, [locale]);

  useEffect(() => {
    window.localStorage.setItem('ai-chat:sidebar-width', String(sidebarWidth));
  }, [sidebarWidth]);

  // Smooth fold/unfold & orientation adaptation:
  // - Unfolding phone -> foldable/tablet/desktop automatically reveals the side-by-side sidebar.
  // - Folding foldable/tablet/desktop -> phone keeps active chat full-width (or chat list if none active).
  useEffect(() => {
    const prev = prevFormFactorRef.current;
    if (prev === viewport.formFactor) return;
    prevFormFactorRef.current = viewport.formFactor;
    if (prev === 'phone' && viewport.formFactor !== 'phone') {
      setSidebarOpen(true);
    } else if (prev !== 'phone' && viewport.formFactor === 'phone') {
      setSidebarOpen(view === 'chat' && !activeSessionIdRef.current);
    }
  }, [viewport.formFactor, view]);

  const navigate = useCallback((nextPath: string, nextView: AppView, nextSessionId: string | null) => {
    const full = withBase(nextPath);
    if (window.location.pathname !== full) {
      window.history.pushState({ view: nextView, sessionId: nextSessionId }, '', full);
    }
    setView(nextView);
    if (nextSessionId !== undefined) setActiveSessionId(nextSessionId);
  }, []);

  useEffect(() => {
    const onPop = () => {
      const r = parseRoute(window.location.pathname);
      setView(r.view);
      if (r.sessionId) setActiveSessionId(r.sessionId);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const refreshHealth = useCallback(async () => {
    try {
      const h = await api.health();
      setHealth(h);
    } catch {
      // ignore
    }
  }, []);

  const refreshSettings = useCallback(async () => {
    try {
      const res = await api.settings();
      if (res?.settings) {
        const merged = { ...DEFAULT_SETTINGS, ...res.settings };
        setSettings(merged);
        if (isSupportedLocale(merged.locale) && !window.localStorage.getItem('ai-chat:locale')) {
          setLocale(merged.locale);
        }
      }
    } catch {
      // ignore
    }
  }, []);

  const refreshAssistant = useCallback(async () => {
    try {
      const info = await api.getAssistant();
      setAssistantInfo(info);
    } catch {
      // ignore
    }
  }, []);

  const handleUpdateSettings = useCallback(async (patch: Partial<AppSettings>) => {
    const res = await api.patchSettings(patch);
    if (res?.settings) {
      setSettings({ ...DEFAULT_SETTINGS, ...res.settings });
    }
  }, []);

  const handleChangeLocale = useCallback((nextLocale: Locale) => {
    setLocale(nextLocale);
    window.localStorage.setItem('ai-chat:locale', nextLocale);
    api.patchSettings({ locale: nextLocale }).catch(() => {});
  }, []);

  const refreshTree = useCallback(async () => {
    try {
      const data = await api.tree();
      setTree(data);
      setLoadingTree(false);
    } catch {
      setLoadingTree(false);
    }
  }, []);

  const refreshSession = useCallback(async (id: string, { silent = false } = {}) => {
    if (!silent) setLoadingSession(true);
    try {
      const slice = loadedSliceRef.current;
      const opts =
        slice && slice.sessionId === id ? { fromIndex: slice.startIndex } : { limit: 120 };
      const detail = await api.session(id, opts);
      if (detail.pagination) {
        loadedSliceRef.current = { sessionId: id, startIndex: detail.pagination.startIndex };
      }
      setActiveSession(detail);
    } catch {
      if (!silent) setActiveSession(null);
    } finally {
      if (!silent) setLoadingSession(false);
    }
  }, []);

  const handleLoadOlderMessages = useCallback(async (id: string) => {
    if (loadingOlder) return;
    const current = loadedSliceRef.current;
    const before = current && current.sessionId === id ? current.startIndex : 0;
    if (before <= 0) return;
    setLoadingOlder(true);
    try {
      const older = await api.session(id, { limit: 120, before });
      if (older.pagination) {
        loadedSliceRef.current = { sessionId: id, startIndex: older.pagination.startIndex };
      }
      setActiveSession((prev) => {
        if (!prev || prev.id !== id) return prev;
        const existingIds = new Set(prev.messages.map((m) => m.id));
        const prepended = older.messages.filter((m) => !existingIds.has(m.id));
        return {
          ...prev,
          messages: [...prepended, ...prev.messages],
          pagination: older.pagination
            ? {
                ...older.pagination,
                endIndex: prev.pagination?.endIndex ?? older.pagination.totalMessages,
              }
            : prev.pagination,
        };
      });
    } finally {
      setLoadingOlder(false);
    }
  }, [loadingOlder]);

  const handleEnsureMessageLoaded = useCallback(async (id: string, messageIndex: number) => {
    const current = loadedSliceRef.current;
    if (current && current.sessionId === id && messageIndex >= current.startIndex) return;
    const fromIndex = Math.max(0, messageIndex - 15);
    const detail = await api.session(id, { fromIndex });
    if (detail.pagination) {
      loadedSliceRef.current = { sessionId: id, startIndex: detail.pagination.startIndex };
    }
    setActiveSession(detail);
  }, []);

  useEffect(() => {
    if (!remoteConnected) return;
    refreshTree();
    refreshHealth();
    refreshSettings();
    refreshAssistant();
    api
      .adapters?.()
      ?.then((res) => {
        if (Array.isArray(res?.adapters)) registerRuntimeAdapters(res.adapters);
      })
      .catch(() => {});
    const onAuthRevoked = () => {
      if (!isRemoteHost()) return;
      window.sessionStorage.removeItem('ai-chat:auth-token');
      window.sessionStorage.removeItem('ai-bro:auth-token');
      setTree(null);
      setActiveSession(null);
      setRevokedNotice(true);
      setRemoteConnected(false);
    };
    window.addEventListener('ai-chat:auth-revoked', onAuthRevoked);
    const close = api.openEvents((eventType, payload) => {
      if (eventType === 'auth.revoked') {
        onAuthRevoked();
        return;
      }
      if (eventType === 'settings.updated') {
        refreshSettings();
        refreshAssistant();
        return;
      }
      if (eventType === 'auth.clients_updated') {
        refreshHealth();
        return;
      }
      if (eventType === 'auth.origin_requested' && !isRemoteHost() && payload && typeof payload === 'object') {
        const req = payload as PendingOriginRequest;
        if (req.origin) setPendingConsent(req);
        refreshHealth();
        return;
      }
      if (eventType === 'auth.origin_approved' || eventType === 'auth.origin_denied') {
        setPendingConsent(null);
        refreshHealth();
        return;
      }
      if (eventType === 'ui.navigate' && payload && typeof payload === 'object') {
        const nav = payload as { view?: AppView; sessionId?: string | null; messageId?: string | null };
        if (nav.sessionId) {
          setHighlightMessageId(nav.messageId || null);
          navigate(`/s/${encodeURIComponent(nav.sessionId)}`, 'chat', nav.sessionId);
        } else if (nav.view) {
          navigate(nav.view === 'chat' ? '/' : `/${nav.view}`, nav.view, activeSessionIdRef.current);
        }
        return;
      }
      if (eventType === 'shell.updated' && payload && typeof payload === 'object') {
        const ev = payload as { sessionId?: string; run?: ShellRun; removedId?: string };
        if (ev.sessionId && ev.sessionId === activeSessionIdRef.current) {
          setActiveSession((prev) => {
            if (!prev || prev.id !== ev.sessionId) return prev;
            const prevRuns = prev.shellRuns || [];
            if (ev.removedId) {
              return { ...prev, shellRuns: prevRuns.filter((r) => r.id !== ev.removedId) };
            }
            if (ev.run) {
              const exists = prevRuns.some((r) => r.id === ev.run!.id);
              const nextRuns = exists
                ? prevRuns.map((r) => (r.id === ev.run!.id ? ev.run! : r))
                : [...prevRuns, ev.run!];
              return { ...prev, shellRuns: nextRuns };
            }
            return prev;
          });
        }
        return;
      }
      if (eventType === 'session.updated' && payload && typeof payload === 'object') {
        const sid = (payload as { sessionId?: string }).sessionId;
        if (sid && sid === activeSessionIdRef.current) {
          refreshSession(sid, { silent: true });
          refreshTree();
        }
        return;
      }
      refreshTree();
      if (activeSessionIdRef.current) refreshSession(activeSessionIdRef.current, { silent: true });
    });
    return () => {
      window.removeEventListener('ai-chat:auth-revoked', onAuthRevoked);
      close();
    };
  }, [remoteConnected, refreshTree, refreshHealth, refreshSettings, refreshAssistant, refreshSession, navigate]);

  // Keep dedicated AI Assistant session loaded when viewing the AI Assistant tab
  useEffect(() => {
    if (view === 'ai-chat' && assistantInfo?.sessionId && assistantInfo.sessionExists && !managingAssistant) {
      if (activeSessionId !== assistantInfo.sessionId) {
        setActiveSessionId(assistantInfo.sessionId);
      }
    }
  }, [view, assistantInfo, managingAssistant, activeSessionId]);

  const liveUiRefs = useRef({
    tree,
    view,
    activeSessionId,
    locale,
    isPhone: viewport.isPhone,
    assistantSessionId: assistantInfo?.sessionId || null,
  });
  liveUiRefs.current = {
    tree,
    view,
    activeSessionId,
    locale,
    isPhone: viewport.isPhone,
    assistantSessionId: assistantInfo?.sessionId || null,
  };

  // Select first session automatically on root load when available
  useEffect(() => {
    if (view === 'chat' && !activeSessionId && tree) {
      const first = tree.projects[0]?.sessions[0];
      if (first) {
        navigate(`/s/${encodeURIComponent(first.id)}`, 'chat', first.id);
      }
    }
  }, [view, activeSessionId, tree, navigate]);

  useEffect(() => {
    if (activeSessionId) {
      refreshSession(activeSessionId);
    } else {
      setActiveSession(null);
    }
  }, [activeSessionId, refreshSession]);

  // Fast real-time fallback refresh while the active session is actively thinking/running
  useEffect(() => {
    if (!remoteConnected || !activeSessionId || activeSession?.attention !== 'running') return;
    const timer = window.setInterval(() => {
      refreshSession(activeSessionId, { silent: true });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [remoteConnected, activeSessionId, activeSession?.attention, refreshSession]);

  // IME-safe global keyboard shortcuts (Cmd/Ctrl+K -> Search)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isImeEvent(e, 0)) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        navigate('/search', 'search', activeSessionId);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, activeSessionId]);

  const handleSelectSession = (id: string, messageId?: string) => {
    setHighlightMessageId(messageId || null);
    navigate(`/s/${encodeURIComponent(id)}`, 'chat', id);
    if (viewport.isPhone) {
      setSidebarOpen(false);
    }
    // Mark as read on explicit user click (without altering attention state!)
    api
      .patchSession(id, { unread: false })
      .then(() => {
        refreshTree();
        if (activeSessionIdRef.current === id) refreshSession(id);
      })
      .catch(() => {});
  };

  const handleHibernateIdleAll = async () => {
    const res = await api.hibernateIdle({ closeTerminal: true });
    await refreshTree();
    if (activeSessionIdRef.current) await refreshSession(activeSessionIdRef.current);
    return res;
  };

  const handleSelectView = (nextView: AppView) => {
    if (nextView === 'chat') {
      navigate(activeSessionId ? `/s/${encodeURIComponent(activeSessionId)}` : '/', 'chat', activeSessionId);
      if (viewport.isPhone) {
        setSidebarOpen(true);
      }
    } else {
      navigate(`/${nextView}`, nextView, activeSessionId);
      if (viewport.isPhone) {
        setSidebarOpen(false);
      }
    }
  };

  const handlePatchSession = async (id: string, patch: Record<string, unknown>) => {
    await api.patchSession(id, patch);
    await Promise.all([refreshTree(), refreshSession(id)]);
  };

const OUTBOX_STORAGE_KEY = 'ai-chat:pending-outbox';

interface PendingOutboxEntry {
  clientId: string;
  sessionId: string;
  text: string;
  quoteId?: string | null;
  kind?: 'reply' | 'choice' | 'approve' | 'deny';
  payload?: Record<string, unknown>;
}

function readPendingOutbox(): PendingOutboxEntry[] {
  try {
    const raw = window.localStorage.getItem(OUTBOX_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writePendingOutbox(entries: PendingOutboxEntry[]) {
  try {
    if (entries.length === 0) window.localStorage.removeItem(OUTBOX_STORAGE_KEY);
    else window.localStorage.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // ignore quota errors
  }
}

  const handleSendMessage = async (
    id: string,
    payload: {
      text: string;
      quoteId?: string | null;
      kind?: 'reply' | 'choice' | 'approve' | 'deny';
      payload?: Record<string, unknown>;
    },
  ) => {
    const clientId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const entry: PendingOutboxEntry = { clientId, sessionId: id, ...payload };
    writePendingOutbox([...readPendingOutbox(), entry]);
    let persistedOnServer = false;
    try {
      await api.sendMessage(id, payload);
      persistedOnServer = true;
    } catch (err) {
      // HTTP 409 means the server DID persist the message in state.json (marked delivery: 'failed')!
      // Only keep in local outbox on true network / 5xx connectivity failures.
      const status = (err as { status?: number })?.status;
      if (status && status >= 400 && status < 500) {
        persistedOnServer = true;
      }
      throw err;
    } finally {
      if (persistedOnServer) {
        writePendingOutbox(readPendingOutbox().filter((e) => e.clientId !== clientId));
      }
      await Promise.all([refreshTree(), refreshSession(id, { silent: true })]);
    }
  };

  // Flush any unsent localStorage outbox entries automatically on startup or reconnect
  useEffect(() => {
    if (!remoteConnected) return;
    const entries = readPendingOutbox();
    if (entries.length === 0) return;
    let cancelled = false;
    (async () => {
      for (const entry of entries) {
        if (cancelled) return;
        let persisted = false;
        try {
          await api.sendMessage(entry.sessionId, {
            text: entry.text,
            quoteId: entry.quoteId,
            kind: entry.kind,
            payload: entry.payload,
          });
          persisted = true;
        } catch (err) {
          const status = (err as { status?: number })?.status;
          if (status && status >= 400 && status < 500) persisted = true;
        }
        if (persisted) {
          writePendingOutbox(readPendingOutbox().filter((e) => e.clientId !== entry.clientId));
        }
      }
      refreshTree();
      if (activeSessionIdRef.current) refreshSession(activeSessionIdRef.current, { silent: true });
    })();
    return () => {
      cancelled = true;
    };
  }, [remoteConnected, refreshTree, refreshSession]);

  const handleControlSession = async (id: string, action: Record<string, unknown>) => {
    await api.controlSession(id, action);
    await Promise.all([refreshTree(), refreshSession(id)]);
  };

  const handlePatchQueueItem = async (
    sessionId: string,
    queueId: string,
    patch: {
      text?: string;
      retry?: boolean;
      paused?: boolean;
      pausedReason?: 'editing' | 'manual' | null;
    },
  ) => {
    await api.patchQueueItem(queueId, patch);
    await Promise.all([refreshTree(), refreshSession(sessionId)]);
  };

  const handleDeleteQueueItem = async (sessionId: string, queueId: string) => {
    await api.deleteQueueItem(queueId);
    await Promise.all([refreshTree(), refreshSession(sessionId)]);
  };

  const handleClearFailedQueue = async (sessionId: string) => {
    await api.clearFailedQueue(sessionId);
    await Promise.all([refreshTree(), refreshSession(sessionId)]);
  };

  const handleRunShellCommand = async (sessionId: string, command: string) => {
    const res = await api.runShellCommand(sessionId, { command });
    if (res?.run) {
      setActiveSession((prev) => {
        if (!prev || prev.id !== sessionId) return prev;
        const prevRuns = prev.shellRuns || [];
        const exists = prevRuns.some((r) => r.id === res.run.id);
        return {
          ...prev,
          unread: false,
          draft: '',
          shellRuns: exists
            ? prevRuns.map((r) => (r.id === res.run.id ? res.run : r))
            : [...prevRuns, res.run],
        };
      });
    }
    refreshTree();
  };

  const handleCancelShellRun = async (sessionId: string, runId: string) => {
    await api.cancelShellRun(sessionId, runId);
  };

  const handleDeleteShellRun = async (sessionId: string, runId: string) => {
    await api.deleteShellRun(sessionId, runId);
    setActiveSession((prev) => {
      if (!prev || prev.id !== sessionId) return prev;
      return { ...prev, shellRuns: (prev.shellRuns || []).filter((r) => r.id !== runId) };
    });
  };

  const handleAddTodo = async (payload: { title: string; projectId?: string | null; linkUrl?: string }) => {
    const links: Array<{ type: 'jira' | 'github' | 'url'; key?: string; url: string }> = [];
    if (payload.linkUrl) {
      const url = payload.linkUrl;
      const jiraMatch = url.match(/([A-Z][A-Z0-9]+-\d+)/);
      const ghMatch = url.match(/github\.com\/[^/]+\/[^/]+\/(?:issues|pull)\/(\d+)/);
      if (jiraMatch) links.push({ type: 'jira', key: jiraMatch[1], url });
      else if (ghMatch) links.push({ type: 'github', key: `#${ghMatch[1]}`, url });
      else links.push({ type: 'url', url });
    }
    await api.addTodo({ title: payload.title, projectId: payload.projectId, links });
    await refreshTree();
  };

  const handleAddTodoRef = useRef(handleAddTodo);
  handleAddTodoRef.current = handleAddTodo;

  // Register safe WebMCP tools directly in the Web UI (navigator.modelContext) — zero ai-proxy required!
  useEffect(() => {
    const reg = registerWebUiMcpTools({
      getTree: () => liveUiRefs.current.tree,
      getUiState: () => ({
        view: liveUiRefs.current.view,
        activeSessionId: liveUiRefs.current.activeSessionId,
        locale: liveUiRefs.current.locale,
        isPhone: liveUiRefs.current.isPhone,
        assistantSessionId: liveUiRefs.current.assistantSessionId,
      }),
      onOpenView: (target) => {
        if (target.sessionId) {
          setHighlightMessageId(target.messageId || null);
          navigate(`/s/${encodeURIComponent(target.sessionId)}`, 'chat', target.sessionId);
          if (liveUiRefs.current.isPhone) setSidebarOpen(false);
        } else if (target.view && ['chat', 'usage', 'ai-chat', 'hibernation'].includes(target.view)) {
          const nextView = target.view as AppView;
          navigate(nextView === 'chat' ? '/' : `/${nextView}`, nextView, liveUiRefs.current.activeSessionId);
          if (liveUiRefs.current.isPhone) setSidebarOpen(false);
        }
      },
      onAddTodo: (payload) => handleAddTodoRef.current(payload),
    });
    setWebmcpState({
      nativeModelContextSupported: reg.nativeModelContextSupported,
      tools: reg.tools,
    });
    return () => reg.unregister();
  }, [navigate]);

  const handleToggleTodo = async (todo: WorkspaceTodo) => {
    await api.patchTodo(todo.id, { done: !todo.done });
    await refreshTree();
  };

  const handleDeleteTodo = async (id: string) => {
    await api.deleteTodo(id);
    await refreshTree();
  };

  if (authorizeRouteReq && !isRemoteHost()) {
    return (
      <TooltipProvider>
        <LocalAuthorizePage
          request={authorizeRouteReq}
          locale={locale}
          onDone={() => {
            setAuthorizeRouteReq(null);
            navigate('/', 'chat', activeSessionId);
          }}
        />
      </TooltipProvider>
    );
  }

  if (!remoteConnected) {
    return (
      <TooltipProvider>
        <RemoteConnectGate
          locale={locale}
          revoked={revokedNotice}
          dark={dark}
          onToggleTheme={() => setDark((d) => !d)}
          onConnected={() => {
            setRevokedNotice(false);
            setRemoteConnected(true);
            refreshTree();
          }}
        />
      </TooltipProvider>
    );
  }

  return (
    <TooltipProvider>
      <LocalConsentDialog
        request={pendingConsent}
        locale={locale}
        onResolved={() => {
          setPendingConsent(null);
          refreshHealth();
        }}
      />
      <AuthorizedClientsDialog
        open={clientsDialogOpen}
        locale={locale}
        health={health}
        onOpenChange={setClientsDialogOpen}
        onChanged={refreshHealth}
      />
      <SettingsDialog
        open={settingsDialogOpen}
        settings={settings}
        projects={tree?.projects || []}
        locale={locale}
        dark={dark}
        isRemote={isRemoteHost()}
        onOpenChange={setSettingsDialogOpen}
        onUpdateSettings={handleUpdateSettings}
        onChangeLocale={handleChangeLocale}
        onToggleTheme={() => setDark((d) => !d)}
        onOpenClients={() => setClientsDialogOpen(true)}
      />
      {editingAvatarSession && (
        <AvatarPersonaDialog
          open={Boolean(editingAvatarSession)}
          sessionId={editingAvatarSession.id}
          sessionTitle={editingAvatarSession.title}
          isRenamed={editingAvatarSession.isRenamed}
          avatar={editingAvatarSession.avatar}
          locale={locale}
          onOpenChange={(open) => {
            if (!open) setEditingAvatarSession(null);
          }}
          onSave={async (nextAvatar) => {
            await handlePatchSession(editingAvatarSession.id, { avatar: nextAvatar });
            setEditingAvatarSession(null);
          }}
        />
      )}
      <div
        data-form-factor={viewport.formFactor}
        data-dual-screen={viewport.isDualScreen ? 'true' : 'false'}
        className="flex h-full w-full flex-col overflow-hidden bg-background text-foreground"
      >
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {(!viewport.isPhone || sidebarOpen) && (
            <SidebarTree
              open={viewport.isPhone ? true : sidebarOpen}
              width={computeEffectiveSidebarWidth(sidebarWidth, viewport.width, viewport.formFactor)}
              mobileFullWidth={viewport.isPhone}
              resizing={sidebarResizing}
              tree={tree}
              loading={loadingTree}
              activeSessionId={view === 'new-chat' ? null : activeSessionId}
              activeView={view}
              locale={locale}
              dark={dark}
              showAvatars={settings.showSidebarAvatars !== false}
              assistantInfo={assistantInfo}
              onOpenAssistant={(manage) => {
                setManagingAssistant(Boolean(manage));
                if (!manage && assistantInfo?.sessionId && assistantInfo.sessionExists) {
                  navigate('/ai-chat', 'ai-chat', assistantInfo.sessionId);
                } else {
                  navigate('/ai-chat', 'ai-chat', activeSessionId);
                }
                if (viewport.isPhone) setSidebarOpen(false);
              }}
              onEditSessionAvatar={(s) => setEditingAvatarSession(s)}
              onSelectSession={(id) => handleSelectSession(id)}
              onSelectView={handleSelectView}
              onOpenAdvancedSearch={(q) => {
                setSearchInitialQuery(q);
                navigate('/search', 'search', activeSessionId);
                if (viewport.isPhone) setSidebarOpen(false);
              }}
              onChangeLocale={handleChangeLocale}
              onToggleTheme={() => setDark((d) => !d)}
              onOpenSettings={() => setSettingsDialogOpen(true)}
              onNewSession={(preset) => {
                setNewSessionPreset(preset || { source: 'global' });
                navigate('/new', 'new-chat', null);
                if (viewport.isPhone) setSidebarOpen(false);
              }}
              onAddTodo={handleAddTodo}
              onToggleTodo={handleToggleTodo}
              onDeleteTodo={handleDeleteTodo}
              onHibernateIdleAll={handleHibernateIdleAll}
            />
          )}

          {/* Dual-screen foldable hinge spacer (active under @media (horizontal-viewport-segments: 2)) */}
          {!viewport.isPhone && sidebarOpen && (
            <div className="ai-chat-foldable-hinge-spacer" aria-hidden="true" />
          )}

          {!viewport.isPhone && sidebarOpen && (
            <ResizeHandle
              side="left"
              width={computeEffectiveSidebarWidth(sidebarWidth, viewport.width, viewport.formFactor)}
              min={viewport.isFoldable ? 220 : 240}
              max={viewport.isDesktop ? 480 : Math.max(260, Math.floor(viewport.width * 0.45))}
              defaultWidth={312}
              onWidthChange={setSidebarWidth}
              onResizingChange={setSidebarResizing}
              label="Resize sidebar"
            />
          )}

          {(!viewport.isPhone || !sidebarOpen) && view === 'chat' && (
            <ConversationPane
              session={activeSession}
              loading={loadingSession}
              locale={locale}
              isPhone={viewport.isPhone}
              isTouchOnly={viewport.hasCoarsePointer && !viewport.hasFinePointer}
              sendShortcut={settings.sendShortcut || 'enter'}
              defaultChatTheme={settings.defaultChatTheme || 'classic'}
              composerMaxHeight={settings.composerMaxHeight}
              showChatAvatars={settings.showChatAvatars !== false}
              sidebarOpen={sidebarOpen}
              highlightMessageId={highlightMessageId}
              onToggleSidebar={() => setSidebarOpen((v) => !v)}
              onPatchSession={handlePatchSession}
              onSendMessage={handleSendMessage}
              onControlSession={handleControlSession}
              onPatchQueueItem={handlePatchQueueItem}
              onDeleteQueueItem={handleDeleteQueueItem}
              onClearFailedQueue={handleClearFailedQueue}
              onRunShellCommand={handleRunShellCommand}
              onCancelShellRun={handleCancelShellRun}
              onDeleteShellRun={handleDeleteShellRun}
              loadingOlder={loadingOlder}
              onLoadOlderMessages={handleLoadOlderMessages}
              onEnsureMessageLoaded={handleEnsureMessageLoaded}
            />
          )}

          {(!viewport.isPhone || !sidebarOpen) && view === 'new-chat' && (
            <NewConversationPane
              preset={newSessionPreset}
              settings={settings}
              projects={tree?.projects || []}
              locale={locale}
              isPhone={viewport.isPhone}
              isTouchOnly={viewport.hasCoarsePointer && !viewport.hasFinePointer}
              sidebarOpen={sidebarOpen}
              onToggleSidebar={() => setSidebarOpen((v) => !v)}
              onSessionStarted={(sessionId) => {
                refreshTree();
                refreshSettings();
                if (sessionId) {
                  navigate(`/s/${encodeURIComponent(sessionId)}`, 'chat', sessionId);
                  if (viewport.isPhone) setSidebarOpen(false);
                } else {
                  window.setTimeout(() => refreshTree(), 1800);
                }
              }}
            />
          )}

          {(!viewport.isPhone || !sidebarOpen) && view === 'search' && (
            <SearchView
              locale={locale}
              isPhone={viewport.isPhone}
              activeSessionId={activeSessionId}
              initialQuery={searchInitialQuery}
              onToggleSidebar={() => setSidebarOpen((v) => !v)}
              onJumpToSession={(sid, mid) => handleSelectSession(sid, mid)}
            />
          )}

          {(!viewport.isPhone || !sidebarOpen) && view === 'timeline' && (
            <TimelineView
              locale={locale}
              isPhone={viewport.isPhone}
              onToggleSidebar={() => setSidebarOpen((v) => !v)}
              onJumpToSession={(sid) => handleSelectSession(sid)}
            />
          )}

          {(!viewport.isPhone || !sidebarOpen) && view === 'usage' && (
            <UsageView
              locale={locale}
              isPhone={viewport.isPhone}
              onToggleSidebar={() => setSidebarOpen((v) => !v)}
            />
          )}

          {(!viewport.isPhone || !sidebarOpen) && view === 'ai-chat' && (
            assistantInfo?.sessionId && assistantInfo.sessionExists && !managingAssistant ? (
              <div className="flex min-w-0 flex-1 flex-col overflow-hidden" data-testid="assistant-live-session-wrap">
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b bg-muted/35 px-3 py-1.5 text-xs">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 rounded-full bg-primary/12 px-2 py-0.5 font-medium text-primary">
                      {locale === 'zh-TW' ? 'AI 助理專用對話' : 'Dedicated AI Assistant'}
                    </span>
                    <span className="hidden rounded-full border bg-background px-2 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline-flex">
                      MCP · {assistantInfo.mcpTools.length} tools
                    </span>
                    <span className="hidden rounded-full border bg-background px-2 py-0.5 font-mono text-[10px] text-muted-foreground md:inline-flex">
                      WebMCP · {webmcpState.tools.length}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="assistant-manage-btn"
                      onClick={() => setManagingAssistant(true)}
                      className="rounded border bg-background px-2 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:bg-accent"
                    >
                      {locale === 'zh-TW' ? '切換 / 設定' : 'Manage'}
                    </button>
                  </div>
                </div>
                <ConversationPane
                  session={activeSession && activeSession.id === assistantInfo.sessionId ? activeSession : null}
                  loading={loadingSession || !activeSession || activeSession.id !== assistantInfo.sessionId}
                  locale={locale}
                  isPhone={viewport.isPhone}
                  isTouchOnly={viewport.hasCoarsePointer && !viewport.hasFinePointer}
                  sendShortcut={settings.sendShortcut || 'enter'}
                  defaultChatTheme={settings.defaultChatTheme || 'classic'}
                  composerMaxHeight={settings.composerMaxHeight}
                  showChatAvatars={settings.showChatAvatars !== false}
                  sidebarOpen={sidebarOpen}
                  highlightMessageId={highlightMessageId}
                  onToggleSidebar={() => setSidebarOpen((v) => !v)}
                  onPatchSession={handlePatchSession}
                  onSendMessage={handleSendMessage}
                  onControlSession={handleControlSession}
                  onPatchQueueItem={handlePatchQueueItem}
                  onDeleteQueueItem={handleDeleteQueueItem}
                  onClearFailedQueue={handleClearFailedQueue}
                  onRunShellCommand={handleRunShellCommand}
                  onCancelShellRun={handleCancelShellRun}
                  onDeleteShellRun={handleDeleteShellRun}
                  loadingOlder={loadingOlder}
                  onLoadOlderMessages={handleLoadOlderMessages}
                  onEnsureMessageLoaded={handleEnsureMessageLoaded}
                />
              </div>
            ) : (
              <AiChatView
                locale={locale}
                isPhone={viewport.isPhone}
                tree={tree}
                settings={settings}
                assistantInfo={assistantInfo}
                webmcpTools={webmcpState.tools}
                nativeWebMcpSupported={webmcpState.nativeModelContextSupported}
                onToggleSidebar={() => setSidebarOpen((v) => !v)}
                onAssistantBound={(info) => {
                  setAssistantInfo(info);
                  setManagingAssistant(false);
                  if (info.sessionId) {
                    setActiveSessionId(info.sessionId);
                    refreshSession(info.sessionId);
                    refreshTree();
                  }
                }}
                onCancelManage={
                  managingAssistant && assistantInfo?.sessionExists
                    ? () => setManagingAssistant(false)
                    : null
                }
              />
            )
          )}

          {(!viewport.isPhone || !sidebarOpen) && view === 'hibernation' && (
            <HibernationView
              locale={locale}
              isPhone={viewport.isPhone}
              onToggleSidebar={() => setSidebarOpen((v) => !v)}
              onJumpToSession={(sid) => handleSelectSession(sid)}
              onControlSession={handleControlSession}
            />
          )}
        </div>
        <StatusBar
          tree={tree}
          health={health}
          locale={locale}
          isRemote={isRemoteHost()}
          onSelectView={handleSelectView}
          onOpenClients={() => setClientsDialogOpen(true)}
          onOpenSettings={() => setSettingsDialogOpen(true)}
        />
        {viewport.isPhone &&
          !(view === 'chat' && !sidebarOpen) &&
          !(view === 'ai-chat' && !sidebarOpen && assistantInfo?.sessionExists && !managingAssistant) &&
          view !== 'new-chat' && (
          <MobileBottomDock
            activeView={view}
            locale={locale}
            waitingCount={tree?.counts.waiting || 0}
            onSelectView={handleSelectView}
          />
        )}
      </div>
    </TooltipProvider>
  );
}
