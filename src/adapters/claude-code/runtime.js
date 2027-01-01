import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Inspects active Claude Code sessions strictly read-only:
 * 1. Reads ~/.claude/sessions/*.json (sessionId, pid, cwd, startedAt)
 * 2. Checks OS process table (`ps`) to verify PIDs are alive and get their TTY
 * 3. On macOS with iTerm2 running, maps TTYs to iTerm2 window/tab/session IDs
 */
export async function inspectClaudeRuntimes({ claudeDir, platform = process.platform } = {}) {
  const runtimeBySessionId = new Map();
  const sessionsDir = path.join(claudeDir, 'sessions');

  // Step 1: Read ~/.claude/sessions/*.json (read-only)
  const sessionEntries = [];
  try {
    if (fs.existsSync(sessionsDir)) {
      const files = await fs.promises.readdir(sessionsDir);
      for (const file of files) {
        if (!file.endsWith('.json')) continue;
        try {
          const data = JSON.parse(await fs.promises.readFile(path.join(sessionsDir, file), 'utf8'));
          if (data && (data.sessionId || data.pid)) {
            sessionEntries.push(data);
          }
        } catch {
          // ignore malformed/transient files
        }
      }
    }
  } catch {
    // ignore missing dir
  }

  // Step 2: Check live processes (POSIX `ps` or Windows `tasklist` + signal-0 probe)
  const pidMap = new Map();
  if (platform === 'win32') {
    try {
      const { stdout } = await execFileAsync('tasklist', ['/FO', 'CSV', '/NH'], {
        timeout: 2500,
        maxBuffer: 2 * 1024 * 1024,
      });
      for (const rawLine of stdout.split('\n')) {
        const parts = rawLine.trim().replace(/^"|"$/g, '').split('","');
        if (parts.length >= 2) {
          const pid = Number(parts[1]);
          if (Number.isInteger(pid) && pid > 0) {
            pidMap.set(pid, { pid, ppid: 0, tty: 'win32', args: parts[0] });
          }
        }
      }
    } catch {
      // fallback to process.kill(pid, 0) per entry below
    }
    for (const entry of sessionEntries) {
      const pid = Number(entry.pid);
      if (pid && !pidMap.has(pid)) {
        try {
          process.kill(pid, 0);
          pidMap.set(pid, { pid, ppid: 0, tty: 'win32', args: 'claude' });
        } catch {
          // exited
        }
      }
    }
  } else {
    try {
      const { stdout } = await execFileAsync('ps', ['-eo', 'pid=,ppid=,tty=,rss=,args='], {
        timeout: 2500,
        maxBuffer: 2 * 1024 * 1024,
      });
      for (const rawLine of stdout.split('\n')) {
        const line = rawLine.trim();
        if (!line) continue;
        const match = line.match(/^(\d+)\s+(\d+)\s+(\S+)\s+(\d+)\s+(.*)$/);
        if (!match) continue;
        const pid = Number(match[1]);
        const ppid = Number(match[2]);
        const tty = match[3];
        const rssKb = Number(match[4]) || 0;
        const args = match[5];
        pidMap.set(pid, { pid, ppid, tty, rssKb, args });
      }
    } catch {
      // fallback empty
    }
  }

  // Step 3: Map TTYs to iTerm2 tabs on macOS (non-fatal if iTerm2 isn't running)
  const itermByTty = platform === 'darwin' ? await inspectItermTabs() : new Map();

  for (const entry of sessionEntries) {
    const pid = Number(entry.pid);
    const proc = pid ? pidMap.get(pid) : null;
    if (!proc) continue; // process already exited

    const normalizedTty =
      platform !== 'win32' && proc.tty && proc.tty !== '??' && proc.tty !== '?'
        ? proc.tty.startsWith('/dev/')
          ? proc.tty
          : `/dev/${proc.tty}`
        : null;

    const iterm = normalizedTty ? itermByTty.get(normalizedTty) : null;
    const runtimeKind = iterm ? 'iterm' : 'background';

    if (entry.sessionId) {
      runtimeBySessionId.set(entry.sessionId, {
        sessionId: entry.sessionId,
        pid,
        ppid: proc.ppid || 0,
        tty: normalizedTty,
        rssKb: proc.rssKb || 0,
        cwd: entry.cwd || null,
        runtimeKind,
        iterm: iterm || null,
        command: proc.args,
      });
    }
  }

  return runtimeBySessionId;
}

export async function inspectItermTabs() {
  const byTty = new Map();
  const script = `
    if application "iTerm2" is running then
      tell application "iTerm2"
        set output to ""
        repeat with w in windows
          set wid to id of w
          set tabIdx to 0
          repeat with t in tabs of w
            set tabIdx to tabIdx + 1
            repeat with s in sessions of t
              try
                set stty to tty of s
                set sid to unique ID of s
                set sname to name of s
                set output to output & wid & "\t" & tabIdx & "\t" & sid & "\t" & stty & "\t" & sname & "\n"
              end try
            end repeat
          end repeat
        end repeat
        return output
      end tell
    end if
  `;
  try {
    const { stdout } = await execFileAsync('osascript', ['-e', script], { timeout: 2500 });
    for (const line of stdout.split('\n')) {
      if (!line.trim()) continue;
      const [windowId, tabIndex, itermSessionId, tty, ...nameParts] = line.split('\t');
      if (tty) {
        byTty.set(tty.trim(), {
          windowId: windowId.trim(),
          tabIndex: Number(tabIndex),
          itermSessionId: itermSessionId.trim(),
          tty: tty.trim(),
          name: nameParts.join('\t').trim(),
        });
      }
    }
  } catch {
    // iTerm2 not running or automation permission not granted — degrade gracefully
  }
  return byTty;
}
