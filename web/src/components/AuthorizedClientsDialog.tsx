import { useCallback, useEffect, useState } from 'react';
import {
  Ban,
  Check,
  Clock,
  Copy,
  Download,
  Globe,
  History,
  KeyRound,
  Laptop,
  Lock,
  QrCode,
  RefreshCw,
  ShieldAlert,
  ShieldOff,
  Smartphone,
  Trash2,
} from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { QrCodeSvg } from '@/components/QrCodeSvg';
import { api } from '@/lib/api';
import { formatRelativeTime, getMessages, type Locale } from '@/lib/i18n';
import type { AuthAuditEvent, AuthOriginsResponse, HealthInfo } from '@/lib/types';

const GITHUB_PAGES_APP_URL = 'https://yongjhih.github.io/ai-chat/app/';

type CooldownPreset = '60' | '300' | '3600' | '86400' | 'forever';

const COOLDOWN_PRESETS: Array<{ value: CooldownPreset; zh: string; en: string }> = [
  { value: '60', zh: '1 分鐘 (60s)', en: '1 min (60s)' },
  { value: '300', zh: '5 分鐘', en: '5 min' },
  { value: '3600', zh: '1 小時', en: '1 hour' },
  { value: '86400', zh: '24 小時', en: '24 hours' },
  { value: 'forever', zh: '永久封鎖 (Forever)', en: 'Forever' },
];

function presetToOpts(preset: CooldownPreset): { cooldownSec?: number; forever?: boolean } {
  if (preset === 'forever') return { forever: true };
  return { cooldownSec: Number(preset), forever: false };
}

function summarizeUserAgent(ua?: string): string {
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

function formatRemainingDuration(sec: number | null | undefined, locale: Locale): string {
  if (sec === null || sec === undefined) return '';
  if (sec >= 3600) {
    const h = Math.floor(sec / 3600);
    const m = Math.ceil((sec % 3600) / 60);
    return locale === 'zh-TW' ? `${h} 小時 ${m} 分` : `${h}h ${m}m`;
  }
  if (sec >= 60) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return locale === 'zh-TW' ? `${m} 分 ${s} 秒` : `${m}m ${s}s`;
  }
  return locale === 'zh-TW' ? `${sec} 秒` : `${sec}s`;
}

function eventLabel(ev: AuthAuditEvent, locale: Locale): { text: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' } {
  const zh = locale === 'zh-TW';
  switch (ev.type) {
    case 'origin_requested':
      return { text: zh ? '請求授權' : 'Requested', variant: 'outline' };
    case 'origin_approved':
      return { text: zh ? '已核准' : 'Approved', variant: 'secondary' };
    case 'origin_auto_approved':
      return { text: zh ? '區網自動核准' : 'LAN Auto-approved', variant: 'secondary' };
    case 'origin_denied':
      return { text: zh ? '已拒絕' : 'Denied', variant: 'destructive' };
    case 'origin_revoked':
      return { text: zh ? '已撤銷' : 'Revoked', variant: 'destructive' };
    case 'revoked_all':
      return { text: zh ? '撤銷全部' : 'Revoked all', variant: 'destructive' };
    case 'request_blocked_cooldown':
      return { text: zh ? '閉鎖期攔截' : 'Blocked (cooldown)', variant: 'outline' };
    case 'request_blocked_forever':
      return { text: zh ? '永久封鎖攔截' : 'Blocked (forever)', variant: 'destructive' };
    case 'cooldown_set':
      return { text: zh ? '設定閉鎖' : 'Cooldown set', variant: 'outline' };
    case 'cooldown_cleared':
      return { text: zh ? '已解除閉鎖' : 'Unblocked', variant: 'secondary' };
    default:
      return { text: ev.type, variant: 'outline' };
  }
}

