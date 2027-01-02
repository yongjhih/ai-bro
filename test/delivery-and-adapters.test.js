import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveConfig } from '../src/config.js';
import { StateStore } from '../src/state/store.js';
import { AdapterRegistry } from '../src/adapters/registry.js';
import { BaseAdapter } from '../src/adapters/interface.js';
import { SessionIndex } from '../src/services/session-index.js';
import { DeliveryQueueService } from '../src/services/delivery-queue.js';
import {
  classifyTerminalScreen,
  deliverToItermSession,
  hibernateClaudeSession,
  wakeClaudeSession,
} from '../src/adapters/claude-code/delivery.js';
import { CodexAdapter } from '../src/adapters/codex/index.js';
import { AgyAdapter } from '../src/adapters/agy/index.js';
import { deliverAgyMessage } from '../src/adapters/agy/runtime.js';
import { resolveSafeCwd, startHeadlessNewSession } from '../src/services/cli-spawn.js';
import { OpenCodeAdapter } from '../src/adapters/opencode/index.js';

test('classifyTerminalScreen detects prompt_ready, approval_menu, choice_menu, busy, shell, and ambiguous', () => {
  assert.equal(classifyTerminalScreen('Claude Code\n❯ ').state, 'prompt_ready');
  assert.equal(classifyTerminalScreen('Do you want to proceed? (y/n)').state, 'approval_menu');
  assert.equal(classifyTerminalScreen('Pick one:\n❯ 1. Option A\n  2. Option B\nEnter to select').state, 'choice_menu');
  assert.equal(classifyTerminalScreen('⠋ Thinking... (Esc to interrupt)').state, 'busy');
  assert.equal(classifyTerminalScreen('yongjhih@mac ~/works/ai-chat %').state, 'shell_prompt');
  assert.equal(classifyTerminalScreen('~ VIM INSERT MODE ~').state, 'ambiguous');
  assert.equal(classifyTerminalScreen('').state, 'ambiguous');
});

test('deliverToItermSession refuses to type on ambiguous screen and verifies before/after on prompt_ready', async () => {
  let typed = [];
  const refused = await deliverToItermSession({
    itermSessionId: 'tab-1',
    item: { kind: 'reply', text: 'hello' },
    readScreen: async () => 'unknown pager state --More--',
    writeText: async (_id, t) => {
      typed.push(t);
      return true;
    },
    verifyDelayMs: 0,
  });
  assert.equal(refused.ok, false);
  assert.equal(refused.ambiguous, true);
  assert.equal(typed.length, 0);

  // Busy screen asks queue manager to queue instead of failing
  const queued = await deliverToItermSession({
    itermSessionId: 'tab-1',
    item: { kind: 'reply', text: 'next step' },
    readScreen: async () => '⠙ Running tests (Esc to interrupt)',
    writeText: async () => true,
    verifyDelayMs: 0,
  });
  assert.equal(queued.ok, false);
  assert.equal(queued.shouldQueue, true);

  // Happy path: prompt_ready -> write -> screen changes to busy -> read_by_ai
  let call = 0;
  const delivered = await deliverToItermSession({
    itermSessionId: 'tab-1',
    item: { kind: 'reply', text: 'ship it' },
    readScreen: async () => (call++ === 0 ? '╰─\n❯ ' : '❯ ship it\n⠋ Thinking...'),
    writeText: async (_id, t) => {
      typed.push(t);
      return true;
    },
    verifyDelayMs: 0,
  });
  assert.equal(delivered.ok, true);
  assert.equal(delivered.status, 'read_by_ai');
  assert.deepEqual(typed, ['ship it']);
});

