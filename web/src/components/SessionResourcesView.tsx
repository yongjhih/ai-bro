import { useEffect, useRef, useState } from 'react';
import {
  Check,
  CircleDot,
  Copy,
  ExternalLink,
  Eye,
  FileCode2,
  FolderGit2,
  GitBranch,
  GitPullRequest,
  Image as ImageIcon,
  Link2,
  Loader2,
  Paperclip,
  Ticket,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { api } from '@/lib/api';
import { getMessages, type Locale } from '@/lib/i18n';
import type { GithubPrDetail, SessionAttachmentRef, SessionResources } from '@/lib/types';
import { PrStatePill } from './LinkHoverPreview';

interface PrEntryState {
  loading: boolean;
  available: boolean;
  pr: GithubPrDetail | null;
}

interface AttachmentPreviewPayload {
  kind: 'image' | 'pdf' | 'text' | 'binary';
  name: string;
  path: string;
  size: number;
  mimeType: string;
  rawUrl: string;
  content?: string;
  truncated?: boolean;
}

const prDetailCache = new Map<string, PrEntryState>();

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function useLivePrDetails(prs: SessionResources['prs'], active: boolean) {
  const [entries, setEntries] = useState<Record<string, PrEntryState>>({});

  useEffect(() => {
    if (!active || prs.length === 0) return;
    let cancelled = false;

    for (const item of prs.slice(0, 16)) {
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
  }, [active, prs]);

  return entries;
}

function AttachmentPreviewDialog({
  attachment,
  sessionId,
  locale,
  onClose,
}: {
  attachment: SessionAttachmentRef | null;
  sessionId?: string;
  locale: Locale;
  onClose: () => void;
}) {
  const t = getMessages(locale);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<AttachmentPreviewPayload | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!attachment) {
      setData(null);
      setError(null);
      return;
    }
    if (attachment.kind === 'image' && attachment.previewUrl) {
      setData({
        kind: 'image',
        name: attachment.name,
        path: attachment.path,
        size: 0,
        mimeType: 'image/*',
        rawUrl: attachment.previewUrl,
      });
      setError(null);
      setLoading(false);
      return;
    }
    if (!sessionId) {
      setError(t.previewUnavailable);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .attachmentPreview(sessionId, attachment.path)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : t.previewUnavailable);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [attachment, sessionId, t.previewUnavailable]);

  const resolvedRawUrl = data?.rawUrl
    ? api.resolveUploadUrl(data.rawUrl)
    : attachment?.previewUrl
      ? api.resolveUploadUrl(attachment.previewUrl)
      : null;

  return (
    <Dialog open={Boolean(attachment)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="w-[min(92vw,48rem)] max-w-3xl overflow-hidden" data-testid="attachment-preview-dialog">
        <DialogHeader className="min-w-0">
          <DialogTitle className="flex min-w-0 items-center gap-2 pr-8 text-sm">
            {attachment?.kind === 'image' ? (
              <ImageIcon className="size-4 shrink-0 text-primary" />
            ) : (
              <FileCode2 className="size-4 shrink-0 text-primary" />
            )}
            <span className="truncate">{attachment?.name}</span>
          </DialogTitle>
          <DialogDescription className="flex min-w-0 flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
            <span className="min-w-0 flex-1 truncate">{attachment?.path}</span>
            <span className="flex shrink-0 items-center gap-1.5">
              {data?.size ? <span>{formatFileSize(data.size)}</span> : null}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-6 gap-1 px-2 text-[11px]"
                onClick={() => {
                  if (!attachment) return;
                  navigator.clipboard?.writeText(attachment.path).catch(() => {});
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1500);
                }}
              >
                {copied ? <Check className="size-3 text-[var(--status-running)]" /> : <Copy className="size-3" />}
                <span>{copied ? t.copiedPath : t.copyPath}</span>
              </Button>
              {resolvedRawUrl && (
                <a
                  href={resolvedRawUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[11px] font-medium text-foreground hover:bg-accent"
                >
                  <ExternalLink className="size-3" />
                  <span>{t.openRawFile}</span>
                </a>
              )}
            </span>
          </DialogDescription>
        </DialogHeader>

        <div className="mt-1">
          {loading ? (
            <div className="flex h-48 items-center justify-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              <span>{t.previewLoading}</span>
            </div>
          ) : error ? (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-xs text-destructive">
              {error}
            </div>
          ) : data?.kind === 'image' && resolvedRawUrl ? (
            <div className="flex max-h-[70vh] items-center justify-center overflow-auto rounded-lg border bg-muted/30 p-2">
              <img
                src={resolvedRawUrl}
                alt={data.name}
                className="max-h-[66vh] max-w-full rounded object-contain"
              />
            </div>
          ) : data?.kind === 'pdf' && resolvedRawUrl ? (
            <iframe
              src={resolvedRawUrl}
              title={data.name}
              className="h-[70vh] w-full rounded-lg border bg-background"
            />
          ) : data?.kind === 'text' ? (
            <div className="flex flex-col gap-1.5">
              {data.truncated && (
                <div className="text-[11px] text-muted-foreground">{t.previewTruncated}</div>
              )}
              <pre
                data-testid="attachment-preview-text"
                className="max-h-[65vh] w-full overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-all text-foreground"
              >
                {data.content}
              </pre>
            </div>
          ) : data ? (
            <div className="flex flex-col items-center gap-2 rounded-lg border bg-muted/30 p-6 text-center text-xs text-muted-foreground">
              <FileCode2 className="size-8 opacity-60" />
              <div className="font-medium text-foreground">{data.name}</div>
              <div className="font-mono text-[11px]">
                {data.mimeType} · {formatFileSize(data.size)}
              </div>
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Reusable categorized list of all auto-detected session resources:
 * - Attached files (with inline image thumbnails & in-app preview modal)
 * - Mentioned Pull Requests (with optional live `gh` status badges)
 * - GitHub Issues & Jira tickets
 * - Repositories (GitHub / GitLab / Bitbucket)
 * - Other external links
 */
export function SessionResourcesPanel({
  resources,
  sessionId,
  locale,
  active = true,
}: {
  resources?: SessionResources | null;
  sessionId?: string;
  locale: Locale;
  active?: boolean;
}) {
  const t = getMessages(locale);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [previewTarget, setPreviewTarget] = useState<SessionAttachmentRef | null>(null);
  const prs = resources?.prs || [];
  const attachments = resources?.attachments || [];
  const issues = resources?.issues || [];
  const repos = resources?.repos || [];
  const links = resources?.links || [];
  const totalCount = attachments.length + prs.length + issues.length + repos.length + links.length;

  const prEntries = useLivePrDetails(prs, active);

  const handleCopy = (value: string) => {
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedPath(value);
    window.setTimeout(() => setCopiedPath((cur) => (cur === value ? null : cur)), 1600);
  };

  if (totalCount === 0) {
    return (
      <div className="rounded-md border border-dashed p-4 text-center text-xs text-muted-foreground">
        {t.resourcesEmpty}
      </div>
    );
  }

  return (
    <>
      <AttachmentPreviewDialog
        attachment={previewTarget}
        sessionId={sessionId}
        locale={locale}
        onClose={() => setPreviewTarget(null)}
      />

      <div className="flex flex-col gap-3.5 text-xs">
        {/* 1. Attached Files (ONLY explicit attachments, previewable in-app!) */}
        {attachments.length > 0 && (
          <section className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <Paperclip className="size-3" />
                <span>{t.resourcesAttachments}</span>
              </span>
              <span className="font-mono tabular-nums">{attachments.length}</span>
            </div>
            <div className="flex flex-col gap-1.5">
              {attachments.map((att) => {
                const resolvedUrl = att.previewUrl ? api.resolveUploadUrl(att.previewUrl) : null;
                const isCopied = copiedPath === att.path;
                return (
                  <div
                    key={att.path}
                    className="flex flex-col gap-1.5 rounded-lg border bg-card p-2 transition-colors hover:bg-accent/30"
                  >
                    {att.kind === 'image' && resolvedUrl && (
                      <button
                        type="button"
                        data-testid={`preview-attachment-thumb-${att.name}`}
                        onClick={() => setPreviewTarget(att)}
                        className="block w-full overflow-hidden rounded border bg-muted/40 text-left focus:outline-none focus:ring-2 focus:ring-primary"
                      >
                        <img
                          src={resolvedUrl}
                          alt={att.name}
                          loading="lazy"
                          className="max-h-36 w-full object-cover transition-transform hover:scale-[1.01]"
                        />
                      </button>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setPreviewTarget(att)}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      >
                        {att.kind === 'image' ? (
                          <ImageIcon className="size-3.5 shrink-0 text-primary" />
                        ) : (
                          <FileCode2 className="size-3.5 shrink-0 text-muted-foreground" />
                        )}
                        <div className="min-w-0">
                          <div className="truncate font-medium text-foreground hover:underline" title={att.name}>
                            {att.name}
                          </div>
                          <div
                            className="truncate font-mono text-[10px] text-muted-foreground"
                            title={att.path}
                          >
                            {att.path}
                          </div>
                        </div>
                      </button>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          data-testid={`preview-attachment-btn-${att.name}`}
                          onClick={() => setPreviewTarget(att)}
                          className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
                          title={t.previewFile}
                        >
                          <Eye className="size-3" />
                          <span>{t.previewFile}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCopy(att.path)}
                          className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                          title={isCopied ? t.copiedPath : t.copyPath}
                        >
                          {isCopied ? (
                            <Check className="size-3 text-[var(--status-running)]" />
                          ) : (
                            <Copy className="size-3" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* 2. Pull Requests */}
        {prs.length > 0 && (
          <section className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <GitPullRequest className="size-3 text-primary" />
                <span>{t.resourcesPrs}</span>
              </span>
              <span className="font-mono tabular-nums">{prs.length}</span>
            </div>
            <div className="flex flex-col divide-y overflow-hidden rounded-lg border bg-card">
              {prs.map((item) => {
                const key = `${item.repo}#${item.number}`;
                const state = prEntries[key];
                const pr = state?.pr;
                return (
                  <a
                    key={key}
                    href={pr?.url || item.url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex flex-col gap-1 px-2.5 py-2 transition-colors hover:bg-accent/50"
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
                    {pr && (
                      <>
                        <div className="line-clamp-2 text-xs font-medium leading-snug text-foreground">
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
                    )}
                  </a>
                );
              })}
            </div>
          </section>
        )}

        {/* 3. Issues & Jira */}
        {issues.length > 0 && (
          <section className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <Ticket className="size-3" />
                <span>{t.resourcesIssues}</span>
              </span>
              <span className="font-mono tabular-nums">{issues.length}</span>
            </div>
            <div className="flex flex-col divide-y overflow-hidden rounded-lg border bg-card">
              {issues.map((issue) => {
                const inner = (
                  <div className="flex items-center justify-between gap-2 px-2.5 py-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      {issue.kind === 'jira' ? (
                        <Ticket className="size-3.5 shrink-0 text-primary" />
                      ) : (
                        <CircleDot className="size-3.5 shrink-0 text-[var(--status-running)]" />
                      )}
                      <span className="truncate font-mono text-[11px] font-medium text-foreground">
                        {issue.key}
                      </span>
                      <span className="rounded bg-muted px-1 py-0.5 text-[9px] uppercase text-muted-foreground">
                        {issue.kind}
                      </span>
                    </div>
                    {issue.url ? (
                      <ExternalLink className="size-3 shrink-0 text-muted-foreground" />
                    ) : (
                      <Copy className="size-3 shrink-0 text-muted-foreground" />
                    )}
                  </div>
                );
                return issue.url ? (
                  <a
                    key={`${issue.kind}:${issue.key}`}
                    href={issue.url}
                    target="_blank"
                    rel="noreferrer"
                    className="block transition-colors hover:bg-accent/50"
                  >
                    {inner}
                  </a>
                ) : (
                  <button
                    key={`${issue.kind}:${issue.key}`}
                    type="button"
                    onClick={() => handleCopy(issue.key)}
                    className="w-full text-left transition-colors hover:bg-accent/50"
                  >
                    {inner}
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* 4. Repositories */}
        {repos.length > 0 && (
          <section className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <FolderGit2 className="size-3" />
                <span>{t.resourcesRepos}</span>
              </span>
              <span className="font-mono tabular-nums">{repos.length}</span>
            </div>
            <div className="flex flex-col divide-y overflow-hidden rounded-lg border bg-card">
              {repos.map((r) => (
                <a
                  key={`${r.provider}:${r.repo}`}
                  href={r.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-between gap-2 px-2.5 py-2 transition-colors hover:bg-accent/50"
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    <FolderGit2 className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate font-mono text-[11px] font-medium text-foreground">
                      {r.repo}
                    </span>
                  </div>
                  <ExternalLink className="size-3 shrink-0 text-muted-foreground" />
                </a>
              ))}
            </div>
          </section>
        )}

        {/* 5. Other External Links */}
        {links.length > 0 && (
          <section className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <Link2 className="size-3" />
                <span>{t.resourcesLinks}</span>
              </span>
              <span className="font-mono tabular-nums">{links.length}</span>
            </div>
            <div className="flex flex-col divide-y overflow-hidden rounded-lg border bg-card">
              {links.map((lk) => (
                <a
                  key={lk.url}
                  href={lk.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-between gap-2 px-2.5 py-2 transition-colors hover:bg-accent/50"
                  title={lk.url}
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-foreground">{lk.host}</div>
                    <div className="truncate font-mono text-[10px] text-muted-foreground">{lk.url}</div>
                  </div>
                  <ExternalLink className="size-3 shrink-0 text-muted-foreground" />
                </a>
              ))}
            </div>
          </section>
        )}
      </div>
    </>
  );
}

/**
 * Header popover button giving instant access to all attached files, PRs, issues, repos, and links.
 */
export function SessionResourcesPopover({
  resources,
  sessionId,
  locale,
}: {
  resources?: SessionResources | null;
  sessionId?: string;
  locale: Locale;
}) {
  const t = getMessages(locale);
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      // Don't close popover when interacting inside the attachment preview Dialog portal
      if (target?.closest('[data-testid="attachment-preview-dialog"]')) return;
      if (containerRef.current && !containerRef.current.contains(target)) {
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

  const total = resources?.totalCount || 0;
  if (total === 0) return null;

  const prCount = resources?.prs.length || 0;
  const attCount = resources?.attachments.length || 0;
  const summaryLabel =
    prCount > 0 && attCount > 0
      ? `${t.mentionedPrs(prCount)} · ${attCount}`
      : prCount > 0 && total === prCount
        ? t.mentionedPrs(prCount)
        : t.resourcesButton(total);

  return (
    <div ref={containerRef} className="relative">
      <Button
        type="button"
        variant={open ? 'secondary' : 'outline'}
        size="sm"
        data-testid="session-resources-trigger"
        className="h-7 gap-1.5 px-2 text-xs"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={`${t.resourcesTitle} / ${t.mentionedPrsTitle}`}
      >
        {prCount > 0 ? (
          <GitPullRequest className="size-3.5 text-primary" />
        ) : (
          <Link2 className="size-3.5 text-primary" />
        )}
        <span className="tabular-nums">{summaryLabel}</span>
      </Button>

      {open && (
        <div
          role="dialog"
          aria-label={t.resourcesTitle}
          className="absolute right-0 top-9 z-40 w-[26rem] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-lg"
        >
          <div className="flex items-center justify-between border-b px-3 py-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold">
              <Link2 className="size-3.5 text-primary" />
              <span>{t.resourcesTitle}</span>
            </div>
            <span className="font-mono text-[11px] tabular-nums text-muted-foreground">{total}</span>
          </div>
          <div className="max-h-[28rem] overflow-y-auto p-3">
            <SessionResourcesPanel
              resources={resources}
              sessionId={sessionId}
              locale={locale}
              active={open}
            />
          </div>
        </div>
      )}
    </div>
  );
}
