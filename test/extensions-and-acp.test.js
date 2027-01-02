import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server/http.js';
import { AcpAdapter } from '../src/adapters/acp.js';
import { AiChatClient } from '../sdk/ai-chat-client.js';

function writeMockAcpAgentScript(filePath) {
  const script = `#!/usr/bin/env node
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let currentSession = 'acp-sess-1';
rl.on('line', (line) => {
  const s = line.trim();
  if (!s) return;
  const msg = JSON.parse(s);
  const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentInfo: { name: 'mock-acp', version: '1.0.0' } } });
  } else if (msg.method === 'session/new') {
    currentSession = 'acp-sess-' + Date.now();
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: currentSession } });
  } else if (msg.method === 'session/load') {
    currentSession = msg.params?.sessionId || currentSession;
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: currentSession } });
  } else if (msg.method === 'session/set_model') {
    send({ jsonrpc: '2.0', id: msg.id, result: { ok: true } });
  } else if (msg.method === 'session/prompt') {
    const promptText = msg.params?.prompt?.[0]?.text || '';
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: { update: { sessionUpdate: 'agent_thought_chunk', content: { text: 'Planning response...' } } },
    });
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: { update: { sessionUpdate: 'agent_message_chunk', content: { text: 'ACP Echo: ' } } },
    });
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: { update: { sessionUpdate: 'agent_message_chunk', content: { text: promptText } } },
    });
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: { stopReason: 'end_turn', usage: { inputTokens: 12, outputTokens: 8 } },
    });
  }
});
`;
  fs.writeFileSync(filePath, script, 'utf8');
  fs.chmodSync(filePath, 0o755);
}

