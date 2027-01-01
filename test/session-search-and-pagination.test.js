import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { searchSessionMessages } from '../src/services/session-search.js';
import { createApp } from '../src/server/http.js';

test('searchSessionMessages filters by role, excludes thinking by default, and paginates newest-first', () => {
  const messages = [
    {
      id: 'm1',
      role: 'user',
      side: 'right',
      timestamp: '2027-01-02T01:00:00Z',
      text: 'Please review Passkey login flow.',
      blocks: [{ type: 'text', text: 'Please review Passkey login flow.' }],
    },
    {
      id: 'm2',
      role: 'assistant',
      side: 'left',
      timestamp: '2027-01-02T01:00:10Z',
      text: '',
      blocks: [{ type: 'thinking', text: 'Secret Passkey internal thought only.' }],
    },
    {
      id: 'm3',
      role: 'assistant',
      side: 'left',
      timestamp: '2027-01-02T01:00:20Z',
      text: 'Passkey verification passed all checks.',
      blocks: [{ type: 'text', text: 'Passkey verification passed all checks.' }],
    },
    {
      id: 'm4',
      role: 'user',
      side: 'right',
      timestamp: '2027-01-02T01:00:30Z',
      text: 'Thanks, ship Passkey PR now.',
      blocks: [{ type: 'text', text: 'Thanks, ship Passkey PR now.' }],
    },
  ];

  // Default: includeThinking = false -> skips m2 (thinking-only), returns newest-first: m4, m3, m1
  const def = searchSessionMessages(messages, { query: 'passkey' });
  assert.equal(def.total, 3);
  assert.deepEqual(
    def.items.map((x) => x.id),
    ['m4', 'm3', 'm1'],
  );

  // Role filter: user only -> m4, m1
  const userOnly = searchSessionMessages(messages, { query: 'passkey', role: 'user' });
  assert.equal(userOnly.total, 2);
  assert.deepEqual(
    userOnly.items.map((x) => x.id),
    ['m4', 'm1'],
  );

  // Role filter: assistant only (default excludes thinking) -> m3
  const aiOnly = searchSessionMessages(messages, { query: 'passkey', role: 'assistant' });
  assert.equal(aiOnly.total, 1);
  assert.equal(aiOnly.items[0].id, 'm3');

  // Include thinking -> now finds m2 too!
  const withThinking = searchSessionMessages(messages, {
    query: 'passkey',
    role: 'assistant',
    includeThinking: true,
  });
  assert.equal(withThinking.total, 2);
  assert.deepEqual(
    withThinking.items.map((x) => x.id),
    ['m3', 'm2'],
  );
  assert.equal(withThinking.items[1].matchedIn, 'thinking');

  // Pagination: limit=2, offset=0 -> hasMore=true; offset=2 -> hasMore=false
  const page1 = searchSessionMessages(messages, { query: 'passkey', limit: 2, offset: 0 });
  assert.equal(page1.items.length, 2);
  assert.equal(page1.hasMore, true);
  const page2 = searchSessionMessages(messages, { query: 'passkey', limit: 2, offset: 2 });
  assert.equal(page2.items.length, 1);
  assert.equal(page2.hasMore, false);
});

test('GET /api/sessions/:id supports incremental pagination and /search supports role + thinking filters', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-pag-'));
  const dataDir = path.join(tmpRoot, 'data');
  const brainDir = path.join(tmpRoot, 'agy-brain');
  const convId = '11111111-2222-3333-4444-555555555555';
  const convLogs = path.join(brainDir, convId, '.system_generated', 'logs');
  fs.mkdirSync(convLogs, { recursive: true });

  const entries = [
    { step_index: 1, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: '2027-01-02T01:00:00Z', content: 'First message about cache key' },
    { step_index: 2, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: '2027-01-02T01:00:05Z', content: '', thinking: 'Thinking about cache key internally' },
    { step_index: 3, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: '2027-01-02T01:00:10Z', content: 'AI answer on cache key strategy' },
    { step_index: 4, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: '2027-01-02T01:00:20Z', content: 'Second user prompt on cache key' },
    { step_index: 5, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: '2027-01-02T01:00:30Z', content: 'Final response without keyword' },
  ];
  fs.writeFileSync(
    path.join(convLogs, 'transcript_full.jsonl'),
    entries.map((e) => JSON.stringify(e)).join('\n') + '\n',
  );

  const app = await createApp({
    dataDir,
    claudeDir: path.join(tmpRoot, 'empty-claude'),
    codexDir: path.join(tmpRoot, 'empty-codex'),
    agyBrainDir: brainDir,
    opencodeDir: path.join(tmpRoot, 'empty-opencode'),
    port: 0,
    serveWeb: false,
    pollIntervalMs: 60_000,
    drainIntervalMs: 60_000,
  });

  try {
    const { port } = await app.listen();
    const sid = encodeURIComponent(`agy:${convId}`);

    // Tail load: limit=2 returns latest 2 messages and reports hasMoreBefore=true
    const tailRes = await fetch(`http://127.0.0.1:${port}/api/sessions/${sid}?limit=2`);
    assert.equal(tailRes.status, 200);
    const tail = await tailRes.json();
    assert.equal(tail.messages.length, 2);
    assert.equal(tail.pagination.totalMessages, 5);
    assert.equal(tail.pagination.startIndex, 3);
    assert.equal(tail.pagination.hasMoreBefore, true);

    // Load older slice: before=3&limit=2 -> indexes [1, 2]
    const olderRes = await fetch(`http://127.0.0.1:${port}/api/sessions/${sid}?limit=2&before=3`);
    const older = await olderRes.json();
    assert.equal(older.messages.length, 2);
    assert.equal(older.pagination.startIndex, 1);
    assert.equal(older.pagination.hasMoreBefore, true);

    // Server search across ALL 5 messages (even unloaded ones): default excludes thinking!
    const s1 = await (await fetch(`http://127.0.0.1:${port}/api/sessions/${sid}/search?q=cache+key`)).json();
    assert.equal(s1.total, 3);
    assert.equal(s1.items.every((it) => it.matchedIn === 'text'), true);

    // Role filter: user only -> 2 matches
    const sUser = await (await fetch(`http://127.0.0.1:${port}/api/sessions/${sid}/search?q=cache+key&role=user`)).json();
    assert.equal(sUser.total, 2);

    // Include thinking -> 4 matches (includes thinking-only message at index 1)
    const sThink = await (
      await fetch(`http://127.0.0.1:${port}/api/sessions/${sid}/search?q=cache+key&includeThinking=true`)
    ).json();
    assert.equal(sThink.total, 4);
  } finally {
    await app.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
