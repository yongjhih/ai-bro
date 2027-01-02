import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ensureDataDirs } from '../config.js';
import { getLanIpv4Addresses, getMdnsHostname, isLanBindHost } from './network.js';

const CERT_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;

/**
 * Builds deduplicated DNS & IP Subject Alternative Names for local & LAN HTTPS certificates.
 */
export function buildTlsSans({ host = '127.0.0.1', interfaces, hostname } = {}) {
  const dnsSet = new Set(['localhost']);
  const ipSet = new Set(['127.0.0.1', '::1']);

  for (const ip of getLanIpv4Addresses(interfaces)) {
    ipSet.add(ip);
  }

  const trimmedHost = String(host || '').trim().replace(/^\[|\]$/g, '');
  if (trimmedHost && !isLanBindHost(trimmedHost)) {
    if (net.isIP(trimmedHost)) {
      ipSet.add(trimmedHost);
    } else {
      dnsSet.add(trimmedHost.toLowerCase());
    }
  }

  const rawHost = String(hostname ?? os.hostname() ?? '').trim().replace(/\.+$/, '');
  if (rawHost && rawHost.toLowerCase() !== 'localhost' && !net.isIP(rawHost)) {
    dnsSet.add(rawHost.toLowerCase());
  }
  const mdns = getMdnsHostname(rawHost);
  if (mdns && !net.isIP(mdns)) {
    dnsSet.add(mdns.toLowerCase());
  }

  const dnsNames = Array.from(dnsSet).sort();
  const ipAddresses = Array.from(ipSet).sort();
  const all = [...dnsNames, ...ipAddresses];
  const fingerprint = crypto
    .createHash('sha256')
    .update(JSON.stringify({ dnsNames, ipAddresses }))
    .digest('hex')
    .slice(0, 16);

  return { dnsNames, ipAddresses, all, fingerprint };
}

function readCachedMeta(metaPath) {
  try {
    if (!fs.existsSync(metaPath)) return null;
    return JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  } catch {
    return null;
  }
}

function isCacheFresh(meta, expectedSource, expectedFingerprint, requiredPaths) {
  if (!meta) return false;
  if (meta.source !== expectedSource) return false;
  if (meta.fingerprint !== expectedFingerprint) return false;
  for (const p of requiredPaths) {
    if (!fs.existsSync(p)) return false;
  }
  const createdAt = Date.parse(meta.createdAt || '');
  if (!Number.isFinite(createdAt)) return false;
  return Date.now() - createdAt < CERT_MAX_AGE_MS;
}

function detectMkcertRoot(execSyncFn = execFileSync) {
  try {
    const out = String(
      execSyncFn('mkcert', ['-CAROOT'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 4000,
      }) || '',
    ).trim();
    return out || null;
  } catch {
    return null;
  }
}

function hasOpenssl(execSyncFn = execFileSync) {
  try {
    execSyncFn('openssl', ['version'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 4000,
    });
    return true;
  } catch {
    return false;
  }
}

function sanitizeCnHost(rawHostname) {
  return (
    String(rawHostname || os.hostname() || 'localhost')
      .replace(/[^a-zA-Z0-9._-]/g, '')
      .slice(0, 40) || 'localhost'
  );
}

function buildCaConfig(rawHostname) {
  const cnHost = sanitizeCnHost(rawHostname);
  return `[req]
distinguished_name = req_distinguished_name
x509_extensions = v3_ca
prompt = no

[req_distinguished_name]
CN = ai-chat Local Root CA (${cnHost})
O = ai-chat

[v3_ca]
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid:always,issuer
basicConstraints = critical, CA:TRUE, pathlen:0
keyUsage = critical, digitalSignature, cRLSign, keyCertSign
`;
}

function buildLeafCsrConfig(rawHostname) {
  const cnHost = sanitizeCnHost(rawHostname);
  return `[req]
distinguished_name = req_distinguished_name
prompt = no

[req_distinguished_name]
CN = ${cnHost}
O = ai-chat
`;
}

