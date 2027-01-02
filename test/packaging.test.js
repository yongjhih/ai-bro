import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.resolve(new URL('..', import.meta.url).pathname);

test('macOS desktop bundle templates declare required bundle metadata and entitlements', () => {
  const plist = fs.readFileSync(path.join(root, 'desktop', 'macos', 'Info.plist.template'), 'utf8');
  assert.match(plist, /<key>CFBundleIdentifier<\/key>\s*<string>io\.github\.yongjhih\.ai-chat<\/string>/);
  assert.match(plist, /<key>CFBundleExecutable<\/key>\s*<string>ai-chat<\/string>/);
  assert.match(plist, /<key>NSLocalNetworkUsageDescription<\/key>/);
  assert.match(plist, /<key>NSAllowsLocalNetworking<\/key>\s*<true\/>/);

  const entitlements = fs.readFileSync(path.join(root, 'desktop', 'macos', 'entitlements.plist'), 'utf8');
  assert.match(entitlements, /com\.apple\.security\.cs\.allow-jit/);
  assert.match(entitlements, /com\.apple\.security\.network\.server/);
  assert.match(entitlements, /com\.apple\.security\.network\.client/);
});

test('package-release.mjs builds server tarball and verifiable SHA256SUMS.txt', () => {
  execFileSync('node', [path.join(root, 'scripts', 'package-release.mjs')], { cwd: root, stdio: 'pipe' });
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const distDir = path.join(root, 'dist');
  const archiveName = `ai-chat-server-${pkg.version}.tar.gz`;
  const archivePath = path.join(distDir, archiveName);
  assert.ok(fs.existsSync(archivePath), 'Expected server tarball to exist');

  const sums = fs.readFileSync(path.join(distDir, 'SHA256SUMS.txt'), 'utf8');
  const expectedHash = crypto.createHash('sha256').update(fs.readFileSync(archivePath)).digest('hex');
  assert.ok(sums.includes(`${expectedHash}  ${archiveName}`), 'SHA256SUMS.txt must contain server tarball hash');
});

test('macOS Swift desktop launcher typechecks cleanly on darwin', { skip: process.platform !== 'darwin' }, () => {
  const swiftSrc = path.join(root, 'desktop', 'macos', 'Sources', 'main.swift');
  execFileSync('swiftc', ['-typecheck', '-framework', 'AppKit', '-framework', 'WebKit', swiftSrc], {
    cwd: root,
    stdio: 'pipe',
  });
});

test('GitHub Pages docs/app bundle uses /ai-chat/app/ base path and all referenced assets exist', () => {
  const appDir = path.join(root, 'docs', 'app');
  for (const htmlFile of ['index.html', '404.html']) {
    const html = fs.readFileSync(path.join(appDir, htmlFile), 'utf8');
    assert.ok(
      !/(?:src|href)="\/assets\//.test(html),
      `${htmlFile} must not reference root /assets/ (would 404 on GitHub Pages subpath)`,
    );
    const assetMatches = [...html.matchAll(/(?:src|href)="\/ai-chat\/app\/(assets\/[^"]+)"/g)];
    assert.ok(assetMatches.length >= 2, `${htmlFile} must reference /ai-chat/app/assets/* JS & CSS`);
    for (const m of assetMatches) {
      const assetPath = path.join(appDir, m[1]);
      assert.ok(fs.existsSync(assetPath), `Missing referenced GitHub Pages asset: ${m[1]}`);
    }
  }
});
