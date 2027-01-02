import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BaseAdapter } from '../src/adapters/interface.js';
import { AdapterRegistry } from '../src/adapters/registry.js';
import { GenericCliAdapter } from '../src/adapters/generic-cli.js';
import { createApp } from '../src/server/http.js';

class MockControllableAdapter extends BaseAdapter {
  constructor() {
    super('mock-agent', 'Mock Agent');
    this.attention = 'running';
    this.delivered = [];
    this.sessions = [
      {
        id: 'mock-sess-1',
        adapterId: 'mock-agent',
        filePath: '/tmp/mock-sess-1.jsonl',
        projectId: '/tmp/mock-proj',
        projectPath: '/tmp/mock-proj',
        projectName: 'mock-proj',
        gitBranch: 'main',
        defaultTitle: 'Mock Session',
        lastPreview: 'Working...',
        startedAt: '2027-01-02T00:00:00.000Z',
        lastActivityAt: '2027-01-02T00:01:00.000Z',
        model: 'mock-1',
        permissionMode: 'default',
        usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
      },
    ];
  }

  async listSessionFiles() {
    return this.sessions.map((s) => ({
      adapterId: this.id,
      sessionId: s.id,
      filePath: s.filePath,
      mtimeMs: Date.now(),
      size: 100,
    }));
  }

  async readSessionSummary(d) {
    return this.sessions.find((s) => s.id === d.sessionId) || null;
  }

  async readSessionDetail(d) {
    const summary = await this.readSessionSummary(d);
    return summary
      ? { summary, messages: [], usage: summary.usage, timeline: [], pendingPrompt: null, model: summary.model }
      : null;
  }

  classifyState() {
    return { attention: this.attention, pendingPrompt: null, reason: this.attention };
  }

  async deliverMessage(_session, item) {
    this.delivered.push(item.text);
    return { ok: true, status: 'delivered' };
  }
}

