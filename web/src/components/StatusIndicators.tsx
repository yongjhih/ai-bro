import {
  AlertCircle,
  Check,
  CheckCheck,
  Clock,
  Loader2,
  MessageSquareMore,
  Moon,
  ShieldAlert,
  Square,
  XCircle,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { AttentionState, DeliveryState, HibernatedInfo } from '@/lib/types';
import { getMessages, type Locale } from '@/lib/i18n';

const ATTENTION_META: Record<
  AttentionState,
  { colorClass: string; dotClass: string; Icon: typeof Clock }
> = {
  needs_input: {
    colorClass: 'text-[var(--status-waiting)] border-[var(--status-waiting)]/30 bg-[var(--status-waiting)]/10',
    dotClass: 'bg-[var(--status-waiting)]',
    Icon: MessageSquareMore,
  },
  needs_approval: {
    colorClass: 'text-[var(--status-approval)] border-[var(--status-approval)]/30 bg-[var(--status-approval)]/10',
    dotClass: 'bg-[var(--status-approval)]',
    Icon: ShieldAlert,
  },
  running: {
    colorClass: 'text-[var(--status-running)] border-[var(--status-running)]/30 bg-[var(--status-running)]/10',
    dotClass: 'bg-[var(--status-running)]',
    Icon: Loader2,
  },
  idle: {
    colorClass: 'text-muted-foreground border-border bg-muted/60',
    dotClass: 'bg-[var(--status-idle)]',
    Icon: Clock,
  },
  ended: {
    colorClass: 'text-muted-foreground border-border bg-muted/40',
    dotClass: 'bg-[var(--status-ended)]',
    Icon: Square,
  },
  error: {
    colorClass: 'text-destructive border-destructive/30 bg-destructive/10',
    dotClass: 'bg-[var(--status-error)]',
    Icon: AlertCircle,
  },
};

export function AttentionBadge({
  attention,
  locale,
  compact = false,
}: {
  attention: AttentionState;
  locale: Locale;
  compact?: boolean;
}) {
  const t = getMessages(locale);
  const meta = ATTENTION_META[attention] || ATTENTION_META.idle;
  const Icon = meta.Icon;

  if (compact) {
    return (
      <span
        className={cn(
          'inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[11px] font-medium leading-none',
          meta.colorClass,
        )}
        title={t.attention[attention]}
      >
        <Icon className={cn('size-3 shrink-0', attention === 'running' && 'animate-spin')} />
        <span>{t.attention[attention]}</span>
      </span>
    );
  }

  return (
    <Badge variant="outline" className={cn('gap-1.5 font-medium', meta.colorClass)}>
      <Icon className={cn('size-3 shrink-0', attention === 'running' && 'animate-spin')} />
      {t.attention[attention]}
    </Badge>
  );
}

/**
 * Unread indicator: always rendered independently from attention and hibernation.
 */
export function UnreadDot({ unread, label }: { unread: boolean; label: string }) {
  if (!unread) return null;
  return (
    <span
      className="inline-block size-2 shrink-0 rounded-full bg-primary"
      aria-label={label}
      title={label}
    />
  );
}

/**
 * Hibernation indicator: strictly orthogonal — NEVER replaces or covers attention or unread.
 */
export function HibernatedTag({
  hibernated,
  locale,
}: {
  hibernated: HibernatedInfo | null;
  locale: Locale;
}) {
  if (!hibernated) return null;
  const t = getMessages(locale);
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full border border-[var(--status-hibernated)]/30 bg-[var(--status-hibernated)]/10 px-1.5 py-0.5 text-[11px] font-medium leading-none text-[var(--status-hibernated)]"
      title={t.hibernatedBadge}
    >
      <Moon className="size-2.5 shrink-0" />
      <span>{t.hibernatedBadge}</span>
    </span>
  );
}

export function DeliveryBadge({
  delivery,
  locale,
  error,
}: {
  delivery: DeliveryState;
  locale: Locale;
  error?: string | null;
}) {
  const t = getMessages(locale);
  const label = t.delivery[delivery] || delivery;

  const icon =
    delivery === 'sending' ? (
      <Loader2 className="size-3 animate-spin" />
    ) : delivery === 'queued' ? (
      <Clock className="size-3" />
    ) : delivery === 'delivered' ? (
      <Check className="size-3" />
    ) : delivery === 'read_by_ai' ? (
      <CheckCheck className="size-3" />
    ) : (
      <XCircle className="size-3" />
    );

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 text-[11px] font-medium',
        delivery === 'failed'
          ? 'rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-red-700 dark:border-red-800/70 dark:bg-red-950/90 dark:text-red-200'
          : delivery === 'read_by_ai'
            ? 'text-primary-foreground'
            : 'text-primary-foreground/85',
      )}
      title={error || label}
    >
      {icon}
      <span>{label}</span>
    </span>
  );
}