export function AuthorizedClientsDialog({
  open,
  locale,
  health,
  onOpenChange,
  onChanged,
}: {
  open: boolean;
  locale: Locale;
  health?: HealthInfo | null;
  onOpenChange: (open: boolean) => void;
  onChanged?: () => void;
}) {
  const t = getMessages(locale);
  const zh = locale === 'zh-TW';
  const [data, setData] = useState<AuthOriginsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [cooldownPreset, setCooldownPreset] = useState<CooldownPreset>('60');
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [selectedLanUrl, setSelectedLanUrl] = useState<string>('');
  const [qrMode, setQrMode] = useState<'pages' | 'direct' | 'direct-https' | 'ca'>(() =>
    health?.tls?.enabled ? 'pages' : 'direct',
  );
  const [error, setError] = useState<string | null>(null);

  const lanUrls = Array.isArray(health?.lanUrls) ? health.lanUrls : [];
  const httpLanUrls = Array.isArray(health?.httpLanUrls) ? health.httpLanUrls : [];
  const tlsEnabled = Boolean(health?.tls?.enabled);
  const dualProtocol = Boolean(health?.dualProtocol || health?.tls?.dualProtocol);
  const activeLanUrl =
    selectedLanUrl && lanUrls.includes(selectedLanUrl) ? selectedLanUrl : lanUrls[0] || '';
  const activeLanIdx = lanUrls.indexOf(activeLanUrl);
  const activeHttpLanUrl =
    (activeLanIdx >= 0 ? httpLanUrls[activeLanIdx] : httpLanUrls[0]) ||
    (dualProtocol && activeLanUrl.startsWith('https://')
      ? activeLanUrl.replace(/^https:\/\//i, 'http://')
      : activeLanUrl);
  const activeHttpsLanUrl = activeLanUrl.startsWith('https://')
    ? activeLanUrl
    : activeLanUrl.replace(/^http:\/\//i, 'https://');
  const caCertPhoneUrl = activeHttpLanUrl
    ? `${activeHttpLanUrl}/api/tls/ca.mobileconfig`
    : '/api/tls/ca.mobileconfig';
  const qrTargetUrl = activeLanUrl
    ? qrMode === 'pages'
      ? `${GITHUB_PAGES_APP_URL}?server=${encodeURIComponent(activeLanUrl)}`
      : qrMode === 'ca'
        ? caCertPhoneUrl
        : qrMode === 'direct-https'
          ? activeHttpsLanUrl
          : dualProtocol
            ? activeHttpLanUrl
            : activeLanUrl
    : '';

  useEffect(() => {
    if (lanUrls.length > 0 && (!selectedLanUrl || !lanUrls.includes(selectedLanUrl))) {
      setSelectedLanUrl(lanUrls[0]);
    }
  }, [lanUrls, selectedLanUrl]);

  useEffect(() => {
    setQrMode(tlsEnabled ? 'pages' : 'direct');
  }, [tlsEnabled]);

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

  const hasGrants =
    Boolean(data) &&
    (data!.approved.length > 0 ||
      data!.pending.length > 0 ||
      data!.passkeys.length > 0 ||
      data!.sessions.length > 0);
  const hasAny =
    hasGrants ||
    (data?.cooldowns?.length || 0) > 0 ||
    (data?.events?.length || 0) > 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[84vh] sm:max-w-2xl overflow-y-auto" data-testid="authorized-clients-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 pr-8">
            <Globe className="size-4 shrink-0 text-primary" />
            <span>{t.clientsTitle}</span>
          </DialogTitle>
          <DialogDescription className="mt-1">{t.clientsDesc}</DialogDescription>

          {/* Toolbar: Cooldown duration selector + Refresh + Revoke All */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <Clock className="size-3.5 shrink-0" />
              <span>{zh ? '撤銷／封鎖閉鎖期：' : 'Revoke cooldown:'}</span>
              <select
                data-testid="revoke-cooldown-select"
                value={cooldownPreset}
                onChange={(e) => setCooldownPreset(e.target.value as CooldownPreset)}
                className="h-8 rounded-md border bg-background px-2 text-xs font-medium text-foreground outline-none"
              >
                {COOLDOWN_PRESETS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {zh ? p.zh : p.en}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={load}
                disabled={loading}
                aria-label="Refresh"
              >
                <RefreshCw className={loading ? 'mr-1.5 size-3.5 animate-spin' : 'mr-1.5 size-3.5'} />
                {zh ? '重新整理' : 'Refresh'}
              </Button>
              {hasGrants && (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  data-testid="revoke-all-clients-btn"
                  disabled={busyKey !== null}
                  onClick={() => runAction('all', () => api.revokeAllClients(presetToOpts(cooldownPreset)))}
                >
                  <ShieldOff className="mr-1.5 size-3.5" />
                  {t.clientsRevokeAll}
                </Button>
              )}
            </div>
          </div>
        </DialogHeader>

        {error && (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </div>
        )}

        {/* Phone / LAN remote access status + Scannable QR Code */}
        {health && (
          <div
            data-testid="clients-lan-info"
            className="flex flex-col gap-2.5 rounded-lg border bg-muted/25 px-3 py-3 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-medium text-foreground">
                <Smartphone className="size-3.5 text-primary" />
                <span>{zh ? '手機／區網遠端連線（LAN）' : 'Phone / LAN Access'}</span>
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge
                  data-testid="tls-status-badge"
                  variant={tlsEnabled ? 'secondary' : 'outline'}
                  className={
                    tlsEnabled
                      ? 'border-emerald-500/30 bg-emerald-500/15 text-[10px] text-emerald-700 dark:text-emerald-300'
                      : 'text-[10px]'
                  }
                >
                  {tlsEnabled ? (
                    <>
                      <Lock className="mr-1 size-2.5" />
                      {dualProtocol ? 'HTTP + HTTPS · ' : 'HTTPS · '}
                      {health.tls?.source === 'mkcert'
                        ? 'mkcert'
                        : health.tls?.source === 'custom'
                          ? 'Custom'
                          : zh
                            ? '本機 CA'
                            : 'Local CA'}
                    </>
                  ) : (
                    'HTTP'
                  )}
                </Badge>
                <Badge variant="outline" className="text-[10px]">
                  {health.lanAccessPolicy === 'allow'
                    ? zh
                      ? '區網自動允許'
                      : 'LAN Auto-allow'
                    : zh
                      ? '區網需詢問'
                      : 'LAN Ask'}
                </Badge>
                <Badge variant={health.lanBound ? 'secondary' : 'outline'} className="text-[10px]">
                  {health.lanBound ? (zh ? '已開放區網' : 'LAN Enabled') : zh ? '僅限本機' : 'Localhost Only'}
                </Badge>
              </div>
            </div>
            {health.lanBound && lanUrls.length > 0 ? (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                {/* Scannable Phone QR Code */}
                <div
                  data-testid="lan-qr-code"
                  data-qr-url={qrTargetUrl}
                  className="flex shrink-0 flex-col items-center gap-1.5 rounded-lg border bg-background p-2.5 shadow-xs"
                >
                  <div className="overflow-hidden rounded-md border border-border/60 bg-white p-1">
                    <QrCodeSvg
                      value={qrTargetUrl}
                      size={128}
                      label={zh ? '手機掃碼連線 QR Code' : 'Scan QR code to connect on phone'}
                    />
                  </div>
                  <span className="inline-flex items-center gap-1 text-[10px] font-medium text-muted-foreground">
                    <QrCode className="size-3 text-primary" />
                    {qrMode === 'pages'
                      ? zh
                        ? '掃碼開啟 /app + Passkey'
                        : 'Scan for /app + Passkey'
                      : qrMode === 'ca'
                        ? zh
                          ? '掃碼安裝 iPhone 描述檔 (.mobileconfig)'
                          : 'Scan to Install iPhone Profile'
                        : qrMode === 'direct-https'
                          ? zh
                            ? '掃碼以 HTTPS 直接開啟區網'
                            : 'Scan HTTPS Direct LAN URL'
                          : zh
                            ? '掃碼以 HTTP 免憑證開啟區網'
                            : 'Scan HTTP Direct LAN URL'}
                  </span>
                </div>

                {/* Right controls: QR Mode toggle, LAN URL selector chips, CA cert download */}
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="qr-mode-pages"
                      onClick={() => setQrMode('pages')}
                      className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                        qrMode === 'pages'
                          ? 'border-primary bg-primary/10 text-primary'
                          : 'border-border bg-background text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {zh ? 'GitHub Pages /app (Passkey)' : 'GitHub Pages /app (Passkey)'}
                    </button>
                    <button
                      type="button"
                      data-testid="qr-mode-direct"
                      onClick={() => setQrMode('direct')}
                      className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                        qrMode === 'direct'
                          ? 'border-primary bg-primary/10 text-primary'
                          : 'border-border bg-background text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {tlsEnabled
                        ? zh
                          ? '直接區網 (HTTP 免憑證)'
                          : 'Direct LAN (HTTP)'
                        : zh
                          ? '直接區網網址'
                          : 'Direct LAN URL'}
                    </button>
                    {tlsEnabled && (
                      <button
                        type="button"
                        data-testid="qr-mode-direct-https"
                        onClick={() => setQrMode('direct-https')}
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                          qrMode === 'direct-https'
                            ? 'border-primary bg-primary/10 text-primary'
                            : 'border-border bg-background text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        <Lock className="size-2.5" />
                        <span>{zh ? '直接區網 (HTTPS)' : 'Direct LAN (HTTPS)'}</span>
                      </button>
                    )}
                    {tlsEnabled && health.tls?.caCertAvailable && (
                      <button
                        type="button"
                        data-testid="qr-mode-ca"
                        onClick={() => setQrMode('ca')}
                        className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                          qrMode === 'ca'
                            ? 'border-primary bg-primary/10 text-primary'
                            : 'border-border bg-background text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {zh ? '手機下載 CA 憑證' : 'Phone CA Cert QR'}
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {lanUrls.map((u) => {
                      const isActive = u === activeLanUrl;
                      return (
                        <button
                          key={u}
                          type="button"
                          onClick={() => {
                            setSelectedLanUrl(u);
                            navigator.clipboard?.writeText(u).catch(() => {});
                            setCopiedUrl(u);
                            window.setTimeout(() => setCopiedUrl((cur) => (cur === u ? null : cur)), 1500);
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[11px] transition-colors ${
                            isActive
                              ? 'border-primary/60 bg-primary/5 text-foreground'
                              : 'bg-background text-muted-foreground hover:bg-accent hover:text-foreground'
                          }`}
                        >
                          <span>{u}</span>
                          {copiedUrl === u ? (
                            <Check className="size-3 text-emerald-500" />
                          ) : (
                            <Copy className="size-3 text-muted-foreground" />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 px-2 text-[11px]"
                      onClick={() => {
                        navigator.clipboard?.writeText(qrTargetUrl).catch(() => {});
                        setCopiedUrl(qrTargetUrl);
                        window.setTimeout(
                          () => setCopiedUrl((cur) => (cur === qrTargetUrl ? null : cur)),
                          1500,
                        );
                      }}
                    >
                      {copiedUrl === qrTargetUrl ? (
                        <Check className="mr-1 size-3 text-emerald-500" />
                      ) : (
                        <Copy className="mr-1 size-3" />
                      )}
                      {zh ? '複製 QR 連線網址' : 'Copy QR Link'}
                    </Button>
                    {tlsEnabled && health.tls?.caCertAvailable && (
                      <a
                        data-testid="tls-ca-download-link"
                        href="/api/tls/ca.pem?download=1"
                        download="ai-chat-ca.pem"
                        className="inline-flex h-7 items-center gap-1 rounded-md border bg-background px-2 text-[11px] font-medium text-foreground hover:bg-accent"
                      >
                        <Download className="size-3 text-primary" />
                        {zh ? '下載憑證 (ai-chat-ca.pem)' : 'Download CA Cert (.pem)'}
                      </a>
                    )}
                  </div>

                  {tlsEnabled ? (
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      {health.tls?.source === 'mkcert'
                        ? zh
                          ? '已啟用同埠 HTTP + HTTPS（mkcert）。本機可維持 http://localhost 無警示使用；手機安裝根憑證後即可掃碼從 /app 以 Passkey 連線。'
                          : 'Dual-protocol HTTP + HTTPS (mkcert) active on the same port. Keep using http://localhost warning-free, and scan to pair on phone via /app + Passkey.'
                        : zh
                          ? '已啟用同埠 HTTP + HTTPS（兩層本機 Root CA）。本機建議直接開 http://localhost（無紅字警示），或執行 `ai-chat tls trust` 讓本機信任 HTTPS；手機先點上方「手機下載 CA 憑證」掃碼安裝一次即可零警告透過 /app + Passkey 連線。'
                          : 'Dual-protocol HTTP + HTTPS (2-tier Local Root CA) active on the same port. Use http://localhost warning-free (or run `ai-chat tls trust`); on phones, scan "Phone CA Cert QR" once to install the CA and connect warning-free via /app + Passkey.'}
                    </p>
                  ) : (
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      {zh ? (
                        <>
                          目前為明文 HTTP：手機可直接掃「直接區網網址」。若要從{' '}
                          <code>GitHub Pages /app</code> 直接掃碼並用 Passkey 連線，請改用{' '}
                          <code className="rounded bg-muted px-1 py-0.5 text-foreground">
                            ai-chat serve --lan --tls --restart
                          </code>
                          。
                        </>
                      ) : (
                        <>
                          Running plain HTTP: scan Direct LAN URL on phones. To connect via{' '}
                          <code>GitHub Pages /app</code> + Passkey, restart with{' '}
                          <code className="rounded bg-muted px-1 py-0.5 text-foreground">
                            ai-chat serve --lan --tls --restart
                          </code>
                          .
                        </>
                      )}
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-muted-foreground">
                {zh ? (
                  <>
                    若要讓同 Wi-Fi 手機透過掃碼或 GitHub Pages <code>/app</code> 自動掃描並以 Passkey 連線，請以{' '}
                    <code className="rounded bg-muted px-1 py-0.5 text-foreground">
                      ai-chat serve --lan --tls --restart
                    </code>{' '}
                    啟動。
                  </>
                ) : (
                  <>
                    To let phones on the same Wi-Fi scan QR or auto-discover with Passkey, restart with{' '}
                    <code className="rounded bg-muted px-1 py-0.5 text-foreground">
                      ai-chat serve --lan --tls --restart
                    </code>
                    .
                  </>
                )}
              </p>
            )}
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
                    {(p.deviceName || p.clientIp) && (
                      <div className="mt-0.5 flex items-center gap-1 font-mono text-[11px] text-foreground/90">
                        <Smartphone className="size-3 shrink-0 text-primary" />
                        <span className="truncate">
                          {[p.deviceName, p.clientIp].filter(Boolean).join(' · ')}
                        </span>
                      </div>
                    )}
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
                      onClick={() =>
                        runAction(`deny:${p.origin}`, () => api.denyOrigin(p.origin, presetToOpts(cooldownPreset)))
                      }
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
                        {grant.deviceName || grant.clientIp
                          ? ` · ${[grant.deviceName, grant.clientIp].filter(Boolean).join(' · ')}`
                          : ''}
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      data-testid={`revoke-origin-${grant.origin}`}
                      className="shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
                      disabled={busyKey !== null}
                      onClick={() =>
                        runAction(`origin:${grant.origin}`, () =>
                          api.revokeOrigin(grant.origin, presetToOpts(cooldownPreset)),
                        )
                      }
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
                      <span className="text-xs font-medium">
                        {sess.deviceName || summarizeUserAgent(sess.userAgent)}
                      </span>
                      {sess.clientIp && (
                        <Badge variant="outline" className="h-4 px-1.5 font-mono text-[10px]">
                          {sess.clientIp}
                        </Badge>
                      )}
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

        {/* Active Anti-Spam Cooldowns & Forever Blocks */}
        {data && data.cooldowns && data.cooldowns.length > 0 && (
          <section className="space-y-2">
            <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[var(--status-waiting)]">
              <Ban className="size-3.5" />
              {zh ? '閉鎖／封鎖名單 (COOLDOWN / FOREVER)' : 'Blocked / Cooldown Origins'} ({data.cooldowns.length})
            </h4>
            <div className="space-y-2">
              {data.cooldowns.map((cd) => (
                <div
                  key={cd.origin}
                  data-testid={`cooldown-origin-${cd.origin}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--status-waiting)]/35 bg-[var(--status-waiting)]/5 px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-mono text-xs font-medium">{cd.origin}</span>
                      {cd.forever && (
                        <Badge variant="destructive" className="text-[10px]">
                          {zh ? '永久封鎖' : 'Forever'}
                        </Badge>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                      {cd.forever
                        ? zh
                          ? '已永久封鎖，將攔截所有授權請求直到手動解除'
                          : 'Permanently blocked until manually unblocked'
                        : zh
                          ? `閉鎖剩餘約 ${formatRemainingDuration(cd.retryAfterSec, locale)}`
                          : `${formatRemainingDuration(cd.retryAfterSec, locale)} remaining`}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <select
                      aria-label={zh ? '調整閉鎖時長' : 'Adjust cooldown'}
                      value={cd.forever ? 'forever' : ''}
                      onChange={(e) => {
                        const val = e.target.value as CooldownPreset;
                        if (!val) return;
                        runAction(`setcd:${cd.origin}`, () =>
                          api.setAuthCooldown(cd.origin, presetToOpts(val)),
                        );
                      }}
                      className="h-7 rounded-md border bg-background px-1.5 text-[11px] text-foreground outline-none"
                    >
                      <option value="">{zh ? '調整時長…' : 'Set duration…'}</option>
                      {COOLDOWN_PRESETS.map((p) => (
                        <option key={p.value} value={p.value}>
                          {zh ? p.zh : p.en}
                        </option>
                      ))}
                    </select>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      data-testid={`clear-cooldown-${cd.origin}`}
                      disabled={busyKey !== null}
                      onClick={() => runAction(`cd:${cd.origin}`, () => api.clearAuthCooldown(cd.origin))}
                    >
                      {cd.forever
                        ? zh
                          ? '解除封鎖'
                          : 'Unblock'
                        : zh
                          ? '解除閉鎖'
                          : 'Clear'}
                    </Button>
                  </div>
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

        {/* Recent Authorization Request & Audit Log */}
        {data && data.events && data.events.length > 0 && (
          <section className="space-y-2" data-testid="auth-request-log">
            <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <History className="size-3.5" />
              {zh ? '最近授權請求與操作紀錄' : 'Recent Authorization Requests & Log'} ({data.events.length})
            </h4>
            <div className="max-h-48 space-y-1.5 overflow-y-auto rounded-lg border bg-muted/20 p-2">
              {data.events.slice(0, 20).map((ev) => {
                const badge = eventLabel(ev, locale);
                return (
                  <div
                    key={ev.id}
                    className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-card/80 px-2.5 py-1.5 text-[11px]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={badge.variant} className="h-4 px-1.5 text-[10px]">
                          {badge.text}
                        </Badge>
                        {ev.origin && <span className="truncate font-mono text-foreground">{ev.origin}</span>}
                        {ev.code && (
                          <span className="font-mono text-[10px] text-muted-foreground">#{ev.code}</span>
                        )}
                        {ev.detail && (
                          <span className="text-[10px] text-muted-foreground">({ev.detail})</span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[10px] text-muted-foreground">
                        {formatRelativeTime(ev.at, locale)}
                        {ev.deviceName || ev.userAgent
                          ? ` · ${ev.deviceName || summarizeUserAgent(ev.userAgent)}`
                          : ''}
                        {ev.clientIp ? ` · ${ev.clientIp}` : ''}
                      </div>
                    </div>
                    {ev.origin && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 shrink-0 px-2 text-[11px] text-destructive hover:bg-destructive/10 hover:text-destructive"
                        disabled={busyKey !== null}
                        onClick={() =>
                          runAction(`block:${ev.id}`, () =>
                            api.setAuthCooldown(ev.origin!, presetToOpts(cooldownPreset)),
                          )
                        }
                      >
                        {cooldownPreset === 'forever'
                          ? zh
                            ? '永久封鎖'
                            : 'Block forever'
                          : zh
                            ? '閉鎖'
                            : 'Block'}
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </DialogContent>
    </Dialog>
  );
}
