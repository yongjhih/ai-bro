#!/usr/bin/env node
/**
 * Builds the zero-dependency Server Package tarball + unified SHA256SUMS.txt
 * (covering both Server tarballs and any Desktop .dmg artifacts present in dist/).
 * Usage: node scripts/package-release.mjs
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.resolve(new URL('..', import.meta.url).pathname);
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const distDir = path.join(root, 'dist');
fs.mkdirSync(distDir, { recursive: true });

const archiveName = `ai-chat-server-${pkg.version}.tar.gz`;
const archivePath = path.join(distDir, archiveName);

const includes = ['bin', 'src', 'skills', 'package.json', 'README.md', 'GLOSSARY.md', 'LICENSE'];
if (fs.existsSync(path.join(root, 'web', 'dist'))) {
  includes.push('web/dist');
}

execFileSync('tar', ['-czf', archivePath, ...includes], { cwd: root, stdio: 'inherit' });

const artifacts = fs
  .readdirSync(distDir)
  .filter((f) => /\.(tar\.gz|dmg)$/.test(f))
  .sort();

const lines = artifacts.map((name) => {
  const digest = crypto.createHash('sha256').update(fs.readFileSync(path.join(distDir, name))).digest('hex');
  return `${digest}  ${name}`;
});

const sumsPath = path.join(distDir, 'SHA256SUMS.txt');
fs.writeFileSync(sumsPath, `${lines.join('\n')}\n`, 'utf8');

console.log(`Packaged: ${archivePath}`);
for (const line of lines) {
  console.log(`SHA-256:  ${line}`);
}
console.log(`Verify:   (cd dist && shasum -a 256 -c SHA256SUMS.txt)`);
