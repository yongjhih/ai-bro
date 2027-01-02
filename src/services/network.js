import os from 'node:os';

export function isLanBindHost(host) {
  const h = String(host || '').trim().toLowerCase();
  return h === '0.0.0.0' || h === '::' || h === '::0' || h === '[::]';
}

export function isLoopbackHost(host) {
  const h = String(host || '').trim().toLowerCase();
  return !h || h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
}

export function getHealthProbeHost(host) {
  if (isLanBindHost(host)) return '127.0.0.1';
  return host || '127.0.0.1';
}

function privateIpv4Priority(ip) {
  if (ip.startsWith('192.168.')) return 0;
  if (ip.startsWith('10.')) return 1;
  const parts = ip.split('.').map(Number);
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return 2;
  return 3;
}

/**
 * Enumerates active non-internal IPv4 LAN addresses from os.networkInterfaces().
 */
export function getLanIpv4Addresses(interfaces = os.networkInterfaces()) {
  const found = new Set();
  for (const entries of Object.values(interfaces || {})) {
    if (!Array.isArray(entries)) continue;
    for (const info of entries) {
      if (!info || info.internal) continue;
      const family = typeof info.family === 'number' ? `IPv${info.family}` : String(info.family || '');
      if (family !== 'IPv4') continue;
      const addr = String(info.address || '').trim();
      if (!addr || addr.startsWith('127.') || addr.startsWith('169.254.')) continue;
      found.add(addr);
    }
  }
  return Array.from(found).sort((a, b) => {
    const diff = privateIpv4Priority(a) - privateIpv4Priority(b);
    return diff !== 0 ? diff : a.localeCompare(b);
  });
}

export function getMdnsHostname(rawHostname = os.hostname()) {
  const clean = String(rawHostname || '').trim().replace(/\.+$/, '');
  if (!clean || clean === 'localhost') return null;
  if (/\.local$/i.test(clean)) return clean;
  if (/^[a-zA-Z0-9-]+$/.test(clean)) return `${clean}.local`;
  return clean;
}

export function getAdvertisedLanHosts(env = process.env) {
  const raw = String(env?.AI_CHAT_LAN_HOSTS ?? env?.AI_CHAT_LAN_HOST ?? env?.AI_CHAT_PUBLIC_HOSTS ?? '').trim();
  if (!raw) return [];
  const hosts = [];
  const seen = new Set();
  for (const part of raw.split(/[,;\s]+/)) {
    let clean = part.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
    if (!clean.startsWith('[') && clean.indexOf(':') === clean.lastIndexOf(':')) {
      clean = clean.replace(/:\d+$/, '');
    }
    clean = clean.replace(/^\[|\]$/g, '').replace(/\.+$/, '');
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      hosts.push(clean);
    }
  }
  return hosts;
}

/**
 * Builds reachable LAN URLs when the server is bound to a LAN interface (0.0.0.0 / :: / specific LAN IP).
 * Returns [] when strictly bound to loopback (127.0.0.1 / localhost).
 */
export function buildLanUrls({ host, port, protocol = 'http', interfaces, hostname, advertisedHosts } = {}) {
  if (!port || isLoopbackHost(host)) return [];
  const urls = [];
  const seen = new Set();
  const add = (u) => {
    if (!seen.has(u)) {
      seen.add(u);
      urls.push(u);
    }
  };
  const addHost = (h) => {
    const formatted = String(h).includes(':') && !String(h).startsWith('[') ? `[${h}]` : h;
    add(`${protocol}://${formatted}:${port}`);
  };

  // When AI_CHAT_LAN_HOSTS is explicitly set (e.g. Docker container advertising host Mac's LAN IP),
  // prefer those reachable host addresses instead of container-internal bridge IPs.
  const extraHosts = Array.isArray(advertisedHosts)
    ? advertisedHosts.filter(Boolean)
    : getAdvertisedLanHosts();

  if (isLanBindHost(host)) {
    if (extraHosts.length > 0) {
      for (const extra of extraHosts) {
        addHost(extra);
      }
      return urls;
    }
    for (const ip of getLanIpv4Addresses(interfaces)) {
      addHost(ip);
    }
  } else {
    addHost(host);
  }

  const mdns = getMdnsHostname(hostname);
  if (mdns && urls.length > 0) {
    add(`${protocol}://${mdns}:${port}`);
  }

  return urls;
}

export function normalizeClientIp(rawAddr) {
  let ip = String(rawAddr || '').trim();
  if (!ip) return '';
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (ip === '::1') return '127.0.0.1';
  // Strip IPv6 zone index like fe80::1%en0
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx !== -1) ip = ip.slice(0, zoneIdx);
  return ip;
}

export function isLanOrLoopbackIp(rawAddr) {
  const ip = normalizeClientIp(rawAddr).toLowerCase();
  if (!ip) return false;
  if (ip === '127.0.0.1' || ip.startsWith('127.') || ip === '::1') return true;
  if (ip.startsWith('192.168.') || ip.startsWith('10.')) return true;
  const m172 = ip.match(/^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  // IPv6 ULA (fc00::/7) or link-local (fe80::/10)
  if (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80:')) return true;
  return false;
}

export function parseClientDeviceName(userAgent = '') {
  const ua = String(userAgent || '');
  if (!ua) return 'Unknown Device';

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
            : /CrOS/.test(ua)
              ? 'ChromeOS'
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

export function extractClientInfo(req) {
  const rawAddr = req?.socket?.remoteAddress || req?.connection?.remoteAddress || '';
  const ip = normalizeClientIp(rawAddr) || 'unknown';
  const userAgent = String(req?.headers?.['user-agent'] || '').slice(0, 240);
  const deviceName = parseClientDeviceName(userAgent);
  const isLanClient = isLanOrLoopbackIp(ip);
  return { ip, deviceName, userAgent, isLanClient };
}
