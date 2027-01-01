import { useEffect, useRef, useState } from 'react';
import { ExternalLink, GitBranch, GitPullRequest } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { getMessages, type Locale } from '@/lib/i18n';
import type { GithubPrDetail, MentionedPr } from '@/lib/types';
import { PrStatePill } from './LinkHoverPreview';

interface PrEntryState {
  loading: boolean;
  available: boolean;
  pr: GithubPrDetail | null;
}

const prDetailCache = new Map<string, PrEntryState>();

export function MentionedPrsPopover({
  prs,
  locale,
}: {
  prs: MentionedPr[];
  locale: Locale;
}) {
  const t = getMessages(locale);
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<Record<string, PrEntryState>>({});
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  // Lazily fetch live PR details when the user opens the PR popover
  useEffect(() => {
    if (!open || prs.length === 0) return;
    let cancelled = false;

    const toFetch = prs.slice(0, 16);
    for (const item of toFetch) {
      const key = `${item.repo}#${item.number}`;
      const cached = prDetailCache.get(key);
      if (cached) {
        setEntries((prev) => (prev[key] ? prev : { ...prev, [key]: cached }));
        continue;
      }
      setEntries((prev) =>
        prev[key] ? prev : { ...prev, [key]: { loading: true, available: true, pr: null } },
      );
      api
        .githubPr(item.repo, item.number)
        .then((res) => {
          const next: PrEntryState = {
            loading: false,
            available: res.available,
            pr: res.pr,
          };
          prDetailCache.set(key, next);
          if (!cancelled) {
            setEntries((prev) => ({ ...prev, [key]: next }));
          }
        })
        .catch(() => {
          const next: PrEntryState = { loading: false, available: false, pr: null };
          if (!cancelled) {
            setEntries((prev) => ({ ...prev, [key]: next }));
          }
        });
    }

    return () => {
      cancelled = true;
    };
  }, [open, prs]);

  if (prs.length === 0) return null;

  return (
    <div ref={containerRef} className="relative">
      <Button
        type="button"
        variant={open ? 'secondary' : 'outline'}
        size="sm"
        className="h-7 gap-1.5 px-2 text-xs"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={t.mentionedPrsTitle}
      >
        <GitPullRequest className="size-3.5 text-primary" />
        <span className="tabular-nums">{t.mentionedPrs(prs.length)}</span>
      </Button>

      {open && (
        <div
          role="dialog"
          aria-label={t.mentionedPrsTitle}
          className="absolute right-0 top-9 z-40 w-96 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-lg"
        >
          <div className="flex items-center justify-between border-b px-3 py-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold">
              <GitPullRequest className="size-3.5 text-primary" />
              <span>{t.mentionedPrsTitle}</span>
            </div>
            <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
              {prs.length}
            </span>
          </div>

          <div className="max-h-96 divide-y overflow-y-auto">
            {prs.map((item) => {
              const key = `${item.repo}#${item.number}`;
              const state = entries[key];
              const pr = state?.pr;

              return (
                <a
                  key={key}
                  href={pr?.url || item.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex flex-col gap-1 px-3 py-2.5 transition-colors hover:bg-accent/50"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-[11px] text-muted-foreground">
                      {item.repo}#{item.number}
                    </span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {pr ? (
                        <PrStatePill state={pr.state} locale={locale} />
                      ) : state?.loading ? (
                        <span className="text-[10px] text-muted-foreground">…</span>
                      ) : null}
                      <ExternalLink className="size-3 text-muted-foreground" />
                    </div>
                  </div>

                  {pr ? (
                    <>
                      <div className="line-clamp-2 text-xs font-medium leading-snug text-popover-foreground">
                        {pr.title}
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[10px] tabular-nums text-muted-foreground">
                        <span className="inline-flex min-w-0 items-center gap-1 truncate font-mono">
                          <GitBranch className="size-3 shrink-0" />
                          <span className="truncate">
                            {pr.headRefName} → {pr.baseRefName}
                          </span>
                        </span>
                        <span className="shrink-0 font-mono">
                          <span className="text-[var(--status-running)]">+{pr.additions}</span>{' '}
                          <span className="text-[var(--status-error)]">-{pr.deletions}</span>
                        </span>
                      </div>
                    </>
                  ) : state && !state.loading && !state.available ? (
                    <div className="text-[11px] text-muted-foreground">{t.openOnGithub}</div>
                  ) : null}
                </a>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
