import { useCallback, useEffect, useState } from 'react';
import { Clock, Globe, KeyRound, Laptop, RefreshCw, ShieldAlert, ShieldOff, Trash2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { api } from '@/lib/api';
import { formatRelativeTime, getMessages, type Locale } from '@/lib/i18n';
import type { AuthOriginsResponse } from '@/lib/types';

function summarizeUserAgent(ua: string): string {
  if (!ua) return 'Web Client';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Chrome\//.test(ua)
      ? 'Chrome'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Browser';
  const os = /Mac OS X|Macintosh/.test(ua)
    ? 'macOS'
    : /Windows/.test(ua)
      ? 'Windows'
      : /iPhone|iPad/.test(ua)
        ? 'iOS'
        : /Android/.test(ua)
          ? 'Android'
          : /Linux/.test(ua)
            ? 'Linux'
            : '';
  return os ? `${browser} · ${os}` : browser;
}

export function AuthorizedClientsDialog({
  open,
  locale,
  onOpenChange,
  onChanged,
}: {
  open: boolean;
  locale: Locale;
  onOpenChange: (open: boolean) => void;
  onChanged?: () => void;
}) {
  const t = getMessages(locale);
  const [data, setData] = useState<AuthOriginsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.authOrigins();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) load();
  }, [open, load]);

  const runAction = async (key: string, fn: () => Promise<unknown>) => {
    setBusyKey(key);
    setError(null);
    try {
      await fn();
      await load();
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const hasAny =
    Boolean(data) &&
    (data!.approved.length > 0 ||
      data!.pending.length > 0 ||
      data!.passkeys.length > 0 ||
      data!.sessions.length > 0 ||
      (data!.cooldowns?.length || 0) > 0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[82vh] sm:max-w-2xl overflow-y-auto" data-testid="authorized-clients-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 pr-8">
            <Globe className="size-4 shrink-0 text-primary" />
            <span>{t.clientsTitle}</span>
          </DialogTitle>
          <DialogDescription className="mt-1">{t.clientsDesc}</DialogDescription>
          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={load}
              disabled={loading}
              aria-label="Refresh"
            >
              <RefreshCw className={loading ? 'mr-1.5 size-3.5 animate-spin' : 'mr-1.5 size-3.5'} />
              {locale === 'zh-TW' ? '重新整理' : 'Refresh'}
            </Button>
            {hasAny && (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                data-testid="revoke-all-clients-btn"
                disabled={busyKey !== null}
                onClick={() => runAction('all', () => api.revokeAllClients())}
              >
                <ShieldOff className="mr-1.5 size-3.5" />
                {t.clientsRevokeAll}
              </Button>
            )}
          </div>
        </DialogHeader>

        {error && (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </div>
        )}

        {!loading && !hasAny && (
          <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
            {t.clientsEmpty}
          </div>
        )}

        {/* Pending requests */}
        {data && data.pending.length > 0 && (
          <section className="space-y-2">
            <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[var(--status-waiting)]">
              <ShieldAlert className="size-3.5" />
              {t.clientsPendingSection} ({data.pending.length})
            </h4>
            <div className="space-y-2">
              {data.pending.map((p) => (
                <div
                  key={p.origin}
                  className="flex items-center justify-between gap-3 rounded-lg border border-[var(--status-waiting)]/35 bg-[var(--status-waiting)]/5 px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="truncate font-mono text-xs font-medium">{p.origin}</div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground">
                      Code: <span className="font-mono font-semibold text-foreground">{p.code}</span> ·{' '}
                      {formatRelativeTime(p.createdAt, locale)}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      disabled={busyKey !== null}
                      onClick={() => runAction(`approve:${p.origin}`, () => api.approveOrigin(p.origin))}
                    >
                      {t.clientsApprove}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busyKey !== null}
                      onClick={() => runAction(`deny:${p.origin}`, () => api.denyOrigin(p.origin))}
                    >
                      {t.clientsDeny}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Approved Origins */}
        {data && data.approved.length > 0 && (
          <section className="space-y-2">
            <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <Globe className="size-3.5" />
              {t.clientsOriginsSection} ({data.approved.length})
            </h4>
            <div className="space-y-2">
              {data.approved.map((grant) => {
                const pkCount = data.passkeys.filter((pk) => pk.origin === grant.origin).length;
                const sessCount = data.sessions.filter((s) => s.origin === grant.origin).length;
                return (
                  <div
                    key={grant.origin}
                    data-testid={`authorized-origin-${grant.origin}`}
                    className="flex items-center justify-between gap-3 rounded-lg border bg-card px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-mono text-xs font-medium">{grant.origin}</span>
                        <Badge variant="secondary" className="text-[10px]">
                          {pkCount} Passkey
                        </Badge>
                        {sessCount > 0 && (
                          <Badge variant="outline" className="text-[10px]">
                            {sessCount} Active
                          </Badge>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-muted-foreground">
                        {t.clientsApprovedAt}: {formatRelativeTime(grant.approvedAt, locale)} ({grant.approvedBy})
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      data-testid={`revoke-origin-${grant.origin}`}
                      className="shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
                      disabled={busyKey !== null}
                      onClick={() => runAction(`origin:${grant.origin}`, () => api.revokeOrigin(grant.origin))}
                    >
                      <Trash2 className="mr-1 size-3.5" />
                      {t.clientsRevokeOrigin}
                    </Button>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Active Web Client Sessions */}
        {data && data.sessions.length > 0 && (
          <section className="space-y-2">
            <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <Laptop className="size-3.5" />
              {t.clientsSessionsSection} ({data.sessions.length})
            </h4>
            <div className="space-y-2">
              {data.sessions.map((sess) => (
                <div
                  key={sess.id}
                  data-testid={`authorized-session-${sess.id}`}
                  className="flex items-center justify-between gap-3 rounded-lg border bg-card px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium">{summarizeUserAgent(sess.userAgent)}</span>
                      <span className="truncate font-mono text-[11px] text-muted-foreground">{sess.origin}</span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground">
                      {t.clientsLastUsed}: {formatRelativeTime(sess.lastUsedAt, locale)} · {sess.label}
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid={`revoke-session-${sess.id}`}
                    className="shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
                    disabled={busyKey !== null}
                    onClick={() =>
                      runAction(`session:${sess.id}`, () => api.revokeClientSession(sess.id))
                    }
                  >
                    {t.clientsRevokeSession}
                  </Button>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Active Anti-Spam Cooldowns */}
        {data && data.cooldowns && data.cooldowns.length > 0 && (
          <section className="space-y-2">
            <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[var(--status-waiting)]">
              <Clock className="size-3.5" />
              {locale === 'zh-TW' ? '撤銷後安全閉鎖中 (COOLDOWN)' : 'Revocation Cooldown'} ({data.cooldowns.length})
            </h4>
            <div className="space-y-2">
              {data.cooldowns.map((cd) => (
                <div
                  key={cd.origin}
                  data-testid={`cooldown-origin-${cd.origin}`}
                  className="flex items-center justify-between gap-3 rounded-lg border border-[var(--status-waiting)]/35 bg-[var(--status-waiting)]/5 px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="truncate font-mono text-xs font-medium">{cd.origin}</div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                      {locale === 'zh-TW'
                        ? `閉鎖剩餘約 ${cd.retryAfterSec} 秒（避免重複彈窗請求）`
                        : `${cd.retryAfterSec}s remaining before origin may request again`}
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid={`clear-cooldown-${cd.origin}`}
                    disabled={busyKey !== null}
                    onClick={() => runAction(`cd:${cd.origin}`, () => api.clearAuthCooldown(cd.origin))}
                  >
                    {locale === 'zh-TW' ? '解除閉鎖' : 'Clear cooldown'}
                  </Button>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Registered Passkeys */}
        {data && data.passkeys.length > 0 && (
          <section className="space-y-2">
            <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <KeyRound className="size-3.5" />
              {t.clientsPasskeysSection} ({data.passkeys.length})
            </h4>
            <div className="space-y-2">
              {data.passkeys.map((pk) => (
                <div
                  key={pk.credentialId}
                  data-testid={`authorized-passkey-${pk.credentialId}`}
                  className="flex items-center justify-between gap-3 rounded-lg border bg-card px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium">{pk.label || 'Passkey'}</span>
                      <span className="truncate font-mono text-[11px] text-muted-foreground">{pk.origin}</span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground">
                      ID: <span className="font-mono">{pk.credentialId.slice(0, 14)}…</span> ·{' '}
                      {t.clientsSignCount}: {pk.signCount}
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid={`revoke-passkey-${pk.credentialId}`}
                    className="shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
                    disabled={busyKey !== null}
                    onClick={() =>
                      runAction(`pk:${pk.credentialId}`, () => api.revokePasskey(pk.credentialId))
                    }
                  >
                    {t.clientsRevokePasskey}
                  </Button>
                </div>
              ))}
            </div>
          </section>
        )}
      </DialogContent>
    </Dialog>
  );
}
