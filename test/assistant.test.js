import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server/http.js';

function createFixtureSession(claudeDir, projectDir, sessionId) {
  const encoded = projectDir.replace(/[/\\:]/g, '-');
  const dir = path.join(claudeDir, 'projects', encoded);
  fs.mkdirSync(dir, { recursive: true });
  const lines = [
    JSON.stringify({
      type: 'user',
      uuid: 'u1',
      sessionId,
      cwd: projectDir,
      timestamp: '2027-01-02T01:00:00Z',
      message: { role: 'user', content: 'Help me triage waiting sessions' },
    }),
    JSON.stringify({
      type: 'assistant',
      uuid: 'a1',
      parentUuid: 'u1',
      sessionId,
      cwd: projectDir,
      timestamp: '2027-01-02T01:00:05Z',
      message: { role: 'assistant', content: [{ type: 'text', text: 'All clear!' }] },
    }),
  ];
  fs.writeFileSync(path.join(dir, `${sessionId}.jsonl`), `${lines.join('\n')}\n`, 'utf8');
}

test('Dedicated AI Assistant API creates/binds a real session with auto-wired MCP config (zero ai-proxy)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-assistant-test-'));
  const claudeDir = path.join(tmpDir, 'claude');
  const dataDir = path.join(tmpDir, 'data');
  const projectDir = path.join(tmpDir, 'repo');
  fs.mkdirSync(projectDir, { recursive: true });
  const existingId = '11111111-1111-4111-8111-111111111111';
  const spawnedId = '22222222-2222-4222-8222-222222222222';
  createFixtureSession(claudeDir, projectDir, existingId);

  let capturedLaunch = null;
  const app = await createApp({
    dataDir,
    claudeDir,
    host: '127.0.0.1',
    port: 0,
    serveWeb: false,
    pollIntervalMs: 0,
    drainIntervalMs: 0,
    adapters: ['claude-code'],
    startHeadlessNewSession: async (opts) => {
      capturedLaunch = opts;
      createFixtureSession(claudeDir, projectDir, spawnedId);
      return { ok: true, sessionId: spawnedId };
    },
  });

  try {
    const { apiUrl } = await app.listen();

    // 1. GET /api/v1/assistant returns MCP endpoint, config file under dataDir (never ~/.claude), and safe tools
    const infoRes = await fetch(`${apiUrl}/api/v1/assistant`);
    assert.equal(infoRes.status, 200);
    const info = await infoRes.json();
    assert.equal(info.sessionId, null);
    assert.equal(info.sessionExists, false);
    assert.match(info.mcpUrl, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    assert.ok(info.mcpConfigPath.startsWith(dataDir));
    assert.equal(fs.existsSync(info.mcpConfigPath), true);
    const savedCfg = JSON.parse(fs.readFileSync(info.mcpConfigPath, 'utf8'));
    assert.equal(savedCfg.mcpServers['ai-chat'].url, info.mcpUrl);
    assert.ok(info.mcpTools.some((t) => t.name === 'open_view'));
    assert.ok(!info.mcpTools.some((t) => /reply|approve/i.test(t.name)));

    // 2. Launch a dedicated new assistant session -> auto-wires mcpConfigPath & bootstrap prompt
    const startRes = await fetch(`${apiUrl}/api/v1/assistant/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        adapterId: 'claude-code',
        projectPath: projectDir,
        prompt: '盤點等我處理的對話',
      }),
    });
    assert.equal(startRes.status, 200);
    const started = await startRes.json();
    assert.equal(started.ok, true);
    assert.equal(started.sessionId, spawnedId);
    assert.equal(started.sessionExists, true);
    assert.equal(capturedLaunch.mcpConfigPath, info.mcpConfigPath);
    assert.match(capturedLaunch.prompt, /ai-chat Workspace Assistant Context/);
    assert.match(capturedLaunch.prompt, /open_view/);
    assert.match(capturedLaunch.prompt, /盤點等我處理的對話/);

    // 3. Re-bind to an existing session and then unbind cleanly
    const bindRes = await fetch(`${apiUrl}/api/v1/assistant/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: existingId }),
    });
    assert.equal(bindRes.status, 200);
    const bound = await bindRes.json();
    assert.equal(bound.mode, 'bound');
    assert.equal(bound.sessionId, existingId);

    const unbindRes = await fetch(`${apiUrl}/api/v1/assistant/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'unbind' }),
    });
    assert.equal(unbindRes.status, 200);
    const unbound = await unbindRes.json();
    assert.equal(unbound.mode, 'unbound');
    assert.equal(unbound.sessionId, null);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
