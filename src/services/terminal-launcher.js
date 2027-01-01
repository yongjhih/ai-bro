import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export function shellQuote(arg) {
  return `'${String(arg).replace(/'/g, `'\\''`)}'`;
}

export function escapeAppleScriptString(str) {
  return String(str).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function findCmuxBin() {
  const candidates = ['/Applications/cmux.app/Contents/Resources/bin/cmux', 'cmux'];
  for (const c of candidates) {
    if (c.startsWith('/')) {
      if (fs.existsSync(c)) return c;
    } else {
      return c;
    }
  }
  return null;
}

async function isProcessRunning(name, runner = execFileAsync) {
  try {
    await runner('pgrep', ['-x', name], { timeout: 1500 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Builds the exact shell command for starting a new interactive AI coding session.
 */
export function buildNewSessionCommand({ adapterId = 'claude-code', cwd, prompt = '' }) {
  const safeCwd = cwd || process.cwd();
  const trimmedPrompt = String(prompt || '').trim();
  const cdPrefix = `cd ${shellQuote(safeCwd)}`;

  if (adapterId === 'agy') {
    const cmd = trimmedPrompt ? `agy -i ${shellQuote(trimmedPrompt)}` : 'agy';
    return `${cdPrefix} && ${cmd}`;
  }
  if (adapterId === 'codex') {
    const cmd = trimmedPrompt ? `codex ${shellQuote(trimmedPrompt)}` : 'codex';
    return `${cdPrefix} && ${cmd}`;
  }
  if (adapterId === 'opencode') {
    return `${cdPrefix} && opencode`;
  }
  // Default: claude-code
  const cmd = trimmedPrompt ? `claude ${shellQuote(trimmedPrompt)}` : 'claude';
  return `${cdPrefix} && ${cmd}`;
}

/**
 * Launches a shell command in the best available interactive terminal on the host machine:
 * 1. macOS: cmux (if running) -> iTerm2 (if running, preferring target window) -> Apple Terminal.app
 * 2. Windows: Windows Terminal (`wt.exe`)
 * 3. Graceful fallback returns `{ ok: false, fallbackCommand }` if no GUI terminal is available.
 */
export async function launchInTerminal({
  cwd,
  command,
  title = '',
  itermWindowId = '',
  preferIterm = false,
  platform = process.platform,
  runner = execFileAsync,
} = {}) {
  const safeCwd = cwd || process.cwd();

  if (platform === 'darwin') {
    // Prefer cmux when cmux is actively running (unless caller specifically targets an iTerm2 window)
    if (!preferIterm && !itermWindowId) {
      const cmuxBin = findCmuxBin();
      if (cmuxBin && (await isProcessRunning('cmux', runner))) {
        try {
          const args = ['new-workspace', '--cwd', safeCwd, '--command', command, '--focus', 'true'];
          if (title) args.push('--name', title.slice(0, 60));
          await runner(cmuxBin, args, { timeout: 4000 });
          return { ok: true, launchedIn: 'cmux', command };
        } catch {
          // Fall through to iTerm2 / Terminal.app
        }
      }
    }

    // Try iTerm2 if running, else Apple Terminal.app
    try {
      const safeCmd = escapeAppleScriptString(command);
      const safeWinId = itermWindowId ? escapeAppleScriptString(itermWindowId) : '';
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
      const { stdout } = await runner('osascript', ['-e', script], { timeout: 4000 });
      const res = String(stdout || '').trim();
      if (res === 'ORIGINAL_WINDOW') return { ok: true, launchedIn: 'original_iterm_window', command };
      if (res === 'NEW_WINDOW' || res === 'NEW_TAB') return { ok: true, launchedIn: 'new_iterm_tab', command };
      if (res === 'TERMINAL_APP') return { ok: true, launchedIn: 'terminal_app', command };
    } catch {
      // fall through
    }
  }

  if (platform === 'win32') {
    try {
      await runner('wt', ['-w', '0', 'new-tab', '-d', safeCwd, 'cmd', '/k', command], {
        timeout: 4000,
      });
      return { ok: true, launchedIn: 'windows_terminal_tab', command };
    } catch {
      // fall through
    }
  }

  return {
    ok: false,
    launchedIn: null,
    command,
    error: 'No supported interactive terminal emulator detected; run the command directly in your terminal.',
  };
}
