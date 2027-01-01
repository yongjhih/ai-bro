import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server/http.js';
import {
  detectGithubRepoFromPath,
  extractMentionedPrs,
  getGithubPrDetail,
} from '../src/services/integrations.js';
import { fetchLinkPreview } from '../src/services/link-preview.js';

function makeTempFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-pr15-'));
  const claudeDir = path.join(root, 'claude');
  const dataDir = path.join(root, 'data');
  const projectDir = path.join(root, 'repo-sample');
  fs.mkdirSync(path.join(projectDir, '.git'), { recursive: true });
  fs.writeFileSync(
    path.join(projectDir, '.git', 'config'),
    '[remote "origin"]\n\turl = git@github.com:acme/widget.git\n',
  );
  const projKey = projectDir.replaceAll(path.sep, '-');
  fs.mkdirSync(path.join(claudeDir, 'projects', projKey), { recursive: true });
  fs.mkdirSync(path.join(claudeDir, 'sessions'), { recursive: true });
  const sid = '55555555-5555-5555-5555-555555555555';
  fs.writeFileSync(
    path.join(claudeDir, 'projects', projKey, `${sid}.jsonl`),
    [
      JSON.stringify({
        type: 'user',
        uuid: 'u1',
        sessionId: sid,
        cwd: projectDir,
        timestamp: '2027-01-01T10:00:00Z',
        message: {
          role: 'user',
          content: 'Please review PR #42 and https://github.com/octo/demo/pull/9',
        },
      }),
      JSON.stringify({
        type: 'assistant',
        uuid: 'a1',
        parentUuid: 'u1',
        sessionId: sid,
        cwd: projectDir,
        timestamp: '2027-01-01T10:01:00Z',
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: 'PR #42 looks great, also checked PR #7.' }],
        },
      }),
    ].join('\n') + '\n',
  );
  return { root, claudeDir, dataDir, projectDir, sid };
}

test('File uploads save under ~/.ai-chat/uploads (never ~/.claude) and serve safely', async () => {
  const { root, claudeDir, dataDir, sid } = makeTempFixture();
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
    const samplePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64');
    const upRes = await fetch(`${base}/api/uploads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'screenshot 測試.png',
        mimeType: 'image/png',
        dataBase64: samplePng,
      }),
    });
    assert.equal(upRes.status, 201);
    const { upload } = await upRes.json();
    assert.equal(upload.isImage, true);
    assert.ok(upload.localPath.startsWith(path.join(dataDir, 'uploads')));
    assert.ok(!upload.localPath.startsWith(claudeDir));
    assert.ok(fs.existsSync(upload.localPath));

    const getRes = await fetch(`${base}${upload.url}`);
    assert.equal(getRes.status, 200);
    assert.equal(getRes.headers.get('content-type'), 'image/png');
    assert.equal(getRes.headers.get('x-content-type-options'), 'nosniff');
    assert.match(getRes.headers.get('content-security-policy') || '', /sandbox/);

    // Path traversal blocked
    const badRes = await fetch(`${base}/api/uploads/..%2F../etc/passwd`);
    assert.equal(badRes.status, 404);

    // Session detail exposes githubRepo & mentionedPrs
    const sessRes = await (await fetch(`${base}/api/sessions/${sid}`)).json();
    assert.equal(sessRes.githubRepo, 'acme/widget');
    assert.equal(sessRes.mentionedPrs.length, 3);
    assert.deepEqual(
      sessRes.mentionedPrs.map((p) => `${p.repo}#${p.number}`),
      ['acme/widget#42', 'octo/demo#9', 'acme/widget#7'],
    );
  } finally {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('extractMentionedPrs & getGithubPrDetail parse refs and degrade gracefully', async () => {
  const { root, projectDir } = makeTempFixture();
  try {
    assert.equal(detectGithubRepoFromPath(projectDir), 'acme/widget');
    const prs = extractMentionedPrs(
      [{ text: 'Merged PR #14 and https://github.com/acme/widget/pull/14 plus PR #3' }],
      projectDir,
    );
    assert.deepEqual(
      prs.map((p) => `${p.repo}#${p.number}`),
      ['acme/widget#14', 'acme/widget#3'],
    );

    const mockedOk = await getGithubPrDetail({
      repo: 'acme/widget',
      number: 99,
      runner: async () => ({
        stdout: JSON.stringify({
          number: 99,
          title: 'Add hover link preview',
          state: 'MERGED',
          isDraft: false,
          url: 'https://github.com/acme/widget/pull/99',
          headRefName: 'feat/preview',
          baseRefName: 'main',
          additions: 120,
          deletions: 10,
          changedFiles: 4,
          author: { login: 'dev' },
          body: 'Hover only preview card.',
        }),
      }),
    });
    assert.equal(mockedOk.available, true);
    assert.equal(mockedOk.pr.state, 'MERGED');
    assert.equal(mockedOk.pr.additions, 120);

    const missingGh = await getGithubPrDetail({
      repo: 'acme/widget',
      number: 100,
      runner: async () => {
        throw new Error('gh not installed');
      },
    });
    assert.equal(missingGh.available, false);
    assert.equal(missingGh.pr, null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('fetchLinkPreview extracts OG metadata, blocks private hosts, and enriches GitHub PRs', async () => {
  // 1. Private / loopback URL is safely skipped without fetching
  let fetchedPrivate = false;
  const priv = await fetchLinkPreview('http://127.0.0.1:9999/secret', {
    fetchFn: async () => {
      fetchedPrivate = true;
      throw new Error('should not fetch');
    },
  });
  assert.equal(fetchedPrivate, false);
  assert.equal(priv.kind, 'link');
  assert.match(priv.description, /skipped/i);

  // 2. General public URL extracts OG title/description/image
  const html = `<html><head>
    <meta property="og:title" content="Example Docs &amp; Guide" />
    <meta property="og:description" content="Fast local-first messenger." />
    <meta property="og:image" content="/og.png" />
    <meta property="og:site_name" content="Example" />
  </head><body></body></html>`;
  const og = await fetchLinkPreview('https://example.org/docs/start', {
    fetchFn: async () =>
      new Response(html, {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      }),
  });
  assert.equal(og.kind, 'link');
  assert.equal(og.title, 'Example Docs & Guide');
  assert.equal(og.description, 'Fast local-first messenger.');
  assert.equal(og.image, 'https://example.org/og.png');
  assert.equal(og.siteName, 'Example');

  // 3. GitHub PR URL returns rich github_pr preview via prFetcher
  const gh = await fetchLinkPreview('https://github.com/acme/widget/pull/501', {
    prFetcher: async ({ repo, number }) => ({
      available: true,
      pr: {
        repo,
        number,
        title: 'Support drag-and-drop uploads',
        state: 'OPEN',
        isDraft: false,
        url: `https://github.com/${repo}/pull/${number}`,
        headRefName: 'feat/uploads',
        baseRefName: 'main',
        additions: 88,
        deletions: 4,
        changedFiles: 3,
        author: 'alice',
        updatedAt: null,
        summary: '',
      },
    }),
  });
  assert.equal(gh.kind, 'github_pr');
  assert.equal(gh.pr.title, 'Support drag-and-drop uploads');
});
