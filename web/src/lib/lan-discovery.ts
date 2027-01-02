export interface DiscoveredClientInfo {
  ip: string;
  deviceName: string;
  isLanClient: boolean;
}

export interface DiscoveredServer {
  url: string;
  hostname: string;
  version: string;
  port: number;
  kind: 'localhost' | 'lan';
  latencyMs: number;
  lanUrls: string[];
  lanAccessPolicy?: 'ask' | 'allow';
  clientInfo?: DiscoveredClientInfo;
  tls?: boolean;
  tlsSource?: string | null;
  mode?: string;
}

export type LocalNetworkPermissionState = 'granted' | 'prompt' | 'denied' | 'unsupported';

export interface LanScanProgress {
  scanned: number;
  total: number;
  found: DiscoveredServer[];
  mixedContentBlocked: boolean;
  localNetworkPermission?: LocalNetworkPermissionState;
  detectedSubnet: string | null;
  active: boolean;
}

export const RECENT_SERVERS_STORAGE_KEY = 'ai-chat:recent-servers';
export const DEFAULT_SERVER_PORT = 3847;
export const COMMON_SUBNET_PREFIXES = ['192.168.86.', '192.168.1.', '192.168.0.', '10.0.0.', '172.20.10.'];

export function detectIsIosBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  if (navigator.platform === 'MacIntel' && typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 1) {
    return true;
  }
  return false;
}

export function isLoopbackHostname(hostname: string): boolean {
  const h = String(hostname || '').trim().toLowerCase();
  return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
}

export function isPrivateLanHostname(hostname: string): boolean {
  const h = String(hostname || '').trim().toLowerCase();
  if (!h) return false;
  if (/\.local$/i.test(h) || /\.lan$/i.test(h)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  const m172 = h.match(/^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

export function isDirectLocalOrLanHostname(hostname: string): boolean {
  return isLoopbackHostname(hostname) || isPrivateLanHostname(hostname);
}

/**
 * Resolves Chrome 142+ Local Network Access (LNA) `targetAddressSpace` hint.
 * Passing `targetAddressSpace: 'local'` exempts private-IP `http://` fetches from Mixed Content
 * blocking on HTTPS pages (e.g. GitHub Pages `/app`) and triggers Chrome's native Local Network
 * permission prompt. Browsers without LNA ignore the unknown dictionary field safely.
 */
export function resolveTargetAddressSpace(rawUrl: string): 'loopback' | 'local' | undefined {
  try {
    const parsed = new URL(rawUrl);
    if (isLoopbackHostname(parsed.hostname)) return 'loopback';
    if (isPrivateLanHostname(parsed.hostname)) return 'local';
    return undefined;
  } catch {
    return undefined;
  }
}

export function buildLocalNetworkFetchInit(url: string, init: RequestInit = {}): RequestInit {
  const space = resolveTargetAddressSpace(url);
  if (!space) return init;
  return {
    ...init,
    targetAddressSpace: space,
  } as RequestInit;
}

/**
 * Queries the browser's Local Network Access permission state (Chrome 142+ Desktop & Android).
 * Returns `'unsupported'` on browsers that do not implement LNA (e.g. iOS Safari / WebKit).
 */
export async function queryLocalNetworkPermission(): Promise<LocalNetworkPermissionState> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.permissions ||
    typeof navigator.permissions.query !== 'function'
  ) {
    return 'unsupported';
  }
  for (const name of ['local-network', 'local-network-access'] as const) {
    try {
      const status = await navigator.permissions.query({
        name: name as PermissionName,
      });
      if (status.state === 'granted' || status.state === 'prompt' || status.state === 'denied') {
        return status.state;
      }
    } catch {
      // Try next permission alias or treat as unsupported
    }
  }
  return 'unsupported';
}

/**
 * Triggers the browser's Local Network Access permission prompt from a user click gesture
 * by issuing a short `targetAddressSpace: 'local'` fetch to a private LAN target.
 */
export async function requestLocalNetworkPermission(
  port = DEFAULT_SERVER_PORT,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<LocalNetworkPermissionState> {
  const before = await queryLocalNetworkPermission();
  if (before === 'granted' || before === 'unsupported') return before;
  if (typeof fetchImpl === 'function') {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 450);
    try {
      const probeUrl = `http://192.168.86.1:${port}/api/discover`;
      await fetchImpl(
        probeUrl,
        buildLocalNetworkFetchInit(probeUrl, {
          method: 'GET',
          mode: 'cors',
          cache: 'no-store',
          signal: controller.signal,
        }),
      );
    } catch {
      // Expected: router/host may not run ai-chat; the browser prompt already resolved
    } finally {
      clearTimeout(timer);
    }
  }
  return queryLocalNetworkPermission();
}

/**
 * Normalizes a user-supplied server host/URL such as `192.168.1.42`, `macbook.local:3847`,
 * or `https://mac.tail123.ts.net/` into a clean origin string with no trailing slash.
 */
export function normalizeServerUrl(input: string, defaultPort = DEFAULT_SERVER_PORT): string | null {
  const raw = String(input || '').trim();
  if (!raw) return null;
  let candidate = raw;
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `http://${candidate}`;
  }
  try {
    const u = new URL(candidate);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (!u.hostname) return null;
    const explicitPort = raw.includes('://')
      ? Boolean(u.port)
      : /:\d+$/.test(raw.replace(/\/+$/, ''));
    if (!explicitPort && !u.port && u.protocol === 'http:') {
      u.port = String(defaultPort);
    }
    return `${u.protocol}//${u.host}`;
  } catch {
    return null;
  }
}

