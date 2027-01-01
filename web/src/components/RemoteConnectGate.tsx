import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Clock, ExternalLink, KeyRound, Loader2, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { AiChatLogo } from '@/components/AiChatLogo';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import type { Locale } from '@/lib/i18n';

function bufToBase64url(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64urlToBuf(str: string): ArrayBuffer {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

export function isRemoteHost(): boolean {
  if (typeof window === 'undefined') return false;
  const h = window.location.hostname;
  return h !== '127.0.0.1' && h !== 'localhost' && h !== '[::1]';
}

export function RemoteConnectGate({
  locale,
  revoked = false,
  onConnected,
}: {
  locale: Locale;
  revoked?: boolean;
  onConnected: () => void;
}) {
  const [serverUrl, setServerUrl] = useState(
    () => window.localStorage.getItem('ai-chat:server-url') || 'http://127.0.0.1:3847',
  );
  const [step, setStep] = useState<
    'connecting' | 'waiting_local' | 'cooldown' | 'blocked_forever' | 'passkey' | 'offline'
  >('connecting');
  const [code, setCode] = useState<string | null>(null);
  const [authorizeUrl, setAuthorizeUrl] = useState<string | null>(null);
  const [cooldownRemaining, setCooldownRemaining] = useState<number>(0);
  const [hasPasskey, setHasPasskey] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const autoPasskeyAttemptedRef = useRef(false);

  const origin = window.location.origin;
  const base = serverUrl.replace(/\/+$/, '');

  const runPasskeyRegister = useCallback(async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const optRes = await fetch(`${base}/api/auth/passkey/register/options`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ origin }),
      });
      const opts = await optRes.json();
      if (!optRes.ok) throw new Error(opts.error || `HTTP ${optRes.status}`);

      const cred = (await navigator.credentials.create({
        publicKey: {
          challenge: base64urlToBuf(opts.challenge),
          rp: opts.rp,
          user: {
            id: base64urlToBuf(opts.user.id),
            name: opts.user.name,
            displayName: opts.user.displayName,
          },
          pubKeyCredParams: opts.pubKeyCredParams,
          authenticatorSelection: opts.authenticatorSelection,
          timeout: opts.timeout,
        },
      })) as PublicKeyCredential | null;

      if (!cred) throw new Error(locale === 'zh-TW' ? '已取消 Passkey 註冊。' : 'Passkey registration cancelled.');
      const response = cred.response as AuthenticatorAttestationResponse;
      const spki = response.getPublicKey?.();
      if (!spki) {
        throw new Error('Browser did not expose SPKI public key (getPublicKey). Use Chrome, Safari, or Edge.');
      }

      const verifyRes = await fetch(`${base}/api/auth/passkey/register/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          origin,
          credentialId: cred.id,
          publicKeySpkiBase64url: bufToBase64url(spki),
          clientDataJSON: bufToBase64url(response.clientDataJSON),
          label: navigator.userAgent.slice(0, 48),
        }),
      });
      const verify = await verifyRes.json();
      if (!verifyRes.ok) throw new Error(verify.error || `HTTP ${verifyRes.status}`);

      window.sessionStorage.setItem('ai-chat:auth-token', verify.token);
      onConnected();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // If browser requires explicit click gesture after async polling, prompt cleanly without scary error
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        setStatusMsg(
          locale === 'zh-TW'
            ? '本機已同意連線！請點擊下方按鈕彈出 Passkey 完成驗證。'
            : 'Approved locally! Click below to trigger Passkey verification.',
        );
      } else {
        setErrorMsg(msg);
      }
    } finally {
      setBusy(false);
    }
  }, [base, origin, locale, onConnected]);

  const runPasskeyLogin = useCallback(async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const optRes = await fetch(`${base}/api/auth/passkey/login/options`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ origin }),
      });
      const opts = await optRes.json();
      if (!optRes.ok) throw new Error(opts.error || `HTTP ${optRes.status}`);

      const cred = (await navigator.credentials.get({
        publicKey: {
          challenge: base64urlToBuf(opts.challenge),
          rpId: opts.rpId,
          allowCredentials: (opts.allowCredentials || []).map((c: { id: string; type: 'public-key' }) => ({
            type: c.type,
            id: base64urlToBuf(c.id),
          })),
          userVerification: opts.userVerification,
          timeout: opts.timeout,
        },
      })) as PublicKeyCredential | null;

      if (!cred) throw new Error(locale === 'zh-TW' ? '已取消 Passkey 登入。' : 'Passkey sign-in cancelled.');
      const response = cred.response as AuthenticatorAssertionResponse;

      const verifyRes = await fetch(`${base}/api/auth/passkey/login/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          origin,
          credentialId: cred.id,
          clientDataJSON: bufToBase64url(response.clientDataJSON),
          authenticatorData: bufToBase64url(response.authenticatorData),
          signature: bufToBase64url(response.signature),
        }),
      });
      const verify = await verifyRes.json();
      if (!verifyRes.ok) throw new Error(verify.error || `HTTP ${verifyRes.status}`);

      window.sessionStorage.setItem('ai-chat:auth-token', verify.token);
      onConnected();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        setStatusMsg(
          locale === 'zh-TW'
            ? '本機已授權！請點擊下方按鈕以 Passkey（Touch ID / Windows Hello）登入。'
            : 'Origin approved! Click below to sign in with your Passkey.',
        );
      } else {
        setErrorMsg(msg);
      }
    } finally {
      setBusy(false);
    }
  }, [base, origin, locale, onConnected]);

  const initiateConnection = useCallback(async (forceOpen = false) => {
    setBusy(true);
    setErrorMsg(null);
    setStep('connecting');
    autoPasskeyAttemptedRef.current = false;
    try {
      window.localStorage.setItem('ai-chat:server-url', base);
      const res = await fetch(`${base}/api/auth/origin-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ origin, forceOpen }),
      });
      const data = await res.json();

      if (data.status === 'blocked_forever' || data.forever === true) {
        setCooldownRemaining(0);
        setCode(null);
        setAuthorizeUrl(null);
        setStep('blocked_forever');
        setStatusMsg(
          locale === 'zh-TW'
            ? '此網站已被本機永久封鎖。如需重新連線，請由本機擁有者在「授權管理」中手動解除封鎖。'
            : 'This site has been permanently blocked locally. Ask the local owner to unblock it in Authorized Clients.',
        );
        return;
      }

      if (res.status === 429 || data.status === 'cooldown') {
        const secs = Math.max(1, Number(data.retryAfterSec || 60));
        setCooldownRemaining(secs);
        setCode(null);
        setAuthorizeUrl(null);
        setStep('cooldown');
        setStatusMsg(
          locale === 'zh-TW'
            ? '此網站授權已被本機撤銷或拒絕，為避免重複彈窗干擾，已進入安全閉鎖期。倒數結束後將自動重新申請授權。'
            : 'Access for this site was recently revoked or denied locally. Entering anti-spam cooldown before requesting authorization again.',
        );
        return;
      }

      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

      if (data.status === 'approved') {
        setHasPasskey(Boolean(data.hasPasskey));
        setStep('passkey');
        setStatusMsg(
          locale === 'zh-TW'
            ? '本機已授權此網域，正在啟動 Passkey 驗證…'
            : 'Origin approved locally. Starting Passkey verification…',
        );
      } else {
        setCode(data.code);
        setAuthorizeUrl(
          data.authorizeUrl ||
            `${base}/authorize?origin=${encodeURIComponent(origin)}&code=${encodeURIComponent(data.code || '')}`,
        );
        setStep('waiting_local');
        setStatusMsg(
          locale === 'zh-TW'
            ? '已由本機 Server 自動開啟授權確認頁，點選「同意連線」後將自動啟用 Passkey。'
            : 'Local server opened the authorization page. Click Approve there to trigger Passkey automatically.',
        );
      }
    } catch {
      setStep('offline');
      setErrorMsg(
        locale === 'zh-TW'
          ? '找不到執行中的本機 ai-chat Server。請確認本機已啟動桌面版或 `ai-chat serve --daemon`。'
          : 'Could not reach local ai-chat serve. Start the Desktop App or run `ai-chat serve --daemon`.',
      );
    } finally {
      setBusy(false);
    }
  }, [base, origin, locale]);

  // Automatically start handshake on page load — zero manual CLI steps!
  useEffect(() => {
    initiateConnection();
  }, [initiateConnection]);

  // Poll local server while waiting for the user to click Approve in the auto-opened localhost popup
  useEffect(() => {
    if (step !== 'waiting_local') return;
    const timer = window.setInterval(async () => {
      try {
        const res = await fetch(
          `${base}/api/auth/origin-status?origin=${encodeURIComponent(origin)}`,
        );
        if (!res.ok) return;
        const data = await res.json();
        if (data.status === 'approved') {
          setHasPasskey(Boolean(data.hasPasskey));
          setStep('passkey');
          setStatusMsg(
            locale === 'zh-TW'
              ? '本機已同意連線！正在自動彈出 Passkey…'
              : 'Approved locally! Prompting for Passkey…',
          );
        } else if (data.status === 'cooldown') {
          setCooldownRemaining(Math.max(1, Number(data.retryAfterSec || 60)));
          setStep('cooldown');
          setStatusMsg(
            locale === 'zh-TW'
              ? '此網站授權已被本機撤銷或拒絕，為避免重複彈窗干擾，已進入安全閉鎖期。倒數結束後將自動重新申請授權。'
              : 'Access was recently revoked or denied locally. Waiting out anti-spam cooldown before requesting again.',
          );
        } else if (data.status === 'denied') {
          setStep('offline');
          setErrorMsg(
            locale === 'zh-TW'
              ? '本機已拒絕本次連線請求。'
              : 'The local authorization request was denied.',
          );
        }
      } catch {
        // ignore transient poll failure
      }
    }, 1200);
    return () => window.clearInterval(timer);
  }, [step, base, origin, locale]);

  // Anti-spam cooldown ticker: counts down 1s at a time and automatically re-requests ONCE at 0.
  useEffect(() => {
    if (step !== 'cooldown') return;
    if (cooldownRemaining <= 0) {
      initiateConnection(false);
      return;
    }
    const tick = window.setTimeout(() => {
      setCooldownRemaining((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearTimeout(tick);
  }, [step, cooldownRemaining, initiateConnection]);

  // Independently poll origin-status every 2.5s during cooldown in case localhost owner clears cooldown early!
  useEffect(() => {
    if (step !== 'cooldown') return;
    const poll = window.setInterval(async () => {
      try {
        const res = await fetch(
          `${base}/api/auth/origin-status?origin=${encodeURIComponent(origin)}`,
        );
        if (!res.ok) return;
        const data = await res.json();
        if (data.status === 'approved') {
          setHasPasskey(Boolean(data.hasPasskey));
          setStep('passkey');
        } else if (data.status === 'blocked_forever' || data.forever === true) {
          setStep('blocked_forever');
        } else if (data.status === 'none') {
          setCooldownRemaining(0);
        } else if (data.status === 'cooldown' && typeof data.retryAfterSec === 'number') {
          setCooldownRemaining(Math.max(0, data.retryAfterSec));
        }
      } catch {
        // ignore transient poll error
      }
    }, 2500);
    return () => window.clearInterval(poll);
  }, [step, base, origin]);

  // Automatically pop Passkey as soon as local consent is approved
  useEffect(() => {
    if (step !== 'passkey' || autoPasskeyAttemptedRef.current) return;
    autoPasskeyAttemptedRef.current = true;
    if (hasPasskey) {
      runPasskeyLogin();
    } else {
      runPasskeyRegister();
    }
  }, [step, hasPasskey, runPasskeyLogin, runPasskeyRegister]);

  return (
    <div className="flex h-full w-full items-center justify-center bg-background p-4">
      <Card className="w-full max-w-lg">
        <CardHeader>
          <CardTitle className="flex items-center gap-2.5 text-base">
            <AiChatLogo className="size-6" decorative />
            <span>
              {locale === 'zh-TW' ? '連線至本機 ai-chat Server' : 'Connect to Local ai-chat Server'}
            </span>
          </CardTitle>
          <CardDescription className="text-xs">
            {locale === 'zh-TW'
              ? '對話內容只留在本機。首次連線會自動在本機彈出授權畫面，同意後直接以 Passkey 登入，不需要手動輸入指令。'
              : 'Your sessions stay local. First-time connection automatically opens a local approval window and prompts Passkey sign-in — no terminal commands needed.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-muted-foreground" htmlFor="ai-chat-server-url">
              {locale === 'zh-TW' ? '本機伺服器位址' : 'Local server URL'}
            </label>
            <div className="flex gap-2">
              <Input
                id="ai-chat-server-url"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                className="font-mono text-xs"
              />
              <Button
                variant="outline"
                onClick={() => initiateConnection(true)}
                disabled={busy || step === 'blocked_forever' || (step === 'cooldown' && cooldownRemaining > 0)}
                className="gap-1.5"
              >
                <RefreshCw className={busy ? 'size-3.5 animate-spin' : 'size-3.5'} />
                <span>
                  {step === 'blocked_forever'
                    ? locale === 'zh-TW'
                      ? '已永久封鎖'
                      : 'Blocked'
                    : step === 'cooldown' && cooldownRemaining > 0
                      ? locale === 'zh-TW'
                        ? `等待 ${cooldownRemaining}s`
                        : `Wait ${cooldownRemaining}s`
                      : locale === 'zh-TW'
                        ? '重新連線'
                        : 'Reconnect'}
                </span>
              </Button>
            </div>
          </div>

          {revoked && step !== 'cooldown' && step !== 'blocked_forever' && (
            <Alert>
              <ShieldAlert className="size-4" />
              <AlertDescription className="text-xs">
                {locale === 'zh-TW'
                  ? '先前授權已在本機被撤銷，請重新完成授權與 Passkey 驗證。'
                  : 'Previous authorization was revoked locally. Please re-authorize and sign in with Passkey.'}
              </AlertDescription>
            </Alert>
          )}

          {step === 'blocked_forever' && (
            <div
              data-testid="remote-blocked-forever-card"
              className="flex flex-col gap-2.5 rounded-lg border border-destructive/40 bg-destructive/10 p-4"
            >
              <div className="flex items-start gap-2 text-xs font-medium text-destructive">
                <ShieldAlert className="mt-0.5 size-4 shrink-0" />
                <span>{statusMsg}</span>
              </div>
              <p className="text-[11px] text-muted-foreground">
                {locale === 'zh-TW'
                  ? '永久封鎖期間不會自動送出任何授權申請，也不會干擾本機畫面。'
                  : 'While permanently blocked, this page will not send authorization requests or open local popups.'}
              </p>
            </div>
          )}

          {step === 'cooldown' && (
            <div
              data-testid="remote-cooldown-card"
              className="flex flex-col gap-3 rounded-lg border border-[var(--status-waiting)]/40 bg-[var(--status-waiting)]/8 p-4"
            >
              <div className="flex items-start gap-2 text-xs font-medium text-foreground">
                <Clock className="mt-0.5 size-4 shrink-0 text-[var(--status-waiting)]" />
                <span>{statusMsg}</span>
              </div>
              <div className="flex items-baseline justify-between rounded-md border bg-background px-3 py-2">
                <span className="text-xs text-muted-foreground">
                  {locale === 'zh-TW' ? '安全閉鎖期倒數' : 'Cooldown remaining'}
                </span>
                <span
                  data-testid="remote-cooldown-seconds"
                  className="font-mono text-xl font-bold text-[var(--status-waiting)] tabular-nums"
                >
                  {cooldownRemaining}s
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground">
                {locale === 'zh-TW'
                  ? '倒數歸零後將自動重新送出授權申請；若你是本機擁有者，也可直接在本機「授權管理」中點選「解除閉鎖」。'
                  : 'Re-authorization will be requested automatically once the timer reaches 0. The local owner can also clear the cooldown in Authorized Clients.'}
              </p>
            </div>
          )}

          {step === 'connecting' && (
            <div className="flex items-center gap-2 rounded-lg border bg-muted/30 p-3 text-xs text-muted-foreground">
              <Loader2 className="size-4 animate-spin text-primary" />
              <span>{locale === 'zh-TW' ? '正在偵測本機 ai-chat Server…' : 'Detecting local ai-chat Server…'}</span>
            </div>
          )}

          {step === 'waiting_local' && (
            <div className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-4">
              <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                <Loader2 className="size-4 shrink-0 animate-spin text-primary" />
                <span>{statusMsg}</span>
              </div>
              {code && (
                <div className="flex items-baseline justify-between rounded-md border bg-background px-3 py-2">
                  <span className="text-xs text-muted-foreground">
                    {locale === 'zh-TW' ? '本機視窗核對碼' : 'Verification code'}
                  </span>
                  <span className="font-mono text-2xl font-bold tracking-[0.2em] text-foreground tabular-nums">
                    {code}
                  </span>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-muted-foreground">
                  {locale === 'zh-TW'
                    ? '若瀏覽器未自動切換到本機分頁，可直接點右側按鈕開啟授權頁。'
                    : 'If your browser did not switch to the local tab, open the authorization page directly.'}
                </p>
                {authorizeUrl && (
                  <a
                    href={authorizeUrl}
                    target="_blank"
                    rel="noreferrer"
                    data-testid="open-local-authorize-link"
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent"
                  >
                    <ExternalLink className="size-3" />
                    <span>{locale === 'zh-TW' ? '開啟本機授權頁' : 'Open Local Auth Page'}</span>
                  </a>
                )}
              </div>
            </div>
          )}

          {step === 'passkey' && (
            <div className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-4">
              <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                <ShieldCheck className="size-4 shrink-0 text-primary" />
                <span>{statusMsg}</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {hasPasskey ? (
                  <>
                    <Button onClick={runPasskeyLogin} disabled={busy} className="gap-1.5">
                      <KeyRound className="size-4" />
                      <span>{locale === 'zh-TW' ? '使用 Passkey 登入' : 'Sign in with Passkey'}</span>
                    </Button>
                    <Button variant="outline" onClick={runPasskeyRegister} disabled={busy} className="gap-1.5">
                      <CheckCircle2 className="size-4" />
                      <span>{locale === 'zh-TW' ? '新增另一把 Passkey' : 'Register another Passkey'}</span>
                    </Button>
                  </>
                ) : (
                  <Button onClick={runPasskeyRegister} disabled={busy} className="gap-1.5">
                    <KeyRound className="size-4" />
                    <span>{locale === 'zh-TW' ? '使用 Passkey 建立並登入' : 'Create Passkey & Sign in'}</span>
                  </Button>
                )}
              </div>
            </div>
          )}

          {errorMsg && (
            <Alert variant="destructive">
              <AlertDescription className="text-xs">{errorMsg}</AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
