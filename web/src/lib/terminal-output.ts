const ANSI_ESCAPE_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const BRAILLE_SPINNER_ONLY_RE = /^[\s⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏⣾⣽⣻⢿⡿⣟⣯⣷]+$/;
const INLINE_PROGRESS_SEG_RE =
  /((?:remote:\s*)?[A-Za-z][A-Za-z0-9 _/-]{1,40}:\s*\d{1,3}%\s*\(\d+\/\d+\)(?:,\s*[^:\n]+)?)/g;
const PROGRESS_LINE_KEY_RE =
  /^(\s*(?:remote:\s*)?[A-Za-z][A-Za-z0-9 _/-]{1,40}:)\s*\d{1,3}%(?:\s*\(\d+\/\d+\))?/;

/**
 * Simulates terminal carriage-return (\r) line overwrites and dynamically merges
 * consecutive progress updates (git push Counting/Compressing/Writing/Resolving deltas,
 * gh Braille spinners, vite transforming/gzip chains) into their latest single frame.
 */
export function normalizeTerminalOutput(rawText: string): string {
  if (!rawText) return '';

  const hasPotentialNoise =
    rawText.includes('\r') ||
    rawText.includes('\x1b') ||
    rawText.includes('%') ||
    rawText.includes('transforming (') ||
    rawText.includes('computing gzip size (') ||
    /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏⣾⣽⣻⢿⡿⣟⣯⣷]/.test(rawText);
  if (!hasPotentialNoise) return rawText;

  const cleaned = rawText.replace(ANSI_ESCAPE_RE, '').replace(/\r\n/g, '\n');
  const rawLines = cleaned.split('\n');
  const replayed: string[] = [];

  for (const rawLine of rawLines) {
    let line = rawLine;
    if (line.includes('\r')) {
      const frames = line.split('\r');
      let latest = '';
      for (const frame of frames) {
        if (frame.trim().length > 0) latest = frame;
      }
      line = latest;
    }

    if (line.length > 0 && BRAILLE_SPINNER_ONLY_RE.test(line)) {
      continue;
    }

    if (line.includes('transforming (')) {
      const checkIdx = line.lastIndexOf('✓ ');
      if (checkIdx >= 0) {
        line = line.slice(checkIdx);
      } else {
        const lastIdx = line.lastIndexOf('transforming (');
        if (lastIdx > 0) line = line.slice(lastIdx);
      }
    }
    if (line.includes('computing gzip size (')) {
      const afterLast = line.replace(
        /(?:rendering chunks \(\d+\)\.\.\.|computing gzip size \(\d+\)\.\.\.)+/g,
        '',
      );
      if (afterLast.trim().length > 0) line = afterLast;
    }

    if (line.includes('% (')) {
      const matches = line.match(INLINE_PROGRESS_SEG_RE);
      if (matches && matches.length >= 2) {
        const collapsed: string[] = [];
        let lastKey: string | null = null;
        for (const seg of matches) {
          const km = seg.match(PROGRESS_LINE_KEY_RE);
          const key = km ? km[1].trim().toLowerCase() : null;
          if (key && key === lastKey && collapsed.length > 0) {
            collapsed[collapsed.length - 1] = seg.trim();
          } else {
            collapsed.push(seg.trim());
            lastKey = key;
          }
        }
        const joinedRawLen = matches.reduce((sum, m) => sum + m.length, 0);
        if (joinedRawLen >= line.trim().length * 0.6) {
          for (const entry of collapsed) {
            replayed.push(entry);
          }
          continue;
        }
      }
    }

    replayed.push(line);
  }

  const out: string[] = [];
  let prevProgressKey: string | null = null;

  for (const line of replayed) {
    const trimmedEnd = line.replace(/\s+$/, '');
    const m = trimmedEnd.match(PROGRESS_LINE_KEY_RE);
    const key = m ? m[1].trim().toLowerCase() : null;
    if (key && key === prevProgressKey && out.length > 0) {
      out[out.length - 1] = trimmedEnd;
      continue;
    }
    prevProgressKey = key;
    out.push(trimmedEnd);
  }

  return out.join('\n').replace(/\n{3,}/g, '\n\n');
}
