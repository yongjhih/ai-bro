import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  BarChart3,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  Clock,
  Cpu,
  FileText,
  GitBranch,
  Loader2,
  Mail,
  MailOpen,
  Moon,
  MoreHorizontal,
  PanelLeft,
  Paperclip,
  Pause,
  Pencil,
  Pin,
  Play,
  Quote,
  RotateCcw,
  Search,
  Send,
  Shield,
  Square,
  Sun,
  Terminal,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Separator } from '@/components/ui/separator';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { cn } from '@/lib/utils';
import { AttentionBadge, DeliveryBadge, UnreadDot } from './StatusIndicators';
import { SessionAvatar } from './SessionAvatar';
import { AvatarPersonaDialog } from './AvatarPersonaDialog';
import { getSessionPersona } from '@/lib/session-avatar';
import { ResizeHandle } from './ResizeHandle';
import { RichMessageContent } from './RichMessageContent';
import { RejsonViewer } from './RejsonViewer';
import { SessionResourcesPanel, SessionResourcesPopover } from './SessionResourcesView';
import { SessionSearchPanel } from './SessionSearchPanel';
import { LiveActivityFeed } from './LiveActivityFeed';
import { InlineCodeComposer } from './InlineCodeComposer';
import { ShellRunCard } from './ShellRunCard';
import { SlashCommandPopover, type SlashSubPickerOption } from './SlashCommandPopover';
import { shouldEnterInsertNewline } from '@/lib/use-viewport';
import {
  extractRecentShellCommands,
  formatShellQuoteForAi,
  interleaveShellRuns,
  parseBangCommand,
} from '@/lib/bang-command';
import { TokenMixBar } from './UsageCharts';
import { api } from '@/lib/api';
import { formatRelativeTime, getMessages, type Locale } from '@/lib/i18n';
import { isImeEvent, useImeGuard } from '@/lib/ime';
import { getModelOptions, getPermissionModeOptions } from '@/lib/model-options';
import {
  buildSlashCommands,
  filterSlashCommands,
  parseSlashTrigger,
  replaceSlashTrigger,
  type SlashCommandItem,
} from '@/lib/slash-commands';
import {
  handleFenceEnter,
  insertCodeIndent,
  isCursorInsideCodeFence,
  wrapSelectionWithBacktick,
} from '@/lib/code-fence';
import { applyReadlineKey, type ReadlineHistoryState } from '@/lib/readline';
import {
  applyVimNormalKey,
  type VimMode,
  type VimPendingOp,
  type VimUndoEntry,
} from '@/lib/vim-mode';
import {
  CHAT_THEMES,
  getChatThemeDef,
  getChatThemeLabel,
  resolveChatThemeId,
} from '@/lib/chat-themes';
import { parseMessageAttachments } from '@/lib/attachments';
import { groupConversationItems } from '@/lib/message-groups';
import { findConversationMatches } from '@/lib/session-search';
import { tryParseRejson } from '@/lib/rejson';
import { normalizeTerminalOutput } from '@/lib/terminal-output';
import type {
  AttentionState,
  DiscoveredSkill,
  MessageBlock,
  SessionDetail,
  SessionMessage,
  SessionSearchResultItem,
  SessionSearchRole,
  SendShortcut,
  ShellRun,
  UploadedAttachment,
} from '@/lib/types';

const INITIAL_RENDER_ITEMS = 60;
const RENDER_INCREMENT = 60;
const SERVER_SEARCH_PAGE_SIZE = 30;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

interface ConversationPaneProps {
  session: SessionDetail | null;
  loading: boolean;
  locale: Locale;
  isPhone?: boolean;
  isTouchOnly?: boolean;
  sendShortcut?: SendShortcut;
  defaultChatTheme?: string;
  composerMaxHeight?: number;
  showChatAvatars?: boolean;
  sidebarOpen: boolean;
  highlightMessageId: string | null;
  onToggleSidebar: () => void;
  onBack?: () => void;
  onForward?: () => void;
  onPatchSession: (id: string, patch: Record<string, unknown>) => Promise<void>;
  onSendMessage: (
    id: string,
    payload: {
      text: string;
      quoteId?: string | null;
      kind?: 'reply' | 'choice' | 'approve' | 'deny';
      payload?: Record<string, unknown>;
    },
  ) => Promise<void>;
  onControlSession: (id: string, action: Record<string, unknown>) => Promise<void>;
  onPatchQueueItem?: (
    sessionId: string,
    queueId: string,
    patch: {
      text?: string;
      retry?: boolean;
      paused?: boolean;
      pausedReason?: 'editing' | 'manual' | null;
    },
  ) => Promise<void>;
  onDeleteQueueItem?: (sessionId: string, queueId: string) => Promise<void>;
  onClearFailedQueue?: (sessionId: string) => Promise<void>;
  onRunShellCommand?: (sessionId: string, command: string) => Promise<void>;
  onCancelShellRun?: (sessionId: string, runId: string) => Promise<void>;
  onDeleteShellRun?: (sessionId: string, runId: string) => Promise<void>;
  loadingOlder?: boolean;
  onLoadOlderMessages?: (sessionId: string) => Promise<void>;
  onEnsureMessageLoaded?: (sessionId: string, messageIndex: number) => Promise<void>;
}

const ATTENTION_OPTIONS: AttentionState[] = [
  'needs_input',
  'needs_approval',
  'running',
  'idle',
  'ended',
  'error',
];

function TraceBlockRow({ block }: { block: MessageBlock }) {
  const [useRejson, setUseRejson] = useState(false);
  const rawPayload = useMemo(() => {
    if (block.text) return normalizeTerminalOutput(block.text);
    return JSON.stringify(block.input || {}, null, 2);
  }, [block.text, block.input]);
  const parsed = useMemo(
    () => (block.type === 'thinking' ? null : tryParseRejson(rawPayload, 'json')),
    [block.type, rawPayload],
  );

  return (
    <div className="min-w-0 max-w-full overflow-hidden rounded-md bg-muted/60 px-2.5 py-1.5 font-mono text-[11px] text-foreground">
      <div className="flex items-center justify-between gap-2">
        <div className="font-semibold">
          {block.type === 'tool_use'
            ? `tool_use: ${block.name}`
            : block.type === 'tool_result'
              ? `tool_result${block.isError ? ' (error)' : ''}`
              : 'thinking'}
        </div>
        {parsed && (
          <button
            type="button"
            onClick={() => setUseRejson((v) => !v)}
            className={cn(
              'rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors',
              useRejson
                ? 'bg-primary text-primary-foreground'
                : 'bg-background/80 text-muted-foreground hover:text-foreground',
            )}
          >
            rejson{parsed.nestedWrappers > 0 ? ` (${parsed.nestedWrappers})` : ''}
          </button>
        )}
      </div>
      {useRejson && parsed ? (
        <div className="mt-1.5">
          <RejsonViewer result={parsed} compact />
        </div>
      ) : (
        <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-all text-[10px] opacity-85">
          {rawPayload}
        </pre>
      )}
    </div>
  );
}