function buildLeafExtConfig(sans) {
  const altLines = [];
  sans.dnsNames.forEach((dns, idx) => {
    altLines.push(`DNS.${idx + 1} = ${dns}`);
  });
  sans.ipAddresses.forEach((ip, idx) => {
    altLines.push(`IP.${idx + 1} = ${ip}`);
  });
  return `basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid,issuer
subjectAltName = @alt_names

[alt_names]
${altLines.join('\n')}
`;
}

function chmodKeyBestEffort(keyPath) {
  try {
    fs.chmodSync(keyPath, 0o600);
  } catch {
    // ignore on platforms/filesystems without POSIX chmod
  }
}

export function getTlsTrustCommand(caCertPath, platform = process.platform) {
  if (!caCertPath) return null;
  if (platform === 'darwin') {
    return `security add-trusted-cert -r trustRoot -k ~/Library/Keychains/login.keychain-db "${caCertPath}"`;
  }
  if (platform === 'win32') {
    return `certutil -addstore -user Root "${caCertPath}"`;
  }
  return `sudo cp "${caCertPath}" /usr/local/share/ca-certificates/ai-chat-ca.crt && sudo update-ca-certificates`;
}

/**
 * Ensures TLS key & certificate material is ready for `ai-chat serve --tls`.
 * Priority:
 *   1. Explicit `--tls-cert` + `--tls-key`
 *   2. Auto-detected `mkcert` (trusted local CA + SAN cert cached under ~/.ai-chat/tls/)
 *   3. Auto-generated 2-tier OpenSSL Local Root CA + Leaf ECDSA P-256 X.509 v3 SAN certificate
 *      (compliant with Chrome & Apple iOS/macOS strict TLS requirements: separate CA:TRUE root + CA:FALSE 365-day leaf)
 */
