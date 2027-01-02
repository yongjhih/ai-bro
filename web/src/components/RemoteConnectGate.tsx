import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  KeyRound,
  Laptop,
  Loader2,
  Radar,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Wifi,
} from 'lucide-react';
import { AiChatLogo } from '@/components/AiChatLogo';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import type { Locale } from '@/lib/i18n';
import {
  COMMON_SUBNET_PREFIXES,
  DEFAULT_SERVER_PORT,
  type DiscoveredServer,
  type LanScanProgress,
  isDirectLocalOrLanHostname,
  loadRecentServers,
  normalizeServerUrl,
  normalizeSubnetPrefix,
  readServerUrlFromQuery,
  saveRecentServer,
  scanLanServers,
} from '@/lib/lan-discovery';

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
  return !isDirectLocalOrLanHostname(window.location.hostname);
}

interface GateStrings {
  title: string;
  desc: string;
  serverUrlLabel: string;
  reconnect: string;
  blocked: string;
  waitSec: (s: number) => string;
  revokedAlert: string;
  blockedForeverDesc: string;
  blockedForeverNote: string;
  cooldownDesc: string;
  cooldownLabel: string;
  cooldownNote: string;
  detecting: string;
  verifyCodeLabel: string;
  openLocalHint: string;
  openLocalBtn: string;
  passkeyLogin: string;
  passkeyAdd: string;
  passkeyCreate: string;
  offlineErr: string;
  lanSectionTitle: string;
  lanScanBtn: string;
  lanScanningBtn: string;
  lanStopBtn: string;
  lanSubnetLabel: string;
  lanPortLabel: string;
  lanFoundCount: (n: number) => string;
  lanProgress: (done: number, total: number) => string;
  lanConnectBtn: string;
  lanOpenDirectBtn: string;
  lanLocalBadge: string;
  lanBadge: string;
  lanEmptyHint: string;
  lanPhoneTipTitle: string;
  lanPhoneTipBody: string;
  lanDirectInputPlaceholder: string;
  lanDirectOpen: string;
  lanRecentLabel: string;
}

