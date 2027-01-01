import fs from 'node:fs';
import path from 'node:path';
import { BaseAdapter } from '../interface.js';
import { focusTerminalByTty } from '../../services/terminal-launcher.js';
import { detectClaudeBilling } from './billing.js';
import { scanClaudeSessionSummary, parseClaudeSessionFull } from './parser.js';
import { inspectClaudeRuntimes } from './runtime.js';
import {
  classifyTerminalScreen,
  deliverToItermSession,
  deliverViaClaudeResume,
  focusItermSession,
  hibernateClaudeSession,
  readItermScreen,
  sendItermControlChar,
  wakeClaudeSession,
  writeItermText,
} from './delivery.js';

const ACTIVE_WINDOW_MS = 15_000;

export class ClaudeCodeAdapter extends BaseAdapter {
  constructor(config) {
    super('claude-code', 'Claude Code');
    this.config = config;
    this.projectsDir = path.join(config.claudeDir, 'projects');
    this.sessionsDir = path.join(config.claudeDir, 'sessions');
  }

  getWatchPaths() {
    const paths = [];
    if (fs.existsSync(this.projectsDir)) paths.push(this.projectsDir);
    if (fs.existsSync(this.sessionsDir)) paths.push(this.sessionsDir);
    return paths;
  }

  /**
   * Lists all Claude Code JSONL session descriptors sorted by mtimeMs DESC (newest first).
   * Strictly read-only.
   */
  async listSessionFiles() {
    const descriptors = [];
    if (!fs.existsSync(this.projectsDir)) return descriptors;

    let projectDirs;
    try {
      projectDirs = await fs.promises.readdir(this.projectsDir, { withFileTypes: true });
    } catch {
      return descriptors;
    }

    for (const dirent of projectDirs) {
      if (!dirent.isDirectory() || dirent.name.startsWith('.')) continue;
      const projPath = path.join(this.projectsDir, dirent.name);
      let files;
      try {
        files = await fs.promises.readdir(projPath, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const f of files) {
        if (f.isFile() && f.name.endsWith('.jsonl')) {
          const filePath = path.join(projPath, f.name);
          try {
            const stat = await fs.promises.stat(filePath);
            descriptors.push({
              adapterId: this.id,
              sessionId: f.name.slice(0, -'.jsonl'.length),
              parentSessionId: null,
              isSubagent: false,
              encodedProjectDir: dirent.name,
              filePath,
              size: stat.size,
              mtimeMs: stat.mtimeMs,
            });
          } catch {
            // file vanished mid-scan
          }
        } else if (f.isDirectory() && !f.name.startsWith('.') && f.name !== 'memory') {
          // Discover Claude Code subagent transcripts under <project>/<parentSessionId>/subagents/*.jsonl
          const subDir = path.join(projPath, f.name, 'subagents');
          if (!fs.existsSync(subDir)) continue;
          try {
            const subFiles = await fs.promises.readdir(subDir, { withFileTypes: true });
            for (const sf of subFiles) {
              if (!sf.isFile() || !sf.name.endsWith('.jsonl')) continue;
              const sfPath = path.join(subDir, sf.name);
              const stat = await fs.promises.stat(sfPath);
              descriptors.push({
                adapterId: this.id,
                sessionId: `${f.name}::${sf.name.slice(0, -'.jsonl'.length)}`,
                parentSessionId: f.name,
                isSubagent: true,
                encodedProjectDir: dirent.name,
                filePath: sfPath,
                size: stat.size,
                mtimeMs: stat.mtimeMs,
              });
            }
          } catch {
            // ignore unreadable subagents dir
          }
        }
      }
    }

    descriptors.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return descriptors;
  }

  async readSessionSummary(descriptor) {
    return scanClaudeSessionSummary(descriptor);
  }

  async readSessionDetail(descriptor) {
    return parseClaudeSessionFull(descriptor.filePath);
  }

  async inspectRuntimes() {
    return inspectClaudeRuntimes({ claudeDir: this.config.claudeDir });
  }

  detectBilling(summary = null) {
    return detectClaudeBilling({
      claudeDir: this.config.claudeDir,
      model: summary?.model || null,
    });
  }

  /**
   * Classifies a session into a canonical `attention` state:
   * - `needs_approval`: live session waiting on a non-AskUserQuestion tool permission approval
   * - `needs_input`: assistant asked a question (`AskUserQuestion`) or finished a turn asking for user input
   * - `running`: live session actively producing output / waiting on tool execution
   * - `error`: last assistant turn failed with an error
   * - `idle`: live session idle at prompt
   * - `ended`: no live process attached
   */
  classifyState(summary, runtime) {
    const isLive = Boolean(runtime);
    const now = Date.now();
    const ageMs = now - (summary.mtimeMs || 0);

    if (summary.pendingChoice) {
      return {
        attention: 'needs_input',
        pendingPrompt: summary.pendingChoice,
        reason: 'AskUserQuestion tool call awaiting selection',
      };
    }

    // Unresolved non-question tool call on a live session that has paused > 4s is likely awaiting approval
    if (isLive && summary.pendingTools && summary.pendingTools.length > 0) {
      const pendingTool = summary.pendingTools[summary.pendingTools.length - 1];
      if (ageMs > 4000) {
        return {
          attention: 'needs_approval',
          pendingPrompt: {
            kind: 'approval',
            toolUseId: pendingTool.id,
            toolName: pendingTool.name,
            input: pendingTool.input,
          },
          reason: `Tool "${pendingTool.name}" awaiting approval`,
        };
      }
      return {
        attention: 'running',
        pendingPrompt: null,
        reason: `Executing tool "${pendingTool.name}"`,
      };
    }

    if (summary.lastAssistantError) {
      return {
        attention: 'error',
        pendingPrompt: null,
        reason: 'Last assistant response was an error',
      };
    }

    if (!isLive) {
      return {
        attention: 'ended',
        pendingPrompt: null,
        reason: 'Process is no longer running',
      };
    }

    if (summary.lastEventRole === 'user' || ageMs < ACTIVE_WINDOW_MS) {
      return {
        attention: 'running',
        pendingPrompt: null,
        reason: 'Active turn in progress',
      };
    }

    // Heuristic: assistant's last text ends with a question mark -> waiting for user reply
    const trimmedPreview = (summary.lastPreview || '').trim();
    if (summary.lastEventRole === 'assistant' && /[?？]\s*$/.test(trimmedPreview)) {
      return {
        attention: 'needs_input',
        pendingPrompt: {
          kind: 'reply',
          question: trimmedPreview,
        },
        reason: 'Assistant ended with a question',
      };
    }

    return {
      attention: 'idle',
      pendingPrompt: null,
      reason: 'Waiting at prompt',
    };
  }

  async deliverMessage(session, queueItem, hooks = {}) {
    if (!session.hibernated && session.runtimeKind === 'iterm' && session.runtime?.iterm?.itermSessionId) {
      return deliverToItermSession({
        itermSessionId: session.runtime.iterm.itermSessionId,
        item: queueItem,
      });
    }

    // Hibernated, background, or ended session: attach headlessly via official `claude --resume -p`
    // without needing to open a terminal window!
    if (queueItem.kind === 'approve' || queueItem.kind === 'deny') {
      return {
        ok: false,
        error: 'Permission approval requires an active interactive terminal session.',
      };
    }

    return deliverViaClaudeResume({
      sessionId: session.id,
      cwd: session.hibernated?.cwd || session.projectPath,
      text: queueItem.text,
      model: session.model,
      permissionMode: session.permissionMode,
      onBackgroundComplete: hooks.onBackgroundComplete || null,
      onBackgroundFailure: hooks.onBackgroundFailure || null,
    });
  }

  async controlSession(session, action) {
    const itermId = session.runtime?.iterm?.itermSessionId || session.hibernated?.itermSessionId;

    if (action.type === 'focus_iterm' || action.type === 'jump_to_terminal') {
      return focusTerminalByTty({
        tty: session.runtime?.tty || session.hibernated?.tty || null,
        itermSessionId: itermId || null,
        focusItermFn: focusItermSession,
      });
    }

    if (action.type === 'interrupt') {
      if (session.runtimeKind === 'iterm' && itermId) {
        const screen = await readItermScreen(itermId);
        const cls = classifyTerminalScreen(screen || '');
        if (cls.state !== 'busy') {
          return {
            ok: false,
            error: `Stopped before interrupting: terminal is "${cls.state}" (${cls.reason})`,
          };
        }
        // Prefer Escape (ASCII 27) first — Claude Code's native stop-thinking key (keeps session alive)
        const escOk = await sendItermControlChar(itermId, 27);
        if (escOk) {
          await new Promise((r) => setTimeout(r, 300));
          const screenAfterEsc = await readItermScreen(itermId);
          if (screenAfterEsc !== screen) {
            return { ok: true, data: { method: 'escape', screenChanged: true } };
          }
        }
        // Fallback to Ctrl+C (ASCII 3) if Escape did not change screen
        const ok = await sendItermControlChar(itermId, 3);
        if (!ok) return { ok: false, error: 'Failed to send interrupt signal to iTerm2 session.' };
        await new Promise((r) => setTimeout(r, 300));
        const screenAfter = await readItermScreen(itermId);
        return { ok: true, data: { method: 'ctrl_c', screenChanged: screenAfter !== screen } };
      }
      if (session.runtime?.pid) {
        try {
          process.kill(session.runtime.pid, 'SIGINT');
          return { ok: true, data: { method: 'sigint' } };
        } catch (err) {
          return { ok: false, error: err.message };
        }
      }
      return { ok: false, error: 'No running process to interrupt.' };
    }

    if (action.type === 'switch_model' && action.model) {
      if (session.runtimeKind === 'iterm' && itermId) {
        const screen = await readItermScreen(itermId);
        const cls = classifyTerminalScreen(screen || '');
        if (cls.state !== 'prompt_ready') {
          return {
            ok: false,
            error: `Cannot switch model while terminal is "${cls.state}" (${cls.reason})`,
          };
        }
        const ok = await writeItermText(itermId, `/model ${action.model}`, { newline: true });
        if (!ok) return { ok: false, error: 'Failed to send /model command.' };
        await new Promise((r) => setTimeout(r, 300));
        const screenAfter = await readItermScreen(itermId);
        if (screenAfter === screen) {
          return { ok: false, error: 'Terminal screen did not change after /model command.' };
        }
        action.store?.updateSessionMeta(session.id, { modelOverride: String(action.model) });
        return { ok: true, data: { model: action.model } };
      }
      action.store?.updateSessionMeta(session.id, { modelOverride: String(action.model) });
      return { ok: true, data: { model: action.model, appliesOnNextResume: true } };
    }

    if (action.type === 'switch_mode' && action.mode) {
      if (session.runtimeKind === 'iterm' && itermId) {
        const screen = await readItermScreen(itermId);
        const cls = classifyTerminalScreen(screen || '');
        if (cls.state !== 'prompt_ready') {
          return {
            ok: false,
            error: `Cannot switch permission mode while terminal is "${cls.state}" (${cls.reason})`,
          };
        }
        const ok = await writeItermText(itermId, `/permissions ${action.mode}`, { newline: true });
        if (!ok) return { ok: false, error: 'Failed to send permission mode command.' };
        await new Promise((r) => setTimeout(r, 300));
        const screenAfter = await readItermScreen(itermId);
        if (screenAfter === screen) {
          return { ok: false, error: 'Terminal screen did not change after permission mode command.' };
        }
        action.store?.updateSessionMeta(session.id, { permissionModeOverride: String(action.mode) });
        return { ok: true, data: { mode: action.mode } };
      }
      action.store?.updateSessionMeta(session.id, { permissionModeOverride: String(action.mode) });
      return { ok: true, data: { mode: action.mode, appliesOnNextResume: true } };
    }

    if (action.type === 'hibernate') {
      return hibernateClaudeSession({
        session,
        store: action.store,
        closeTerminal: action.closeTerminal !== false,
      });
    }

    if (action.type === 'wake') {
      return wakeClaudeSession({ session, store: action.store });
    }

    return { ok: false, error: `Unsupported control action: ${action.type}` };
  }
}
