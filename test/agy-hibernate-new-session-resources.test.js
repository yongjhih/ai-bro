import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  extractAgyConversationIdFromArgs,
  hibernateAgySession,
  inspectAgyRuntimes,
  isAgyCliCommand,
  parseAgyLsofOutput,
  wakeAgySession,
} from '../src/adapters/agy/runtime.js';
import {
  buildNewSessionCommand,
  focusTerminalByTty,
  parseCmuxTree,
} from '../src/services/terminal-launcher.js';
import { extractSessionResources } from '../src/services/integrations.js';
import { resolveConfig } from '../src/config.js';
import { StateStore } from '../src/state/store.js';
import { createApp } from '../src/server/http.js';

test('inspectAgyRuntimes detects live agy PIDs from CLI args and read-only lsof brain dirs', async () => {
  const brainDir = '/Users/dev/.gemini/antigravity-cli/brain';
  const uuid1 = '1266b493-541b-45a8-b99c-b39c73fcc0a4';
  const uuid2 = 'ad59bfed-b785-4333-8917-de941d0e53f7';
  const subUuid = '97d4032e-23a3-4de8-97b0-121193ea8f59';

  assert.equal(isAgyCliCommand('agy -dangerously-skip-permissions'), true);
  assert.equal(isAgyCliCommand('/Users/dev/.local/bin/agy --conversation ' + uuid1), true);
  assert.equal(isAgyCliCommand('node agy-proxy.js'), false);
  assert.equal(extractAgyConversationIdFromArgs(`agy --conversation ${uuid1}`), uuid1);

  const mockRunner = async (bin) => {
    if (bin === 'ps') {
      return {
        stdout: [
          `2954 2572 ttys001 135552 agy --conversation ${uuid1} -dangerously-skip-permissions`,
          `29592 2497 ttys007 307200 agy -dangerously-skip-permissions`,
          `9999 1 ?? 12000 node /tmp/unrelated.js`,
        ].join('\n'),
      };
    }
    if (bin === 'lsof') {
      return {
        stdout: [
          'p2954',
          'fcwd',
          'n/Users/dev/works/project-a',
          'p29592',
          'fcwd',
          'n/Users/dev/works/project-b',
          'f13',
          `n${brainDir}/${uuid2}`,
          'f634',
          `n${brainDir}/${subUuid}`,
        ].join('\n'),
      };
    }
    return { stdout: '' };
  };

  const map = await inspectAgyRuntimes({
    brainDir,
    platform: 'darwin',
    runner: mockRunner,
    inspectIterm: async () => new Map(),
  });

  assert.equal(map.size, 2);
  const r1 = map.get(`agy:${uuid1}`);
  assert.equal(r1.pid, 2954);
  assert.equal(r1.cwd, '/Users/dev/works/project-a');
  assert.equal(r1.rssKb, 135552);
  assert.equal(r1.runtimeKind, 'background');

  const r2 = map.get(`agy:${uuid2}`);
  assert.equal(r2.pid, 29592);
  assert.equal(r2.cwd, '/Users/dev/works/project-b');
  assert.equal(r2.tty, '/dev/ttys007');
  assert.equal(r2.rssKb, 307200);
});