test('DeliveryQueueService queues while busy, persists across restart, and drains FIFO', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-q-'));
  try {
    const config = resolveConfig({ dataDir: path.join(root, 'data'), claudeDir: path.join(root, 'claude') });
    let busy = true;
    const deliveredTexts = [];

    class MockAdapter extends BaseAdapter {
      constructor() {
        super('mock', 'Mock');
      }
      async listSessionFiles() {
        return [{ adapterId: 'mock', sessionId: 's1', filePath: 'mem', size: 10, mtimeMs: Date.now() }];
      }
      async readSessionSummary() {
        return {
          sessionId: 's1',
          adapterId: 'mock',
          projectId: '/p',
          projectPath: '/p',
          projectName: 'p',
          defaultTitle: 'Test Session',
          lastPreview: '',
          startedAt: new Date().toISOString(),
          lastActivityAt: new Date().toISOString(),
          usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
        };
      }
      async readSessionDetail() {
        return { messages: [], timeline: [], usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, totalTokens: 0, costUSD: 0, byModel: [] } };
      }
      classifyState() {
        return { attention: busy ? 'running' : 'idle', pendingPrompt: null, reason: '' };
      }
      async deliverMessage(_session, item) {
        deliveredTexts.push(item.text);
        return { ok: true, status: 'delivered' };
      }
    }

    const store1 = new StateStore(config);
    const registry = new AdapterRegistry().register(new MockAdapter());
    const index1 = new SessionIndex({ registry, store: store1, pollIntervalMs: 0 });
    await index1.scan({ progressive: false });
    const q1 = new DeliveryQueueService({ store: store1, index: index1, registry, drainIntervalMs: 0 });

    const r1 = await q1.sendMessage('s1', { text: 'First queued msg' });
    const r2 = await q1.sendMessage('s1', { text: 'Second queued msg' });
    assert.equal(r1.item.delivery, 'queued');
    assert.equal(r2.item.delivery, 'queued');

    // Simulate full server restart with brand new StateStore + DeliveryQueueService
    const store2 = new StateStore(config);
    assert.equal(store2.listQueue('s1').length, 2);
    const index2 = new SessionIndex({ registry, store: store2, pollIntervalMs: 0 });
    await index2.scan({ progressive: false });
    const q2 = new DeliveryQueueService({ store: store2, index: index2, registry, drainIntervalMs: 0 });

    busy = false;
    await q2.drainAll();
    await q2.drainAll();
    assert.deepEqual(deliveredTexts, ['First queued msg', 'Second queued msg']);
    assert.ok(store2.listQueue('s1').every((q) => q.delivery === 'delivered'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('DeliveryQueueService preserves hibernated state when delivery fails, and clears it only on success', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-hib-fail-'));
  try {
    const config = resolveConfig({ dataDir: path.join(root, 'data'), claudeDir: path.join(root, 'claude') });
    let shouldSucceed = false;

    class FlakyAdapter extends BaseAdapter {
      constructor() {
        super('agy', 'Agy Mock');
      }
      async listSessionFiles() {
        return [{ adapterId: 'agy', sessionId: 's-hib', filePath: '/tmp/s-hib', size: 10, mtimeMs: Date.now() }];
      }
      async readSessionSummary() {
        return {
          sessionId: 's-hib',
          adapterId: 'agy',
          projectId: '/p',
          projectPath: '/p',
          projectName: 'p',
          defaultTitle: 'Hibernated Session',
          lastPreview: '',
          startedAt: new Date().toISOString(),
          lastActivityAt: new Date().toISOString(),
          usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
        };
      }
      async readSessionDetail() {
        return { messages: [], timeline: [], usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, totalTokens: 0, costUSD: 0, byModel: [] } };
      }
      classifyState() {
        return { attention: 'idle', pendingPrompt: null, reason: '' };
      }
      async deliverMessage() {
        if (!shouldSucceed) {
          return { ok: false, error: 'Delivery is not yet implemented for adapter "agy"' };
        }
        return { ok: true, status: 'delivered' };
      }
    }

    const store = new StateStore(config);
    const hibInfo = {
      at: new Date().toISOString(),
      cwd: '/p',
      closedTerminal: true,
      resumeCommand: "cd '/p' && agy --conversation 's-hib'",
    };
    store.updateSessionMeta('s-hib', { hibernated: hibInfo });
    store.recordHibernation({
      sessionId: 's-hib',
      title: 'Hibernated Session',
      projectName: 'p',
      projectPath: '/p',
      adapterId: 'agy',
      runtimeKind: 'background',
      closedTerminal: true,
      resumeCommand: hibInfo.resumeCommand,
    });

    const registry = new AdapterRegistry().register(new FlakyAdapter());
    const index = new SessionIndex({ registry, store, pollIntervalMs: 0 });
    await index.scan({ progressive: false });
    const dq = new DeliveryQueueService({ store, index, registry, drainIntervalMs: 0 });

    // 1. Failed delivery MUST keep session hibernated intact!
    const failed = await dq.sendMessage('s-hib', { text: 'Hello while hibernated' });
    assert.equal(failed.ok, false);
    assert.equal(failed.item.delivery, 'failed');
    assert.deepEqual(store.getSessionMeta('s-hib').hibernated, hibInfo);

    // 2. Successful delivery clears hibernated and marks hibernation log woken
    shouldSucceed = true;
    const ok = await dq.sendMessage('s-hib', { text: 'Now deliver succeeds' });
    assert.equal(ok.ok, true);
    assert.equal(store.getSessionMeta('s-hib').hibernated, null);
    assert.equal(store.listHibernationHistory()[0].wokeIn, 'message_delivery');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('hibernate closes idle terminal, logs history, preserves orthogonal attention/unread, and wake restores', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-hib-'));
  try {
    const config = resolveConfig({ dataDir: path.join(root, 'data'), claudeDir: path.join(root, 'claude') });
    const store = new StateStore(config);
    store.updateSessionMeta('s-iterm', { unread: true, attentionOverride: 'needs_input' });

    const writes = [];
    const closedTabs = [];
    let focused = null;
    const session = {
      id: 's-iterm',
      title: 'Idle Refactor',
      projectName: 'app',
      projectPath: '/Users/dev/app',
      attention: 'idle',
      runtimeKind: 'iterm',
      runtime: { pid: 1234, tty: '/dev/ttys009', iterm: { itermSessionId: 'IT-99', windowId: '1', tabIndex: 2 } },
    };

    // 1. Default hibernation closes the idle iTerm2 terminal tab and records history
    let hibReadCount = 0;
    const hRes = await hibernateClaudeSession({
      session,
      store,
      closeTerminal: true,
      readScreen: async () => (hibReadCount++ === 0 ? '❯ ' : 'user@mac ~/app %'),
      writeText: async (id, text) => {
        writes.push({ id, text });
        return true;
      },
      closeIterm: async (id) => {
        closedTabs.push(id);
        return true;
      },
    });
    assert.equal(hRes.ok, true);
    assert.deepEqual(writes[0], { id: 'IT-99', text: '/exit' });
    assert.deepEqual(closedTabs, ['IT-99']);

    // Orthogonal check: unread and attentionOverride untouched!
    const meta = store.getSessionMeta('s-iterm');
    assert.equal(meta.unreadOverride, true);
    assert.equal(meta.attentionOverride, 'needs_input');
    assert.equal(meta.hibernated.closedTerminal, true);
    assert.equal(meta.hibernated.itermWindowId, '1');

    // Hibernation log recorded!
    const logBefore = store.listHibernationHistory();
    assert.equal(logBefore.length, 1);
    assert.equal(logBefore[0].closedTerminal, true);
    assert.equal(logBefore[0].wokenAt, null);

    // 2. Wake restores the closed terminal and marks history entry as woken
    const wRes = await wakeClaudeSession({
      session: { ...session, hibernated: meta.hibernated },
      store,
      runner: async () => ({ stdout: 'ORIGINAL_WINDOW\n' }),
    });
    assert.equal(wRes.ok, true);
    assert.equal(store.getSessionMeta('s-iterm').hibernated, null);
    const logAfter = store.listHibernationHistory();
    assert.ok(logAfter[0].wokenAt);

    // 3. Keep-terminal mode wakes directly in original iTerm tab
    let hib2 = 0;
    await hibernateClaudeSession({
      session,
      store,
      closeTerminal: false,
      readScreen: async () => (hib2++ === 0 ? '❯ ' : 'user@mac ~/app %'),
      writeText: async (id, text) => {
        writes.push({ id, text });
        return true;
      },
    });
    let wakeReadCount = 0;
    const w2 = await wakeClaudeSession({
      session: { ...session, hibernated: store.getSessionMeta('s-iterm').hibernated },
      store,
      readScreen: async () => (wakeReadCount++ === 0 ? 'user@mac ~/app %' : 'Claude Code\n❯ '),
      writeText: async (id, text) => {
        writes.push({ id, text });
        return true;
      },
      focusFn: async (id) => {
        focused = id;
        return true;
      },
    });
    assert.equal(w2.ok, true);
    assert.equal(w2.data.wokeIn, 'original_iterm_tab');
    assert.equal(focused, 'IT-99');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Codex, Antigravity (agy), and opencode adapters discover and parse read-only transcripts', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-multi-'));
  try {
    // 1. Codex fixture
    const codexDir = path.join(root, 'codex');
    const codexDay = path.join(codexDir, 'sessions', '2027', '01', '01');
    fs.mkdirSync(codexDay, { recursive: true });
    fs.writeFileSync(
      path.join(codexDay, 'rollout-2027-01-01-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.jsonl'),
      [
        JSON.stringify({ type: 'session_meta', timestamp: '2027-01-01T00:00:00Z', payload: { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', cwd: '/repo/codex-app', git: { branch: 'main' } } }),
        JSON.stringify({ type: 'event_msg', timestamp: '2027-01-01T00:00:01Z', payload: { type: 'user_message', message: 'Fix auth token refresh' } }),
        JSON.stringify({ type: 'event_msg', timestamp: '2027-01-01T00:00:05Z', payload: { type: 'agent_message', message: 'Should we rotate refresh tokens too?' } }),
      ].join('\n') + '\n',
    );

    const codex = new CodexAdapter({ codexDir });
    const cFiles = await codex.listSessionFiles();
    assert.equal(cFiles.length, 1);
    const cSummary = await codex.readSessionSummary(cFiles[0]);
    assert.equal(cSummary.projectName, 'codex-app');
    assert.equal(codex.classifyState(cSummary).attention, 'needs_input');

    // 2. Antigravity (agy) fixture
    const agyDir = path.join(root, 'agy');
    const agyLogDir = path.join(agyDir, 'conv-123', '.system_generated', 'logs');
    fs.mkdirSync(agyLogDir, { recursive: true });
    fs.writeFileSync(
      path.join(agyLogDir, 'transcript_full.jsonl'),
      [
        JSON.stringify({ step_index: 1, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: '2027-01-01T01:00:00Z', content: 'Build MCP page' }),
        JSON.stringify({ step_index: 2, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: '2027-01-01T01:00:10Z', status: 'DONE', content: 'Ready to deploy?' }),
      ].join('\n') + '\n',
    );

    const agy = new AgyAdapter({ agyBrainDir: agyDir });
    const aFiles = await agy.listSessionFiles();
    assert.equal(aFiles.length, 1);
    const aSummary = await agy.readSessionSummary(aFiles[0]);
    assert.equal(aSummary.defaultTitle, 'Build MCP page');
    assert.equal(agy.classifyState(aSummary).attention, 'needs_input');

    // 3. opencode missing dir degrades gracefully
    const oc = new OpenCodeAdapter({ opencodeDir: path.join(root, 'missing-oc') });
    assert.deepEqual(await oc.listSessionFiles(), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('SessionIndex nests subagent sessions under their primary parent session in getTree()', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-sub-'));
  try {
    const agyDir = path.join(root, 'agy');
    const parentId = '11111111-2222-3333-4444-555555555555';
    const childId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    fs.mkdirSync(path.join(agyDir, parentId, '.system_generated', 'logs'), { recursive: true });
    fs.mkdirSync(path.join(agyDir, childId, '.system_generated', 'logs'), { recursive: true });

    fs.writeFileSync(
      path.join(agyDir, parentId, '.system_generated', 'logs', 'transcript_full.jsonl'),
      [
        JSON.stringify({ step_index: 1, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: '2027-01-01T01:00:00Z', content: 'Build ai-chat messenger' }),
        JSON.stringify({ step_index: 2, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: '2027-01-01T01:00:05Z', status: 'DONE', tool_calls: [{ name: 'read_file', args: { Path: '/Users/dev/works/ai-chat/README.md' } }] }),
      ].join('\n') + '\n',
    );
    fs.writeFileSync(
      path.join(agyDir, childId, '.system_generated', 'logs', 'transcript_full.jsonl'),
      [
        JSON.stringify({ step_index: 1, source: 'SYSTEM', type: 'SYSTEM_MESSAGE', created_at: '2027-01-01T01:01:00Z', content: `[Message] timestamp=2027-01-01T01:01:00Z sender=${parentId} priority=HIGH content=Run Standards code review on /Users/dev/works/ai-chat` }),
        JSON.stringify({ step_index: 2, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: '2027-01-01T01:01:10Z', status: 'DONE', content: 'Standards review complete.' }),
      ].join('\n') + '\n',
    );

    const config = resolveConfig({ dataDir: path.join(root, 'data'), claudeDir: path.join(root, 'claude') });
    const store = new StateStore(config);
    const registry = new AdapterRegistry().register(new AgyAdapter({ agyBrainDir: agyDir }));
    const index = new SessionIndex({ registry, store, pollIntervalMs: 0 });
    await index.scan({ progressive: false });

    const tree = index.getTree();
    assert.equal(tree.projects.length, 1);
    // Only the primary session sits at top level; subagent is nested underneath!
    assert.equal(tree.projects[0].sessions.length, 1);
    const primary = tree.projects[0].sessions[0];
    assert.equal(primary.id, `agy:${parentId}`);
    assert.equal(primary.subagents.length, 1);
    assert.equal(primary.subagents[0].id, `agy:${childId}`);
    assert.equal(primary.subagents[0].isSubagent, true);
    assert.match(primary.subagents[0].title, /Run Standards code review/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('lastActivityAt tracks only actual user/AI conversational replies, not intermediate thinking/tool steps', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-ts-'));
  try {
    const agyDir = path.join(root, 'agy');
    const cid = '99999999-9999-9999-9999-999999999999';
    fs.mkdirSync(path.join(agyDir, cid, '.system_generated', 'logs'), { recursive: true });
    fs.writeFileSync(
      path.join(agyDir, cid, '.system_generated', 'logs', 'transcript_full.jsonl'),
      [
        JSON.stringify({ step_index: 1, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: '2027-01-01T01:00:00.000Z', content: 'Refactor panes' }),
        // Intermediate thinking + tool_calls at 01:05:00 with NO reply text
        JSON.stringify({ step_index: 2, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: '2027-01-01T01:05:00.000Z', thinking: 'inspecting...', tool_calls: [{ name: 'read_file', args: {} }] }),
        JSON.stringify({ step_index: 3, source: 'MODEL', type: 'RUN_COMMAND', created_at: '2027-01-01T01:06:00.000Z', content: 'npm test' }),
      ].join('\n') + '\n',
    );
    const agy = new AgyAdapter({ agyBrainDir: agyDir });
    const [desc] = await agy.listSessionFiles();
    const summaryBeforeReply = await agy.readSessionSummary(desc);
    // Must stay at user prompt timestamp 01:00:00, NOT intermediate tool step 01:06:00!
    assert.equal(summaryBeforeReply.lastActivityAt, '2027-01-01T01:00:00.000Z');

    // Once AI actually replies with text at 01:07:00, lastActivityAt advances to 01:07:00!
    fs.appendFileSync(
      desc.filePath,
      JSON.stringify({ step_index: 4, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: '2027-01-01T01:07:00.000Z', content: 'All panes are resizable now.' }) + '\n',
    );
    const summaryAfterReply = await agy.readSessionSummary(desc);
    assert.equal(summaryAfterReply.lastActivityAt, '2027-01-01T01:07:00.000Z');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('SessionIndex emits session.updated on single-file refresh and reports liveActivity while running', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-live-'));
  try {
    const agyDir = path.join(root, 'agy');
    const cid = '88888888-8888-8888-8888-888888888888';
    const logPath = path.join(agyDir, cid, '.system_generated', 'logs', 'transcript_full.jsonl');
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.writeFileSync(
      logPath,
      JSON.stringify({
        step_index: 1,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        created_at: new Date().toISOString(),
        content: 'Analyze performance',
      }) + '\n',
    );

    const config = resolveConfig({ dataDir: path.join(root, 'data'), claudeDir: path.join(root, 'claude') });
    const store = new StateStore(config);
    const registry = new AdapterRegistry().register(new AgyAdapter({ agyBrainDir: agyDir }));
    const index = new SessionIndex({ registry, store, pollIntervalMs: 0 });
    await index.scan({ progressive: false });

    const sid = `agy:${cid}`;
    const events = [];
    index.on('session.updated', (ev) => events.push(ev));

    // Append a live thinking step and refresh
    fs.appendFileSync(
      logPath,
      JSON.stringify({
        step_index: 2,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'RUNNING',
        created_at: new Date().toISOString(),
        thinking: 'Checking hot paths in parser.js',
        tool_calls: [],
      }) + '\n',
    );

    const changed = await index.refreshSingleSession(sid);
    assert.equal(changed, true);
    assert.equal(events.length, 1);
    assert.equal(events[0].sessionId, sid);

    const detail = await index.getSessionDetail(sid);
    assert.equal(detail.attention, 'running');
    assert.equal(detail.liveActivity?.kind, 'thinking');
    assert.match(detail.liveActivity?.detail || '', /Checking hot paths/);
    index.stop();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('deliverAgyMessage attaches headlessly via agy --conversation -p and auto-restores terminal on fallback', async () => {
  const { EventEmitter } = await import('node:events');
  const session = {
    id: 'agy:99999999-9999-9999-9999-999999999999',
    title: 'Hibernated Agy Task',
    projectPath: '/tmp/demo',
    hibernated: {
      at: '2027-01-02T00:00:00Z',
      cwd: '/tmp/demo',
      resumeCommand: "cd '/tmp/demo' && agy --conversation '99999999-9999-9999-9999-999999999999' --dangerously-skip-permissions",
    },
  };

  // 1. Primary path: headless `agy --conversation <id> -p <text> --output-format json` succeeds WITHOUT opening any terminal!
  const spawned = [];
  let launchedTerminals = 0;
  const okRes = await deliverAgyMessage({
    session,
    item: { kind: 'reply', text: 'Continue with tests' },
    spawnFn: (bin, args) => {
      spawned.push({ bin, args });
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      queueMicrotask(() => {
        child.stdout.emit('data', Buffer.from('{"ok":true}'));
        child.emit('close', 0);
      });
      return child;
    },
    launchTerminalFn: async () => {
      launchedTerminals += 1;
      return { ok: true, launchedIn: 'cmux' };
    },
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.deliveryMethod, 'headless');
  assert.equal(okRes.wokeIn, 'headless_delivery');
  assert.equal(launchedTerminals, 0);
  assert.equal(spawned[0].bin, 'agy');
  assert.deepEqual(spawned[0].args, [
    '--conversation',
    '99999999-9999-9999-9999-999999999999',
    '-p',
    'Continue with tests',
    '--output-format',
    'json',
    '--dangerously-skip-permissions',
  ]);

  // 2. Fallback path: when headless `-p` exits non-zero, automatically restores terminal with `-i <text>`!
  const launched = [];
  const fbRes = await deliverAgyMessage({
    session,
    item: { kind: 'reply', text: 'Please resume interactively' },
    spawnFn: () => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      queueMicrotask(() => {
        child.stderr.emit('data', Buffer.from('print mode unavailable for locked conversation'));
        child.emit('close', 1);
      });
      return child;
    },
    launchTerminalFn: async (opts) => {
      launched.push(opts);
      return { ok: true, launchedIn: 'cmux' };
    },
  });
  assert.equal(fbRes.ok, true);
  assert.equal(fbRes.deliveryMethod, 'terminal_wake');
  assert.equal(fbRes.wokeIn, 'cmux');
  assert.equal(launched.length, 1);
  assert.match(launched[0].command, /agy --conversation '99999999-9999-9999-9999-999999999999' --dangerously-skip-permissions -i 'Please resume interactively'/);

  // 3. Safe cwd fallback when projectPath is placeholder "antigravity" + non-blocking background startup
  assert.ok(fs.existsSync(resolveSafeCwd('antigravity', '/definitely-missing-path-xyz')));
  const longChild = new EventEmitter();
  longChild.stdout = new EventEmitter();
  longChild.stderr = new EventEmitter();
  let bgCompleted = false;
  const bgRes = await deliverAgyMessage({
    session: { ...session, projectPath: 'antigravity', hibernated: null },
    item: { kind: 'reply', text: 'Long running turn' },
    startupGraceMs: 25,
    spawnFn: (_bin, _args, opts) => {
      // Must NEVER pass invalid "antigravity" cwd to spawn!
      assert.notEqual(opts.cwd, 'antigravity');
      assert.ok(fs.existsSync(opts.cwd));
      return longChild;
    },
    onBackgroundComplete: () => {
      bgCompleted = true;
    },
  });
  assert.equal(bgRes.ok, true);
  assert.equal(bgRes.background, true);
  assert.equal(bgRes.status, 'read_by_ai');
  longChild.emit('close', 0);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(bgCompleted, true);

  // 4. Headless new session returns sessionId directly (no terminal window required)
  const started = await startHeadlessNewSession({
    adapterId: 'agy',
    projectPath: os.tmpdir(),
    prompt: 'Hello new thread',
    discoveryTimeoutMs: 500,
    spawnFn: () => {
      const c = new EventEmitter();
      c.stdout = new EventEmitter();
      c.stderr = new EventEmitter();
      queueMicrotask(() => {
        c.stdout.emit('data', Buffer.from(JSON.stringify({ conversation_id: '11111111-2222-3333-4444-555555555555', status: 'SUCCESS' })));
        c.emit('close', 0);
      });
      return c;
    },
  });
  assert.equal(started.ok, true);
  assert.equal(started.sessionId, 'agy:11111111-2222-3333-4444-555555555555');
});

test('Settings API persists defaults, remembers lastUsedWorkdir, and AgyAdapter persists model/permission overrides', async () => {
  const { createApp } = await import('../src/server/http.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-settings-'));
  const workDir = path.join(root, 'my-proj');
  fs.mkdirSync(workDir, { recursive: true });
  const app = await createApp({
    port: 0,
    host: '127.0.0.1',
    dataDir: path.join(root, 'data'),
    claudeDir: path.join(root, 'claude'),
    adapters: ['claude-code', 'agy'],
    pollIntervalMs: 0,
    launchTerminal: async () => ({ ok: true, launchedIn: 'cmux' }),
  });
  const { apiUrl } = await app.listen();
  try {
    const initial = await (await fetch(`${apiUrl}/api/settings`)).json();
    assert.equal(initial.settings.defaultAdapter, 'agy');
    assert.equal(initial.settings.defaultWorkdirMode, 'last_used');

    const patched = await (
      await fetch(`${apiUrl}/api/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          locale: 'ja',
          sendShortcut: 'shift_enter',
          defaultAdapter: 'claude-code',
          defaultWorkdirMode: 'fixed',
          defaultWorkdirPath: workDir,
          defaultModel: 'claude-opus-4-5',
          defaultPermissionMode: 'plan',
        }),
      })
    ).json();
    assert.equal(patched.settings.locale, 'ja');
    assert.equal(patched.settings.sendShortcut, 'shift_enter');
    assert.equal(patched.settings.defaultAdapter, 'claude-code');
    assert.equal(patched.settings.defaultWorkdirMode, 'fixed');
    assert.equal(patched.settings.defaultWorkdirPath, workDir);
    assert.equal(patched.settings.defaultModel, 'claude-opus-4-5');
    assert.equal(patched.settings.defaultPermissionMode, 'plan');

    // Starting a new session automatically remembers lastUsedWorkdir
    const created = await (
      await fetch(`${apiUrl}/api/sessions/new`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectPath: workDir, adapterId: 'claude-code', mode: 'terminal' }),
      })
    ).json();
    assert.equal(created.ok, true);
    const afterNew = await (await fetch(`${apiUrl}/api/settings`)).json();
    assert.equal(afterNew.settings.lastUsedWorkdir, workDir);
  } finally {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('DeliveryQueueService prunes completed read_by_ai items after reply and StateStore persists draftAttachments', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-prune-att-'));
  try {
    const config = resolveConfig({ dataDir: path.join(root, 'data'), claudeDir: path.join(root, 'claude') });
    const store = new StateStore(config);

    // 1. Draft attachments persist across reload
    const att = {
      id: 'att-1',
      filename: 'diagram.png',
      mimeType: 'image/png',
      size: 2048,
      localPath: '/tmp/uploads/att-1-diagram.png',
      url: '/api/uploads/att-1/diagram.png',
      isImage: true,
    };
    store.updateSessionMeta('s-draft', { draft: 'look at this', draftAttachments: [att] });
    const reloaded = new StateStore(config);
    assert.equal(reloaded.getSessionMeta('s-draft').draftAttachments.length, 1);
    assert.equal(reloaded.getSessionMeta('s-draft').draftAttachments[0].filename, 'diagram.png');

    // 2. reconcileDelivered prunes completed read_by_ai items once session advances past updatedAt & is not running
    const item = store.enqueueMessage({ sessionId: 's-done', text: 'Done msg', delivery: 'read_by_ai' });
    const laterIso = new Date(new Date(item.updatedAt).getTime() + 5000).toISOString();
    const fakeIndex = {
      on() {},
      listSessions: () => [{ id: 's-done', lastActivityAt: laterIso, attention: 'idle' }],
      scan: async () => {},
    };
    const dq = new DeliveryQueueService({ store, index: fakeIndex, registry: new AdapterRegistry(), drainIntervalMs: 0 });
    dq.reconcileDelivered();
    assert.equal(store.listQueue('s-done').length, 0);

    // 3. Per-session chatTheme, defaultChatTheme, composerMaxHeight, and avatar display settings persist across reloads
    assert.equal(store.getSettings().showSidebarAvatars, true);
    assert.equal(store.getSettings().showChatAvatars, true);
    store.updateSettings({
      defaultChatTheme: 'ocean',
      composerMaxHeight: 340,
      showSidebarAvatars: false,
      showChatAvatars: false,
    });
    store.updateSessionMeta('s-draft', { chatTheme: 'sunset' });
    const reloaded2 = new StateStore(config);
    assert.equal(reloaded2.getSettings().defaultChatTheme, 'ocean');
    assert.equal(reloaded2.getSettings().composerMaxHeight, 340);
    assert.equal(reloaded2.getSettings().showSidebarAvatars, false);
    assert.equal(reloaded2.getSettings().showChatAvatars, false);
    assert.equal(reloaded2.getSessionMeta('s-draft').chatTheme, 'sunset');
    reloaded2.updateSessionMeta('s-draft', { chatTheme: null });
    assert.equal(reloaded2.getSessionMeta('s-draft').chatTheme, null);
    assert.throws(() => reloaded2.updateSessionMeta('s-draft', { chatTheme: 'nonexistent-theme' }));

    // 4. Per-session avatar & companion name override persists and resets cleanly
    reloaded2.updateSessionMeta('s-draft', {
      avatar: { name: 'Frontend Bot', variant: 3, palette: 'berry', emoji: '🦊' },
    });
    const reloaded3 = new StateStore(config);
    assert.deepEqual(reloaded3.getSessionMeta('s-draft').avatar, {
      name: 'Frontend Bot',
      variant: 3,
      palette: 'berry',
      emoji: '🦊',
    });
    reloaded3.updateSessionMeta('s-draft', { avatar: null });
    assert.equal(reloaded3.getSessionMeta('s-draft').avatar, null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
