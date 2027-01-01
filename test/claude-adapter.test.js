import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveConfig } from '../src/config.js';
import { StateStore } from '../src/state/store.js';
import { AdapterRegistry } from '../src/adapters/registry.js';
import { ClaudeCodeAdapter } from '../src/adapters/claude-code/index.js';
import { detectClaudeBilling } from '../src/adapters/claude-code/billing.js';
import { SessionIndex } from '../src/services/session-index.js';

function makeTempDirs() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-test-'));
  const claudeDir = path.join(root, 'claude');
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(path.join(claudeDir, 'projects', '-Users-dev-myapp'), { recursive: true });
  fs.mkdirSync(path.join(claudeDir, 'sessions'), { recursive: true });
  return { root, claudeDir, dataDir };
}

function writeJsonl(filePath, lines, mtimeMs = null) {
  fs.writeFileSync(filePath, lines.map((l) => JSON.stringify(l)).join('\n') + '\n', 'utf8');
  if (mtimeMs !== null) {
    const sec = mtimeMs / 1000;
    fs.utimesSync(filePath, sec, sec);
  }
}

test('billing auto-detection covers subscription, api_key, cloud, and gateway', () => {
  assert.equal(detectClaudeBilling({ env: {} }).mode, 'subscription');
  assert.equal(detectClaudeBilling({ env: { ANTHROPIC_API_KEY: 'EXAMPLE_KEY_VALUE' } }).mode, 'api_key');
  assert.equal(detectClaudeBilling({ env: { CLAUDE_CODE_USE_BEDROCK: '1' } }).mode, 'cloud');
  assert.equal(detectClaudeBilling({ env: { CLAUDE_CODE_USE_VERTEX: 'true' } }).mode, 'cloud');
  assert.equal(detectClaudeBilling({ env: { CLAUDE_CODE_USE_FOUNDRY: '1' } }).mode, 'cloud');
  const gw = detectClaudeBilling({ env: { ANTHROPIC_BASE_URL: 'https://llm-gateway.internal.example/v1' } });
  assert.equal(gw.mode, 'gateway');
  assert.equal(gw.provider, 'llm-gateway.internal.example');
});