export function extractSubnetPrefix(ipOrUrl: string): string | null {
  const m = String(ipOrUrl || '').match(/\b((?:192\.168|10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3})\.\d{1,3}\b/);
  return m ? `${m[1]}.` : null;
}

export function normalizeSubnetPrefix(input: string): string | null {
  const clean = String(input || '').trim().replace(/\*+$/g, '').replace(/\.+$/g, '');
  const parts = clean.split('.').map((p) => Number(p));
  if (parts.length < 3 || parts.length > 4) return null;
  const first3 = parts.slice(0, 3);
  if (first3.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return `${first3[0]}.${first3[1]}.${first3[2]}.`;
}

export function loadRecentServers(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_SERVERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => normalizeServerUrl(String(item || '')))
      .filter((u): u is string => Boolean(u))
      .slice(0, 8);
  } catch {
    return [];
  }
}

export function saveRecentServer(url: string): string[] {
  const normalized = normalizeServerUrl(url);
  if (!normalized || typeof window === 'undefined') return loadRecentServers();
  const next = [normalized, ...loadRecentServers().filter((u) => u !== normalized)].slice(0, 8);
  try {
    window.localStorage.setItem(RECENT_SERVERS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

export function readServerUrlFromQuery(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const param = params.get('server') || params.get('host');
    if (!param) return null;
    return normalizeServerUrl(param);
  } catch {
    return null;
  }
}

/**
 * Best-effort local LAN IPv4 subnet detection via WebRTC ICE candidates.
 * Returns null gracefully when WebRTC is unavailable or mDNS-obfuscated.
 */
export async function detectLocalSubnetViaWebRtc(timeoutMs = 600): Promise<string | null> {
  if (typeof window === 'undefined' || typeof window.RTCPeerConnection !== 'function') {
    return null;
  }
  return new Promise((resolve) => {
    let settled = false;
    let pc: RTCPeerConnection | null = null;
    const finish = (val: string | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      try {
        pc?.close();
      } catch {
        // ignore
      }
      resolve(val);
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    try {
      pc = new window.RTCPeerConnection({ iceServers: [] });
      pc.createDataChannel('ai-chat-lan-probe');
      pc.onicecandidate = (ev) => {
        const cand = ev.candidate?.candidate || '';
        const prefix = extractSubnetPrefix(cand);
        if (prefix) finish(prefix);
      };
      pc.createOffer()
        .then((offer) => pc?.setLocalDescription(offer))
        .catch(() => finish(null));
    } catch {
      finish(null);
    }
  });
}

function buildOrderedOctets(): number[] {
  const octets: number[] = [];
  const seen = new Set<number>();
  const push = (n: number) => {
    if (n >= 1 && n <= 254 && !seen.has(n)) {
      seen.add(n);
      octets.push(n);
    }
  };
  // Interleave common low DHCP (2..64) and mid/high DHCP (100..200) so IPs like .157 are reached quickly
  for (let i = 0; i < 101; i += 1) {
    if (2 + i <= 64) push(2 + i);
    if (100 + i <= 200) push(100 + i);
  }
  for (let i = 65; i <= 99; i += 1) push(i);
  for (let i = 201; i <= 254; i += 1) push(i);
  push(1);
  return octets;
}

export function buildLanCandidateUrls({
  subnetPrefix,
  port = DEFAULT_SERVER_PORT,
  protocols = ['http'],
  octets,
}: {
  subnetPrefix: string;
  port?: number;
  protocols?: Array<'http' | 'https'>;
  octets?: number[];
}): string[] {
  const prefix = normalizeSubnetPrefix(subnetPrefix);
  if (!prefix) return [];
  const list = octets && octets.length > 0 ? octets : buildOrderedOctets();
  const urls: string[] = [];
  for (const proto of protocols) {
    for (const last of list) {
      urls.push(`${proto}://${prefix}${last}:${port}`);
    }
  }
  return urls;
}

export async function probeAiChatServer(
  rawUrl: string,
  options: {
    timeoutMs?: number;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<DiscoveredServer | null> {
  const url = normalizeServerUrl(rawUrl);
  if (!url) return null;
  const fetchFn = options.fetchImpl || globalThis.fetch;
  if (typeof fetchFn !== 'function') return null;

  const timeoutMs = options.timeoutMs ?? 800;
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) return null;
    options.signal.addEventListener('abort', onParentAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();

  try {
    const discoverUrl = `${url}/api/discover`;
    const res = await fetchFn(
      discoverUrl,
      buildLocalNetworkFetchInit(discoverUrl, {
        method: 'GET',
        mode: 'cors',
        cache: 'no-store',
        signal: controller.signal,
      }),
    );
    if (!res.ok) return null;
    const data = (await res.json()) as Record<string, unknown>;
    if (!data || data.ok !== true || (data.service !== 'ai-chat' && data.name !== 'ai-chat')) {
      return null;
    }
    const parsed = new URL(url);
    const port = Number(data.port || parsed.port || DEFAULT_SERVER_PORT);
    const lanUrls = Array.isArray(data.lanUrls)
      ? data.lanUrls.map((u) => String(u)).filter(Boolean)
      : [];
    const rawPolicy = data.lanAccessPolicy;
    const lanAccessPolicy = rawPolicy === 'allow' || rawPolicy === 'ask' ? rawPolicy : undefined;
    const rawClient = data.clientInfo as Record<string, unknown> | undefined;
    const clientInfo =
      rawClient && typeof rawClient === 'object'
        ? {
            ip: String(rawClient.ip || ''),
            deviceName: String(rawClient.deviceName || ''),
            isLanClient: Boolean(rawClient.isLanClient),
          }
        : undefined;
    return {
      url,
      hostname: String(data.hostname || parsed.hostname),
      version: String(data.version || '0.1.0'),
      port,
      kind: isLoopbackHostname(parsed.hostname) ? 'localhost' : 'lan',
      latencyMs: Math.max(1, Date.now() - startedAt),
      lanUrls,
      lanAccessPolicy,
      clientInfo,
      tls: Boolean(data.tls) || parsed.protocol === 'https:',
      tlsSource: typeof data.tlsSource === 'string' ? data.tlsSource : null,
      mode: typeof data.mode === 'string' ? data.mode : undefined,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    if (options.signal) {
      options.signal.removeEventListener('abort', onParentAbort);
    }
  }
}

export interface ScanLanOptions {
  currentUrl?: string;
  recentUrls?: string[];
  subnetPrefix?: string | null;
  port?: number;
  includeSubnetScan?: boolean;
  octets?: number[];
  concurrency?: number;
  timeoutMs?: number;
  pageProtocol?: string;
  localNetworkAccessSupported?: boolean;
  iosCompat?: boolean;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  detectSubnetImpl?: () => Promise<string | null>;
  onProgress?: (progress: LanScanProgress) => void;
}

/**
 * Scans localhost, remembered servers, and the active LAN /24 subnet in bounded parallel batches.
 * Automatically detects HTTPS Mixed-Content restrictions so mobile Safari/Chrome users receive
 * clear direct-LAN guidance instead of stalling on 254 blocked HTTP probes.
 */
export async function scanLanServers(options: ScanLanOptions = {}): Promise<LanScanProgress> {
  const port = options.port ?? DEFAULT_SERVER_PORT;
  const pageProtocol =
    options.pageProtocol ??
    (typeof window !== 'undefined' ? window.location.protocol : 'http:');
  const isHttpsPage = pageProtocol === 'https:';
  const isIos = options.iosCompat ?? detectIsIosBrowser();
  // iOS Safari / WebKit CFNetwork caps simultaneous outbound TCP/TLS sockets (~10-12).
  // Over-subscribing with 40 parallel fetches queues probes inside CFNetwork while their
  // AbortController timers tick, aborting live LAN servers before TLS handshake finishes!
  const concurrency = Math.max(1, options.concurrency ?? (isIos ? 10 : 32));
  const timeoutMs = options.timeoutMs ?? (isIos ? 1100 : 650);

  let detectedSubnet = options.subnetPrefix ? normalizeSubnetPrefix(options.subnetPrefix) : null;
  if (!detectedSubnet && options.currentUrl) {
    detectedSubnet = extractSubnetPrefix(options.currentUrl);
  }
  if (!detectedSubnet && options.recentUrls) {
    for (const r of options.recentUrls) {
      const fromRecent = extractSubnetPrefix(r);
      if (fromRecent) {
        detectedSubnet = fromRecent;
        break;
      }
    }
  }
  if (!detectedSubnet && options.includeSubnetScan !== false) {
    const detectFn = options.detectSubnetImpl || detectLocalSubnetViaWebRtc;
    detectedSubnet = await detectFn();
  }

  // Priority targets: current URL, recent URLs, localhost
  const priorityUrls: string[] = [];
  const seen = new Set<string>();
  const addTarget = (raw?: string | null) => {
    const norm = raw ? normalizeServerUrl(raw, port) : null;
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      priorityUrls.push(norm);
    }
  };

  addTarget(options.currentUrl);
  for (const r of options.recentUrls || []) addTarget(r);
  if (isHttpsPage) {
    addTarget(`https://127.0.0.1:${port}`);
    addTarget(`https://localhost:${port}`);
  }
  addTarget(`http://127.0.0.1:${port}`);
  addTarget(`http://localhost:${port}`);
  if (!isHttpsPage) {
    addTarget(`https://127.0.0.1:${port}`);
    addTarget(`https://localhost:${port}`);
  }

  // Build subnet targets:
  // - If user specified or WebRTC detected a subnet, scan that full /24 (254 hosts).
  // - If no subnet could be detected (e.g. mobile Safari/Chrome mDNS WebRTC masking),
  //   sweep across all COMMON_SUBNET_PREFIXES (including 192.168.86.*, 192.168.1.*, 192.168.0.*, 10.0.0.*, 172.20.10.*)
  //   so devices on mesh Wi-Fi (Google/Nest 192.168.86.x, etc.) are never missed!
  const lnaPermission = await queryLocalNetworkPermission();
  const lnaSupported =
    options.localNetworkAccessSupported ?? lnaPermission !== 'unsupported';

  let mixedContentBlocked = false;
  const subnetTargets: string[] = [];
  const subnetsToScan = detectedSubnet
    ? [detectedSubnet]
    : options.includeSubnetScan !== false
      ? COMMON_SUBNET_PREFIXES
      : [];

  if (options.includeSubnetScan !== false && subnetsToScan.length > 0) {
    // On HTTPS pages:
    // - When Chrome 142+ Local Network Access (LNA) is available, probe `http` with
    //   `targetAddressSpace: 'local'` FIRST (exempt from Mixed Content & requires ZERO CA cert!),
    //   alongside `https` for TLS/Tailscale servers.
    // - On browsers without LNA (e.g. iOS Safari / WebKit), plain `http://` LAN IPs are blocked
    //   as Active Mixed Content, so probe `https://` only.
    const protocols: Array<'http' | 'https'> = isHttpsPage
      ? lnaSupported
        ? ['http', 'https']
        : ['https']
      : ['http'];
    // Interleave octets across subnets when sweeping multiple subnets so common DHCP IPs
    // in ALL subnets (192.168.86.x, 192.168.1.x, 192.168.0.x...) are probed early!
    if (subnetsToScan.length === 1) {
      for (const u of buildLanCandidateUrls({
        subnetPrefix: subnetsToScan[0],
        port,
        protocols,
        octets: options.octets,
      })) {
        if (!seen.has(u)) {
          seen.add(u);
          subnetTargets.push(u);
        }
      }
    } else {
      const octets = options.octets && options.octets.length > 0 ? options.octets : buildOrderedOctets();
      for (const proto of protocols) {
        for (const last of octets) {
          for (const prefix of subnetsToScan) {
            const u = `${proto}://${prefix}${last}:${port}`;
            if (!seen.has(u)) {
              seen.add(u);
              subnetTargets.push(u);
            }
          }
        }
      }
    }
    if (isHttpsPage && !lnaSupported) {
      mixedContentBlocked = true;
    }
  }

  const scanSubnet = detectedSubnet;

  const allTargets = [...priorityUrls, ...subnetTargets];
  const found: DiscoveredServer[] = [];
  const foundUrls = new Set<string>();
  const foundLoopbackPorts = new Set<number>();
  let scanned = 0;

  const emit = (active: boolean) => {
    options.onProgress?.({
      scanned,
      total: allTargets.length,
      found: [...found],
      mixedContentBlocked,
      localNetworkPermission: lnaPermission,
      detectedSubnet: scanSubnet,
      active,
    });
  };

  emit(true);

  let cursor = 0;
  const worker = async () => {
    while (cursor < allTargets.length) {
      if (options.signal?.aborted) return;
      const idx = cursor;
      cursor += 1;
      const target = allTargets[idx];
      const server = await probeAiChatServer(target, {
        timeoutMs,
        signal: options.signal,
        fetchImpl: options.fetchImpl,
      });
      scanned += 1;
      if (server && !foundUrls.has(server.url)) {
        // Collapse duplicate loopback aliases (127.0.0.1 vs localhost on the same port)
        if (server.kind === 'localhost' && foundLoopbackPorts.has(server.port)) {
          foundUrls.add(server.url);
          continue;
        }
        foundUrls.add(server.url);
        if (server.kind === 'localhost') {
          foundLoopbackPorts.add(server.port);
        }
        found.push(server);
        if (server.kind === 'lan') {
          mixedContentBlocked = false;
        }
        emit(true);
      } else if (scanned % 12 === 0 || scanned === allTargets.length) {
        emit(true);
      }
    }
  };

  const workerCount = Math.min(concurrency, Math.max(1, allTargets.length));
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  const finalProgress: LanScanProgress = {
    scanned,
    total: allTargets.length,
    found: [...found],
    mixedContentBlocked,
    localNetworkPermission: lnaPermission,
    detectedSubnet: scanSubnet,
    active: false,
  };
  options.onProgress?.(finalProgress);
  return finalProgress;
}
