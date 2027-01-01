import { useState } from 'react';
import { CheckCircle2, KeyRound, Laptop, ShieldCheck, Terminal } from 'lucide-react';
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
  onConnected,
}: {
  locale: Locale;
  onConnected: () => void;
}) {
  const [serverUrl, setServerUrl] = useState(
    () => window.localStorage.getItem('ai-bro:server-url') || 'http://127.0.0.1:3847',
  );
  const [step, setStep] = useState<'request' | 'consent' | 'passkey'>('request');
  const [code, setCode] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const origin = window.location.origin;
  const base = serverUrl.replace(/\/+$/, '');

  const handleRequestConsent = async () => {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      window.localStorage.setItem('ai-bro:server-url', base);
      const res = await fetch(`${base}/api/auth/origin-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ origin }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (data.status === 'approved') {
        setStep('passkey');
        setStatusMsg(
          locale === 'zh-TW'
            ? '本機已授權此來源，請繼續使用 Passkey 登入。'
            : 'This origin is already approved locally. Continue with Passkey sign-in.',
        );
      } else {
        setCode(data.code);
        setStep('consent');
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Unable to reach local ai-bro serve. Make sure `ai-bro serve --daemon` is running.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRegisterPasskey = async () => {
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

      if (!cred) throw new Error('Passkey registration was cancelled.');
      const response = cred.response as AuthenticatorAttestationResponse;
      const spki = response.getPublicKey?.();
      if (!spki) {
        throw new Error('Browser did not expose SPKI public key (getPublicKey). Use Chrome/Safari/Edge.');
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

      // Store auth token strictly in tab-scoped sessionStorage (never shared localStorage on github.io)
      window.sessionStorage.setItem('ai-bro:auth-token', verify.token);
      onConnected();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleLoginPasskey = async () => {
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

      if (!cred) throw new Error('Passkey sign-in was cancelled.');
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

      window.sessionStorage.setItem('ai-bro:auth-token', verify.token);
      onConnected();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full w-full items-center justify-center bg-background p-4">
      <Card className="w-full max-w-lg">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Laptop className="size-4 text-primary" />
            <span>
              {locale === 'zh-TW' ? '連線至本機 ai-bro Server' : 'Connect to Local ai-bro Server'}
            </span>
          </CardTitle>
          <CardDescription className="text-xs">
            {locale === 'zh-TW'
              ? '對話紀錄只留在你的本機。跨站連線需先於本機同意此網域，再以 Passkey 登入。'
              : 'Your conversations never leave your machine. Cross-origin access requires local origin approval followed by WebAuthn Passkey sign-in.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-muted-foreground" htmlFor="ai-bro-server-url">
              {locale === 'zh-TW' ? '本機伺服器位址' : 'Local server URL'}
            </label>
            <div className="flex gap-2">
              <Input
                id="ai-bro-server-url"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                className="font-mono text-xs"
              />
              <Button onClick={handleRequestConsent} disabled={busy}>
                {locale === 'zh-TW' ? '檢查授權' : 'Check access'}
              </Button>
            </div>
          </div>

          {step === 'consent' && (
            <Alert>
              <Terminal className="size-4" />
              <AlertDescription className="flex flex-col gap-2 text-xs">
                <div>
                  {locale === 'zh-TW'
                    ? `請在本機終端機執行以下指令核准來源（核對碼：${code}）：`
                    : `Run this command locally to approve this origin (code: ${code}):`}
                </div>
                <pre className="overflow-x-auto rounded bg-muted p-2 font-mono text-[11px]">
                  ai-bro auth approve {origin}
                </pre>
                <div className="flex justify-end">
                  <Button size="sm" variant="outline" onClick={handleRequestConsent} disabled={busy}>
                    {locale === 'zh-TW' ? '我已在本地同意' : 'I approved it locally'}
                  </Button>
                </div>
              </AlertDescription>
            </Alert>
          )}

          {step === 'passkey' && (
            <div className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-3">
              <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                <ShieldCheck className="size-4 text-primary" />
                <span>{statusMsg}</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button onClick={handleLoginPasskey} disabled={busy} className="gap-1.5">
                  <KeyRound className="size-4" />
                  <span>{locale === 'zh-TW' ? '使用 Passkey 登入' : 'Sign in with Passkey'}</span>
                </Button>
                <Button variant="outline" onClick={handleRegisterPasskey} disabled={busy} className="gap-1.5">
                  <CheckCircle2 className="size-4" />
                  <span>{locale === 'zh-TW' ? '首次註冊 Passkey' : 'Register new Passkey'}</span>
                </Button>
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
