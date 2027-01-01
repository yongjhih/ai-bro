import { type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink, GitBranch, GitMerge, GitPullRequest, Globe } from 'lucide-react';
import { api } from '@/lib/api';
import { getMessages, type Locale } from '@/lib/i18n';
import type { GithubPrDetail, LinkPreviewData } from '@/lib/types';
import { cn } from '@/lib/utils';

const previewCache = new Map<string, LinkPreviewData>();
const CARD_WIDTH = 320;
const HOVER_OPEN_DELAY_MS = 260;
const HOVER_CLOSE_DELAY_MS = 350;

export function PrStatePill({ state, locale }: { state: string; locale: Locale }) {
  const t = getMessages(locale);
  const normalized = String(state || 'OPEN').toUpperCase();
  const label =
    normalized === 'MERGED'
      ? t.prMerged
      : normalized === 'CLOSED'
        ? t.prClosed
        : normalized === 'DRAFT'
          ? t.prDraft
          : t.prOpen;

  const colorStyle =
    normalized === 'MERGED'
      ? 'border-[var(--status-hibernated)]/40 bg-[var(--status-hibernated)]/12 text-[var(--status-hibernated)]'
      : normalized === 'CLOSED'
        ? 'border-[var(--status-error)]/40 bg-[var(--status-error)]/12 text-[var(--status-error)]'
        : normalized === 'DRAFT'
          ? 'border-[var(--status-idle)]/40 bg-[var(--status-idle)]/12 text-[var(--status-idle)]'
          : 'border-[var(--status-running)]/40 bg-[var(--status-running)]/12 text-[var(--status-running)]';

  const Icon = normalized === 'MERGED' ? GitMerge : GitPullRequest;

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold leading-none',
        colorStyle,
      )}
    >
      <Icon className="size-2.5 shrink-0" />
      <span>{label}</span>
    </span>
  );
}

function PrPreviewBody({ pr, locale }: { pr: GithubPrDetail; locale: Locale }) {
  const t = getMessages(locale);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate font-mono text-[10px] text-muted-foreground">
          {pr.repo}#{pr.number}
        </span>
        <PrStatePill state={pr.state} locale={locale} />
      </div>
      <div className="line-clamp-2 text-xs font-semibold leading-snug text-popover-foreground">
        {pr.title}
      </div>
      {(pr.headRefName || pr.baseRefName) && (
        <div className="flex items-center gap-1 truncate font-mono text-[10px] text-muted-foreground">
          <GitBranch className="size-3 shrink-0" />
          <span className="truncate">
            {pr.headRefName} → {pr.baseRefName}
          </span>
        </div>
      )}
      <div className="flex items-center justify-between gap-2 pt-0.5 text-[10px] tabular-nums text-muted-foreground">
        <div className="flex items-center gap-2 font-mono">
          <span className="text-[var(--status-running)]">+{pr.additions}</span>
          <span className="text-[var(--status-error)]">-{pr.deletions}</span>
          <span>· {t.prFilesChanged(pr.changedFiles)}</span>
        </div>
        {pr.author && <span className="truncate">@{pr.author}</span>}
      </div>
    </div>
  );
}

