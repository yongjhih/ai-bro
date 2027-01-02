import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server/http.js';
import { AiChatClient, AiChatError } from '../sdk/ai-chat-client.js';
import { runCli } from '../src/cli/index.js';

test('Phase 1: /api/v1/* contract, /openapi.json, /api/v1/capabilities, and standalone AiChatClient SDK', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-phase1-'));
  const customWebDir = path.join(root, 'my-custom-ui');
  fs.mkdirSync(customWebDir, { recursive: true });
  fs.writeFileSync(
    path.join(customWebDir, 'index.html'),
    '<!doctype html><html><body><h1>Custom Third-Party UI</h1></body></html>',
    'utf8',
  );

  const app = await createApp({
    dataDir: path.join(root, 'data'),
    claudeDir: path.join(root, 'claude'),
    codexDir: path.join(root, 'codex'),
    agyDir: path.join(root, 'agy'),
    opencodeDir: path.join(root, 'opencode'),
    grokDir: path.join(root, 'grok'),
    webDir: customWebDir,
    port: 0,
    pollIntervalMs: 0,
    drainIntervalMs: 0,
  });

  try {
    await app.index.scan({ progressive: false });
    const info = await app.listen();
    const client = new AiChatClient({ baseUrl: info.apiUrl });

    // 1. Custom --web-dir serves third-party Web UI directly
    const htmlRes = await fetch(`${info.apiUrl}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /Custom Third-Party UI/);

    // 2. /api/v1/openapi.json & /openapi.json return valid OpenAPI 3.1.0 spec
    const spec = await client.openapi();
    assert.equal(spec.openapi, '3.1.0');
    assert.ok(spec.paths['/api/v1/sessions']);
    assert.ok(spec.paths['/api/v1/events']);
    assert.ok(spec.paths['/api/v1/adapters']);
    assert.ok(spec.components.schemas.SseEventEnvelope);

    const rootSpecRes = await fetch(`${info.apiUrl}/openapi.json`);
    assert.equal(rootSpecRes.status, 200);
    assert.equal((await rootSpecRes.json()).openapi, '3.1.0');

    // 3. /api/v1/capabilities reports version, customWebDir, adapters & v1 header
    const rawCapRes = await fetch(`${info.apiUrl}/api/v1/capabilities`);
    assert.equal(rawCapRes.headers.get('x-ai-chat-api-version'), 'v1');
    const caps = await client.capabilities();
    assert.equal(caps.apiVersion, 'v1');
    assert.equal(caps.customWebDir, true);
    assert.equal(caps.transports.sseLastEventId, true);
    assert.ok(caps.adapters.some((a) => a.id === 'grok'));

    // 4. Full SDK CRUD over /api/v1/* (todos, settings, error typing)
    const added = await client.addTodo({ title: 'Build custom Raycast client' });
    assert.equal(added.todo.title, 'Build custom Raycast client');
    const listed = await client.listTodos();
    assert.equal(listed.todos.length, 1);

    await assert.rejects(
      () => client.getSession('does-not-exist'),
      (err) => err instanceof AiChatError && err.status === 404,
    );

    // 5. /api/v1/events emits unified v1 SSE envelopes AND supports Last-Event-ID replay
    const received = [];
    const unsubscribe = client.subscribe((ev) => {
      received.push(ev);
    });

    // Wait for `connected` envelope
    for (let i = 0; i < 40 && received.length < 1; i++) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(received[0].type, 'connected');
    assert.equal(received[0].version, '1');
    const connectedId = Number(received[0].id);
    assert.ok(Number.isFinite(connectedId) && connectedId >= 1);

    // Trigger a todo update while subscribed
    await client.addTodo({ title: 'Trigger live SSE event' });
    for (let i = 0; i < 40 && !received.some((e) => e.type === 'todo.updated'); i++) {
      await new Promise((r) => setTimeout(r, 25));
    }
    const todoEv = received.find((e) => e.type === 'todo.updated');
    assert.ok(todoEv);
    assert.equal(todoEv.version, '1');
    assert.ok(todoEv.ts);
    assert.equal(todoEv.payload.todo.title, 'Trigger live SSE event');
    unsubscribe();

    // Reconnect with Last-Event-ID = connectedId -> must replay the missed `todo.updated` event!
    const replayed = [];
    const unsubReplay = client.subscribe(
      (ev) => {
        replayed.push(ev);
      },
      { lastEventId: connectedId },
    );
    for (let i = 0; i < 40 && !replayed.some((e) => e.type === 'todo.updated'); i++) {
      await new Promise((r) => setTimeout(r, 25));
    }
    unsubReplay();
    assert.ok(
      replayed.some((e) => e.type === 'todo.updated' && e.payload?.todo?.title === 'Trigger live SSE event'),
      'Last-Event-ID replay must redeliver missed events',
    );
  } finally {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Phase 1 CLI: --web-dir validates directory existence cleanly', async () => {
  let stderr = '';
  const code = await runCli(['serve', '--web-dir', '/nonexistent-ai-chat-web-dir-12345'], {
    stdout: { write() {} },
    stderr: { write(s) { stderr += s; } },
  });
  assert.equal(code, 1);
  assert.match(stderr, /Custom --web-dir does not exist/);
});