export function ConversationPane({
  session,
  loading,
  locale,
  isPhone = false,
  isTouchOnly = false,
  sendShortcut = 'enter',
  defaultChatTheme = 'classic',
  composerMaxHeight,
  showChatAvatars = true,
  sidebarOpen,
  highlightMessageId,
  onToggleSidebar,
  onPatchSession,
  onSendMessage,
  onControlSession,
  onPatchQueueItem,
  onDeleteQueueItem,
  onClearFailedQueue,
  onRunShellCommand,
  onCancelShellRun,
  onDeleteShellRun,
  loadingOlder = false,
  onLoadOlderMessages,
  onEnsureMessageLoaded,
}: ConversationPaneProps) {
  const t = getMessages(locale);
  const { compositionProps, isComposingEvent } = useImeGuard();
  const [draft, setDraft] = useState('');
  const [quoteId, setQuoteId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [avatarEditorOpen, setAvatarEditorOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [searchRole, setSearchRole] = useState<SessionSearchRole>('all');
  const [searchIncludeThinking, setSearchIncludeThinking] = useState(false);
  const [searchListExpanded, setSearchListExpanded] = useState(true);
  const [activeSearchTarget, setActiveSearchTarget] = useState<SessionSearchResultItem | null>(null);
  const [pendingScrollElementId, setPendingScrollElementId] = useState<string | null>(null);
  const [serverSearchItems, setServerSearchItems] = useState<SessionSearchResultItem[]>([]);
  const [serverSearchTotal, setServerSearchTotal] = useState(0);
  const [serverSearchHasMore, setServerSearchHasMore] = useState(false);
  const [serverSearchLoading, setServerSearchLoading] = useState(false);
  const [renderedCount, setRenderedCount] = useState(INITIAL_RENDER_ITEMS);
  const [unseenNewCount, setUnseenNewCount] = useState(0);
  const [vimMode, setVimMode] = useState<VimMode>('insert');
  const [vimPending, setVimPending] = useState<VimPendingOp>('');
  const [composerCursor, setComposerCursor] = useState(0);
  const [discoveredSkills, setDiscoveredSkills] = useState<DiscoveredSkill[]>([]);
  const [slashDismissedDraft, setSlashDismissedDraft] = useState<string | null>(null);
  const [slashActiveIndex, setSlashActiveIndex] = useState(0);
  const isNearBottomRef = useRef(true);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<'resources' | 'usage' | 'pinned'>('resources');
  const [inspectorWidth, setInspectorWidth] = useState<number>(() => {
    const saved = Number(window.localStorage.getItem('ai-chat:inspector-width'));
    return Number.isFinite(saved) && saved >= 260 && saved <= 520 ? saved : 320;
  });
  const [sending, setSending] = useState(false);
  const [interrupting, setInterrupting] = useState(false);
  const [editingQueueId, setEditingQueueId] = useState<string | null>(null);
  const [editingQueueText, setEditingQueueText] = useState('');
  const [editingQueueSuffix, setEditingQueueSuffix] = useState('');
  const [busyQueueId, setBusyQueueId] = useState<string | null>(null);
  const editingQueueWasPausedRef = useRef(false);
  const [attachments, setAttachments] = useState<UploadedAttachment[]>([]);
  const [optimisticMessages, setOptimisticMessages] = useState<
    Array<{
      id: string;
      text: string;
      attachments: UploadedAttachment[];
      createdAt: string;
    }>
  >([]);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const messageScrollRef = useRef<HTMLDivElement | null>(null);
  const topSentinelRef = useRef<HTMLDivElement | null>(null);
  const scrollRestoreRef = useRef<number | null>(null);
  const prevSessionIdRef = useRef<string | null>(null);
  const prevLastMsgIdRef = useRef<string | null>(null);
  const draftTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const pendingCursorRef = useRef<number | null>(null);
  const killRingRef = useRef<string>('');
  const registerLinewiseRef = useRef<boolean>(false);
  const vimUndoRef = useRef<VimUndoEntry[]>([]);
  const readlineHistoryRef = useRef<ReadlineHistoryState>({ index: -1, savedDraft: '' });
  const dragDepthRef = useRef(0);
  const handledDropsRef = useRef(new WeakSet<Event>());
  const handleFilesRef = useRef<(fileList: FileList | File[]) => Promise<void>>(async () => {});
  const markReadPendingRef = useRef(false);

  useLayoutEffect(() => {
    const pos = pendingCursorRef.current;
    if (pos === null) return;
    pendingCursorRef.current = null;
    const el = textareaRef.current;
    if (el) {
      el.focus();
      el.setSelectionRange(pos, pos);
    }
  }, [draft]);

  const sentHistory = useMemo(() => {
    if (!session) return [];
    const items: string[] = [];
    for (const m of session.messages) {
      if ((m.side === 'right' || m.role === 'user') && m.text?.trim()) {
        items.push(m.text.trim());
      }
    }
    for (const q of session.queue) {
      if (q.text?.trim()) items.push(q.text.trim());
    }
    return items;
  }, [session?.messages, session?.queue]);

  const applyDraftWithCursor = (nextText: string, nextCursor: number) => {
    pendingCursorRef.current = nextCursor;
    handleDraftChange(nextText);
  };

  useEffect(() => {
    markReadPendingRef.current = false;
  }, [session?.id, session?.unread]);

  // Discover local & project skills read-only for the `/` slash command popup
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    api
      .skills?.(session.projectPath)
      ?.then((res) => {
        if (!cancelled && Array.isArray(res?.skills)) {
          setDiscoveredSkills(res.skills);
        }
      })
      .catch(() => {
        // graceful degradation when offline or mocked
      });
    return () => {
      cancelled = true;
    };
  }, [session?.projectPath]);

  // Webapp open conversations become read on explicit user interaction:
  // clicking inside the pane, typing/editing in the composer, or sending a new message!
  const markSessionReadIfUnread = () => {
    if (!session || !session.unread || markReadPendingRef.current) return;
    markReadPendingRef.current = true;
    onPatchSession(session.id, { unread: false }).catch(() => {
      markReadPendingRef.current = false;
    });
  };
  const handleExplicitReadClick = markSessionReadIfUnread;

  useEffect(() => {
    window.localStorage.setItem('ai-chat:inspector-width', String(inspectorWidth));
  }, [inspectorWidth]);

  const groupedStream = useMemo(
    () => (session ? groupConversationItems(session.messages) : []),
    [session?.messages],
  );

  // Incremental rendering window: render latest `renderedCount` items first, expanding upward on scroll
  const visibleStartIdx = Math.max(0, groupedStream.length - renderedCount);
  const visibleStream = useMemo(
    () => groupedStream.slice(visibleStartIdx),
    [groupedStream, visibleStartIdx],
  );
  const timelineItems = useMemo(
    () =>
      interleaveShellRuns(
        visibleStream,
        session?.shellRuns,
        (entry) => (entry.kind === 'message' ? entry.message.timestamp : null),
        visibleStartIdx === 0 && !session?.pagination?.hasMoreBefore,
      ),
    [visibleStream, session?.shellRuns, visibleStartIdx, session?.pagination?.hasMoreBefore],
  );
  const hiddenLocalCount = visibleStartIdx;
  const hiddenServerCount = session?.pagination?.hasMoreBefore ? session.pagination.startIndex : 0;
  const totalHiddenOlder = hiddenLocalCount + hiddenServerCount;

  const useServerSearch = Boolean(session?.pagination?.hasMoreBefore);

  // Fast local deferred search when all messages are already in memory
  const localSearchMatches = useMemo(
    () =>
      searchOpen && !useServerSearch
        ? findConversationMatches(groupedStream, deferredSearchQuery, {
            role: searchRole,
            includeThinking: searchIncludeThinking,
          })
        : [],
    [searchOpen, useServerSearch, groupedStream, deferredSearchQuery, searchRole, searchIncludeThinking],
  );

  // Debounced paginated server search when session has unloaded older history on server
  useEffect(() => {
    if (!searchOpen || !useServerSearch || !session?.id) {
      setServerSearchItems([]);
      setServerSearchTotal(0);
      setServerSearchHasMore(false);
      setServerSearchLoading(false);
      return;
    }
    const q = deferredSearchQuery.trim();
    if (!q) {
      setServerSearchItems([]);
      setServerSearchTotal(0);
      setServerSearchHasMore(false);
      setServerSearchLoading(false);
      return;
    }
    let cancelled = false;
    setServerSearchLoading(true);
    const timer = window.setTimeout(() => {
      api
        .searchSession(session.id, {
          q,
          role: searchRole,
          includeThinking: searchIncludeThinking,
          offset: 0,
          limit: SERVER_SEARCH_PAGE_SIZE,
        })
        .then((res) => {
          if (cancelled) return;
          setServerSearchItems(res.items);
          setServerSearchTotal(res.total);
          setServerSearchHasMore(res.hasMore);
        })
        .catch(() => {
          if (cancelled) return;
          setServerSearchItems([]);
          setServerSearchTotal(0);
          setServerSearchHasMore(false);
        })
        .finally(() => {
          if (!cancelled) setServerSearchLoading(false);
        });
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchOpen, useServerSearch, session?.id, deferredSearchQuery, searchRole, searchIncludeThinking]);

  const handleLoadMoreServerSearch = useCallback(() => {
    if (!session?.id || serverSearchLoading || !serverSearchHasMore) return;
    const q = deferredSearchQuery.trim();
    if (!q) return;
    setServerSearchLoading(true);
    api
      .searchSession(session.id, {
        q,
        role: searchRole,
        includeThinking: searchIncludeThinking,
        offset: serverSearchItems.length,
        limit: SERVER_SEARCH_PAGE_SIZE,
      })
      .then((res) => {
        setServerSearchItems((prev) => [...prev, ...res.items]);
        setServerSearchTotal(res.total);
        setServerSearchHasMore(res.hasMore);
      })
      .finally(() => setServerSearchLoading(false));
  }, [
    session?.id,
    serverSearchLoading,
    serverSearchHasMore,
    deferredSearchQuery,
    searchRole,
    searchIncludeThinking,
    serverSearchItems.length,
  ]);

  const searchResults = useServerSearch ? serverSearchItems : localSearchMatches;
  const searchTotalCount = useServerSearch ? serverSearchTotal : localSearchMatches.length;

  const matchedIdSet = useMemo(() => new Set(searchResults.map((m) => m.id)), [searchResults]);

  // Preserve scroll position when prepending older messages (zero jump!)
  useLayoutEffect(() => {
    const prevHeight = scrollRestoreRef.current;
    const el = messageScrollRef.current;
    if (prevHeight !== null && el) {
      scrollRestoreRef.current = null;
      const diff = el.scrollHeight - prevHeight;
      if (diff > 0) el.scrollTop += diff;
    }
  }, [visibleStream.length, session?.messages.length]);

  const handleRevealOlder = useCallback(() => {
    if (messageScrollRef.current) {
      scrollRestoreRef.current = messageScrollRef.current.scrollHeight;
    }
    if (hiddenLocalCount > 0) {
      setRenderedCount((c) => c + RENDER_INCREMENT);
    } else if (session?.id && session.pagination?.hasMoreBefore && onLoadOlderMessages && !loadingOlder) {
      setRenderedCount((c) => c + 120);
      onLoadOlderMessages(session.id);
    }
  }, [hiddenLocalCount, session?.id, session?.pagination?.hasMoreBefore, onLoadOlderMessages, loadingOlder]);

  // Auto-load older messages incrementally when scrolling near top of message list
  useEffect(() => {
    if (totalHiddenOlder <= 0 || loadingOlder) return;
    const sentinel = topSentinelRef.current;
    const root = messageScrollRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          handleRevealOlder();
        }
      },
      { root, rootMargin: '180px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [totalHiddenOlder, loadingOlder, handleRevealOlder]);

  // Click a search result item -> ensure loaded & rendered, expand trace if needed, scroll to exact bubble
  const handleSelectSearchResult = useCallback(
    async (item: SessionSearchResultItem) => {
      if (!session) return;
      setActiveSearchTarget(item);
      setSearchListExpanded(false);

      if (
        typeof item.messageIndex === 'number' &&
        session.pagination &&
        item.messageIndex < session.pagination.startIndex &&
        onEnsureMessageLoaded
      ) {
        await onEnsureMessageLoaded(session.id, item.messageIndex);
      }

      // Compute target elementId and ensure incremental render window covers it
      const targetElemId =
        item.elementId || (item.kind === 'trace_group' ? `trace-${item.id}` : `msg-${item.id}`);

      // Expand renderedCount to cover target stream item (using totalMessages when server-loaded)
      const targetStreamIdx =
        typeof item.streamIndex === 'number'
          ? item.streamIndex
          : groupedStream.findIndex((entry) =>
              entry.kind === 'trace_group' ? entry.id === item.id : entry.message.id === item.id,
            );
      if (targetStreamIdx >= 0) {
        const needed = groupedStream.length - targetStreamIdx + 15;
        setRenderedCount((cur) => Math.max(cur, needed));
      } else if (typeof item.messageIndex === 'number' && session.pagination) {
        const needed = session.pagination.totalMessages - item.messageIndex + 25;
        setRenderedCount((cur) => Math.max(cur, needed));
      } else {
        setRenderedCount((cur) => Math.max(cur, groupedStream.length + 120));
      }

      setPendingScrollElementId(targetElemId);
    },
    [session, groupedStream, onEnsureMessageLoaded],
  );

  // Execute crisp post-layout scroll once target bubble is mounted in DOM
  useEffect(() => {
    if (!pendingScrollElementId) return;
    const el = document.getElementById(pendingScrollElementId);
    if (!el) return;
    const raf = window.requestAnimationFrame(() => {
      el.scrollIntoView?.({ behavior: 'auto', block: 'center' });
      setPendingScrollElementId(null);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [pendingScrollElementId, visibleStream.length, session?.messages.length]);

  // Cmd/Ctrl+F opens in-session search (IME-safe)
  useEffect(() => {
    if (!session) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isImeEvent(e, 0)) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setSearchOpen(true);
        setSearchListExpanded(true);
        window.requestAnimationFrame(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [session?.id]);

  // Sync draft when switching sessions (prefers server draft, falls back to localStorage)
  useEffect(() => {
    if (!session) return;
    const localKey = `ai-chat:draft:${session.id}`;
    const localDraft = window.localStorage.getItem(localKey);
    const resolved = session.draft || localDraft || '';
    setDraft(resolved);
    setComposerCursor(resolved.length);
    setSlashDismissedDraft(resolved ? resolved : null);
    setSlashActiveIndex(0);
    setQuoteId(session.draftQuoteId || null);
    setRenaming(false);
    setRenameValue(session.title);
    setSearchOpen(false);
    setSearchQuery('');
    setSearchRole('all');
    setSearchIncludeThinking(false);
    setSearchListExpanded(true);
    setActiveSearchTarget(null);
    setPendingScrollElementId(null);
    setOptimisticMessages([]);
    setRenderedCount(INITIAL_RENDER_ITEMS);
    setUnseenNewCount(0);
    isNearBottomRef.current = true;
    setVimMode('insert');
    setVimPending('');
    vimUndoRef.current = [];
    readlineHistoryRef.current = { index: -1, savedDraft: '' };
    setEditingQueueId(null);
    setEditingQueueText('');
    setEditingQueueSuffix('');
    let hydratedAttachments: UploadedAttachment[] = Array.isArray(session.draftAttachments)
      ? session.draftAttachments
      : [];
    if (hydratedAttachments.length === 0) {
      try {
        const savedAtts = window.localStorage.getItem(`ai-chat:draft-attachments:${session.id}`);
        if (savedAtts) {
          const parsed = JSON.parse(savedAtts);
          if (Array.isArray(parsed) && parsed.length > 0) hydratedAttachments = parsed;
        }
      } catch {
        // ignore storage errors
      }
    }
    setAttachments(hydratedAttachments);
    setDragActive(false);
    dragDepthRef.current = 0;
    setActionNotice(null);
  }, [session?.id]);

  // Auto-scroll to bottom on session switch or new appended tail message (NOT when prepending older history!)
  useEffect(() => {
    if (!session) return;
    if (highlightMessageId) {
      const idx = groupedStream.findIndex(
        (entry) => entry.kind === 'message' && entry.message.id === highlightMessageId,
      );
      if (idx >= 0) {
        const needed = groupedStream.length - idx + 10;
        if (needed > renderedCount) setRenderedCount(needed);
      }
      const el = document.getElementById(`msg-${highlightMessageId}`);
      if (el) {
        el.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
        return;
      }
    }
    const isNewSession = prevSessionIdRef.current !== session.id;
    const lastMsgId = session.messages[session.messages.length - 1]?.id || null;
    const prevLastId = prevLastMsgIdRef.current;
    const hasNewTailMsg = Boolean(lastMsgId && prevLastId && lastMsgId !== prevLastId);
    prevSessionIdRef.current = session.id;
    prevLastMsgIdRef.current = lastMsgId;

    // 1. Switching to a different session always opens at the bottom
    if (isNewSession) {
      isNearBottomRef.current = true;
      setUnseenNewCount(0);
      endRef.current?.scrollIntoView?.({ behavior: 'auto' });
      return;
    }

    // 2. When a new message arrives at the tail:
    //    - If the user is already near the bottom, follow along smoothly.
    //    - If the user is scrolled up reading history, NEVER jump away — show a floating "New messages" pill!
    if (hasNewTailMsg && scrollRestoreRef.current === null) {
      if (isNearBottomRef.current && !pendingScrollElementId && !activeSearchTarget) {
        endRef.current?.scrollIntoView?.({ behavior: 'auto' });
      } else {
        const prevIdx = prevLastId ? session.messages.findIndex((m) => m.id === prevLastId) : -1;
        const addedCount =
          prevIdx >= 0 ? Math.max(1, session.messages.length - 1 - prevIdx) : 1;
        setUnseenNewCount((c) => c + addedCount);
      }
    }
  }, [
    session?.id,
    session?.messages,
    highlightMessageId,
    groupedStream,
    renderedCount,
    pendingScrollElementId,
    activeSearchTarget,
  ]);

  const handleMessageListScroll = useCallback(() => {
    const el = messageScrollRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distFromBottom <= 96;
    isNearBottomRef.current = nearBottom;
    if (nearBottom) {
      setUnseenNewCount(0);
    }
  }, []);

  const handleJumpToLatest = useCallback(() => {
    setUnseenNewCount(0);
    setActiveSearchTarget(null);
    isNearBottomRef.current = true;
    endRef.current?.scrollIntoView?.({ behavior: 'smooth' });
  }, []);

  const quotedMessage = useMemo(() => {
    if (!session || !quoteId) return null;
    return session.messages.find((m) => m.id === quoteId) || null;
  }, [session, quoteId]);

  const pinnedMessages = useMemo(() => {
    if (!session) return [];
    const set = new Set(session.pinnedMessageIds);
    return session.messages.filter((m) => set.has(m.id));
  }, [session]);

  const persistDraft = (sessionId: string, nextDraft: string, nextQuoteId: string | null) => {
    window.localStorage.setItem(`ai-chat:draft:${sessionId}`, nextDraft);
    if (draftTimerRef.current) window.clearTimeout(draftTimerRef.current);
    draftTimerRef.current = window.setTimeout(() => {
      onPatchSession(sessionId, { draft: nextDraft, draftQuoteId: nextQuoteId }).catch(() => {});
    }, 350);
  };

  const handleDraftChange = (val: string) => {
    setDraft(val);
    markSessionReadIfUnread();
    if (session) persistDraft(session.id, val, quoteId);
  };

  const handleQuote = (msg: SessionMessage) => {
    setQuoteId(msg.id);
    if (session) persistDraft(session.id, draft, msg.id);
    setVimMode('insert');
    window.requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
  };

  const handleQuoteResourceToComposer = (rawSnippet: string) => {
    const snippet = rawSnippet.trim();
    if (!snippet) return;
    const ta = textareaRef.current;
    const hasFocus = Boolean(ta && document.activeElement === ta);
    const start = hasFocus && ta ? ta.selectionStart ?? draft.length : draft.length;
    const end = hasFocus && ta ? ta.selectionEnd ?? draft.length : draft.length;
    const before = draft.slice(0, start);
    const after = draft.slice(end);
    const prefix = before.length > 0 && !/[\s\n]$/.test(before) ? ' ' : '';
    const suffix = after.length > 0 && !/^[\s\n]/.test(after) ? ' ' : ' ';
    const inserted = `${prefix}${snippet}${suffix}`;
    const nextDraft = `${before}${inserted}${after}`;
    const nextCaret = before.length + inserted.length;
    setVimMode('insert');
    handleDraftChange(nextDraft);
    window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(nextCaret, nextCaret);
    });
  };

  const persistDraftAttachments = (sessionId: string, nextAttachments: UploadedAttachment[]) => {
    try {
      if (nextAttachments.length > 0) {
        window.localStorage.setItem(
          `ai-chat:draft-attachments:${sessionId}`,
          JSON.stringify(nextAttachments),
        );
      } else {
        window.localStorage.removeItem(`ai-chat:draft-attachments:${sessionId}`);
      }
    } catch {
      // ignore storage errors
    }
    api.patchSession(sessionId, { draftAttachments: nextAttachments }).catch(() => {});
  };

  const handleFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList || []);
    if (files.length === 0 || !session) return;
    markSessionReadIfUnread();
    setUploading(true);
    setActionNotice(null);
    try {
      const uploaded: UploadedAttachment[] = [];
      for (const file of files) {
        const dataBase64 = await readFileAsBase64(file);
        const res = await api.uploadFile({
          filename: file.name || `paste-${Date.now()}.png`,
          mimeType: file.type || 'application/octet-stream',
          dataBase64,
        });
        uploaded.push(res.upload);
      }
      setAttachments((prev) => {
        const next = [...prev, ...uploaded];
        persistDraftAttachments(session.id, next);
        return next;
      });
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
    }
  };

  const isFileDrag = (dt: DataTransfer | null | undefined) => {
    if (!dt) return false;
    if (dt.files && dt.files.length > 0) return true;
    const types = Array.from(dt.types || []);
    return types.includes('Files') || types.includes('application/x-moz-file');
  };

  const extractDroppedFiles = (dt: DataTransfer | null | undefined): File[] => {
    if (!dt) return [];
    if (dt.files && dt.files.length > 0) return Array.from(dt.files);
    if (dt.items && dt.items.length > 0) {
      const out: File[] = [];
      for (const item of Array.from(dt.items)) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f) out.push(f);
        }
      }
      return out;
    }
    return [];
  };

  handleFilesRef.current = handleFiles;

  // Capture-phase window drag-and-drop so file drops ALWAYS work even when a dropdown/popover is open
  // (and never let Chrome/Safari navigate away to file://).
  useEffect(() => {
    const hasBlockingDialog = () =>
      Boolean(document.querySelector('[role="dialog"], [role="alertdialog"]'));

    const onWinDragEnter = (e: globalThis.DragEvent) => {
      if (!isFileDrag(e.dataTransfer)) return;
      e.preventDefault();
      if (hasBlockingDialog() || !session) return;
      // Dismiss any open lightweight dropdown menu so it doesn't sit above the dropzone
      if (document.querySelector('[role="menu"]')) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      }
      dragDepthRef.current += 1;
      setDragActive(true);
    };

    const onWinDragOver = (e: globalThis.DragEvent) => {
      if (!isFileDrag(e.dataTransfer)) return;
      e.preventDefault();
      if (e.dataTransfer && !hasBlockingDialog() && session) {
        e.dataTransfer.dropEffect = 'copy';
      }
    };

    const onWinDragLeave = (e: globalThis.DragEvent) => {
      if (!isFileDrag(e.dataTransfer)) return;
      if (hasBlockingDialog() || !session) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setDragActive(false);
    };

    const onWinDrop = (e: globalThis.DragEvent) => {
      if (!isFileDrag(e.dataTransfer)) return;
      e.preventDefault();
      dragDepthRef.current = 0;
      setDragActive(false);
      if (hasBlockingDialog() || !session) return;
      if (handledDropsRef.current.has(e)) return;
      handledDropsRef.current.add(e);
      const files = extractDroppedFiles(e.dataTransfer);
      if (files.length > 0) handleFilesRef.current(files);
    };

    window.addEventListener('dragenter', onWinDragEnter, true);
    window.addEventListener('dragover', onWinDragOver, true);
    window.addEventListener('dragleave', onWinDragLeave, true);
    window.addEventListener('drop', onWinDrop, true);
    return () => {
      window.removeEventListener('dragenter', onWinDragEnter, true);
      window.removeEventListener('dragover', onWinDragOver, true);
      window.removeEventListener('dragleave', onWinDragLeave, true);
      window.removeEventListener('drop', onWinDrop, true);
    };
  }, [session?.id]);

  const bangCommand = useMemo(() => parseBangCommand(draft), [draft]);
  const isShellMode = bangCommand.isShellMode;
  const recentShellCommands = useMemo(
    () => extractRecentShellCommands(session?.shellRuns, 4),
    [session?.shellRuns],
  );

  const executeShellCommand = async (rawCommand: string, { clearComposer = false } = {}) => {
    if (!session) return;
    const cmd = rawCommand.trim();
    if (!cmd) {
      textareaRef.current?.focus();
      return;
    }
    markSessionReadIfUnread();
    if (draftTimerRef.current) {
      window.clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }
    const prevDraft = draft;
    if (clearComposer) {
      setDraft('');
      setVimMode('insert');
      setVimPending('');
      vimUndoRef.current = [];
      readlineHistoryRef.current = { index: -1, savedDraft: '' };
    }
    setActionNotice(null);
    isNearBottomRef.current = true;
    window.requestAnimationFrame(() => {
      if (typeof endRef.current?.scrollIntoView === 'function') {
        endRef.current.scrollIntoView({ behavior: 'smooth' });
      }
    });
    try {
      if (onRunShellCommand) {
        await onRunShellCommand(session.id, cmd);
      } else {
        await api.runShellCommand(session.id, { command: cmd, clearDraft: clearComposer });
      }
      if (clearComposer) {
        window.localStorage.removeItem(`ai-chat:draft:${session.id}`);
      }
    } catch (err) {
      if (clearComposer) {
        setDraft(prevDraft);
      }
      setActionNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleQuoteShellRun = (run: ShellRun) => {
    const snippet = formatShellQuoteForAi(run);
    const cleanedDraft = draft.startsWith('!') ? draft.slice(1).trimStart() : draft;
    const nextDraft = cleanedDraft.trim()
      ? `${cleanedDraft.replace(/\s+$/, '')}\n\n${snippet}`
      : snippet;
    setVimMode('insert');
    applyDraftWithCursor(nextDraft, nextDraft.length);
  };

  const handleSend = async () => {
    if (!session) return;
    // `!command` executes locally in the project directory instead of sending to the AI agent
    if (isShellMode) {
      await executeShellCommand(bangCommand.command, { clearComposer: true });
      return;
    }
    const textPart = draft.trim();
    const attachmentLines = attachments.map((a) => `[Attachment: ${a.localPath}]`);
    const combinedText = [textPart, ...attachmentLines].filter(Boolean).join('\n');
    if (!combinedText || uploading) return;

    markSessionReadIfUnread();

    // Cancel any pending debounced draft PATCH so it never races with send!
    if (draftTimerRef.current) {
      window.clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }

    const prevDraft = draft;
    const currentQuote = quoteId;
    const currentAttachments = attachments;
    const optimisticId = `opt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    // 1. Display outbound message IMMEDIATELY in the chat thread (zero waiting!)
    setOptimisticMessages((prev) => [
      ...prev,
      {
        id: optimisticId,
        text: combinedText,
        attachments: currentAttachments,
        createdAt: new Date().toISOString(),
      },
    ]);
    setSending(true);
    setActionNotice(null);
    setDraft('');
    setQuoteId(null);
    setAttachments([]);
    setVimMode('insert');
    setVimPending('');
    vimUndoRef.current = [];
    readlineHistoryRef.current = { index: -1, savedDraft: '' };
    isNearBottomRef.current = true;
    window.requestAnimationFrame(() => {
      if (typeof endRef.current?.scrollIntoView === 'function') {
        endRef.current.scrollIntoView({ behavior: 'smooth' });
      }
    });

    try {
      await onSendMessage(session.id, {
        text: combinedText,
        quoteId: currentQuote,
        kind: 'reply',
        payload: currentAttachments.length > 0 ? { attachments: currentAttachments } : undefined,
      });
      window.localStorage.removeItem(`ai-chat:draft:${session.id}`);
      window.localStorage.removeItem(`ai-chat:draft-attachments:${session.id}`);
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (status && status >= 400 && status < 500) {
        // Server persisted the queue item (e.g. HTTP 409 delivery failed) -> safe to clear local draft
        window.localStorage.removeItem(`ai-chat:draft:${session.id}`);
        window.localStorage.removeItem(`ai-chat:draft-attachments:${session.id}`);
      } else {
        // Network failure / server restarting -> restore draft & attachments so NOTHING is ever lost!
        setDraft(prevDraft);
        setQuoteId(currentQuote);
        setAttachments(currentAttachments);
        persistDraftAttachments(session.id, currentAttachments);
      }
      setActionNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setOptimisticMessages((prev) => prev.filter((m) => m.id !== optimisticId));
      setSending(false);
    }
  };

  const handleSaveRename = async () => {
    if (!session) return;
    const trimmed = renameValue.trim();
    setRenaming(false);
    if (!trimmed) {
      if (session.isRenamed) {
        await onPatchSession(session.id, { title: null });
      }
      return;
    }
    if (trimmed === session.title) return;
    await onPatchSession(session.id, { title: trimmed });
  };

  const triggerControl = async (action: Record<string, unknown>) => {
    if (!session) return;
    setActionNotice(null);
    if (action.type === 'interrupt') setInterrupting(true);
    try {
      await onControlSession(session.id, action);
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : String(err));
    } finally {
      if (action.type === 'interrupt') setInterrupting(false);
    }
  };

  const effectiveResources = useMemo(() => {
    if (!session) return null;
    if (session.resources) return session.resources;
    const prs = session.mentionedPrs || [];
    return {
      attachments: [],
      prs,
      issues: [],
      repos: [],
      links: [],
      totalCount: prs.length,
    };
  }, [session]);

  const runtimeLabel =
    session?.runtimeKind === 'iterm'
      ? t.runtimeIterm
      : session?.runtimeKind === 'background'
        ? t.runtimeBackground
        : t.runtimeEnded;

  const effectiveDefaultChatTheme = resolveChatThemeId(null, defaultChatTheme);
  const activeChatTheme = resolveChatThemeId(session?.chatTheme, effectiveDefaultChatTheme);
  const activeChatThemeDef = getChatThemeDef(activeChatTheme);
  const sessionPersona = useMemo(
    () => (session ? getSessionPersona(session.id, session.avatar, session.title, session.isRenamed) : null),
    [session?.id, session?.avatar, session?.title, session?.isRenamed],
  );

  // Slash Command & Built-in Skill Popup state (disabled while in `!` shell command mode)
  const slashTrigger = useMemo(() => {
    if (!session || vimMode !== 'insert' || isShellMode) return null;
    return parseSlashTrigger(draft, composerCursor);
  }, [session, vimMode, isShellMode, draft, composerCursor]);

  const slashOpen = Boolean(slashTrigger && slashDismissedDraft !== draft);

  const allSlashCommands = useMemo(() => {
    if (!session) return [];
    const modelOpts = getModelOptions(session.adapterId, session.model, locale);
    const modeOpts = getPermissionModeOptions(session.adapterId, locale);
    const currentModelLabel =
      modelOpts.find((o) => o.value && o.value === session.model)?.label ||
      (session.model && session.model !== 'antigravity' ? session.model : undefined);
    const currentModeLabel = modeOpts.find(
      (o) => o.value === (session.permissionMode || 'default'),
    )?.label;
    const currentThemeLabel = getChatThemeLabel(activeChatTheme, locale);

    return buildSlashCommands({
      adapterId: session.adapterId,
      locale,
      currentModelLabel,
      currentModeLabel,
      currentThemeLabel,
      isRunning: session.attention === 'running',
      isHibernated: Boolean(session.hibernated),
      canJumpTerminal: session.runtimeKind !== 'ended',
      discoveredSkills,
    });
  }, [
    session?.adapterId,
    session?.model,
    session?.permissionMode,
    session?.attention,
    session?.hibernated,
    session?.runtimeKind,
    locale,
    activeChatTheme,
    discoveredSkills,
  ]);

  const filteredSlashCommands = useMemo(() => {
    if (!slashTrigger || slashTrigger.mode !== 'commands') return [];
    return filterSlashCommands(allSlashCommands, slashTrigger.query);
  }, [allSlashCommands, slashTrigger]);

  const slashSubOptions = useMemo<SlashSubPickerOption[]>(() => {
    if (!session || !slashTrigger || slashTrigger.mode !== 'subpicker') return [];
    const q = slashTrigger.query.trim().toLowerCase();
    if (slashTrigger.subPicker === 'model') {
      return getModelOptions(session.adapterId, session.model, locale)
        .filter((o) => Boolean(o.value))
        .filter((o) => !q || o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q))
        .map((o) => ({
          value: o.value,
          label: o.label,
          active: o.value === session.model,
        }));
    }
    if (slashTrigger.subPicker === 'mode') {
      const currentMode = session.permissionMode || 'default';
      return getPermissionModeOptions(session.adapterId, locale)
        .filter((o) => !q || o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q))
        .map((o) => ({
          value: o.value,
          label: o.label,
          active: o.value === currentMode,
        }));
    }
    return CHAT_THEMES.filter((th) => {
      if (!q) return true;
      const lbl = getChatThemeLabel(th.id, locale).toLowerCase();
      return th.id.toLowerCase().includes(q) || lbl.includes(q);
    }).map((th) => ({
      value: th.id,
      label: getChatThemeLabel(th.id, locale),
      active: th.id === activeChatTheme,
      swatch: th.swatch,
    }));
  }, [session?.adapterId, session?.model, session?.permissionMode, slashTrigger, locale, activeChatTheme]);

  const slashActiveListLen =
    slashTrigger?.mode === 'subpicker' ? slashSubOptions.length : filteredSlashCommands.length;

  useEffect(() => {
    setSlashActiveIndex(0);
  }, [slashTrigger?.mode, slashTrigger?.mode === 'subpicker' ? slashTrigger.subPicker : '', slashTrigger?.query]);

  const clampedSlashIndex =
    slashActiveListLen > 0 ? Math.min(slashActiveIndex, slashActiveListLen - 1) : 0;

  const handleSelectSlashCommand = (item: SlashCommandItem) => {
    if (!session || !slashTrigger) return;
    setSlashDismissedDraft(null);

    if (item.kind === 'subpicker') {
      const res = replaceSlashTrigger(draft, slashTrigger, `/${item.name} `);
      setComposerCursor(res.nextCursor);
      applyDraftWithCursor(res.nextText, res.nextCursor);
      setSlashActiveIndex(0);
      return;
    }

    if (item.kind === 'action') {
      const res = replaceSlashTrigger(draft, slashTrigger, '');
      setComposerCursor(res.nextCursor);
      applyDraftWithCursor(res.nextText, res.nextCursor);

      if (item.actionId === 'search') {
        setSearchOpen(true);
        setSearchListExpanded(true);
        window.requestAnimationFrame(() => searchInputRef.current?.focus());
      } else if (item.actionId === 'usage') {
        setInspectorTab('usage');
        setInspectorOpen(true);
      } else if (item.actionId === 'rename') {
        setRenameValue(session.title);
        setRenaming(true);
      } else if (item.actionId === 'hibernate') {
        triggerControl({ type: 'hibernate' });
      } else if (item.actionId === 'wake') {
        triggerControl({ type: 'wake' });
      } else if (item.actionId === 'stop') {
        triggerControl({ type: 'interrupt' });
      } else if (item.actionId === 'terminal') {
        triggerControl({ type: 'jump_to_terminal' });
      }
      return;
    }

    // Built-in agent command or discovered local skill -> insert `/<name> ` ready to send or add args
    const res = replaceSlashTrigger(draft, slashTrigger, `/${item.name} `);
    setComposerCursor(res.nextCursor);
    applyDraftWithCursor(res.nextText, res.nextCursor);
  };

  const handleSelectSlashSubOption = (opt: SlashSubPickerOption) => {
    if (!session || !slashTrigger || slashTrigger.mode !== 'subpicker') return;
    const res = replaceSlashTrigger(draft, slashTrigger, '');
    setComposerCursor(res.nextCursor);
    setSlashDismissedDraft(null);
    applyDraftWithCursor(res.nextText, res.nextCursor);

    if (slashTrigger.subPicker === 'model' && opt.value) {
      triggerControl({ type: 'switch_model', model: opt.value });
    } else if (slashTrigger.subPicker === 'mode' && opt.value) {
      triggerControl({ type: 'switch_mode', mode: opt.value });
    } else if (slashTrigger.subPicker === 'theme' && opt.value) {
      onPatchSession(session.id, { chatTheme: opt.value }).catch(() => {});
    }
  };

  const handleBackToSlashCommands = () => {
    if (!slashTrigger) return;
    const res = replaceSlashTrigger(draft, slashTrigger, '/');
    setComposerCursor(res.nextCursor);
    setSlashDismissedDraft(null);
    applyDraftWithCursor(res.nextText, res.nextCursor);
  };

  const handleToggleSlashTriggerButton = () => {
    if (!session) return;
    if (slashOpen) {
      setSlashDismissedDraft(draft);
      textareaRef.current?.focus();
      return;
    }
    setVimMode('insert');
    setSlashDismissedDraft(null);
    // If draft already has a valid slash trigger (e.g. previously dismissed with Esc), just re-open it!
    const existingTrigger = parseSlashTrigger(draft, draft.length);
    if (existingTrigger) {
      setComposerCursor(draft.length);
      textareaRef.current?.focus();
      return;
    }
    const ta = textareaRef.current;
    const start = ta && document.activeElement === ta ? ta.selectionStart ?? draft.length : draft.length;
    const before = draft.slice(0, start);
    const after = draft.slice(start);
    const needsSpace = before.length > 0 && !/\s$/.test(before);
    const inserted = needsSpace ? ' /' : '/';
    const nextText = `${before}${inserted}${after}`;
    const nextPos = before.length + inserted.length;
    setComposerCursor(nextPos);
    applyDraftWithCursor(nextText, nextPos);
  };

  const handleToggleBangTriggerButton = () => {
    if (!session) return;
    setVimMode('insert');
    setSlashDismissedDraft(null);
    if (isShellMode) {
      const stripped = draft.slice(1).replace(/^\s/, '');
      setComposerCursor(stripped.length);
      applyDraftWithCursor(stripped, stripped.length);
      return;
    }
    const nextText = draft.trim().length > 0 ? `!${draft}` : '!';
    setComposerCursor(nextText.length);
    applyDraftWithCursor(nextText, nextText.length);
  };

  return (
    <div
      data-testid="conversation-pane"
      data-chat-theme={activeChatTheme}
      className="flex min-w-0 flex-1 flex-col overflow-x-hidden bg-background"
    >
      {/* Messenger Top Bar */}
      <header className="safe-top flex min-h-13 shrink-0 items-center justify-between gap-1 border-b px-2 py-1 sm:gap-2 sm:px-3">
        <div className="flex min-w-0 flex-1 items-center gap-1 sm:gap-1.5">
          <Button
            variant="ghost"
            size="icon"
            data-testid={isPhone ? 'mobile-back-to-list-btn' : 'desktop-sidebar-toggle-btn'}
            className="ai-chat-touch-target size-8 shrink-0"
            onClick={onToggleSidebar}
            title={t.toggleSidebar}
            aria-label={t.toggleSidebar}
          >
            {isPhone ? <ChevronLeft className="size-5" /> : <PanelLeft className="size-4" />}
          </Button>

          {session && (
            <>
              <Separator orientation="vertical" className="mx-1 hidden h-5 sm:block" />
              <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden sm:gap-2">
                {showChatAvatars && sessionPersona && (
                  <button
                    type="button"
                    data-testid="chat-header-avatar-btn"
                    onClick={() => setAvatarEditorOpen(true)}
                    title={`${sessionPersona.name} · ${t.avatarClickToEdit}`}
                    aria-label={t.avatarClickToEdit}
                    className="shrink-0 rounded-full transition-transform hover:scale-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <SessionAvatar
                      sessionId={session.id}
                      sessionTitle={session.title}
                      isRenamed={session.isRenamed}
                      override={session.avatar}
                      size="sm"
                      testId="chat-header-avatar"
                      title={`${sessionPersona.name} · ${t.avatarClickToEdit}`}
                    />
                  </button>
                )}
                <UnreadDot unread={session.unread} label={t.filterUnread} />
                {renaming ? (
                  <div className="flex min-w-0 flex-1 items-center gap-1">
                    <Input
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      {...compositionProps}
                      onKeyDown={(e) => {
                        if (isComposingEvent(e)) return;
                        if (e.key === 'Enter') handleSaveRename();
                        if (e.key === 'Escape') setRenaming(false);
                      }}
                      placeholder={t.renamePlaceholder}
                      className="h-7 min-w-0 flex-1 text-xs sm:w-56 sm:flex-none"
                      autoFocus
                    />
                    <Button size="sm" className="h-7 shrink-0 px-2 text-xs" onClick={handleSaveRename}>
                      {t.save}
                    </Button>
                  </div>
                ) : (
                  <div className="flex min-w-0 flex-1 flex-col justify-center sm:max-w-[260px] sm:flex-initial sm:flex-row sm:items-center sm:gap-1.5 xl:max-w-[340px]">
                    <button
                      type="button"
                      onClick={() => {
                        setRenameValue(session.title);
                        setRenaming(true);
                      }}
                      className="group flex min-w-0 items-center gap-1 rounded px-1 py-0.5 text-left hover:bg-muted"
                      title={t.rename}
                    >
                      <h1 className="truncate text-sm font-semibold leading-tight">{session.title}</h1>
                      <Pencil className="hidden size-3 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100 sm:inline" />
                    </button>
                    {/* Interactive status subtitle on phone (< sm) so mobile users can change attention state directly */}
                    <DropdownMenu modal={false}>
                      <DropdownMenuTrigger asChild>
                        <button
                          type="button"
                          data-testid="mobile-header-status-subtitle"
                          aria-label={t.overrideAttention}
                          className="inline-flex max-w-full items-center gap-1 self-start truncate rounded px-1 py-0.5 text-left text-[11px] leading-tight text-muted-foreground transition-colors hover:bg-muted active:bg-muted sm:hidden"
                        >
                          <span
                            className={cn(
                              'size-1.5 shrink-0 rounded-full',
                              session.attention === 'running'
                                ? 'animate-pulse bg-[var(--status-running)]'
                                : session.attention === 'needs_input' || session.attention === 'needs_approval'
                                  ? 'bg-[var(--status-waiting)]'
                                  : session.attention === 'error'
                                    ? 'bg-[var(--status-error)]'
                                    : 'bg-muted-foreground/60',
                            )}
                          />
                          <span className="truncate">
                            {t.attention[session.attention]}
                            {session.projectName ? ` · ${session.projectName}` : ''}
                          </span>
                          <ChevronDown className="size-2.5 shrink-0 opacity-65" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start" className="w-52">
                        {(session.attention === 'needs_input' || session.attention === 'needs_approval') && (
                          <>
                            <DropdownMenuItem
                              data-testid="mobile-status-mark-no-action"
                              onClick={() => onPatchSession(session.id, { attentionOverride: 'idle' })}
                              className="font-medium text-emerald-600 dark:text-emerald-400"
                            >
                              <CheckCircle2 className="mr-1.5 size-3.5 shrink-0" />
                              {t.markNoActionNeeded}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                          </>
                        )}
                        <DropdownMenuLabel>{t.overrideAttention}</DropdownMenuLabel>
                        <DropdownMenuGroup>
                          {ATTENTION_OPTIONS.map((st) => (
                            <DropdownMenuItem
                              key={st}
                              data-testid={`mobile-status-opt-${st}`}
                              onClick={() => onPatchSession(session.id, { attentionOverride: st })}
                            >
                              <Check
                                className={cn(
                                  'mr-1.5 size-3.5',
                                  session.attention === st ? 'opacity-100' : 'opacity-0',
                                )}
                              />
                              {t.attention[st]}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuGroup>
                        {session.attentionOverridden && (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              data-testid="mobile-status-reset-auto"
                              onClick={() => onPatchSession(session.id, { attentionOverride: null })}
                            >
                              {t.resetAutoAttention}
                            </DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                )}

                <span className="hidden min-w-0 shrink items-center gap-1 overflow-hidden whitespace-nowrap text-xs text-muted-foreground xl:inline-flex">
                  {showChatAvatars && sessionPersona && (
                    <>
                      <button
                        type="button"
                        data-testid="chat-header-persona-name"
                        onClick={() => setAvatarEditorOpen(true)}
                        title={t.avatarClickToEdit}
                        className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 font-mono text-[10px] font-medium text-foreground/80 transition-colors hover:bg-accent hover:text-foreground"
                      >
                        {sessionPersona.hasCustomName ? sessionPersona.name : `#${sessionPersona.shortId}`}
                      </button>
                      <span className="shrink-0">·</span>
                    </>
                  )}
                  <span className="truncate">{session.projectName}</span>
                  {session.gitBranch && (
                    <>
                      <span className="shrink-0">·</span>
                      <GitBranch className="size-3 shrink-0" />
                      <span className="max-w-28 truncate font-mono text-[11px]">{session.gitBranch}</span>
                    </>
                  )}
                </span>
              </div>
            </>
          )}
        </div>

        {/* Right Controls */}
        {session && (
          <div className="flex shrink-0 items-center gap-0.5 sm:gap-1.5">
            {/* Session files, mentioned PRs, issues, repos, and links popover (desktop/tablet md+; phones use the full-height slide-over Inspector drawer) */}
            <div className="hidden md:inline-flex">
              <SessionResourcesPopover
                resources={effectiveResources}
                sessionId={session.id}
                locale={locale}
                onQuoteToComposer={handleQuoteResourceToComposer}
              />
            </div>

            {/* Attention dropdown (sm+; phone shows Messenger-style status subtitle under title) */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className="hidden items-center gap-1 rounded-full focus:outline-none sm:inline-flex">
                  <AttentionBadge attention={session.attention} locale={locale} />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {(session.attention === 'needs_input' || session.attention === 'needs_approval') && (
                  <>
                    <DropdownMenuItem
                      data-testid="desktop-status-mark-no-action"
                      onClick={() => onPatchSession(session.id, { attentionOverride: 'idle' })}
                      className="font-medium text-emerald-600 dark:text-emerald-400"
                    >
                      <CheckCircle2 className="mr-1.5 size-3.5 shrink-0" />
                      {t.markNoActionNeeded}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                  </>
                )}
                <DropdownMenuLabel>{t.overrideAttention}</DropdownMenuLabel>
                <DropdownMenuGroup>
                  {ATTENTION_OPTIONS.map((st) => (
                    <DropdownMenuItem
                      key={st}
                      onClick={() => onPatchSession(session.id, { attentionOverride: st })}
                    >
                      <Check
                        className={cn(
                          'mr-1.5 size-3.5',
                          session.attention === st ? 'opacity-100' : 'opacity-0',
                        )}
                      />
                      {t.attention[st]}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
                {session.attentionOverridden && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onClick={() => onPatchSession(session.id, { attentionOverride: null })}
                    >
                      {t.resetAutoAttention}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>

            {/* Unified orthogonal Hibernation / Wake toggle button (never duplicates a static badge) */}
            {session.hibernated ? (
              <Button
                variant="outline"
                size="sm"
                data-testid="hibernate-wake-toggle"
                className="hidden h-7 gap-1.5 border-[var(--status-hibernated)]/45 bg-[var(--status-hibernated)]/10 px-2.5 text-xs font-medium text-[var(--status-hibernated)] hover:bg-[var(--status-hibernated)]/18 sm:inline-flex"
                onClick={() => triggerControl({ type: 'wake' })}
                title={t.recallSession}
              >
                <Moon className="size-3 shrink-0" />
                <span>{t.hibernatedBadge}</span>
                <span className="opacity-45">·</span>
                <RotateCcw className="size-3 shrink-0" />
                <span>{t.wake}</span>
              </Button>
            ) : session.runtimeKind !== 'ended' && session.attention !== 'running' ? (
              <Button
                variant="outline"
                size="sm"
                data-testid="hibernate-wake-toggle"
                className="hidden h-7 gap-1 px-2 text-xs sm:inline-flex"
                onClick={() => triggerControl({ type: 'hibernate' })}
                title={t.hibernateTerminal}
              >
                <Moon className="size-3.5" />
                <span>{t.hibernateTerminal}</span>
              </Button>
            ) : null}

            {/* In-session conversation search toggle (Cmd/Ctrl+F) */}
            <Button
              variant={searchOpen ? 'secondary' : 'ghost'}
              size="icon"
              className="size-8"
              data-testid="session-search-toggle"
              onClick={() => {
                setSearchOpen((prev) => {
                  const next = !prev;
                  if (next) {
                    setSearchListExpanded(true);
                    window.requestAnimationFrame(() => searchInputRef.current?.focus());
                  } else {
                    setSearchQuery('');
                    setActiveSearchTarget(null);
                  }
                  return next;
                });
              }}
              title={t.searchInSession}
              aria-label={t.searchInSession}
            >
              <Search className="size-4" />
            </Button>

            {/* Unread toggle (visible in header on lg+, also in overflow menu on phone/foldable/tablet) */}
            <Button
              variant="ghost"
              size="icon"
              className="hidden size-8 lg:inline-flex"
              onClick={() => onPatchSession(session.id, { unread: !session.unread })}
              title={session.unread ? t.markRead : t.markUnread}
            >
              {session.unread ? <MailOpen className="size-4" /> : <Mail className="size-4" />}
            </Button>

            {/* Pin toggle (visible in header on lg+, also in overflow menu on phone/foldable/tablet) */}
            <Button
              variant={session.pinned ? 'secondary' : 'ghost'}
              size="icon"
              className="hidden size-8 lg:inline-flex"
              onClick={() => onPatchSession(session.id, { pinned: !session.pinned })}
              title={session.pinned ? t.unpin : t.pin}
            >
              <Pin className="size-4" />
            </Button>

            {/* Per-conversation Chat Theme picker (FB Messenger style) */}
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  data-testid="chat-theme-trigger"
                  title={`${t.chatThemeTitle}: ${getChatThemeLabel(activeChatTheme, locale)}`}
                  aria-label={t.chatThemeTitle}
                >
                  <span
                    className="size-4 rounded-full shadow-xs ring-2 ring-border transition-transform hover:scale-110"
                    style={{ background: activeChatThemeDef.swatch }}
                  />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64 p-2" data-testid="chat-theme-menu">
                <DropdownMenuLabel className="px-1.5 pb-1.5 text-xs">
                  {t.chatThemeTitle}
                </DropdownMenuLabel>
                <div className="grid grid-cols-2 gap-1.5">
                  {CHAT_THEMES.map((theme) => {
                    const selected = activeChatTheme === theme.id;
                    return (
                      <button
                        key={theme.id}
                        type="button"
                        data-testid={`chat-theme-option-${theme.id}`}
                        onClick={() => onPatchSession(session.id, { chatTheme: theme.id })}
                        className={cn(
                          'flex items-center gap-2 rounded-lg border px-2 py-1.5 text-left text-xs transition-colors',
                          selected
                            ? 'border-primary bg-primary/12 font-medium text-foreground'
                            : 'border-border/70 bg-background/70 text-muted-foreground hover:border-foreground/25 hover:text-foreground',
                        )}
                      >
                        <span
                          className="flex size-5 shrink-0 items-center justify-center rounded-full shadow-xs ring-1 ring-black/15"
                          style={{ background: theme.swatch }}
                        >
                          {selected && <Check className="size-3 text-white" />}
                        </span>
                        <span className="truncate">{getChatThemeLabel(theme.id, locale)}</span>
                      </button>
                    );
                  })}
                </div>
                {session.chatTheme && (
                  <>
                    <DropdownMenuSeparator className="my-2" />
                    <button
                      type="button"
                      data-testid="chat-theme-use-default"
                      onClick={() => onPatchSession(session.id, { chatTheme: null })}
                      className="flex w-full items-center justify-center rounded-md px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                      {t.chatThemeUseDefault(getChatThemeLabel(effectiveDefaultChatTheme, locale))}
                    </button>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>

            {/* Jump to live terminal (sm+; available in More menu on phone) */}
            {session.runtimeKind !== 'ended' && !session.hibernated && (
              <Button
                variant="outline"
                size="sm"
                data-testid="jump-to-terminal-btn"
                className="hidden h-7 gap-1 px-2 text-xs sm:inline-flex"
                onClick={() => triggerControl({ type: 'jump_to_terminal' })}
                title={t.jumpTerminal}
              >
                <Terminal className="size-3.5" />
                <span className="hidden md:inline">{t.jumpTerminal}</span>
              </Button>
            )}

            {/* Session overflow actions menu: snooze, hibernate/wake, interrupt */}
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  data-testid="session-more-actions-btn"
                  title={locale === 'zh-TW' ? '更多操作' : locale === 'ja' ? 'その他の操作' : locale === 'ko' ? '더 보기' : 'More actions'}
                  aria-label="More session actions"
                >
                  <MoreHorizontal className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel className="flex items-center justify-between text-xs">
                  <span>{runtimeLabel}</span>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {session.id.slice(0, 8)}
                  </span>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  {(session.attention === 'needs_input' || session.attention === 'needs_approval') && (
                    <DropdownMenuItem
                      data-testid="more-mark-no-action-item"
                      onClick={() => onPatchSession(session.id, { attentionOverride: 'idle' })}
                      className="font-medium text-emerald-600 dark:text-emerald-400"
                    >
                      <CheckCircle2 className="mr-2 size-3.5 shrink-0" />
                      {t.markNoActionNeeded}
                    </DropdownMenuItem>
                  )}
                  {session.attention === 'running' && (
                    <DropdownMenuItem onClick={() => triggerControl({ type: 'interrupt' })}>
                      <Square className="mr-2 size-3.5" />
                      {t.interrupt}
                    </DropdownMenuItem>
                  )}
                  {session.runtimeKind !== 'ended' && !session.hibernated && (
                    <DropdownMenuItem
                      className="sm:hidden"
                      onClick={() => triggerControl({ type: 'jump_to_terminal' })}
                    >
                      <Terminal className="mr-2 size-3.5" />
                      {t.jumpTerminal}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem
                    className="lg:hidden"
                    onClick={() => onPatchSession(session.id, { unread: !session.unread })}
                  >
                    {session.unread ? (
                      <MailOpen className="mr-2 size-3.5" />
                    ) : (
                      <Mail className="mr-2 size-3.5" />
                    )}
                    {session.unread ? t.markRead : t.markUnread}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    className="lg:hidden"
                    onClick={() => onPatchSession(session.id, { pinned: !session.pinned })}
                  >
                    <Pin className="mr-2 size-3.5" />
                    {session.pinned ? t.unpin : t.pin}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() =>
                      onPatchSession(session.id, {
                        snoozedUntil: session.snoozed
                          ? null
                          : new Date(Date.now() + 60 * 60 * 1000).toISOString(),
                      })
                    }
                  >
                    <Clock className="mr-2 size-3.5" />
                    {session.snoozed ? t.unsnooze : t.snooze}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() =>
                      triggerControl({ type: session.hibernated ? 'wake' : 'hibernate' })
                    }
                  >
                    {session.hibernated ? (
                      <Sun className="mr-2 size-3.5" />
                    ) : (
                      <Moon className="mr-2 size-3.5" />
                    )}
                    {session.hibernated ? t.wake : t.hibernate}
                  </DropdownMenuItem>
                </DropdownMenuGroup>
                {/* Mobile attention status override section inside overflow menu */}
                <DropdownMenuSeparator className="sm:hidden" />
                <DropdownMenuLabel className="sm:hidden text-[11px] font-medium text-muted-foreground">
                  {t.overrideAttention}
                </DropdownMenuLabel>
                <DropdownMenuGroup className="sm:hidden">
                  {ATTENTION_OPTIONS.map((st) => (
                    <DropdownMenuItem
                      key={st}
                      data-testid={`more-status-opt-${st}`}
                      onClick={() => onPatchSession(session.id, { attentionOverride: st })}
                    >
                      <Check
                        className={cn(
                          'mr-2 size-3.5',
                          session.attention === st ? 'opacity-100' : 'opacity-0',
                        )}
                      />
                      {t.attention[st]}
                    </DropdownMenuItem>
                  ))}
                  {session.attentionOverridden && (
                    <DropdownMenuItem
                      data-testid="more-status-reset-auto"
                      onClick={() => onPatchSession(session.id, { attentionOverride: null })}
                    >
                      <RotateCcw className="mr-2 size-3.5" />
                      {t.resetAutoAttention}
                    </DropdownMenuItem>
                  )}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>

            {/* Right inspector toggle (Files & Links / Usage / Pinned) with subtle count badge on < md */}
            <Button
              variant={inspectorOpen ? 'secondary' : 'ghost'}
              size="icon"
              className="relative size-8"
              data-testid="inspector-toggle-btn"
              onClick={() => setInspectorOpen((v) => !v)}
              title={`${t.resourcesTab} / ${t.sessionUsage} / ${t.pinnedMessages}`}
              aria-label="Toggle session details"
            >
              <BarChart3 className="size-4" />
              {(effectiveResources?.totalCount || 0) > 0 && (
                <span
                  data-testid="inspector-resource-count-badge"
                  className="pointer-events-none absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-semibold leading-none text-primary-foreground md:hidden"
                >
                  {effectiveResources!.totalCount > 99 ? '99+' : effectiveResources!.totalCount}
                </span>
              )}
            </Button>
          </div>
        )}
      </header>

      {/* Main Content */}
      {!session ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
          <p className="max-w-sm text-sm text-muted-foreground">
            {loading ? '…' : t.selectSessionPrompt}
          </p>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          {/* Conversation Column (click-to-read + full-pane drag-and-drop file upload) */}
          <div
            data-testid="conversation-body"
            onMouseDown={handleExplicitReadClick}
            className="relative flex min-w-0 flex-1 flex-col overflow-x-hidden"
            onDragEnter={(e) => {
              if (!isFileDrag(e.dataTransfer)) return;
              e.preventDefault();
              dragDepthRef.current += 1;
              setDragActive(true);
            }}
            onDragOver={(e) => {
              if (!isFileDrag(e.dataTransfer)) return;
              e.preventDefault();
              if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
            }}
            onDragLeave={(e) => {
              if (!isFileDrag(e.dataTransfer)) return;
              e.preventDefault();
              dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
              if (dragDepthRef.current === 0) setDragActive(false);
            }}
            onDrop={(e) => {
              if (!isFileDrag(e.dataTransfer)) return;
              e.preventDefault();
              e.stopPropagation();
              dragDepthRef.current = 0;
              setDragActive(false);
              if (handledDropsRef.current.has(e.nativeEvent)) return;
              handledDropsRef.current.add(e.nativeEvent);
              const files = extractDroppedFiles(e.dataTransfer);
              if (files.length > 0) handleFiles(files);
            }}
          >
            {dragActive && (
              <div
                data-testid="dropzone-overlay"
                className="pointer-events-none absolute inset-3 z-30 flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-primary bg-background/90 backdrop-blur-xs"
              >
                <div className="flex size-12 items-center justify-center rounded-full bg-primary/12 text-primary">
                  <Upload className="size-6" />
                </div>
                <p className="text-sm font-semibold text-foreground">{t.dropFilesHint}</p>
                <p className="text-xs text-muted-foreground">{t.dropFilesSub}</p>
              </div>
            )}
            {searchOpen && (
              <SessionSearchPanel
                query={searchQuery}
                role={searchRole}
                includeThinking={searchIncludeThinking}
                results={searchResults}
                totalCount={searchTotalCount}
                hasMoreServer={useServerSearch && serverSearchHasMore}
                loading={useServerSearch && serverSearchLoading}
                activeResultId={activeSearchTarget?.id || null}
                listExpanded={searchListExpanded}
                locale={locale}
                inputRef={searchInputRef}
                onQueryChange={(q) => {
                  setSearchQuery(q);
                  setSearchListExpanded(true);
                }}
                onRoleChange={(r) => {
                  setSearchRole(r);
                  setSearchListExpanded(true);
                }}
                onIncludeThinkingChange={(next) => {
                  setSearchIncludeThinking(next);
                  setSearchListExpanded(true);
                }}
                onToggleListExpanded={() => setSearchListExpanded((v) => !v)}
                onLoadMoreServer={handleLoadMoreServerSearch}
                onSelectResult={handleSelectSearchResult}
                onClose={() => {
                  setSearchOpen(false);
                  setSearchQuery('');
                  setActiveSearchTarget(null);
                }}
              />
            )}

            {session.unread && (
              <button
                type="button"
                data-testid="unread-click-banner"
                onClick={handleExplicitReadClick}
                className="flex items-center justify-center gap-2 border-b bg-primary/8 px-4 py-1.5 text-xs font-medium text-primary transition-colors hover:bg-primary/14"
              >
                <span className="size-2 rounded-full bg-primary" aria-hidden="true" />
                <span>{t.clickToMarkReadHint}</span>
              </button>
            )}

            {/* Message Stream — full-width Messenger lane with incremental loading & rendering */}
            <div
              ref={messageScrollRef}
              data-testid="message-scroll-container"
              onScroll={handleMessageListScroll}
              className="chat-themed-canvas flex-1 overflow-x-hidden overflow-y-auto overscroll-x-none px-3 py-3 transition-colors duration-200 sm:px-5 sm:py-4"
            >
              <div className="flex w-full min-w-0 flex-col gap-3">
                {totalHiddenOlder > 0 && (
                  <div ref={topSentinelRef} className="flex items-center justify-center py-1">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      data-testid="load-older-messages-btn"
                      disabled={loadingOlder}
                      onClick={handleRevealOlder}
                      className="h-7 gap-1.5 rounded-full text-[11px] text-muted-foreground hover:text-foreground"
                    >
                      {loadingOlder && <Loader2 className="size-3 animate-spin" />}
                      <span>
                        {loadingOlder
                          ? t.loadingOlderMessages
                          : t.loadOlderMessages(totalHiddenOlder)}
                      </span>
                    </Button>
                  </div>
                )}

                {timelineItems.map((timelineItem) => {
                  if (timelineItem.kind === 'shell') {
                    const run = timelineItem.run;
                    return (
                      <ShellRunCard
                        key={`shell-${run.id}`}
                        run={run}
                        locale={locale}
                        onCancel={(runId) => {
                          (onCancelShellRun
                            ? onCancelShellRun(session.id, runId)
                            : api.cancelShellRun(session.id, runId)
                          ).catch((err) =>
                            setActionNotice(err instanceof Error ? err.message : String(err)),
                          );
                        }}
                        onRerun={(command) => {
                          executeShellCommand(command, { clearComposer: false });
                        }}
                        onQuoteToAi={handleQuoteShellRun}
                        onDelete={(runId) => {
                          (onDeleteShellRun
                            ? onDeleteShellRun(session.id, runId)
                            : api.deleteShellRun(session.id, runId)
                          ).catch((err) =>
                            setActionNotice(err instanceof Error ? err.message : String(err)),
                          );
                        }}
                      />
                    );
                  }

                  const entry = timelineItem.item;
                  const entryIdx = timelineItem.streamIdx;
                  // Consecutive thinking / tool-only messages collapse into ONE subtle disclosure row (no timestamp clutter)
                  if (entry.kind === 'trace_group') {
                    const toolCount = entry.blocks.filter(
                      (b) => b.type === 'tool_use' || b.type === 'tool_result',
                    ).length;
                    const thinkingCount = entry.blocks.filter((b) => b.type === 'thinking').length;
                    const summaryLabel =
                      locale === 'zh-TW'
                        ? `已收折 ${entry.blocks.length} 項思考／工具步驟${toolCount > 0 ? `（${toolCount} 工具${thinkingCount > 0 ? `、${thinkingCount} 思考` : ''}）` : ''}`
                        : `${entry.blocks.length} thinking / tool step${entry.blocks.length === 1 ? '' : 's'} collapsed`;

                    const isTraceActiveMatch =
                      activeSearchTarget?.kind === 'trace_group' &&
                      activeSearchTarget.id === entry.id;
                    const isTraceMatch = matchedIdSet.has(entry.id);

                    return (
                      <div key={entry.id} id={`trace-${entry.id}`} className="flex w-full min-w-0 items-start">
                        <Collapsible
                          defaultOpen={isTraceActiveMatch}
                          open={isTraceActiveMatch ? true : undefined}
                          className={cn(
                            'min-w-0 max-w-full rounded-xl sm:max-w-[min(82%,72ch)]',
                            isTraceActiveMatch
                              ? 'ring-2 ring-primary ring-offset-2'
                              : isTraceMatch && 'ring-1 ring-primary/45',
                          )}
                        >
                          <CollapsibleTrigger className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/70 bg-muted/40 px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
                            <Wrench className="size-3 shrink-0" />
                            <span className="truncate">{summaryLabel}</span>
                            <ChevronDown className="size-3 shrink-0" />
                          </CollapsibleTrigger>
                          <CollapsibleContent className="mt-1.5 flex min-w-0 max-w-full flex-col gap-1.5 overflow-hidden rounded-xl border bg-card/80 p-2.5">
                            {entry.blocks.map((b, idx) => (
                              <TraceBlockRow key={`${entry.id}-b-${idx}`} block={b} />
                            ))}
                          </CollapsibleContent>
                        </Collapsible>
                      </div>
                    );
                  }

                  const msg = entry.message;
                  const isUser = msg.side === 'right';
                  const prevEntry = entryIdx > 0 ? visibleStream[entryIdx - 1] : null;
                  const prevWasAssistantMsg =
                    prevEntry && prevEntry.kind === 'message' && prevEntry.message.side !== 'right';
                  const isPinned = session.pinnedMessageIds.includes(msg.id);
                  const isActiveSearchMatch =
                    activeSearchTarget !== null &&
                    activeSearchTarget.kind !== 'trace_group' &&
                    activeSearchTarget.id === msg.id;
                  const isSearchMatch = matchedIdSet.has(msg.id);
                  const isHighlighted = highlightMessageId === msg.id || isActiveSearchMatch;
                  const toolBlocks = msg.blocks.filter(
                    (b) => b.type === 'tool_use' || b.type === 'tool_result' || b.type === 'thinking',
                  );

                  const hasLeftAvatar = !isUser && showChatAvatars && Boolean(sessionPersona);
                  const bubbleNode = (
                    <div
                      className={cn(
                        'relative min-w-0 overflow-hidden rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed',
                        hasLeftAvatar
                          ? 'max-w-[min(calc(100%-2.5rem),72ch)] sm:max-w-[min(82%,72ch)]'
                          : 'max-w-[min(88%,72ch)] sm:max-w-[min(82%,72ch)]',
                        isUser
                          ? 'chat-user-bubble rounded-br-sm'
                          : msg.isError
                            ? 'rounded-bl-sm border border-destructive/30 bg-destructive/10 text-destructive shadow-2xs'
                            : 'chat-ai-bubble rounded-bl-sm border text-card-foreground shadow-2xs',
                        isHighlighted
                          ? 'ring-2 ring-primary ring-offset-2'
                          : isSearchMatch && 'ring-1 ring-primary/45',
                      )}
                    >
                      {msg.text && (
                        <RichMessageContent
                          text={msg.text}
                          variant={isUser ? 'user' : 'assistant'}
                          locale={locale}
                          githubRepo={session.githubRepo}
                        />
                      )}

                      {toolBlocks.length > 0 && (
                        <Collapsible className={cn(msg.text && 'mt-2')}>
                          <CollapsibleTrigger className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium opacity-75 hover:bg-muted/50 hover:opacity-100">
                            <Wrench className="size-3" />
                            <span>
                              {toolBlocks.length}{' '}
                              {locale === 'zh-TW' ? '項工具／思考紀錄' : 'tool/trace step(s)'}
                            </span>
                            <ChevronDown className="size-3" />
                          </CollapsibleTrigger>
                          <CollapsibleContent className="mt-1.5 flex flex-col gap-1.5">
                            {toolBlocks.map((b, idx) => (
                              <TraceBlockRow key={`${msg.id}-b-${idx}`} block={b} />
                            ))}
                          </CollapsibleContent>
                        </Collapsible>
                      )}
                    </div>
                  );

                  return (
                    <div
                      key={msg.id}
                      id={`msg-${msg.id}`}
                      className={cn(
                        'group flex w-full min-w-0 flex-col gap-1',
                        isUser ? 'items-end' : 'items-start',
                      )}
                    >
                      {!isUser && showChatAvatars && sessionPersona && !prevWasAssistantMsg && (
                        <button
                          type="button"
                          data-testid={`chat-msg-persona-${msg.id}`}
                          onClick={() => setAvatarEditorOpen(true)}
                          title={t.avatarClickToEdit}
                          className="pl-9 text-left text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
                        >
                          {sessionPersona.name}
                        </button>
                      )}

                      {!isUser && showChatAvatars && sessionPersona ? (
                        <div className="flex w-full min-w-0 items-end gap-2">
                          <button
                            type="button"
                            onClick={() => setAvatarEditorOpen(true)}
                            title={`${sessionPersona.name} · ${t.avatarClickToEdit}`}
                            aria-label={t.avatarClickToEdit}
                            className="shrink-0 rounded-full transition-transform hover:scale-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                          >
                            <SessionAvatar
                              sessionId={session.id}
                              sessionTitle={session.title}
                              isRenamed={session.isRenamed}
                              override={session.avatar}
                              size="sm"
                              testId={`chat-msg-avatar-${msg.id}`}
                              title={sessionPersona.name}
                            />
                          </button>
                          {bubbleNode}
                        </div>
                      ) : (
                        bubbleNode
                      )}

                      {/* Timestamp + quick quote/pin actions on actual conversational messages */}
                      <div
                        className={cn(
                          'flex items-center gap-2 px-1 text-[11px] text-muted-foreground tabular-nums',
                          isUser ? 'flex-row-reverse' : 'flex-row',
                          !isUser && showChatAvatars && 'pl-9',
                        )}
                      >
                        <span>{formatRelativeTime(msg.timestamp, locale)}</span>
                        {msg.model && <span className="font-mono text-[10px]">{msg.model}</span>}
                        {isPinned && <Pin className="size-3 text-primary" />}
                        <button
                          type="button"
                          onClick={() => handleQuote(msg)}
                          className="opacity-0 transition-opacity hover:text-foreground group-hover:opacity-100"
                          title={t.quote}
                        >
                          <Quote className="size-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onPatchSession(session.id, { togglePinMessageId: msg.id })
                          }
                          className="opacity-0 transition-opacity hover:text-foreground group-hover:opacity-100"
                          title={isPinned ? t.unpinMessage : t.pinMessage}
                        >
                          <Pin className="size-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}

                {/* Live real-time CLI-style AI thinking / tool actions / steps feed (chronologically BEFORE queued next-turn messages) */}
                {(session.attention === 'running' || sending) && (
                  showChatAvatars && sessionPersona ? (
                    <div className="flex items-start gap-2">
                      <button
                        type="button"
                        onClick={() => setAvatarEditorOpen(true)}
                        title={`${sessionPersona.name} · ${t.avatarClickToEdit}`}
                        className="mt-1 shrink-0 rounded-full transition-transform hover:scale-105"
                      >
                        <SessionAvatar
                          sessionId={session.id}
                          override={session.avatar}
                          size="sm"
                          title={sessionPersona.name}
                        />
                      </button>
                      <div className="min-w-0 flex-1">
                        <LiveActivityFeed liveActivity={session.liveActivity} locale={locale} />
                      </div>
                    </div>
                  ) : (
                    <LiveActivityFeed liveActivity={session.liveActivity} locale={locale} />
                  )
                )}

                {/* Bulk clear failed messages when >= 2 failed items exist */}
                {session.queue.filter((q) => q.delivery === 'failed').length >= 2 &&
                  onClearFailedQueue && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        data-testid="clear-all-failed-btn"
                        onClick={() => onClearFailedQueue(session.id).catch(() => {})}
                        className="inline-flex items-center gap-1 rounded-full border border-destructive/30 bg-destructive/10 px-2.5 py-1 text-[11px] font-medium text-destructive transition-colors hover:bg-destructive/15"
                      >
                        <Trash2 className="size-3" />
                        <span>
                          {t.clearAllFailed(
                            session.queue.filter((q) => q.delivery === 'failed').length,
                          )}
                        </span>
                      </button>
                    </div>
                  )}

                {/* Outbound Queued / Sending / Delivered / AI Read / Failed messages appear immediately on the right.
                    Deduplicate delivered/read_by_ai bubbles once the user message appears in the synced transcript
                    OR once an assistant reply has already landed after this message! */}
                {(() => {
                  const latestAssistantReplyMs = session.messages.reduce((maxMs, m) => {
                    if (m.role !== 'assistant' || !m.text?.trim() || !m.timestamp) return maxMs;
                    const ts = new Date(m.timestamp).getTime();
                    return Number.isFinite(ts) && ts > maxMs ? ts : maxMs;
                  }, 0);
                  const normText = (s: string) =>
                    s
                      .replace(/\[Attachment:[^\]]+\]/g, '')
                      .replace(/\s+/g, ' ')
                      .trim();
                  return session.queue.filter((q) => {
                    if (q.delivery !== 'delivered' && q.delivery !== 'read_by_ai') return true;
                    const qCreatedMs = q.createdAt ? new Date(q.createdAt).getTime() : 0;
                    // If the AI already sent a reply AFTER this outbound message, never leave a stale bubble below it
                    if (qCreatedMs && latestAssistantReplyMs > qCreatedMs + 1000) return false;
                    const qRaw = q.text.trim();
                    const qClean = normText(qRaw);
                    const qFirstLine =
                      qRaw
                        .split('\n')
                        .map((l) => l.trim())
                        .find((l) => l && !l.startsWith('[Attachment:')) || '';
                    const alreadyInTranscript = session.messages.some((m) => {
                      if (m.role !== 'user' && m.side !== 'right') return false;
                      if (qCreatedMs && m.timestamp) {
                        const mTs = new Date(m.timestamp).getTime();
                        if (Number.isFinite(mTs) && mTs < qCreatedMs - 30_000) return false;
                      }
                      const mRaw = m.text.trim();
                      if (mRaw === qRaw) return true;
                      const mClean = normText(mRaw);
                      if (qClean && mClean && (mClean === qClean || mClean.includes(qClean))) return true;
                      if (qFirstLine.length >= 4 && mRaw.includes(qFirstLine)) return true;
                      return false;
                    });
                    return !alreadyInTranscript;
                  });
                })().map((q) => {
                  const explicitAtts = Array.isArray(q.payload?.attachments)
                    ? (q.payload.attachments as UploadedAttachment[])
                    : null;
                  const canManage = q.delivery === 'queued' || q.delivery === 'failed';
                  const isEditing = editingQueueId === q.id;
                  const isBusy = busyQueueId === q.id;

                  const startEditQueue = async () => {
                    const parsed = parseMessageAttachments(q.text, explicitAtts);
                    const suffixLines = parsed.attachments.map((a) => `[Attachment: ${a.localPath}]`);
                    const wasManuallyPaused = Boolean(q.paused && q.pausedReason !== 'editing');
                    editingQueueWasPausedRef.current = wasManuallyPaused;
                    setEditingQueueId(q.id);
                    setEditingQueueText(parsed.cleanText);
                    setEditingQueueSuffix(suffixLines.join('\n'));
                    // Immediately detach queued item from auto-drain so it can NEVER fire while editing
                    if (q.delivery === 'queued' && !q.paused && onPatchQueueItem) {
                      try {
                        await onPatchQueueItem(session.id, q.id, {
                          paused: true,
                          pausedReason: 'editing',
                        });
                      } catch (err) {
                        setEditingQueueId(null);
                        setActionNotice(err instanceof Error ? err.message : String(err));
                      }
                    }
                  };

                  const cancelEditQueue = async () => {
                    setEditingQueueId(null);
                    if (
                      q.delivery === 'queued' &&
                      !editingQueueWasPausedRef.current &&
                      onPatchQueueItem
                    ) {
                      try {
                        await onPatchQueueItem(session.id, q.id, { paused: false });
                      } catch {
                        // ignore if already removed/sent
                      }
                    }
                  };

                  const saveEditQueue = async (retryAfter = false) => {
                    if (!onPatchQueueItem) return;
                    const combined = [editingQueueText.trim(), editingQueueSuffix]
                      .filter(Boolean)
                      .join('\n');
                    if (!combined) return;
                    setBusyQueueId(q.id);
                    try {
                      const resumeAfterSave =
                        q.delivery === 'queued' && !editingQueueWasPausedRef.current;
                      await onPatchQueueItem(session.id, q.id, {
                        text: combined,
                        ...(resumeAfterSave ? { paused: false } : {}),
                        ...(retryAfter ? { retry: true } : {}),
                      });
                      setEditingQueueId(null);
                    } catch (err) {
                      setActionNotice(err instanceof Error ? err.message : String(err));
                    } finally {
                      setBusyQueueId(null);
                    }
                  };

                  const handleTogglePauseQueue = async () => {
                    if (!onPatchQueueItem || q.delivery !== 'queued') return;
                    setBusyQueueId(q.id);
                    try {
                      await onPatchQueueItem(session.id, q.id, {
                        paused: !q.paused,
                        pausedReason: !q.paused ? 'manual' : null,
                      });
                    } catch (err) {
                      setActionNotice(err instanceof Error ? err.message : String(err));
                    } finally {
                      setBusyQueueId(null);
                    }
                  };

                  const handleDeleteQueue = async () => {
                    if (!onDeleteQueueItem) return;
                    setBusyQueueId(q.id);
                    try {
                      await onDeleteQueueItem(session.id, q.id);
                      if (editingQueueId === q.id) setEditingQueueId(null);
                    } catch (err) {
                      setActionNotice(err instanceof Error ? err.message : String(err));
                    } finally {
                      setBusyQueueId(null);
                    }
                  };

                  const handleRetryQueue = async () => {
                    if (!onPatchQueueItem) return;
                    setBusyQueueId(q.id);
                    try {
                      await onPatchQueueItem(session.id, q.id, { retry: true });
                    } catch (err) {
                      setActionNotice(err instanceof Error ? err.message : String(err));
                    } finally {
                      setBusyQueueId(null);
                    }
                  };

                  return (
                    <div
                      key={q.id}
                      data-testid={`queue-item-${q.id}`}
                      className="flex w-full min-w-0 flex-col items-end gap-1"
                    >
                      <div className="chat-user-bubble min-w-0 max-w-[min(88%,72ch)] overflow-hidden rounded-2xl rounded-br-sm px-3.5 py-2.5 text-sm leading-relaxed shadow-2xs sm:max-w-[min(82%,72ch)]">
                        {isEditing ? (
                          <div className="flex w-full min-w-0 flex-col gap-2 sm:min-w-64">
                            {q.delivery === 'queued' && (
                              <div
                                data-testid="queue-editing-paused-hint"
                                className="inline-flex items-center gap-1.5 rounded-md bg-black/20 px-2 py-1 text-[11px] font-medium text-white/95"
                              >
                                <Pause className="size-3 shrink-0" />
                                <span>{t.editingDetachedHint}</span>
                              </div>
                            )}
                            <Textarea
                              value={editingQueueText}
                              onChange={(e) => setEditingQueueText(e.target.value)}
                              {...compositionProps}
                              onKeyDown={(e) => {
                                if (isComposingEvent(e)) return;
                                if (e.key === 'Escape') {
                                  e.stopPropagation();
                                  cancelEditQueue();
                                } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                                  e.preventDefault();
                                  saveEditQueue(false);
                                }
                              }}
                              rows={3}
                              className="min-h-[68px] resize-none bg-background text-sm text-foreground"
                              autoFocus
                            />
                            <div className="flex items-center justify-end gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                className="h-7 px-2.5 text-xs"
                                onClick={cancelEditQueue}
                                disabled={isBusy}
                              >
                                {t.cancel}
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 bg-background px-2.5 text-xs text-foreground hover:bg-accent"
                                onClick={() => saveEditQueue(false)}
                                disabled={isBusy || (!editingQueueText.trim() && !editingQueueSuffix)}
                              >
                                {q.delivery === 'queued' && !editingQueueWasPausedRef.current
                                  ? t.saveAndResume
                                  : t.save}
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <RichMessageContent
                            text={q.text}
                            variant="user"
                            locale={locale}
                            githubRepo={session.githubRepo}
                            explicitAttachments={explicitAtts}
                          />
                        )}
                        <div className="mt-1.5 flex flex-wrap items-center justify-end gap-2">
                          <DeliveryBadge delivery={q.delivery} locale={locale} error={q.error} />
                          {q.delivery === 'queued' && q.paused && (
                            <span
                              data-testid={`queue-paused-badge-${q.id}`}
                              className="inline-flex items-center gap-1 rounded-full bg-black/25 px-2 py-0.5 text-[10px] font-semibold text-white"
                            >
                              <Pause className="size-2.5" />
                              <span>
                                {q.pausedReason === 'editing'
                                  ? t.pausedEditingBadge
                                  : t.pausedQueuedBadge}
                              </span>
                            </span>
                          )}
                          {canManage && !isEditing && (
                            <div className="flex flex-wrap items-center gap-1">
                              {q.delivery === 'queued' && onPatchQueueItem && (
                                <button
                                  type="button"
                                  data-testid={
                                    q.paused ? `queue-resume-${q.id}` : `queue-pause-${q.id}`
                                  }
                                  onClick={handleTogglePauseQueue}
                                  disabled={isBusy}
                                  className="inline-flex items-center gap-1 rounded-full border border-white/20 bg-white/15 px-2 py-0.5 text-[11px] font-medium text-white transition-colors hover:bg-white/25"
                                >
                                  {q.paused ? (
                                    <Play className="size-2.5" />
                                  ) : (
                                    <Pause className="size-2.5" />
                                  )}
                                  <span>{q.paused ? t.resumeQueued : t.pauseQueued}</span>
                                </button>
                              )}
                              {onPatchQueueItem && (
                                <button
                                  type="button"
                                  data-testid={`queue-edit-${q.id}`}
                                  onClick={startEditQueue}
                                  disabled={isBusy}
                                  className="inline-flex items-center gap-1 rounded-full border border-white/20 bg-white/15 px-2 py-0.5 text-[11px] font-medium text-white transition-colors hover:bg-white/25"
                                >
                                  <Pencil className="size-2.5" />
                                  <span>{t.editQueued}</span>
                                </button>
                              )}
                              {q.delivery === 'failed' && onPatchQueueItem && (
                                <button
                                  type="button"
                                  data-testid={`queue-retry-${q.id}`}
                                  onClick={handleRetryQueue}
                                  disabled={isBusy}
                                  className="inline-flex items-center gap-1 rounded-full border border-white/20 bg-white/15 px-2 py-0.5 text-[11px] font-medium text-white transition-colors hover:bg-white/25"
                                >
                                  <RotateCcw className="size-2.5" />
                                  <span>{t.retryFailed}</span>
                                </button>
                              )}
                              {onDeleteQueueItem && (
                                <button
                                  type="button"
                                  data-testid={`queue-delete-${q.id}`}
                                  onClick={handleDeleteQueue}
                                  disabled={isBusy}
                                  className="inline-flex items-center gap-1 rounded-full border border-white/20 bg-white/15 px-2 py-0.5 text-[11px] font-medium text-white transition-colors hover:bg-white/25"
                                >
                                  {q.delivery === 'failed' ? (
                                    <X className="size-2.5" />
                                  ) : (
                                    <Trash2 className="size-2.5" />
                                  )}
                                  <span>
                                    {q.delivery === 'failed' ? t.dismissFailed : t.cancelQueued}
                                  </span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                      {q.error && (
                        <div className="max-w-[min(82%,72ch)] text-[11px] text-destructive">{q.error}</div>
                      )}
                    </div>
                  );
                })}

                {/* Instant optimistic outbound bubbles (appear the millisecond user presses Enter!) */}
                {optimisticMessages
                  .filter((opt) => {
                    const optText = opt.text.trim();
                    const inQueue = session.queue.some((q) => q.text.trim() === optText);
                    if (inQueue) return false;
                    const optMs = new Date(opt.createdAt).getTime();
                    const inTranscript = session.messages.some(
                      (m) =>
                        (m.role === 'user' || m.side === 'right') &&
                        m.text.trim() === optText &&
                        (!m.timestamp || new Date(m.timestamp).getTime() >= optMs - 15_000),
                    );
                    return !inTranscript;
                  })
                  .map((opt) => (
                    <div
                      key={opt.id}
                      data-testid={`optimistic-msg-${opt.id}`}
                      className="flex w-full min-w-0 flex-col items-end gap-1"
                    >
                      <div className="chat-user-bubble min-w-0 max-w-[min(88%,72ch)] overflow-hidden rounded-2xl rounded-br-sm px-3.5 py-2.5 text-sm leading-relaxed shadow-2xs sm:max-w-[min(82%,72ch)]">
                        <RichMessageContent
                          text={opt.text}
                          variant="user"
                          locale={locale}
                          githubRepo={session.githubRepo}
                          explicitAttachments={opt.attachments.length > 0 ? opt.attachments : null}
                        />
                        <div className="mt-1.5 flex items-center justify-end gap-1.5">
                          <DeliveryBadge delivery="sending" locale={locale} />
                        </div>
                      </div>
                    </div>
                  ))}
                <div ref={endRef} />
              </div>
            </div>

            {/* Floating "New messages" pill when user is scrolled up and new replies arrive */}
            {unseenNewCount > 0 && (
              <div className="pointer-events-none relative z-20 flex h-0 justify-center">
                  <button
                    type="button"
                    data-testid="new-messages-pill"
                    onClick={handleJumpToLatest}
                    className="chat-accent-btn pointer-events-auto -translate-y-11 inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium shadow-lg ring-1 ring-black/10 transition-transform hover:scale-[1.02] active:scale-[0.98]"
                  >
                  <ArrowDown className="size-3.5" />
                  <span className="tabular-nums">{t.newMessagesBelow(unseenNewCount)}</span>
                </button>
              </div>
            )}

            {/* Interactive Pending Prompt Bar (AskUserQuestion multiple-choice OR Tool Approval) */}
            {session.pendingPrompt && (
              <div className="border-t bg-muted/40 px-5 py-3">
                <div className="flex w-full flex-col gap-2">
                  {session.pendingPrompt.kind === 'choice' &&
                    session.pendingPrompt.questions?.map((q, qi) => (
                      <div key={`pq-${qi}`} className="flex flex-col gap-2">
                        <div className="text-xs font-semibold text-foreground">{q.question}</div>
                        <div className="flex flex-wrap gap-2">
                          {q.options.map((opt) => (
                            <Button
                              key={opt.index}
                              size="sm"
                              variant="outline"
                              className="h-auto flex-col items-start gap-0.5 bg-background px-3 py-2 text-left"
                              onClick={() =>
                                onSendMessage(session.id, {
                                  text: `${opt.index}. ${opt.label}`,
                                  kind: 'choice',
                                  payload: { optionIndex: opt.index, label: opt.label },
                                })
                              }
                            >
                              <span className="text-xs font-medium">
                                {opt.index}. {opt.label}
                              </span>
                              {opt.description && (
                                <span className="text-[11px] font-normal text-muted-foreground">
                                  {opt.description}
                                </span>
                              )}
                            </Button>
                          ))}
                        </div>
                      </div>
                    ))}

                  {session.pendingPrompt.kind === 'approval' && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex-1 text-xs">
                        <span className="font-semibold text-[var(--status-approval)]">
                          {t.attention.needs_approval}:
                        </span>{' '}
                        <code className="rounded bg-background px-1.5 py-0.5 font-mono text-[11px]">
                          {session.pendingPrompt.toolName}
                        </code>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            onSendMessage(session.id, { text: 'Deny', kind: 'deny' })
                          }
                        >
                          {t.deny}
                        </Button>
                        <Button
                          size="sm"
                          onClick={() =>
                            onSendMessage(session.id, { text: 'Approve', kind: 'approve' })
                          }
                        >
                          {t.approve}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Action error/notice bar */}
            {actionNotice && (
              <div className="border-t bg-destructive/10 px-5 py-2 text-xs text-destructive">
                <div className="flex w-full items-center justify-between gap-2">
                  <span>{actionNotice}</span>
                  <button type="button" onClick={() => setActionNotice(null)}>
                    <X className="size-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Composer — full-width Messenger bar (safe-bottom flush on phone!) */}
            <div className="safe-bottom relative border-t bg-background px-2.5 pt-2 pb-2 sm:px-5 sm:py-3">
              {slashOpen && slashTrigger && (
                <SlashCommandPopover
                  mode={slashTrigger.mode}
                  subPicker={slashTrigger.mode === 'subpicker' ? slashTrigger.subPicker : null}
                  query={slashTrigger.query}
                  commands={filteredSlashCommands}
                  subOptions={slashSubOptions}
                  activeIndex={clampedSlashIndex}
                  locale={locale}
                  onHoverIndex={setSlashActiveIndex}
                  onSelectCommand={handleSelectSlashCommand}
                  onSelectSubOption={handleSelectSlashSubOption}
                  onBackToCommands={handleBackToSlashCommands}
                  onClose={() => setSlashDismissedDraft(draft)}
                />
              )}
              <div className="flex w-full flex-col gap-1.5 sm:gap-2">
                {isShellMode && (
                  <div
                    data-testid="shell-mode-banner"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--status-waiting)]/40 bg-[var(--status-waiting)]/8 px-2.5 py-1.5 text-xs"
                  >
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                      <span className="inline-flex shrink-0 items-center gap-1 rounded bg-[var(--status-waiting)]/18 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--status-waiting)]">
                        <Terminal className="size-3" />
                        <span>{t.shellModeLabel}</span>
                      </span>
                      <span
                        className="max-w-[220px] truncate font-mono text-[11px] text-foreground/85 sm:max-w-[340px]"
                        title={session.projectPath}
                      >
                        {session.projectPath}
                      </span>
                      <span className="hidden text-[11px] text-muted-foreground sm:inline">
                        · {t.shellModeHint}
                      </span>
                    </div>
                    <button
                      type="button"
                      data-testid="shell-mode-exit-btn"
                      onClick={handleToggleBangTriggerButton}
                      aria-label={t.cancel}
                      className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-background/60 hover:text-foreground"
                    >
                      <X className="size-3.5" />
                    </button>
                    {!bangCommand.command && recentShellCommands.length > 0 && (
                      <div className="flex w-full flex-wrap items-center gap-1 pt-0.5">
                        {recentShellCommands.map((cmd) => (
                          <button
                            key={cmd}
                            type="button"
                            onClick={() => {
                              const next = `!${cmd}`;
                              setComposerCursor(next.length);
                              applyDraftWithCursor(next, next.length);
                            }}
                            className="max-w-full truncate rounded border border-border/70 bg-background/80 px-1.5 py-0.5 font-mono text-[10px] text-foreground/85 transition-colors hover:border-[var(--status-waiting)]/60 hover:text-foreground"
                          >
                            $ {cmd}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {quotedMessage && (
                  <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/50 px-2.5 py-1.5 text-xs">
                    <div className="min-w-0 flex-1 truncate text-muted-foreground">
                      <span className="font-medium text-foreground">{t.quoting}: </span>
                      {quotedMessage.text.slice(0, 100)}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setQuoteId(null);
                        persistDraft(session.id, draft, null);
                      }}
                      className="text-muted-foreground hover:text-foreground"
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                )}

                {attachments.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    {attachments.map((att) => (
                      <div
                        key={att.id}
                        className="group flex max-w-64 items-center gap-2 rounded-lg border bg-muted/40 p-1.5 pr-2 text-xs"
                      >
                        {att.isImage ? (
                          <img
                            src={api.resolveUploadUrl(att.url)}
                            alt={att.filename}
                            className="size-9 shrink-0 rounded object-cover"
                          />
                        ) : (
                          <div className="flex size-9 shrink-0 items-center justify-center rounded bg-background text-muted-foreground">
                            <FileText className="size-4" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium text-foreground">{att.filename}</div>
                          <div className="text-[10px] tabular-nums text-muted-foreground">
                            {formatBytes(att.size)}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setAttachments((prev) => {
                              const next = prev.filter((item) => item.id !== att.id);
                              persistDraftAttachments(session.id, next);
                              return next;
                            })
                          }
                          title={t.removeAttachment}
                          aria-label={t.removeAttachment}
                          className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                        >
                          <X className="size-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Compact inline Model & Permission Mode controls right next to the composer */}
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground sm:gap-2">
                  <label className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border/75 bg-muted/35 px-2 py-0.5 transition-colors hover:border-foreground/25">
                    <Cpu className="size-3 shrink-0 text-muted-foreground" />
                    <select
                      data-testid="composer-model-select"
                      aria-label={t.modelLabel}
                      value={session.model || ''}
                      onChange={(e) => {
                        const nextModel = e.target.value;
                        if (nextModel) triggerControl({ type: 'switch_model', model: nextModel });
                      }}
                      className="max-w-[145px] bg-transparent pr-1 text-[11px] font-medium text-foreground outline-none sm:max-w-[180px]"
                    >
                      {getModelOptions(session.adapterId, session.model, locale).map((opt) => (
                        <option key={opt.value || '__default'} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border/75 bg-muted/35 px-2 py-0.5 transition-colors hover:border-foreground/25">
                    <Shield className="size-3 shrink-0 text-muted-foreground" />
                    <select
                      data-testid="composer-permission-select"
                      aria-label={t.modeLabel}
                      value={session.permissionMode || 'default'}
                      onChange={(e) => {
                        triggerControl({ type: 'switch_mode', mode: e.target.value });
                      }}
                      className="max-w-[130px] bg-transparent pr-1 text-[11px] font-medium text-foreground outline-none sm:max-w-[160px]"
                    >
                      {getPermissionModeOptions(session.adapterId, locale).map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    data-testid="slash-command-trigger-btn"
                    onClick={handleToggleSlashTriggerButton}
                    title={
                      locale === 'zh-TW'
                        ? '開啟 /model 等斜線指令與技能選單'
                        : locale === 'ja'
                          ? '/model などのスラッシュコマンドとスキルを開く'
                          : locale === 'ko'
                            ? '/model 등 슬래시 명령어 및 스킬 열기'
                            : 'Open /model & slash commands / skills'
                    }
                    className={cn(
                      'inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium transition-colors',
                      slashOpen
                        ? 'border-primary/50 bg-primary/12 text-primary'
                        : 'border-border/75 bg-muted/35 text-foreground/85 hover:border-foreground/25 hover:text-foreground',
                    )}
                  >
                    <span>/</span>
                    <span className="font-sans">
                      {locale === 'zh-TW'
                        ? '指令'
                        : locale === 'ja'
                          ? 'コマンド'
                          : locale === 'ko'
                            ? '명령'
                            : 'Commands'}
                    </span>
                  </button>
                  <button
                    type="button"
                    data-testid="bang-command-trigger-btn"
                    onClick={handleToggleBangTriggerButton}
                    title={t.shellModeHint}
                    className={cn(
                      'inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium transition-colors',
                      isShellMode
                        ? 'border-[var(--status-waiting)]/60 bg-[var(--status-waiting)]/14 text-[var(--status-waiting)]'
                        : 'border-border/75 bg-muted/35 text-foreground/85 hover:border-foreground/25 hover:text-foreground',
                    )}
                  >
                    <span>!</span>
                    <span className="font-sans">{t.shellButtonLabel}</span>
                  </button>
                </div>

                <div className="flex items-end gap-1.5 sm:gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files?.length) handleFiles(e.target.files);
                      e.target.value = '';
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="size-10 shrink-0 rounded-full sm:size-11 sm:rounded-md"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    title={uploading ? t.uploading : t.uploadFile}
                    aria-label={uploading ? t.uploading : t.uploadFile}
                  >
                    <Paperclip className={cn('size-4', uploading && 'animate-pulse')} />
                  </Button>
                  <InlineCodeComposer
                    textareaRef={textareaRef}
                    value={draft}
                    shellMode={isShellMode}
                    maxHeightPx={composerMaxHeight}
                    enterKeyHint={
                      shouldEnterInsertNewline({
                        sendShortcut,
                        isPhone,
                        hasCoarsePointer: isTouchOnly,
                        hasFinePointer: !isTouchOnly,
                      })
                        ? 'enter'
                        : 'send'
                    }
                    placeholder={
                      isShellMode
                        ? t.shellPlaceholder
                        : isPhone || isTouchOnly
                          ? locale === 'zh-TW'
                            ? '輸入訊息…'
                            : locale === 'ja'
                              ? 'メッセージを入力…'
                              : locale === 'ko'
                                ? '메시지 입력…'
                                : 'Message…'
                          : sendShortcut === 'shift_enter'
                            ? t.composerPlaceholderShiftEnter
                            : t.composerPlaceholder
                    }
                    vimMode={vimMode}
                    vimPending={vimPending}
                    onExitNormalMode={() => {
                      setVimMode('insert');
                      setVimPending('');
                      textareaRef.current?.focus();
                    }}
                    onChange={(next) => {
                      readlineHistoryRef.current = { index: -1, savedDraft: '' };
                      if (slashDismissedDraft !== null && next !== slashDismissedDraft) {
                        setSlashDismissedDraft(null);
                      }
                      const nextCaret = textareaRef.current?.selectionStart ?? next.length;
                      setComposerCursor(nextCaret);
                      handleDraftChange(next);
                    }}
                    onCursorChange={(pos) => setComposerCursor(pos)}
                    onPaste={(e) => {
                      const files = extractDroppedFiles(e.clipboardData);
                      if (files.length > 0) {
                        e.preventDefault();
                        handleFiles(files);
                      }
                    }}
                    onCompositionStart={compositionProps.onCompositionStart}
                    onCompositionEnd={compositionProps.onCompositionEnd}
                    onKeyDown={(e) => {
                      // Strictly ignore keys during and immediately after CJK IME composition
                      if (isComposingEvent(e)) return;

                      // Slash Command & Built-in Skill Popup keyboard navigation (IME-safe!)
                      if (slashOpen && slashTrigger && vimMode === 'insert') {
                        if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey) {
                          e.preventDefault();
                          e.stopPropagation();
                          setSlashDismissedDraft(draft);
                          return;
                        }
                        if (slashActiveListLen > 0) {
                          if (e.key === 'ArrowDown' && !e.metaKey && !e.ctrlKey && !e.altKey) {
                            e.preventDefault();
                            e.stopPropagation();
                            setSlashActiveIndex((idx) => (idx + 1) % slashActiveListLen);
                            return;
                          }
                          if (e.key === 'ArrowUp' && !e.metaKey && !e.ctrlKey && !e.altKey) {
                            e.preventDefault();
                            e.stopPropagation();
                            setSlashActiveIndex(
                              (idx) => (idx - 1 + slashActiveListLen) % slashActiveListLen,
                            );
                            return;
                          }
                          if (
                            (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) &&
                            !e.metaKey &&
                            !e.ctrlKey &&
                            !e.altKey
                          ) {
                            e.preventDefault();
                            e.stopPropagation();
                            if (slashTrigger.mode === 'subpicker') {
                              const picked = slashSubOptions[clampedSlashIndex];
                              if (picked) handleSelectSlashSubOption(picked);
                            } else {
                              const picked = filteredSlashCommands[clampedSlashIndex];
                              if (picked) handleSelectSlashCommand(picked);
                            }
                            return;
                          }
                        }
                      }

                      const el = e.currentTarget;
                      const currentText = el.value;
                      const start = el.selectionStart ?? currentText.length;
                      const end = el.selectionEnd ?? currentText.length;

                      // Selecting text and pressing ` wraps it cleanly in inline code backticks
                      if (e.key === '`' && start !== end && !e.metaKey && !e.ctrlKey && !e.altKey) {
                        const wrapped = wrapSelectionWithBacktick(currentText, start, end);
                        if (wrapped) {
                          e.preventDefault();
                          handleDraftChange(wrapped.nextText);
                          window.requestAnimationFrame(() => {
                            const ta = textareaRef.current;
                            if (ta) {
                              ta.focus();
                              ta.setSelectionRange(wrapped.nextCursorStart, wrapped.nextCursorEnd);
                            }
                          });
                          return;
                        }
                      }

                      // Cmd/Ctrl+Enter ALWAYS sends immediately (even inside ``` code blocks or Vim normal mode)
                      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                        e.preventDefault();
                        handleSend();
                        return;
                      }

                      // Vim Normal mode handler (entered via Escape outside IME composition)
                      if (vimMode === 'normal') {
                        const vr = applyVimNormalKey(e, currentText, start, {
                          pending: vimPending,
                          registerText: killRingRef.current,
                          registerLinewise: registerLinewiseRef.current,
                        });
                        if (vr?.handled) {
                          e.preventDefault();
                          e.stopPropagation();
                          setVimMode(vr.nextMode);
                          setVimPending(vr.nextPending);
                          if (vr.yankedText !== undefined) {
                            killRingRef.current = vr.yankedText;
                            registerLinewiseRef.current = Boolean(vr.yankedLinewise);
                          }
                          if (vr.clearQuote && quoteId) {
                            setQuoteId(null);
                            persistDraft(session.id, currentText, null);
                          }
                          if (vr.submit) {
                            handleSend();
                            return;
                          }
                          if (vr.popUndo) {
                            const prev = vimUndoRef.current.pop();
                            if (prev) {
                              applyDraftWithCursor(prev.text, prev.cursor);
                            }
                            return;
                          }
                          if (vr.pushUndo) {
                            vimUndoRef.current.push({ text: currentText, cursor: start });
                            if (vimUndoRef.current.length > 50) vimUndoRef.current.shift();
                          }
                          if (vr.nextText !== undefined && vr.nextText !== currentText) {
                            applyDraftWithCursor(vr.nextText, vr.nextCursor);
                          } else {
                            el.setSelectionRange(vr.nextCursor, vr.nextCursor);
                          }
                          return;
                        }
                      }

                      // Escape in Insert mode: exit empty `!` shell prompt first, otherwise enter Vim Normal mode (IME-safe)
                      if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey) {
                        e.preventDefault();
                        e.stopPropagation();
                        if (isShellMode && !bangCommand.command) {
                          setComposerCursor(0);
                          applyDraftWithCursor('', 0);
                          return;
                        }
                        setVimMode('normal');
                        setVimPending('');
                        const lineStart = currentText.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
                        const nextPos = start > lineStart ? start - 1 : start;
                        el.setSelectionRange(nextPos, nextPos);
                        return;
                      }

                      // GNU Readline / Emacs composer shortcuts (IME-safe)
                      const rl = applyReadlineKey(e, currentText, start, end, {
                        killRing: killRingRef.current,
                        history: sentHistory,
                        historyState: readlineHistoryRef.current,
                      });
                      if (rl?.handled) {
                        e.preventDefault();
                        e.stopPropagation();
                        if (rl.killedText !== undefined) {
                          killRingRef.current = rl.killedText;
                          registerLinewiseRef.current = false;
                        }
                        if (rl.nextHistory) {
                          readlineHistoryRef.current = rl.nextHistory;
                        }
                        if (rl.nextText !== undefined && rl.nextText !== currentText) {
                          applyDraftWithCursor(rl.nextText, rl.nextCursor);
                        } else {
                          el.setSelectionRange(rl.nextCursor, rl.nextCursor);
                        }
                        return;
                      }

                      // Tab inside ``` code blocks inserts 2 spaces instead of moving focus
                      if (e.key === 'Tab' && isCursorInsideCodeFence(currentText, start)) {
                        e.preventDefault();
                        const res = insertCodeIndent(currentText, start, end);
                        applyDraftWithCursor(res.nextText, res.nextCursor);
                        return;
                      }

                      if (e.key === 'Enter') {
                        const enterInsertsNewline = shouldEnterInsertNewline({
                          sendShortcut,
                          isPhone,
                          hasCoarsePointer: isTouchOnly,
                          hasFinePointer: !isTouchOnly,
                        });
                        if (enterInsertsNewline) {
                          if (e.shiftKey) {
                            e.preventDefault();
                            handleSend();
                            return;
                          }
                          // Plain Enter inserts newline (auto-closing ```lang fence if needed)
                          const fenceResult = handleFenceEnter(currentText, start, end);
                          if (fenceResult) {
                            e.preventDefault();
                            applyDraftWithCursor(fenceResult.nextText, fenceResult.nextCursor);
                          }
                          return;
                        }
                        if (!e.shiftKey) {
                          // Inside ``` code fence: auto-close opening ```lang or insert newline instead of sending!
                          const fenceResult = handleFenceEnter(currentText, start, end);
                          if (fenceResult) {
                            e.preventDefault();
                            applyDraftWithCursor(fenceResult.nextText, fenceResult.nextCursor);
                            return;
                          }
                          e.preventDefault();
                          handleSend();
                        }
                      }
                    }}
                  />
                  {session.attention === 'running' && (
                    <Button
                      type="button"
                      variant="outline"
                      data-testid="composer-stop-btn"
                      disabled={interrupting}
                      onClick={() => triggerControl({ type: 'interrupt' })}
                      className="size-10 shrink-0 gap-1.5 rounded-full border-destructive/40 p-0 text-destructive hover:bg-destructive/10 hover:text-destructive sm:h-11 sm:w-auto sm:rounded-md sm:px-3"
                      title={t.stopThinking}
                      aria-label={t.stopThinking}
                    >
                      <Square className="size-3.5 fill-current" />
                      <span className="hidden sm:inline">{interrupting ? t.stoppingThinking : t.stopThinking}</span>
                    </Button>
                  )}
                  {isShellMode ? (
                    <Button
                      type="button"
                      data-testid="composer-run-shell-btn"
                      onClick={handleSend}
                      disabled={!bangCommand.command}
                      className="size-10 shrink-0 gap-1.5 rounded-full border-0 bg-[var(--status-waiting)] p-0 font-semibold text-white hover:bg-[var(--status-waiting)]/90 dark:text-zinc-950 sm:h-11 sm:w-auto sm:rounded-md sm:px-4"
                      aria-label={t.shellRunBtn}
                    >
                      <Terminal className="size-4" />
                      <span className="hidden sm:inline">{t.shellRunBtn}</span>
                    </Button>
                  ) : (
                    <Button
                      onClick={handleSend}
                      disabled={(!draft.trim() && attachments.length === 0) || uploading}
                      className="chat-accent-btn size-10 shrink-0 gap-1.5 rounded-full border-0 p-0 sm:h-11 sm:w-auto sm:rounded-md sm:px-4"
                      aria-label={t.send}
                    >
                      <Send className="size-4" />
                      <span className="hidden sm:inline">{t.send}</span>
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Right Session Inspector: Resizable side pane on lg+, Slide-over drawer on Phone / Foldable / Tablet portrait */}
          {inspectorOpen && (() => {
            const inspectorTabs = (
              <Tabs
                value={inspectorTab}
                onValueChange={(v) => setInspectorTab(v as 'resources' | 'usage' | 'pinned')}
                className="flex h-full flex-col"
              >
                <div className="flex items-center gap-2 border-b px-3 py-2">
                  <TabsList className="grid flex-1 grid-cols-3">
                    <TabsTrigger value="resources" className="text-xs">
                      {t.resourcesTab}
                    </TabsTrigger>
                    <TabsTrigger value="usage" className="text-xs">
                      {t.navUsage}
                    </TabsTrigger>
                    <TabsTrigger value="pinned" className="text-xs">
                      {t.filterPinned}
                    </TabsTrigger>
                  </TabsList>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    data-testid="inspector-close-btn"
                    onClick={() => setInspectorOpen(false)}
                    className="size-8 shrink-0 lg:hidden"
                    aria-label="Close details"
                  >
                    <X className="size-4" />
                  </Button>
                </div>

                <TabsContent value="resources" className="mt-0 flex-1 overflow-y-auto p-3">
                  <SessionResourcesPanel
                    resources={effectiveResources}
                    sessionId={session.id}
                    locale={locale}
                    active={inspectorOpen}
                    onQuoteToComposer={(snippet) => {
                      handleQuoteResourceToComposer(snippet);
                      if (isPhone) setInspectorOpen(false);
                    }}
                  />
                </TabsContent>

                <TabsContent value="usage" className="mt-0 flex-1 overflow-y-auto p-3">
                  <div className="flex flex-col gap-3 text-xs tabular-nums">
                    <div className="rounded-md border bg-card p-3">
                      <div className="text-[11px] text-muted-foreground">{t.billingLabel}</div>
                      <div className="mt-0.5 font-semibold">
                        {session.billing.mode === 'subscription'
                          ? t.billingSubscription
                          : session.billing.mode === 'api_key'
                            ? t.billingApiKey
                            : session.billing.mode === 'cloud'
                              ? t.billingCloud
                              : t.billingGateway}
                      </div>
                      {session.billing.detail && (
                        <div className="text-[11px] text-muted-foreground">{session.billing.detail}</div>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="rounded-md border bg-card p-2.5">
                        <div className="text-[10px] text-muted-foreground">{t.tokensTotal}</div>
                        <div className="mt-0.5 text-sm font-semibold">
                          {(session.usage.totalTokens || 0).toLocaleString()}
                        </div>
                      </div>
                      <div className="rounded-md border bg-card p-2.5">
                        <div className="text-[10px] text-muted-foreground">{t.estimatedCost}</div>
                        <div className="mt-0.5 text-sm font-semibold">
                          ${(session.usage.costUSD || 0).toFixed(4)}
                        </div>
                      </div>
                      <div className="rounded-md border bg-card p-2.5">
                        <div className="text-[10px] text-muted-foreground">{t.tokensInput}</div>
                        <div className="mt-0.5 font-medium">
                          {session.usage.inputTokens.toLocaleString()}
                        </div>
                      </div>
                      <div className="rounded-md border bg-card p-2.5">
                        <div className="text-[10px] text-muted-foreground">{t.tokensOutput}</div>
                        <div className="mt-0.5 font-medium">
                          {session.usage.outputTokens.toLocaleString()}
                        </div>
                      </div>
                    </div>

                    <div className="rounded-md border bg-card p-2.5">
                      <div className="mb-1.5 text-[10px] font-medium text-muted-foreground">
                        {t.usageTokenMix}
                      </div>
                      <TokenMixBar
                        inputTokens={session.usage.inputTokens}
                        outputTokens={session.usage.outputTokens}
                        cacheReadTokens={session.usage.cacheReadTokens}
                        locale={locale}
                        compact
                      />
                    </div>

                    {session.usage.byModel && session.usage.byModel.length > 0 && (
                      <div className="flex flex-col gap-1.5">
                        <div className="text-[11px] font-semibold text-muted-foreground">
                          {t.modelLabel}
                        </div>
                        {session.usage.byModel.map((m) => (
                          <div key={m.model} className="flex items-center justify-between rounded-md border bg-card px-2.5 py-2">
                            <span className="truncate font-mono text-[11px]">{m.model}</span>
                            <span className="font-medium">${m.costUSD.toFixed(4)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </TabsContent>

                <TabsContent value="pinned" className="mt-0 flex-1 overflow-y-auto p-3">
                  <div className="flex flex-col gap-2">
                    {pinnedMessages.length === 0 ? (
                      <p className="text-xs text-muted-foreground">{t.pinnedMessages}: 0</p>
                    ) : (
                      pinnedMessages.map((pm) => (
                        <div key={pm.id} className="flex flex-col gap-1.5 rounded-md border bg-card p-2.5 text-xs">
                          <div className="line-clamp-3">{pm.text}</div>
                          <div className="flex justify-end">
                            <button
                              type="button"
                              data-testid={`quote-pinned-btn-${pm.id}`}
                              onClick={() => {
                                handleQuote(pm);
                                if (isPhone) setInspectorOpen(false);
                              }}
                              className="inline-flex items-center gap-1 rounded border border-primary/30 bg-primary/8 px-1.5 py-0.5 text-[10px] font-medium text-primary hover:bg-primary/15"
                              title={t.quoteToInputTitle}
                            >
                              <Quote className="size-3" />
                              <span>{t.quoteToInput}</span>
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </TabsContent>
              </Tabs>
            );

            return (
              <>
                <ResizeHandle
                  side="right"
                  width={inspectorWidth}
                  min={260}
                  max={520}
                  defaultWidth={320}
                  onWidthChange={setInspectorWidth}
                  label="Resize inspector pane"
                  className="hidden lg:flex"
                />
                {/* Backdrop scrim on Phone / Foldable / Tablet Portrait (< 1024px) */}
                <button
                  type="button"
                  data-testid="mobile-inspector-backdrop"
                  aria-label="Dismiss inspector backdrop"
                  onClick={() => setInspectorOpen(false)}
                  className="fixed inset-0 z-30 bg-black/45 backdrop-blur-[1px] lg:hidden"
                />
                {/* Single mounted inspector: slide-over drawer on < lg, resizable side pane on lg+ */}
                <aside
                  data-testid="session-inspector-pane"
                  style={{ '--inspector-w': `${inspectorWidth}px` } as React.CSSProperties}
                  className="safe-top safe-bottom fixed inset-y-0 right-0 z-40 flex h-full w-[min(92vw,380px)] shrink-0 flex-col border-l bg-background shadow-2xl lg:static lg:z-auto lg:w-[var(--inspector-w)] lg:bg-muted/20 lg:shadow-none"
                >
                  {inspectorTabs}
                </aside>
              </>
            );
          })()}
        </div>
      )}
      {session && (
        <AvatarPersonaDialog
          open={avatarEditorOpen}
          sessionId={session.id}
          sessionTitle={session.title}
          isRenamed={session.isRenamed}
          avatar={session.avatar}
          locale={locale}
          onOpenChange={setAvatarEditorOpen}
          onSave={async (nextAvatar) => {
            await onPatchSession(session.id, { avatar: nextAvatar });
          }}
        />
      )}
    </div>
  );
}