function getGateStrings(locale: Locale): GateStrings {
  if (locale === 'ja') {
    return {
      title: 'ローカル / LAN の ai-chat Server に接続',
      desc: '会話データはローカルに留まります。初回接続時はホスト側で承認画面が自動で開き、Passkey でログインできます。',
      serverUrlLabel: 'サーバー URL',
      reconnect: '再接続',
      blocked: '永久ブロック',
      waitSec: (s) => `待機 ${s}s`,
      revokedAlert: '以前の認証はホスト側で取り消されました。再度承認と Passkey 認証を行ってください。',
      blockedForeverDesc: 'このサイトはホスト側で永久ブロックされています。ホストの「認証管理」から解除してください。',
      blockedForeverNote: '永久ブロック中は承認リクエストを送信しません。',
      cooldownDesc: '認証が取り消されたか拒否されたため、クールダウン中です。カウントダウン終了後に自動再申請します。',
      cooldownLabel: 'クールダウン残り時間',
      cooldownNote: '0秒になると自動で再申請されます。ホスト側で即時解除も可能です。',
      detecting: 'ai-chat Server を検出しています…',
      verifyCodeLabel: '確認コード',
      openLocalHint: '承認ページが自動で開かない場合は、右のボタンから直接開いてください。',
      openLocalBtn: '承認ページを開く',
      passkeyLogin: 'Passkey でログイン',
      passkeyAdd: '別の Passkey を追加',
      passkeyCreate: 'Passkey を作成してログイン',
      offlineErr: '指定の ai-chat Server に接続できません。下の LAN スキャンで同一 Wi-Fi 上の PC を探すか、`ai-chat serve --lan --daemon` を起動してください。',
      lanSectionTitle: 'LAN 自動スキャン（スマホ・同一 Wi-Fi 用）',
      lanScanBtn: 'LAN をスキャン',
      lanScanningBtn: 'スキャン中…',
      lanStopBtn: '停止',
      lanSubnetLabel: 'サブネット',
      lanPortLabel: 'ポート',
      lanFoundCount: (n) => `${n} 台のサーバーを検出`,
      lanProgress: (d, t) => `スキャン中 ${d}/${t}`,
      lanConnectBtn: '接続',
      lanOpenDirectBtn: '直接開く',
      lanLocalBadge: 'この端末',
      lanBadge: 'LAN',
      lanEmptyHint: '未検出です。ホスト側で `ai-chat serve --lan --daemon` を実行してからスキャンしてください。',
      lanPhoneTipTitle: 'スマホからの直接アクセス（HTTPS 制限回避）',
      lanPhoneTipBody: 'HTTPS ページ（GitHub Pages）からプレーン HTTP の LAN IP への接続はブラウザに遮断されることがあります。PC で `ai-chat serve --lan --daemon` を起動後、下の LAN アドレスを直接開くか HTTPS（Tailscale 等）をご利用ください。',
      lanDirectInputPlaceholder: '例: 192.168.1.42 または MacBook.local',
      lanDirectOpen: 'LAN で直接開く',
      lanRecentLabel: '最近のサーバー',
    };
  }
  if (locale === 'ko') {
    return {
      title: '로컬 / LAN ai-chat Server 연결',
      desc: '대화 내용은 로컬에만 유지됩니다. 최초 연결 시 호스트에서 승인 창이 자동으로 열리고 Passkey로 로그인합니다.',
      serverUrlLabel: '서버 주소',
      reconnect: '다시 연결',
      blocked: '영구 차단됨',
      waitSec: (s) => `대기 ${s}s`,
      revokedAlert: '이전 권한이 호스트에서 철회되었습니다. 다시 승인 및 Passkey 로그인을 진행해 주세요.',
      blockedForeverDesc: '이 사이트는 호스트에서 영구 차단되었습니다. 호스트의 "권한 관리"에서 차단을 해제해 주세요.',
      blockedForeverNote: '영구 차단 상태에서는 승인 요청을 보내지 않습니다.',
      cooldownDesc: '최근 권한이 철회되거나 거부되어 쿨다운 중입니다. 카운트다운이 끝나면 자동으로 재요청합니다.',
      cooldownLabel: '쿨다운 남은 시간',
      cooldownNote: '0초가 되면 자동으로 재요청됩니다. 호스트에서 즉시 해제할 수도 있습니다.',
      detecting: 'ai-chat Server를 찾는 중…',
      verifyCodeLabel: '확인 코드',
      openLocalHint: '승인 페이지가 자동으로 열리지 않으면 오른쪽 버튼을 눌러 직접 열어 주세요.',
      openLocalBtn: '승인 페이지 열기',
      passkeyLogin: 'Passkey로 로그인',
      passkeyAdd: '다른 Passkey 추가',
      passkeyCreate: 'Passkey 생성 및 로그인',
      offlineErr: '지정한 ai-chat Server에 연결할 수 없습니다. 아래 LAN 스캔으로 같은 Wi-Fi의 PC를 찾거나 `ai-chat serve --lan --daemon`을 실행하세요.',
      lanSectionTitle: 'LAN 자동 스캔 (모바일 · 같은 Wi-Fi)',
      lanScanBtn: 'LAN 스캔',
      lanScanningBtn: '스캔 중…',
      lanStopBtn: '중지',
      lanSubnetLabel: '서브넷',
      lanPortLabel: '포트',
      lanFoundCount: (n) => `서버 ${n}대 발견`,
      lanProgress: (d, t) => `스캔 중 ${d}/${t}`,
      lanConnectBtn: '연결',
      lanOpenDirectBtn: '직접 열기',
      lanLocalBadge: '현재 기기',
      lanBadge: 'LAN',
      lanEmptyHint: '발견된 서버가 없습니다. PC에서 `ai-chat serve --lan --daemon` 실행 후 다시 스캔해 보세요.',
      lanPhoneTipTitle: '모바일 직접 접속 (HTTPS 혼합 콘텐츠 우회)',
      lanPhoneTipBody: 'HTTPS 페이지(GitHub Pages)에서는 브라우저 보안 정책으로 일반 HTTP LAN IP 호출이 차단될 수 있습니다. PC에서 `ai-chat serve --lan --daemon` 실행 후 아래 LAN 주소를 직접 열거나 HTTPS(Tailscale 등)를 사용하세요.',
      lanDirectInputPlaceholder: '예: 192.168.1.42 또는 MacBook.local',
      lanDirectOpen: 'LAN 직접 열기',
      lanRecentLabel: '최근 서버',
    };
  }
  if (locale === 'en') {
    return {
      title: 'Connect to Local / LAN ai-chat Server',
      desc: 'Your sessions stay on your machine. First-time connection opens a local approval window and prompts Passkey sign-in — no terminal commands needed.',
      serverUrlLabel: 'Server URL',
      reconnect: 'Reconnect',
      blocked: 'Blocked',
      waitSec: (s) => `Wait ${s}s`,
      revokedAlert: 'Previous authorization was revoked locally. Please re-authorize and sign in with Passkey.',
      blockedForeverDesc: 'This site has been permanently blocked locally. Ask the local owner to unblock it in Authorized Clients.',
      blockedForeverNote: 'While permanently blocked, this page will not send authorization requests or open local popups.',
      cooldownDesc: 'Access for this site was recently revoked or denied locally. Entering anti-spam cooldown before requesting authorization again.',
      cooldownLabel: 'Cooldown remaining',
      cooldownNote: 'Re-authorization will be requested automatically once the timer reaches 0. The local owner can also clear the cooldown in Authorized Clients.',
      detecting: 'Detecting ai-chat Server…',
      verifyCodeLabel: 'Verification code',
      openLocalHint: 'If your browser did not switch to the local tab, open the authorization page directly.',
      openLocalBtn: 'Open Local Auth Page',
      passkeyLogin: 'Sign in with Passkey',
      passkeyAdd: 'Register another Passkey',
      passkeyCreate: 'Create Passkey & Sign in',
      offlineErr: 'Could not reach the ai-chat Server. Scan your LAN below to find a computer on the same Wi-Fi, or run `ai-chat serve --lan --daemon`.',
      lanSectionTitle: 'LAN Auto-Discovery (Phone / Same Wi-Fi)',
      lanScanBtn: 'Scan LAN',
      lanScanningBtn: 'Scanning…',
      lanStopBtn: 'Stop',
      lanSubnetLabel: 'Subnet',
      lanPortLabel: 'Port',
      lanFoundCount: (n) => `${n} server${n === 1 ? '' : 's'} found`,
      lanProgress: (d, t) => `Scanning ${d}/${t}`,
      lanConnectBtn: 'Connect',
      lanOpenDirectBtn: 'Open Direct',
      lanLocalBadge: 'This device',
      lanBadge: 'LAN',
      lanEmptyHint: 'No servers found yet. Run `ai-chat serve --lan --daemon` on your computer and tap Scan LAN.',
      lanPhoneTipTitle: 'Direct LAN Access on Phone (HTTPS Mixed-Content Bypass)',
      lanPhoneTipBody: 'Mobile browsers on HTTPS (GitHub Pages) often block plain HTTP LAN probes. Start `ai-chat serve --lan --daemon` on your computer, then open its LAN IP directly below (or use HTTPS / Tailscale).',
      lanDirectInputPlaceholder: 'e.g. 192.168.1.42 or MacBook.local',
      lanDirectOpen: 'Open LAN URL',
      lanRecentLabel: 'Recent servers',
    };
  }
  return {
    title: '連線至本機 / 區網 ai-chat Server',
    desc: '對話內容只留在本機。首次連線會自動在本機彈出授權畫面，同意後直接以 Passkey 登入，不需要手動輸入指令。',
    serverUrlLabel: '伺服器位址',
    reconnect: '重新連線',
    blocked: '已永久封鎖',
    waitSec: (s) => `等待 ${s}s`,
    revokedAlert: '先前授權已在本機被撤銷，請重新完成授權與 Passkey 驗證。',
    blockedForeverDesc: '此網站已被本機永久封鎖。如需重新連線，請由本機擁有者在「授權管理」中手動解除封鎖。',
    blockedForeverNote: '永久封鎖期間不會自動送出任何授權申請，也不會干擾本機畫面。',
    cooldownDesc: '此網站授權已被本機撤銷或拒絕，為避免重複彈窗干擾，已進入安全閉鎖期。倒數結束後將自動重新申請授權。',
    cooldownLabel: '安全閉鎖期倒數',
    cooldownNote: '倒數歸零後將自動重新送出授權申請；若你是本機擁有者，也可直接在本機「授權管理」中點選「解除閉鎖」。',
    detecting: '正在偵測 ai-chat Server…',
    verifyCodeLabel: '本機視窗核對碼',
    openLocalHint: '若瀏覽器未自動切換到本機分頁，可直接點右側按鈕開啟授權頁。',
    openLocalBtn: '開啟本機授權頁',
    passkeyLogin: '使用 Passkey 登入',
    passkeyAdd: '新增另一把 Passkey',
    passkeyCreate: '使用 Passkey 建立並登入',
    offlineErr: '找不到執行中的 ai-chat Server。若使用手機或另一台裝置，請在電腦執行 `ai-chat serve --lan --daemon` 並使用下方區網自動掃描。',
    lanSectionTitle: '區網自動掃描（手機／同 Wi-Fi 遠端使用）',
    lanScanBtn: '掃描區網',
    lanScanningBtn: '掃描中…',
    lanStopBtn: '停止',
    lanSubnetLabel: '網段前綴',
    lanPortLabel: '埠號',
    lanFoundCount: (n) => `已找到 ${n} 台伺服器`,
    lanProgress: (d, t) => `掃描進度 ${d}/${t}`,
    lanConnectBtn: '連線',
    lanOpenDirectBtn: '直接開啟',
    lanLocalBadge: '本機',
    lanBadge: '區網',
    lanEmptyHint: '尚未找到區網伺服器。請在電腦執行 `ai-chat serve --lan --daemon` 後再按「掃描區網」。',
    lanPhoneTipTitle: '手機直接開啟（避開 HTTPS 混合內容阻擋）',
    lanPhoneTipBody: '手機瀏覽器在 HTTPS 網頁（GitHub Pages）通常會阻擋明文 HTTP 的區網掃描。建議電腦啟動 `ai-chat serve --lan --daemon` 後，直接在下方輸入電腦區網 IP 開啟（或搭配 Tailscale HTTPS）。',
    lanDirectInputPlaceholder: '例如 192.168.1.42 或 MacBook.local',
    lanDirectOpen: '直接以區網開啟',
    lanRecentLabel: '最近連線過的伺服器',
  };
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
  const g = getGateStrings(locale);
  const [serverUrl, setServerUrl] = useState(
    () =>
      readServerUrlFromQuery() ||
      window.localStorage.getItem('ai-chat:server-url') ||
      'http://127.0.0.1:3847',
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
  const [recentServers, setRecentServers] = useState<string[]>(() => loadRecentServers());
  const [scanSubnet, setScanSubnet] = useState('192.168.1.');
  const [scanPort, setScanPort] = useState(String(DEFAULT_SERVER_PORT));
  const [directLanInput, setDirectLanInput] = useState('');
  const [scanState, setScanState] = useState<LanScanProgress>({
    scanned: 0,
    total: 0,
    found: [],
    mixedContentBlocked: false,
    detectedSubnet: null,
    active: false,
  });

  const autoPasskeyAttemptedRef = useRef(false);
  const autoScanTriggeredRef = useRef(false);
  const scanAbortRef = useRef<AbortController | null>(null);

  const origin = window.location.origin;
  const base = (normalizeServerUrl(serverUrl) || serverUrl).replace(/\/+$/, '');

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

      setRecentServers(saveRecentServer(base));
      window.sessionStorage.setItem('ai-chat:auth-token', verify.token);
      onConnected();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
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

      setRecentServers(saveRecentServer(base));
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

  const initiateConnection = useCallback(
    async (forceOpen = false, overrideUrl?: string) => {
      const targetBase = (normalizeServerUrl(overrideUrl || serverUrl) || overrideUrl || serverUrl).replace(
        /\/+$/,
        '',
      );
      if (overrideUrl) {
        setServerUrl(targetBase);
      }
      setBusy(true);
      setErrorMsg(null);
      setStep('connecting');
      autoPasskeyAttemptedRef.current = false;
      try {
        window.localStorage.setItem('ai-chat:server-url', targetBase);
        const res = await fetch(`${targetBase}/api/auth/origin-request`, {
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
          setStatusMsg(g.blockedForeverDesc);
          return;
        }

        if (res.status === 429 || data.status === 'cooldown') {
          const secs = Math.max(1, Number(data.retryAfterSec || 60));
          setCooldownRemaining(secs);
          setCode(null);
          setAuthorizeUrl(null);
          setStep('cooldown');
          setStatusMsg(g.cooldownDesc);
          return;
        }

        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

        setRecentServers(saveRecentServer(targetBase));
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
              `${targetBase}/authorize?origin=${encodeURIComponent(origin)}&code=${encodeURIComponent(data.code || '')}`,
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
        setErrorMsg(g.offlineErr);
      } finally {
        setBusy(false);
      }
    },
    [serverUrl, origin, locale, g.blockedForeverDesc, g.cooldownDesc, g.offlineErr],
  );

  const stopLanScan = useCallback(() => {
    scanAbortRef.current?.abort();
    scanAbortRef.current = null;
    setScanState((prev) => ({ ...prev, active: false }));
  }, []);

  const startLanScan = useCallback(
    async (opts?: { subnetOverride?: string; autoConnectIfSingle?: boolean }) => {
      scanAbortRef.current?.abort();
      const controller = new AbortController();
      scanAbortRef.current = controller;

      const parsedPort = Math.min(65535, Math.max(1, Number(scanPort) || DEFAULT_SERVER_PORT));
      const subnetToUse = normalizeSubnetPrefix(opts?.subnetOverride ?? scanSubnet);

      const finalResult = await scanLanServers({
        currentUrl: base,
        recentUrls: recentServers,
        subnetPrefix: subnetToUse,
        port: parsedPort,
        includeSubnetScan: true,
        signal: controller.signal,
        onProgress: (progress) => {
          if (progress.detectedSubnet && !opts?.subnetOverride) {
            setScanSubnet(progress.detectedSubnet);
          }
          setScanState(progress);
        },
      });

      if (controller.signal.aborted) return;
      if (
        opts?.autoConnectIfSingle &&
        finalResult.found.length === 1 &&
        finalResult.found[0].url !== base
      ) {
        initiateConnection(false, finalResult.found[0].url);
      }
    },
    [base, recentServers, scanPort, scanSubnet, initiateConnection],
  );

  // Clean up any active LAN scan on unmount
  useEffect(() => {
    return () => {
      scanAbortRef.current?.abort();
    };
  }, []);

  // Automatically start handshake on page load — zero manual CLI steps!
  useEffect(() => {
    initiateConnection();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Whenever initial target is offline (e.g. phone opening GitHub Pages /app where 127.0.0.1 is absent),
  // automatically kick off LAN discovery once so nearby ai-chat servers appear without extra clicks.
  useEffect(() => {
    if (step !== 'offline' || autoScanTriggeredRef.current) return;
    autoScanTriggeredRef.current = true;
    startLanScan({ autoConnectIfSingle: true });
  }, [step, startLanScan]);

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
          setStatusMsg(g.cooldownDesc);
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
  }, [step, base, origin, locale, g.cooldownDesc]);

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

  const handleSelectServer = (srv: DiscoveredServer) => {
    stopLanScan();
    setRecentServers(saveRecentServer(srv.url));
    initiateConnection(true, srv.url);
  };

  const handleOpenDirectLan = () => {
    const parsedPort = Math.min(65535, Math.max(1, Number(scanPort) || DEFAULT_SERVER_PORT));
    const url = normalizeServerUrl(directLanInput, parsedPort);
    if (!url) return;
    setRecentServers(saveRecentServer(url));
    window.location.href = url;
  };

  return (
    <div className="flex min-h-full w-full items-center justify-center overflow-y-auto bg-background p-3 sm:p-4">
      <Card className="my-auto w-full max-w-xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2.5 text-base">
            <AiChatLogo className="size-6 shrink-0" decorative />
            <span>{g.title}</span>
          </CardTitle>
          <CardDescription className="text-xs">{g.desc}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-muted-foreground" htmlFor="ai-chat-server-url">
              {g.serverUrlLabel}
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                id="ai-chat-server-url"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') initiateConnection(true);
                }}
                className="font-mono text-xs"
              />
              <Button
                variant="outline"
                onClick={() => initiateConnection(true)}
                disabled={busy || step === 'blocked_forever' || (step === 'cooldown' && cooldownRemaining > 0)}
                className="shrink-0 gap-1.5"
              >
                <RefreshCw className={busy ? 'size-3.5 animate-spin' : 'size-3.5'} />
                <span>
                  {step === 'blocked_forever'
                    ? g.blocked
                    : step === 'cooldown' && cooldownRemaining > 0
                      ? g.waitSec(cooldownRemaining)
                      : g.reconnect}
                </span>
              </Button>
            </div>
          </div>

          {revoked && step !== 'cooldown' && step !== 'blocked_forever' && (
            <Alert>
              <ShieldAlert className="size-4" />
              <AlertDescription className="text-xs">{g.revokedAlert}</AlertDescription>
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
              <p className="text-[11px] text-muted-foreground">{g.blockedForeverNote}</p>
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
                <span className="text-xs text-muted-foreground">{g.cooldownLabel}</span>
                <span
                  data-testid="remote-cooldown-seconds"
                  className="font-mono text-xl font-bold text-[var(--status-waiting)] tabular-nums"
                >
                  {cooldownRemaining}s
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground">{g.cooldownNote}</p>
            </div>
          )}

          {step === 'connecting' && (
            <div className="flex items-center gap-2 rounded-lg border bg-muted/30 p-3 text-xs text-muted-foreground">
              <Loader2 className="size-4 animate-spin text-primary" />
              <span>{g.detecting}</span>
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
                  <span className="text-xs text-muted-foreground">{g.verifyCodeLabel}</span>
                  <span className="font-mono text-2xl font-bold tracking-[0.2em] text-foreground tabular-nums">
                    {code}
                  </span>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-muted-foreground">{g.openLocalHint}</p>
                {authorizeUrl && (
                  <a
                    href={authorizeUrl}
                    target="_blank"
                    rel="noreferrer"
                    data-testid="open-local-authorize-link"
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent"
                  >
                    <ExternalLink className="size-3" />
                    <span>{g.openLocalBtn}</span>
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
                      <span>{g.passkeyLogin}</span>
                    </Button>
                    <Button variant="outline" onClick={runPasskeyRegister} disabled={busy} className="gap-1.5">
                      <CheckCircle2 className="size-4" />
                      <span>{g.passkeyAdd}</span>
                    </Button>
                  </>
                ) : (
                  <Button onClick={runPasskeyRegister} disabled={busy} className="gap-1.5">
                    <KeyRound className="size-4" />
                    <span>{g.passkeyCreate}</span>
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

          {/* LAN Auto-Discovery section for phones & devices on the same Wi-Fi */}
          <div
            data-testid="lan-discovery-section"
            className="flex flex-col gap-3 rounded-lg border bg-muted/20 p-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-foreground">
                <Radar className={scanState.active ? 'size-4 shrink-0 animate-spin text-primary' : 'size-4 shrink-0 text-primary'} />
                <span className="truncate">{g.lanSectionTitle}</span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {scanState.active ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid="lan-scan-stop-btn"
                    onClick={stopLanScan}
                    className="h-7 px-2.5 text-xs"
                  >
                    {g.lanStopBtn}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    data-testid="lan-scan-btn"
                    onClick={() => startLanScan()}
                    className="h-7 gap-1.5 px-2.5 text-xs"
                  >
                    <Wifi className="size-3.5" />
                    <span>{g.lanScanBtn}</span>
                  </Button>
                )}
              </div>
            </div>

            {/* Subnet & port controls */}
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[140px] flex-1">
                <label className="mb-1 block text-[11px] text-muted-foreground" htmlFor="lan-subnet-input">
                  {g.lanSubnetLabel}
                </label>
                <Input
                  id="lan-subnet-input"
                  data-testid="lan-subnet-input"
                  value={scanSubnet}
                  onChange={(e) => setScanSubnet(e.target.value)}
                  placeholder="192.168.1."
                  className="h-8 font-mono text-xs"
                />
              </div>
              <div className="w-24">
                <label className="mb-1 block text-[11px] text-muted-foreground" htmlFor="lan-port-input">
                  {g.lanPortLabel}
                </label>
                <Input
                  id="lan-port-input"
                  data-testid="lan-port-input"
                  value={scanPort}
                  onChange={(e) => setScanPort(e.target.value)}
                  placeholder="3847"
                  className="h-8 font-mono text-xs"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {COMMON_SUBNET_PREFIXES.map((prefix) => (
                <button
                  key={prefix}
                  type="button"
                  onClick={() => {
                    setScanSubnet(prefix);
                    startLanScan({ subnetOverride: prefix });
                  }}
                  className={
                    scanSubnet === prefix
                      ? 'rounded-full border border-primary bg-primary/12 px-2 py-0.5 font-mono text-[10px] font-medium text-primary'
                      : 'rounded-full border bg-background px-2 py-0.5 font-mono text-[10px] text-muted-foreground hover:border-foreground/30 hover:text-foreground'
                  }
                >
                  {prefix}*
                </button>
              ))}
              {scanState.active && scanState.total > 0 && (
                <span data-testid="lan-scan-progress" className="ml-auto font-mono text-[11px] text-muted-foreground tabular-nums">
                  {g.lanProgress(scanState.scanned, scanState.total)}
                </span>
              )}
              {!scanState.active && scanState.found.length > 0 && (
                <span className="ml-auto text-[11px] font-medium text-primary">
                  {g.lanFoundCount(scanState.found.length)}
                </span>
              )}
            </div>

            {/* Discovered servers list */}
            {scanState.found.length > 0 ? (
              <div className="flex flex-col gap-1.5" data-testid="lan-discovered-list">
                {scanState.found.map((srv) => (
                  <div
                    key={srv.url}
                    data-testid={`lan-server-${srv.url}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background px-3 py-2"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {srv.kind === 'localhost' ? (
                        <Laptop className="size-4 shrink-0 text-primary" />
                      ) : (
                        <Wifi className="size-4 shrink-0 text-primary" />
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-medium text-foreground">{srv.hostname}</span>
                          <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                            {srv.kind === 'localhost' ? g.lanLocalBadge : g.lanBadge}
                          </span>
                          <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                            {srv.latencyMs}ms
                          </span>
                        </div>
                        <div className="truncate font-mono text-[11px] text-muted-foreground">{srv.url}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        data-testid={`lan-connect-${srv.url}`}
                        onClick={() => handleSelectServer(srv)}
                        className="h-7 px-2.5 text-xs"
                      >
                        {g.lanConnectBtn}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            ) : !scanState.active && scanState.scanned > 0 ? (
              <p className="text-[11px] text-muted-foreground">{g.lanEmptyHint}</p>
            ) : null}

            {/* Recent remembered servers */}
            {recentServers.filter((u) => !scanState.found.some((f) => f.url === u)).length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-muted-foreground">{g.lanRecentLabel}:</span>
                {recentServers
                  .filter((u) => !scanState.found.some((f) => f.url === u))
                  .slice(0, 4)
                  .map((url) => (
                    <button
                      key={url}
                      type="button"
                      onClick={() => initiateConnection(true, url)}
                      className="rounded-md border bg-background px-2 py-0.5 font-mono text-[11px] text-foreground hover:bg-accent"
                    >
                      {url.replace(/^https?:\/\//, '')}
                    </button>
                  ))}
              </div>
            )}

            {/* Mobile HTTPS Mixed-Content Direct-LAN fallback helper */}
            {(scanState.mixedContentBlocked || step === 'offline') && (
              <div
                data-testid="lan-phone-direct-helper"
                className="flex flex-col gap-2 rounded-md border border-dashed bg-background/70 p-2.5"
              >
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-foreground">
                  <Smartphone className="size-3.5 shrink-0 text-primary" />
                  <span>{g.lanPhoneTipTitle}</span>
                </div>
                <p className="text-[11px] leading-relaxed text-muted-foreground">{g.lanPhoneTipBody}</p>
                <div className="flex flex-col gap-1.5 sm:flex-row">
                  <Input
                    data-testid="lan-direct-input"
                    value={directLanInput}
                    onChange={(e) => setDirectLanInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleOpenDirectLan();
                    }}
                    placeholder={g.lanDirectInputPlaceholder}
                    className="h-8 font-mono text-xs"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid="lan-direct-open-btn"
                    onClick={handleOpenDirectLan}
                    disabled={!normalizeServerUrl(directLanInput, Number(scanPort) || DEFAULT_SERVER_PORT)}
                    className="h-8 shrink-0 gap-1.5 px-2.5 text-xs"
                  >
                    <ExternalLink className="size-3.5" />
                    <span>{g.lanDirectOpen}</span>
                  </Button>
                </div>
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
