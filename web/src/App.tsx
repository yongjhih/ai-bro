import { useCallback, useEffect, useState } from 'react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { SidebarTree, type AppView } from '@/components/SidebarTree';
import { ConversationPane } from '@/components/ConversationPane';
import { AiChatView, SearchView, TimelineView, UsageView } from '@/components/WorkspaceViews';
import { api } from '@/lib/api';
import { isImeEvent } from '@/lib/ime';
import type { Locale } from '@/lib/i18n';
import type { SessionDetail, WorkspaceTodo, WorkspaceTree } from '@/lib/types';

function parseRoute(pathname: string): { view: AppView; sessionId: string | null } {
  if (pathname.startsWith('/s/')) {
    return { view: 'chat', sessionId: decodeURIComponent(pathname.slice(3)) };
  }
  if (pathname === '/search') return { view: 'search', sessionId: null };
  if (pathname === '/timeline') return { view: 'timeline', sessionId: null };
  if (pathname === '/usage') return { view: 'usage', sessionId: null };
  if (pathname === '/ai-chat') return { view: 'ai-chat', sessionId: null };
  return { view: 'chat', sessionId: null };
}

export default function App() {
  const initialRoute = parseRoute(window.location.pathname);
  const [view, setView] = useState<AppView>(initialRoute.view);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(initialRoute.sessionId);
  const [highlightMessageId, setHighlightMessageId] = useState<string | null>(null);
  const [tree, setTree] = useState<WorkspaceTree | null>(null);
  const [activeSession, setActiveSession] = useState<SessionDetail | null>(null);
  const [loadingTree, setLoadingTree] = useState(true);
  const [loadingSession, setLoadingSession] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [locale, setLocale] = useState<Locale>(() => {
    const saved = window.localStorage.getItem('ai-bro:locale');
    return saved === 'en' ? 'en' : 'zh-TW';
  });
  const [dark, setDark] = useState<boolean>(() => {
    const saved = window.localStorage.getItem('ai-bro:theme');
    if (saved) return saved === 'dark';
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches || false;
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    window.localStorage.setItem('ai-bro:theme', dark ? 'dark' : 'light');
  }, [dark]);

  useEffect(() => {
    document.documentElement.lang = locale;
    window.localStorage.setItem('ai-bro:locale', locale);
  }, [locale]);

  const navigate = useCallback((nextPath: string, nextView: AppView, nextSessionId: string | null) => {
    if (window.location.pathname !== nextPath) {
      window.history.pushState({ view: nextView, sessionId: nextSessionId }, '', nextPath);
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

  const refreshTree = useCallback(async () => {
    try {
      const data = await api.tree();
      setTree(data);
      setLoadingTree(false);
    } catch {
      setLoadingTree(false);
    }
  }, []);

  const refreshSession = useCallback(async (id: string) => {
    setLoadingSession(true);
    try {
      const detail = await api.session(id);
      setActiveSession(detail);
    } catch {
      setActiveSession(null);
    } finally {
      setLoadingSession(false);
    }
  }, []);

  useEffect(() => {
    refreshTree();
    const close = api.openEvents((eventType, payload) => {
      if (eventType === 'ui.navigate' && payload && typeof payload === 'object') {
        const nav = payload as { view?: AppView; sessionId?: string | null; messageId?: string | null };
        if (nav.sessionId) {
          setHighlightMessageId(nav.messageId || null);
          navigate(`/s/${encodeURIComponent(nav.sessionId)}`, 'chat', nav.sessionId);
        } else if (nav.view) {
          navigate(nav.view === 'chat' ? '/' : `/${nav.view}`, nav.view, activeSessionId);
        }
        return;
      }
      refreshTree();
      if (activeSessionId) refreshSession(activeSessionId);
    });
    return close;
  }, [refreshTree, refreshSession, activeSessionId, navigate]);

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
    // Mark as read on explicit open (without altering attention state!)
    api.patchSession(id, { unread: false }).then(() => refreshTree()).catch(() => {});
  };

  const handleSelectView = (nextView: AppView) => {
    if (nextView === 'chat') {
      navigate(activeSessionId ? `/s/${encodeURIComponent(activeSessionId)}` : '/', 'chat', activeSessionId);
    } else {
      navigate(`/${nextView}`, nextView, activeSessionId);
    }
  };

  const handlePatchSession = async (id: string, patch: Record<string, unknown>) => {
    await api.patchSession(id, patch);
    await Promise.all([refreshTree(), refreshSession(id)]);
  };

  const handleSendMessage = async (
    id: string,
    payload: {
      text: string;
      quoteId?: string | null;
      kind?: 'reply' | 'choice' | 'approve' | 'deny';
      payload?: Record<string, unknown>;
    },
  ) => {
    await api.sendMessage(id, payload);
    await Promise.all([refreshTree(), refreshSession(id)]);
  };

  const handleControlSession = async (id: string, action: Record<string, unknown>) => {
    await api.controlSession(id, action);
    await Promise.all([refreshTree(), refreshSession(id)]);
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

  const handleToggleTodo = async (todo: WorkspaceTodo) => {
    await api.patchTodo(todo.id, { done: !todo.done });
    await refreshTree();
  };

  const handleDeleteTodo = async (id: string) => {
    await api.deleteTodo(id);
    await refreshTree();
  };

  return (
    <TooltipProvider>
      <div className="flex h-full w-full overflow-hidden bg-background text-foreground">
        <SidebarTree
          open={sidebarOpen}
          tree={tree}
          loading={loadingTree}
          activeSessionId={activeSessionId}
          activeView={view}
          locale={locale}
          dark={dark}
          onSelectSession={(id) => handleSelectSession(id)}
          onSelectView={handleSelectView}
          onToggleLocale={() => setLocale((l) => (l === 'zh-TW' ? 'en' : 'zh-TW'))}
          onToggleTheme={() => setDark((d) => !d)}
          onAddTodo={handleAddTodo}
          onToggleTodo={handleToggleTodo}
          onDeleteTodo={handleDeleteTodo}
        />

        {view === 'chat' && (
          <ConversationPane
            session={activeSession}
            loading={loadingSession}
            locale={locale}
            sidebarOpen={sidebarOpen}
            highlightMessageId={highlightMessageId}
            onToggleSidebar={() => setSidebarOpen((v) => !v)}
            onBack={() => window.history.back()}
            onForward={() => window.history.forward()}
            onPatchSession={handlePatchSession}
            onSendMessage={handleSendMessage}
            onControlSession={handleControlSession}
          />
        )}

        {view === 'search' && (
          <SearchView
            locale={locale}
            activeSessionId={activeSessionId}
            onToggleSidebar={() => setSidebarOpen((v) => !v)}
            onJumpToSession={(sid, mid) => handleSelectSession(sid, mid)}
          />
        )}

        {view === 'timeline' && (
          <TimelineView
            locale={locale}
            onToggleSidebar={() => setSidebarOpen((v) => !v)}
            onJumpToSession={(sid) => handleSelectSession(sid)}
          />
        )}

        {view === 'usage' && (
          <UsageView locale={locale} onToggleSidebar={() => setSidebarOpen((v) => !v)} />
        )}

        {view === 'ai-chat' && (
          <AiChatView
            locale={locale}
            tree={tree}
            onToggleSidebar={() => setSidebarOpen((v) => !v)}
            onJumpToSession={(sid) => handleSelectSession(sid)}
            onAddTodo={handleAddTodo}
          />
        )}
      </div>
    </TooltipProvider>
  );
}