test('ClaudeCodeAdapter parses messages, AskUserQuestion, usage, and preserves read-only ~/.claude', async () => {
  const { root, claudeDir, dataDir } = makeTempDirs();
  try {
    const sessionId = '11111111-1111-1111-1111-111111111111';
    const filePath = path.join(claudeDir, 'projects', '-Users-dev-myapp', `${sessionId}.jsonl`);
    writeJsonl(filePath, [
      {
        type: 'user',
        uuid: 'u1',
        sessionId,
        cwd: '/Users/dev/myapp',
        gitBranch: 'feat/messenger',
        timestamp: '2027-01-01T10:00:00.000Z',
        message: { role: 'user', content: 'Refactor the sidebar component' },
      },
      {
        type: 'assistant',
        uuid: 'a1',
        parentUuid: 'u1',
        sessionId,
        cwd: '/Users/dev/myapp',
        timestamp: '2027-01-01T10:00:05.000Z',
        message: {
          role: 'assistant',
          model: 'claude-sonnet-4-5',
          usage: {
            input_tokens: 1200,
            output_tokens: 300,
            cache_read_input_tokens: 5000,
            cache_creation_input_tokens: 0,
          },
          content: [
            { type: 'text', text: 'Which approach should we take?' },
            {
              type: 'tool_use',
              id: 'tu_q1',
              name: 'AskUserQuestion',
              input: {
                questions: [
                  {
                    header: 'Layout',
                    question: 'Pick sidebar behavior',
                    multiSelect: false,
                    options: [
                      { label: 'Slide drawer', description: 'Translate without squishing text' },
                      { label: 'Fixed rail', description: 'Always visible' },
                    ],
                  },
                ],
              },
            },
          ],
        },
      },
      {
        type: 'cost-state',
        sessionId,
        totalCostUSD: 0.0123,
        modelUsage: {
          'claude-sonnet-4-5': {
            inputTokens: 1200,
            outputTokens: 300,
            cacheReadInputTokens: 5000,
            cacheCreationInputTokens: 0,
          },
        },
      },
    ]);

    const beforeStat = fs.statSync(filePath);
    const config = resolveConfig({ dataDir, claudeDir });
    const store = new StateStore(config);
    const registry = new AdapterRegistry().register(new ClaudeCodeAdapter(config));
    const index = new SessionIndex({ registry, store, pollIntervalMs: 0 });
    await index.scan({ progressive: false });

    const sessions = index.listSessions();
    assert.equal(sessions.length, 1);
    const s = sessions[0];
    assert.equal(s.id, sessionId);
    assert.equal(s.projectName, 'myapp');
    assert.equal(s.attention, 'needs_input');
    assert.equal(s.unread, true);
    assert.equal(s.pendingPrompt.kind, 'choice');
    assert.equal(s.pendingPrompt.questions[0].options.length, 2);

    // Rename updates `title` directly without extra alias/codename
    store.updateSessionMeta(sessionId, { title: 'Sidebar Polish' });
    // Hibernated is orthogonal and MUST NOT hide attention or unread
    store.updateSessionMeta(sessionId, {
      hibernated: { at: new Date().toISOString(), cwd: '/Users/dev/myapp' },
    });

    const updated = index.listSessions()[0];
    assert.equal(updated.title, 'Sidebar Polish');
    assert.equal(updated.isRenamed, true);
    assert.equal(updated.attention, 'needs_input');
    assert.equal(updated.unread, true);
    assert.ok(updated.hibernated);

    // Verify full conversation message sides (user on right, assistant on left)
    const detail = await index.getSessionDetail(sessionId);
    assert.equal(detail.messages.length, 2);
    assert.equal(detail.messages[0].side, 'right');
    assert.equal(detail.messages[1].side, 'left');
    assert.equal(detail.usage.costUSD, 0.0123);

    // Strict read-only verification on claudeDir
    const afterStat = fs.statSync(filePath);
    assert.equal(afterStat.mtimeMs, beforeStat.mtimeMs);
    assert.deepEqual(
      fs.readdirSync(path.join(claudeDir, 'projects', '-Users-dev-myapp')),
      [`${sessionId}.jsonl`],
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('progressive indexing loads newest sessions first and handles large files quickly', async () => {
  const { root, claudeDir, dataDir } = makeTempDirs();
  try {
    const projDir = path.join(claudeDir, 'projects', '-Users-dev-myapp');
    const now = Date.now();
    // Create 55 sessions with distinct mtimes; make newest session > 1 MB
    for (let i = 0; i < 55; i += 1) {
      const sid = `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`;
      const fp = path.join(projDir, `${sid}.jsonl`);
      const lines = [
        {
          type: 'user',
          uuid: `u-${i}`,
          sessionId: sid,
          cwd: '/Users/dev/myapp',
          timestamp: new Date(now - (55 - i) * 60_000).toISOString(),
          message: { role: 'user', content: `Task number ${i}` },
        },
      ];
      if (i === 54) {
        // Pad middle with ~1.2 MB of filler entries to test head+tail summary scanner
        const bigText = 'x'.repeat(20_000);
        for (let k = 0; k < 60; k += 1) {
          lines.push({
            type: 'assistant',
            uuid: `big-${k}`,
            sessionId: sid,
            cwd: '/Users/dev/myapp',
            timestamp: new Date(now - 5000 + k).toISOString(),
            message: { role: 'assistant', model: 'claude-sonnet-4-5', content: [{ type: 'text', text: bigText }] },
          });
        }
      }
      lines.push({
        type: 'assistant',
        uuid: `a-${i}`,
        sessionId: sid,
        cwd: '/Users/dev/myapp',
        timestamp: new Date(now - (55 - i) * 60_000 + 2000).toISOString(),
        message: { role: 'assistant', model: 'claude-sonnet-4-5', content: [{ type: 'text', text: `Done ${i}` }] },
      });
      writeJsonl(fp, lines, now - (55 - i) * 60_000);
    }

    const config = resolveConfig({ dataDir, claudeDir });
    const store = new StateStore(config);
    const registry = new AdapterRegistry().register(new ClaudeCodeAdapter(config));
    const index = new SessionIndex({ registry, store, pollIntervalMs: 0 });

    const t0 = Date.now();
    await index.scan({ progressive: true });
    const firstBatchMs = Date.now() - t0;

    // Initial batch must return immediately with newest 30 sessions including #54
    assert.equal(index.progress.total, 55);
    assert.equal(index.progress.indexed, 30);
    assert.equal(index.progress.complete, false);
    const initialList = index.listSessions();
    assert.equal(initialList[0].id, '00000000-0000-0000-0000-000000000054');
    assert.ok(firstBatchMs < 2000, `Expected fast initial scan, took ${firstBatchMs}ms`);

    // Wait for background backfill to finish
    await new Promise((resolve) => {
      if (index.progress.complete) return resolve();
      index.once('index.updated', resolve);
    });
    assert.equal(index.progress.indexed, 55);
    assert.equal(index.progress.complete, true);
    index.stop();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
