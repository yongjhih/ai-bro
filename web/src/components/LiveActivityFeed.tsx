import { Check, ListChecks, Square } from 'lucide-react';
import { getMessages, type Locale } from '@/lib/i18n';
import type { LiveActivity } from '@/lib/types';
import { cn } from '@/lib/utils';

/**
 * Real-time CLI-style live execution feed rendered at the bottom of an active conversation:
 * - Shows latest thought summary
 * - Grouped tool execution steps (Explored N files, Edited, Ran, Checked task)
 * - Live checklist (update_steps / TodoWrite) with done / in_progress / pending icons
 * - One-click Stop Thinking / Interrupt button
 */
export function LiveActivityFeed({
  liveActivity,
  locale,
  onInterrupt,
  interrupting = false,
}: {
  liveActivity?: LiveActivity | null;
  locale: Locale;
  onInterrupt?: () => void;
  interrupting?: boolean;
}) {
  const t = getMessages(locale);
  const actions = liveActivity?.actions || [];
  const steps = liveActivity?.steps || [];
  const thought = liveActivity?.thought || null;
  const hasRichFeed = Boolean(thought || actions.length > 0 || steps.length > 0);

  const stopButton = onInterrupt ? (
    <button
      type="button"
      data-testid="stop-thinking-btn"
      onClick={onInterrupt}
      disabled={interrupting}
      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-destructive/40 bg-destructive/10 px-2 py-0.5 font-sans text-[11px] font-medium text-destructive transition-colors hover:bg-destructive/20 disabled:opacity-50"
      title={t.stopThinking}
    >
      <Square className="size-2.5 fill-current" />
      <span>{interrupting ? t.stoppingThinking : t.stopThinking}</span>
    </button>
  ) : null;

  if (!hasRichFeed) {
    return (
      <div className="flex flex-col items-start gap-1" role="status" aria-live="polite">
        <div className="inline-flex max-w-[min(82%,72ch)] items-center gap-2.5 rounded-2xl rounded-bl-sm border bg-card px-3.5 py-2.5 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1" aria-hidden="true">
            <span className="ai-bro-typing-dot size-1.5 rounded-full bg-[var(--status-running)]" />
            <span className="ai-bro-typing-dot size-1.5 rounded-full bg-[var(--status-running)]" />
            <span className="ai-bro-typing-dot size-1.5 rounded-full bg-[var(--status-running)]" />
          </span>
          <span className="font-medium text-foreground">
            {liveActivity?.kind === 'tool' && liveActivity.toolName
              ? t.liveRunningTool(liveActivity.toolName)
              : liveActivity?.kind === 'replying'
                ? t.liveReplying
                : t.liveThinking}
          </span>
          {liveActivity?.detail && (
            <span className="hidden max-w-md truncate text-[11px] text-muted-foreground sm:inline">
              {liveActivity.detail}
            </span>
          )}
          {stopButton}
        </div>
      </div>
    );
  }

  const doneCount = steps.filter((s) => s.status === 'done').length;

  return (
    <div
      data-testid="live-activity-feed"
      role="status"
      aria-live="polite"
      className="flex flex-col items-start gap-1"
    >
      <div className="flex w-full max-w-[min(88%,78ch)] flex-col gap-1.5 rounded-2xl rounded-bl-sm border bg-card/95 px-3.5 py-2.5 font-mono text-xs text-card-foreground">
        {/* Live status header + one-click Stop Thinking button */}
        <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1" aria-hidden="true">
              <span className="ai-bro-typing-dot size-1.5 rounded-full bg-[var(--status-running)]" />
              <span className="ai-bro-typing-dot size-1.5 rounded-full bg-[var(--status-running)]" />
              <span className="ai-bro-typing-dot size-1.5 rounded-full bg-[var(--status-running)]" />
            </span>
            <span className="font-sans font-medium text-foreground">
              {liveActivity?.kind === 'tool' && liveActivity.toolName
                ? t.liveRunningTool(liveActivity.toolName)
                : liveActivity?.kind === 'replying'
                  ? t.liveReplying
                  : t.liveThinking}
            </span>
          </div>
          {stopButton}
        </div>

        {/* Thought summary */}
        {thought && (
          <div className="flex items-start gap-2 text-[11px] leading-relaxed text-muted-foreground">
            <span className="mt-1 size-1.5 shrink-0 rounded-full border border-muted-foreground/70" />
            <span className="line-clamp-2 break-words">
              <span className="text-foreground/80">Thought</span> ({thought})
            </span>
          </div>
        )}

        {/* Grouped live tool actions */}
        {actions.length > 0 && (
          <div className="flex flex-col gap-1">
            {actions.map((act) => {
              const isRunning = act.status === 'running';
              return (
                <div
                  key={act.id}
                  className="flex items-baseline gap-2 text-[11px] leading-snug"
                >
                  <span
                    className={cn(
                      'mt-0.5 size-1.5 shrink-0 rounded-full',
                      isRunning
                        ? 'animate-pulse bg-[var(--status-waiting)]'
                        : 'bg-[var(--status-running)]',
                    )}
                  />
                  <span className="min-w-0 break-words">
                    <span className="font-semibold text-[var(--status-waiting)]">
                      {act.label}
                    </span>
                    {act.detail && (
                      <span className="text-muted-foreground"> ({act.detail})</span>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {/* Live steps checklist (update_steps / TodoWrite) */}
        {steps.length > 0 && (
          <div className="mt-0.5 flex flex-col gap-1 border-t border-border/60 pt-1.5">
            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground tabular-nums">
              <ListChecks className="size-3.5 shrink-0 text-primary" />
              <span className="font-semibold text-foreground">
                {doneCount}/{steps.length} steps
              </span>
            </div>
            <div className="flex flex-col gap-0.5 pl-4">
              {steps.map((st, idx) => {
                const isDone = st.status === 'done';
                const isActive = st.status === 'in_progress';
                return (
                  <div
                    key={`${idx}-${st.title}`}
                    className={cn(
                      'flex items-center gap-2 text-[11px] leading-snug',
                      isActive
                        ? 'font-semibold text-[var(--status-waiting)]'
                        : isDone
                          ? 'text-muted-foreground line-through opacity-75'
                          : 'text-muted-foreground',
                    )}
                  >
                    {isDone ? (
                      <Check className="size-3 shrink-0 text-[var(--status-running)]" />
                    ) : isActive ? (
                      <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-[var(--status-waiting)]" />
                    ) : (
                      <span className="size-1.5 shrink-0 rounded-full border border-muted-foreground/60" />
                    )}
                    <span className="truncate">{st.title}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