test('hibernateAgySession terminates PID, logs hibernation history, and wakeAgySession restores via terminal', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-agy-hib-'));
  const store = new StateStore(resolveConfig({ dataDir }));
  const uuid = 'ad59bfed-b785-4333-8917-de941d0e53f7';

  const signals = [];
  let alive = true;
  const killFn = (pid, sig) => {
    signals.push({ pid, sig });
    if (sig === 'SIGTERM') alive = false;
    if (sig === 0 && !alive) throw new Error('ESRCH');
  };

  const session = {
    id: `agy:${uuid}`,
    title: 'Refactor auth flow',
    projectName: 'payments-api',
    projectPath: '/Users/dev/works/payments-api',
    adapterId: 'agy',
    attention: 'idle',
    runtimeKind: 'background',
    runtime: {
      pid: 29592,
      tty: '/dev/ttys007',
      rssKb: 307200,
      cwd: '/Users/dev/works/payments-api',
      command: 'agy -dangerously-skip-permissions',
      iterm: null,
    },
  };

  const hibRes = await hibernateAgySession({ session, closeTerminal: true, store, killFn });
  assert.equal(hibRes.ok, true);
  assert.equal(hibRes.data.hibernated.closedTerminal, true);
  assert.equal(hibRes.data.hibernated.ramFreedMb, 300);
  assert.match(hibRes.data.hibernated.resumeCommand, /agy --conversation 'ad59bfed-b785-4333-8917-de941d0e53f7' --dangerously-skip-permissions/);
  assert.equal(signals[0].sig, 'SIGTERM');

  const history = store.listHibernationHistory();
  assert.equal(history.length, 1);
  assert.equal(history[0].adapterId, 'agy');

  const launchedCommands = [];
  const mockRunner = async (bin, args) => {
    launchedCommands.push({ bin, args });
    if (bin === 'pgrep') return { stdout: '2225\n' };
    return { stdout: 'NEW_TAB\n' };
  };

  const wakeRes = await wakeAgySession({
    session: { ...session, hibernated: hibRes.data.hibernated },
    store,
    runner: mockRunner,
  });
  assert.equal(wakeRes.ok, true);
  assert.equal(store.getSessionMeta(session.id).hibernated, null);
  assert.ok(launchedCommands.length >= 1);

  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('extractSessionResources auto-detects attachments, file links, PRs, GitHub/Jira issues, repos, and links without false positives', () => {
  const tmpProj = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-res-proj-'));
  fs.mkdirSync(path.join(tmpProj, '.git'), { recursive: true });
  fs.writeFileSync(
    path.join(tmpProj, '.git', 'config'),
    '[remote "origin"]\n\turl = https://github.com/acme/payments.git\n',
  );

  const messages = [
    {
      role: 'user',
      timestamp: '2027-01-02T01:00:00Z',
      text: [
        'Please check PR #42 and fixes #18, plus ticket PAY-109.',
        'Ignore UTF-8, SHA-256, HTTP-2, and GPT-4.',
        '[Attachment: /Users/dev/.ai-chat/uploads/abc-screen.png]',
        'Also inspect [notes.md](file:///Users/dev/works/payments/notes.md#L10-L20).',
      ].join('\n'),
    },
    {
      role: 'assistant',
      timestamp: '2027-01-02T01:01:00Z',
      text: [
        'Checked https://github.com/acme/payments/pull/42 and https://github.com/other/sdk/issues/9.',
        'See Jira https://acme.atlassian.net/browse/ENG-77 and repo https://github.com/other/sdk .',
        'Docs reference: https://docs.example.com/webhooks/v2.',
      ].join('\n'),
    },
  ];

  const res = extractSessionResources(messages, tmpProj, {
    jiraBaseUrl: 'https://acme.atlassian.net',
  });

  // Only explicit [Attachment: ...] items appear in attachments (not every file:// link!)
  assert.equal(res.attachments.length, 1);
  assert.equal(res.attachments[0].kind, 'image');
  assert.match(res.attachments[0].previewUrl, /^\/api\/attachments\/preview\?/);

  assert.equal(res.prs.length, 1);
  assert.equal(res.prs[0].number, 42);

  const issueKeys = res.issues.map((i) => i.key).sort();
  assert.deepEqual(issueKeys, ['ENG-77', 'PAY-109', 'acme/payments#18', 'other/sdk#9']);
  assert.equal(res.issues.find((i) => i.key === 'PAY-109')?.url, 'https://acme.atlassian.net/browse/PAY-109');

  const repoNames = res.repos.map((r) => r.repo).sort();
  assert.deepEqual(repoNames, ['acme/payments', 'other/sdk']);

  assert.equal(res.links.length, 1);
  assert.equal(res.links[0].url, 'https://docs.example.com/webhooks/v2');

  fs.rmSync(tmpProj, { recursive: true, force: true });
});

test('POST /api/sessions/new validates directory and launches requested adapter command', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-new-sess-'));
  const projDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-proj-'));
  const calls = [];

  const app = await createApp({
    dataDir,
    claudeDir: path.join(dataDir, 'empty-claude'),
    codexDir: path.join(dataDir, 'empty-codex'),
    agyBrainDir: path.join(dataDir, 'empty-agy'),
    opencodeDir: path.join(dataDir, 'empty-opencode'),
    port: 0,
    serveWeb: false,
    pollIntervalMs: 60_000,
    drainIntervalMs: 60_000,
    launchTerminal: async (opts) => {
      calls.push(opts);
      return { ok: true, launchedIn: 'cmux', command: opts.command };
    },
  });

  try {
    const { port } = await app.listen();
    assert.match(buildNewSessionCommand({ adapterId: 'agy', cwd: projDir, prompt: 'Fix bug' }), /agy -i 'Fix bug'/);
    assert.match(buildNewSessionCommand({ adapterId: 'claude-code', cwd: projDir, prompt: 'Hello' }), /claude 'Hello'/);

    const res = await fetch(`http://127.0.0.1:${port}/api/sessions/new`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectPath: projDir, adapterId: 'agy', prompt: 'Inspect logs' }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.launchedIn, 'cmux');
    assert.equal(calls.length, 1);
    assert.match(calls[0].command, /agy -i 'Inspect logs'/);

    const badRes = await fetch(`http://127.0.0.1:${port}/api/sessions/new`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectPath: '/nonexistent/dir/does-not-exist-xyz', adapterId: 'claude-code' }),
    });
    assert.equal(badRes.status, 400);

    // Attachment preview endpoint: allows uploaded files & rejects unauthorized arbitrary paths with 403
    const uploadedText = path.join(dataDir, 'uploads', 'sample.ts');
    fs.mkdirSync(path.dirname(uploadedText), { recursive: true });
    fs.writeFileSync(uploadedText, 'export const hello = "world";\n', 'utf8');

    const okPrev = await fetch(
      `http://127.0.0.1:${port}/api/attachments/preview?path=${encodeURIComponent(uploadedText)}&format=json`,
    );
    assert.equal(okPrev.status, 200);
    const prevJson = await okPrev.json();
    assert.equal(prevJson.kind, 'text');
    assert.match(prevJson.content, /export const hello/);

    const blockedPrev = await fetch(
      `http://127.0.0.1:${port}/api/attachments/preview?path=${encodeURIComponent('/etc/hosts')}&format=json`,
    );
    assert.equal(blockedPrev.status, 403);
  } finally {
    await app.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(projDir, { recursive: true, force: true });
  }
});

