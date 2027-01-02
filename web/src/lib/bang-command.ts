import type { ShellRun } from './types';

export interface ParsedBangCommand {
  isShellMode: boolean;
  command: string;
}

/**
 * Detects `!command` shell mode at the start of the composer input.
 * Strict prefix match (`!`) mirrors Claude Code / CLI coding agents and avoids
 * misfiring on normal prose containing exclamation marks later in a sentence.
 */
export function parseBangCommand(text: string): ParsedBangCommand {
  if (typeof text !== 'string' || !text.startsWith('!')) {
    return { isShellMode: false, command: '' };
  }
  return {
    isShellMode: true,
    command: text.slice(1).trim(),
  };
}

/**
 * Formats a shell command execution into a clean markdown quote block ready to
 * paste into the composer and send to the AI coding agent.
 */
export function formatShellQuoteForAi(run: ShellRun, maxOutputChars = 4000): string {
  const header = `$ ${run.command}`;
  const rawOut = (run.output || '').trimEnd();
  const clipped =
    rawOut.length > maxOutputChars
      ? `${rawOut.slice(0, maxOutputChars)}\n… (truncated)`
      : rawOut;
  const statusLine =
    run.status === 'failed' && run.exitCode !== null
      ? ` (exit ${run.exitCode})`
      : run.status === 'timed_out'
        ? ' (timed out)'
        : run.status === 'cancelled'
          ? ' (cancelled)'
          : '';
  if (!clipped) {
    return `\`\`\`sh\n${header}${statusLine}\n\`\`\`\n`;
  }
  return `\`\`\`sh\n${header}${statusLine}\n${clipped}\n\`\`\`\n`;
}

/**
 * Returns up to `limit` unique most-recent shell commands for quick one-click re-run chips.
 */
export function extractRecentShellCommands(runs: ShellRun[] | undefined, limit = 4): string[] {
  if (!Array.isArray(runs) || runs.length === 0) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (let i = runs.length - 1; i >= 0; i--) {
    const cmd = runs[i]?.command?.trim();
    if (!cmd || seen.has(cmd)) continue;
    seen.add(cmd);
    result.push(cmd);
    if (result.length >= limit) break;
  }
  return result;
}

export type MergedTimelineItem<TStreamItem> =
  | { kind: 'stream'; item: TStreamItem; streamIdx: number }
  | { kind: 'shell'; run: ShellRun };

/**
 * Interleaves per-session `!command` shell runs chronologically with the visible
 * conversation stream without mutating any read-only AI tool transcript.
 */
export function interleaveShellRuns<TStreamItem>(
  visibleStream: TStreamItem[],
  shellRuns: ShellRun[] | undefined,
  getTimestamp: (item: TStreamItem) => string | null | undefined,
  includeBeforeWindow = true,
): Array<MergedTimelineItem<TStreamItem>> {
  const runs = Array.isArray(shellRuns) ? shellRuns : [];
  if (runs.length === 0) {
    return visibleStream.map((item, streamIdx) => ({ kind: 'stream', item, streamIdx }));
  }

  const sortedRuns = [...runs].sort((a, b) => {
    const ta = a.createdAt ? Date.parse(a.createdAt) : 0;
    const tb = b.createdAt ? Date.parse(b.createdAt) : 0;
    return ta - tb;
  });

  // Determine earliest timestamp in current render window when older messages are hidden
  let windowFloorMs = -Infinity;
  if (!includeBeforeWindow && visibleStream.length > 0) {
    for (const item of visibleStream) {
      const ts = getTimestamp(item);
      if (ts) {
        const parsed = Date.parse(ts);
        if (Number.isFinite(parsed)) {
          windowFloorMs = parsed;
          break;
        }
      }
    }
  }

  const visibleRuns =
    windowFloorMs === -Infinity
      ? sortedRuns
      : sortedRuns.filter((r) => {
          const ts = r.createdAt ? Date.parse(r.createdAt) : Infinity;
          return !Number.isFinite(ts) || ts >= windowFloorMs;
        });

  const merged: Array<MergedTimelineItem<TStreamItem>> = [];
  let rIdx = 0;

  for (let sIdx = 0; sIdx < visibleStream.length; sIdx++) {
    const item = visibleStream[sIdx];
    const ts = getTimestamp(item);
    const itemMs = ts ? Date.parse(ts) : NaN;
    if (Number.isFinite(itemMs)) {
      while (rIdx < visibleRuns.length) {
        const runMs = visibleRuns[rIdx].createdAt ? Date.parse(visibleRuns[rIdx].createdAt) : Infinity;
        if (Number.isFinite(runMs) && runMs <= itemMs) {
          merged.push({ kind: 'shell', run: visibleRuns[rIdx] });
          rIdx += 1;
        } else {
          break;
        }
      }
    }
    merged.push({ kind: 'stream', item, streamIdx: sIdx });
  }

  while (rIdx < visibleRuns.length) {
    merged.push({ kind: 'shell', run: visibleRuns[rIdx] });
    rIdx += 1;
  }

  return merged;
}
