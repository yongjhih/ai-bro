import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server/http.js';
import { getMcpToolDefinitions } from '../src/mcp/server.js';
import { listJiraIssues, listGithubItems } from '../src/services/integrations.js';
import { extractProjectName } from '../src/adapters/claude-code/parser.js';

function makeTempApp() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-pr4-'));
  const claudeDir = path.join(root, 'claude');
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(path.join(claudeDir, 'projects', '-Users-dev-proj'), { recursive: true });
  fs.mkdirSync(path.join(claudeDir, 'sessions'), { recursive: true });
  const sid = '33333333-3333-3333-3333-333333333333';
  fs.writeFileSync(
    path.join(claudeDir, 'projects', '-Users-dev-proj', `${sid}.jsonl`),
    JSON.stringify({
      type: 'user',
      uuid: 'u1',
      sessionId: sid,
      cwd: '/Users/dev/proj',
      timestamp: '2027-01-01T10:00:00Z',
      message: { role: 'user', content: 'Implement Passkey auth' },
    }) + '\n',
  );
  return { root, claudeDir, dataDir, sid };
}

test('Cross-origin access enforces automatic local popup + WebAuthn ES256 Passkey login', async () => {
  const { root, claudeDir, dataDir } = makeTempApp();
  const openedAuthUrls = [];
  const app = await createApp({
    dataDir,
    claudeDir,
    port: 0,
    pollIntervalMs: 0,
    adapters: ['claude-code'],
    autoOpenAuth: true,
    openAuthPrompt: (url) => openedAuthUrls.push(url),
  });
  const { host, port } = await app.listen();
  const base = `http://${host}:${port}`;
  const externalOrigin = 'https://yongjhih.github.io';

  try {
    // 1. Unapproved external origin is rejected with 403
    const denied = await fetch(`${base}/api/tree`, { headers: { Origin: externalOrigin } });
    assert.equal(denied.status, 403);

    // 2. External origin requests access -> server automatically triggers local /authorize popup!
    const reqRes = await (
      await fetch(`${base}/api/auth/origin-request`, {
        method: 'POST',
        headers: { Origin: externalOrigin, 'Content-Type': 'application/json' },
        body: '{}',
      })
    ).json();
    assert.equal(reqRes.status, 'pending');
    assert.match(reqRes.code, /^\d{6}$/);
    assert.match(reqRes.authorizeUrl || '', /\/authorize\?origin=https%3A%2F%2Fyongjhih\.github\.io&code=\d{6}/);
    assert.equal(openedAuthUrls.length, 1);
    assert.match(openedAuthUrls[0], /\/authorize\?origin=https%3A%2F%2Fyongjhih\.github\.io&code=\d{6}/);

    // 2b. Re-requesting with forceOpen: true immediately re-triggers local browser open
    await fetch(`${base}/api/auth/origin-request`, {
      method: 'POST',
      headers: { Origin: externalOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ forceOpen: true }),
    });
    assert.equal(openedAuthUrls.length, 2);

    // 2b. Remote client can poll origin-status cleanly
    const statusPending = await (
      await fetch(`${base}/api/auth/origin-status?origin=${encodeURIComponent(externalOrigin)}`, {
        headers: { Origin: externalOrigin },
      })
    ).json();
    assert.equal(statusPending.status, 'pending');
    assert.equal(statusPending.code, reqRes.code);

    // 3. External origin CANNOT self-approve or self-deny
    const selfApprove = await fetch(`${base}/api/auth/origin-approve`, {
      method: 'POST',
      headers: { Origin: externalOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ origin: externalOrigin }),
    });
    assert.equal(selfApprove.status, 403);

    // 4. Local user approves origin via /authorize UI (no external Origin header)
    const localApprove = await fetch(`${base}/api/auth/origin-approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ origin: externalOrigin }),
    });
    assert.equal(localApprove.status, 200);

    const statusApproved = await (
      await fetch(`${base}/api/auth/origin-status?origin=${encodeURIComponent(externalOrigin)}`, {
        headers: { Origin: externalOrigin },
      })
    ).json();
    assert.equal(statusApproved.status, 'approved');
    assert.equal(statusApproved.hasPasskey, false);

    // 5. Even after approval, missing Passkey bearer token returns 401
    const noToken = await fetch(`${base}/api/tree`, { headers: { Origin: externalOrigin } });
    assert.equal(noToken.status, 401);

    // 6. Complete WebAuthn ES256 Passkey registration + assertion login
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const spkiDer = publicKey.export({ format: 'der', type: 'spki' });

    const regOpts = await (
      await fetch(`${base}/api/auth/passkey/register/options`, {
        method: 'POST',
        headers: { Origin: externalOrigin, 'Content-Type': 'application/json' },
        body: '{}',
      })
    ).json();

    const regClientData = Buffer.from(
      JSON.stringify({ type: 'webauthn.create', challenge: regOpts.challenge, origin: externalOrigin }),
    ).toString('base64url');

    const regVerify = await (
      await fetch(`${base}/api/auth/passkey/register/verify`, {
        method: 'POST',
        headers: { Origin: externalOrigin, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          credentialId: 'cred-1',
          publicKeySpkiBase64url: spkiDer.toString('base64url'),
          clientDataJSON: regClientData,
          label: 'Touch ID',
        }),
      })
    ).json();
    assert.equal(regVerify.ok, true);

    // Perform Passkey login assertion with privateKey signature
    const loginOpts = await (
      await fetch(`${base}/api/auth/passkey/login/options`, {
        method: 'POST',
        headers: { Origin: externalOrigin, 'Content-Type': 'application/json' },
        body: '{}',
      })
    ).json();

    const loginClientDataBuf = Buffer.from(
      JSON.stringify({ type: 'webauthn.get', challenge: loginOpts.challenge, origin: externalOrigin }),
    );
    const rpIdHash = crypto.createHash('sha256').update(new URL(externalOrigin).hostname).digest();
    const flagsAndCounter = Buffer.from([0x01, 0x00, 0x00, 0x00, 0x01]);
    const authDataBuf = Buffer.concat([rpIdHash, flagsAndCounter]);
    const clientHash = crypto.createHash('sha256').update(loginClientDataBuf).digest();
    const signature = crypto.sign('sha256', Buffer.concat([authDataBuf, clientHash]), privateKey);

    const loginVerify = await (
      await fetch(`${base}/api/auth/passkey/login/verify`, {
        method: 'POST',
        headers: { Origin: externalOrigin, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          credentialId: 'cred-1',
          clientDataJSON: loginClientDataBuf.toString('base64url'),
          authenticatorData: authDataBuf.toString('base64url'),
          signature: signature.toString('base64url'),
        }),
      })
    ).json();
    assert.equal(loginVerify.ok, true);
    assert.ok(loginVerify.token);

    // 7. Authenticated cross-origin API call succeeds!
    const okTree = await fetch(`${base}/api/tree`, {
      headers: { Origin: externalOrigin, Authorization: `Bearer ${loginVerify.token}` },
    });
    assert.equal(okTree.status, 200);
    const treeJson = await okTree.json();
    assert.equal(treeJson.projects.length, 1);
    assert.ok(treeJson.usageSummary);

    // 8. Localhost lists authorized origins, passkeys, and active client sessions
    const originsData = await (await fetch(`${base}/api/auth/origins`)).json();
    assert.equal(originsData.approved.length, 1);
    assert.equal(originsData.passkeys.length, 1);
    assert.ok(originsData.sessions.length >= 2); // registration + login sessions

    // Remote origin CANNOT call revocation endpoints
    const remoteRevoke = await fetch(`${base}/api/auth/session-revoke`, {
      method: 'POST',
      headers: { Origin: externalOrigin, Authorization: `Bearer ${loginVerify.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: originsData.sessions[0].id }),
    });
    assert.equal(remoteRevoke.status, 403);

    // 9. Revoking a single client session immediately invalidates THAT token while keeping the other active!
    const loginSession = originsData.sessions.find((s) => s.id === JSON.parse(Buffer.from(loginVerify.token.split('.')[0], 'base64url').toString('utf8')).jti);
    assert.ok(loginSession);
    const revSess = await (
      await fetch(`${base}/api/auth/session-revoke`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: loginSession.id }),
      })
    ).json();
    assert.equal(revSess.ok, true);

    const revokedLoginTree = await fetch(`${base}/api/tree`, {
      headers: { Origin: externalOrigin, Authorization: `Bearer ${loginVerify.token}` },
    });
    assert.equal(revokedLoginTree.status, 401);

    // Registration session token still works until passkey or origin is revoked
    const stillValidReg = await fetch(`${base}/api/tree`, {
      headers: { Origin: externalOrigin, Authorization: `Bearer ${regVerify.token}` },
    });
    assert.equal(stillValidReg.status, 200);

    // 10. Revoking the passkey immediately invalidates the remaining token too!
    const revPk = await (
      await fetch(`${base}/api/auth/passkey-revoke`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credentialId: 'cred-1' }),
      })
    ).json();
    assert.equal(revPk.ok, true);

    const afterPkRevoke = await fetch(`${base}/api/tree`, {
      headers: { Origin: externalOrigin, Authorization: `Bearer ${regVerify.token}` },
    });
    assert.equal(afterPkRevoke.status, 401);

    // 11. Revoke-all clears all origins, passkeys, and active sessions, AND activates anti-spam cooldown!
    const popupsBeforeRevoke = openedAuthUrls.length;
    const revAll = await (
      await fetch(`${base}/api/auth/revoke-all`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
    ).json();
    assert.equal(revAll.ok, true);
    const afterAll = await (await fetch(`${base}/api/auth/origins`)).json();
    assert.equal(afterAll.approved.length, 0);
    assert.equal(afterAll.passkeys.length, 0);
    assert.equal(afterAll.sessions.length, 0);
    assert.equal(afterAll.cooldowns.length, 1);

    // 12. Revoked origin gets 403 WITH CORS header (so remote browser detects revocation instead of blank page!)
    const preflight = await fetch(`${base}/api/tree`, {
      method: 'OPTIONS',
      headers: { Origin: externalOrigin },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), externalOrigin);

    const revokedTree = await fetch(`${base}/api/tree`, {
      headers: { Origin: externalOrigin, Authorization: `Bearer ${loginVerify.token}` },
    });
    assert.equal(revokedTree.status, 403);
    assert.equal(revokedTree.headers.get('access-control-allow-origin'), externalOrigin);
    const revokedBody = await revokedTree.json();
    assert.equal(revokedBody.code, 'ORIGIN_COOLDOWN');
    assert.ok(revokedBody.retryAfterSec >= 1);

    // 13. Anti-spam cooldown blocks re-request (429 + Retry-After) and MUST NOT trigger local popup!
    const blockedReq = await fetch(`${base}/api/auth/origin-request`, {
      method: 'POST',
      headers: { Origin: externalOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ forceOpen: true }),
    });
    assert.equal(blockedReq.status, 429);
    assert.ok(Number(blockedReq.headers.get('retry-after')) >= 1);
    const blockedBody = await blockedReq.json();
    assert.equal(blockedBody.status, 'cooldown');
    assert.equal(openedAuthUrls.length, popupsBeforeRevoke); // Zero popup spam!

    // 14. Local owner clearing cooldown allows remote client to cleanly request authorization again
    const clearCd = await (
      await fetch(`${base}/api/auth/cooldown-clear`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ origin: externalOrigin }),
      })
    ).json();
    assert.equal(clearCd.ok, true);

    const reReq = await fetch(`${base}/api/auth/origin-request`, {
      method: 'POST',
      headers: { Origin: externalOrigin, 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(reReq.status, 200);
    const reReqBody = await reReq.json();
    assert.equal(reReqBody.status, 'pending');
    assert.equal(openedAuthUrls.length, popupsBeforeRevoke + 1);

    // 15. Custom duration & permanent (`forever: true`) block + audit log visibility!
    const setForever = await (
      await fetch(`${base}/api/auth/cooldown-set`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ origin: externalOrigin, forever: true }),
      })
    ).json();
    assert.equal(setForever.ok, true);
    assert.equal(setForever.cooldown.forever, true);

    const foreverBlocked = await fetch(`${base}/api/auth/origin-request`, {
      method: 'POST',
      headers: { Origin: externalOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ forceOpen: true }),
    });
    assert.equal(foreverBlocked.status, 403);
    const foreverBody = await foreverBlocked.json();
    assert.equal(foreverBody.status, 'blocked_forever');
    assert.equal(openedAuthUrls.length, popupsBeforeRevoke + 1); // Zero popups while blocked forever!

    const originsWithLog = await (await fetch(`${base}/api/auth/origins`)).json();
    assert.ok(Array.isArray(originsWithLog.events) && originsWithLog.events.length >= 4);
    assert.ok(originsWithLog.events.some((e) => e.type === 'request_blocked_forever'));
    assert.ok(originsWithLog.events.some((e) => e.type === 'origin_requested'));
  } finally {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('MCP endpoint exposes safe tools and strictly forbids reply/approval tools', async () => {
  const { root, claudeDir, dataDir, sid } = makeTempApp();
  const app = await createApp({ dataDir, claudeDir, port: 0, pollIntervalMs: 0, adapters: ['claude-code'] });
  const { host, port } = await app.listen();
  const base = `http://${host}:${port}`;

  try {
    const tools = getMcpToolDefinitions();
    const names = tools.map((t) => t.name);
    assert.ok(names.includes('list_sessions'));
    assert.ok(names.includes('add_todo'));
    assert.ok(names.includes('open_view'));
    // Safety invariant: NO reply or approval tool may exist
    assert.ok(!names.some((n) => /reply|send_message|approve|deny/i.test(n)));

    const listRes = await (
      await fetch(`${base}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_sessions', arguments: {} } }),
      })
    ).json();
    assert.equal(listRes.result.structuredContent.items[0].id, sid);

    const forbiddenRes = await (
      await fetch(`${base}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'approve_permission', arguments: {} } }),
      })
    ).json();
    assert.equal(forbiddenRes.result.isError, true);
  } finally {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Optional Jira/GitHub integrations degrade cleanly and Windows paths parse accurately', async () => {
  const jira = await listJiraIssues({ env: {} });
  assert.equal(jira.available, false);
  assert.deepEqual(jira.items, []);

  const gh = await listGithubItems({
    runner: async () => {
      throw new Error('gh not installed');
    },
  });
  assert.equal(gh.available, false);

  assert.equal(extractProjectName('C:\\Users\\alice\\repos\\ai-chat\\'), 'ai-chat');
  assert.equal(extractProjectName('/Users/alice/works/ai-chat/'), 'ai-chat');
});
