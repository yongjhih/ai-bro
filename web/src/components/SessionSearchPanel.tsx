import { memo, useEffect, useRef, useState } from 'react';
import { Brain, ChevronDown, ChevronUp, Loader2, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { formatRelativeTime, getMessages, type Locale } from '@/lib/i18n';
import { useImeGuard } from '@/lib/ime';
import type { SessionSearchResultItem, SessionSearchRole } from '@/lib/types';

const RENDER_PAGE_SIZE = 30;

function HighlightedSnippet({
  snippet,
  matchStart,
  matchLength,
}: {
  snippet: string;
  matchStart: number;
  matchLength: number;
}) {
  if (matchStart < 0 || matchLength <= 0 || matchStart >= snippet.length) {
    return <span>{snippet}</span>;
  }
  const before = snippet.slice(0, matchStart);
  const hit = snippet.slice(matchStart, matchStart + matchLength);
  const after = snippet.slice(matchStart + matchLength);
  return (
    <span>
      {before}
      <mark className="rounded-xs bg-primary/25 px-0.5 font-medium text-foreground">{hit}</mark>
      {after}
    </span>
  );
}

interface SessionSearchPanelProps {
  query: string;
  role: SessionSearchRole;
  includeThinking: boolean;
  results: SessionSearchResultItem[];
  totalCount: number;
  hasMoreServer: boolean;
  loading: boolean;
  activeResultId: string | null;
  listExpanded: boolean;
  locale: Locale;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onQueryChange: (q: string) => void;
  onRoleChange: (role: SessionSearchRole) => void;
  onIncludeThinkingChange: (next: boolean) => void;
  onToggleListExpanded: () => void;
  onLoadMoreServer: () => void;
  onSelectResult: (item: SessionSearchResultItem) => void;
  onClose: () => void;
}

export const SessionSearchPanel = memo(function SessionSearchPanel({
  query,
  role,
  includeThinking,
  results,
  totalCount,
  hasMoreServer,
  loading,
  activeResultId,
  listExpanded,
  locale,
  inputRef,
  onQueryChange,
  onRoleChange,
  onIncludeThinkingChange,
  onToggleListExpanded,
  onLoadMoreServer,
  onSelectResult,
  onClose,
}: SessionSearchPanelProps) {
  const t = getMessages(locale);
  const { compositionProps, isComposingEvent } = useImeGuard();
  const [visibleLimit, setVisibleLimit] = useState(RENDER_PAGE_SIZE);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  // Reset incremental render window whenever query/filters change
  useEffect(() => {
    setVisibleLimit(RENDER_PAGE_SIZE);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [query, role, includeThinking]);

  const visibleResults = results.slice(0, visibleLimit);
  const hasMoreLocal = visibleLimit < results.length;
  const remainingCount = Math.max(0, totalCount - visibleResults.length);

  // Incremental rendering + incremental server fetch via IntersectionObserver
  useEffect(() => {
    if (!listExpanded || (!hasMoreLocal && !hasMoreServer)) return;
    const node = sentinelRef.current;
    const root = scrollContainerRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        if (hasMoreLocal) {
          setVisibleLimit((n) => n + RENDER_PAGE_SIZE);
        } else if (hasMoreServer && !loading) {
          onLoadMoreServer();
        }
      },
      { root, rootMargin: '120px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [listExpanded, hasMoreLocal, hasMoreServer, loading, onLoadMoreServer]);

  const handleLoadMoreClick = () => {
    if (hasMoreLocal) {
      setVisibleLimit((n) => n + RENDER_PAGE_SIZE);
    } else if (hasMoreServer && !loading) {
      onLoadMoreServer();
    }
  };

  const roleTabs: Array<{ id: SessionSearchRole; label: string }> = [
    { id: 'all', label: t.searchRoleAll },
    { id: 'user', label: t.searchRoleUser },
    { id: 'assistant', label: t.searchRoleAssistant },
  ];

  return (
    <div
      data-testid="session-search-bar"
      onMouseDown={(e) => e.stopPropagation()}
      className="flex shrink-0 flex-col border-b bg-muted/35"
    >
      {/* Row 1: Search input + status + list collapse + close */}
      <div className="flex items-center gap-2 px-4 pt-2 pb-1.5">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={inputRef}
            data-testid="session-search-input"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            {...compositionProps}
            onKeyDown={(e) => {
              if (isComposingEvent(e)) return;
              if (e.key === 'Escape') {
                e.stopPropagation();
                onClose();
              } else if (e.key === 'Enter' && visibleResults.length > 0) {
                e.preventDefault();
                const curIdx = activeResultId
                  ? visibleResults.findIndex((r) => r.id === activeResultId)
                  : -1;
                const nextIdx = e.shiftKey
                  ? (curIdx - 1 + visibleResults.length) % visibleResults.length
                  : (curIdx + 1) % visibleResults.length;
                onSelectResult(visibleResults[nextIdx]);
              }
            }}
            placeholder={t.searchInSessionPlaceholder}
            className="h-8 bg-background pl-8 text-xs"
            autoFocus
          />
        </div>

        <span
          data-testid="session-search-count"
          className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground"
        >
          {loading ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : query.trim() ? (
            totalCount > 0 ? (
              t.searchMatchesCount(totalCount)
            ) : (
              t.noSearchMatches
            )
          ) : null}
        </span>

        {query.trim() && totalCount > 0 && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="session-search-toggle-list"
            className="h-7 gap-1 px-2 text-[11px]"
            onClick={onToggleListExpanded}
          >
            {listExpanded ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
            <span>{listExpanded ? t.searchHideResultsList : t.searchShowResultsList}</span>
          </Button>
        )}

        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7"
          onClick={onClose}
          title={t.cancel}
          aria-label={t.cancel}
        >
          <X className="size-3.5" />
        </Button>
      </div>

      {/* Row 2: Role filter pills (All / My messages / AI messages) + Include thinking toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-2">
        <div className="flex items-center gap-1" role="group" aria-label="Search role filter">
          {roleTabs.map((tab) => {
            const active = role === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={`session-search-role-${tab.id}`}
                onClick={() => onRoleChange(tab.id)}
                className={cn(
                  'rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors',
                  active
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-background/80 text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={includeThinking}
          data-testid="session-search-include-thinking"
          onClick={() => onIncludeThinkingChange(!includeThinking)}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors',
            includeThinking
              ? 'border-primary/50 bg-primary/12 text-primary'
              : 'border-border bg-background/70 text-muted-foreground hover:text-foreground',
          )}
        >
          <Brain className="size-3" />
          <span>{t.searchIncludeThinking}</span>
        </button>
      </div>

      {/* Row 3: Incrementally rendered message results list */}
      {query.trim() && listExpanded && (
        <div
          ref={scrollContainerRef}
          data-testid="session-search-results"
          className="max-h-64 divide-y overflow-y-auto border-t bg-background/95"
        >
          {visibleResults.length === 0 && !loading ? (
            <div className="px-4 py-4 text-center text-xs text-muted-foreground">
              {t.noSearchMatches}
            </div>
          ) : (
            <>
              {visibleResults.map((item) => {
                const isSelected = activeResultId === item.id;
                const isUser = item.role === 'user';
                return (
                  <button
                    key={`${item.id}-${item.messageIndex ?? item.streamIndex ?? 0}`}
                    type="button"
                    data-testid={`session-search-item-${item.id}`}
                    onClick={() => onSelectResult(item)}
                    className={cn(
                      'flex w-full flex-col gap-1 px-4 py-2 text-left transition-colors hover:bg-accent/60',
                      isSelected && 'bg-primary/10',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={cn(
                            'rounded px-1.5 py-0.5 text-[10px] font-semibold',
                            isUser
                              ? 'bg-primary/15 text-primary'
                              : 'bg-muted text-muted-foreground',
                          )}
                        >
                          {isUser ? t.roleMe : t.roleAi}
                        </span>
                        {item.matchedIn !== 'text' && (
                          <span className="rounded border px-1.5 py-0.5 text-[10px] text-muted-foreground">
                            {item.matchedIn === 'thinking'
                              ? t.matchedInThinking
                              : t.matchedInTool}
                          </span>
                        )}
                      </div>
                      {item.timestamp && (
                        <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">
                          {formatRelativeTime(item.timestamp, locale)}
                        </span>
                      )}
                    </div>
                    <div className="line-clamp-2 text-xs leading-relaxed text-foreground">
                      <HighlightedSnippet
                        snippet={item.snippet}
                        matchStart={item.matchStart}
                        matchLength={item.matchLength}
                      />
                    </div>
                  </button>
                );
              })}

              {(hasMoreLocal || hasMoreServer) && (
                <div ref={sentinelRef} className="flex items-center justify-center p-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    data-testid="session-search-load-more"
                    disabled={loading}
                    onClick={handleLoadMoreClick}
                    className="h-7 gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                  >
                    {loading && <Loader2 className="size-3 animate-spin" />}
                    <span>{t.searchLoadMore(remainingCount)}</span>
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
});
