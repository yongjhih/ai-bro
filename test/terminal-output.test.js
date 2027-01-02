import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { normalizeTerminalOutput, splitAgySystemMessages } from '../src/services/terminal-output.js';
import { AgyAdapter } from '../src/adapters/agy/index.js';

test('normalizeTerminalOutput replays carriage-return overwrites and coalesces git/gh/vite progress spam', () => {
  const rawGitPush = [
    'Enumerating objects: 44, done.',
    'Counting objects:   2% (1/44)\rCounting objects:   4% (2/44)\rCounting objects: 100% (44/44), done.',
    'Delta compression using up to 8 threads',
    'Compressing objects:   4% (1/25)\rCompressing objects:  50% (12/25)\rCompressing objects: 100% (25/25), done.',
    'Writing objects: 76% (20/26) Writing objects: 80% (21/26) Writing objects: 100% (26/26), 413.07 KiB | 15.89 MiB/s, done.',
    'remote: Resolving deltas:   5% (1/17)',
    'remote: Resolving deltas:  11% (2/17)',
    'remote: Resolving deltas:  58% (10/17)',
    'remote: Resolving deltas: 100% (17/17), completed with 17 local objects.',
    '⣾\r⣽\r⣻\r⢿\r⡿',
    'transforming (1) src/main.tsxtransforming (50) react✓ 2178 modules transformed.',
    'rendering chunks (1)...computing gzip size (0)...computing gzip size (3)...dist/index.html 0.91 kB',
    'https://github.com/yongjhih/ai-chat/pull/66',
  ].join('\n');

  const out = normalizeTerminalOutput(rawGitPush);

  assert.ok(out.includes('Counting objects: 100% (44/44), done.'));
  assert.ok(!out.includes('Counting objects:   2%'));
  assert.ok(!out.includes('Counting objects:   4%'));
  assert.ok(out.includes('Compressing objects: 100% (25/25), done.'));
  assert.ok(!out.includes('Compressing objects:  50%'));
  assert.ok(out.includes('Writing objects: 100% (26/26), 413.07 KiB | 15.89 MiB/s, done.'));
  assert.ok(!out.includes('Writing objects: 76%'));
  assert.ok(out.includes('remote: Resolving deltas: 100% (17/17), completed with 17 local objects.'));
  assert.ok(!out.includes('remote: Resolving deltas:   5%'));
  assert.ok(!out.includes('remote: Resolving deltas:  58%'));
  assert.ok(!/[⣾⣽⣻⢿⡿]/.test(out));
  assert.ok(out.includes('✓ 2178 modules transformed.'));
  assert.ok(!out.includes('transforming (1)'));
  assert.ok(out.includes('dist/index.html 0.91 kB'));
  assert.ok(!out.includes('computing gzip size (0)'));
  assert.ok(out.includes('https://github.com/yongjhih/ai-chat/pull/66'));

  // Pure JSON stays byte-for-byte untouched
  const json = '{"ok":true,"percent":"50%","nested":"{\\"a\\":1}"}';
  assert.equal(normalizeTerminalOutput(json), json);
});

test('splitAgySystemMessages & AgyAdapter extract leaked <SYSTEM_MESSAGE> blocks into collapsible tool_result traces', async () => {
  const leaked = [
    'PR #66 已建立，正在等待 CI。',
    'user',
    'The following is a <SYSTEM_MESSAGE> not actually sent by the user. It is provided by the system as important information to pay attention to.',
    '',
    '<SYSTEM_MESSAGE>',
    '[Message] timestamp=2027-01-02T10:57:08Z sender=abc/task-3305 content=Command output:',
    'Counting objects: 2% (1/44)\rCounting objects: 100% (44/44), done.',
    'remote: Resolving deltas: 5% (1/17)',
    'remote: Resolving deltas: 100% (17/17), done.',
    '</SYSTEM_MESSAGE>model',
  ].join('\n');

  const split = splitAgySystemMessages(leaked);
  assert.equal(split.visibleText, 'PR #66 已建立，正在等待 CI。');
  assert.ok(!split.visibleText.includes('model'));
  assert.equal(split.systemBlocks.length, 1);
  assert.equal(split.systemBlocks[0].type, 'tool_result');
  assert.ok(split.systemBlocks[0].text.includes('Counting objects: 100% (44/44), done.'));
  assert.ok(!split.systemBlocks[0].text.includes('Counting objects: 2%'));
  assert.ok(split.systemBlocks[0].text.includes('remote: Resolving deltas: 100% (17/17), done.'));
  assert.ok(!split.systemBlocks[0].text.includes('remote: Resolving deltas: 5%'));

  // End-to-end AgyAdapter readSessionDetail check
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-agy-sys-'));
  try {
    const convId = 'conv-sys-test';
    const logDir = path.join(tmp, convId, '.system_generated', 'logs');
    fs.mkdirSync(logDir, { recursive: true });
    const filePath = path.join(logDir, 'transcript_full.jsonl');
    fs.writeFileSync(
      filePath,
      [
        JSON.stringify({ step_index: 1, source: 'USER', type: 'USER_INPUT', created_at: '2027-01-02T10:00:00Z', content: '<USER_REQUEST>hi</USER_REQUEST>' }),
        JSON.stringify({ step_index: 2, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: '2027-01-02T10:00:05Z', content: leaked }),
      ].join('\n') + '\n',
      'utf8',
    );
    const adapter = new AgyAdapter({ brainDir: tmp });
    const detail = await adapter.readSessionDetail({ sessionId: `agy:${convId}`, conversationId: convId, filePath, size: 500, mtimeMs: Date.now() });
    const assistantMsg = detail.messages.find((m) => m.role === 'assistant');
    assert.ok(assistantMsg);
    assert.equal(assistantMsg.text, 'PR #66 已建立，正在等待 CI。');
    assert.ok(!assistantMsg.text.includes('SYSTEM_MESSAGE'));
    const toolRes = assistantMsg.blocks.find((b) => b.type === 'tool_result');
    assert.ok(toolRes);
    assert.ok(toolRes.text.includes('Counting objects: 100% (44/44), done.'));
    assert.ok(!toolRes.text.includes('Counting objects: 2%'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