test('parseCmuxTree and focusTerminalByTty jump directly to exact cmux workspace and surface by TTY', async () => {
  const sampleTree = [
    'window window:1 [current] ◀ active',
    '├── workspace workspace:11 "agy"',
    '│   └── pane pane:12 [focused]',
    '│       ├── surface surface:13 [terminal] "agy" tty=ttys003',
    '│       └── surface surface:40 [terminal] "~/works/payments" tty=ttys007',
  ].join('\n');

  const map = parseCmuxTree(sampleTree);
  assert.deepEqual(map.get('ttys007'), {
    windowRef: 'window:1',
    workspaceRef: 'workspace:11',
    paneRef: 'pane:12',
    surfaceRef: 'surface:40',
  });

  const invoked = [];
  const res = await focusTerminalByTty({
    tty: '/dev/ttys007',
    platform: 'darwin',
    runner: async (bin, args) => {
      invoked.push([path.basename(bin), ...args]);
      if (bin === 'pgrep') return { stdout: '2225\n' };
      if (args[0] === 'tree') return { stdout: sampleTree };
      return { stdout: 'OK\n' };
    },
  });
  assert.equal(res.ok, true);
  assert.equal(res.data.focused, 'cmux');
  assert.equal(res.data.surfaceRef, 'surface:40');
  assert.ok(invoked.some((cmd) => cmd[1] === 'select-workspace' && cmd.includes('workspace:11')));
  assert.ok(invoked.some((cmd) => cmd[1] === 'focus-panel' && cmd.includes('surface:40')));
});
