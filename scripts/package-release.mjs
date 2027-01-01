#!/usr/bin/env node
/**
 * Builds the zero-dependency Server Package tarball + SHA256SUMS.txt.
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

const hash = crypto.createHash('sha256').update(fs.readFileSync(archivePath)).digest('hex');
const sumsPath = path.join(distDir, 'SHA256SUMS.txt');
fs.writeFileSync(sumsPath, `${hash}  ${archiveName}\n`, 'utf8');

console.log(`Packaged: ${archivePath}`);
console.log(`SHA-256:  ${hash}`);
console.log(`Verify:   shasum -a 256 -c dist/SHA256SUMS.txt`);
