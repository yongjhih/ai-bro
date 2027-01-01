import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server/http.js';
import { runCli } from '../src/cli/index.js';

function createFixtureWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-srv-'));
  const claudeDir = path.join(root, 'claude');
  const dataDir = path.join(root, 'data');
  const projDir = path.join(claudeDir, 'projects', '-Users-dev-alpha');
  fs.mkdirSync(projDir, { recursive: true });
  fs.mkdirSync(path.join(claudeDir, 'sessions'), { recursive: true });

  const sid = '22222222-2222-2222-2222-222222222222';
  fs.writeFileSync(
    path.join(projDir, `${sid}.jsonl`),
    [
      JSON.stringify({
        type: 'user',
        uuid: 'u1',
        sessionId: sid,
        cwd: '/Users/dev/alpha',
        gitBranch: 'main',
        timestamp: '2027-01-01T12:00:00.000Z',
        message: { role: 'user', content: 'Deploy database migration for billing' },
      }),
      JSON.stringify({
        type: 'assistant',
        uuid: 'a1',
        parentUuid: 'u1',
        sessionId: sid,
        cwd: '/Users/dev/alpha',
        timestamp: '2027-01-01T12:00:05.000Z',
        message: {
          role: 'assistant',
          model: 'claude-opus-4-5',
          usage: { input_tokens: 500, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
          content: [{ type: 'text', text: 'Should I run the migration on staging first?' }],
        },
      }),
    ].join('\n') + '\n',
    'utf8',
  );

  return { root, claudeDir, dataDir, sid };
}

