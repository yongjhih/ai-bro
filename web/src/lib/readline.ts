/**
 * Pure GNU Readline / Emacs-style editing engine for the Messenger composer.
 * Supports:
 * - Ctrl+A / Ctrl+E: start / end of current line
 * - Ctrl+B / Ctrl+F: backward / forward 1 char
 * - Alt/Option+B / Alt/Option+F: backward / forward 1 word (supports macOS Option keycodes)
 * - Ctrl+P / Ctrl+N: previous / next line (or previous / next sent prompt history at boundary)
 * - Ctrl+K: kill to end of line (saves to kill ring)
 * - Ctrl+U: kill to start of line (saves to kill ring)
 * - Ctrl+W: kill previous word (unix-word-rubout, saves to kill ring)
 * - Alt/Option+D: kill next word (saves to kill ring)
 * - Ctrl+D / Ctrl+H: forward / backward delete 1 char
 * - Ctrl+T: transpose characters around cursor
 * - Ctrl+Y: yank last killed text from kill ring
 */

export interface ReadlineKeyEventLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

export interface ReadlineHistoryState {
  /** -1 means editing current draft; 0..history.length-1 indexes into `history` (0 = oldest, len-1 = newest) */
  index: number;
  savedDraft: string;
}

export interface ReadlineResult {
  handled: boolean;
  nextText?: string;
  nextCursor: number;
  killedText?: string;
  nextHistory?: ReadlineHistoryState;
}

function lineStartOf(text: string, pos: number): number {
  const idx = text.lastIndexOf('\n', Math.max(0, pos - 1));
  return idx === -1 ? 0 : idx + 1;
}

function lineEndOf(text: string, pos: number): number {
  const idx = text.indexOf('\n', pos);
  return idx === -1 ? text.length : idx;
}

function isWordChar(ch: string): boolean {
  return /[\p{L}\p{N}_]/u.test(ch);
}

function prevWordPos(text: string, pos: number): number {
  let i = pos;
  while (i > 0 && !isWordChar(text[i - 1])) i -= 1;
  while (i > 0 && isWordChar(text[i - 1])) i -= 1;
  return i;
}

function nextWordPos(text: string, pos: number): number {
  let i = pos;
  while (i < text.length && !isWordChar(text[i])) i += 1;
  while (i < text.length && isWordChar(text[i])) i += 1;
  return i;
}

function unixWordRuboutStart(text: string, pos: number): number {
  let i = pos;
  // Standard unix-word-rubout: skip horizontal spaces, then non-whitespace backward
  if (i > 0 && text[i - 1] === '\n') return i - 1;
  while (i > 0 && (text[i - 1] === ' ' || text[i - 1] === '\t')) i -= 1;
  while (i > 0 && !/\s/.test(text[i - 1])) i -= 1;
  return i;
}

