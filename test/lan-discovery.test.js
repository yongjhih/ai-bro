import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server/http.js';
import {
  buildLanUrls,
  getHealthProbeHost,
  getLanIpv4Addresses,
  getMdnsHostname,
  isLanBindHost,
  isLoopbackHost,
} from '../src/services/network.js';

test('network helpers enumerate private LAN IPv4s, build LAN URLs, and resolve loopback probe host', () => {
  assert.equal(isLanBindHost('0.0.0.0'), true);
  assert.equal(isLanBindHost('::'), true);
  assert.equal(isLanBindHost('127.0.0.1'), false);
  assert.equal(isLoopbackHost('127.0.0.1'), true);
  assert.equal(isLoopbackHost('0.0.0.0'), false);
  assert.equal(getHealthProbeHost('0.0.0.0'), '127.0.0.1');
  assert.equal(getHealthProbeHost('192.168.1.20'), '192.168.1.20');
  assert.equal(getMdnsHostname('MacBook-Pro'), 'MacBook-Pro.local');
  assert.equal(getMdnsHostname('MacBook-Pro.local'), 'MacBook-Pro.local');

  const fakeIfaces = {
    lo0: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
    awdl0: [{ address: '169.254.12.34', family: 'IPv4', internal: false }],
    en1: [{ address: '10.0.0.15', family: 'IPv4', internal: false }],
    en0: [
      { address: 'fe80::1', family: 'IPv6', internal: false },
      { address: '192.168.1.42', family: 'IPv4', internal: false },
    ],
  };

  assert.deepEqual(getLanIpv4Addresses(fakeIfaces), ['192.168.1.42', '10.0.0.15']);
  assert.deepEqual(
    buildLanUrls({ host: '127.0.0.1', port: 3847, interfaces: fakeIfaces, hostname: 'MacBook-Pro' }),
    [],
  );
  assert.deepEqual(
    buildLanUrls({ host: '0.0.0.0', port: 3847, interfaces: fakeIfaces, hostname: 'MacBook-Pro' }),
    [
      'http://192.168.1.42:3847',
      'http://10.0.0.15:3847',
      'http://MacBook-Pro.local:3847',
    ],
  );
});

test('GET /api/discover exposes lightweight beacon with Private Network Access CORS while /api/health stays protected', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-discover-'));
  let popupOpened = 0;
  const app = await createApp({
    host: '127.0.0.1',
    port: 0,
    dataDir: path.join(tmpDir, 'state'),
    claudeDir: path.join(tmpDir, 'none-claude'),
    codexDir: path.join(tmpDir, 'none-codex'),
    opencodeDir: path.join(tmpDir, 'none-opencode'),
    agyDir: path.join(tmpDir, 'none-agy'),
    pollIntervalMs: 0,
    drainIntervalMs: 0,
    openAuthPrompt: () => {
      popupOpened += 1;
    },
  });
  const addr = await app.listen();
  try {
    // 1. CORS preflight for Private Network Access
    const optRes = await fetch(`${addr.apiUrl}/api/discover`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://yongjhih.github.io',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Private-Network': 'true',
      },
    });
    assert.equal(optRes.status, 204);
    assert.equal(optRes.headers.get('access-control-allow-origin'), 'https://yongjhih.github.io');
    assert.equal(optRes.headers.get('access-control-allow-private-network'), 'true');

    // 2. Unapproved remote origin can probe /api/discover without triggering auth popup or leaking data
    const discRes = await fetch(`${addr.apiUrl}/api/discover`, {
      headers: { Origin: 'https://yongjhih.github.io' },
    });
    assert.equal(discRes.status, 200);
    assert.equal(discRes.headers.get('access-control-allow-private-network'), 'true');
    const disc = await discRes.json();
    assert.equal(disc.ok, true);
    assert.equal(disc.service, 'ai-chat');
    assert.equal(disc.port, addr.port);
    assert.equal(disc.lanBound, false);
    assert.ok(Array.isArray(disc.lanUrls));
    assert.equal(popupOpened, 0);
    assert.equal('sessions' in disc, false);

    // 3. /api/health remains protected for unapproved remote origins
    const remoteHealth = await fetch(`${addr.apiUrl}/api/health`, {
      headers: { Origin: 'https://yongjhih.github.io' },
    });
    assert.equal(remoteHealth.status, 403);

    // 4. Local /api/health includes lanBound & lanUrls metadata
    const localHealth = await (await fetch(`${addr.apiUrl}/api/health`)).json();
    assert.equal(localHealth.ok, true);
    assert.equal(localHealth.lanBound, false);
    assert.ok(Array.isArray(localHealth.lanUrls));
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
