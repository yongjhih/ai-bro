import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server/http.js';
import { checkPathAccess, evaluateSensitivePath } from '../src/services/security-policy.js';

test('Security policy blocks sensitive files, credential dirs, private keys, and symlink escapes', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-sec-unit-'));
  const workDir = path.join(root, 'workspace');
  const secretDir = path.join(root, 'secrets');
  fs.mkdirSync(workDir, { recursive: true });
  fs.mkdirSync(secretDir, { recursive: true });

  const envFile = path.join(workDir, '.env');
  const envProd = path.join(workDir, '.env.production');
  const envExample = path.join(workDir, '.env.example');
  const pemFile = path.join(workDir, 'server.pem');
  const sshKey = path.join(root, '.ssh', 'id_ed25519');
  const awsCreds = path.join(root, '.aws', 'credentials');
  const safeFile = path.join(workDir, 'README.md');
  const hiddenSecret = path.join(secretDir, '.env');
  const symlinkTrick = path.join(workDir, 'harmless.txt');

  fs.mkdirSync(path.dirname(sshKey), { recursive: true });
  fs.mkdirSync(path.dirname(awsCreds), { recursive: true });
  fs.writeFileSync(envFile, 'SECRET=1\n');
  fs.writeFileSync(envProd, 'SECRET=2\n');
  fs.writeFileSync(envExample, 'SECRET=changeme\n');
  fs.writeFileSync(pemFile, 'PRIVATE KEY\n');
  fs.writeFileSync(sshKey, 'SSH KEY\n');
  fs.writeFileSync(awsCreds, 'AWS KEY\n');
  fs.writeFileSync(safeFile, '# Hello\n');
  fs.writeFileSync(hiddenSecret, 'SUPER_SECRET=1\n');
  fs.symlinkSync(hiddenSecret, symlinkTrick);

  try {
    // Blocked sensitive files
    assert.equal(evaluateSensitivePath(envFile).sensitive, true);
    assert.equal(evaluateSensitivePath(envProd).sensitive, true);
    assert.equal(evaluateSensitivePath(pemFile).sensitive, true);
    assert.equal(evaluateSensitivePath(sshKey).sensitive, true);
    assert.equal(evaluateSensitivePath(awsCreds).sensitive, true);
    assert.equal(evaluateSensitivePath('/etc/shadow').sensitive, true);

    // Safe files & .env.example allowed
    assert.equal(evaluateSensitivePath(safeFile).sensitive, false);
    assert.equal(evaluateSensitivePath(envExample).sensitive, false);

    // Symlink escape to .env MUST be caught via realpathSync!
    const symRes = checkPathAccess(symlinkTrick, { allowedRoots: [workDir] });
    assert.equal(symRes.ok, false);
    assert.equal(symRes.code, 'SENSITIVE_PATH_DENIED');

    // Allowed workspace roots check
    const outsideFile = path.join(root, 'outside.txt');
    fs.writeFileSync(outsideFile, 'outside');
    const outRes = checkPathAccess(outsideFile, { allowedRoots: [workDir] });
    assert.equal(outRes.ok, false);
    assert.equal(outRes.code, 'PATH_OUTSIDE_ALLOWED_ROOTS');

    // Custom deny pattern
    const customDeny = checkPathAccess(safeFile, {
      allowedRoots: [workDir],
      extraDenyPatterns: ['*.md'],
    });
    assert.equal(customDeny.ok, false);
    assert.equal(customDeny.code, 'SENSITIVE_PATH_DENIED');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('HTTP routes enforce sensitive-file denylist, allowedRoots, and LAN shell restriction', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-sec-http-'));
  const dataDir = path.join(root, 'data');
  const claudeDir = path.join(root, 'claude');
  const allowedProj = path.join(root, 'allowed-workspace');
  const outsideProj = path.join(root, 'outside-workspace');
  fs.mkdirSync(path.join(claudeDir, 'projects', '-tmp-allowed'), { recursive: true });
  fs.mkdirSync(allowedProj, { recursive: true });
  fs.mkdirSync(outsideProj, { recursive: true });

  const envSecret = path.join(allowedProj, '.env');
  const safeNotes = path.join(allowedProj, 'notes.txt');
  fs.writeFileSync(envSecret, 'API_SECRET=do-not-leak\n');
  fs.writeFileSync(safeNotes, 'safe readable notes\n');

  const sid = '44444444-1111-4222-8333-444444444444';
  fs.writeFileSync(
    path.join(claudeDir, 'projects', '-tmp-allowed', `${sid}.jsonl`),
    [
      {
        type: 'user',
        uuid: 'u1',
        sessionId: sid,
        cwd: allowedProj,
        timestamp: '2027-01-02T00:00:00Z',
        message: {
          role: 'user',
          content: `Check [Attachment: ${envSecret}] and [Attachment: ${safeNotes}]`,
        },
      },
    ]
      .map((l) => JSON.stringify(l))
      .join('\n') + '\n',
  );

  const app = await createApp({
    dataDir,
    claudeDir,
    codexDir: path.join(root, 'codex'),
    agyDir: path.join(root, 'agy'),
    opencodeDir: path.join(root, 'opencode'),
    grokDir: path.join(root, 'grok'),
    allowedRoots: [allowedProj],
    allowLanShell: false,
    port: 0,
    serveWeb: false,
    pollIntervalMs: 0,
    drainIntervalMs: 0,
  });

  try {
    await app.index.scan({ progressive: false });
    const info = await app.listen();

    // 1. /api/v1/capabilities reports security posture
    const capRes = await fetch(`${info.apiUrl}/api/v1/capabilities`);
    const cap = await capRes.json();
    assert.equal(cap.security.sensitiveFileDenylist, true);
    assert.equal(cap.security.symlinkRealpathCheck, true);
    assert.equal(cap.security.allowLanShell, false);
    assert.equal(cap.security.allowedRoots.length, 1);

    // 2. Previewing `.env` is HARD BLOCKED even when explicitly referenced in the session!
    const secretRes = await fetch(
      `${info.apiUrl}/api/attachments/preview?sessionId=${encodeURIComponent(sid)}&path=${encodeURIComponent(envSecret)}&format=json`,
    );
    assert.equal(secretRes.status, 403);
    assert.equal((await secretRes.json()).code, 'SENSITIVE_PATH_DENIED');

    // 3. Previewing safe file inside allowedRoot succeeds
    const safeRes = await fetch(
      `${info.apiUrl}/api/attachments/preview?sessionId=${encodeURIComponent(sid)}&path=${encodeURIComponent(safeNotes)}&format=json`,
    );
    assert.equal(safeRes.status, 200);
    assert.match((await safeRes.json()).content, /safe readable notes/);

    // 4. POST /api/sessions/new outside allowedRoots is rejected with 403
    const badNewRes = await fetch(`${info.apiUrl}/api/v1/sessions/new`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectPath: outsideProj, adapterId: 'claude-code' }),
    });
    assert.equal(badNewRes.status, 403);
    assert.equal((await badNewRes.json()).code, 'PATH_OUTSIDE_ALLOWED_ROOTS');

    // 5. Remote Origin (even after approval + valid token) is blocked from `!` shell when allowLanShell=false
    const extOrigin = 'https://yongjhih.github.io';
    app.auth.approveOrigin(extOrigin);
    app.auth.state.passkeys['test-cred'] = {
      credentialId: 'test-cred',
      origin: extOrigin,
      label: 'Test',
      createdAt: new Date().toISOString(),
    };
    const issued = app.auth.issueToken(extOrigin, 'test-cred');
    const bearer = typeof issued === 'string' ? issued : issued.token;
    const remoteShellRes = await fetch(`${info.apiUrl}/api/v1/sessions/${encodeURIComponent(sid)}/shell`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: extOrigin,
        Authorization: `Bearer ${bearer}`,
      },
      body: JSON.stringify({ command: 'echo should-not-run' }),
    });
    assert.equal(remoteShellRes.status, 403);
    assert.equal((await remoteShellRes.json()).code, 'LAN_SHELL_DISABLED');
  } finally {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Hardened Dockerfile and docker-compose.yml enforce non-root, read-only rootfs, cap_drop ALL, and :ro transcript mounts', () => {
  const dockerfile = fs.readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8');
  const compose = fs.readFileSync(new URL('../docker-compose.yml', import.meta.url), 'utf8');

  assert.match(dockerfile, /USER node/);
  assert.match(dockerfile, /openssl/);
  assert.match(dockerfile, /HEALTHCHECK/);
  assert.match(dockerfile, /COPY sdk\/ \.\/sdk\//);

  assert.match(compose, /read_only:\s*true/);
  assert.match(compose, /no-new-privileges:true/);
  assert.match(compose, /cap_drop:\s*\n\s*-\s*ALL/);
  assert.match(compose, /AI_CHAT_ALLOWED_ROOTS:\s*\/workspace/);
  assert.match(compose, /:\/data\/claude:ro/);
  assert.match(compose, /:\/data\/codex:ro/);
  assert.match(compose, /:\/data\/agy:ro/);
  assert.doesNotMatch(compose, /\.ssh:/);
  assert.doesNotMatch(compose, /\.aws:/);
});
