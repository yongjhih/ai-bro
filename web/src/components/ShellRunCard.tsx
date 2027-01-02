import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Loader2,
  Quote,
  RotateCcw,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { formatRelativeTime, getMessages, type Locale } from '@/lib/i18n';
import type { ShellRun } from '@/lib/types';

const COLLAPSE_LINE_THRESHOLD = 14;

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '0ms';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const mins = Math.floor(ms / 60_000);
  const secs = Math.round((ms % 60_000) / 1000);
  return `${mins}m ${secs}s`;
}

function compactCwd(cwd: string): string {
  if (!cwd) return '';
  const parts = cwd.replace(/\\/g, '/').split('/').filter(Boolean);
  if (parts.length <= 2) return cwd;
  return `…/${parts.slice(-2).join('/')}`;
}

export function ShellRunCard({
  run,
  locale,
  onCancel,
  onRerun,
  onQuoteToAi,
  onDelete,
}: {
  run: ShellRun;
  locale: Locale;
  onCancel: (runId: string) => void;
  onRerun: (command: string) => void;
  onQuoteToAi: (run: ShellRun) => void;
  onDelete: (runId: string) => void;
}) {
  const t = getMessages(locale);
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const lines = useMemo(() => (run.output ? run.output.split('\n') : []), [run.output]);
  const isLong = lines.length > COLLAPSE_LINE_THRESHOLD;
  const shouldShowFull = expanded || run.status === 'running' || !isLong;
  const displayedOutput = useMemo(() => {
    if (!run.output) return '';
    if (shouldShowFull) return run.output;
    return lines.slice(0, COLLAPSE_LINE_THRESHOLD).join('\n');
  }, [run.output, shouldShowFull, lines]);

  const handleCopy = async () => {
    const text = run.output ? `$ ${run.command}\n${run.output}` : `$ ${run.command}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // clipboard unavailable
    }
  };

  const isRunning = run.status === 'running';
  const isOk = run.status === 'completed';
  const isFailed = run.status === 'failed' || run.status === 'timed_out';

  return (
    <div
      data-testid={`shell-run-card-${run.id}`}
      data-shell-status={run.status}
      aria-live={isRunning ? 'polite' : 'off'}
      className="flex w-full min-w-0 flex-col items-stretch"
    >
      <div className="min-w-0 max-w-full overflow-hidden rounded-xl border border-border/80 bg-card/90 shadow-2xs sm:max-w-[min(90%,78ch)]">
        {/* Header: prompt command + status pill */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/40 px-3 py-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Terminal className="size-3.5 shrink-0 text-[var(--status-waiting)]" aria-hidden="true" />
            <code className="min-w-0 flex-1 break-all font-mono text-xs font-semibold text-foreground">
              <span className="mr-1 select-none text-[var(--status-waiting)]">$</span>
              {run.command}
            </code>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 tabular-nums">
            {isRunning && (
              <>
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-waiting)]/12 px-2 py-0.5 text-[11px] font-medium text-[var(--status-waiting)]">
                  <Loader2 className="size-3 animate-spin" />
                  <span>{t.shellRunning}</span>
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-testid={`shell-cancel-btn-${run.id}`}
                  onClick={() => onCancel(run.id)}
                  className="h-6 gap-1 rounded-full border-destructive/40 px-2 text-[11px] text-destructive hover:bg-destructive/10 hover:text-destructive"
                >
                  <Square className="size-2.5 fill-current" />
                  <span>{t.shellStopBtn}</span>
                </Button>
              </>
            )}

            {isOk && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-running)]/12 px-2 py-0.5 text-[11px] font-medium text-[var(--status-running)]">
                <Check className="size-3" />
                <span>0</span>
                <span className="opacity-75">· {formatDuration(run.durationMs)}</span>
              </span>
            )}

            {isFailed && (
              <span className="inline-flex items-center gap-1 rounded-full bg-destructive/12 px-2 py-0.5 text-[11px] font-medium text-destructive">
                <AlertCircle className="size-3" />
                <span>
                  {run.status === 'timed_out'
                    ? t.shellTimedOut
                    : run.exitCode !== null
                      ? t.shellExitCode(run.exitCode)
                      : run.signal || 'error'}
                </span>
                <span className="opacity-75">· {formatDuration(run.durationMs)}</span>
              </span>
            )}

            {run.status === 'cancelled' && (
              <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                <span>{t.shellCancelled}</span>
                <span className="opacity-75">· {formatDuration(run.durationMs)}</span>
              </span>
            )}
          </div>
        </div>

        {/* Output body */}
        <div className="min-w-0 max-w-full bg-background/60 px-3 py-2">
          {displayedOutput ? (
            <pre
              data-testid={`shell-run-output-${run.id}`}
              className="max-h-72 overflow-y-auto whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-foreground/90"
            >
              {displayedOutput}
            </pre>
          ) : !isRunning ? (
            <p className="font-mono text-[11px] italic text-muted-foreground">{t.shellNoOutput}</p>
          ) : null}

          {run.error && (
            <p className="mt-1.5 font-mono text-[11px] text-destructive">{run.error}</p>
          )}

          {run.truncated && (
            <p className="mt-1.5 text-[11px] text-muted-foreground">{t.shellTruncated}</p>
          )}

          {isLong && !isRunning && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
            >
              {expanded ? (
                <>
                  <ChevronDown className="size-3" />
                  <span>{t.shellShowLess}</span>
                </>
              ) : (
                <>
                  <ChevronRight className="size-3" />
                  <span>{t.shellShowMore(lines.length)}</span>
                </>
              )}
            </button>
          )}
        </div>

        {/* Footer: cwd + timestamp + actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 bg-muted/20 px-3 py-1.5 text-[11px] text-muted-foreground">
          <div className="flex min-w-0 items-center gap-2 truncate tabular-nums">
            {run.cwd && (
              <span className="truncate font-mono text-[10px]" title={run.cwd}>
                {compactCwd(run.cwd)}
              </span>
            )}
            <span>·</span>
            <span className="shrink-0">{formatRelativeTime(run.createdAt, locale)}</span>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={handleCopy}
              title={t.shellCopyOutput}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {copied ? <Check className="size-3 text-[var(--status-running)]" /> : <Copy className="size-3" />}
              <span className="hidden sm:inline">{copied ? t.shellCopied : t.shellCopyOutput}</span>
            </button>
            <button
              type="button"
              data-testid={`shell-quote-btn-${run.id}`}
              onClick={() => onQuoteToAi(run)}
              title={t.shellQuoteToAi}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <Quote className="size-3" />
              <span>{t.shellQuoteToAi}</span>
            </button>
            {!isRunning && (
              <button
                type="button"
                data-testid={`shell-rerun-btn-${run.id}`}
                onClick={() => onRerun(run.command)}
                title={t.shellRerun}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <RotateCcw className="size-3" />
                <span className="hidden sm:inline">{t.shellRerun}</span>
              </button>
            )}
            <button
              type="button"
              data-testid={`shell-delete-btn-${run.id}`}
              onClick={() => onDelete(run.id)}
              title={t.shellDismiss}
              aria-label={t.shellDismiss}
              className={cn(
                'inline-flex items-center rounded p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive',
              )}
            >
              <Trash2 className="size-3" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
