import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { inspectItermTabs } from '../claude-code/runtime.js';
import { closeItermSession, focusItermSession } from '../claude-code/delivery.js';
import { launchInTerminal, shellQuote } from '../../services/terminal-launcher.js';

const execFileAsync = promisify(execFile);

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/**
 * Matches genuine `agy` CLI processes from `ps` args without false-matching unrelated binaries.
 */
export function isAgyCliCommand(args) {
  if (!args) return false;
  const trimmed = String(args).trim();
  // First token must be `agy` or `.../agy`
  const firstToken = trimmed.split(/\s+/)[0] || '';
  const base = path.basename(firstToken);
  return base === 'agy';
}

export function extractAgyConversationIdFromArgs(args) {
  const m = String(args || '').match(
    /(?:--conversation|--resume|-r)(?:=|\s+)([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i,
  );
  return m ? m[1] : null;
}

/**
 * Parses `lsof -Fn -p <pids>` output into a Map<pid, { cwd, conversationId }>.
 * Strictly read-only inspection of open directory descriptors under `brainDir`.
 */
export function parseAgyLsofOutput(stdout, brainDir) {
  const result = new Map();
  const normalizedBrain = path.resolve(brainDir);
  let currentPid = null;
  let currentFd = null;

  for (const rawLine of String(stdout || '').split('\n')) {
    if (!rawLine) continue;
    const tag = rawLine[0];
    const val = rawLine.slice(1);
    if (tag === 'p') {
      currentPid = Number(val);
      currentFd = null;
      if (Number.isInteger(currentPid) && currentPid > 0 && !result.has(currentPid)) {
        result.set(currentPid, { cwd: null, conversationId: null });
      }
    } else if (tag === 'f') {
      currentFd = val;
    } else if (tag === 'n' && currentPid && result.has(currentPid)) {
      const entry = result.get(currentPid);
      if (currentFd === 'cwd' && val) {
        entry.cwd = val;
      } else if (!entry.conversationId && val.startsWith(normalizedBrain + path.sep)) {
        const rest = val.slice(normalizedBrain.length + 1);
        const firstSeg = rest.split(path.sep)[0];
        if (firstSeg && UUID_RE.test(firstSeg)) {
          entry.conversationId = firstSeg;
        }
      }
    }
  }
  return result;
}

/**
 * Inspects live `agy` CLI terminal processes strictly read-only.
 * Returns Map<'agy:' + conversationId, runtimeInfo>.
 */
export async function inspectAgyRuntimes({
  brainDir,
  platform = process.platform,
  runner = execFileAsync,
  inspectIterm = inspectItermTabs,
} = {}) {
  const runtimeBySessionId = new Map();
  if (platform === 'win32') return runtimeBySessionId;

  const agyProcs = [];
  try {
    const { stdout } = await runner('ps', ['-eo', 'pid=,ppid=,tty=,rss=,args='], {
      timeout: 2500,
      maxBuffer: 2 * 1024 * 1024,
    });
    for (const rawLine of String(stdout || '').split('\n')) {
      const line = rawLine.trim();
      if (!line) continue;
      const match = line.match(/^(\d+)\s+(\d+)\s+(\S+)\s+(\d+)\s+(.*)$/);
      if (!match) continue;
      const pid = Number(match[1]);
      const ppid = Number(match[2]);
      const tty = match[3];
      const rssKb = Number(match[4]) || 0;
      const args = match[5];
      if (!isAgyCliCommand(args)) continue;
      agyProcs.push({
        pid,
        ppid,
        tty,
        rssKb,
        args,
        conversationId: extractAgyConversationIdFromArgs(args),
      });
    }
  } catch {
    return runtimeBySessionId;
  }

  if (agyProcs.length === 0) return runtimeBySessionId;

  // Batched read-only `lsof` for cwd + primary conversation UUID mapping
  let lsofMap = new Map();
  if (brainDir) {
    try {
      const pidsArg = agyProcs.map((p) => String(p.pid)).join(',');
      const { stdout } = await runner('lsof', ['-Fn', '-p', pidsArg], {
        timeout: 3000,
        maxBuffer: 4 * 1024 * 1024,
      });
      lsofMap = parseAgyLsofOutput(stdout, brainDir);
    } catch {
      // Non-fatal: fall back to --conversation CLI args only
    }
  }

  const itermByTty = platform === 'darwin' ? await inspectIterm().catch(() => new Map()) : new Map();

  for (const proc of agyProcs) {
    const lsofInfo = lsofMap.get(proc.pid) || { cwd: null, conversationId: null };
    const convId = proc.conversationId || lsofInfo.conversationId;
    if (!convId) continue;

    const normalizedTty =
      proc.tty && proc.tty !== '??' && proc.tty !== '?'
        ? proc.tty.startsWith('/dev/')
          ? proc.tty
          : `/dev/${proc.tty}`
        : null;
    const iterm = normalizedTty ? itermByTty.get(normalizedTty) || null : null;
    const sessionId = `agy:${convId}`;

    runtimeBySessionId.set(sessionId, {
      sessionId,
      pid: proc.pid,
      ppid: proc.ppid,
      tty: normalizedTty,
      rssKb: proc.rssKb,
      cwd: lsofInfo.cwd || null,
      runtimeKind: iterm ? 'iterm' : 'background',
      iterm,
      command: proc.args,
    });
  }

  return runtimeBySessionId;
}

export function buildAgyResumeCommand(session) {
  const rawId = String(session.id || '').replace(/^agy:/, '');
  const cwd = session.runtime?.cwd || session.projectPath || process.cwd();
  const skipPerms = /-dangerously-skip-permissions/.test(session.runtime?.command || '');
  const flag = skipPerms ? ' --dangerously-skip-permissions' : '';
  return `cd ${shellQuote(cwd)} && agy --conversation ${shellQuote(rawId)}${flag}`;
}

/**
 * Hibernates an idle `agy` terminal session to free RAM, optionally closing its iTerm2 tab,
 * and records full recovery metadata in StateStore so it can be woken with one click.
 */
export async function hibernateAgySession({
  session,
  closeTerminal = true,
  store,
  runner = execFileAsync,
  killFn = (pid, sig) => process.kill(pid, sig),
}) {
  const at = new Date().toISOString();
  const cwd = session.runtime?.cwd || session.projectPath || process.cwd();
  const resumeCommand = buildAgyResumeCommand(session);
  const ramFreedMb = Math.round((session.runtime?.rssKb || 0) / 1024);

  const info = {
    hibernatedAt: at,
    previousRuntimeKind: session.runtimeKind,
    itermSessionId: session.runtime?.iterm?.itermSessionId || null,
    itermWindowId: session.runtime?.iterm?.windowId || null,
    itermTabIndex: session.runtime?.iterm?.tabIndex ?? null,
    tty: session.runtime?.tty || null,
    cwd,
    resumeCommand,
    ramFreedMb,
    closedTerminal: false,
  };

  // Gracefully terminate the live `agy` process to reclaim memory
  const pid = Number(session.runtime?.pid);
  if (Number.isInteger(pid) && pid > 1 && pid !== process.pid) {
    try {
      killFn(pid, 'SIGTERM');
      await new Promise((r) => setTimeout(r, 350));
      try {
        killFn(pid, 0);
        // Still alive after grace window — escalate cleanly
        killFn(pid, 'SIGKILL');
      } catch {
        // Exited cleanly
      }
      info.closedTerminal = true;
    } catch {
      // Process may have already exited
    }
  }

  // If attached to an iTerm2 tab and closeTerminal requested, close that tab too
  if (closeTerminal && info.itermSessionId) {
    try {
      const closed = await closeItermSession(info.itermSessionId, runner);
      if (closed) info.closedTerminal = true;
    } catch {
      // non-fatal
    }
  }

  store.updateSessionMeta(session.id, { hibernated: info });
  const historyEntry = store.recordHibernation({
    sessionId: session.id,
    title: session.title,
    projectName: session.projectName,
    projectPath: cwd,
    adapterId: 'agy',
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

export async function wakeAgySession({ session, store, runner = execFileAsync }) {
  const hib = session.hibernated;
  const cwd = hib?.cwd || session.projectPath || process.cwd();
  const resumeCommand = hib?.resumeCommand || buildAgyResumeCommand(session);

  const launch = await launchInTerminal({
    cwd,
    command: resumeCommand,
    title: session.title || 'agy',
    itermWindowId: hib?.itermWindowId || '',
    runner,
  });

  store.updateSessionMeta(session.id, { hibernated: null });
  store.markHibernationWoken(session.id, launch.launchedIn || 'resume_on_send');
  return {
    ok: true,
    data: {
      wokeIn: launch.launchedIn || 'resume_on_send',
      resumeCommand,
    },
  };
}

export async function focusAgyTerminal({ session, runner = execFileAsync }) {
  if (session.runtime?.iterm?.itermSessionId) {
    const ok = await focusItermSession(session.runtime.iterm.itermSessionId, runner);
    if (ok) return { ok: true, data: { focused: 'iterm2' } };
  }
  if (process.platform === 'darwin') {
    try {
      await runner('osascript', ['-e', 'if application "cmux" is running then tell application "cmux" to activate'], {
        timeout: 2000,
      });
      return { ok: true, data: { focused: 'cmux' } };
    } catch {
      // fall through
    }
  }
  return { ok: false, error: 'Cannot focus terminal: no matching iTerm2 or cmux window found.' };
}