export function ensureTlsCredentials(config, options = {}) {
  const execSyncFn = options.execFileSync || execFileSync;
  const sans = buildTlsSans({
    host: config.host,
    interfaces: options.interfaces,
    hostname: options.hostname,
  });

  // 1. Custom cert/key pair
  if (config.tlsCert || config.tlsKey) {
    if (!config.tlsCert || !config.tlsKey) {
      throw new Error('Both --tls-cert and --tls-key must be provided together.');
    }
    if (!fs.existsSync(config.tlsCert)) {
      throw new Error(`TLS certificate file not found: ${config.tlsCert}`);
    }
    if (!fs.existsSync(config.tlsKey)) {
      throw new Error(`TLS private key file not found: ${config.tlsKey}`);
    }
    return {
      key: fs.readFileSync(config.tlsKey),
      cert: fs.readFileSync(config.tlsCert),
      certPath: config.tlsCert,
      keyPath: config.tlsKey,
      caCertPath: null,
      caCertAvailable: false,
      source: 'custom',
      sans,
    };
  }

  ensureDataDirs(config);
  const tlsDir = config.tlsDir || path.join(config.dataDir, 'tls');
  fs.mkdirSync(tlsDir, { recursive: true });
  const certPath = path.join(tlsDir, 'server-cert.pem');
  const keyPath = path.join(tlsDir, 'server-key.pem');
  const metaPath = path.join(tlsDir, 'meta.json');
  const cachedMeta = readCachedMeta(metaPath);

  // 2. mkcert (preferred when installed)
  const mkcertRoot = options.disableMkcert ? null : detectMkcertRoot(execSyncFn);
  if (mkcertRoot) {
    const caCandidate = path.join(mkcertRoot, 'rootCA.pem');
    const caCertPath = fs.existsSync(caCandidate) ? caCandidate : null;
    if (!isCacheFresh(cachedMeta, 'mkcert', sans.fingerprint, [certPath, keyPath])) {
      execSyncFn('mkcert', ['-cert-file', certPath, '-key-file', keyPath, ...sans.all], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 15_000,
      });
      chmodKeyBestEffort(keyPath);
      fs.writeFileSync(
        metaPath,
        JSON.stringify(
          {
            source: 'mkcert',
            fingerprint: sans.fingerprint,
            sans: sans.all,
            createdAt: new Date().toISOString(),
          },
          null,
          2,
        ),
        'utf8',
      );
    }
    return {
      key: fs.readFileSync(keyPath),
      cert: fs.readFileSync(certPath),
      certPath,
      keyPath,
      caCertPath,
      caCertAvailable: Boolean(caCertPath),
      source: 'mkcert',
      sans,
    };
  }

  // 3. OpenSSL 2-tier Local Root CA + Leaf ECDSA P-256 SAN cert (Chrome/iOS/macOS compliant)
  if (!options.disableOpenssl && hasOpenssl(execSyncFn)) {
    const caCertPath = path.join(tlsDir, 'ca-cert.pem');
    const caKeyPath = path.join(tlsDir, 'ca-key.pem');
    const caSerialPath = path.join(tlsDir, 'ca-cert.srl');

    // Step 3a: Generate stable 10-year Local Root CA once (survives LAN IP changes!)
    if (!fs.existsSync(caCertPath) || !fs.existsSync(caKeyPath)) {
      const caCnfPath = path.join(tlsDir, `ca-${process.pid}-${Date.now()}.cnf`);
      try {
        fs.writeFileSync(caCnfPath, buildCaConfig(options.hostname), 'utf8');
        execSyncFn(
          'openssl',
          [
            'req',
            '-x509',
            '-newkey',
            'ec',
            '-pkeyopt',
            'ec_paramgen_curve:prime256v1',
            '-sha256',
            '-nodes',
            '-days',
            '3650',
            '-keyout',
            caKeyPath,
            '-out',
            caCertPath,
            '-config',
            caCnfPath,
          ],
          {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
            timeout: 15_000,
          },
        );
        chmodKeyBestEffort(caKeyPath);
      } finally {
        try {
          if (fs.existsSync(caCnfPath)) fs.unlinkSync(caCnfPath);
        } catch {
          // ignore
        }
      }
    }

    // Step 3b: Issue / refresh 365-day CA:FALSE leaf server cert signed by Local Root CA
    if (
      !isCacheFresh(cachedMeta, 'openssl-local-ca', sans.fingerprint, [
        caCertPath,
        caKeyPath,
        certPath,
        keyPath,
      ])
    ) {
      const stamp = `${process.pid}-${Date.now()}`;
      const csrCnfPath = path.join(tlsDir, `leaf-csr-${stamp}.cnf`);
      const csrPath = path.join(tlsDir, `leaf-${stamp}.csr`);
      const extPath = path.join(tlsDir, `leaf-ext-${stamp}.cnf`);
      try {
        fs.writeFileSync(csrCnfPath, buildLeafCsrConfig(options.hostname), 'utf8');
        fs.writeFileSync(extPath, buildLeafExtConfig(sans), 'utf8');
        execSyncFn(
          'openssl',
          [
            'req',
            '-new',
            '-newkey',
            'ec',
            '-pkeyopt',
            'ec_paramgen_curve:prime256v1',
            '-nodes',
            '-keyout',
            keyPath,
            '-out',
            csrPath,
            '-config',
            csrCnfPath,
          ],
          {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
            timeout: 15_000,
          },
        );
        execSyncFn(
          'openssl',
          [
            'x509',
            '-req',
            '-in',
            csrPath,
            '-CA',
            caCertPath,
            '-CAkey',
            caKeyPath,
            '-CAcreateserial',
            '-CAserial',
            caSerialPath,
            '-out',
            certPath,
            '-days',
            '365',
            '-sha256',
            '-extfile',
            extPath,
          ],
          {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
            timeout: 15_000,
          },
        );
        chmodKeyBestEffort(keyPath);
        fs.writeFileSync(
          metaPath,
          JSON.stringify(
            {
              source: 'openssl-local-ca',
              fingerprint: sans.fingerprint,
              sans: sans.all,
              createdAt: new Date().toISOString(),
            },
            null,
            2,
          ),
          'utf8',
        );
      } finally {
        for (const tmp of [csrCnfPath, csrPath, extPath]) {
          try {
            if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
          } catch {
            // ignore
          }
        }
      }
    }

    return {
      key: fs.readFileSync(keyPath),
      cert: fs.readFileSync(certPath),
      certPath,
      keyPath,
      caCertPath,
      caCertAvailable: true,
      source: 'openssl-local-ca',
      sans,
    };
  }

  throw new Error(
    'Unable to provision a TLS certificate: neither mkcert nor openssl was found on PATH. Install mkcert/openssl or supply --tls-cert <file> --tls-key <file>.',
  );
}
