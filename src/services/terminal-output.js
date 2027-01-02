// Zero-dependency terminal progress & carriage-return coalescer + agy system message splitter.

const ANSI_ESCAPE_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const BRAILLE_SPINNER_ONLY_RE = /^[\s⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏⣾⣽⣻⢿⡿⣟⣯⣷]+$/;
const INLINE_PROGRESS_SEG_RE =
  /((?:remote:\s*)?[A-Za-z][A-Za-z0-9 _/-]{1,40}:\s*\d{1,3}%\s*\(\d+\/\d+\)(?:,\s*[^:\n]+)?)/g;
const PROGRESS_LINE_KEY_RE =
  /^(\s*(?:remote:\s*)?[A-Za-z][A-Za-z0-9 _/-]{1,40}:)\s*\d{1,3}%(?:\s*\(\d+\/\d+\))?/;

/**
 * Simulates terminal carriage-return (\r) line overwrites and dynamically coalesces
 * consecutive progress updates (git push Counting/Compressing/Writing/Resolving deltas,
 * gh Braille spinners, vite transforming/gzip chains, etc.) into their latest single frame.
 */
export function normalizeTerminalOutput(rawText) {
  if (typeof rawText !== 'string' || rawText.length === 0) return '';

  // Fast-path: leave pure prose & JSON untouched when no terminal control or progress cues exist
  const hasPotentialNoise =
    rawText.includes('\r') ||
    rawText.includes('\x1b') ||
    rawText.includes('%') ||
    rawText.includes('transforming (') ||
    rawText.includes('computing gzip size (') ||
    /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏⣾⣽⣻⢿⡿⣟⣯⣷]/.test(rawText);
  if (!hasPotentialNoise) return rawText;

  // 1. Strip ANSI escapes and normalize CRLF -> LF while keeping bare CR (\r) for overwrite replay
  const cleaned = rawText.replace(ANSI_ESCAPE_RE, '').replace(/\r\n/g, '\n');

  // 2. Replay bare \r overwrites per line (keeping the latest non-empty overwritten frame)
  const rawLines = cleaned.split('\n');
  const replayed = [];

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

    // Drop pure Braille spinner lines (e.g. gh CLI progress spinners)
    if (line.length > 0 && BRAILLE_SPINNER_ONLY_RE.test(line)) {
      continue;
    }

    // Collapse inline vite progress chains ("transforming (1) ...✓ 2178 modules transformed.")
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
      const afterLast = line.replace(/(?:rendering chunks \(\d+\)\.\.\.|computing gzip size \(\d+\)\.\.\.)+/g, '');
      if (afterLast.trim().length > 0) line = afterLast;
    }

    // Collapse space-flattened repeated progress frames on the same line
    // e.g. "Counting objects: 2% (1/44) Counting objects: 4% (2/44) ... Counting objects: 100% (44/44), done."
    if (line.includes('% (')) {
      const matches = line.match(INLINE_PROGRESS_SEG_RE);
      if (matches && matches.length >= 2) {
        // Group consecutive segments with the same label prefix and keep only the latest one per label
        const collapsed = [];
        let lastKey = null;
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
        // Only replace the line if progress segments account for the bulk of it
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

  // 3. Dynamically coalesce consecutive lines updating the same progress metric
  // e.g. "remote: Resolving deltas: 5% (1/17)" ... "remote: Resolving deltas: 100% (17/17)"
  const out = [];
  let prevProgressKey = null;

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

const AGY_LEAKED_SYSTEM_RE =
  /(?:^|\r?\n)(?:user\r?\n)?The following is a <SYSTEM_MESSAGE> not actually sent by the user\.[^\n]*\r?\n[\s\S]*?(?:<\/SYSTEM_MESSAGE>(?:\s*model)?|$)|<SYSTEM_MESSAGE>[\s\S]*?(?:<\/SYSTEM_MESSAGE>(?:\s*model)?|$)/g;

/**
 * Splits any leaked `<SYSTEM_MESSAGE>` blocks out of an Antigravity `PLANNER_RESPONSE.content`
 * string so internal background task / system notifications render inside collapsible trace
 * blocks (with terminal progress coalesced) rather than cluttering the visible chat bubble.
 */
export function splitAgySystemMessages(rawContent) {
  const input = String(rawContent || '');
  if (!input.includes('<SYSTEM_MESSAGE>')) {
    return {
      visibleText: normalizeTerminalOutput(input).trim(),
      systemBlocks: [],
    };
  }

  const systemBlocks = [];
  const visibleParts = [];
  let lastIndex = 0;

  for (const match of input.matchAll(AGY_LEAKED_SYSTEM_RE)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      visibleParts.push(input.slice(lastIndex, idx));
    }
    const rawSys = match[0]
      .replace(/^(?:\r?\n)?(?:user\r?\n)?The following is a <SYSTEM_MESSAGE> not actually sent by the user\.[^\n]*\r?\n*/i, '')
      .replace(/<\/?SYSTEM_MESSAGE>(?:\s*model)?/gi, '')
      .trim();
    if (rawSys) {
      systemBlocks.push({
        type: 'tool_result',
        toolUseId: null,
        isError: false,
        text: normalizeTerminalOutput(rawSys),
      });
    }
    lastIndex = idx + match[0].length;
  }

  if (lastIndex < input.length) {
    visibleParts.push(input.slice(lastIndex));
  }

  return {
    visibleText: normalizeTerminalOutput(visibleParts.join('\n')).trim(),
    systemBlocks,
  };
}
