import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveConfig } from '../src/config.js';
import { StateStore } from '../src/state/store.js';
import { ShellRunnerService } from '../src/services/shell-runner.js';
import { createApp } from '../src/server/http.js';

function waitForRunFinished(runner, runId, timeoutMs = 10_000) {
  return new Promise((resolve, reject) => {
    const existing = runner.store.getShellRun(runId);
    if (existing && existing.status !== 'running') return resolve(existing);
    const timer = setTimeout(() => {
      runner.off('run.finished', onFinished);
      reject(new Error(`Timed out waiting for shell run ${runId}`));
    }, timeoutMs);
    const onFinished = (run) => {
      if (run?.id === runId) {
        clearTimeout(timer);
        runner.off('run.finished', onFinished);
        resolve(run);
      }
    };
    runner.on('run.finished', onFinished);
  });
}

test('ShellRunnerService executes commands in cwd, captures stdout/stderr & exit codes, and truncates safely', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-shell-test-'));
  const workDir = path.join(root, 'workspace');
  fs.mkdirSync(workDir, { recursive: true });
  const config = resolveConfig({ dataDir: path.join(root, 'data') });
  const store = new StateStore(config);
  const runner = new ShellRunnerService({ store, maxOutputBytes: 128 });

  try {
    // 1. Successful command in project cwd
    const run1 = runner.runCommand({
      sessionId: 'sess-1',
      command: 'node -e "console.log(process.cwd()); console.error(\'warn-line\')"',
      cwd: workDir,
    });
    const done1 = await waitForRunFinished(runner, run1.id);
    assert.equal(done1.status, 'completed');
    assert.equal(done1.exitCode, 0);
    assert.ok(done1.output.includes(path.basename(workDir)));
    assert.ok(done1.output.includes('warn-line'));
    assert.equal(done1.truncated, false);

    // 2. Non-zero exit code marks run as failed
    const run2 = runner.runCommand({
      sessionId: 'sess-1',
      command: 'node -e "console.log(\'boom\'); process.exit(7)"',
      cwd: workDir,
    });
    const done2 = await waitForRunFinished(runner, run2.id);
    assert.equal(done2.status, 'failed');
    assert.equal(done2.exitCode, 7);
    assert.ok(done2.output.includes('boom'));

    // 3. Bounded output cap sets truncated=true
    const run3 = runner.runCommand({
      sessionId: 'sess-1',
      command: 'node -e "console.log(\'A\'.repeat(1000))"',
      cwd: workDir,
    });
    const done3 = await waitForRunFinished(runner, run3.id);
    assert.equal(done3.status, 'completed');
    assert.equal(done3.truncated, true);
    assert.ok(done3.output.length <= 128);

    // 4. Reloading StateStore recovers any stale running record cleanly
    const stale = store.addShellRun({
      sessionId: 'sess-1',
      command: 'sleep 999',
      cwd: workDir,
      status: 'running',
    });
    const reloaded = new StateStore(config);
    const recovered = reloaded.getShellRun(stale.id);
    assert.equal(recovered.status, 'cancelled');
    assert.match(recovered.error || '', /restart/i);
  } finally {
    runner.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('ShellRunnerService supports cancelling a long-running command mid-flight', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-shell-cancel-'));
  const config = resolveConfig({ dataDir: path.join(root, 'data') });
  const store = new StateStore(config);
  const runner = new ShellRunnerService({ store });

  try {
    const run = runner.runCommand({
      sessionId: 'sess-cancel',
      command: 'node -e "setTimeout(() => {}, 30000)"',
      cwd: root,
    });
    assert.equal(runner.isRunning(run.id), true);
    const cancelled = runner.cancelRun(run.id);
    assert.equal(cancelled, true);
    const finished = await waitForRunFinished(runner, run.id);
    assert.equal(finished.status, 'cancelled');
    assert.equal(runner.isRunning(run.id), false);
  } finally {
    runner.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('HTTP /api/sessions/:id/shell runs, lists, embeds in session detail, and deletes shell runs without touching ~/.claude', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-shell-http-'));
  const claudeDir = path.join(root, 'claude');
  const projectDir = path.join(root, 'my-repo');
  fs.mkdirSync(path.join(claudeDir, 'projects', '-tmp-my-repo'), { recursive: true });
  fs.mkdirSync(projectDir, { recursive: true });

  const sid = 'aaaaaaaa-1111-4222-8333-444444444444';
  const transcriptPath = path.join(claudeDir, 'projects', '-tmp-my-repo', `${sid}.jsonl`);
  fs.writeFileSync(
    transcriptPath,
    JSON.stringify({
      type: 'user',
      uuid: 'u1',
      sessionId: sid,
      cwd: projectDir,
      timestamp: '2027-01-02T00:00:00.000Z',
      message: { role: 'user', content: 'Hello Claude' },
    }) + '\n',
    'utf8',
  );
  const beforeTranscriptStat = fs.statSync(transcriptPath).mtimeMs;

  const app = await createApp({
    dataDir: path.join(root, 'data'),
    claudeDir,
    codexDir: path.join(root, 'codex'),
    agyDir: path.join(root, 'agy'),
    opencodeDir: path.join(root, 'opencode'),
    port: 0,
    serveWeb: false,
  });

  try {
    await app.index.scan({ progressive: false });
    const info = await app.listen();
    const base = info.apiUrl;

    // Empty command rejected with 400
    const badRes = await fetch(`${base}/api/sessions/${encodeURIComponent(sid)}/shell`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: '   ' }),
    });
    assert.equal(badRes.status, 400);

    // Run valid command
    const runRes = await fetch(`${base}/api/sessions/${encodeURIComponent(sid)}/shell`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: 'node -e "console.log(\'hello-from-bang\')"' }),
    });
    assert.equal(runRes.status, 200);
    const runBody = await runRes.json();
    assert.equal(runBody.ok, true);
    assert.ok(runBody.run.id);

    await waitForRunFinished(app.shellRunner, runBody.run.id);

    // Session detail includes shellRuns
    const detailRes = await fetch(`${base}/api/sessions/${encodeURIComponent(sid)}`);
    assert.equal(detailRes.status, 200);
    const detail = await detailRes.json();
    assert.equal(detail.shellRuns.length, 1);
    assert.equal(detail.shellRuns[0].status, 'completed');
    assert.ok(detail.shellRuns[0].output.includes('hello-from-bang'));

    // Delete shell run
    const delRes = await fetch(
      `${base}/api/sessions/${encodeURIComponent(sid)}/shell/${encodeURIComponent(runBody.run.id)}`,
      { method: 'DELETE' },
    );
    assert.equal(delRes.status, 200);

    const listRes = await fetch(`${base}/api/sessions/${encodeURIComponent(sid)}/shell`);
    const listBody = await listRes.json();
    assert.equal(listBody.runs.length, 0);

    // Strict read-only invariant on ~/.claude transcript
    assert.equal(fs.statSync(transcriptPath).mtimeMs, beforeTranscriptStat);
  } finally {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