export function applyReadlineKey(
  e: ReadlineKeyEventLike,
  text: string,
  start: number,
  end: number,
  {
    killRing = '',
    history = [],
    historyState = { index: -1, savedDraft: '' },
  }: {
    killRing?: string;
    history?: string[];
    historyState?: ReadlineHistoryState;
  } = {},
): ReadlineResult | null {
  // Never hijack Cmd shortcuts (macOS copy/paste/select-all/search) or Shift combos
  if (e.metaKey || e.shiftKey) return null;

  const lowerKey = (e.key || '').toLowerCase();
  const code = e.code || '';

  // --- Alt / Option word motions & forward word kill (supports macOS Option keycodes!) ---
  if (e.altKey && !e.ctrlKey) {
    if (code === 'KeyB' || lowerKey === 'b') {
      return { handled: true, nextCursor: prevWordPos(text, start) };
    }
    if (code === 'KeyF' || lowerKey === 'f') {
      return { handled: true, nextCursor: nextWordPos(text, end) };
    }
    if (code === 'KeyD' || lowerKey === 'd') {
      const target = start !== end ? end : nextWordPos(text, start);
      const killed = text.slice(start, target);
      return {
        handled: true,
        nextText: text.slice(0, start) + text.slice(target),
        nextCursor: start,
        killedText: killed || undefined,
      };
    }
    return null;
  }

  // --- Ctrl shortcuts ---
  if (!e.ctrlKey || e.altKey) return null;

  switch (lowerKey) {
    case 'a': {
      return { handled: true, nextCursor: lineStartOf(text, start) };
    }
    case 'e': {
      return { handled: true, nextCursor: lineEndOf(text, end) };
    }
    case 'b': {
      return { handled: true, nextCursor: Math.max(0, start - 1) };
    }
    case 'f': {
      return { handled: true, nextCursor: Math.min(text.length, end + 1) };
    }
    case 'k': {
      const ls = lineEndOf(text, end);
      const cutEnd = ls === start && text[ls] === '\n' ? ls + 1 : ls;
      const killed = text.slice(start, cutEnd);
      return {
        handled: true,
        nextText: text.slice(0, start) + text.slice(cutEnd),
        nextCursor: start,
        killedText: killed || undefined,
      };
    }
    case 'u': {
      const ls = lineStartOf(text, start);
      const cutStart = ls === start && ls > 0 ? ls - 1 : ls;
      const killed = text.slice(cutStart, end);
      return {
        handled: true,
        nextText: text.slice(0, cutStart) + text.slice(end),
        nextCursor: cutStart,
        killedText: killed || undefined,
      };
    }
    case 'w': {
      const cutStart = start !== end ? start : unixWordRuboutStart(text, start);
      const killed = text.slice(cutStart, end);
      return {
        handled: true,
        nextText: text.slice(0, cutStart) + text.slice(end),
        nextCursor: cutStart,
        killedText: killed || undefined,
      };
    }
    case 'd': {
      if (start !== end) {
        return {
          handled: true,
          nextText: text.slice(0, start) + text.slice(end),
          nextCursor: start,
        };
      }
      if (start >= text.length) return { handled: true, nextCursor: start };
      return {
        handled: true,
        nextText: text.slice(0, start) + text.slice(start + 1),
        nextCursor: start,
      };
    }
    case 'h': {
      if (start !== end) {
        return {
          handled: true,
          nextText: text.slice(0, start) + text.slice(end),
          nextCursor: start,
        };
      }
      if (start <= 0) return { handled: true, nextCursor: 0 };
      return {
        handled: true,
        nextText: text.slice(0, start - 1) + text.slice(start),
        nextCursor: start - 1,
      };
    }
    case 't': {
      if (text.length < 2 || start === 0) return { handled: true, nextCursor: start };
      const pivot = start >= text.length || text[start] === '\n' ? start - 1 : start;
      if (pivot <= 0 || text[pivot - 1] === '\n') return { handled: true, nextCursor: start };
      const swapped =
        text.slice(0, pivot - 1) + text[pivot] + text[pivot - 1] + text.slice(pivot + 1);
      return {
        handled: true,
        nextText: swapped,
        nextCursor: Math.min(swapped.length, pivot + 1),
      };
    }
    case 'y': {
      if (!killRing) return { handled: true, nextCursor: start };
      const nextText = text.slice(0, start) + killRing + text.slice(end);
      return {
        handled: true,
        nextText,
        nextCursor: start + killRing.length,
      };
    }
    case 'p': {
      const ls = lineStartOf(text, start);
      // If on a lower line of a multiline input, move up one line at same column
      if (ls > 0) {
        const col = start - ls;
        const prevLineEnd = ls - 1;
        const prevLineStart = lineStartOf(text, prevLineEnd);
        return {
          handled: true,
          nextCursor: Math.min(prevLineEnd, prevLineStart + col),
        };
      }
      // On first line -> browse previous sent prompt history!
      if (history.length === 0) return { handled: true, nextCursor: start };
      const isStartingBrowse = historyState.index === -1;
      const nextIdx = isStartingBrowse
        ? history.length - 1
        : Math.max(0, historyState.index - 1);
      const nextText = history[nextIdx];
      return {
        handled: true,
        nextText,
        nextCursor: nextText.length,
        nextHistory: {
          index: nextIdx,
          savedDraft: isStartingBrowse ? text : historyState.savedDraft,
        },
      };
    }
    case 'n': {
      const le = lineEndOf(text, end);
      // If on an upper line of a multiline input, move down one line at same column
      if (le < text.length) {
        const ls = lineStartOf(text, start);
        const col = start - ls;
        const nextLineStart = le + 1;
        const nextLineEnd = lineEndOf(text, nextLineStart);
        return {
          handled: true,
          nextCursor: Math.min(nextLineEnd, nextLineStart + col),
        };
      }
      // On last line -> advance forward in sent prompt history (returning to savedDraft at end)
      if (historyState.index === -1) return { handled: true, nextCursor: end };
      if (historyState.index >= history.length - 1) {
        const restored = historyState.savedDraft;
        return {
          handled: true,
          nextText: restored,
          nextCursor: restored.length,
          nextHistory: { index: -1, savedDraft: '' },
        };
      }
      const nextIdx = historyState.index + 1;
      const nextText = history[nextIdx];
      return {
        handled: true,
        nextText,
        nextCursor: nextText.length,
        nextHistory: { index: nextIdx, savedDraft: historyState.savedDraft },
      };
    }
    default:
      return null;
  }
}