test('HTTP API serves tree, session detail, mutations, search, timeline, usage, and todos', async () => {
  const { root, claudeDir, dataDir, sid } = createFixtureWorkspace();
  const app = await createApp({ dataDir, claudeDir, port: 0, pollIntervalMs: 0, adapters: ['claude-code'] });
  const { host, port } = await app.listen();
  const base = `http://${host}:${port}`;

  try {
    const health = await (await fetch(`${base}/api/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.progress.total, 1);

    const tree = await (await fetch(`${base}/api/tree`)).json();
    assert.equal(tree.projects.length, 1);
    assert.equal(tree.projects[0].name, 'alpha');

    // Rename, save draft, override attention, mark read
    const patchRes = await fetch(`${base}/api/sessions/${sid}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Billing Migration',
        draft: 'Yes, run staging first',
        unread: false,
        attentionOverride: 'needs_input',
        pinned: true,
      }),
    });
    assert.equal(patchRes.status, 200);

    const detail = await (await fetch(`${base}/api/sessions/${sid}`)).json();
    assert.equal(detail.title, 'Billing Migration');
    assert.equal(detail.draft, 'Yes, run staging first');
    assert.equal(detail.unread, false);
    assert.equal(detail.attention, 'needs_input');
    assert.equal(detail.pinned, true);

    // Search single & global
    const searchRes = await (await fetch(`${base}/api/search?q=staging`)).json();
    assert.ok(searchRes.total >= 1);
    assert.equal(searchRes.results[0].sessionId, sid);

    // Timeline & usage
    const timeline = await (await fetch(`${base}/api/timeline?sessionId=${sid}`)).json();
    assert.equal(timeline.scope, 'session');
    assert.ok(timeline.events.length >= 1);

    const usage = await (await fetch(`${base}/api/usage`)).json();
    assert.equal(usage.scope, 'global');
    assert.equal(usage.totals.inputTokens, 500);
    assert.ok(usage.totals.costUSD > 0);

    // Todos CRUD
    const createdTodo = await (
      await fetch(`${base}/api/todos`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Verify staging DB backup',
          projectId: '/Users/dev/alpha',
          links: [{ type: 'jira', key: 'OPS-42', url: 'https://jira.example/OPS-42' }],
        }),
      })
    ).json();
    assert.equal(createdTodo.todo.title, 'Verify staging DB backup');

    const treeWithTodo = await (await fetch(`${base}/api/tree`)).json();
    assert.equal(treeWithTodo.projects[0].todos.length, 1);

    const delRes = await fetch(`${base}/api/todos/${createdTodo.todo.id}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
  } finally {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('CLI commands work end-to-end with zero runtime dependencies', async () => {
  const { root, claudeDir, dataDir, sid } = createFixtureWorkspace();
  const makeIo = () => {
    let out = '';
    let err = '';
    return {
      stdout: { write: (s) => (out += s) },
      stderr: { write: (s) => (err += s) },
      get out() {
        return out;
      },
      get err() {
        return err;
      },
    };
  };

  try {
    const common = ['--data-dir', dataDir, '--claude-dir', claudeDir];

    const ioList = makeIo();
    assert.equal(await runCli(['list', '--json', ...common], ioList), 0);
    const parsedList = JSON.parse(ioList.out);
    assert.equal(parsedList.length, 1);
    assert.equal(parsedList[0].id, sid);

    const ioRename = makeIo();
    assert.equal(await runCli(['rename', sid, 'CLI Renamed', ...common], ioRename), 0);
    assert.match(ioRename.out, /CLI Renamed/);

    const ioSearch = makeIo();
    assert.equal(await runCli(['search', 'migration', '--json', ...common], ioSearch), 0);
    assert.ok(JSON.parse(ioSearch.out).total >= 1);

    const ioTodo = makeIo();
    assert.equal(await runCli(['todo', 'add', 'Check logs', ...common], ioTodo), 0);
    assert.match(ioTodo.out, /Check logs/);

    const ioUsage = makeIo();
    assert.equal(await runCli(['usage', '--json', ...common], ioUsage), 0);
    assert.equal(JSON.parse(ioUsage.out).totals.inputTokens, 500);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('detached daemon starts, reports healthy status, and stops cleanly', async () => {
  const { root, claudeDir, dataDir } = createFixtureWorkspace();
  const port = String(41000 + Math.floor(Math.random() * 5000));
  const common = ['--data-dir', dataDir, '--claude-dir', claudeDir, '--port', port];
  const makeIo = () => {
    let out = '';
    let err = '';
    return {
      stdout: { write: (s) => (out += s) },
      stderr: { write: (s) => (err += s) },
      get out() {
        return out;
      },
      get err() {
        return err;
      },
    };
  };

  try {
    const startIo = makeIo();
    assert.equal(await runCli(['serve', '--daemon', ...common], startIo), 0);
    assert.match(startIo.out, /Started ai-chat serve/);

    const statusIo = makeIo();
    assert.equal(await runCli(['serve', '--status', '--json', ...common], statusIo), 0);
    const st = JSON.parse(statusIo.out);
    assert.equal(st.running, true);
    assert.ok(st.pid > 0);

    const stopIo = makeIo();
    assert.equal(await runCli(['serve', '--stop', ...common], stopIo), 0);
    assert.match(stopIo.out, /Stopped ai-chat serve/);

    const afterIo = makeIo();
    assert.equal(await runCli(['serve', '--status', ...common], afterIo), 1);
  } finally {
    await runCli(['serve', '--stop', ...common], makeIo()).catch(() => {});
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('serve supports --no-web (api-only with built-in /authorize) and split --web-port proxy', async () => {
  const { root, claudeDir, dataDir } = createFixtureWorkspace();
  const fakeWebDist = path.join(root, 'fake-web-dist');
  fs.mkdirSync(fakeWebDist, { recursive: true });
  fs.writeFileSync(path.join(fakeWebDist, 'index.html'), '<!doctype html><html><body>FAKE_WEBAPP</body></html>', 'utf8');

  // 1. API-only mode (--no-web)
  const apiOnly = await createApp({
    dataDir,
    claudeDir,
    port: 0,
    serveWeb: false,
    webDistDir: fakeWebDist,
    pollIntervalMs: 0,
    adapters: ['claude-code'],
  });
  const addr1 = await apiOnly.listen();
  try {
    assert.equal(addr1.webUrl, null);
    const rootJson = await (await fetch(`${addr1.apiUrl}/`)).json();
    assert.equal(rootJson.mode, 'api-only');
    const health = await (await fetch(`${addr1.apiUrl}/api/health`)).json();
    assert.equal(health.mode, 'api-only');
    assert.equal(health.serveWeb, false);

    // /authorize STILL works in --no-web mode so GitHub Pages /app auto-popup works!
    const authHtml = await (
      await fetch(`${addr1.apiUrl}/authorize?origin=https%3A%2F%2Fyongjhih.github.io&code=123456`)
    ).text();
    assert.match(authHtml, /123456/);
    assert.match(authHtml, /https:\/\/yongjhih\.github\.io/);
  } finally {
    await apiOnly.close();
  }

  // 2. Split-port mode (--port + --web-port)
  const splitApp = await createApp({
    dataDir,
    claudeDir,
    port: 0,
    webPort: 0,
    serveWeb: true,
    webDistDir: fakeWebDist,
    pollIntervalMs: 0,
    adapters: ['claude-code'],
  });
  const addr2 = await splitApp.listen();
  try {
    assert.ok(addr2.webPort && addr2.webPort !== addr2.port);
    const webHtml = await (await fetch(`${addr2.webUrl}/`)).text();
    assert.match(webHtml, /FAKE_WEBAPP/);
    // Proxied API request via webPort hits API server cleanly
    const proxiedHealth = await (await fetch(`${addr2.webUrl}/api/health`)).json();
    assert.equal(proxiedHealth.ok, true);
    assert.equal(proxiedHealth.mode, 'split');
    assert.equal(proxiedHealth.webUrl, addr2.webUrl);
  } finally {
    await splitApp.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
