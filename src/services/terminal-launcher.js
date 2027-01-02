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
export function buildNewSessionCommand({
  adapter = null,
  adapterId = 'claude-code',
  cwd,
  prompt = '',
  model = '',
  permissionMode = '',
  mcpConfigPath = '',
}) {
  if (adapter && typeof adapter.buildNewSessionCommand === 'function') {
    const customCmd = adapter.buildNewSessionCommand({ cwd, prompt, model, permissionMode });
    if (typeof customCmd === 'string' && customCmd.trim()) {
      return customCmd;
    }
  }
  const safeCwd = cwd || process.cwd();
  const trimmedPrompt = String(prompt || '').trim();
  const trimmedModel = String(model || '').trim();
  const trimmedMode = String(permissionMode || '').trim();
  const cdPrefix = `cd ${shellQuote(safeCwd)}`;

  if (adapterId === 'agy') {
    const parts = ['agy'];
    if (trimmedModel) parts.push('--model', shellQuote(trimmedModel));
    if (trimmedMode === 'bypassPermissions' || trimmedMode === 'dangerously-skip-permissions') {
      parts.push('--dangerously-skip-permissions');
    } else if (trimmedMode && ['accept-edits', 'auto', 'plan'].includes(trimmedMode)) {
      parts.push('--mode', shellQuote(trimmedMode));
    }
    if (trimmedPrompt) parts.push('-i', shellQuote(trimmedPrompt));
    return `${cdPrefix} && ${parts.join(' ')}`;
  }
  if (adapterId === 'codex') {
    const parts = ['codex'];
    if (trimmedModel) parts.push('--model', shellQuote(trimmedModel));
    if (trimmedPrompt) parts.push(shellQuote(trimmedPrompt));
    return `${cdPrefix} && ${parts.join(' ')}`;
  }
  if (adapterId === 'opencode') {
    return `${cdPrefix} && opencode`;
  }
  // Default: claude-code
  const parts = ['claude'];
  if (mcpConfigPath) parts.push('--mcp-config', shellQuote(mcpConfigPath));
  if (trimmedModel) parts.push('--model', shellQuote(trimmedModel));
  if (trimmedMode && trimmedMode !== 'default') {
    parts.push('--permission-mode', shellQuote(trimmedMode));
  }
  if (trimmedPrompt) parts.push(shellQuote(trimmedPrompt));
  return `${cdPrefix} && ${parts.join(' ')}`;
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

/**
 * Parses `cmux tree --all` output into a Map<shortTty, { windowRef, workspaceRef, paneRef, surfaceRef }>.
 * Strictly read-only.
 */
export function parseCmuxTree(stdout) {
  const byTty = new Map();
  let curWindow = null;
  let curWorkspace = null;
  let curPane = null;

  for (const rawLine of String(stdout || '').split('\n')) {
    const winM = rawLine.match(/\bwindow\s+(window:\S+)/);
    if (winM) {
      curWindow = winM[1];
      curWorkspace = null;
      curPane = null;
      continue;
    }
    const wsM = rawLine.match(/\bworkspace\s+(workspace:\S+)/);
    if (wsM) {
      curWorkspace = wsM[1];
      curPane = null;
      continue;
    }
    const paneM = rawLine.match(/\bpane\s+(pane:\S+)/);
    if (paneM) {
      curPane = paneM[1];
      continue;
    }
    const surfM = rawLine.match(/\bsurface\s+(surface:\S+)/);
    const ttyM = rawLine.match(/\btty=([^\s]+)/);
    if (surfM && ttyM) {
      const shortTty = ttyM[1].replace(/^\/dev\//, '');
      if (!byTty.has(shortTty)) {
        byTty.set(shortTty, {
          windowRef: curWindow,
          workspaceRef: curWorkspace,
          paneRef: curPane,
          surfaceRef: surfM[1],
        });
      }
    }
  }
  return byTty;
}

/**
 * Jumps directly to the exact live terminal tab/surface for a session:
 * 1. Exact iTerm2 tab when `itermSessionId` is provided
 * 2. Exact cmux workspace & surface matching `tty` when cmux is running
 * 3. Exact Apple Terminal.app tab matching `tty` on macOS
 */
export async function focusTerminalByTty({
  tty = null,
  itermSessionId = null,
  platform = process.platform,
  runner = execFileAsync,
  focusItermFn = null,
} = {}) {
  // 1. iTerm2 exact session focus
  if (itermSessionId && focusItermFn) {
    try {
      const ok = await focusItermFn(itermSessionId, runner);
      if (ok) return { ok: true, data: { focused: 'iterm2', itermSessionId } };
    } catch {
      // fall through
    }
  }

  const normalizedTty = tty ? (tty.startsWith('/dev/') ? tty : `/dev/${tty}`) : null;
  const shortTty = normalizedTty ? normalizedTty.replace(/^\/dev\//, '') : null;

  if (platform === 'darwin') {
    // 2. cmux exact workspace & surface focus by TTY
    const cmuxBin = findCmuxBin();
    if (cmuxBin && (await isProcessRunning('cmux', runner))) {
      try {
        if (shortTty) {
          const { stdout } = await runner(cmuxBin, ['tree', '--all'], { timeout: 3000 });
          const map = parseCmuxTree(stdout);
          const match = map.get(shortTty);
          if (match) {
            if (match.windowRef) {
              await runner(cmuxBin, ['focus-window', '--window', match.windowRef], { timeout: 2000 }).catch(() => {});
            }
            if (match.workspaceRef) {
              const wsArgs = ['select-workspace', '--workspace', match.workspaceRef];
              if (match.windowRef) wsArgs.push('--window', match.windowRef);
              await runner(cmuxBin, wsArgs, { timeout: 2000 }).catch(() => {});
            }
            if (match.surfaceRef) {
              const sfArgs = ['focus-panel', '--panel', match.surfaceRef];
              if (match.workspaceRef) sfArgs.push('--workspace', match.workspaceRef);
              if (match.windowRef) sfArgs.push('--window', match.windowRef);
              await runner(cmuxBin, sfArgs, { timeout: 2000 }).catch(() => {});
            }
            await runner('osascript', ['-e', 'tell application "cmux" to activate'], { timeout: 2000 }).catch(() => {});
            return { ok: true, data: { focused: 'cmux', ...match } };
          }
        }
      } catch {
        // fall through
      }
    }

    // 3. Apple Terminal.app exact tab focus by TTY
    if (normalizedTty) {
      try {
        const safeTty = escapeAppleScriptString(normalizedTty);
        const script = `
          if application "Terminal" is running then
            tell application "Terminal"
              repeat with w in windows
                repeat with t in tabs of w
                  if (tty of t) is "${safeTty}" then
                    set selected of t to true
                    set index of w to 1
                    activate
                    return "OK"
                  end if
                end repeat
              end repeat
            end tell
          end if
          return "NOT_FOUND"
        `;
        const { stdout } = await runner('osascript', ['-e', script], { timeout: 3000 });
        if (String(stdout || '').trim() === 'OK') {
          return { ok: true, data: { focused: 'terminal_app', tty: normalizedTty } };
        }
      } catch {
        // fall through
      }
    }

    // 4. Last-resort macOS fallback: activate cmux if it's running
    if (cmuxBin && (await isProcessRunning('cmux', runner))) {
      await runner('osascript', ['-e', 'tell application "cmux" to activate'], { timeout: 2000 }).catch(() => {});
      return { ok: true, data: { focused: 'cmux' } };
    }
  }

  return { ok: false, error: 'Cannot focus terminal: no matching iTerm2, cmux, or Terminal.app tab found.' };
}
