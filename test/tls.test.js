import assert from 'node:assert/strict';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { resolveConfig } from '../src/config.js';
import { buildLanUrls, getAdvertisedLanHosts } from '../src/services/network.js';
import { buildAppleMobileConfig, buildTlsSans, ensureTlsCredentials, getTlsTrustCommand } from '../src/services/tls.js';
import { createApp } from '../src/server/http.js';
import { fetchServerHealth } from '../src/cli/daemon.js';

function httpsGet(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, { method: 'GET', rejectUnauthorized: false, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

test('buildTlsSans includes localhost, loopback IPs, active LAN IPv4s, hostname and mDNS name', () => {
  const sans = buildTlsSans({
    host: '0.0.0.0',
    hostname: 'macbook-pro',
    interfaces: {
      en0: [{ address: '192.168.86.157', family: 'IPv4', internal: false }],
      lo0: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
    },
  });
  assert.ok(sans.dnsNames.includes('localhost'));
  assert.ok(sans.dnsNames.includes('macbook-pro'));
  assert.ok(sans.dnsNames.includes('macbook-pro.local'));
  assert.ok(sans.ipAddresses.includes('127.0.0.1'));
  assert.ok(sans.ipAddresses.includes('::1'));
  assert.ok(sans.ipAddresses.includes('192.168.86.157'));
  assert.equal(typeof sans.fingerprint, 'string');
  assert.equal(sans.fingerprint.length, 16);
  assert.ok(getTlsTrustCommand('/tmp/ca.pem', 'darwin').includes('security add-trusted-cert'));
  assert.ok(getTlsTrustCommand('C:\\ca.pem', 'win32').includes('certutil -addstore'));
});

test('ensureTlsCredentials creates 2-tier OpenSSL Local Root CA + Leaf SAN cert, keeps Root CA stable on IP change', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-tls-test-'));
  try {
    const cfg = resolveConfig({
      dataDir: tmpDir,
      host: '0.0.0.0',
      tls: true,
    });
    const fakeInterfaces = {
      en0: [{ address: '192.168.86.157', family: 'IPv4', internal: false }],
    };

    // 1. First generation creates Root CA + Leaf PEM files
    const creds1 = ensureTlsCredentials(cfg, {
      disableMkcert: true,
      interfaces: fakeInterfaces,
      hostname: 'test-mac',
    });
    assert.equal(creds1.source, 'openssl-local-ca');
    assert.equal(creds1.caCertAvailable, true);
    assert.notEqual(creds1.caCertPath, creds1.certPath);
    const caPem1 = fs.readFileSync(creds1.caCertPath, 'utf8');
    assert.ok(caPem1.includes('-----BEGIN CERTIFICATE-----'));
    assert.ok(creds1.cert.toString('utf8').includes('-----BEGIN CERTIFICATE-----'));
    assert.notEqual(caPem1, creds1.cert.toString('utf8'));
    assert.ok(creds1.sans.ipAddresses.includes('192.168.86.157'));
    const stat1 = fs.statSync(creds1.certPath);

    // 2. Second call with same SANs reuses cached leaf cert without rewriting
    const creds2 = ensureTlsCredentials(cfg, {
      disableMkcert: true,
      interfaces: fakeInterfaces,
      hostname: 'test-mac',
    });
    assert.equal(creds2.cert.toString('utf8'), creds1.cert.toString('utf8'));
    assert.equal(fs.statSync(creds2.certPath).mtimeMs, stat1.mtimeMs);

    // 3. Changing LAN IP reissues leaf cert with new SAN, while Root CA stays IDENTICAL!
    const creds3 = ensureTlsCredentials(cfg, {
      disableMkcert: true,
      interfaces: {
        en0: [{ address: '192.168.86.200', family: 'IPv4', internal: false }],
      },
      hostname: 'test-mac',
    });
    assert.ok(creds3.sans.ipAddresses.includes('192.168.86.200'));
    assert.notEqual(creds3.cert.toString('utf8'), creds1.cert.toString('utf8'));
    assert.equal(fs.readFileSync(creds3.caCertPath, 'utf8'), caPem1);

    // 4. Custom cert/key validation
    assert.throws(
      () =>
        ensureTlsCredentials(
          resolveConfig({ dataDir: tmpDir, tls: true, tlsCert: creds3.certPath }),
        ),
      /Both --tls-cert and --tls-key/,
    );
    const custom = ensureTlsCredentials(
      resolveConfig({
        dataDir: tmpDir,
        tls: true,
        tlsCert: creds3.certPath,
        tlsKey: creds3.keyPath,
      }),
    );
    assert.equal(custom.source, 'custom');
    assert.equal(custom.caCertAvailable, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('createApp({ tls: true }) multiplexes plain HTTP and TLS HTTPS on the SAME port', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-https-srv-'));
  const app = await createApp({
    dataDir: tmpDir,
    claudeDir: path.join(tmpDir, 'claude-empty'),
    host: '127.0.0.1',
    port: 0,
    serveWeb: false,
    tls: true,
    pollIntervalMs: 0,
    drainIntervalMs: 0,
    adapters: ['claude-code'],
  });
  try {
    const addr = await app.listen();
    assert.equal(addr.dualProtocol, true);
    assert.equal(addr.tls.enabled, true);
    assert.equal(addr.tls.dualProtocol, true);
    assert.equal(addr.tls.caCertAvailable, true);
    assert.ok(addr.apiUrl.startsWith('http://127.0.0.1:'));
    assert.ok(addr.httpsApiUrl.startsWith('https://127.0.0.1:'));

    // 1. Plain HTTP works on the SAME port (keeps http://localhost warning-free!)
    const httpHealthRes = await fetch(`${addr.apiUrl}/api/health`);
    assert.equal(httpHealthRes.status, 200);
    const httpHealth = await httpHealthRes.json();
    assert.equal(httpHealth.ok, true);
    assert.equal(httpHealth.protocol, 'http');
    assert.equal(httpHealth.dualProtocol, true);
    assert.equal(httpHealth.tls.enabled, true);

    // 2. Plain HTTP serves inline CA cert AND Apple .mobileconfig profile with zero cert warning
    const httpCaRes = await fetch(`${addr.apiUrl}/api/tls/ca.pem`);
    assert.equal(httpCaRes.status, 200);
    assert.match(String(httpCaRes.headers.get('content-type') || ''), /x-x509-ca-cert/);
    assert.match(String(httpCaRes.headers.get('content-disposition') || ''), /^inline;/);
    const caPemText = await httpCaRes.text();
    assert.ok(caPemText.includes('-----BEGIN CERTIFICATE-----'));

    const mobileConfigRes = await fetch(`${addr.apiUrl}/api/tls/ca.mobileconfig`);
    assert.equal(mobileConfigRes.status, 200);
    assert.match(String(mobileConfigRes.headers.get('content-type') || ''), /x-apple-aspen-config/);
    const mcBody = await mobileConfigRes.text();
    assert.ok(mcBody.includes('<string>com.apple.security.root</string>'));
    assert.ok(mcBody.includes('ai-chat Local Root CA'));
    assert.equal(buildAppleMobileConfig(caPemText, 'mac.lan').includes('com.apple.security.root'), true);

    // 3. HTTPS works simultaneously on the EXACT SAME port!
    const httpsHealthRes = await httpsGet(`${addr.httpsApiUrl}/api/health`);
    assert.equal(httpsHealthRes.status, 200);
    const httpsHealth = JSON.parse(httpsHealthRes.body);
    assert.equal(httpsHealth.ok, true);
    assert.equal(httpsHealth.protocol, 'https');
    assert.equal(httpsHealth.dualProtocol, true);

    const discRes = await httpsGet(`${addr.httpsApiUrl}/api/discover`);
    assert.equal(discRes.status, 200);
    const disc = JSON.parse(discRes.body);
    assert.equal(disc.ok, true);
    assert.equal(disc.tls, true);
    assert.equal(disc.dualProtocol, true);
    assert.equal(disc.protocol, 'https');
    assert.equal(disc.caCertUrl, '/api/tls/ca.pem');

    // 4. Daemon health probe works both with tls: true and tls: false
    const daemonHealthTls = await fetchServerHealth(
      resolveConfig({ dataDir: tmpDir, host: '127.0.0.1', port: addr.port, tls: true }),
    );
    assert.equal(daemonHealthTls?.ok, true);
    assert.equal(daemonHealthTls?.tls?.enabled, true);

    const daemonHealthHttp = await fetchServerHealth(
      resolveConfig({ dataDir: tmpDir, host: '127.0.0.1', port: addr.port, tls: false }),
    );
    assert.equal(daemonHealthHttp?.ok, true);
    assert.equal(daemonHealthHttp?.tls?.enabled, true);

    // 5. Same-origin LAN Origin header (e.g. phone opening https://192.168.86.157:<port> directly
    // and fetching <script type="module" crossorigin> or same-origin API) MUST be allowed,
    // while genuine cross-origin sites (e.g. https://evil.example) MUST stay 403!
    const sameOriginLanHost = `192.168.86.157:${addr.port}`;
    const sameOriginRes = await httpsGet(`${addr.httpsApiUrl}/api/health`, {
      Host: sameOriginLanHost,
      Origin: `https://${sameOriginLanHost}`,
    });
    assert.equal(sameOriginRes.status, 200);
    assert.equal(sameOriginRes.headers['access-control-allow-origin'], `https://${sameOriginLanHost}`);

    const evilOriginRes = await httpsGet(`${addr.httpsApiUrl}/api/health`, {
      Host: sameOriginLanHost,
      Origin: 'https://evil.example',
    });
    assert.equal(evilOriginRes.status, 403);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AI_CHAT_LAN_HOSTS overrides container bridge LAN URLs and adds host IP/DNS to TLS SANs', () => {
  const parsed = getAdvertisedLanHosts({
    AI_CHAT_LAN_HOSTS: 'https://192.168.86.157:3848, my-mac.local , 192.168.86.157',
  });
  assert.deepEqual(parsed, ['192.168.86.157', 'my-mac.local']);

  const urls = buildLanUrls({
    host: '0.0.0.0',
    port: 3848,
    protocol: 'https',
    interfaces: {
      eth0: [{ address: '172.18.0.2', family: 'IPv4', internal: false }],
    },
    hostname: 'container123',
    advertisedHosts: parsed,
  });
  assert.deepEqual(urls, ['https://192.168.86.157:3848', 'https://my-mac.local:3848']);

  const sans = buildTlsSans({
    host: '0.0.0.0',
    interfaces: {
      eth0: [{ address: '172.18.0.2', family: 'IPv4', internal: false }],
    },
    hostname: 'container123',
    advertisedHosts: parsed,
  });
  assert.ok(sans.ipAddresses.includes('192.168.86.157'));
  assert.ok(sans.ipAddresses.includes('172.18.0.2'));
  assert.ok(sans.dnsNames.includes('my-mac.local'));
  assert.ok(sans.dnsNames.includes('localhost'));
});