test('Paused/editing queued message detaches from drain queue so it never sends early and does not block messages behind it', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-queue-pause-'));
  const mock = new MockControllableAdapter();
  const registry = new AdapterRegistry().register(mock);

  const app = await createApp({
    dataDir: path.join(root, 'data'),
    registry,
    port: 0,
    serveWeb: false,
    pollIntervalMs: 0,
    drainIntervalMs: 0,
  });

  try {
    await app.index.scan({ progressive: false });
    const info = await app.listen();
    const base = info.apiUrl;

    // 1. Session is busy -> queue item A and item B
    const resA = await fetch(`${base}/api/sessions/mock-sess-1/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'First draft A' }),
    });
    const bodyA = await resA.json();
    assert.equal(bodyA.item.delivery, 'queued');

    const resB = await fetch(`${base}/api/sessions/mock-sess-1/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Second message B' }),
    });
    const bodyB = await resB.json();
    assert.equal(bodyB.item.delivery, 'queued');

    // 2. User opens Edit on item A -> PATCH paused: true, pausedReason: 'editing'
    const pauseRes = await fetch(`${base}/api/queue/${encodeURIComponent(bodyA.item.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paused: true, pausedReason: 'editing' }),
    });
    assert.equal(pauseRes.status, 200);
    const pauseBody = await pauseRes.json();
    assert.equal(pauseBody.item.paused, true);
    assert.equal(pauseBody.item.pausedReason, 'editing');

    // 3. Session becomes idle -> drainAll() must skip paused A and deliver B cleanly!
    mock.attention = 'idle';
    await app.index.scan({ progressive: false });
    await app.deliveryQueue.drainAll();

    assert.deepEqual(mock.delivered, ['Second message B']);
    const liveA = app.store.listQueue('mock-sess-1').find((q) => q.id === bodyA.item.id);
    assert.equal(liveA.delivery, 'queued');
    assert.equal(liveA.paused, true);

    // Direct _dispatchItem also refuses to dispatch a paused item
    const detail = await app.index.getSessionDetail('mock-sess-1');
    await app.deliveryQueue._dispatchItem(detail, liveA);
    assert.deepEqual(mock.delivered, ['Second message B']);

    // 4. User saves edited item A with paused: false -> automatically re-joins & delivers updated text!
    const saveRes = await fetch(`${base}/api/queue/${encodeURIComponent(bodyA.item.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Revised message A', paused: false }),
    });
    assert.equal(saveRes.status, 200);

    // Wait briefly for async drain triggered by unpause
    for (let i = 0; i < 20 && mock.delivered.length < 2; i++) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.deepEqual(mock.delivered, ['Second message B', 'Revised message A']);
  } finally {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Pluggable adapters: built-in Grok CLI, drop-in JSON (~/.ai-chat/adapters/*.json), and ESM plugins (~/.ai-chat/plugins/*.mjs)', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-plugins-'));
  const dataDir = path.join(root, 'data');
  const grokDir = path.join(root, 'grok-sessions');
  const aiderDir = path.join(root, 'aider-sessions');
  const projectDir = path.join(root, 'sample-repo');
  const adaptersDir = path.join(dataDir, 'adapters');
  const pluginsDir = path.join(dataDir, 'plugins');

  fs.mkdirSync(grokDir, { recursive: true });
  fs.mkdirSync(aiderDir, { recursive: true });
  fs.mkdirSync(projectDir, { recursive: true });
  fs.mkdirSync(adaptersDir, { recursive: true });
  fs.mkdirSync(pluginsDir, { recursive: true });

  // 1. Seed a synthetic read-only Grok CLI transcript
  fs.writeFileSync(
    path.join(grokDir, 'grok-001.jsonl'),
    [
      { role: 'user', cwd: projectDir, model: 'grok-4', timestamp: '2027-01-02T01:00:00.000Z', content: 'Audit payment webhooks' },
      { role: 'assistant', cwd: projectDir, model: 'grok-4', timestamp: '2027-01-02T01:01:00.000Z', content: 'Checked HMAC verification and replay protection.' },
    ]
      .map((l) => JSON.stringify(l))
      .join('\n') + '\n',
  );

  // 2. Drop-in declarative JSON adapter (`~/.ai-chat/adapters/aider.json`)
  fs.writeFileSync(
    path.join(adaptersDir, 'aider.json'),
    JSON.stringify(
      {
        id: 'aider',
        displayName: 'Aider CLI',
        cliBinary: 'aider',
        transcriptsDir: aiderDir,
        modelFlag: '--model',
        terminalArgs: ['--message', '{prompt}'],
        headlessArgs: ['--yes', '--message', '{prompt}'],
        models: [{ value: 'deepseek-r1', label: 'DeepSeek R1' }],
      },
      null,
      2,
    ),
  );
  fs.writeFileSync(
    path.join(aiderDir, 'aider-001.json'),
    JSON.stringify({
      cwd: projectDir,
      model: 'deepseek-r1',
      messages: [
        { role: 'user', timestamp: '2027-01-02T02:00:00.000Z', content: 'Refactor auth middleware' },
        { role: 'assistant', timestamp: '2027-01-02T02:01:00.000Z', content: 'Extracted verifyJwt helper.' },
      ],
    }),
  );

  // 3. Drop-in ESM plugin (`~/.ai-chat/plugins/custom-bot.mjs`) + a broken plugin to verify fault isolation
  fs.writeFileSync(
    path.join(pluginsDir, 'custom-bot.mjs'),
    `export function createAdapter({ GenericCliAdapter }) {
      return new GenericCliAdapter({
        id: 'my-bot',
        displayName: 'My Custom Bot',
        cliBinary: 'my-bot',
        models: [{ value: 'my-bot-v2', label: 'My Bot v2' }],
      });
    }\n`,
  );
  fs.writeFileSync(path.join(pluginsDir, 'broken.mjs'), 'export default function() { throw new Error("boom"); }\n');

  const launchedCommands = [];
  const app = await createApp({
    dataDir,
    claudeDir: path.join(root, 'claude'),
    codexDir: path.join(root, 'codex'),
    agyDir: path.join(root, 'agy'),
    opencodeDir: path.join(root, 'opencode'),
    grokDir,
    port: 0,
    serveWeb: false,
    pollIntervalMs: 0,
    drainIntervalMs: 0,
    launchTerminal: async ({ command }) => {
      launchedCommands.push(command);
      return { ok: true, launchedIn: 'mock-terminal', command };
    },
  });

  try {
    await app.index.scan({ progressive: false });
    const info = await app.listen();
    const base = info.apiUrl;

    // GET /api/adapters exposes built-in Grok + JSON Aider + ESM plugin my-bot + records broken plugin error safely
    const adaptersRes = await fetch(`${base}/api/adapters`);
    assert.equal(adaptersRes.status, 200);
    const adaptersBody = await adaptersRes.json();
    const ids = adaptersBody.adapters.map((a) => a.id);
    assert.ok(ids.includes('grok'), 'built-in grok adapter registered');
    assert.ok(ids.includes('aider'), 'JSON declarative aider adapter loaded');
    assert.ok(ids.includes('my-bot'), 'ESM plugin adapter loaded');
    assert.equal(adaptersBody.adapters.find((a) => a.id === 'aider').source, 'json');
    assert.equal(adaptersBody.adapters.find((a) => a.id === 'my-bot').source, 'plugin');
    assert.equal(adaptersBody.errors.length, 1);

    // Discovered sessions include both Grok and JSON Aider transcripts
    const sessions = app.index.listSessions();
    assert.ok(sessions.some((s) => s.id === 'grok:grok-001' && s.adapterId === 'grok'));
    assert.ok(sessions.some((s) => s.id === 'aider:aider-001' && s.adapterId === 'aider'));

    // POST /api/sessions/new accepts 'grok' AND 'aider' dynamically without core hardcoding!
    const newGrokRes = await fetch(`${base}/api/sessions/new`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        adapterId: 'grok',
        projectPath: projectDir,
        model: 'grok-4',
        prompt: 'Inspect TLS handshake',
        mode: 'terminal',
      }),
    });
    assert.equal(newGrokRes.status, 200);
    const newGrokBody = await newGrokRes.json();
    assert.equal(newGrokBody.adapterId, 'grok');
    assert.match(newGrokBody.command, /grok --model 'grok-4' 'Inspect TLS handshake'/);

    const newAiderRes = await fetch(`${base}/api/sessions/new`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        adapterId: 'aider',
        projectPath: projectDir,
        model: 'deepseek-r1',
        prompt: 'Add unit tests',
        mode: 'terminal',
      }),
    });
    assert.equal(newAiderRes.status, 200);
    const newAiderBody = await newAiderRes.json();
    assert.equal(newAiderBody.adapterId, 'aider');
    assert.match(newAiderBody.command, /aider --model 'deepseek-r1' '--message' 'Add unit tests'/);

    // PATCH /api/settings accepts any registered adapter as defaultAdapter
    const settingsRes = await fetch(`${base}/api/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ defaultAdapter: 'grok' }),
    });
    assert.equal(settingsRes.status, 200);
    const settingsBody = await settingsRes.json();
    assert.equal(settingsBody.settings.defaultAdapter, 'grok');

    // GenericCliAdapter headless spawn builds safe argv array
    const grokAdapter = app.registry.get('grok');
    assert.ok(grokAdapter instanceof GenericCliAdapter);
    const spawnSpec = grokAdapter.buildHeadlessSpawn({
      cwd: projectDir,
      prompt: 'Check status',
      model: 'grok-4',
    });
    assert.equal(spawnSpec.bin, 'grok');
    assert.deepEqual(spawnSpec.args, ['--model', 'grok-4', '-p', 'Check status']);
  } finally {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
