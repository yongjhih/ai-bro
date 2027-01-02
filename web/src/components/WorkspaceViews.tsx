import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bot,
  Check,
  ChevronLeft,
  Clock,
  Copy,
  Link2,
  Loader2,
  Moon,
  PanelLeft,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Terminal,
  Wrench,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { api } from '@/lib/api';
import { formatRelativeTime, getMessages, type Locale } from '@/lib/i18n';
import { useImeGuard } from '@/lib/ime';
import { getAdapterList, getModelOptions, subscribeRuntimeAdapters } from '@/lib/model-options';
import { AttentionBadge, HibernatedTag, UnreadDot } from './StatusIndicators';
import { DailyUsageChart, ModelDonutChart, ProjectBarChart, TokenMixBar } from './UsageCharts';
import type {
  AppSettings,
  AssistantInfo,
  HibernationHistoryEntry,
  SearchResult,
  SessionSummary,
  TimelineEvent,
  WorkspaceTree,
} from '@/lib/types';

function ViewHeader({
  title,
  onToggleSidebar,
  toggleLabel,
  isPhone = false,
}: {
  title: string;
  onToggleSidebar: () => void;
  toggleLabel: string;
  isPhone?: boolean;
}) {
  return (
    <header className="safe-top flex min-h-13 shrink-0 items-center gap-2 border-b px-3 py-1">
      <Button
        variant="ghost"
        size="icon"
        className="ai-chat-touch-target size-8 shrink-0"
        onClick={onToggleSidebar}
        aria-label={toggleLabel}
      >
        {isPhone ? <ChevronLeft className="size-5" /> : <PanelLeft className="size-4" />}
      </Button>
      <h1 className="truncate text-sm font-semibold">{title}</h1>
    </header>
  );
}

