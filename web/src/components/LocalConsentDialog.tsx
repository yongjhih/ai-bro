import { useState } from 'react';
import { CheckCircle2, Globe, ShieldAlert, ShieldCheck, Smartphone, XCircle } from 'lucide-react';
import { AiChatLogo } from '@/components/AiChatLogo';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { Locale } from '@/lib/i18n';

export interface PendingOriginRequest {
  origin: string;
  code: string;
  clientIp?: string;
  deviceName?: string;
  isLanClient?: boolean;
  createdAt?: string;
}

async function postLocalDecision(endpoint: 'origin-approve' | 'origin-deny', origin: string) {
  const res = await fetch(`/api/auth/${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ origin }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

/**
 * Full-page localhost consent screen opened automatically by `ai-chat serve`
 * at `http://127.0.0.1:3847/authorize?origin=...&code=...` when an external client requests access.
 */
export function LocalAuthorizePage({
  request,
  locale,
  onDone,
}: {
  request: PendingOriginRequest;
  locale: Locale;
  onDone: () => void;
}) {
  const [decision, setDecision] = useState<'pending' | 'approved' | 'denied'>('pending');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleDecision = async (allow: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await postLocalDecision(allow ? 'origin-approve' : 'origin-deny', request.origin);
      setDecision(allow ? 'approved' : 'denied');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full w-full items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="flex items-center gap-2.5 text-base">
            <AiChatLogo className="size-6" decorative />
            <span>
              {locale === 'zh-TW' ? '外部網站請求連線至本機 ai-chat' : 'External Site Requesting Local ai-chat Access'}
            </span>
          </CardTitle>
          <CardDescription className="text-xs">
            {locale === 'zh-TW'
              ? '請確認來源網址與 6 位數核對碼一致。同意後對方瀏覽器將自動彈出 Passkey 完成登入。'
              : 'Verify the requesting origin and 6-digit code below. Once approved, the client will immediately prompt for Passkey sign-in.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-3">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Globe className="size-3.5 shrink-0" />
              <span className="truncate font-mono font-medium text-foreground">{request.origin}</span>
            </div>
            {(request.deviceName || request.clientIp) && (
              <div
                data-testid="local-authorize-client-info"
                className="flex items-center gap-2 text-xs text-muted-foreground"
              >
                <Smartphone className="size-3.5 shrink-0 text-primary" />
                <span className="truncate font-mono text-foreground">
                  {[request.deviceName, request.clientIp].filter(Boolean).join(' · ')}
                </span>
              </div>
            )}
            {request.code && (
              <div className="flex items-baseline justify-between border-t pt-2">
                <span className="text-xs text-muted-foreground">
                  {locale === 'zh-TW' ? '核對碼' : 'Verification code'}
                </span>
                <span className="font-mono text-2xl font-bold tracking-[0.2em] text-foreground tabular-nums">
                  {request.code}
                </span>
              </div>
            )}
          </div>

          {decision === 'pending' && (
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => handleDecision(false)} disabled={busy}>
                <XCircle className="mr-1.5 size-4" />
                {locale === 'zh-TW' ? '拒絕' : 'Deny'}
              </Button>
              <Button onClick={() => handleDecision(true)} disabled={busy}>
                <ShieldCheck className="mr-1.5 size-4" />
                {locale === 'zh-TW' ? '同意連線並繼續 Passkey' : 'Approve & Continue to Passkey'}
              </Button>
            </div>
          )}

          {decision === 'approved' && (
            <div className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-3 text-xs">
              <div className="flex items-center gap-2 font-medium text-foreground">
                <CheckCircle2 className="size-4 text-[var(--status-running)]" />
                <span>
                  {locale === 'zh-TW'
                    ? '已同意授權！請切回原本的網站分頁完成 Passkey 驗證。'
                    : 'Approved! Switch back to the requesting tab to complete Passkey verification.'}
                </span>
              </div>
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="outline" onClick={() => window.close()}>
                  {locale === 'zh-TW' ? '關閉此分頁' : 'Close tab'}
                </Button>
                <Button size="sm" onClick={onDone}>
                  {locale === 'zh-TW' ? '前往本機 Messenger' : 'Open Local Messenger'}
                </Button>
              </div>
            </div>
          )}

          {decision === 'denied' && (
            <div className="flex flex-col gap-3 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
              <span>
                {locale === 'zh-TW' ? '已拒絕此外部網站的連線請求。' : 'Connection request denied.'}
              </span>
              <div className="flex justify-end">
                <Button size="sm" variant="outline" onClick={onDone}>
                  {locale === 'zh-TW' ? '返回本機 Messenger' : 'Back to Local Messenger'}
                </Button>
              </div>
            </div>
          )}

          {error && <p className="text-xs text-destructive">{error}</p>}
        </CardContent>
      </Card>
    </div>
  );
}

/**
 * In-app real-time consent dialog popped up automatically on any open localhost ai-chat tab
 * whenever an external web client asks to connect.
 */
export function LocalConsentDialog({
  request,
  locale,
  onResolved,
}: {
  request: PendingOriginRequest | null;
  locale: Locale;
  onResolved: () => void;
}) {
  const [busy, setBusy] = useState(false);

  if (!request) return null;

  const handle = async (allow: boolean) => {
    setBusy(true);
    try {
      await postLocalDecision(allow ? 'origin-approve' : 'origin-deny', request.origin);
      onResolved();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={Boolean(request)} onOpenChange={(open) => !open && onResolved()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <ShieldAlert className="size-4 text-primary" />
            <span>
              {locale === 'zh-TW' ? '允許外部網站連線本機？' : 'Allow External Site to Connect?'}
            </span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            {locale === 'zh-TW'
              ? '確認核對碼相符後點選同意，對端將自動彈出 Passkey 登入驗證。'
              : 'Confirm the 6-digit code matches the requesting page. After approval, Passkey verification starts automatically.'}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-3">
          <div className="truncate font-mono text-xs font-medium">{request.origin}</div>
          {(request.deviceName || request.clientIp) && (
            <div
              data-testid="local-consent-client-info"
              className="flex items-center gap-1.5 text-xs text-muted-foreground"
            >
              <Smartphone className="size-3.5 shrink-0 text-primary" />
              <span className="truncate font-mono text-foreground">
                {[request.deviceName, request.clientIp].filter(Boolean).join(' · ')}
              </span>
            </div>
          )}
          <div className="flex items-baseline justify-between border-t pt-2">
            <span className="text-xs text-muted-foreground">
              {locale === 'zh-TW' ? '核對碼' : 'Code'}
            </span>
            <span className="font-mono text-2xl font-bold tracking-[0.2em] tabular-nums">
              {request.code}
            </span>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => handle(false)} disabled={busy}>
            {locale === 'zh-TW' ? '拒絕' : 'Deny'}
          </Button>
          <Button onClick={() => handle(true)} disabled={busy}>
            {locale === 'zh-TW' ? '同意並啟用 Passkey' : 'Approve & Prompt Passkey'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
