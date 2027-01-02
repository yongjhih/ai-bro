import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  KeyRound,
  Laptop,
  Loader2,
  Lock,
  MessageSquare,
  Moon,
  Radar,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Sun,
  BarChart3,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { AiChatLogo } from '@/components/AiChatLogo';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { getMessages, type Locale } from '@/lib/i18n';
import {
  COMMON_SUBNET_PREFIXES,
  DEFAULT_SERVER_PORT,
  type DiscoveredClientInfo,
  type DiscoveredServer,
  type LanScanProgress,
  type LocalNetworkPermissionState,
  buildLocalNetworkFetchInit,
  isDirectLocalOrLanHostname,
  isLoopbackHostname,
  loadRecentServers,
  normalizeServerUrl,
  normalizeSubnetPrefix,
  queryLocalNetworkPermission,
  readServerUrlFromQuery,
  requestLocalNetworkPermission,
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

function detectLocalBrowserDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Browser';
  const ua = navigator.userAgent || '';
  const device = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? /Mobile/.test(ua)
          ? 'Android Phone'
          : 'Android Tablet'
        : /Macintosh|Mac OS X/.test(ua)
          ? 'macOS'
          : /Windows/.test(ua)
            ? 'Windows'
            : /Linux/.test(ua)
              ? 'Linux'
              : 'Device';
  const browser = /EdgA?\/|EdgiOS\//.test(ua)
    ? 'Edge'
    : /CriOS\/|Chrome\//.test(ua)
      ? 'Chrome'
      : /FxiOS\/|Firefox\//.test(ua)
        ? 'Firefox'
        : /Safari\//.test(ua)
          ? 'Safari'
          : '';
  return browser ? `${device} · ${browser}` : device;
}

export function isRemoteHost(): boolean {
  if (typeof window === 'undefined') return false;
  return !isDirectLocalOrLanHostname(window.location.hostname);
}

interface GateStrings {
  shellSubtitle: string;
  notConnectedBadge: string;
  previewSidebarHint: string;
  nearbyTitle: string;
  nearbyDesc: string;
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
  lanScanBtn: string;
  lanStopBtn: string;
  lanSubnetLabel: string;
  lanPortLabel: string;
  lanFoundCount: (n: number) => string;
  lanProgress: (done: number, total: number) => string;
  lanConnectBtn: string;
  lanLocalBadge: string;
  lanBadge: string;
  lanEmptyHint: string;
  lanPhoneTipTitle: string;
  lanPhoneTipBody: string;
  lanDirectInputPlaceholder: string;
  lanDirectOpen: string;
  lanRecentLabel: string;
  autoRequestedBadge: string;
  manualRequestedBadge: string;
  approvedPasskeyBadge: string;
  autoApprovedLanBadge: string;
  availableBadge: string;
  policyAllowBadge: string;
  policyAskBadge: string;
  thisDeviceLabel: string;
  manualSectionTitle: string;
  composerPreviewPlaceholder: string;
}

