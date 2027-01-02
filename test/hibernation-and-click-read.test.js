import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server/http.js';
import { resolveConfig } from '../src/config.js';
import { hibernateClaudeSession, wakeClaudeSession } from '../src/adapters/claude-code/delivery.js';
import { StateStore } from '../src/state/store.js';

test('Opening a session via API never auto-reads, and new replies re-mark it unread until clicked', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-pr16-read-'));
  const claudeDir = path.join(root, 'claude');
  const dataDir = path.join(root, 'data');
  const projDir = path.join(claudeDir, 'projects', '-Users-dev-readtest');
  fs.mkdirSync(projDir, { recursive: true });
  fs.mkdirSync(path.join(claudeDir, 'sessions'), { recursive: true });

  const sid = '66666666-6666-6666-6666-666666666666';
  const jsonlPath = path.join(projDir, `${sid}.jsonl`);
  const t1 = '2026-01-01T10:00:00.000Z';
  const t2 = '2026-01-01T10:01:00.000Z';
  fs.writeFileSync(
    jsonlPath,
    [
      JSON.stringify({
        type: 'user',
        uuid: 'u1',
        sessionId: sid,
        cwd: '/Users/dev/readtest',
        timestamp: t1,
        message: { role: 'user', content: 'Run tests' },
      }),
      JSON.stringify({
        type: 'assistant',
        uuid: 'a1',
        parentUuid: 'u1',
        sessionId: sid,
        cwd: '/Users/dev/readtest',
        timestamp: t2,
        isApiErrorMessage: true,
        message: { role: 'assistant', content: [{ type: 'text', text: 'Failed on step 1' }] },
      }),
    ].join('\n') + '\n',
  );

  const app = await createApp({
    dataDir,
    claudeDir,
    port: 0,
    pollIntervalMs: 0,
    adapters: ['claude-code'],
  });
  const { host, port } = await app.listen();
  const base = `http://${host}:${port}`;

  try {
    // 1. Merely viewing/opening the session via GET MUST NOT mark it read
    const initialDetail = await (await fetch(`${base}/api/sessions/${sid}`)).json();
    assert.equal(initialDetail.unread, true);

    const secondGet = await (await fetch(`${base}/api/sessions/${sid}`)).json();
    assert.equal(secondGet.unread, true);

    // 2. Explicit click marks it read (clears unreadOverride and records lastReadAt)
    const patchRes = await fetch(`${base}/api/sessions/${sid}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ unread: false }),
    });
    assert.equal(patchRes.status, 200);

    const afterClick = await (await fetch(`${base}/api/sessions/${sid}`)).json();
    assert.equal(afterClick.unread, false);

    // 3. A newer AI reply arrives while the session is still open -> MUST flip back to unread!
    const t3 = new Date(Date.now() + 60_000).toISOString();
    fs.appendFileSync(
      jsonlPath,
      JSON.stringify({
        type: 'assistant',
        uuid: 'a2',
        parentUuid: 'a1',
        sessionId: sid,
        cwd: '/Users/dev/readtest',
        timestamp: t3,
        message: { role: 'assistant', content: [{ type: 'text', text: 'Fixed and all green!' }] },
      }) + '\n',
    );
    await app.index.scan({ progressive: false });

    const afterNewMsg = await (await fetch(`${base}/api/sessions/${sid}`)).json();
    assert.equal(afterNewMsg.unread, true);

    // 4. Typing/editing a draft in the composer marks the session as read!
    const draftPatchRes = await fetch(`${base}/api/sessions/${sid}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draft: 'Thanks, checking now...' }),
    });
    assert.equal(draftPatchRes.status, 200);
    const afterDraftEdit = await (await fetch(`${base}/api/sessions/${sid}`)).json();
    assert.equal(afterDraftEdit.unread, false);

    // 5. Another assistant reply flips it back to unread
    const t4 = new Date(Date.now() + 120_000).toISOString();
    fs.appendFileSync(
      jsonlPath,
      JSON.stringify({
        type: 'assistant',
        uuid: 'a3',
        parentUuid: 'a2',
        sessionId: sid,
        cwd: '/Users/dev/readtest',
        timestamp: t4,
        message: { role: 'assistant', content: [{ type: 'text', text: 'Ready to deploy?' }] },
      }) + '\n',
    );
    await app.index.scan({ progressive: false });
    const afterSecondReply = await (await fetch(`${base}/api/sessions/${sid}`)).json();
    assert.equal(afterSecondReply.unread, true);

    // 6. Sending a new message via POST /api/sessions/:id/messages marks the session read
    await fetch(`${base}/api/sessions/${sid}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Yes, deploy now!' }),
    });
    const afterSend = await (await fetch(`${base}/api/sessions/${sid}`)).json();
    assert.equal(afterSend.unread, false);

    // 7. When the user's own outbound message lands in the transcript later, it MUST stay read!
    const t5 = new Date(Date.now() + 180_000).toISOString();
    fs.appendFileSync(
      jsonlPath,
      JSON.stringify({
        type: 'user',
        uuid: 'u2',
        parentUuid: 'a3',
        sessionId: sid,
        cwd: '/Users/dev/readtest',
        timestamp: t5,
        message: { role: 'user', content: 'Yes, deploy now!' },
      }) + '\n',
    );
    await app.index.scan({ progressive: false });
    const afterUserTranscript = await (await fetch(`${base}/api/sessions/${sid}`)).json();
    assert.equal(afterUserTranscript.unread, false);

    // 8. When the assistant replies after the user's message, it becomes unread again
    const t6 = new Date(Date.now() + 240_000).toISOString();
    fs.appendFileSync(
      jsonlPath,
      JSON.stringify({
        type: 'assistant',
        uuid: 'a4',
        parentUuid: 'u2',
        sessionId: sid,
        cwd: '/Users/dev/readtest',
        timestamp: t6,
        message: { role: 'assistant', content: [{ type: 'text', text: 'Deployed!' }] },
      }) + '\n',
    );
    await app.index.scan({ progressive: false });
    const afterFinalReply = await (await fetch(`${base}/api/sessions/${sid}`)).json();
    assert.equal(afterFinalReply.unread, true);
  } finally {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Hibernate saves resumeCommand for guaranteed recovery and wake restores cleanly', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-pr16-hib-'));
  const dataDir = path.join(root, 'data');
  const store = new StateStore(resolveConfig({ dataDir }));

  let screenCall = 0;
  let closedId = null;
  const session = {
    id: '77777777-7777-7777-7777-777777777777',
    title: 'Idle terminal session',
    projectName: 'demo-proj',
    projectPath: '/tmp/demo-proj',
    adapterId: 'claude-code',
    attention: 'idle',
    runtimeKind: 'iterm',
    runtime: {
      pid: 99999,
      tty: '/dev/ttys099',
      iterm: { windowId: 'win-42', tabIndex: 2, itermSessionId: 'iterm-sess-42' },
    },
  };

  try {
    const hibRes = await hibernateClaudeSession({
      session,
      store,
      closeTerminal: true,
      exitPollDelayMs: 5,
      readScreen: async () => {
        screenCall += 1;
        return screenCall === 1 ? 'Claude Code v1\n> ' : 'user@mac demo-proj % ';
      },
      writeText: async () => true,
      closeIterm: async (id) => {
        closedId = id;
        return true;
      },
    });

    assert.equal(hibRes.ok, true);
    assert.equal(closedId, 'iterm-sess-42');
    assert.equal(hibRes.data.hibernated.closedTerminal, true);
    assert.match(hibRes.data.hibernated.resumeCommand, /claude --resume '77777777-7777-7777-7777-777777777777'/);
    assert.equal(hibRes.data.historyEntry.resumeCommand, hibRes.data.hibernated.resumeCommand);

    const wakeRes = await wakeClaudeSession({
      session: { ...session, hibernated: hibRes.data.hibernated },
      store,
      runner: async () => ({ stdout: 'ORIGINAL_WINDOW\n' }),
    });
    assert.equal(wakeRes.ok, true);
    assert.equal(wakeRes.data.resumeCommand, hibRes.data.hibernated.resumeCommand);
    const history = store.listHibernationHistory();
    assert.ok(history[0].wokenAt);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('SessionIndex._computeLiveActivity builds grouped CLI-style actions, thought, and checklist steps', async () => {
  const { SessionIndex } = await import('../src/services/session-index.js');
  const dummyIndex = Object.create(SessionIndex.prototype);
  const messages = [
    { role: 'user', text: 'Ship feature', blocks: [{ type: 'text', text: 'Ship feature' }] },
    {
      role: 'assistant',
      text: '',
      blocks: [
        { type: 'thinking', text: 'Inspecting App.tsx and store.js first' },
        { type: 'tool_use', name: 'read_file', input: { Path: '/repo/web/src/App.tsx' } },
        { type: 'tool_use', name: 'read_file', input: { Path: '/repo/src/state/store.js' } },
        {
          type: 'tool_use',
          name: 'update_steps',
          input: {
            steps: [
              { title: 'Read files', status: 'done' },
              { title: 'Run tests', status: 'in_progress' },
            ],
          },
        },
        { type: 'tool_use', name: 'run_command', input: { CommandLine: 'npm test', toolSummary: 'Run unit tests' } },
      ],
    },
  ];
  const live = dummyIndex._computeLiveActivity('running', messages);
  assert.equal(live.kind, 'tool');
  assert.equal(live.thought, 'Inspecting App.tsx and store.js first');
  assert.equal(live.actions.length, 2);
  assert.equal(live.actions[0].label, 'Explored 2 files');
  assert.equal(live.actions[0].detail, 'App.tsx, store.js');
  assert.equal(live.actions[1].label, 'Ran');
  assert.equal(live.actions[1].status, 'running');
  assert.equal(live.steps.length, 2);
  assert.equal(live.steps[1].status, 'in_progress');
});

test('Queue API supports editing queued messages, cancelling queued, and dismissing failed messages', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-pr19-queue-'));
  const claudeDir = path.join(root, 'claude');
  const dataDir = path.join(root, 'data');
  const projDir = path.join(claudeDir, 'projects', '-Users-dev-qtest');
  fs.mkdirSync(projDir, { recursive: true });
  fs.mkdirSync(path.join(claudeDir, 'sessions'), { recursive: true });
  const sid = '88888888-8888-8888-8888-888888888888';
  fs.writeFileSync(
    path.join(projDir, `${sid}.jsonl`),
    JSON.stringify({
      type: 'user',
      uuid: 'u1',
      sessionId: sid,
      cwd: '/Users/dev/qtest',
      timestamp: '2026-01-01T10:00:00.000Z',
      message: { role: 'user', content: 'Hello' },
    }) + '\n',
  );

  const app = await createApp({
    dataDir,
    claudeDir,
    port: 0,
    pollIntervalMs: 0,
    adapters: ['claude-code'],
  });
  const { host, port } = await app.listen();
  const base = `http://${host}:${port}`;

  try {
    const q1 = app.store.enqueueMessage({ sessionId: sid, text: 'Initial queued text', delivery: 'queued' });
    const q2 = app.store.enqueueMessage({ sessionId: sid, text: 'Failed msg 1', delivery: 'failed' });
    const q3 = app.store.enqueueMessage({ sessionId: sid, text: 'Failed msg 2', delivery: 'failed' });
    const q4 = app.store.enqueueMessage({ sessionId: sid, text: 'Delivered msg', delivery: 'delivered' });

    // Edit queued item
    const patchOk = await fetch(`${base}/api/queue/${q1.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Edited queued text' }),
    });
    assert.equal(patchOk.status, 200);
    const patched = await patchOk.json();
    assert.equal(patched.item.text, 'Edited queued text');

    // Editing a delivered item returns 409
    const patchDelivered = await fetch(`${base}/api/queue/${q4.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Too late' }),
    });
    assert.equal(patchDelivered.status, 409);

    // Cancel queued item
    const delQueued = await fetch(`${base}/api/queue/${q1.id}`, { method: 'DELETE' });
    assert.equal(delQueued.status, 200);
    assert.equal(app.store.listQueue(sid).some((x) => x.id === q1.id), false);

    // Bulk clear all failed items for session (preserves delivered item)
    const clearFailed = await fetch(`${base}/api/sessions/${sid}/queue?delivery=failed`, {
      method: 'DELETE',
    });
    assert.equal(clearFailed.status, 200);
    const cleared = await clearFailed.json();
    assert.equal(cleared.removed, 2);
    const remaining = app.store.listQueue(sid);
    assert.deepEqual(
      remaining.map((x) => x.id),
      [q4.id],
    );
    assert.ok(q2.id && q3.id);
  } finally {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