export function HoverPreviewLink({
  href,
  children,
  className,
  locale,
  previewLoader = api.linkPreview,
  openDelayMs = HOVER_OPEN_DELAY_MS,
}: {
  href: string;
  children: ReactNode;
  className?: string;
  locale: Locale;
  previewLoader?: (url: string) => Promise<LinkPreviewData>;
  openDelayMs?: number;
}) {
  const t = getMessages(locale);
  const linkRef = useRef<HTMLAnchorElement | null>(null);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const overLinkRef = useRef(false);
  const overCardRef = useRef(false);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; above: boolean } | null>(null);
  const [data, setData] = useState<LinkPreviewData | null>(() => previewCache.get(href) || null);
  const [loading, setLoading] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    return () => {
      if (openTimerRef.current) window.clearTimeout(openTimerRef.current);
      if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    };
  }, []);

  const clearTimers = () => {
    if (openTimerRef.current) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const computePosition = () => {
    const rect = linkRef.current?.getBoundingClientRect();
    if (!rect) return;
    const margin = 12;
    const viewportW = window.innerWidth || 1280;
    const viewportH = window.innerHeight || 800;
    const estimatedH = 190;
    const showAbove = rect.bottom + estimatedH + 16 > viewportH && rect.top > estimatedH + 16;
    const left = Math.max(margin, Math.min(rect.left, viewportW - CARD_WIDTH - margin));
    const top = showAbove ? rect.top : rect.bottom;
    setPos({ top, left, above: showAbove });
  };

  const openNow = () => {
    computePosition();
    setOpen(true);
    const cached = previewCache.get(href);
    if (cached) {
      setData(cached);
      setLoading(false);
      return;
    }
    setLoading(true);
    previewLoader(href)
      .then((res) => {
        previewCache.set(href, res);
        setData(res);
        setImgLoaded(false);
        setImgFailed(false);
      })
      .catch(() => {
        try {
          const parsed = new URL(href);
          setData({
            kind: 'link',
            url: href,
            domain: parsed.host,
            title: parsed.host,
            description: parsed.pathname,
            image: null,
          });
        } catch {
          setData(null);
        }
      })
      .finally(() => setLoading(false));
  };

  const handleLinkEnter = () => {
    overLinkRef.current = true;
    clearTimers();
    if (open) return;
    openTimerRef.current = window.setTimeout(() => {
      if (overLinkRef.current || overCardRef.current) {
        openNow();
      }
    }, openDelayMs);
  };

  const scheduleCloseIfOutside = () => {
    if (openTimerRef.current) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = window.setTimeout(() => {
      if (!overLinkRef.current && !overCardRef.current) {
        setOpen(false);
      }
    }, HOVER_CLOSE_DELAY_MS);
  };

  const handleLinkLeave = () => {
    overLinkRef.current = false;
    scheduleCloseIfOutside();
  };

  const handleCardEnter = () => {
    overCardRef.current = true;
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const handleCardLeave = () => {
    overCardRef.current = false;
    scheduleCloseIfOutside();
  };

  return (
    <>
      <a
        ref={linkRef}
        href={href}
        target="_blank"
        rel="noreferrer"
        onMouseEnter={handleLinkEnter}
        onMouseLeave={handleLinkLeave}
        className={className}
      >
        {children}
      </a>

      {open &&
        pos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="tooltip"
            data-testid="link-hover-preview"
            onMouseEnter={handleCardEnter}
            onMouseLeave={handleCardLeave}
            style={{
              position: 'fixed',
              left: `${pos.left}px`,
              top: `${pos.top}px`,
              width: `${CARD_WIDTH}px`,
              transform: pos.above ? 'translateY(-100%)' : 'none',
            }}
            className={cn('z-50', pos.above ? 'pb-2' : 'pt-2')}
          >
            <div className="overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-lg">
            {loading && !data ? (
              <div className="flex items-center gap-2 px-3 py-2.5 text-xs text-muted-foreground">
                <Globe className="size-3.5 shrink-0 animate-pulse" />
                <span>{t.loadingPreview}</span>
              </div>
            ) : data?.kind === 'github_pr' && data.pr ? (
              <a
                href={data.url}
                target="_blank"
                rel="noreferrer"
                className="block p-3 transition-colors hover:bg-accent/40"
              >
                <PrPreviewBody pr={data.pr} locale={locale} />
              </a>
            ) : data ? (
              <a
                href={data.url}
                target="_blank"
                rel="noreferrer"
                className="block transition-colors hover:bg-accent/40"
              >
                {data.image && !imgFailed && (
                  <div
                    className={cn(
                      'w-full overflow-hidden bg-muted',
                      imgLoaded ? 'h-32 border-b' : 'h-0',
                    )}
                  >
                    <img
                      src={data.image}
                      alt=""
                      onLoad={() => setImgLoaded(true)}
                      onError={() => setImgFailed(true)}
                      className="h-full w-full object-cover"
                    />
                  </div>
                )}
                <div className="flex flex-col gap-1 p-3">
                  <div className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                    <span className="inline-flex items-center gap-1 truncate">
                      <Globe className="size-3 shrink-0" />
                      <span className="truncate">{data.siteName || data.domain}</span>
                    </span>
                    <ExternalLink className="size-3 shrink-0 opacity-70" />
                  </div>
                  <div className="line-clamp-2 text-xs font-semibold leading-snug text-popover-foreground">
                    {data.title}
                  </div>
                  {data.description && (
                    <p className="line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                      {data.description}
                    </p>
                  )}
                </div>
              </a>
            ) : null}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