function getGateStrings(locale: Locale): GateStrings {
  if (locale === 'ja') {
    return {
      shellSubtitle: '未接続 · サーバーを検索中',
      notConnectedBadge: '未接続',
      previewSidebarHint: 'ai-chat Server に接続するとプロジェクトとチャット一覧が表示されます',
      nearbyTitle: '近くの ai-chat Server',
      nearbyDesc: 'Wi-Fi / Bluetooth のように同一ネットワーク上の ai-chat Server を自動スキャンし、検出したサーバーへ自動で接続リクエストを送信します。',
      serverUrlLabel: '手動でサーバー URL を指定',
      reconnect: '接続',
      blocked: '永久ブロック',
      waitSec: (s) => `待機 ${s}s`,
      revokedAlert: '以前の認証はホスト側で取り消されました。再度承認と Passkey 認証を行ってください。',
      blockedForeverDesc: 'このサイトはホスト側で永久ブロックされています。ホストの「認証管理」から解除してください。',
      blockedForeverNote: '永久ブロック中は承認リクエストを送信しません。',
      cooldownDesc: '認証が取り消されたか拒否されたため、クールダウン中です。カウントダウン終了後に自動再申請します。',
      cooldownLabel: 'クールダウン残り時間',
      cooldownNote: '0秒になると自動で再申請されます。ホスト側で即時解除も可能です。',
      detecting: '接続リクエストを送信しています…',
      verifyCodeLabel: '確認コード',
      openLocalHint: '承認ページが自動で開かない場合は、右のボタンから直接開いてください。',
      openLocalBtn: '承認ページを開く',
      passkeyLogin: 'Passkey でログイン',
      passkeyAdd: '別の Passkey を追加',
      passkeyCreate: 'Passkey を作成してログイン',
      offlineErr: '指定の ai-chat Server に接続できません。PC で `ai-chat serve --lan --daemon` を起動し、下のリストから選択してください。',
      lanScanBtn: '再スキャン',
      lanStopBtn: '停止',
      lanSubnetLabel: 'サブネット',
      lanPortLabel: 'ポート',
      lanFoundCount: (n) => `${n} 台検出`,
      lanProgress: (d, t) => `スキャン中 ${d}/${t}`,
      lanConnectBtn: '接続',
      lanLocalBadge: 'この端末',
      lanBadge: 'LAN',
      lanEmptyHint: '近くのサーバーがまだ見つかりません。PC で `ai-chat serve --lan --daemon` を起動して再スキャンしてください。',
      lanPhoneTipTitle: 'スマホからの直接アクセス（HTTPS 制限回避）',
      lanPhoneTipBody: 'HTTPS（GitHub Pages）からプレーン HTTP の LAN IP への通信はモバイルブラウザに遮断される場合があります。下の LAN アドレスから直接開けます。',
      lanDirectInputPlaceholder: '例: 192.168.1.42 または MacBook.local',
      lanDirectOpen: 'LAN で直接開く',
      lanRecentLabel: '最近のサーバー',
      autoRequestedBadge: '自動接続リクエスト送信済',
      manualRequestedBadge: '承認待ち',
      approvedPasskeyBadge: '承認済 · Passkey 待機',
      autoApprovedLanBadge: 'LAN ポリシーで自動承認済',
      availableBadge: '接続可能',
      policyAllowBadge: 'LAN 自動許可',
      policyAskBadge: '都度確認',
      thisDeviceLabel: 'この端末',
      manualSectionTitle: '手動接続・スキャン設定',
      composerPreviewPlaceholder: 'サーバーに接続するとここから直接返信できます…',
    };
  }
  if (locale === 'ko') {
    return {
      shellSubtitle: '연결 안 됨 · 서버 검색 중',
      notConnectedBadge: '연결 안 됨',
      previewSidebarHint: 'ai-chat Server에 연결되면 프로젝트와 대화 목록이 여기에 표시됩니다',
      nearbyTitle: '주변 ai-chat Server',
      nearbyDesc: 'Wi-Fi / Bluetooth 목록처럼 같은 네트워크의 ai-chat Server를 자동 스캔하고 발견된 서버에 자동으로 연결 요청을 보냅니다.',
      serverUrlLabel: '서버 주소 직접 입력',
      reconnect: '연결',
      blocked: '영구 차단됨',
      waitSec: (s) => `대기 ${s}s`,
      revokedAlert: '이전 권한이 호스트에서 철회되었습니다. 다시 승인 및 Passkey 로그인을 진행해 주세요.',
      blockedForeverDesc: '이 사이트는 호스트에서 영구 차단되었습니다. 호스트의 "권한 관리"에서 차단을 해제해 주세요.',
      blockedForeverNote: '영구 차단 상태에서는 승인 요청을 보내지 않습니다.',
      cooldownDesc: '최근 권한이 철회되거나 거부되어 쿨다운 중입니다. 카운트다운이 끝나면 자동으로 재요청합니다.',
      cooldownLabel: '쿨다운 남은 시간',
      cooldownNote: '0초가 되면 자동으로 재요청됩니다. 호스트에서 즉시 해제할 수도 있습니다.',
      detecting: '연결 요청을 보내는 중…',
      verifyCodeLabel: '확인 코드',
      openLocalHint: '승인 페이지가 자동으로 열리지 않으면 오른쪽 버튼을 눌러 직접 열어 주세요.',
      openLocalBtn: '승인 페이지 열기',
      passkeyLogin: 'Passkey로 로그인',
      passkeyAdd: '다른 Passkey 추가',
      passkeyCreate: 'Passkey 생성 및 로그인',
      offlineErr: '지정한 ai-chat Server에 연결할 수 없습니다. PC에서 `ai-chat serve --lan --daemon` 실행 후 아래 목록에서 선택하세요.',
      lanScanBtn: '다시 스캔',
      lanStopBtn: '중지',
      lanSubnetLabel: '서브넷',
      lanPortLabel: '포트',
      lanFoundCount: (n) => `${n}대 발견`,
      lanProgress: (d, t) => `스캔 중 ${d}/${t}`,
      lanConnectBtn: '연결',
      lanLocalBadge: '현재 기기',
      lanBadge: 'LAN',
      lanEmptyHint: '아직 주변 서버가 발견되지 않았습니다. PC에서 `ai-chat serve --lan --daemon` 실행 후 다시 스캔해 보세요.',
      lanPhoneTipTitle: '모바일 직접 접속 (HTTPS 혼합 콘텐츠 우회)',
      lanPhoneTipBody: 'HTTPS(GitHub Pages)에서는 모바일 브라우저 정책으로 일반 HTTP LAN 스캔이 차단될 수 있습니다. 아래에서 LAN 주소를 직접 열 수 있습니다.',
      lanDirectInputPlaceholder: '예: 192.168.1.42 또는 MacBook.local',
      lanDirectOpen: 'LAN 직접 열기',
      lanRecentLabel: '최근 서버',
      autoRequestedBadge: '자동 연결 요청됨',
      manualRequestedBadge: '승인 대기 중',
      approvedPasskeyBadge: '승인됨 · Passkey 대기',
      autoApprovedLanBadge: 'LAN 정책 자동 승인',
      availableBadge: '연결 가능',
      policyAllowBadge: 'LAN 자동 허용',
      policyAskBadge: '호스트 확인 필요',
      thisDeviceLabel: '현재 기기',
      manualSectionTitle: '수동 연결 및 스캔 설정',
      composerPreviewPlaceholder: '서버에 연결하면 여기서 바로 답장할 수 있습니다…',
    };
  }
  if (locale === 'en') {
    return {
      shellSubtitle: 'Not connected · Scanning for servers',
      notConnectedBadge: 'Disconnected',
      previewSidebarHint: 'Connect to an ai-chat Server to load your projects and live AI conversations',
      nearbyTitle: 'Nearby ai-chat Servers',
      nearbyDesc: 'Automatically scans your device and Wi-Fi LAN like a Wi-Fi / Bluetooth list, and auto-requests connection to discovered servers.',
      serverUrlLabel: 'Manual server URL',
      reconnect: 'Connect',
      blocked: 'Blocked',
      waitSec: (s) => `Wait ${s}s`,
      revokedAlert: 'Previous authorization was revoked locally. Please re-authorize and sign in with Passkey.',
      blockedForeverDesc: 'This site has been permanently blocked locally. Ask the local owner to unblock it in Authorized Clients.',
      blockedForeverNote: 'While permanently blocked, this page will not send authorization requests or open local popups.',
      cooldownDesc: 'Access for this site was recently revoked or denied locally. Entering anti-spam cooldown before requesting authorization again.',
      cooldownLabel: 'Cooldown remaining',
      cooldownNote: 'Re-authorization will be requested automatically once the timer reaches 0. The local owner can also clear the cooldown in Authorized Clients.',
      detecting: 'Sending connection request…',
      verifyCodeLabel: 'Verification code',
      openLocalHint: 'If your browser did not switch to the local tab, open the authorization page directly.',
      openLocalBtn: 'Open Local Auth Page',
      passkeyLogin: 'Sign in with Passkey',
      passkeyAdd: 'Register another Passkey',
      passkeyCreate: 'Create Passkey & Sign in',
      offlineErr: 'Could not reach the target ai-chat Server. Start `ai-chat serve --lan --daemon` on your computer and select it from the nearby list.',
      lanScanBtn: 'Scan',
      lanStopBtn: 'Stop',
      lanSubnetLabel: 'Subnet',
      lanPortLabel: 'Port',
      lanFoundCount: (n) => `${n} found`,
      lanProgress: (d, t) => `Scanning ${d}/${t}`,
      lanConnectBtn: 'Connect',
      lanLocalBadge: 'Localhost',
      lanBadge: 'LAN',
      lanEmptyHint: 'No nearby servers found yet. Run `ai-chat serve --lan --daemon` on your computer and tap Scan.',
      lanPhoneTipTitle: 'Why HTTPS Phone Scan May Show 0 Servers',
      lanPhoneTipBody: 'Mobile browsers on HTTPS block both plain http:// and untrusted self-signed https:// certs. Fastest: open Authorized Clients on your computer and scan "Direct LAN URL" QR (no cert needed). For /app + Passkey: scan "Phone CA Cert QR" once to install trust, then scan /app QR or tap Scan.',
      lanDirectInputPlaceholder: 'e.g. 192.168.1.42 or MacBook.local',
      lanDirectOpen: 'Open LAN URL',
      lanRecentLabel: 'Recent servers',
      autoRequestedBadge: 'Auto-requested',
      manualRequestedBadge: 'Awaiting approval',
      approvedPasskeyBadge: 'Approved · Passkey ready',
      autoApprovedLanBadge: 'Auto-approved by LAN policy',
      availableBadge: 'Available',
      policyAllowBadge: 'LAN auto-allow',
      policyAskBadge: 'Ask locally',
      thisDeviceLabel: 'This device',
      manualSectionTitle: 'Manual URL & Scan Options',
      composerPreviewPlaceholder: 'Connect to an ai-chat server to reply directly from here…',
    };
  }
  return {
    shellSubtitle: '尚未連線 · 正在尋找伺服器',
    notConnectedBadge: '尚未連線',
    previewSidebarHint: '接入 ai-chat Server 後，你的專案與即時 AI 對話清單會顯示在這裡',
    nearbyTitle: '附近的 ai-chat Server',
    nearbyDesc: '如同 Wi-Fi / 藍牙裝置清單，自動掃描本機與同 Wi-Fi 區網的 ai-chat Server，並對偵測到的伺服器自動發起連線請求。',
    serverUrlLabel: '手動輸入伺服器位址',
    reconnect: '連線',
    blocked: '已永久封鎖',
    waitSec: (s) => `等待 ${s}s`,
    revokedAlert: '先前授權已在本機被撤銷，請重新完成授權與 Passkey 驗證。',
    blockedForeverDesc: '此網站已被本機永久封鎖。如需重新連線，請由本機擁有者在「授權管理」中手動解除封鎖。',
    blockedForeverNote: '永久封鎖期間不會自動送出任何授權申請，也不會干擾本機畫面。',
    cooldownDesc: '此網站授權已被本機撤銷或拒絕，為避免重複彈窗干擾，已進入安全閉鎖期。倒數結束後將自動重新申請授權。',
    cooldownLabel: '安全閉鎖期倒數',
    cooldownNote: '倒數歸零後將自動重新送出授權申請；若你是本機擁有者，也可直接在本機「授權管理」中點選「解除閉鎖」。',
    detecting: '正在自動發起連線請求…',
    verifyCodeLabel: '本機視窗核對碼',
    openLocalHint: '若瀏覽器未自動切換到本機分頁，可直接點右側按鈕開啟授權頁。',
    openLocalBtn: '開啟本機授權頁',
    passkeyLogin: '使用 Passkey 登入',
    passkeyAdd: '新增另一把 Passkey',
    passkeyCreate: '使用 Passkey 建立並登入',
    offlineErr: '找不到預設的 ai-chat Server。若使用手機或另一台裝置，請在電腦執行 `ai-chat serve --lan --daemon`，上方清單會自動掃描顯示。',
    lanScanBtn: '重新掃描',
    lanStopBtn: '停止',
    lanSubnetLabel: '網段前綴',
    lanPortLabel: '埠號',
    lanFoundCount: (n) => `已找到 ${n} 台`,
    lanProgress: (d, t) => `掃描中 ${d}/${t}`,
    lanConnectBtn: '連線',
    lanLocalBadge: '本機',
    lanBadge: '區網',
    lanEmptyHint: '尚未找到附近伺服器。請在電腦執行 `ai-chat serve --lan --daemon` 後按「重新掃描」。',
    lanPhoneTipTitle: '為什麼手機在 HTTPS 頁面可能還沒掃到伺服器？',
    lanPhoneTipBody: '手機瀏覽器在 HTTPS 會同時阻擋「明文 http://」與「尚未信任的自簽 https:// 憑證」。最快連法：在電腦右下角「授權管理」掃「直接區網網址」QR Code（免裝憑證，1 秒連上）；若要從 /app 用 Passkey，先掃「手機下載 CA 憑證」安裝信任一次，再掃 /app QR Code 或按重新掃描即可立刻掃到。',
    lanDirectInputPlaceholder: '例如 192.168.86.157 或 mac.lan',
    lanDirectOpen: '直接以區網開啟',
    lanRecentLabel: '最近連線過',
    autoRequestedBadge: '已自動發起連線請求',
    manualRequestedBadge: '等待本機核准',
    approvedPasskeyBadge: '已核准 · 等待 Passkey',
    autoApprovedLanBadge: '區網策略已自動核准',
    availableBadge: '可連線',
    policyAllowBadge: '區網自動允許',
    policyAskBadge: '需本機詢問',
    thisDeviceLabel: '此裝置',
    manualSectionTitle: '手動連線與掃描設定',
    composerPreviewPlaceholder: '選擇並連線至 ai-chat Server 後，即可從這裡直接回覆…',
  };
}