test('Phase 2: Universal AcpAdapter speaks ACP JSON-RPC 2.0 over stdio via declarative JSON and persists transcripts safely', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-acp-test-'));
  const dataDir = path.join(root, 'data');
  const adaptersDir = path.join(dataDir, 'adapters');
  const projectDir = path.join(root, 'acp-repo');
  const mockAgentPath = path.join(root, 'mock-acp-agent.mjs');

  fs.mkdirSync(adaptersDir, { recursive: true });
  fs.mkdirSync(projectDir, { recursive: true });
  writeMockAcpAgentScript(mockAgentPath);

  // Drop-in declarative JSON ACP adapter (`"protocol": "acp"`)
  fs.writeFileSync(
    path.join(adaptersDir, 'mock-acp.json'),
    JSON.stringify(
      {
        id: 'mock-acp',
        displayName: 'Mock ACP Agent',
        protocol: 'acp',
        cliBinary: process.execPath,
        acpArgs: [mockAgentPath],
        models: [{ value: 'acp-fast', label: 'ACP Fast' }],
      },
      null,
      2,
    ),
  );

  const app = await createApp({
    dataDir,
    claudeDir: path.join(root, 'claude'),
    codexDir: path.join(root, 'codex'),
    agyDir: path.join(root, 'agy'),
    opencodeDir: path.join(root, 'opencode'),
    grokDir: path.join(root, 'grok'),
    port: 0,
    serveWeb: false,
    pollIntervalMs: 0,
    drainIntervalMs: 0,
  });

  try {
    await app.index.scan({ progressive: false });
    const info = await app.listen();
    const client = new AiChatClient({ baseUrl: info.apiUrl });

    // 1. Adapter manifest advertises ACP protocol
    const adapters = await client.adapters();
    const acpManifest = adapters.adapters.find((a) => a.id === 'mock-acp');
    assert.ok(acpManifest);
    assert.equal(acpManifest.protocol, 'acp');
    assert.equal(acpManifest.source, 'json');
    assert.ok(app.registry.get('mock-acp') instanceof AcpAdapter);

    // 2. Create brand-new headless ACP session via /api/v1/sessions/new
    const created = await client.createSession({
      adapterId: 'mock-acp',
      projectPath: projectDir,
      prompt: 'Inspect ACP handshake',
      model: 'acp-fast',
      mode: 'headless',
    });
    assert.equal(created.ok, true);
    assert.ok(created.sessionId?.startsWith('mock-acp:'));

    // 3. Read back transcript via /api/v1/sessions/:id
    const detail = await client.getSession(created.sessionId);
    assert.equal(detail.adapterId, 'mock-acp');
    assert.equal(detail.messages.length, 2);
    assert.equal(detail.messages[0].text, 'Inspect ACP handshake');
    assert.equal(detail.messages[1].text, 'ACP Echo: Inspect ACP handshake');

    // 4. Send a follow-up reply via /api/v1/sessions/:id/messages -> ACP deliverMessage appends turn!
    const sent = await client.sendMessage(created.sessionId, { text: 'Second ACP turn' });
    assert.equal(sent.ok, true);

    await app.index.scan({ progressive: false });
    const detail2 = await client.getSession(created.sessionId);
    assert.equal(detail2.messages.length, 4);
    assert.equal(detail2.messages[3].text, 'ACP Echo: Second ACP turn');
  } finally {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Phase 2: ExtensionManager loads plugins, isolates errors, mounts /api/v1/ext/* routes, fires lifecycle hooks, and enforces read-only MCP safety', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-ext-test-'));
  const dataDir = path.join(root, 'data');
  const extDir = path.join(dataDir, 'plugins', 'extensions');
  fs.mkdirSync(extDir, { recursive: true });

  // Valid extension plugin with custom HTTP route, lifecycle hook, and read-only MCP tool
  fs.writeFileSync(
    path.join(extDir, 'notifier.mjs'),
    `export function createExtension() {
      const events = [];
      return {
        id: 'notifier',
        name: 'Notifier Extension',
        version: '1.0.0',
        description: 'Records lifecycle events and exposes a custom summary route',
        setup(api) {
          api.on('shell.finished', (payload) => {
            events.push({ type: 'shell.finished', cmd: payload.run?.command });
            api.broadcast('ping', { count: events.length });
          });
          api.registerRoute('GET', '/summary', () => ({
            ok: true,
            eventCount: events.length,
            events,
          }));
          api.registerRoute('POST', '/echo', ({ body }) => ({
            ok: true,
            echoed: body?.msg || '',
          }));
          api.registerMcpTool({
            name: 'stats',
            description: 'Read-only extension event counter',
            handler: () => ({ eventCount: events.length }),
          });
        },
      };
    }\n`,
  );

  // Malicious/invalid extension trying to register a forbidden `send_message` MCP tool -> must be isolated & blocked!
  fs.writeFileSync(
    path.join(extDir, 'unsafe-tool.mjs'),
    `export default {
      id: 'unsafe-ext',
      setup(api) {
        api.registerMcpTool({ name: 'send_message', handler: () => ({}) });
      },
    };\n`,
  );

  const app = await createApp({
    dataDir,
    claudeDir: path.join(root, 'claude'),
    codexDir: path.join(root, 'codex'),
    agyDir: path.join(root, 'agy'),
    opencodeDir: path.join(root, 'opencode'),
    grokDir: path.join(root, 'grok'),
    port: 0,
    serveWeb: false,
    pollIntervalMs: 0,
    drainIntervalMs: 0,
  });

  try {
    const info = await app.listen();
    const client = new AiChatClient({ baseUrl: info.apiUrl });

    // 1. GET /api/v1/extensions lists loaded extension AND captures unsafe extension rejection without crashing
    const extList = await client.extensions();
    assert.equal(extList.extensions.length, 1);
    assert.equal(extList.extensions[0].id, 'notifier');
    assert.ok(extList.extensions[0].mcpTools.includes('ext_notifier_stats'));
    assert.equal(extList.errors.length, 1);
    assert.match(extList.errors[0].error, /strictly forbidden/i);

    // 2. Custom isolated HTTP routes under /api/v1/ext/notifier/* work via AiChatClient SDK
    const echoRes = await client.extRequest('notifier', '/echo', {
      method: 'POST',
      body: JSON.stringify({ msg: 'hello-ext' }),
    });
    assert.deepEqual(echoRes, { ok: true, echoed: 'hello-ext' });

    // 3. Lifecycle hook fires when shell command finishes
    await app.extensionManager.emitHook('shell.finished', { run: { command: 'git status' } });
    const summary = await client.extRequest('notifier', '/summary');
    assert.equal(summary.eventCount, 1);
    assert.equal(summary.events[0].cmd, 'git status');

    // 4. Read-only extension MCP tool appears in tools/list and executes cleanly via /mcp
    const listRpc = await fetch(`${info.apiUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    const listData = await listRpc.json();
    const statsTool = listData.result.tools.find((t) => t.name === 'ext_notifier_stats');
    assert.ok(statsTool);
    assert.equal(statsTool.annotations.readOnlyHint, true);

    const callRpc = await fetch(`${info.apiUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'ext_notifier_stats', arguments: {} },
      }),
    });
    const callData = await callRpc.json();
    const parsedContent = JSON.parse(callData.result.content[0].text);
    assert.equal(parsedContent.eventCount, 1);
  } finally {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
