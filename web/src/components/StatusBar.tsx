import { BarChart3, CheckCircle2, Globe, Loader2, Moon, Settings, ShieldCheck, ShieldAlert } from 'lucide-react';
import { getMessages, type Locale } from '@/lib/i18n';
import type { HealthInfo, WorkspaceTree } from '@/lib/types';
import type { AppView } from '@/components/SidebarTree';
import { cn } from '@/lib/utils';

export function formatCompactTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

export function StatusBar({
  tree,
  health,
  locale,
  isRemote,
  onSelectView,
  onOpenClients,
  onOpenSettings,
}: {
  tree: WorkspaceTree | null;
  health: HealthInfo | null;
  locale: Locale;
  isRemote: boolean;
  onSelectView: (view: AppView) => void;
  onOpenClients: () => void;
  onOpenSettings?: () => void;
}) {
  const t = getMessages(locale);
  const counts = tree?.counts;
  const usage = tree?.usageSummary;
  const progress = tree?.progress;
  const billing = health?.billing;
  const authSummary = health?.authSummary;

  const totalTokens = usage?.totalTokens || 0;
  const costUSD = usage?.costUSD || 0;
  const authorizedCount = authSummary
    ? Math.max(authSummary.approvedOrigins, authSummary.activeSessions)
    : 0;
  const pendingCount = authSummary?.pendingOrigins || 0;

  return (
    <footer
      data-testid="app-status-bar"
      className="safe-bottom safe-x hidden min-h-7 shrink-0 items-center justify-between gap-2 border-t bg-muted/35 px-3 py-1 text-[11px] text-muted-foreground select-none sm:flex"
    >
      {/* Left: Connection + live session pulse */}
      <div className="flex min-w-0 items-center gap-3 overflow-hidden">
        <span className="inline-flex shrink-0 items-center gap-1.5 font-medium text-foreground/85">
          {isRemote ? (
            <Globe className="size-3 text-primary" />
          ) : (
            <span className="size-2 rounded-full bg-[var(--status-active)]" />
          )}
          <span>{isRemote ? t.statusRemote : t.statusLocal}</span>
        </span>

        {progress && !progress.complete && progress.total > 0 && (
          <span className="inline-flex shrink-0 items-center gap-1 tabular-nums text-muted-foreground">
            <Loader2 className="size-3 animate-spin" />
            {t.indexing(progress.indexed, progress.total)}
          </span>
        )}

        {counts && (
          <div className="hidden items-center gap-2 sm:flex">
            {counts.waiting > 0 && (
              <button
                type="button"
                onClick={() => onSelectView('chat')}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium tabular-nums text-[var(--status-waiting)] transition-colors hover:bg-[var(--status-waiting)]/12"
              >
                <span className="size-1.5 rounded-full bg-[var(--status-waiting)]" />
                {t.statusWaitingCount(counts.waiting)}
              </button>
            )}
            {counts.running > 0 && (
              <button
                type="button"
                onClick={() => onSelectView('chat')}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium tabular-nums text-[var(--status-active)] transition-colors hover:bg-[var(--status-active)]/12"
              >
                <span className="size-1.5 animate-pulse rounded-full bg-[var(--status-active)]" />
                {t.statusRunningCount(counts.running)}
              </button>
            )}
            {counts.hibernated > 0 && (
              <button
                type="button"
                onClick={() => onSelectView('hibernation')}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 tabular-nums text-[var(--status-hibernated)] transition-colors hover:bg-[var(--status-hibernated)]/12"
              >
                <Moon className="size-3" />
                {t.statusHibernatedCount(counts.hibernated)}
              </button>
            )}
            {counts.waiting === 0 && counts.running === 0 && (
              <span className="inline-flex items-center gap-1 text-muted-foreground/85">
                <CheckCircle2 className="size-3 text-[var(--status-active)]/80" />
                <span>{counts.total} {t.navChats}</span>
              </span>
            )}
          </div>
        )}
      </div>

      {/* Right: Total Usage + Billing + Authorized Web Clients */}
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          data-testid="status-bar-usage"
          onClick={() => onSelectView('usage')}
          title={
            usage
              ? `${t.tokensInput}: ${usage.inputTokens.toLocaleString()} · ${t.tokensOutput}: ${usage.outputTokens.toLocaleString()} · ${t.tokensCacheRead}: ${usage.cacheReadTokens.toLocaleString()}`
              : t.globalUsage
          }
          className="inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 tabular-nums transition-colors hover:bg-muted hover:text-foreground"
        >
          <BarChart3 className="size-3 text-primary/85" />
          <span className="hidden md:inline">{t.statusTotalUsage}</span>
          <span className="font-medium text-foreground">{formatCompactTokens(totalTokens)} tok</span>
          {costUSD > 0 ? (
            <span className="text-muted-foreground">· ${costUSD.toFixed(2)}</span>
          ) : billing?.includedInPlan ? (
            <span className="hidden rounded bg-muted px-1 py-px text-[10px] lg:inline">
              {t.billingSubscription}
            </span>
          ) : null}
        </button>

        {!isRemote && (
          <button
            type="button"
            data-testid="status-bar-clients"
            onClick={onOpenClients}
            className={cn(
              'inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 tabular-nums transition-colors hover:bg-muted hover:text-foreground',
              pendingCount > 0 && 'font-medium text-[var(--status-waiting)]',
            )}
          >
            {pendingCount > 0 ? (
              <ShieldAlert className="size-3 text-[var(--status-waiting)]" />
            ) : (
              <ShieldCheck className={cn('size-3', authorizedCount > 0 ? 'text-[var(--status-active)]' : 'text-muted-foreground')} />
            )}
            <span>
              {pendingCount > 0
                ? t.statusPendingClients(pendingCount)
                : t.statusClientsLabel(authorizedCount)}
            </span>
          </button>
        )}

        {onOpenSettings && (
          <button
            type="button"
            data-testid="status-bar-settings"
            onClick={onOpenSettings}
            title={t.settingsTitle}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-muted hover:text-foreground"
          >
            <Settings className="size-3" />
            <span className="hidden sm:inline">{t.settingsTitle}</span>
          </button>
        )}
      </div>
    </footer>
  );
}
