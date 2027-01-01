import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { BaseAdapter } from '../interface.js';
import { resolveCliBinary, resolveSafeCwd } from '../../services/cli-spawn.js';

/**
 * Read-only adapter for opencode sessions (~/.local/share/opencode/storage/session).
 * Degrades cleanly to zero sessions when opencode is not installed.
 */
export class OpenCodeAdapter extends BaseAdapter {
  constructor(config = {}) {
    super('opencode', 'opencode');
    this.baseDir = path.resolve(
      config.opencodeDir ||
        process.env.AI_CHAT_OPENCODE_HOME ||
        path.join(os.homedir(), '.local', 'share', 'opencode', 'storage', 'session'),
    );
  }

  getWatchPaths() {
    return fs.existsSync(this.baseDir) ? [this.baseDir] : [];
  }

  async listSessionFiles() {
    const descriptors = [];
    if (!fs.existsSync(this.baseDir)) return descriptors;

    const walk = (dir) => {
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full);
        else if (e.isFile() && e.name.endsWith('.json')) {
          try {
            const stat = fs.statSync(full);
            descriptors.push({
              adapterId: this.id,
              sessionId: `opencode:${path.basename(e.name, '.json')}`,
              filePath: full,
              size: stat.size,
              mtimeMs: stat.mtimeMs,
            });
          } catch {
            // ignore
          }
        }
      }
    };
    walk(this.baseDir);
    descriptors.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return descriptors;
  }

  async readSessionSummary(descriptor) {
    try {
      const data = JSON.parse(await fs.promises.readFile(descriptor.filePath, 'utf8'));
      const projectPath = data.directory || data.cwd || this.baseDir;
      return {
        sessionId: descriptor.sessionId,
        adapterId: this.id,
        filePath: descriptor.filePath,
        size: descriptor.size,
        mtimeMs: descriptor.mtimeMs,
        projectId: projectPath,
        projectPath,
        projectName: path.basename(projectPath.replace(/\/+$/, '')) || 'opencode',
        gitBranch: data.branch || null,
        defaultTitle: (data.title || descriptor.sessionId).slice(0, 80),
        lastPreview: data.summary || '',
        startedAt: data.time?.created ? new Date(data.time.created).toISOString() : new Date(descriptor.mtimeMs).toISOString(),
        lastActivityAt: data.time?.updated ? new Date(data.time.updated).toISOString() : new Date(descriptor.mtimeMs).toISOString(),
        model: data.model || 'opencode',
        permissionMode: 'default',
        usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, totalTokens: 0, costUSD: 0 },
        lastEventRole: null,
        pendingTools: [],
        pendingChoice: null,
      };
    } catch {
      return null;
    }
  }

  async readSessionDetail(descriptor) {
    const summary = await this.readSessionSummary(descriptor);
    return {
      cwd: summary?.projectPath || null,
      gitBranch: summary?.gitBranch || null,
      permissionMode: 'default',
      model: summary?.model || 'opencode',
      messages: [],
      timeline: [],
      pendingTools: [],
      pendingChoice: null,
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, totalTokens: 0, costUSD: 0, byModel: [] },
    };
  }

  async deliverMessage(session, item) {
    const rawId = String(session.id || '').replace(/^opencode:/, '');
    const cwd = resolveSafeCwd(session.projectPath);
    const bin = resolveCliBinary('opencode');
    return new Promise((resolve) => {
      const child = spawn(bin, ['run', '--session', rawId, String(item.text || '')], {
        cwd,
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: process.platform === 'win32',
      });
      let stderr = '';
      child.stderr?.on('data', (c) => {
        stderr += c.toString('utf8');
      });
      child.on('error', (err) => resolve({ ok: false, error: `opencode CLI unavailable: ${err.message}` }));
      child.on('close', (code) => {
        if (code === 0) {
          resolve({ ok: true, status: 'read_by_ai', deliveryMethod: 'headless', wokeIn: 'headless_delivery' });
        } else {
          resolve({ ok: false, error: stderr.trim().slice(0, 400) || `opencode exited with ${code}` });
        }
      });
    });
  }
}
