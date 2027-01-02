import assert from 'node:assert/strict';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { resolveConfig } from '../src/config.js';
import { buildTlsSans, ensureTlsCredentials } from '../src/services/tls.js';
import { createApp } from '../src/server/http.js';
import { fetchServerHealth } from '../src/cli/daemon.js';

function httpsGet(url) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, { method: 'GET', rejectUnauthorized: false }, (res) => {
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
});

test('ensureTlsCredentials generates & caches OpenSSL ECDSA SAN cert, and validates custom cert/key', () => {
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

    // 1. First generation creates PEM files and metadata
    const creds1 = ensureTlsCredentials(cfg, {
      disableMkcert: true,
      interfaces: fakeInterfaces,
      hostname: 'test-mac',
    });
    assert.equal(creds1.source, 'openssl-self-signed');
    assert.equal(creds1.caCertAvailable, true);
    assert.ok(creds1.cert.toString('utf8').includes('-----BEGIN CERTIFICATE-----'));
    assert.ok(creds1.key.toString('utf8').includes('-----BEGIN'));
    assert.ok(creds1.sans.ipAddresses.includes('192.168.86.157'));
    const stat1 = fs.statSync(creds1.certPath);

    // 2. Second call with same SANs reuses cached cert without rewriting
    const creds2 = ensureTlsCredentials(cfg, {
      disableMkcert: true,
      interfaces: fakeInterfaces,
      hostname: 'test-mac',
    });
    assert.equal(creds2.cert.toString('utf8'), creds1.cert.toString('utf8'));
    assert.equal(fs.statSync(creds2.certPath).mtimeMs, stat1.mtimeMs);

    // 3. Changing LAN IP triggers automatic regeneration with the new IP in SANs
    const creds3 = ensureTlsCredentials(cfg, {
      disableMkcert: true,
      interfaces: {
        en0: [{ address: '192.168.86.200', family: 'IPv4', internal: false }],
      },
      hostname: 'test-mac',
    });
    assert.ok(creds3.sans.ipAddresses.includes('192.168.86.200'));
    assert.notEqual(creds3.cert.toString('utf8'), creds1.cert.toString('utf8'));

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

test('createApp({ tls: true }) serves HTTPS /api/health, /api/discover, /api/tls/ca.pem and supports fetchServerHealth', async () => {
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
    assert.equal(addr.protocol, 'https');
    assert.ok(addr.apiUrl.startsWith('https://127.0.0.1:'));
    assert.equal(addr.tls.enabled, true);
    assert.equal(addr.tls.caCertAvailable, true);

    const healthRes = await httpsGet(`${addr.apiUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = JSON.parse(healthRes.body);
    assert.equal(health.ok, true);
    assert.equal(health.protocol, 'https');
    assert.equal(health.tls.enabled, true);
    assert.equal(health.tls.caCertAvailable, true);

    const discRes = await httpsGet(`${addr.apiUrl}/api/discover`);
    assert.equal(discRes.status, 200);
    const disc = JSON.parse(discRes.body);
    assert.equal(disc.ok, true);
    assert.equal(disc.tls, true);
    assert.equal(disc.protocol, 'https');
    assert.equal(disc.caCertUrl, '/api/tls/ca.pem');

    const caRes = await httpsGet(`${addr.apiUrl}/api/tls/ca.pem`);
    assert.equal(caRes.status, 200);
    assert.match(String(caRes.headers['content-type'] || ''), /x-x509-ca-cert/);
    assert.ok(caRes.body.includes('-----BEGIN CERTIFICATE-----'));

    // Daemon health probe works both with tls: true AND via fallback when tls: false (e.g. --status)
    const daemonHealthTls = await fetchServerHealth(
      resolveConfig({ dataDir: tmpDir, host: '127.0.0.1', port: addr.port, tls: true }),
    );
    assert.equal(daemonHealthTls?.ok, true);
    assert.equal(daemonHealthTls?.protocol, 'https');

    const daemonHealthFallback = await fetchServerHealth(
      resolveConfig({ dataDir: tmpDir, host: '127.0.0.1', port: addr.port, tls: false }),
    );
    assert.equal(daemonHealthFallback?.ok, true);
    assert.equal(daemonHealthFallback?.protocol, 'https');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
