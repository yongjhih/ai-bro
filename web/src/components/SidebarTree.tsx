import { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  CornerDownRight,
  ExternalLink,
  FolderGit2,
  Languages,
  ListOrdered,
  MessageSquare,
  Moon,
  Pin,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  SquarePen,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { AttentionBadge, HibernatedTag, UnreadDot } from './StatusIndicators';
import { AiChatLogo } from './AiChatLogo';
import { SessionAvatar } from './SessionAvatar';
import { getSessionPersona } from '@/lib/session-avatar';
import type { NewSessionPreset } from './NewSessionDialog';
import { formatRelativeTime, getMessages, SUPPORTED_LOCALES, type Locale } from '@/lib/i18n';
import { useImeGuard } from '@/lib/ime';
import type { AssistantInfo, SessionSummary, WorkspaceTodo, WorkspaceTree } from '@/lib/types';

export type SidebarFilter = 'all' | 'waiting' | 'unread' | 'pinned' | 'snoozed' | 'hibernated';
export type AppView = 'chat' | 'new-chat' | 'search' | 'timeline' | 'usage' | 'ai-chat' | 'hibernation';

interface SidebarTreeProps {
  open: boolean;
  width: number;
  mobileFullWidth?: boolean;
  resizing?: boolean;
  tree: WorkspaceTree | null;
  loading: boolean;
  activeSessionId: string | null;
  activeView: AppView;
  locale: Locale;
  dark: boolean;
  showAvatars?: boolean;
  assistantInfo?: AssistantInfo | null;
  onOpenAssistant?: (manage?: boolean) => void;
  onEditSessionAvatar?: (session: SessionSummary) => void;
  onSelectSession: (id: string) => void;
  onSelectView: (view: AppView) => void;
  onOpenAdvancedSearch?: (query: string) => void;
  onToggleLocale?: () => void;
  onChangeLocale?: (locale: Locale) => void;
  onToggleTheme: () => void;
  onOpenSettings?: () => void;
  onNewSession?: (preset?: NewSessionPreset) => void;
  onAddTodo: (payload: { title: string; projectId?: string | null; linkUrl?: string }) => Promise<void>;
  onToggleTodo: (todo: WorkspaceTodo) => Promise<void>;
  onDeleteTodo: (id: string) => Promise<void>;
  onHibernateIdleAll?: () => Promise<{
    hibernated: Array<{ sessionId: string; title: string }>;
    skipped: Array<{ sessionId: string; reason: string }>;
  }>;
}

function matchesFilter(s: SessionSummary, filter: SidebarFilter): boolean {
  if (filter === 'waiting') return s.attention === 'needs_input' || s.attention === 'needs_approval';
  if (filter === 'unread') return s.unread;
  if (filter === 'pinned') return s.pinned;
  if (filter === 'snoozed') return s.snoozed;
  if (filter === 'hibernated') return Boolean(s.hibernated);
  return !s.snoozed;
}

export function SidebarTree({
  open,
  width,
  mobileFullWidth = false,
  resizing = false,
  tree,
  loading,
  activeSessionId,
  activeView,
  locale,
  dark,
  showAvatars = true,
  assistantInfo = null,
  onOpenAssistant,
  onEditSessionAvatar,
  onSelectSession,
  onSelectView,
  onOpenAdvancedSearch,
  onToggleLocale,
  onChangeLocale,
  onToggleTheme,
  onOpenSettings,
  onNewSession,
  onAddTodo,
  onToggleTodo,
  onDeleteTodo,
  onHibernateIdleAll,
}: SidebarTreeProps) {
  const t = getMessages(locale);
  const { compositionProps, isComposingEvent } = useImeGuard();
  const [filter, setFilter] = useState<SidebarFilter>('all');
  const [hibernatingIdle, setHibernatingIdle] = useState(false);
  const [hibernateNotice, setHibernateNotice] = useState<number | null>(null);
  const [groupMode, setGroupMode] = useState<'recent' | 'projects'>(() => {
    const saved = window.localStorage.getItem('ai-chat:sidebar-group-mode');
    return saved === 'projects' ? 'projects' : 'recent';
  });
  const [quickQuery, setQuickQuery] = useState('');
  const [collapsedProjects, setCollapsedProjects] = useState<Record<string, boolean>>({});
  const [expandedSubagents, setExpandedSubagents] = useState<Record<string, boolean>>({});
  const [addingProjectId, setAddingProjectId] = useState<string | null>(null);
  const [todoTitle, setTodoTitle] = useState('');
  const [todoLink, setTodoLink] = useState('');

  useEffect(() => {
    window.localStorage.setItem('ai-chat:sidebar-group-mode', groupMode);
  }, [groupMode]);

  const filteredProjects = useMemo(() => {
    if (!tree) return [];
    const q = quickQuery.trim().toLowerCase();
    const matchesSearch = (s: SessionSummary) =>
      !q ||
      s.title.toLowerCase().includes(q) ||
      s.projectName.toLowerCase().includes(q) ||
      s.lastPreview.toLowerCase().includes(q);

    return tree.projects
      .map((p) => {
        const sessions = p.sessions
          .map((s) => {
            const allSubs = s.subagents || [];
            const matchingSubs = allSubs.filter((sub) => matchesFilter(sub, filter) && matchesSearch(sub));
            const selfMatches = matchesFilter(s, filter) && matchesSearch(s);
            if (!selfMatches && matchingSubs.length === 0) return null;
            return {
              ...s,
              // When searching/filtering specifically matched subagents, show matched ones; otherwise keep all subagents nested under parent
              subagents: q || filter !== 'all' ? (matchingSubs.length > 0 ? matchingSubs : allSubs) : allSubs,
              _forceExpandSubs: matchingSubs.length > 0 && (Boolean(q) || filter !== 'all'),
            };
          })
          .filter((s): s is NonNullable<typeof s> => s !== null);
        const todos = p.todos.filter((item) => {
          if (filter === 'waiting' || filter === 'unread') return false;
          if (filter === 'pinned' && !item.pinned) return false;
          if (!q) return true;
          return item.title.toLowerCase().includes(q);
        });
        return { ...p, sessions, todos };
      })
      .filter((p) => p.sessions.length > 0 || p.todos.length > 0 || addingProjectId === p.id);
  }, [tree, filter, quickQuery, addingProjectId]);

  // Flat chronological list sorted by pinned -> lastActivityAt DESC (Messenger / Gemini default!)
  const recentSessions = useMemo(() => {
    const all = filteredProjects.flatMap((p) => p.sessions);
    return [...all].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return new Date(b.lastActivityAt).getTime() - new Date(a.lastActivityAt).getTime();
    });
  }, [filteredProjects]);

  const allVisibleTodos = useMemo(() => {
    const projectTodos = filteredProjects.flatMap((p) => p.todos);
    const unassigned = (tree?.unassignedTodos || []).filter((item) => {
      if (filter === 'waiting' || filter === 'unread' || filter === 'hibernated') return false;
      if (filter === 'pinned' && !item.pinned) return false;
      const q = quickQuery.trim().toLowerCase();
      return !q || item.title.toLowerCase().includes(q);
    });
    return [...projectTodos, ...unassigned];
  }, [filteredProjects, tree?.unassignedTodos, filter, quickQuery]);

  const submitTodo = async (projectId: string | null) => {
    const trimmed = todoTitle.trim();
    if (!trimmed) return;
    await onAddTodo({ title: trimmed, projectId, linkUrl: todoLink.trim() || undefined });
    setTodoTitle('');
    setTodoLink('');
    setAddingProjectId(null);
  };

  const navItems: Array<{ view: AppView; label: string; Icon: typeof MessageSquare }> = [
    { view: 'chat', label: t.navChats, Icon: MessageSquare },
    { view: 'usage', label: t.navUsage, Icon: BarChart3 },
  ];

  const filterChips: Array<{ id: SidebarFilter; label: string; count?: number }> = [
    { id: 'all', label: t.filterAll, count: tree?.counts.total },
    { id: 'waiting', label: t.filterWaiting, count: tree?.counts.waiting },
    { id: 'unread', label: t.filterUnread, count: tree?.counts.unread },
    { id: 'pinned', label: t.filterPinned, count: tree?.counts.pinned },
    { id: 'snoozed', label: t.filterSnoozed, count: tree?.counts.snoozed },
    { id: 'hibernated', label: t.filterHibernated, count: tree?.counts.hibernated },
  ];

  return (
    /* Clean width-clipping rail with fixed-width inner container (or full-width on phone): ZERO text squishing */
    <aside
      aria-label="Workspace sidebar"
      aria-hidden={!open}
      data-testid="workspace-sidebar"
      data-sidebar-open={open ? 'true' : 'false'}
      data-mobile-full={mobileFullWidth ? 'true' : 'false'}
      style={mobileFullWidth ? undefined : { width: open ? `${width}px` : '0px' }}
      className={cn(
        'ai-chat-foldable-sidebar safe-top h-full shrink-0 overflow-hidden bg-sidebar text-sidebar-foreground motion-reduce:transition-none',
        mobileFullWidth
          ? 'w-full flex-1 border-r-0'
          : 'border-r border-sidebar-border',
        !mobileFullWidth && !resizing && 'transition-[width] duration-200 ease-out',
        !mobileFullWidth && !open && 'border-r-0',
      )}
    >
      <div
        className={cn(
          'ai-chat-foldable-sidebar-inner flex h-full shrink-0 flex-col',
          mobileFullWidth && 'w-full',
        )}
        style={mobileFullWidth ? undefined : { width: `${width}px` }}
      >
        {/* Top Brand + Controls */}
        <div className="flex items-center justify-between gap-2 px-3 pt-3 pb-2">
          <div className="flex min-w-0 items-center gap-2">
            <AiChatLogo className="size-7" decorative />
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold leading-tight">{t.appTitle}</div>
              <div className="truncate text-[11px] text-muted-foreground tabular-nums">
                {tree && !tree.progress.complete
                  ? t.indexing(tree.progress.indexed, tree.progress.total)
                  : t.waitingSummary(tree?.counts.waiting || 0)}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1">
            {onNewSession && (
              <Button
                variant="ghost"
                size="icon"
                className="size-7"
                data-testid="sidebar-new-session-btn"
                onClick={() => onNewSession({ source: 'global' })}
                title={t.newSession}
                aria-label={t.newSession}
              >
                <SquarePen className="size-3.5" />
              </Button>
            )}
            {onOpenSettings && (
              <Button
                variant="ghost"
                size="icon"
                className="size-7"
                data-testid="sidebar-settings-btn"
                onClick={onOpenSettings}
                title={t.settingsTitle}
                aria-label={t.settingsTitle}
              >
                <Settings className="size-3.5" />
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  data-testid="sidebar-locale-btn"
                  title={t.settingsLanguage}
                  aria-label="Select language"
                >
                  <Languages className="size-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-36">
                {SUPPORTED_LOCALES.map((loc) => (
                  <DropdownMenuItem
                    key={loc.id}
                    data-testid={`locale-option-${loc.id}`}
                    onClick={() => {
                      if (onChangeLocale) onChangeLocale(loc.id);
                      else onToggleLocale?.();
                    }}
                    className="flex items-center justify-between text-xs"
                  >
                    <span>{loc.label}</span>
                    {locale === loc.id && <Check className="size-3.5 text-primary" />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              onClick={onToggleTheme}
              title={dark ? 'Light theme' : 'Dark theme'}
              aria-label="Toggle theme"
            >
              {dark ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
            </Button>
          </div>
        </div>

        {/* Navigation strip (desktop/foldable/tablet sidebar; phones use floating MobileBottomDock) */}
        {!mobileFullWidth && (
          <div className="grid grid-cols-2 gap-1 px-2.5 pb-2" data-testid="sidebar-top-nav">
            {navItems.map(({ view, label, Icon }) => {
              const active =
                activeView === view ||
                (view === 'chat' &&
                  (activeView === 'search' || activeView === 'hibernation' || activeView === 'ai-chat'));
              return (
                <button
                  key={view}
                  type="button"
                  onClick={() => onSelectView(view)}
                  className={cn(
                    'flex flex-col items-center justify-center gap-0.5 rounded-md py-1.5 text-[11px] font-medium transition-colors',
                    active
                      ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                      : 'text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground',
                  )}
                >
                  <Icon className="size-3.5" />
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Dedicated full-width quick filter & on-demand Advanced Search escalation */}
        <div className="px-2.5 pb-2">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              data-testid="sidebar-search-input"
              value={quickQuery}
              onChange={(e) => setQuickQuery(e.target.value)}
              {...compositionProps}
              onKeyDown={(e) => {
                if (isComposingEvent(e)) return;
                if (e.key === 'Escape' && quickQuery) {
                  e.stopPropagation();
                  setQuickQuery('');
                } else if (e.key === 'Enter' && quickQuery.trim()) {
                  e.preventDefault();
                  if (onOpenAdvancedSearch) onOpenAdvancedSearch(quickQuery.trim());
                  else onSelectView('search');
                }
              }}
              placeholder={t.searchPlaceholder}
              className={cn(
                'h-9 bg-background pl-8 text-xs sm:h-8',
                quickQuery.trim() ? 'pr-[5.75rem]' : 'pr-3',
              )}
            />
            {quickQuery.trim() && (
              <div className="absolute top-1/2 right-1.5 flex -translate-y-1/2 items-center gap-1">
                <button
                  type="button"
                  data-testid="sidebar-clear-search-btn"
                  onClick={() => setQuickQuery('')}
                  title={t.clearSearch}
                  aria-label={t.clearSearch}
                  className="inline-flex size-5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
                <button
                  type="button"
                  data-testid="sidebar-advanced-search-btn"
                  onClick={() => {
                    if (onOpenAdvancedSearch) onOpenAdvancedSearch(quickQuery.trim());
                    else onSelectView('search');
                  }}
                  title={t.advancedSearchTitle}
                  className="inline-flex h-6 items-center gap-1 rounded-md bg-primary/12 px-2 text-[11px] font-medium text-primary transition-colors hover:bg-primary/20"
                >
                  <SlidersHorizontal className="size-2.5 shrink-0" />
                  <span>{t.advancedSearch}</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Filter pills */}
        <div className="flex flex-wrap gap-1 px-2.5 pb-2">
          {filterChips.map((chip) => {
            const active = filter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => setFilter(chip.id)}
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors tabular-nums',
                  active
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border/75 bg-card/80 text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground',
                )}
              >
                <span>{chip.label}</span>
                {typeof chip.count === 'number' && chip.count > 0 && (
                  <span className={cn('text-[10px]', active ? 'opacity-90' : 'opacity-70')}>
                    {chip.count}
                  </span>
                )}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => onSelectView('hibernation')}
            className={cn(
              'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors',
              activeView === 'hibernation'
                ? 'border-[var(--status-hibernated)] bg-[var(--status-hibernated)] text-primary-foreground'
                : 'border-[var(--status-hibernated)]/30 bg-card/80 text-[var(--status-hibernated)] hover:bg-sidebar-accent',
            )}
          >
            <Moon className="size-2.5" />
            <span>{t.navHibernation}</span>
          </button>
        </div>

        {/* One-click hibernate all idle session terminals (with instant recall link) */}
        {((tree?.counts.idleTerminals || 0) > 0 || hibernateNotice !== null) && (
          <div className="flex flex-col gap-1.5 px-2.5 pb-2">
            {(tree?.counts.idleTerminals || 0) > 0 && onHibernateIdleAll && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={hibernatingIdle}
                onClick={async () => {
                  setHibernatingIdle(true);
                  setHibernateNotice(null);
                  try {
                    const res = await onHibernateIdleAll();
                    setHibernateNotice(res.hibernated.length);
                  } finally {
                    setHibernatingIdle(false);
                  }
                }}
                className="h-7 w-full justify-center gap-1.5 border-[var(--status-hibernated)]/40 bg-background/90 text-[11px] text-[var(--status-hibernated)] hover:bg-sidebar-accent"
              >
                <Moon className="size-3 shrink-0" />
                <span className="truncate tabular-nums">
                  {hibernatingIdle
                    ? t.hibernating
                    : t.hibernateIdleShort(tree?.counts.idleTerminals || 0, tree?.counts.idleRamMb)}
                </span>
              </Button>
            )}
            {hibernateNotice !== null && (
              <div className="flex items-center justify-between gap-2 rounded-md border bg-background px-2 py-1 text-[11px] text-muted-foreground">
                <span className="truncate">{t.hibernatedSuccessToast(hibernateNotice)}</span>
                <button
                  type="button"
                  onClick={() => {
                    setHibernateNotice(null);
                    onSelectView('hibernation');
                  }}
                  className="shrink-0 font-medium text-primary hover:underline"
                >
                  {t.viewHibernationLog}
                </button>
              </div>
            )}
          </div>
        )}

        <Separator />

        {/* List-organization bar directly bound to the session list below (decoupled from Search!) */}
        <div
          data-testid="sidebar-list-controls"
          className="flex items-center justify-between gap-2 px-3 pt-2 pb-1 text-[11px] text-muted-foreground"
        >
          <span className="truncate font-medium tabular-nums">
            {groupMode === 'recent'
              ? `${t.navChats} (${recentSessions.length})`
              : `${t.projects} (${filteredProjects.length})`}
          </span>
          <div
            role="group"
            aria-label={locale === 'zh-TW' ? '對話排列方式' : locale === 'ja' ? '表示形式' : locale === 'ko' ? '목록 정렬' : 'List grouping'}
            className="inline-flex shrink-0 items-center rounded-md border border-border/75 bg-background/70 p-0.5"
          >
            <button
              type="button"
              data-testid="sidebar-group-recent"
              aria-pressed={groupMode === 'recent'}
              onClick={() => setGroupMode('recent')}
              className={cn(
                'inline-flex items-center gap-1 rounded-[5px] px-2 py-0.5 text-[11px] font-medium transition-colors',
                groupMode === 'recent'
                  ? 'bg-sidebar-accent text-sidebar-accent-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <ListOrdered className="size-3 shrink-0" />
              <span>{t.sortRecent}</span>
            </button>
            <button
              type="button"
              data-testid="sidebar-group-projects"
              aria-pressed={groupMode === 'projects'}
              onClick={() => setGroupMode('projects')}
              className={cn(
                'inline-flex items-center gap-1 rounded-[5px] px-2 py-0.5 text-[11px] font-medium transition-colors',
                groupMode === 'projects'
                  ? 'bg-sidebar-accent text-sidebar-accent-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <FolderGit2 className="size-3 shrink-0" />
              <span>{t.sortByProject}</span>
            </button>
          </div>
        </div>

        {/* Project + Session + Todo Tree */}
        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
          <div className={cn('flex w-full flex-col gap-2 p-2', mobileFullWidth && 'pb-24')}>
            {/* Pinned Dedicated AI Assistant Session Entry (replaces standalone AI Assistant tab; zero ai-proxy) */}
            {onOpenAssistant && !quickQuery.trim() && filter === 'all' && (
              <div
                data-testid="sidebar-assistant-entry"
                className={cn(
                  'group flex items-center gap-2 rounded-lg border px-2.5 py-2 transition-colors',
                  activeView === 'ai-chat'
                    ? 'border-primary/40 bg-primary/10 text-foreground'
                    : 'border-border/70 bg-background/70 hover:bg-sidebar-accent/70',
                )}
              >
                <button
                  type="button"
                  data-testid="sidebar-assistant-open-btn"
                  onClick={() => onOpenAssistant(false)}
                  className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                >
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary ring-1 ring-primary/25">
                    <Bot className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-semibold leading-tight">
                        {assistantInfo?.sessionExists && assistantInfo.session?.title
                          ? assistantInfo.session.title
                          : t.navAiChat}
                      </span>
                      <span className="shrink-0 rounded bg-primary/12 px-1 py-0.5 font-mono text-[9px] font-medium text-primary">
                        MCP
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                      {assistantInfo?.sessionExists && assistantInfo.session
                        ? `${t.attention[assistantInfo.session.attention]} · ${assistantInfo.session.adapterId}`
                        : locale === 'zh-TW'
                          ? '開啟或綁定專用助理對話（免 ai-proxy）'
                          : locale === 'ja'
                            ? '専用アシスタントを開始／紐付け'
                            : locale === 'ko'
                              ? '전용 어시스턴트 대화 시작/연결'
                              : 'Start or bind dedicated assistant session'}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  data-testid="sidebar-assistant-manage-btn"
                  onClick={() => onOpenAssistant(true)}
                  title={locale === 'zh-TW' ? '設定專用 AI 助理對話' : 'Configure AI Assistant session'}
                  aria-label={locale === 'zh-TW' ? '設定專用 AI 助理對話' : 'Configure AI Assistant session'}
                  className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <Settings className="size-3.5" />
                </button>
              </div>
            )}

            {loading && !tree && (
              <div className="flex flex-col gap-2 p-1">
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
              </div>
            )}

            {!loading && recentSessions.length === 0 && allVisibleTodos.length === 0 && (
              <div className="flex flex-col items-center gap-1.5 rounded-lg border border-dashed p-5 text-center">
                <div className="text-xs font-medium text-foreground">{t.emptySessions}</div>
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  {t.emptySessionsHint}
                </p>
              </div>
            )}

            {/* Default Messenger / Gemini mode: flat list sorted strictly by last interaction */}
            {groupMode === 'recent' && (
              <div className="flex flex-col gap-0.5">
                {recentSessions.map((s) => {
                  const selected = activeView === 'chat' && activeSessionId === s.id;
                  const subagents = s.subagents || [];
                  const hasActiveSub = subagents.some((sub) => sub.id === activeSessionId);
                  const subsOpen = Boolean(
                    expandedSubagents[s.id] || hasActiveSub || s._forceExpandSubs,
                  );
                  const hasBusySub = subagents.some(
                    (sub) =>
                      sub.attention === 'running' ||
                      sub.attention === 'needs_input' ||
                      sub.attention === 'needs_approval',
                  );

                  return (
                    <div key={s.id} className="flex flex-col gap-0.5">
                      <div
                        data-testid={`session-card-${s.id}`}
                        onClick={() => onSelectSession(s.id)}
                        className={cn(
                          'flex w-full cursor-pointer flex-col gap-1 rounded-lg px-2.5 py-2 text-left transition-colors',
                          selected
                            ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                            : 'hover:bg-sidebar-accent/55',
                        )}
                      >
                        <div className="flex w-full items-start gap-2">
                          {showAvatars &&
                            (onEditSessionAvatar ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onEditSessionAvatar(s);
                                }}
                                title={`${getSessionPersona(s.id, s.avatar, s.title, s.isRenamed).name} · ${t.avatarClickToEdit}`}
                                aria-label={t.avatarClickToEdit}
                                className="mt-0.5 shrink-0 rounded-full transition-transform hover:scale-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                              >
                                <SessionAvatar
                                  sessionId={s.id}
                                  sessionTitle={s.title}
                                  isRenamed={s.isRenamed}
                                  override={s.avatar}
                                  size="md"
                                  testId={`sidebar-session-avatar-${s.id}`}
                                  title={`${getSessionPersona(s.id, s.avatar, s.title, s.isRenamed).name} · ${t.avatarClickToEdit}`}
                                />
                              </button>
                            ) : (
                              <SessionAvatar
                                sessionId={s.id}
                                sessionTitle={s.title}
                                isRenamed={s.isRenamed}
                                override={s.avatar}
                                size="md"
                                testId={`sidebar-session-avatar-${s.id}`}
                                title={`${getSessionPersona(s.id, s.avatar, s.title, s.isRenamed).name} · ${s.title}`}
                                className="mt-0.5"
                              />
                            ))}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectSession(s.id);
                            }}
                            className="flex min-w-0 flex-1 cursor-pointer flex-col gap-1 text-left"
                          >
                            <div className="flex items-center justify-between gap-1.5">
                              <div className="flex min-w-0 items-center gap-1.5">
                                <UnreadDot unread={s.unread} label={t.filterUnread} />
                                {s.pinned && <Pin className="size-3 shrink-0 text-muted-foreground" />}
                                <span
                                  className={cn(
                                    'truncate text-xs',
                                    s.unread ? 'font-semibold text-foreground' : 'font-medium',
                                  )}
                                >
                                  {s.title}
                                </span>
                              </div>
                              <span className="shrink-0 text-[10px] text-muted-foreground tabular-nums">
                                {formatRelativeTime(s.lastActivityAt, locale)}
                              </span>
                            </div>

                            {s.lastPreview && (
                              <div className="truncate text-[11px] text-muted-foreground">
                                {s.lastPreview}
                              </div>
                            )}
                          </button>
                        </div>

                        <div
                          data-testid={`session-card-meta-${s.id}`}
                          className="flex flex-wrap items-center gap-1 pt-0.5"
                        >
                          <AttentionBadge attention={s.attention} locale={locale} compact />
                          <HibernatedTag hibernated={s.hibernated} locale={locale} />
                          <span className="inline-flex max-w-28 items-center gap-0.5 truncate rounded-full bg-muted/70 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                            <FolderGit2 className="size-2.5 shrink-0" />
                            <span className="truncate">{s.projectName}</span>
                          </span>
                          {s.adapterId !== 'claude-code' && (
                            <span className="rounded-full border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                              {s.adapterId}
                            </span>
                          )}
                          {s.pendingQueueCount > 0 && (
                            <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary tabular-nums">
                              {t.delivery.queued} {s.pendingQueueCount}
                            </span>
                          )}
                          {(s.failedQueueCount || 0) > 0 && (
                            <span className="rounded-full bg-destructive/12 px-1.5 py-0.5 text-[10px] font-medium text-destructive tabular-nums">
                              {t.delivery.failed} {s.failedQueueCount}
                            </span>
                          )}
                          {s.hasDraft && (
                            <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                              {t.draftSaved}
                            </span>
                          )}
                          {subagents.length > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setExpandedSubagents((prev) => ({
                                  ...prev,
                                  [s.id]: !subsOpen,
                                }));
                              }}
                              aria-expanded={subsOpen}
                              className={cn(
                                'inline-flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[10px] font-medium transition-colors tabular-nums',
                                hasBusySub
                                  ? 'border-[var(--status-running)]/40 bg-[var(--status-running)]/10 text-[var(--status-running)]'
                                  : 'border-border bg-background/70 text-muted-foreground hover:text-foreground',
                              )}
                            >
                              {subsOpen ? (
                                <ChevronDown className="size-2.5" />
                              ) : (
                                <ChevronRight className="size-2.5" />
                              )}
                              <span>{t.subagentsCount(subagents.length)}</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {subagents.length > 0 && subsOpen && (
                        <div className="ml-3.5 flex flex-col gap-0.5 border-l border-sidebar-border pl-2">
                          {subagents.map((sub) => {
                            const subSelected = activeView === 'chat' && activeSessionId === sub.id;
                            return (
                              <button
                                key={sub.id}
                                type="button"
                                onClick={() => onSelectSession(sub.id)}
                                className={cn(
                                  'flex w-full cursor-pointer flex-col gap-0.5 rounded-md px-2 py-1.5 text-left transition-colors',
                                  subSelected
                                    ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                                    : 'hover:bg-sidebar-accent/45',
                                )}
                              >
                                <div className="flex items-center justify-between gap-1.5">
                                  <div className="flex min-w-0 items-center gap-1">
                                    <CornerDownRight className="size-3 shrink-0 text-muted-foreground/70" />
                                    {showAvatars && (
                                      <SessionAvatar
                                        sessionId={sub.id}
                                        sessionTitle={sub.title}
                                        isRenamed={sub.isRenamed}
                                        override={sub.avatar}
                                        size="xs"
                                        testId={`sidebar-subagent-avatar-${sub.id}`}
                                      />
                                    )}
                                    <UnreadDot unread={sub.unread} label={t.filterUnread} />
                                    <span className="truncate text-[11px] font-medium">
                                      {sub.title}
                                    </span>
                                  </div>
                                  <span className="shrink-0 text-[10px] text-muted-foreground tabular-nums">
                                    {formatRelativeTime(sub.lastActivityAt, locale)}
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-1 pl-4">
                                  <AttentionBadge attention={sub.attention} locale={locale} compact />
                                  <HibernatedTag hibernated={sub.hibernated} locale={locale} />
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Compact To-dos section in Recent mode */}
                <div className="flex flex-col gap-1 pt-2">
                  <div className="flex items-center justify-between px-2 text-[11px] font-semibold text-muted-foreground">
                    <span>
                      {t.todos} ({allVisibleTodos.filter((x) => !x.done).length})
                    </span>
                    <button
                      type="button"
                      onClick={() => setAddingProjectId((c) => (c === '__global__' ? null : '__global__'))}
                      className="rounded p-0.5 hover:bg-sidebar-accent hover:text-foreground"
                      title={t.addTodo}
                    >
                      <Plus className="size-3" />
                    </button>
                  </div>
                  {addingProjectId === '__global__' && (
                    <div className="flex flex-col gap-1.5 rounded-md border bg-background p-2">
                      <Input
                        value={todoTitle}
                        onChange={(e) => setTodoTitle(e.target.value)}
                        {...compositionProps}
                        onKeyDown={(e) => {
                          if (isComposingEvent(e)) return;
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            submitTodo(null);
                          } else if (e.key === 'Escape') {
                            setAddingProjectId(null);
                          }
                        }}
                        placeholder={t.todoPlaceholder}
                        className="h-7 text-xs"
                        autoFocus
                      />
                      <Input
                        value={todoLink}
                        onChange={(e) => setTodoLink(e.target.value)}
                        placeholder={t.linkPlaceholder}
                        className="h-7 text-xs"
                      />
                      <div className="flex justify-end gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-xs"
                          onClick={() => setAddingProjectId(null)}
                        >
                          {t.cancel}
                        </Button>
                        <Button
                          size="sm"
                          className="h-6 px-2 text-xs"
                          onClick={() => submitTodo(null)}
                        >
                          {t.save}
                        </Button>
                      </div>
                    </div>
                  )}
                  {allVisibleTodos.map((todo) => (
                    <div
                      key={todo.id}
                      className="group flex items-start gap-2 rounded-md px-2.5 py-1.5 text-xs hover:bg-sidebar-accent/40"
                    >
                      <Checkbox
                        checked={todo.done}
                        onCheckedChange={() => onToggleTodo(todo)}
                        className="mt-0.5"
                      />
                      <div className="min-w-0 flex-1">
                        <div
                          className={cn(
                            'truncate text-xs',
                            todo.done && 'text-muted-foreground line-through',
                          )}
                        >
                          {todo.title}
                        </div>
                        {todo.links.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {todo.links.map((lk, idx) => (
                              <a
                                key={`${todo.id}-lk-${idx}`}
                                href={lk.url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-0.5 text-[10px] text-primary hover:underline"
                              >
                                <span>{lk.key || lk.type.toUpperCase()}</span>
                                <ExternalLink className="size-2.5" />
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => onDeleteTodo(todo.id)}
                        className="text-muted-foreground opacity-0 hover:text-destructive group-hover:opacity-100"
                        aria-label="Delete to-do"
                      >
                        <Trash2 className="size-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {groupMode === 'projects' && filteredProjects.map((project) => {
              const isCollapsed = Boolean(collapsedProjects[project.id]);
              return (
                <div key={project.id} className="flex flex-col gap-0.5">
                  <div className="group flex items-center justify-between gap-1 rounded-md px-1.5 py-1 hover:bg-sidebar-accent/50">
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedProjects((prev) => ({ ...prev, [project.id]: !prev[project.id] }))
                      }
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                      ) : (
                        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                      )}
                      <FolderGit2 className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="truncate text-xs font-semibold">{project.name}</span>
                    </button>
                    <div className="flex shrink-0 items-center gap-1.5 tabular-nums">
                      {project.waitingCount > 0 && (
                        <span className="rounded-full bg-[var(--status-waiting)]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--status-waiting)]">
                          {project.waitingCount}
                        </span>
                      )}
                      {project.unreadCount > 0 && (
                        <span className="rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                          {project.unreadCount}
                        </span>
                      )}
                      <button
                        type="button"
                        data-testid={`project-new-session-${project.id}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onNewSession?.({
                            projectPath: project.path,
                            projectName: project.name,
                            source: 'project',
                          });
                        }}
                        title={t.newSessionInProject(project.name)}
                        aria-label={t.newSessionInProject(project.name)}
                        className="rounded p-0.5 text-muted-foreground opacity-70 transition-opacity hover:bg-sidebar-accent hover:text-foreground group-hover:opacity-100"
                      >
                        <Plus className="size-3.5" />
                      </button>
                    </div>
                  </div>

                  {!isCollapsed && (
                    <div className="flex flex-col gap-0.5 pl-2">
                      {project.sessions.map((s) => {
                        const selected = activeView === 'chat' && activeSessionId === s.id;
                        const subagents = s.subagents || [];
                        const hasActiveSub = subagents.some((sub) => sub.id === activeSessionId);
                        const subsOpen = Boolean(
                          expandedSubagents[s.id] || hasActiveSub || s._forceExpandSubs,
                        );
                        const hasBusySub = subagents.some(
                          (sub) =>
                            sub.attention === 'running' ||
                            sub.attention === 'needs_input' ||
                            sub.attention === 'needs_approval',
                        );

                        return (
                          <div key={s.id} className="flex flex-col gap-0.5">
                            <div
                              data-testid={`session-card-${s.id}`}
                              onClick={() => onSelectSession(s.id)}
                              className={cn(
                                'flex w-full cursor-pointer flex-col gap-1 rounded-lg px-2.5 py-2 text-left transition-colors',
                                selected
                                  ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                                  : 'hover:bg-sidebar-accent/55',
                              )}
                            >
                              <div className="flex w-full items-start gap-2">
                                {showAvatars &&
                                  (onEditSessionAvatar ? (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onEditSessionAvatar(s);
                                      }}
                                      title={`${getSessionPersona(s.id, s.avatar, s.title, s.isRenamed).name} · ${t.avatarClickToEdit}`}
                                      aria-label={t.avatarClickToEdit}
                                      className="mt-0.5 shrink-0 rounded-full transition-transform hover:scale-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                                    >
                                      <SessionAvatar
                                        sessionId={s.id}
                                        sessionTitle={s.title}
                                        isRenamed={s.isRenamed}
                                        override={s.avatar}
                                        size="md"
                                        testId={`sidebar-session-avatar-${s.id}`}
                                        title={`${getSessionPersona(s.id, s.avatar, s.title, s.isRenamed).name} · ${t.avatarClickToEdit}`}
                                      />
                                    </button>
                                  ) : (
                                    <SessionAvatar
                                      sessionId={s.id}
                                      sessionTitle={s.title}
                                      isRenamed={s.isRenamed}
                                      override={s.avatar}
                                      size="md"
                                      testId={`sidebar-session-avatar-${s.id}`}
                                      title={`${getSessionPersona(s.id, s.avatar, s.title, s.isRenamed).name} · ${s.title}`}
                                      className="mt-0.5"
                                    />
                                  ))}
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onSelectSession(s.id);
                                  }}
                                  className="flex min-w-0 flex-1 cursor-pointer flex-col gap-1 text-left"
                                >
                                  <div className="flex items-center justify-between gap-1.5">
                                    <div className="flex min-w-0 items-center gap-1.5">
                                      <UnreadDot unread={s.unread} label={t.filterUnread} />
                                      {s.pinned && <Pin className="size-3 shrink-0 text-muted-foreground" />}
                                      <span
                                        className={cn(
                                          'truncate text-xs',
                                          s.unread ? 'font-semibold text-foreground' : 'font-medium',
                                        )}
                                      >
                                        {s.title}
                                      </span>
                                    </div>
                                    <span className="shrink-0 text-[10px] text-muted-foreground tabular-nums">
                                      {formatRelativeTime(s.lastActivityAt, locale)}
                                    </span>
                                  </div>

                                  {s.lastPreview && (
                                    <div className="truncate text-[11px] text-muted-foreground">
                                      {s.lastPreview}
                                    </div>
                                  )}
                                </button>
                              </div>

                              {/* Orthogonal indicators + collapsible subagent count pill */}
                              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                <AttentionBadge attention={s.attention} locale={locale} compact />
                                <HibernatedTag hibernated={s.hibernated} locale={locale} />
                                {s.adapterId !== 'claude-code' && (
                                  <span className="rounded-full border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                                    {s.adapterId}
                                  </span>
                                )}
                                {s.pendingQueueCount > 0 && (
                                  <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary tabular-nums">
                                    {t.delivery.queued} {s.pendingQueueCount}
                                  </span>
                                )}
                                {(s.failedQueueCount || 0) > 0 && (
                                  <span className="rounded-full bg-destructive/12 px-1.5 py-0.5 text-[10px] font-medium text-destructive tabular-nums">
                                    {t.delivery.failed} {s.failedQueueCount}
                                  </span>
                                )}
                                {s.hasDraft && (
                                  <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                                    {t.draftSaved}
                                  </span>
                                )}
                                {subagents.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setExpandedSubagents((prev) => ({
                                        ...prev,
                                        [s.id]: !subsOpen,
                                      }));
                                    }}
                                    aria-expanded={subsOpen}
                                    className={cn(
                                      'inline-flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[10px] font-medium transition-colors tabular-nums',
                                      hasBusySub
                                        ? 'border-[var(--status-running)]/40 bg-[var(--status-running)]/10 text-[var(--status-running)]'
                                        : 'border-border bg-background/70 text-muted-foreground hover:text-foreground',
                                    )}
                                  >
                                    {subsOpen ? (
                                      <ChevronDown className="size-2.5" />
                                    ) : (
                                      <ChevronRight className="size-2.5" />
                                    )}
                                    <span>{t.subagentsCount(subagents.length)}</span>
                                  </button>
                                )}
                              </div>
                            </div>

                            {/* Collapsed-by-default nested subagent sessions */}
                            {subagents.length > 0 && subsOpen && (
                              <div className="ml-3.5 flex flex-col gap-0.5 border-l border-sidebar-border pl-2">
                                {subagents.map((sub) => {
                                  const subSelected = activeView === 'chat' && activeSessionId === sub.id;
                                  return (
                                    <button
                                      key={sub.id}
                                      type="button"
                                      onClick={() => onSelectSession(sub.id)}
                                      className={cn(
                                        'flex w-full cursor-pointer flex-col gap-0.5 rounded-md px-2 py-1.5 text-left transition-colors',
                                        subSelected
                                          ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                                          : 'hover:bg-sidebar-accent/45',
                                      )}
                                    >
                                      <div className="flex items-center justify-between gap-1.5">
                                        <div className="flex min-w-0 items-center gap-1">
                                          <CornerDownRight className="size-3 shrink-0 text-muted-foreground/70" />
                                          <UnreadDot unread={sub.unread} label={t.filterUnread} />
                                          <span className="truncate text-[11px] font-medium">
                                            {sub.title}
                                          </span>
                                        </div>
                                        <span className="shrink-0 text-[10px] text-muted-foreground tabular-nums">
                                          {formatRelativeTime(sub.lastActivityAt, locale)}
                                        </span>
                                      </div>
                                      <div className="flex flex-wrap items-center gap-1 pl-4">
                                        <AttentionBadge attention={sub.attention} locale={locale} compact />
                                        <HibernatedTag hibernated={sub.hibernated} locale={locale} />
                                      </div>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}

                      {/* Project To-dos inline in the same tree */}
                      {project.todos.map((todo) => (
                        <div
                          key={todo.id}
                          className="group flex items-start gap-2 rounded-md px-2.5 py-1.5 text-xs hover:bg-sidebar-accent/40"
                        >
                          <Checkbox
                            checked={todo.done}
                            onCheckedChange={() => onToggleTodo(todo)}
                            className="mt-0.5"
                          />
                          <div className="min-w-0 flex-1">
                            <div
                              className={cn(
                                'truncate text-xs',
                                todo.done && 'text-muted-foreground line-through',
                              )}
                            >
                              {todo.title}
                            </div>
                            {todo.links.length > 0 && (
                              <div className="flex flex-wrap gap-1 pt-0.5">
                                {todo.links.map((lk, idx) => (
                                  <a
                                    key={`${todo.id}-lk-${idx}`}
                                    href={lk.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-0.5 text-[10px] text-primary hover:underline"
                                  >
                                    <span>{lk.key || lk.type.toUpperCase()}</span>
                                    <ExternalLink className="size-2.5" />
                                  </a>
                                ))}
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => onDeleteTodo(todo.id)}
                            className="text-muted-foreground opacity-0 hover:text-destructive group-hover:opacity-100"
                            aria-label="Delete to-do"
                          >
                            <Trash2 className="size-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

            {/* Unassigned to-dos in project-grouped mode */}
            {groupMode === 'projects' && tree && tree.unassignedTodos.length > 0 && (
              <div className="flex flex-col gap-1 pt-2">
                <div className="flex items-center justify-between px-2 text-[11px] font-semibold text-muted-foreground">
                  <span>{t.todos}</span>
                  <button
                    type="button"
                    onClick={() => setAddingProjectId((c) => (c === '__global__' ? null : '__global__'))}
                    className="rounded p-0.5 hover:bg-sidebar-accent hover:text-foreground"
                    title={t.addTodo}
                  >
                    <Plus className="size-3" />
                  </button>
                </div>
                {tree.unassignedTodos.map((todo) => (
                  <div
                    key={todo.id}
                    className="group flex items-start gap-2 rounded-md px-2.5 py-1.5 text-xs hover:bg-sidebar-accent/40"
                  >
                    <Checkbox
                      checked={todo.done}
                      onCheckedChange={() => onToggleTodo(todo)}
                      className="mt-0.5"
                    />
                    <span
                      className={cn(
                        'min-w-0 flex-1 truncate',
                        todo.done && 'text-muted-foreground line-through',
                      )}
                    >
                      {todo.title}
                    </span>
                    <button
                      type="button"
                      onClick={() => onDeleteTodo(todo.id)}
                      className="text-muted-foreground opacity-0 hover:text-destructive group-hover:opacity-100"
                      aria-label="Delete to-do"
                    >
                      <Trash2 className="size-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
