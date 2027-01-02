import { useCallback, useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Bot,
  ChevronLeft,
  Clock,
  Moon,
  PanelLeft,
  Plus,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { api } from '@/lib/api';
import { formatRelativeTime, getMessages, type Locale } from '@/lib/i18n';
import { useImeGuard } from '@/lib/ime';
import { AttentionBadge, HibernatedTag, UnreadDot } from './StatusIndicators';
import { DailyUsageChart, ModelDonutChart, ProjectBarChart, TokenMixBar } from './UsageCharts';
import type {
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
 */
export function AiChatView({
  locale,
  isPhone = false,
  tree,
  onToggleSidebar,
  onJumpToSession,
  onAddTodo,
}: {
  locale: Locale;
  isPhone?: boolean;
  tree: WorkspaceTree | null;
  onToggleSidebar: () => void;
  onJumpToSession: (sessionId: string) => void;
  onAddTodo: (payload: { title: string; projectId?: string | null }) => Promise<void>;
}) {
  const t = getMessages(locale);
  const { compositionProps, isComposingEvent } = useImeGuard();
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<
    Array<{ id: string; role: 'user' | 'assistant'; text: string; actionSessionId?: string; mcpCta?: boolean }>
  >([
    {
      id: 'welcome',
      role: 'assistant',
      text:
        locale === 'zh-TW'
          ? '我可以幫你快速盤點正在等你的對話、查詢用量、搜尋訊息或新增待辦。需要透過外部 AI 工具連線本頁 MCP Pages，也可以直接點下方按鈕。'
          : 'I can triage waiting sessions, summarize usage, search conversations, or add to-dos. You can also connect this workspace via MCP Pages below.',
      mcpCta: true,
    },
  ]);

  const handleAsk = async () => {
    const q = input.trim();
    if (!q) return;
    setInput('');
    const userMsg = { id: `u-${Date.now()}`, role: 'user' as const, text: q };
    setMessages((prev) => [...prev, userMsg]);

    const lower = q.toLowerCase();
    let reply = '';
    let actionSessionId: string | undefined;
    let mcpCta = false;

    // Enforce hard boundary: refuse reply/approval requests
    if (/approve|批准|幫我回|reply on my behalf|替我回/i.test(q)) {
      reply =
        locale === 'zh-TW'
          ? '基於安全邊界，AI 助理不能替你回覆對話或批准權限。我可以幫你打開該對話，讓你親自確認送出。'
          : 'By safety policy, AI assistants cannot submit replies or approve permission prompts on your behalf. I can open the session for you to confirm directly.';
    } else if (/todo|待辦/i.test(q) && /add|加|新增|create/i.test(q)) {
      const title = q.replace(/^(add|create|新增|幫我加一個?|加一個?)\s*(todo|待辦)[:：]?\s*/i, '').trim() || q;
      await onAddTodo({ title });
      reply = locale === 'zh-TW' ? `已新增待辦：「${title}」。` : `Added to-do: "${title}".`;
    } else if (/mcp|ai-proxy|webmcp/i.test(lower)) {
      mcpCta = true;
      reply =
        locale === 'zh-TW'
          ? 'ai-chat 提供本機標準 MCP（stdio/HTTP）與 GitHub Pages 的 MCP Pages（WebMCP），點下方按鈕即可一鍵新增至本機 ai-proxy。'
          : 'ai-chat ships both a local MCP server (stdio/HTTP) and MCP Pages (WebMCP). Click below to register in your local ai-proxy.';
    } else if (/wait|等|急|attention|unread|未讀/i.test(q)) {
      const waiting = (tree?.projects || []).flatMap((p) =>
        p.sessions.filter((s) => s.attention === 'needs_input' || s.attention === 'needs_approval'),
      );
      if (waiting.length === 0) {
        reply = locale === 'zh-TW' ? '目前沒有等待回覆或批准的對話。' : 'No sessions are currently waiting for input or approval.';
      } else {
        actionSessionId = waiting[0].id;
        reply = waiting
          .slice(0, 6)
          .map((s) => `• [${t.attention[s.attention]}] ${s.projectName} / ${s.title}`)
          .join('\n');
      }
    } else {
      const res = await api.search(q);
      if (res.results.length === 0) {
        reply = locale === 'zh-TW' ? `找不到與「${q}」相關的對話或訊息。` : `No matching sessions or messages found for "${q}".`;
      } else {
        actionSessionId = res.results[0].sessionId;
        reply = res.results
          .slice(0, 5)
          .map((r) => `• ${r.title || r.kind}: ${r.snippet}`)
          .join('\n');
      }
    }

    setMessages((prev) => [
      ...prev,
      { id: `a-${Date.now()}`, role: 'assistant', text: reply, actionSessionId, mcpCta },
    ]);
  };

  const mcpConnectUrl =
    'https://yongjhih.github.io/ai-proxy/dashboard#add-url=https%3A%2F%2Fyongjhih.github.io%2Fai-chat%2Fmcp';

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-background">
      <ViewHeader title={t.aiChatTitle} onToggleSidebar={onToggleSidebar} toggleLabel={t.toggleSidebar} isPhone={isPhone} />
      <div className={isPhone ? 'mx-auto flex w-full max-w-3xl flex-1 flex-col gap-3 overflow-hidden p-4 pb-22' : 'mx-auto flex w-full max-w-3xl flex-1 flex-col gap-3 overflow-hidden p-4'}>
        <Alert>
          <ShieldCheck className="size-4" />
          <AlertDescription className="text-xs">{t.aiChatNotice}</AlertDescription>
        </Alert>

        <div className="flex flex-1 flex-col gap-3 overflow-y-auto py-1">
          {messages.map((m) => (
            <div
              key={m.id}
              className={m.role === 'user' ? 'flex justify-end' : 'flex justify-start'}
            >
              <div
                className={
                  m.role === 'user'
                    ? 'max-w-[82%] rounded-2xl rounded-br-sm bg-primary px-3.5 py-2.5 text-sm text-primary-foreground'
                    : 'max-w-[82%] rounded-2xl rounded-bl-sm border bg-card px-3.5 py-2.5 text-sm text-card-foreground'
                }
              >
                <div className="whitespace-pre-wrap">{m.text}</div>
                {m.actionSessionId && (
                  <div className="mt-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 gap-1 text-xs"
                      onClick={() => onJumpToSession(m.actionSessionId!)}
                    >
                      <Bot className="size-3.5" />
                      <span>{locale === 'zh-TW' ? '打開第一個相關對話' : 'Open top matching session'}</span>
                    </Button>
                  </div>
                )}
                {m.mcpCta && (
                  <div className="mt-2">
                    <a
                      href={mcpConnectUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-md border bg-secondary px-2.5 py-1.5 text-xs font-medium text-secondary-foreground hover:bg-accent"
                    >
                      <Plus className="size-3.5" />
                      <span>{t.mcpConnectLabel}</span>
                      <ArrowUpRight className="size-3.5" />
                    </a>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>

        <div className="flex items-center gap-2 border-t pt-3">
          <Input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            {...compositionProps}
            onKeyDown={(e) => {
              if (isComposingEvent(e)) return;
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAsk();
              }
            }}
            placeholder={t.aiChatPlaceholder}
          />
          <Button onClick={handleAsk} disabled={!input.trim()}>
            <Send className="size-4" />
          </Button>
        </div>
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