interface ActiveRequestMeta {
  url: string;
  autoRequested: boolean;
  autoApproved: boolean;
  lanAccessPolicy?: 'ask' | 'allow';
}

export function RemoteConnectGate({
  locale,
  revoked = false,
  dark,
  onToggleTheme,
  onConnected,
}: {
  locale: Locale;
  revoked?: boolean;
  dark?: boolean;
  onToggleTheme?: () => void;
  onConnected: () => void;
}) {
  const t = getMessages(locale);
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
  const [scanSubnet, setScanSubnet] = useState('');
  const [scanPort, setScanPort] = useState(String(DEFAULT_SERVER_PORT));
  const [directLanInput, setDirectLanInput] = useState('');
  const [clientIdentity, setClientIdentity] = useState<DiscoveredClientInfo | null>(null);
  const [activeMeta, setActiveMeta] = useState<ActiveRequestMeta>(() => ({
    url: (
      readServerUrlFromQuery() ||
      window.localStorage.getItem('ai-chat:server-url') ||
      'http://127.0.0.1:3847'
    ).replace(/\/+$/, ''),
    autoRequested: true,
    autoApproved: false,
  }));
  const [autoRequestedUrls, setAutoRequestedUrls] = useState<Record<string, boolean>>({});
  const [scanState, setScanState] = useState<LanScanProgress>({
    scanned: 0,
    total: 0,
    found: [],
    mixedContentBlocked: false,
    detectedSubnet: null,
    active: false,
  });
  const [lnaPermission, setLnaPermission] = useState<LocalNetworkPermissionState>('unsupported');
  const [requestingLna, setRequestingLna] = useState(false);

  useEffect(() => {
    queryLocalNetworkPermission().then(setLnaPermission).catch(() => {});
  }, []);

  const autoPasskeyAttemptedRef = useRef(false);
  const autoScanTriggeredRef = useRef(false);
  const scanAbortRef = useRef<AbortController | null>(null);

  const origin = window.location.origin;
  const base = (normalizeServerUrl(serverUrl) || serverUrl).replace(/\/+$/, '');
  const fallbackDeviceLabel = useMemo(() => detectLocalBrowserDeviceLabel(), []);

  const runPasskeyRegister = useCallback(async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const optUrl = `${base}/api/auth/passkey/register/options`;
      const optRes = await fetch(
        optUrl,
        buildLocalNetworkFetchInit(optUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ origin }),
        }),
      );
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

      const verifyUrl = `${base}/api/auth/passkey/register/verify`;
      const verifyRes = await fetch(
        verifyUrl,
        buildLocalNetworkFetchInit(verifyUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            origin,
            credentialId: cred.id,
            publicKeySpkiBase64url: bufToBase64url(spki),
            clientDataJSON: bufToBase64url(response.clientDataJSON),
            label: clientIdentity?.deviceName || fallbackDeviceLabel,
          }),
        }),
      );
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
  }, [base, origin, locale, onConnected, clientIdentity?.deviceName, fallbackDeviceLabel]);

  const runPasskeyLogin = useCallback(async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const optUrl = `${base}/api/auth/passkey/login/options`;
      const optRes = await fetch(
        optUrl,
        buildLocalNetworkFetchInit(optUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ origin }),
        }),
      );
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

      const verifyUrl = `${base}/api/auth/passkey/login/verify`;
      const verifyRes = await fetch(
        verifyUrl,
        buildLocalNetworkFetchInit(verifyUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            origin,
            credentialId: cred.id,
            clientDataJSON: bufToBase64url(response.clientDataJSON),
            authenticatorData: bufToBase64url(response.authenticatorData),
            signature: bufToBase64url(response.signature),
          }),
        }),
      );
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
    async (forceOpen = false, overrideUrl?: string, isAuto = false) => {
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
      setActiveMeta((prev) => ({
        ...prev,
        url: targetBase,
        autoRequested: isAuto,
        autoApproved: false,
      }));
      if (isAuto) {
        setAutoRequestedUrls((prev) => ({ ...prev, [targetBase]: true }));
      }
      autoPasskeyAttemptedRef.current = false;
      try {
        window.localStorage.setItem('ai-chat:server-url', targetBase);
        const reqUrl = `${targetBase}/api/auth/origin-request`;
        const res = await fetch(
          reqUrl,
          buildLocalNetworkFetchInit(reqUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ origin, forceOpen }),
          }),
        );
        const data = await res.json();

        if (data.clientInfo && typeof data.clientInfo === 'object') {
          setClientIdentity(data.clientInfo as DiscoveredClientInfo);
        }
        const serverPolicy =
          data.lanAccessPolicy === 'allow' || data.lanAccessPolicy === 'ask'
            ? (data.lanAccessPolicy as 'ask' | 'allow')
            : undefined;
        setActiveMeta({
          url: targetBase,
          autoRequested: isAuto,
          autoApproved: Boolean(data.autoApproved),
          lanAccessPolicy: serverPolicy,
        });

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
            data.autoApproved
              ? locale === 'zh-TW'
                ? '此伺服器已啟用「區網裝置自動核准」，正在啟動 Passkey 驗證…'
                : 'Auto-approved by server LAN policy. Starting Passkey verification…'
              : locale === 'zh-TW'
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
              ? '已自動向此伺服器發起連線請求並開啟核准確認頁，同意後將自動啟用 Passkey。'
              : 'Connection request sent automatically. Approve on the host to trigger Passkey sign-in.',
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
      const rawSubnet = opts?.subnetOverride !== undefined ? opts.subnetOverride : scanSubnet;
      const subnetToUse = rawSubnet ? normalizeSubnetPrefix(rawSubnet) : null;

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
          if (progress.localNetworkPermission) {
            setLnaPermission(progress.localNetworkPermission);
          }
          const withClient = progress.found.find((f) => f.clientInfo?.ip);
          if (withClient?.clientInfo) {
            setClientIdentity((cur) => cur || withClient.clientInfo || null);
          }
          setScanState(progress);
        },
      });

      queryLocalNetworkPermission().then(setLnaPermission).catch(() => {});
      if (controller.signal.aborted) return;
      if (
        opts?.autoConnectIfSingle &&
        finalResult.found.length > 0 &&
        finalResult.found[0].url !== base
      ) {
        // Automatically initiate connection request for the top discovered nearby server
        initiateConnection(false, finalResult.found[0].url, true);
      }
    },
    [base, recentServers, scanPort, scanSubnet, initiateConnection],
  );

  useEffect(() => {
    return () => {
      scanAbortRef.current?.abort();
    };
  }, []);

  // Automatically start handshake on page load — zero manual CLI steps!
  useEffect(() => {
    initiateConnection(false, undefined, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Whenever initial target is offline (e.g. phone opening GitHub Pages /app where 127.0.0.1 is absent),
  // automatically kick off LAN discovery once so nearby ai-chat servers appear like a Wi-Fi/BT list.
  useEffect(() => {
    if (step !== 'offline' || autoScanTriggeredRef.current) return;
    autoScanTriggeredRef.current = true;
    startLanScan({ autoConnectIfSingle: true });
  }, [step, startLanScan]);

  // Poll server while waiting for host approval
  useEffect(() => {
    if (step !== 'waiting_local') return;
    const timer = window.setInterval(async () => {
      try {
        const statusUrl = `${base}/api/auth/origin-status?origin=${encodeURIComponent(origin)}`;
        const res = await fetch(statusUrl, buildLocalNetworkFetchInit(statusUrl));
        if (!res.ok) return;
        const data = await res.json();
        if (data.clientInfo && typeof data.clientInfo === 'object') {
          setClientIdentity(data.clientInfo as DiscoveredClientInfo);
        }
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
      initiateConnection(false, undefined, true);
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
        const statusUrl = `${base}/api/auth/origin-status?origin=${encodeURIComponent(origin)}`;
        const res = await fetch(statusUrl, buildLocalNetworkFetchInit(statusUrl));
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

  // Combine discovered servers with the active target (when reachable) into a unified Wi-Fi/BT device list
  const deviceList = useMemo<DiscoveredServer[]>(() => {
    const map = new Map<string, DiscoveredServer>();
    for (const srv of scanState.found) {
      map.set(srv.url, srv);
    }
    if (step !== 'offline' && base && !map.has(base)) {
      let hostLabel = base;
      let portNum = DEFAULT_SERVER_PORT;
      let kind: 'localhost' | 'lan' = 'lan';
      try {
        const u = new URL(base);
        hostLabel = u.hostname;
        portNum = Number(u.port || DEFAULT_SERVER_PORT);
        kind = isLoopbackHostname(u.hostname) ? 'localhost' : 'lan';
      } catch {
        // ignore
      }
      map.set(base, {
        url: base,
        hostname: hostLabel,
        version: '0.1.0',
        port: portNum,
        kind,
        latencyMs: 1,
        lanUrls: [],
        lanAccessPolicy: activeMeta.lanAccessPolicy,
      });
    }
    return Array.from(map.values()).sort((a, b) => {
      // Keep active server at top, then LAN / localhost by latency
      if (a.url === base && b.url !== base) return -1;
      if (b.url === base && a.url !== base) return 1;
      return a.latencyMs - b.latencyMs;
    });
  }, [scanState.found, step, base, activeMeta.lanAccessPolicy]);

  const handleSelectServer = (srv: DiscoveredServer) => {
    stopLanScan();
    setRecentServers(saveRecentServer(srv.url));
    initiateConnection(true, srv.url, false);
  };

  const handleOpenDirectLan = (scheme: 'http' | 'https' = 'http') => {
    const parsedPort = Math.min(65535, Math.max(1, Number(scanPort) || DEFAULT_SERVER_PORT));
    const trimmed = directLanInput.trim();
    if (!trimmed) return;
    const withScheme = /^https?:\/\//i.test(trimmed)
      ? trimmed.replace(/^https?:\/\//i, `${scheme}://`)
      : `${scheme}://${trimmed}`;
    const url = normalizeServerUrl(withScheme, parsedPort);
    if (!url) return;
    const finalUrl =
      scheme === 'https' && !/:\d+$/.test(url) && !/^https:\/\/[^/:]+:\d+/.test(url)
        ? `${url}:${parsedPort}`
        : url;
    setRecentServers(saveRecentServer(finalUrl));
    window.location.href = finalUrl;
  };

  const deviceSummaryText = clientIdentity?.ip
    ? `${clientIdentity.deviceName || fallbackDeviceLabel} · ${clientIdentity.ip}`
    : fallbackDeviceLabel;

  return (
    <div
      data-testid="remote-messenger-shell"
      className="flex h-full w-full flex-col overflow-hidden bg-background text-foreground"
    >
      {/* Main Messenger App Shell Preview (Sidebar Preview + Nearby Server Discovery Main Pane) */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Sidebar Preview (Desktop / Tablet): shows the real Messenger layout skeleton */}
        <aside
          aria-label="Messenger sidebar preview"
          className="hidden w-72 shrink-0 flex-col border-r bg-sidebar/60 md:flex"
        >
          {/* Brand Header */}
          <div className="flex items-center justify-between border-b px-3 py-2.5">
            <div className="flex min-w-0 items-center gap-2">
              <AiChatLogo className="size-7 shrink-0" decorative />
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold leading-tight">ai-chat</div>
                <div className="truncate text-[11px] text-muted-foreground">{g.shellSubtitle}</div>
              </div>
            </div>
            {onToggleTheme && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-7 shrink-0"
                onClick={onToggleTheme}
                aria-label="Toggle theme"
              >
                {dark ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
              </Button>
            )}
          </div>

          {/* Muted Messenger Navigation Strip */}
          <div className="grid grid-cols-4 gap-1 border-b px-2 py-1.5 opacity-60">
            <div className="flex flex-col items-center gap-0.5 rounded-md bg-accent/70 py-1.5 text-[10px] font-medium text-foreground">
              <MessageSquare className="size-3.5" />
              <span className="truncate">{t.navChats}</span>
            </div>
            <div className="flex flex-col items-center gap-0.5 rounded-md py-1.5 text-[10px] text-muted-foreground">
              <Search className="size-3.5" />
              <span className="truncate">{t.navSearch}</span>
            </div>
            <div className="flex flex-col items-center gap-0.5 rounded-md py-1.5 text-[10px] text-muted-foreground">
              <BarChart3 className="size-3.5" />
              <span className="truncate">{t.navUsage}</span>
            </div>
            <div className="flex flex-col items-center gap-0.5 rounded-md py-1.5 text-[10px] text-muted-foreground">
              <Sparkles className="size-3.5" />
              <span className="truncate">{t.navAiChat}</span>
            </div>
          </div>

          {/* Subtle Session List Preview Skeleton */}
          <div className="flex flex-1 flex-col gap-2.5 overflow-hidden p-3">
            <div className="rounded-md border border-dashed bg-background/50 px-2.5 py-2 text-[11px] leading-relaxed text-muted-foreground">
              {g.previewSidebarHint}
            </div>
            <div className="flex flex-col gap-2 opacity-45" aria-hidden="true">
              {[0, 1, 2, 3].map((idx) => (
                <div key={idx} className="rounded-lg border bg-card/60 p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="h-3 w-32 rounded bg-muted" />
                    <div className="h-2.5 w-8 rounded bg-muted" />
                  </div>
                  <div className="mt-2 h-2.5 w-44 rounded bg-muted/70" />
                  <div className="mt-2 flex items-center gap-1.5">
                    <div className="h-4 w-12 rounded-full bg-muted" />
                    <div className="h-4 w-14 rounded-full bg-muted/70" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </aside>

        {/* Right Main Pane: Top Messenger Bar + Wi-Fi/Bluetooth Server Discovery List + Preview Composer */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {/* Top Conversation Bar */}
          <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b bg-background/95 px-3 sm:px-4">
            <div className="flex min-w-0 items-center gap-2">
              <AiChatLogo className="size-6 shrink-0 md:hidden" decorative />
              <span className="truncate text-sm font-semibold">{g.nearbyTitle}</span>
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border bg-muted/50 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                {scanState.active ? (
                  <Loader2 className="size-3 animate-spin text-primary" />
                ) : (
                  <WifiOff className="size-3" />
                )}
                <span>{g.notConnectedBadge}</span>
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <div
                data-testid="remote-device-identity"
                className="hidden items-center gap-1.5 rounded-full border bg-muted/40 px-2.5 py-1 font-mono text-[11px] text-muted-foreground sm:inline-flex"
                title={g.thisDeviceLabel}
              >
                <Smartphone className="size-3 shrink-0 text-primary" />
                <span className="max-w-[220px] truncate">{deviceSummaryText}</span>
              </div>
              {onToggleTheme && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-8 md:hidden"
                  onClick={onToggleTheme}
                  aria-label="Toggle theme"
                >
                  {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
                </Button>
              )}
            </div>
          </header>

          {/* Main Scrollable Content: Wi-Fi / Bluetooth-style Server Discovery */}
          <main className="flex-1 overflow-y-auto px-3 py-4 sm:px-6 sm:py-6">
            <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
              {revoked && step !== 'cooldown' && step !== 'blocked_forever' && (
                <Alert>
                  <ShieldAlert className="size-4" />
                  <AlertDescription className="text-xs">{g.revokedAlert}</AlertDescription>
                </Alert>
              )}

              {/* Wi-Fi / Bluetooth-style Nearby Server List Card */}
              <section
                data-testid="lan-discovery-section"
                className="overflow-hidden rounded-xl border bg-card shadow-xs"
              >
                {/* List Header */}
                <div className="flex items-center justify-between gap-2 border-b bg-muted/25 px-4 py-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Radar
                        className={
                          scanState.active || step === 'connecting'
                            ? 'size-4 shrink-0 animate-spin text-primary'
                            : 'size-4 shrink-0 text-primary'
                        }
                      />
                      <h2 className="truncate text-sm font-semibold">{g.nearbyTitle}</h2>
                      {scanState.active && scanState.total > 0 ? (
                        <span
                          data-testid="lan-scan-progress"
                          className="shrink-0 whitespace-nowrap rounded-full bg-primary/10 px-2 py-0.5 font-mono text-[10px] font-medium text-primary tabular-nums"
                        >
                          {g.lanProgress(scanState.scanned, scanState.total)}
                        </span>
                      ) : deviceList.length > 0 ? (
                        <span className="shrink-0 whitespace-nowrap rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                          {g.lanFoundCount(deviceList.length)}
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                      {g.nearbyDesc}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {scanState.active ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-testid="lan-scan-stop-btn"
                        onClick={stopLanScan}
                        className="h-8 px-3 text-xs"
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
                        className="h-8 gap-1.5 px-3 text-xs"
                      >
                        <Wifi className="size-3.5" />
                        <span>{g.lanScanBtn}</span>
                      </Button>
                    )}
                  </div>
                </div>

                {/* Local Network Access (LNA) permission status & trigger bar */}
                {window.location.protocol === 'https:' && (
                  <div
                    data-testid="lna-permission-bar"
                    data-lna-state={lnaPermission}
                    className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/15 px-4 py-2 text-[11px]"
                  >
                    {lnaPermission === 'granted' ? (
                      <div className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
                        <ShieldCheck className="size-3.5 shrink-0" />
                        <span>
                          {locale === 'zh-TW'
                            ? '瀏覽器已允許「區域網路存取」，可直接掃描 HTTP / HTTPS 區網伺服器。'
                            : locale === 'ja'
                              ? 'ローカルネットワークアクセス許可済み（HTTP / HTTPS 両方をスキャン可能）'
                              : locale === 'ko'
                                ? '로컬 네트워크 접근이 허용되었습니다 (HTTP / HTTPS LAN 자동 스캔 가능).'
                                : 'Local Network Access granted — scanning both HTTP & HTTPS LAN servers directly.'}
                        </span>
                      </div>
                    ) : lnaPermission === 'prompt' ? (
                      <>
                        <div className="flex min-w-0 flex-1 items-center gap-1.5 text-foreground">
                          <Wifi className="size-3.5 shrink-0 text-primary" />
                          <span>
                            {locale === 'zh-TW'
                              ? 'Chrome 需要你同意「區域網路存取」權限才能掃描同 Wi-Fi 的電腦。'
                              : locale === 'ja'
                                ? '同一 Wi-Fi の PC をスキャンするには、ブラウザの「ローカルネットワークアクセス」許可が必要です。'
                                : locale === 'ko'
                                  ? '같은 Wi-Fi의 PC를 스캔하려면 브라우저의 "로컬 네트워크 접근" 권한을 허용해 주세요.'
                                  : 'Allow browser "Local Network Access" so this page can scan & connect to your computer over Wi-Fi.'}
                          </span>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          data-testid="lna-request-btn"
                          disabled={requestingLna}
                          onClick={async () => {
                            setRequestingLna(true);
                            try {
                              const parsedPort = Math.min(
                                65535,
                                Math.max(1, Number(scanPort) || DEFAULT_SERVER_PORT),
                              );
                              const nextState = await requestLocalNetworkPermission(parsedPort);
                              setLnaPermission(nextState);
                              startLanScan();
                            } finally {
                              setRequestingLna(false);
                            }
                          }}
                          className="h-7 shrink-0 gap-1 px-2.5 text-[11px]"
                        >
                          {requestingLna ? (
                            <Loader2 className="size-3 animate-spin" />
                          ) : (
                            <ShieldCheck className="size-3" />
                          )}
                          <span>
                            {locale === 'zh-TW'
                              ? '授權掃描區網'
                              : locale === 'ja'
                                ? 'LAN スキャンを許可'
                                : locale === 'ko'
                                  ? 'LAN 스캔 허용'
                                  : 'Allow LAN Scan'}
                          </span>
                        </Button>
                      </>
                    ) : lnaPermission === 'denied' ? (
                      <div className="flex items-center gap-1.5 text-destructive">
                        <ShieldAlert className="size-3.5 shrink-0" />
                        <span>
                          {locale === 'zh-TW'
                            ? '此網站的「區域網路」權限已被封鎖。請點網址列左側圖示 → 權限 → 開啟「區域網路」，再點重新掃描。'
                            : locale === 'ja'
                              ? 'ローカルネットワーク権限がブロックされています。アドレスバー左のアイコンから許可して再スキャンしてください。'
                              : locale === 'ko'
                                ? '로컬 네트워크 권한이 차단되어 있습니다. 주소창 왼쪽 아이콘에서 허용 후 다시 스캔하세요.'
                                : 'Local Network permission is blocked for this site. Open site permissions in the address bar, allow Local Network, and rescan.'}
                        </span>
                      </div>
                    ) : (
                      <div className="space-y-2 text-muted-foreground">
                        <div className="flex items-start gap-1.5">
                          <Smartphone className="mt-0.5 size-3.5 shrink-0 text-primary" />
                          <span>
                            {locale === 'zh-TW'
                              ? 'iOS Safari／iPhone Chrome 不支援網頁主動請求區網 HTTP 權限。若要用 /app 掃描 HTTPS，請確認：① 已掃描電腦「授權管理」的 iPhone 描述檔（.mobileconfig）並在「設定 → 一般 → 關於本機 → 憑證信任設定」開啟信任；②「設定 → 隱私權與安全性 → 區域網路」已允許 Safari／Chrome（並關閉 Private Relay／VPN）；點下方網段可加快 5 倍掃描，或直接開啟 http:// 區網免裝憑證。'
                              : locale === 'ja'
                                ? 'iOS Safari / iPhone Chrome は Web Local Network Access 未対応です。/app で HTTPS スキャンするには ① PC「承認済みクライアント」の .mobileconfig をインストールし「設定 → 一般 → 情報 → 証明書信頼設定」で有効化、②「設定 → プライバシー → ローカルネットワーク」で許可、または下の http://<PC IP>:3847 を直接開いてください。'
                                : locale === 'ko'
                                  ? 'iOS Safari / iPhone Chrome은 Web Local Network Access를 지원하지 않습니다. /app HTTPS 스캔을 위해 ① PC에서 .mobileconfig 프로파일을 설치하고 「설정 → 일반 → 정보 → 인증서 신뢰 설정」에서 활성화, ② 「설정 → 개인정보 보호 → 로컬 네트워크」 허용을 확인하거나 아래 http://<PC IP>:3847로 직접 접속하세요.'
                                  : 'iOS Safari / iPhone Chrome does not support Web Local Network Access. To scan HTTPS from /app: (1) install the .mobileconfig profile from Authorized Clients and enable it in Settings → General → About → Certificate Trust Settings, (2) allow Safari/Chrome in Settings → Privacy → Local Network, and tap your subnet below for 5x faster scan—or open http://<PC IP>:3847 directly.'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1 pl-5" data-testid="ios-quick-subnet-chips">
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
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Device Rows (Wi-Fi / Bluetooth style) */}
                {deviceList.length > 0 ? (
                  <div className="divide-y" data-testid="lan-discovered-list">
                    {deviceList.map((srv) => {
                      const isActiveTarget = srv.url === base;
                      const isAutoRequested = Boolean(
                        autoRequestedUrls[srv.url] || (isActiveTarget && activeMeta.autoRequested),
                      );
                      const policy = srv.lanAccessPolicy || (isActiveTarget ? activeMeta.lanAccessPolicy : undefined);
                      const isRowConnecting = isActiveTarget && step === 'connecting';
                      const isRowWaiting = isActiveTarget && step === 'waiting_local';
                      const isRowPasskey = isActiveTarget && step === 'passkey';
                      const isRowCooldown = isActiveTarget && step === 'cooldown';
                      const isRowBlocked = isActiveTarget && step === 'blocked_forever';

                      return (
                        <div
                          key={srv.url}
                          data-testid={`lan-server-${srv.url}`}
                          className={
                            isActiveTarget
                              ? 'flex flex-col gap-3 bg-primary/[0.04] px-4 py-3'
                              : 'flex flex-col gap-2 px-4 py-3 transition-colors hover:bg-muted/30'
                          }
                        >
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex min-w-0 items-center gap-3">
                              <div
                                className={
                                  isActiveTarget
                                    ? 'relative flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/12 text-primary ring-2 ring-primary/25'
                                    : 'flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground'
                                }
                              >
                                {srv.kind === 'localhost' ? (
                                  <Laptop className="size-4" />
                                ) : (
                                  <Wifi className="size-4" />
                                )}
                                {(isRowConnecting || isRowWaiting) && (
                                  <span className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full bg-primary ring-2 ring-card animate-pulse" />
                                )}
                              </div>

                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="truncate text-sm font-medium text-foreground">
                                    {srv.hostname}
                                  </span>
                                  <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                                    {srv.kind === 'localhost' ? g.lanLocalBadge : g.lanBadge}
                                  </span>
                                  {policy && (
                                    <span
                                      className={
                                        policy === 'allow'
                                          ? 'rounded bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400'
                                          : 'rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground'
                                      }
                                    >
                                      {policy === 'allow' ? g.policyAllowBadge : g.policyAskBadge}
                                    </span>
                                  )}
                                  <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                                    {srv.latencyMs}ms
                                  </span>
                                </div>
                                <div className="truncate font-mono text-[11px] text-muted-foreground">
                                  {srv.url}
                                </div>

                                {/* Explicit Auto-Requested / Live Handshake Status Pill */}
                                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                  {(isRowConnecting || isRowWaiting) && isAutoRequested && (
                                    <span
                                      data-testid={`lan-server-auto-requested-${srv.url}`}
                                      className="inline-flex items-center gap-1 rounded-full bg-primary/12 px-2 py-0.5 text-[10px] font-semibold text-primary"
                                    >
                                      <Loader2 className="size-2.5 animate-spin" />
                                      <span>{g.autoRequestedBadge}</span>
                                    </span>
                                  )}
                                  {isRowWaiting && !isAutoRequested && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-primary/12 px-2 py-0.5 text-[10px] font-medium text-primary">
                                      <Loader2 className="size-2.5 animate-spin" />
                                      <span>{g.manualRequestedBadge}</span>
                                    </span>
                                  )}
                                  {isRowPasskey && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                                      <ShieldCheck className="size-2.5" />
                                      <span>
                                        {activeMeta.autoApproved
                                          ? g.autoApprovedLanBadge
                                          : g.approvedPasskeyBadge}
                                      </span>
                                    </span>
                                  )}
                                  {isRowCooldown && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-waiting)]/15 px-2 py-0.5 text-[10px] font-semibold text-[var(--status-waiting)] tabular-nums">
                                      <Clock className="size-2.5" />
                                      <span>{g.waitSec(cooldownRemaining)}</span>
                                    </span>
                                  )}
                                  {isRowBlocked && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-destructive/12 px-2 py-0.5 text-[10px] font-semibold text-destructive">
                                      <ShieldAlert className="size-2.5" />
                                      <span>{g.blocked}</span>
                                    </span>
                                  )}
                                  {!isActiveTarget && (
                                    <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
                                      <span className="size-1.5 rounded-full bg-emerald-500" />
                                      <span>{g.availableBadge}</span>
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div className="shrink-0">
                              <Button
                                type="button"
                                size="sm"
                                variant={isActiveTarget ? 'outline' : 'default'}
                                data-testid={`lan-connect-${srv.url}`}
                                disabled={
                                  busy ||
                                  isRowBlocked ||
                                  (isRowCooldown && cooldownRemaining > 0)
                                }
                                onClick={() => handleSelectServer(srv)}
                                className="h-8 px-3 text-xs"
                              >
                                {isRowConnecting ? (
                                  <Loader2 className="size-3.5 animate-spin" />
                                ) : isRowBlocked ? (
                                  g.blocked
                                ) : isRowCooldown && cooldownRemaining > 0 ? (
                                  g.waitSec(cooldownRemaining)
                                ) : (
                                  g.lanConnectBtn
                                )}
                              </Button>
                            </div>
                          </div>

                          {/* Expanded Handshake Drawer directly inside the active server row */}
                          {isRowBlocked && (
                            <div
                              data-testid="remote-blocked-forever-card"
                              className="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3"
                            >
                              <div className="flex items-start gap-2 text-xs font-medium text-destructive">
                                <ShieldAlert className="mt-0.5 size-4 shrink-0" />
                                <span>{statusMsg}</span>
                              </div>
                              <p className="text-[11px] text-muted-foreground">{g.blockedForeverNote}</p>
                            </div>
                          )}

                          {isRowCooldown && (
                            <div
                              data-testid="remote-cooldown-card"
                              className="flex flex-col gap-2.5 rounded-lg border border-[var(--status-waiting)]/40 bg-[var(--status-waiting)]/8 p-3"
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

                          {isRowWaiting && (
                            <div className="flex flex-col gap-2.5 rounded-lg border bg-background/90 p-3">
                              <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                                <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
                                <span>{statusMsg}</span>
                              </div>
                              {code && (
                                <div className="flex items-baseline justify-between rounded-md border bg-muted/30 px-3 py-2">
                                  <span className="text-xs text-muted-foreground">{g.verifyCodeLabel}</span>
                                  <span className="font-mono text-2xl font-bold tracking-[0.2em] text-foreground tabular-nums">
                                    {code}
                                  </span>
                                </div>
                              )}
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                                <span>
                                  {g.thisDeviceLabel}:{' '}
                                  <code className="rounded bg-muted px-1 py-0.5 font-mono text-foreground">
                                    {deviceSummaryText}
                                  </code>
                                </span>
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

                          {isRowPasskey && (
                            <div className="flex flex-col gap-2.5 rounded-lg border bg-background/90 p-3">
                              <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                                <ShieldCheck className="size-4 shrink-0 text-primary" />
                                <span>{statusMsg}</span>
                              </div>
                              <div className="flex flex-wrap gap-2">
                                {hasPasskey ? (
                                  <>
                                    <Button size="sm" onClick={runPasskeyLogin} disabled={busy} className="gap-1.5">
                                      <KeyRound className="size-3.5" />
                                      <span>{g.passkeyLogin}</span>
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={runPasskeyRegister}
                                      disabled={busy}
                                      className="gap-1.5"
                                    >
                                      <CheckCircle2 className="size-3.5" />
                                      <span>{g.passkeyAdd}</span>
                                    </Button>
                                  </>
                                ) : (
                                  <Button size="sm" onClick={runPasskeyRegister} disabled={busy} className="gap-1.5">
                                    <KeyRound className="size-3.5" />
                                    <span>{g.passkeyCreate}</span>
                                  </Button>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-2 px-4 py-6 text-center">
                    {scanState.active || step === 'connecting' ? (
                      <>
                        <Loader2 className="size-6 animate-spin text-primary" />
                        <p className="text-xs font-medium text-foreground">{g.detecting}</p>
                      </>
                    ) : (
                      <>
                        <WifiOff className="size-6 text-muted-foreground/70" />
                        <p className="max-w-md text-xs text-muted-foreground">{g.lanEmptyHint}</p>
                      </>
                    )}
                  </div>
                )}

                {/* Prominent Mobile HTTPS Mixed-Content / Untrusted Local CA helper right inside Nearby Servers card */}
                {(() => {
                  const normTarget = normalizeServerUrl(serverUrl, Number(scanPort) || DEFAULT_SERVER_PORT);
                  const isHttpsLanTarget = Boolean(
                    normTarget &&
                      normTarget.startsWith('https://') &&
                      !isLoopbackHostname(new URL(normTarget).hostname),
                  );
                  const shouldShowHelper =
                    scanState.mixedContentBlocked ||
                    (step === 'offline' && (deviceList.length === 0 || isHttpsLanTarget));
                  if (!shouldShowHelper) return null;
                  const httpCompanion = isHttpsLanTarget && normTarget
                    ? normTarget.replace(/^https:\/\//i, 'http://')
                    : null;
                  return (
                    <div
                      data-testid="lan-phone-direct-helper"
                      className="border-t bg-amber-500/[0.06] px-4 py-3"
                    >
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                        <Smartphone className="size-3.5 shrink-0 text-primary" />
                        <span>{g.lanPhoneTipTitle}</span>
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{g.lanPhoneTipBody}</p>
                      {httpCompanion && normTarget && (() => {
                        const isIosBrowser =
                          typeof navigator !== 'undefined' &&
                          /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
                        const caPath = isIosBrowser ? '/api/tls/ca.mobileconfig' : '/api/tls/ca.pem';
                        const hostPort = httpCompanion.replace(/^http:\/\//, '');
                        return (
                          <div
                            data-testid="lan-https-ca-fallback-actions"
                            className="mt-2.5 flex flex-wrap gap-1.5"
                          >
                            <a
                              data-testid="lan-ca-download-link"
                              href={`${httpCompanion}${caPath}`}
                              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-primary/40 bg-primary/10 px-2.5 text-xs font-medium text-primary hover:bg-primary/15"
                            >
                              <ShieldCheck className="size-3.5" />
                              <span>
                                {locale === 'zh-TW'
                                  ? isIosBrowser
                                    ? '1. 下載 iPhone 描述檔 (.mobileconfig)'
                                    : '1. 下載並信任 CA 憑證 (.pem)'
                                  : isIosBrowser
                                    ? '1. Install iPhone CA Profile (.mobileconfig)'
                                    : '1. Download & Trust CA Cert (.pem)'}
                              </span>
                            </a>
                            <a
                              data-testid="lan-direct-https-link"
                              href={normTarget}
                              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 text-xs font-medium text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300"
                            >
                              <Lock className="size-3.5" />
                              <span>
                                {locale === 'zh-TW'
                                  ? `HTTPS 直接開啟 (${hostPort})`
                                  : `Open HTTPS LAN (${hostPort})`}
                              </span>
                            </a>
                            <a
                              data-testid="lan-direct-http-link"
                              href={httpCompanion}
                              className="inline-flex h-8 items-center gap-1.5 rounded-md border bg-background px-2.5 text-xs font-medium text-foreground hover:bg-accent"
                            >
                              <ExternalLink className="size-3.5" />
                              <span>
                                {locale === 'zh-TW'
                                  ? `免憑證 HTTP 開啟 (${hostPort})`
                                  : `Open HTTP LAN (${hostPort})`}
                              </span>
                            </a>
                          </div>
                        );
                      })()}
                      <div className="mt-2.5 flex flex-col gap-1.5 sm:flex-row">
                        <Input
                          data-testid="lan-direct-input"
                          value={directLanInput}
                          onChange={(e) => setDirectLanInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleOpenDirectLan('http');
                          }}
                          placeholder={g.lanDirectInputPlaceholder}
                          className="h-8 bg-background font-mono text-xs"
                        />
                        <div className="flex shrink-0 gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            data-testid="lan-direct-open-btn"
                            onClick={() => handleOpenDirectLan('http')}
                            disabled={!normalizeServerUrl(directLanInput, Number(scanPort) || DEFAULT_SERVER_PORT)}
                            className="h-8 flex-1 gap-1.5 px-2.5 text-xs sm:flex-none"
                          >
                            <ExternalLink className="size-3.5" />
                            <span>{locale === 'zh-TW' ? 'HTTP 開啟' : 'Open HTTP'}</span>
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            data-testid="lan-direct-open-https-btn"
                            onClick={() => handleOpenDirectLan('https')}
                            disabled={!normalizeServerUrl(directLanInput, Number(scanPort) || DEFAULT_SERVER_PORT)}
                            className="h-8 flex-1 gap-1.5 px-2.5 text-xs sm:flex-none"
                          >
                            <Lock className="size-3.5" />
                            <span>{locale === 'zh-TW' ? 'HTTPS 開啟' : 'Open HTTPS'}</span>
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </section>

              {errorMsg && step === 'offline' && deviceList.length === 0 && (
                <Alert variant="destructive">
                  <AlertDescription className="space-y-2 text-xs">
                    <div>{errorMsg}</div>
                    {base.startsWith('https://') && (
                      <div
                        data-testid="https-trust-recovery"
                        className="flex flex-col gap-2 rounded-md border border-destructive/30 bg-background/80 p-2.5 text-foreground"
                      >
                        <div className="text-[11px] leading-relaxed text-muted-foreground">
                          {locale === 'zh-TW'
                            ? '若剛掃碼連到本機 HTTPS（自簽／Local CA）伺服器，手機瀏覽器會先拒絕未信任的憑證。可先點左側下載並信任憑證一次，或改用右側直接開啟區網（免裝憑證）：'
                            : 'If connecting to a local HTTPS server for the first time, mobile browsers reject untrusted local CAs. Install the CA cert once or open the direct LAN HTTP URL:'}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <a
                            href={`${base.replace(/^https:\/\//i, 'http://')}/api/tls/ca.mobileconfig`}
                            className="inline-flex h-7 items-center gap-1 rounded-md border bg-primary px-2.5 text-[11px] font-medium text-primary-foreground hover:opacity-90"
                          >
                            {locale === 'zh-TW' ? '1. 安裝 iPhone 描述檔 (.mobileconfig)' : '1. Install iOS CA Profile (.mobileconfig)'}
                          </a>
                          <a
                            href={`${base.replace(/^https:\/\//i, 'http://')}/api/tls/ca.pem`}
                            className="inline-flex h-7 items-center gap-1 rounded-md border bg-background px-2.5 text-[11px] font-medium text-foreground hover:bg-accent"
                          >
                            {locale === 'zh-TW' ? '下載 CA (.pem)' : 'CA Cert (.pem)'}
                          </a>
                          <a
                            href={base.replace(/^https:\/\//i, 'http://')}
                            className="inline-flex h-7 items-center gap-1 rounded-md border bg-background px-2.5 text-[11px] font-medium text-foreground hover:bg-accent"
                          >
                            <ExternalLink className="size-3" />
                            {locale === 'zh-TW' ? '2. 直接以區網開啟（免裝憑證）' : '2. Open Direct LAN (No Cert)'}
                          </a>
                        </div>
                      </div>
                    )}
                  </AlertDescription>
                </Alert>
              )}

              {/* Manual URL, Subnet Scanner Controls & Recent Servers */}
              <section className="flex flex-col gap-3 rounded-xl border bg-card/60 p-4">
                <div className="text-xs font-semibold text-foreground">{g.manualSectionTitle}</div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[11px] font-medium text-muted-foreground" htmlFor="ai-chat-server-url">
                    {g.serverUrlLabel}
                  </label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Input
                      id="ai-chat-server-url"
                      value={serverUrl}
                      onChange={(e) => setServerUrl(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') initiateConnection(true, undefined, false);
                      }}
                      className="h-8 font-mono text-xs"
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => initiateConnection(true, undefined, false)}
                      disabled={
                        busy ||
                        step === 'blocked_forever' ||
                        (step === 'cooldown' && cooldownRemaining > 0)
                      }
                      className="h-8 shrink-0 gap-1.5 text-xs"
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

                {/* Subnet & Port Quick Selectors */}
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
                      placeholder={locale === 'zh-TW' ? '自動偵測（或輸入 192.168.86.）' : 'Auto-detect (or e.g. 192.168.86.)'}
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
                </div>

                {recentServers.filter((u) => !deviceList.some((f) => f.url === u)).length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-muted-foreground">{g.lanRecentLabel}:</span>
                    {recentServers
                      .filter((u) => !deviceList.some((f) => f.url === u))
                      .slice(0, 4)
                      .map((url) => (
                        <button
                          key={url}
                          type="button"
                          onClick={() => initiateConnection(true, url, false)}
                          className="rounded-md border bg-background px-2 py-0.5 font-mono text-[11px] text-foreground hover:bg-accent"
                        >
                          {url.replace(/^https?:\/\//, '')}
                        </button>
                      ))}
                  </div>
                )}
              </section>
            </div>
          </main>

          {/* Muted Messenger Composer Preview Strip */}
          <div className="hidden shrink-0 border-t bg-background/80 px-4 py-2.5 opacity-55 sm:block" aria-hidden="true">
            <div className="mx-auto flex max-w-2xl items-center gap-2 rounded-xl border bg-muted/30 px-3 py-2">
              <span className="flex-1 truncate text-xs text-muted-foreground">
                {g.composerPreviewPlaceholder}
              </span>
              <div className="inline-flex h-7 items-center gap-1 rounded-md bg-primary/40 px-2.5 text-xs font-medium text-primary-foreground">
                <Send className="size-3.5" />
                <span>{t.send}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Status Bar Preview */}
      <footer className="flex h-7 shrink-0 items-center justify-between gap-2 border-t bg-muted/30 px-3 text-[11px] text-muted-foreground">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={
              step === 'passkey'
                ? 'size-2 shrink-0 rounded-full bg-emerald-500'
                : scanState.active || step === 'waiting_local' || step === 'connecting'
                  ? 'size-2 shrink-0 rounded-full bg-primary animate-pulse'
                  : 'size-2 shrink-0 rounded-full bg-muted-foreground/50'
            }
          />
          <span className="truncate font-medium">
            {scanState.active ? g.lanProgress(scanState.scanned, scanState.total) : g.notConnectedBadge}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10px]">
          <Smartphone className="size-3 text-primary" />
          <span className="max-w-[200px] truncate">{deviceSummaryText}</span>
        </div>
      </footer>
    </div>
  );
}