export function SearchView({
  locale,
  isPhone = false,
  activeSessionId,
  initialQuery = '',
  onToggleSidebar,
  onJumpToSession,
}: {
  locale: Locale;
  isPhone?: boolean;
  activeSessionId: string | null;
  initialQuery?: string;
  onToggleSidebar: () => void;
  onJumpToSession: (sessionId: string, messageId?: string) => void;
}) {
  const t = getMessages(locale);
  const { compositionProps, isComposingEvent } = useImeGuard();
  const [query, setQuery] = useState(initialQuery);
  const [scope, setScope] = useState<'all' | 'current'>('all');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);

  const runSearch = useCallback(async (q: string, nextScope: 'all' | 'current') => {
    if (!q.trim()) {
      setResults([]);
      return;
    }
    setSearching(true);
    try {
      const data = await api.search(q, nextScope === 'current' ? activeSessionId : null);
      setResults(data.results);
    } finally {
      setSearching(false);
    }
  }, [activeSessionId]);

  useEffect(() => {
    const trimmed = initialQuery.trim();
    if (!trimmed) return;
    setQuery(trimmed);
    runSearch(trimmed, 'all');
  }, [initialQuery, runSearch]);

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-background">
      <ViewHeader title={t.navSearch} onToggleSidebar={onToggleSidebar} toggleLabel={t.toggleSidebar} isPhone={isPhone} />
      <div className={isPhone ? 'mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 overflow-y-auto p-4 pb-24' : 'mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 overflow-y-auto p-4'}>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              {...compositionProps}
              onKeyDown={(e) => {
                if (isComposingEvent(e)) return;
                if (e.key === 'Enter') runSearch(query, scope);
              }}
              placeholder={t.searchPlaceholder}
              className="pl-9"
              autoFocus
            />
          </div>
          <Button variant={scope === 'all' ? 'default' : 'outline'} size="sm" onClick={() => setScope('all')}>
            {t.searchScopeAll}
          </Button>
          {activeSessionId && (
            <Button
              variant={scope === 'current' ? 'default' : 'outline'}
              size="sm"
              onClick={() => setScope('current')}
            >
              {t.searchScopeCurrent}
            </Button>
          )}
          <Button size="sm" onClick={() => runSearch(query, scope)} disabled={searching}>
            {t.navSearch}
          </Button>
        </div>

        <div className="flex flex-col gap-2">
          {results.map((r, idx) => (
            <button
              key={`${r.kind}-${r.sessionId || r.id}-${idx}`}
              type="button"
              onClick={() => r.sessionId && onJumpToSession(r.sessionId, r.messageId)}
              className="flex flex-col gap-1 rounded-lg border bg-card p-3 text-left transition-colors hover:bg-accent/50"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Badge variant="secondary" className="text-[10px]">
                    {r.kind}
                  </Badge>
                  <span className="text-xs font-semibold">{r.title}</span>
                  {r.projectName && (
                    <span className="text-xs text-muted-foreground">{r.projectName}</span>
                  )}
                </div>
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  {formatRelativeTime(r.timestamp, locale)}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">{r.snippet}</p>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function TimelineView({
  locale,
  isPhone = false,
  onToggleSidebar,
  onJumpToSession,
}: {
  locale: Locale;
  isPhone?: boolean;
  onToggleSidebar: () => void;
  onJumpToSession: (sessionId: string) => void;
}) {
  const t = getMessages(locale);
  const [events, setEvents] = useState<TimelineEvent[]>([]);

  useEffect(() => {
    api.timeline().then((d) => setEvents(d.events)).catch(() => {});
  }, []);

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-background">
      <ViewHeader title={t.globalTimeline} onToggleSidebar={onToggleSidebar} toggleLabel={t.toggleSidebar} isPhone={isPhone} />
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-2 overflow-y-auto p-4">
        {events.map((ev) => (
          <button
            key={ev.id}
            type="button"
            onClick={() => ev.sessionId && onJumpToSession(ev.sessionId)}
            className="flex items-start justify-between gap-3 rounded-lg border bg-card p-3 text-left transition-colors hover:bg-accent/50"
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Clock className="size-3.5 text-muted-foreground" />
                <span className="text-xs font-semibold">{ev.sessionTitle}</span>
                {ev.projectName && (
                  <span className="text-xs text-muted-foreground">{ev.projectName}</span>
                )}
                {ev.attention && <AttentionBadge attention={ev.attention} locale={locale} compact />}
              </div>
              <p className="mt-1 truncate text-xs text-muted-foreground">{ev.summary}</p>
            </div>
            <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
              {formatRelativeTime(ev.timestamp, locale)}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function UsageView({
  locale,
  isPhone = false,
  onToggleSidebar,
}: {
  locale: Locale;
  isPhone?: boolean;
  onToggleSidebar: () => void;
}) {
  const t = getMessages(locale);
  const [data, setData] = useState<any>(null);

  useEffect(() => {
    api.usage().then(setData).catch(() => {});
  }, []);

  const billingText =
    data?.billing?.mode === 'subscription'
      ? t.billingSubscription
      : data?.billing?.mode === 'api_key'
        ? t.billingApiKey
        : data?.billing?.mode === 'cloud'
          ? t.billingCloud
          : t.billingGateway;

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-background">
      <ViewHeader title={t.globalUsage} onToggleSidebar={onToggleSidebar} toggleLabel={t.toggleSidebar} isPhone={isPhone} />
      <div className={isPhone ? 'mx-auto flex w-full max-w-4xl flex-1 flex-col gap-4 overflow-y-auto p-4 pb-24 tabular-nums' : 'mx-auto flex w-full max-w-4xl flex-1 flex-col gap-4 overflow-y-auto p-4 tabular-nums'}>
        {data && (
          <>
            <div className="grid gap-3 sm:grid-cols-4">
              <Card>
                <CardHeader className="pb-1">
                  <CardTitle className="text-xs font-medium text-muted-foreground">{t.billingLabel}</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-base font-semibold">{billingText}</div>
                  <div className="text-xs text-muted-foreground">{data.billing?.detail}</div>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-1">
                  <CardTitle className="text-xs font-medium text-muted-foreground">{t.tokensTotal}</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-base font-semibold">
                    {Number(data.totals.totalTokens || 0).toLocaleString()}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {data.totals.sessions} {t.navChats}
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-1">
                  <CardTitle className="text-xs font-medium text-muted-foreground">{t.tokensInput} / {t.tokensOutput}</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-sm font-semibold">
                    {Number(data.totals.inputTokens || 0).toLocaleString()} / {Number(data.totals.outputTokens || 0).toLocaleString()}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {t.tokensCacheRead}: {Number(data.totals.cacheReadTokens || 0).toLocaleString()}
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-1">
                  <CardTitle className="text-xs font-medium text-muted-foreground">{t.estimatedCost}</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-base font-semibold">
                    ${Number(data.totals.costUSD || 0).toFixed(4)}
                  </div>
                  {data.billing?.includedInPlan && (
                    <div className="text-xs text-muted-foreground">{t.includedInPlan}</div>
                  )}
                </CardContent>
              </Card>
            </div>

            {/* Daily Trend Bar Chart + Token Mix */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">{t.usageDailyTrend}</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <DailyUsageChart byDay={data.byDay || []} locale={locale} />
                <div className="border-t pt-3">
                  <div className="mb-1.5 text-xs font-medium text-muted-foreground">
                    {t.usageTokenMix}
                  </div>
                  <TokenMixBar
                    inputTokens={Number(data.totals.inputTokens || 0)}
                    outputTokens={Number(data.totals.outputTokens || 0)}
                    cacheReadTokens={Number(data.totals.cacheReadTokens || 0)}
                    locale={locale}
                  />
                </div>
              </CardContent>
            </Card>

            <div className="grid gap-4 md:grid-cols-2">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">{t.usageProjectRanking}</CardTitle>
                </CardHeader>
                <CardContent>
                  <ProjectBarChart byProject={data.byProject || []} locale={locale} />
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">{t.usageModelShare}</CardTitle>
                </CardHeader>
                <CardContent>
                  <ModelDonutChart byModel={data.byModel || []} locale={locale} />
                </CardContent>
              </Card>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Built-in AI Chat assistant:
 * Can inspect sessions, search, create to-dos, open views, and connect MCP Pages —
 * strictly enforces the non-negotiable safety rule (never replies or approves permissions).
/**
 * Dedicated AI Assistant Session setup & built-in MCP / WebMCP management panel.
 * Replaces the legacy fake regex bot + external ai-proxy link so BOTH desktop
 * AND remote mobile web clients share one real synced AI session wired directly
 * to ai-chat's built-in MCP server (/mcp) and Web UI WebMCP tools.
 */
export function AiChatView({
  locale,
  isPhone = false,
  tree,
  settings,
  assistantInfo,
  webmcpTools = [],
  nativeWebMcpSupported = false,
  onToggleSidebar,
  onAssistantBound,
  onCancelManage,
}: {
  locale: Locale;
  isPhone?: boolean;
  tree: WorkspaceTree | null;
  settings?: AppSettings | null;
  assistantInfo: AssistantInfo | null;
  webmcpTools?: Array<{ name: string; description: string; readOnly: boolean }>;
  nativeWebMcpSupported?: boolean;
  onToggleSidebar: () => void;
  onAssistantBound: (info: AssistantInfo) => void;
  onCancelManage?: (() => void) | null;
}) {
  const t = getMessages(locale);
  const { compositionProps, isComposingEvent } = useImeGuard();
  const [adapters, setAdapters] = useState(() => getAdapterList());
  useEffect(() => subscribeRuntimeAdapters(() => setAdapters(getAdapterList())), []);

  const [adapterId, setAdapterId] = useState<string>(
    settings?.defaultAdapter || 'claude-code',
  );
  const [model, setModel] = useState<string>(settings?.defaultModel || '');
  const [prompt, setPrompt] = useState('');
  const [starting, setStarting] = useState(false);
  const [bindingId, setBindingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedMcp, setCopiedMcp] = useState(false);
  const [sessionFilter, setSessionFilter] = useState('');

  const modelOptions = useMemo(() => getModelOptions(adapterId), [adapterId]);

  const recentSessions = useMemo(() => {
    const all = (tree?.projects || []).flatMap((p) => p.sessions);
    const sorted = [...all].sort((a, b) =>
      String(b.lastActivityAt || '').localeCompare(String(a.lastActivityAt || '')),
    );
    const q = sessionFilter.trim().toLowerCase();
    const filtered = q
      ? sorted.filter(
          (s) =>
            s.title.toLowerCase().includes(q) ||
            s.projectName.toLowerCase().includes(q) ||
            s.id.toLowerCase().includes(q),
        )
      : sorted;
    return filtered.slice(0, 12);
  }, [tree, sessionFilter]);

  const starterPrompts =
    locale === 'zh-TW'
      ? [
          '幫我盤點目前「等我處理」與未讀的對話重點',
          '摘要今天各專案的 Token 用量與最新進度',
          '列出目前待辦事項，並幫我打開最急的對話',
        ]
      : locale === 'ja'
        ? [
            '現在対応待ち・未読のセッションを要約してください',
            '今日のプロジェクト別トークン使用量と進捗をまとめて',
            'To-Do 一覧を確認して最優先セッションを開いて',
          ]
        : locale === 'ko'
          ? [
              '현재 처리 대기 중이거나 읽지 않은 대화를 요약해 주세요',
              '오늘 프로젝트별 토큰 사용량과 진행 상황을 정리해 주세요',
              '할 일 목록을 확인하고 가장 급한 대화를 열어 주세요',
            ]
          : [
              'Triage all sessions currently waiting for me or unread',
              'Summarize today’s token usage and active project progress',
              'List workspace to-dos and open the most urgent session',
            ];

  const handleLaunchDedicated = async (overridePrompt?: string) => {
    if (starting) return;
    setStarting(true);
    setError(null);
    try {
      const res = await api.configureAssistantSession({
        adapterId,
        model: model || undefined,
        prompt: (overridePrompt ?? prompt).trim() || undefined,
      });
      if (!res.ok) {
        setError(res.error || 'Failed to launch dedicated assistant session.');
      } else {
        setPrompt('');
        onAssistantBound(res);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStarting(false);
    }
  };

  const handleBindExisting = async (sid: string) => {
    if (bindingId) return;
    setBindingId(sid);
    setError(null);
    try {
      const res = await api.configureAssistantSession({ sessionId: sid });
      if (!res.ok) {
        setError(res.error || 'Failed to bind session.');
      } else {
        onAssistantBound(res);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBindingId(null);
    }
  };

  const handleCopyMcpConfig = async () => {
    if (!assistantInfo?.mcpConfig) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(assistantInfo.mcpConfig, null, 2));
      setCopiedMcp(true);
      window.setTimeout(() => setCopiedMcp(false), 1800);
    } catch {
      // ignore clipboard errors on non-HTTPS origins
    }
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-background" data-testid="assistant-setup-view">
      <ViewHeader title={t.aiChatTitle} onToggleSidebar={onToggleSidebar} toggleLabel={t.toggleSidebar} isPhone={isPhone} />
      <div
        className={
          isPhone
            ? 'mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 overflow-y-auto p-4 pb-24'
            : 'mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 overflow-y-auto p-4'
        }
      >
        <Alert>
          <ShieldCheck className="size-4" />
          <AlertDescription className="text-xs leading-relaxed">
            {locale === 'zh-TW'
              ? 'AI 助理直接使用一個專用的真實對話並內建接入 ai-chat MCP 與 Web UI WebMCP（免裝 ai-proxy，手機／遠端瀏覽器同步可用）。基於安全邊界，助理不可代回其他對話或代批權限。'
              : locale === 'ja'
                ? 'AI アシスタントは専用のリアルセッションとして動作し、内蔵 MCP と Web UI WebMCP に直接接続します（ai-proxy 不要・モバイル／リモート対応）。安全のため代理返信や権限承認は行いません。'
                : locale === 'ko'
                  ? 'AI 어시스턴트는 전용 실제 세션으로 실행되며 내장 MCP 및 Web UI WebMCP에 직접 연결됩니다(ai-proxy 불필요, 모바일/원격 지원). 안전을 위해 대리 답변이나 권한 승인은 불가합니다.'
                  : 'AI Assistant runs as a dedicated real AI session wired directly to ai-chat’s built-in MCP server & Web UI WebMCP (no ai-proxy needed — works on desktop, phone & remote clients). It can never submit replies or approve permissions on your behalf.'}
          </AlertDescription>
        </Alert>

        {onCancelManage && assistantInfo?.sessionExists && (
          <div className="flex items-center justify-between rounded-lg border bg-muted/40 px-3 py-2 text-xs">
            <span className="truncate">
              {locale === 'zh-TW' ? '目前已綁定專用對話：' : 'Active assistant session: '}
              <strong className="font-medium text-foreground">
                {assistantInfo.session?.title || assistantInfo.sessionId}
              </strong>
            </span>
            <Button size="sm" variant="outline" className="h-7 shrink-0 text-xs" onClick={onCancelManage}>
              {locale === 'zh-TW' ? '返回助理對話' : 'Back to Assistant Chat'}
            </Button>
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </div>
        )}

        {/* Card 1: Launch a brand-new dedicated Assistant Session */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Sparkles className="size-4 text-primary" />
              <span>
                {locale === 'zh-TW'
                  ? '開啟專用 AI 助理對話'
                  : locale === 'ja'
                    ? '専用 AI アシスタントセッションを開始'
                    : locale === 'ko'
                      ? '전용 AI 어시스턴트 세션 시작'
                      : 'Start Dedicated AI Assistant Session'}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">{locale === 'zh-TW' ? 'AI 引擎' : 'Adapter'}</span>
                <select
                  data-testid="assistant-adapter-select"
                  value={adapterId}
                  onChange={(e) => {
                    setAdapterId(e.target.value);
                    setModel('');
                  }}
                  className="h-9 w-full rounded-md border bg-background px-2.5 text-xs"
                >
                  {adapters.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">{t.modelLabel}</span>
                <select
                  data-testid="assistant-model-select"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  className="h-9 w-full rounded-md border bg-background px-2.5 text-xs"
                >
                  <option value="">{locale === 'zh-TW' ? '預設模型' : 'Default model'}</option>
                  {modelOptions.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {starterPrompts.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setPrompt(chip)}
                  className="rounded-full border bg-muted/40 px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  {chip}
                </button>
              ))}
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                data-testid="assistant-launch-prompt"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                {...compositionProps}
                onKeyDown={(e) => {
                  if (isComposingEvent(e)) return;
                  if (e.key === 'Enter' && !isPhone) {
                    e.preventDefault();
                    handleLaunchDedicated();
                  }
                }}
                placeholder={
                  locale === 'zh-TW'
                    ? '輸入第一句指令（留空則自動盤點「等我處理」的對話）…'
                    : 'Opening prompt (leave blank to triage waiting sessions)…'
                }
              />
              <Button
                data-testid="assistant-launch-btn"
                disabled={starting}
                onClick={() => handleLaunchDedicated()}
                className="shrink-0 gap-1.5"
              >
                {starting ? <Loader2 className="size-4 animate-spin" /> : <Bot className="size-4" />}
                <span>
                  {starting
                    ? locale === 'zh-TW'
                      ? '啟動中…'
                      : 'Starting…'
                    : locale === 'zh-TW'
                      ? '啟動專用對話'
                      : 'Launch Assistant'}
                </span>
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Card 2: Or bind an existing session (works great on remote phone / read-only Docker LAN!) */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center justify-between gap-2 text-sm">
              <span className="flex items-center gap-2">
                <Link2 className="size-4 text-muted-foreground" />
                <span>
                  {locale === 'zh-TW' ? '或綁定既有對話作為 AI 助理' : 'Or Bind an Existing Session'}
                </span>
              </span>
              <Input
                value={sessionFilter}
                onChange={(e) => setSessionFilter(e.target.value)}
                placeholder={locale === 'zh-TW' ? '篩選對話…' : 'Filter sessions…'}
                className="h-7 w-40 text-xs"
              />
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5">
            {recentSessions.length === 0 ? (
              <p className="py-2 text-xs text-muted-foreground">
                {locale === 'zh-TW' ? '找不到符合的對話。' : 'No matching sessions found.'}
              </p>
            ) : (
              recentSessions.map((s) => {
                const isCurrent = assistantInfo?.sessionId === s.id;
                return (
                  <div
                    key={s.id}
                    className="flex items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-xs transition-colors hover:bg-accent/40"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-medium text-foreground">{s.title}</span>
                        <Badge variant="secondary" className="h-4 shrink-0 px-1.5 text-[10px]">
                          {s.adapterId}
                        </Badge>
                      </div>
                      <div className="truncate text-[11px] text-muted-foreground">
                        {s.projectName} · {formatRelativeTime(s.lastActivityAt, locale)}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant={isCurrent ? 'secondary' : 'outline'}
                      data-testid={`bind-assistant-session-${s.id}`}
                      disabled={bindingId !== null}
                      onClick={() => handleBindExisting(s.id)}
                      className="h-7 shrink-0 text-xs"
                    >
                      {bindingId === s.id ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : isCurrent ? (
                        locale === 'zh-TW' ? '使用中' : 'Active'
                      ) : locale === 'zh-TW' ? (
                        '設為助理'
                      ) : (
                        'Use as Assistant'
                      )}
                    </Button>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        {/* Card 3: Built-in Server MCP + Web UI WebMCP status (no ai-proxy needed) */}
        <Card data-testid="assistant-mcp-status-card">
          <CardHeader className="pb-2">
            <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="flex items-center gap-2">
                <Wrench className="size-4 text-muted-foreground" />
                <span>
                  {locale === 'zh-TW' ? '內建 MCP 與 Web UI WebMCP 接入狀態' : 'Built-in MCP & Web UI WebMCP'}
                </span>
              </span>
              <div className="flex items-center gap-1.5">
                <Badge variant="outline" className="font-mono text-[10px]">
                  MCP: {assistantInfo?.mcpTools?.length ?? 0} tools
                </Badge>
                <Badge
                  variant={nativeWebMcpSupported ? 'default' : 'secondary'}
                  className="font-mono text-[10px]"
                  data-testid="webmcp-status-badge"
                >
                  WebMCP: {webmcpTools.length} tools
                </Badge>
              </div>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/50 px-2.5 py-2 font-mono text-[11px]">
              <span className="truncate">{assistantInfo?.mcpUrl || '/mcp'}</span>
              <Button
                size="sm"
                variant="ghost"
                className="h-6 gap-1 px-2 text-[11px]"
                onClick={handleCopyMcpConfig}
              >
                {copiedMcp ? <Check className="size-3 text-emerald-500" /> : <Copy className="size-3" />}
                <span>{copiedMcp ? (locale === 'zh-TW' ? '已複製' : 'Copied') : (locale === 'zh-TW' ? '複製 MCP 設定' : 'Copy MCP JSON')}</span>
              </Button>
            </div>
            <div className="flex flex-wrap gap-1">
              {webmcpTools.map((tool) => (
                <Badge key={tool.name} variant="secondary" className="font-mono text-[10px]" title={tool.description}>
                  {tool.name}
                </Badge>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

/**
 * Hibernation & Closed-Terminal Recall View:
 * - One-click bulk hibernate idle terminals to free RAM
 * - Inspect currently hibernated sessions (preserving orthogonal attention & unread marks)
 * - Review full closed-terminal history log and wake/restore any session in one click
 */
export function HibernationView({
  locale,
  isPhone = false,
  onToggleSidebar,
  onJumpToSession,
  onControlSession,
}: {
  locale: Locale;
  isPhone?: boolean;
  onToggleSidebar: () => void;
  onJumpToSession: (sessionId: string) => void;
  onControlSession: (id: string, action: Record<string, unknown>) => Promise<void>;
}) {
  const t = getMessages(locale);
  const [active, setActive] = useState<SessionSummary[]>([]);
  const [idleCandidates, setIdleCandidates] = useState<SessionSummary[]>([]);
  const [history, setHistory] = useState<HibernationHistoryEntry[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const copyCommand = (key: string, cmd: string) => {
    navigator.clipboard?.writeText(cmd).catch(() => {});
    setCopiedId(key);
    window.setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 1500);
  };

  const load = useCallback(async () => {
    try {
      const data = await api.hibernation();
      setActive(data.active);
      setIdleCandidates(data.idleCandidates);
      setHistory(data.history);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleBulkHibernate = async () => {
    setBusyId('__bulk__');
    setNotice(null);
    try {
      const res = await api.hibernateIdle({ closeTerminal: true });
      setNotice(
        locale === 'zh-TW'
          ? `已休眠並關閉 ${res.hibernated.length} 個閒置終端${res.skipped.length > 0 ? `（略過 ${res.skipped.length} 個）` : ''}。`
          : `Hibernated & closed ${res.hibernated.length} idle terminal(s)${res.skipped.length > 0 ? ` (${res.skipped.length} skipped)` : ''}.`,
      );
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleWake = async (sessionId: string) => {
    setBusyId(sessionId);
    setNotice(null);
    try {
      await onControlSession(sessionId, { type: 'wake' });
      await load();
      onJumpToSession(sessionId);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-background">
      <header className="safe-top flex min-h-13 shrink-0 items-center justify-between gap-2 border-b px-3 py-1">
        <div className="flex min-w-0 items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            className="ai-chat-touch-target size-8 shrink-0"
            onClick={onToggleSidebar}
            aria-label={t.toggleSidebar}
          >
            {isPhone ? <ChevronLeft className="size-5" /> : <PanelLeft className="size-4" />}
          </Button>
          <h1 className="truncate text-sm font-semibold">{t.navHibernation}</h1>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={idleCandidates.length === 0 || busyId === '__bulk__'}
          onClick={handleBulkHibernate}
          className="gap-1.5 text-xs tabular-nums"
        >
          <Moon className="size-3.5" />
          <span>
            {t.hibernateIdleAll} ({idleCandidates.length})
          </span>
        </Button>
      </header>

      <div className={isPhone ? 'mx-auto flex w-full max-w-4xl flex-1 flex-col gap-5 overflow-y-auto p-4 pb-24' : 'mx-auto flex w-full max-w-4xl flex-1 flex-col gap-5 overflow-y-auto p-4'}>
        {notice && (
          <Alert>
            <AlertDescription className="text-xs">{notice}</AlertDescription>
          </Alert>
        )}

        {/* Currently Hibernated Sessions */}
        <section className="flex flex-col gap-2">
          <h2 className="text-xs font-semibold text-muted-foreground">
            {t.hibernatedActiveTitle} ({active.length})
          </h2>
          {active.length === 0 ? (
            <p className="rounded-lg border border-dashed p-4 text-xs text-muted-foreground">
              {t.hibernationEmpty}
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {active.map((s) => (
                <div
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <UnreadDot unread={s.unread} label={t.filterUnread} />
                      <button
                        type="button"
                        onClick={() => onJumpToSession(s.id)}
                        className="truncate text-xs font-semibold hover:underline"
                      >
                        {s.title}
                      </button>
                      <span className="text-xs text-muted-foreground">{s.projectName}</span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <AttentionBadge attention={s.attention} locale={locale} compact />
                      <HibernatedTag hibernated={s.hibernated} locale={locale} />
                      {s.hibernated?.closedTerminal && (
                        <Badge variant="outline" className="gap-1 text-[10px]">
                          <Terminal className="size-2.5" />
                          {t.closedTerminalTag}
                        </Badge>
                      )}
                      <span className="text-[11px] text-muted-foreground tabular-nums">
                        {formatRelativeTime(s.hibernated?.at, locale)}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {s.hibernated?.resumeCommand && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => copyCommand(`act-${s.id}`, s.hibernated!.resumeCommand!)}
                        className="h-7 px-2 font-mono text-[11px] text-muted-foreground"
                        title={s.hibernated.resumeCommand}
                      >
                        {copiedId === `act-${s.id}` ? t.copiedResumeCmd : t.copyResumeCmd}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      disabled={busyId === s.id}
                      onClick={() => handleWake(s.id)}
                      className="gap-1.5 text-xs"
                    >
                      <RotateCcw className="size-3.5" />
                      <span>{t.recallSession}</span>
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Full Closed-Terminal / Hibernation History Log */}
        <section className="flex flex-col gap-2">
          <h2 className="text-xs font-semibold text-muted-foreground">
            {t.hibernationHistoryTitle} ({history.length})
          </h2>
          {history.length === 0 ? (
            <p className="text-xs text-muted-foreground">—</p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {history.map((entry) => (
                <div
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card/70 px-3 py-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onJumpToSession(entry.sessionId)}
                        className="truncate font-medium hover:underline"
                      >
                        {entry.title}
                      </button>
                      <span className="text-muted-foreground">{entry.projectName}</span>
                      {entry.closedTerminal && (
                        <Badge variant="outline" className="text-[10px]">
                          {t.closedTerminalTag}
                        </Badge>
                      )}
                      {entry.wokenAt ? (
                        <Badge variant="secondary" className="text-[10px]">
                          {t.wokenTag} · {formatRelativeTime(entry.wokenAt, locale)}
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-[10px] text-[var(--status-hibernated)]">
                          {t.hibernatedBadge}
                        </Badge>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                      {new Date(entry.hibernatedAt).toLocaleString(locale === 'zh-TW' ? 'zh-TW' : 'en-US')}
                      {entry.wokeIn ? ` → ${entry.wokeIn}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {entry.resumeCommand && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => copyCommand(`hist-${entry.id}`, entry.resumeCommand!)}
                        className="h-7 px-2 font-mono text-[11px] text-muted-foreground"
                        title={entry.resumeCommand}
                      >
                        {copiedId === `hist-${entry.id}` ? t.copiedResumeCmd : t.copyResumeCmd}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyId === entry.sessionId}
                      onClick={() => handleWake(entry.sessionId)}
                      className="h-7 gap-1 text-xs"
                    >
                      <RotateCcw className="size-3" />
                      <span>{t.recallSession}</span>
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
