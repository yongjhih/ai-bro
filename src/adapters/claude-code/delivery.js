import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveCliBinary, resolveSafeCwd } from '../../services/cli-spawn.js';

const execFileAsync = promisify(execFile);

/**
 * Classifies the bottom lines of a live terminal screen so ai-chat NEVER types blindly.
 * Returns one of: 'prompt_ready' | 'approval_menu' | 'choice_menu' | 'busy' | 'shell_prompt' | 'ambiguous'
 */
export function classifyTerminalScreen(screenText) {
  if (!screenText || typeof screenText !== 'string') {
    return { state: 'ambiguous', reason: 'Empty or unreadable terminal screen' };
  }
  const lines = screenText
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.trimEnd());
  const nonEmpty = lines.filter((l) => l.trim().length > 0);
  if (nonEmpty.length === 0) {
    return { state: 'ambiguous', reason: 'Terminal screen has no visible text' };
  }
  const tail = nonEmpty.slice(-14).join('\n');
  const lastLine = nonEmpty[nonEmpty.length - 1].trim();

  // 1. Busy / actively executing indicators (including Claude Code thinking spinners)
  if (/(esc to interrupt|ctrl\+c to interrupt|interrupt|thinking|working\.\.\.|brewing|pondering|[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏✶✻✽✢])/i.test(tail)) {
    return { state: 'busy', reason: 'Claude Code is actively processing a turn' };
  }

  // 2. Permission / approval prompt
  if (
    /(do you want to (proceed|allow|run|edit|create)|allow once|allow for this session|yes,\s*and don't ask|\(y\/n\)|approve\s*\/\s*deny)/i.test(
      tail,
    )
  ) {
    return { state: 'approval_menu', reason: 'Permission approval prompt detected' };
  }

  // 3. Multiple-choice menu (AskUserQuestion / interactive picker)
  if (
    /(enter to select|↑\/↓|arrow keys|select an option)/i.test(tail) ||
    (/^\s*[❯>]\s*\d+\./m.test(tail) && /^\s*\d+\.\s+/m.test(tail))
  ) {
    return { state: 'choice_menu', reason: 'Interactive multiple-choice menu detected' };
  }

  // 4. Bare OS shell prompt (Claude exited)
  if (/^([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+.*[%$#]|[\w~/-]+\s*[%$])\s*$/.test(lastLine)) {
    return { state: 'shell_prompt', reason: 'Terminal is at a shell prompt, not Claude Code' };
  }

  // 5. Claude Code interactive prompt ready
  if (
    /^[❯>]\s*$/.test(lastLine) ||
    /(shift\+tab|bypass permissions|accept edits|\? for shortcuts|╰─|─{8,})/i.test(tail)
  ) {
    return { state: 'prompt_ready', reason: 'Claude Code prompt is ready for input' };
  }

  return {
    state: 'ambiguous',
    reason: 'Unable to confirm terminal prompt state; refusing to inject input',
  };
}

function escapeAppleScriptString(str) {
  return String(str)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n');
}

export async function readItermScreen(itermSessionId, runner = execFileAsync) {
  const safeId = escapeAppleScriptString(itermSessionId);
  const script = `
    tell application "iTerm2"
      repeat with w in windows
        repeat with t in tabs of w
          repeat with s in sessions of t
            if (unique ID of s) is "${safeId}" then
              return contents of s
            end if
          end repeat
        end repeat
      end repeat
      return "__AI_CHAT_SESSION_NOT_FOUND__"
    end tell
  `;
  const { stdout } = await runner('osascript', ['-e', script], {
    timeout: 3000,
    maxBuffer: 4 * 1024 * 1024,
  });
  if (stdout.trim() === '__AI_CHAT_SESSION_NOT_FOUND__') {
    return null;
  }
  return stdout;
}

export async function writeItermText(itermSessionId, text, { newline = true } = {}, runner = execFileAsync) {
  const safeId = escapeAppleScriptString(itermSessionId);
  const safeText = escapeAppleScriptString(text);
  const nlClause = newline ? '' : ' newline NO';
  const script = `
    tell application "iTerm2"
      repeat with w in windows
        repeat with t in tabs of w
          repeat with s in sessions of t
            if (unique ID of s) is "${safeId}" then
              tell s to write text "${safeText}"${nlClause}
              return "OK"
            end if
          end repeat
        end repeat
      end repeat
      return "NOT_FOUND"
    end tell
  `;
  const { stdout } = await runner('osascript', ['-e', script], { timeout: 3000 });
  return stdout.trim() === 'OK';
}

export async function sendItermControlChar(itermSessionId, asciiCode, runner = execFileAsync) {
  const safeId = escapeAppleScriptString(itermSessionId);
  const script = `
    tell application "iTerm2"
      repeat with w in windows
        repeat with t in tabs of w
          repeat with s in sessions of t
            if (unique ID of s) is "${safeId}" then
              tell s to write text (ASCII character ${Number(asciiCode)}) newline NO
              return "OK"
            end if
          end repeat
        end repeat
      end repeat
      return "NOT_FOUND"
    end tell
  `;
  const { stdout } = await runner('osascript', ['-e', script], { timeout: 3000 });
  return stdout.trim() === 'OK';
}

export async function focusItermSession(itermSessionId, runner = execFileAsync) {
  const safeId = escapeAppleScriptString(itermSessionId);
  const script = `
    tell application "iTerm2"
      activate
      repeat with w in windows
        repeat with t in tabs of w
          repeat with s in sessions of t
            if (unique ID of s) is "${safeId}" then
              select t
              select s
              set index of w to 1
              return "OK"
            end if
          end repeat
        end repeat
      end repeat
      return "NOT_FOUND"
    end tell
  `;
  const { stdout } = await runner('osascript', ['-e', script], { timeout: 3000 });
  return stdout.trim() === 'OK';
}

export async function closeItermSession(itermSessionId, runner = execFileAsync) {
  const safeId = escapeAppleScriptString(itermSessionId);
  const script = `
    tell application "iTerm2"
      repeat with w in windows
        repeat with t in tabs of w
          repeat with s in sessions of t
            if (unique ID of s) is "${safeId}" then
              tell s to close
              return "OK"
            end if
          end repeat
        end repeat
      end repeat
      return "NOT_FOUND"
    end tell
  `;
  const { stdout } = await runner('osascript', ['-e', script], { timeout: 3000 });
  return stdout.trim() === 'OK';
}

function shellQuote(arg) {
  return `'${String(arg).replace(/'/g, `'\\''`)}'`;
}

/**
 * Safe delivery to a live iTerm2 Claude Code tab:
 * 1. Inspects screen BEFORE typing.
 * 2. Validates expected prompt state (queues if busy, STOPS if ambiguous/mismatched).
 * 3. Sends input to exact iTerm2 session unique ID.
 * 4. Inspects screen AFTER typing to verify acceptance.
 */
export async function deliverToItermSession({
  itermSessionId,
  item,
  readScreen = readItermScreen,
  writeText = writeItermText,
  verifyDelayMs = 450,
}) {
  const screenBefore = await readScreen(itermSessionId);
  if (screenBefore === null) {
    return {
      ok: false,
      error: 'Target iTerm2 tab/session no longer exists; cannot inject input safely.',
    };
  }

  const beforeClass = classifyTerminalScreen(screenBefore);

  if (item.kind === 'reply') {
    if (beforeClass.state === 'busy') {
      return { ok: false, shouldQueue: true, screenBefore, reason: beforeClass.reason };
    }
    if (beforeClass.state !== 'prompt_ready') {
      return {
        ok: false,
        ambiguous: true,
        screenBefore,
        error: `Stopped before sending reply: terminal state is "${beforeClass.state}" (${beforeClass.reason})`,
      };
    }
  } else if (item.kind === 'approve' || item.kind === 'deny') {
    if (beforeClass.state !== 'approval_menu') {
      return {
        ok: false,
        ambiguous: true,
        screenBefore,
        error: `Stopped before ${item.kind}: expected approval menu, saw "${beforeClass.state}" (${beforeClass.reason})`,
      };
    }
  } else if (item.kind === 'choice') {
    if (beforeClass.state !== 'choice_menu' && beforeClass.state !== 'prompt_ready') {
      return {
        ok: false,
        ambiguous: true,
        screenBefore,
        error: `Stopped before selecting option: expected choice menu, saw "${beforeClass.state}" (${beforeClass.reason})`,
      };
    }
  }

  let toSend = item.text;
  if (item.kind === 'approve') toSend = 'y';
  else if (item.kind === 'deny') toSend = 'n';
  else if (item.kind === 'choice' && item.payload?.optionIndex) {
    toSend = String(item.payload.optionIndex);
  }

  const wrote = await writeText(itermSessionId, toSend, { newline: true });
  if (!wrote) {
    return {
      ok: false,
      screenBefore,
      error: 'iTerm2 failed to accept input for target session.',
    };
  }

  if (verifyDelayMs > 0) {
    await new Promise((r) => setTimeout(r, verifyDelayMs));
  }

  const screenAfter = await readScreen(itermSessionId);
  const changed = screenAfter !== null && screenAfter !== screenBefore;
  const afterClass = classifyTerminalScreen(screenAfter || '');

  if (!changed) {
    return {
      ok: false,
      ambiguous: true,
      screenBefore,
      screenAfter,
      error: 'Terminal screen did not change after sending; please verify the iTerm2 tab directly.',
    };
  }

  return {
    ok: true,
    status: afterClass.state === 'busy' ? 'read_by_ai' : 'delivered',
    screenBefore,
    screenAfter,
  };
}

/**
 * Resumes an ended or background Claude Code session using official `claude --resume <id> -p <text>`.
 * Strictly never mutates ~/.claude directly — Claude Code CLI owns its own session state.
 */
export async function deliverViaClaudeResume({
  sessionId,
  cwd,
  text,
  model = null,
  permissionMode = null,
  spawnFn = spawn,
  startupGraceMs = 900,
  onBackgroundComplete = null,
  onBackgroundFailure = null,
}) {
  const args = ['--resume', sessionId, '-p', text, '--output-format', 'json'];
  if (model) args.push('--model', model);
  if (permissionMode && permissionMode !== 'default') {
    args.push('--permission-mode', permissionMode);
  }

  const safeCwd = resolveSafeCwd(cwd);
  const claudeBin = spawnFn === spawn ? resolveCliBinary('claude') : 'claude';

  return new Promise((resolve) => {
    let settled = false;
    let timer = null;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };

    const child = spawnFn(claudeBin, args, {
      cwd: safeCwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
      shell: process.platform === 'win32',
    });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      const msg = `Failed to invoke claude CLI: ${err.message}`;
      if (!settled) finish({ ok: false, error: msg });
      else onBackgroundFailure?.(msg);
    });
    child.on('close', (code) => {
      if (code === 0) {
        if (!settled) {
          finish({
            ok: true,
            status: 'read_by_ai',
            deliveryMethod: 'headless',
            wokeIn: 'headless_delivery',
            output: stdout.slice(0, 4000),
          });
        } else {
          onBackgroundComplete?.({ output: stdout.slice(0, 4000) });
        }
      } else {
        const msg = (stderr || stdout || `claude --resume exited with code ${code}`).trim().slice(0, 500);
        if (!settled) finish({ ok: false, error: msg });
        else onBackgroundFailure?.(msg);
      }
    });

    if (startupGraceMs > 0) {
      timer = setTimeout(() => {
        finish({
          ok: true,
          status: 'read_by_ai',
          deliveryMethod: 'headless',
          wokeIn: 'headless_delivery',
          background: true,
        });
      }, startupGraceMs);
    }
  });
}

export async function hibernateClaudeSession({
  session,
  store,
  closeTerminal = true,
  readScreen = readItermScreen,
  writeText = writeItermText,
  closeIterm = closeItermSession,
  killFn = (pid, sig) => process.kill(pid, sig),
  exitPollDelayMs = 200,
}) {
  const at = new Date().toISOString();
  const cwd = session.projectPath || process.cwd();
  const resumeCommand = `cd ${shellQuote(cwd)} && claude --resume ${shellQuote(session.id)}`;
  const info = {
    at,
    cwd,
    resumeCommand,
    runtimeKind: session.runtimeKind,
    previousPid: session.runtime?.pid || null,
    itermSessionId: session.runtime?.iterm?.itermSessionId || null,
    itermWindowId: session.runtime?.iterm?.windowId || null,
    itermTabIndex: session.runtime?.iterm?.tabIndex || null,
    tty: session.runtime?.tty || null,
    closedTerminal: false,
  };

  if (session.runtimeKind === 'iterm' && info.itermSessionId) {
    const screen = await readScreen(info.itermSessionId);
    const cls = classifyTerminalScreen(screen || '');
    if (cls.state === 'busy') {
      return {
        ok: false,
        error: 'Session is currently busy; interrupt or wait for it to finish before hibernating.',
      };
    }
    if (cls.state === 'prompt_ready') {
      await writeText(info.itermSessionId, '/exit', { newline: true });
      // Poll briefly so Claude Code exits cleanly before closing the iTerm2 tab
      let screenChanged = false;
      for (let attempt = 0; attempt < 5; attempt++) {
        await new Promise((r) => setTimeout(r, exitPollDelayMs));
        const screenAfter = await readScreen(info.itermSessionId);
        if (screenAfter !== screen) {
          screenChanged = true;
          if (screenAfter === null || classifyTerminalScreen(screenAfter).state === 'shell_prompt') {
            break;
          }
        }
      }
      if (!screenChanged) {
        return {
          ok: false,
          error: 'Terminal screen did not change after sending /exit; please check the iTerm2 tab.',
        };
      }
    } else if (cls.state === 'ambiguous') {
      return {
        ok: false,
        error: `Stopped before hibernating: terminal state is ambiguous (${cls.reason})`,
      };
    }

    // Close the idle iTerm2 terminal tab to free both Claude and terminal memory when requested
    if (closeTerminal) {
      try {
        const closed = await closeIterm(info.itermSessionId);
        info.closedTerminal = Boolean(closed);
      } catch {
        info.closedTerminal = false;
      }
    }
  } else if (session.runtimeKind === 'background' && info.previousPid) {
    try {
      killFn(info.previousPid, 'SIGTERM');
      info.closedTerminal = true;
    } catch {
      // process already exited
    }
  }

  // Orthogonal flag: preserves attention and unread untouched!
  store.updateSessionMeta(session.id, { hibernated: info });
  const historyEntry = store.recordHibernation({
    sessionId: session.id,
    title: session.title,
    projectName: session.projectName,
    projectPath: session.projectPath,
    adapterId: session.adapterId || 'claude-code',
    runtimeKind: session.runtimeKind,
    closedTerminal: info.closedTerminal,
    previousAttention: session.attention || 'idle',
    itermWindowId: info.itermWindowId,
    itermTabIndex: info.itermTabIndex,
    resumeCommand,
    hibernatedAt: at,
  });
  return { ok: true, data: { hibernated: info, historyEntry } };
}

export async function wakeClaudeSession({
  session,
  store,
  readScreen = readItermScreen,
  writeText = writeItermText,
  focusFn = focusItermSession,
  runner = execFileAsync,
}) {
  const hib = session.hibernated;
  const cwd = hib?.cwd || session.projectPath || process.cwd();
  const resumeCmd = hib?.resumeCommand || `cd ${shellQuote(cwd)} && claude --resume ${shellQuote(session.id)}`;

  // 1. Prefer waking right inside the original iTerm2 tab if it still exists (when keep-terminal was used)
  if (hib?.itermSessionId && !hib.closedTerminal) {
    const screen = await readScreen(hib.itermSessionId);
    if (screen !== null) {
      const cls = classifyTerminalScreen(screen);
      if (cls.state === 'shell_prompt') {
        await writeText(hib.itermSessionId, resumeCmd, { newline: true });
        await new Promise((r) => setTimeout(r, 250));
        const screenAfter = await readScreen(hib.itermSessionId);
        if (screenAfter === screen) {
          return {
            ok: false,
            error: 'Original iTerm2 tab did not respond to resume command; please verify it directly.',
          };
        }
      } else if (cls.state !== 'prompt_ready') {
        return {
          ok: false,
          error: `Stopped before waking in original iTerm2 tab: terminal state is "${cls.state}" (${cls.reason}).`,
        };
      }
      await focusFn(hib.itermSessionId).catch(() => {});
      store.updateSessionMeta(session.id, { hibernated: null });
      store.markHibernationWoken(session.id, 'original_iterm_tab');
      return { ok: true, data: { wokeIn: 'original_iterm_tab', itermSessionId: hib.itermSessionId, resumeCommand: resumeCmd } };
    }
  }

  // 2. If the tab was closed during hibernation, reopen in the original iTerm2 window if still open,
  //    or create a new tab in iTerm2, falling back to Apple Terminal.app if iTerm2 is not running!
  if (process.platform === 'darwin') {
    try {
      const safeCmd = escapeAppleScriptString(resumeCmd);
      const safeWinId = hib?.itermWindowId ? escapeAppleScriptString(hib.itermWindowId) : '';
      const script = `
        if application "iTerm2" is running then
          tell application "iTerm2"
            activate
            set targetWin to missing value
            ${
              safeWinId
                ? `repeat with w in windows
              if ((id of w) as text) is "${safeWinId}" then
                set targetWin to w
                exit repeat
              end if
            end repeat`
                : ''
            }
            if targetWin is not missing value then
              tell targetWin to create tab with default profile
              tell current session of targetWin to write text "${safeCmd}"
              set index of targetWin to 1
              return "ORIGINAL_WINDOW"
            else if (count of windows) = 0 then
              create window with default profile
              tell current session of current window to write text "${safeCmd}"
              return "NEW_WINDOW"
            else
              tell current window to create tab with default profile
              tell current session of current window to write text "${safeCmd}"
              return "NEW_TAB"
            end if
          end tell
        else
          tell application "Terminal"
            activate
            do script "${safeCmd}"
          end tell
          return "TERMINAL_APP"
        end if
      `;
      const { stdout } = await runner('osascript', ['-e', script], { timeout: 3000 });
      const res = stdout.trim();
      if (
        res === 'ORIGINAL_WINDOW' ||
        res === 'NEW_WINDOW' ||
        res === 'NEW_TAB' ||
        res === 'TERMINAL_APP'
      ) {
        const wokeIn =
          res === 'ORIGINAL_WINDOW'
            ? 'original_iterm_window'
            : res === 'TERMINAL_APP'
              ? 'terminal_app'
              : 'new_iterm_tab';
        store.updateSessionMeta(session.id, { hibernated: null });
        store.markHibernationWoken(session.id, wokeIn);
        return { ok: true, data: { wokeIn, resumeCommand: resumeCmd } };
      }
    } catch {
      // fall through to clearing hibernation flag for CLI resume
    }
  }

  // 3. On Windows, wake in a Windows Terminal tab (`wt.exe`) if available
  if (process.platform === 'win32') {
    try {
      await runner('wt', ['-w', '0', 'new-tab', '-d', cwd, 'claude', '--resume', session.id], {
        timeout: 3000,
      });
      store.updateSessionMeta(session.id, { hibernated: null });
      store.markHibernationWoken(session.id, 'windows_terminal_tab');
      return { ok: true, data: { wokeIn: 'windows_terminal_tab', resumeCommand: resumeCmd } };
    } catch {
      // fall through
    }
  }

  store.updateSessionMeta(session.id, { hibernated: null });
  store.markHibernationWoken(session.id, 'resume_on_send');
  return { ok: true, data: { wokeIn: 'resume_on_send', resumeCommand: resumeCmd } };
}
