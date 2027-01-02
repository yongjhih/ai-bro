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

/**
 * Builds reachable LAN URLs when the server is bound to a LAN interface (0.0.0.0 / :: / specific LAN IP).
 * Returns [] when strictly bound to loopback (127.0.0.1 / localhost).
 */
export function buildLanUrls({ host, port, protocol = 'http', interfaces, hostname } = {}) {
  if (!port || isLoopbackHost(host)) return [];
  const urls = [];
  const seen = new Set();
  const add = (u) => {
    if (!seen.has(u)) {
      seen.add(u);
      urls.push(u);
    }
  };

  if (isLanBindHost(host)) {
    for (const ip of getLanIpv4Addresses(interfaces)) {
      add(`${protocol}://${ip}:${port}`);
    }
  } else {
    const formatted = String(host).includes(':') && !String(host).startsWith('[') ? `[${host}]` : host;
    add(`${protocol}://${formatted}:${port}`);
  }

  const mdns = getMdnsHostname(hostname);
  if (mdns && urls.length > 0) {
    add(`${protocol}://${mdns}:${port}`);
  }

  return urls;
}
