/**
 * Pure Vim Normal-mode engine for the Messenger composer.
 * Always starts in Insert mode; pressing Escape (outside IME composition) enters Normal mode.
 *
 * Supported in Normal mode:
 * - Enter Insert: i, I, a, A, o, O, s, S, C
 * - Motions: h, j, k, l, 0, ^, $, w, b, e, gg, G
 * - Operators & edits: x, X, D, dd, dw, db, de, d$, d0, cc, cw, cb, ce, c$, c0, yy, yw, y$, p, P, u
 * - Send: Enter (returns to Insert mode)
 */

export type VimMode = 'insert' | 'normal';
export type VimPendingOp = '' | 'd' | 'c' | 'y' | 'g';

export interface VimKeyEventLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}

export interface VimUndoEntry {
  text: string;
  cursor: number;
}

export interface VimResult {
  handled: boolean;
  nextMode: VimMode;
  nextPending: VimPendingOp;
  nextText?: string;
  nextCursor: number;
  yankedText?: string;
  yankedLinewise?: boolean;
  pushUndo?: boolean;
  popUndo?: boolean;
  submit?: boolean;
  clearQuote?: boolean;
}

function lineStartOf(text: string, pos: number): number {
  const idx = text.lastIndexOf('\n', Math.max(0, pos - 1));
  return idx === -1 ? 0 : idx + 1;
}

function lineEndOf(text: string, pos: number): number {
  const idx = text.indexOf('\n', pos);
  return idx === -1 ? text.length : idx;
}

function firstNonBlankOfLine(text: string, pos: number): number {
  const ls = lineStartOf(text, pos);
  const le = lineEndOf(text, pos);
  let i = ls;
  while (i < le && (text[i] === ' ' || text[i] === '\t')) i += 1;
  return i;
}

function isWordChar(ch: string): boolean {
  return /[\p{L}\p{N}_]/u.test(ch);
}

function nextWordStart(text: string, pos: number): number {
  const n = text.length;
  let i = pos;
  if (i >= n) return n;
  if (isWordChar(text[i])) {
    while (i < n && isWordChar(text[i])) i += 1;
  } else if (!/\s/.test(text[i])) {
    while (i < n && !isWordChar(text[i]) && !/\s/.test(text[i])) i += 1;
  }
  while (i < n && /\s/.test(text[i])) i += 1;
  return i;
}

function prevWordStart(text: string, pos: number): number {
  let i = pos;
  while (i > 0 && /\s/.test(text[i - 1])) i -= 1;
  if (i === 0) return 0;
  if (isWordChar(text[i - 1])) {
    while (i > 0 && isWordChar(text[i - 1])) i -= 1;
  } else {
    while (i > 0 && !isWordChar(text[i - 1]) && !/\s/.test(text[i - 1])) i -= 1;
  }
  return i;
}

function nextWordEnd(text: string, pos: number): number {
  const n = text.length;
  if (n === 0) return 0;
  let i = Math.min(pos + 1, n - 1);
  while (i < n && /\s/.test(text[i])) i += 1;
  if (i >= n) return n - 1;
  if (isWordChar(text[i])) {
    while (i + 1 < n && isWordChar(text[i + 1])) i += 1;
  } else {
    while (i + 1 < n && !isWordChar(text[i + 1]) && !/\s/.test(text[i + 1])) i += 1;
  }
  return i;
}

function clampNormalCursor(text: string, pos: number): number {
  if (text.length === 0) return 0;
  const clamped = Math.max(0, Math.min(text.length - 1, pos));
  const ls = lineStartOf(text, clamped);
  const le = lineEndOf(text, clamped);
  if (le === ls) return ls;
  return Math.min(clamped, le - 1);
}

function deleteWholeLine(text: string, pos: number): { nextText: string; nextCursor: number; killed: string } {
  const ls = lineStartOf(text, pos);
  const le = lineEndOf(text, pos);
  const killed = text.slice(ls, le);
  let nextText: string;
  let nextCursor: number;
  if (le < text.length && text[le] === '\n') {
    nextText = text.slice(0, ls) + text.slice(le + 1);
    nextCursor = clampNormalCursor(nextText, ls);
  } else if (ls > 0 && text[ls - 1] === '\n') {
    nextText = text.slice(0, ls - 1);
    nextCursor = clampNormalCursor(nextText, lineStartOf(nextText, Math.max(0, ls - 2)));
  } else {
    nextText = '';
    nextCursor = 0;
  }
  return { nextText, nextCursor, killed };
}

function applyOperatorRange(
  op: 'd' | 'c' | 'y',
  text: string,
  from: number,
  to: number,
): VimResult {
  const start = Math.max(0, Math.min(from, to));
  const end = Math.min(text.length, Math.max(from, to));
  const slice = text.slice(start, end);

  if (op === 'y') {
    return {
      handled: true,
      nextMode: 'normal',
      nextPending: '',
      nextCursor: start,
      yankedText: slice,
      yankedLinewise: false,
    };
  }
  const nextText = text.slice(0, start) + text.slice(end);
  if (op === 'c') {
    return {
      handled: true,
      nextMode: 'insert',
      nextPending: '',
      nextText,
      nextCursor: start,
      yankedText: slice,
      yankedLinewise: false,
      pushUndo: true,
    };
  }
  return {
    handled: true,
    nextMode: 'normal',
    nextPending: '',
    nextText,
    nextCursor: clampNormalCursor(nextText, start),
    yankedText: slice,
    yankedLinewise: false,
    pushUndo: true,
  };
}

/**
 * Handles key events when the composer is in Vim `normal` mode.
 */
export function applyVimNormalKey(
  e: VimKeyEventLike,
  text: string,
  cursor: number,
  {
    pending = '',
    registerText = '',
    registerLinewise = false,
  }: {
    pending?: VimPendingOp;
    registerText?: string;
    registerLinewise?: boolean;
  } = {},
): VimResult | null {
  // Let Cmd/Ctrl/Alt browser & readline combos pass through (except Escape)
  if ((e.metaKey || e.ctrlKey || e.altKey) && e.key !== 'Escape') {
    return null;
  }

  const key = e.key;
  const pos = Math.max(0, Math.min(text.length, cursor));

  if (key === 'Escape') {
    if (pending) {
      return { handled: true, nextMode: 'normal', nextPending: '', nextCursor: pos };
    }
    return { handled: true, nextMode: 'normal', nextPending: '', nextCursor: pos, clearQuote: true };
  }

  if (key === 'Enter') {
    return {
      handled: true,
      nextMode: 'insert',
      nextPending: '',
      nextCursor: text.length,
      submit: true,
    };
  }

  // Handle pending two-key operators (dd, dw, cw, gg, yy, etc.)
  if (pending === 'g') {
    if (key === 'g') {
      return { handled: true, nextMode: 'normal', nextPending: '', nextCursor: 0 };
    }
    return { handled: true, nextMode: 'normal', nextPending: '', nextCursor: pos };
  }

  if (pending === 'd' || pending === 'c' || pending === 'y') {
    if (key === pending) {
      // dd / cc / yy (linewise!)
      if (pending === 'y') {
        const ls = lineStartOf(text, pos);
        const le = lineEndOf(text, pos);
        return {
          handled: true,
          nextMode: 'normal',
          nextPending: '',
          nextCursor: pos,
          yankedText: text.slice(ls, le),
          yankedLinewise: true,
        };
      }
      if (pending === 'c') {
        const ls = lineStartOf(text, pos);
        const le = lineEndOf(text, pos);
        const nextText = text.slice(0, ls) + text.slice(le);
        return {
          handled: true,
          nextMode: 'insert',
          nextPending: '',
          nextText,
          nextCursor: ls,
          yankedText: text.slice(ls, le),
          yankedLinewise: true,
          pushUndo: true,
        };
      }
      const { nextText, nextCursor, killed } = deleteWholeLine(text, pos);
      return {
        handled: true,
        nextMode: 'normal',
        nextPending: '',
        nextText,
        nextCursor,
        yankedText: killed,
        yankedLinewise: true,
        pushUndo: true,
      };
    }
    if (key === 'w') return applyOperatorRange(pending, text, pos, nextWordStart(text, pos));
    if (key === 'b') return applyOperatorRange(pending, text, prevWordStart(text, pos), pos);
    if (key === 'e') {
      const target = text.length > 0 ? Math.min(text.length, nextWordEnd(text, pos) + 1) : pos;
      return applyOperatorRange(pending, text, pos, target);
    }
    if (key === '$') return applyOperatorRange(pending, text, pos, lineEndOf(text, pos));
    if (key === '0') return applyOperatorRange(pending, text, lineStartOf(text, pos), pos);
    if (key === '^') return applyOperatorRange(pending, text, firstNonBlankOfLine(text, pos), pos);
    // Unrecognized motion cancels pending op cleanly
    return { handled: true, nextMode: 'normal', nextPending: '', nextCursor: pos };
  }

  switch (key) {
    // --- Enter Insert Mode ---
    case 'i':
      return { handled: true, nextMode: 'insert', nextPending: '', nextCursor: pos };
    case 'I':
      return {
        handled: true,
        nextMode: 'insert',
        nextPending: '',
        nextCursor: firstNonBlankOfLine(text, pos),
      };
    case 'a': {
      const le = lineEndOf(text, pos);
      return {
        handled: true,
        nextMode: 'insert',
        nextPending: '',
        nextCursor: Math.min(le, pos + (text.length > 0 ? 1 : 0)),
      };
    }
    case 'A':
      return {
        handled: true,
        nextMode: 'insert',
        nextPending: '',
        nextCursor: lineEndOf(text, pos),
      };
    case 'o': {
      const le = lineEndOf(text, pos);
      const nextText = text.slice(0, le) + '\n' + text.slice(le);
      return {
        handled: true,
        nextMode: 'insert',
        nextPending: '',
        nextText,
        nextCursor: le + 1,
        pushUndo: true,
      };
    }
    case 'O': {
      const ls = lineStartOf(text, pos);
      const nextText = text.slice(0, ls) + '\n' + text.slice(ls);
      return {
        handled: true,
        nextMode: 'insert',
        nextPending: '',
        nextText,
        nextCursor: ls,
        pushUndo: true,
      };
    }
    case 's': {
      if (pos >= text.length) {
        return { handled: true, nextMode: 'insert', nextPending: '', nextCursor: pos };
      }
      const killed = text[pos];
      const nextText = text.slice(0, pos) + text.slice(pos + 1);
      return {
        handled: true,
        nextMode: 'insert',
        nextPending: '',
        nextText,
        nextCursor: pos,
        yankedText: killed,
        yankedLinewise: false,
        pushUndo: true,
      };
    }
    case 'S': {
      const ls = lineStartOf(text, pos);
      const le = lineEndOf(text, pos);
      const nextText = text.slice(0, ls) + text.slice(le);
      return {
        handled: true,
        nextMode: 'insert',
        nextPending: '',
        nextText,
        nextCursor: ls,
        yankedText: text.slice(ls, le),
        yankedLinewise: true,
        pushUndo: true,
      };
    }
    case 'C': {
      const le = lineEndOf(text, pos);
      const nextText = text.slice(0, pos) + text.slice(le);
      return {
        handled: true,
        nextMode: 'insert',
        nextPending: '',
        nextText,
        nextCursor: pos,
        yankedText: text.slice(pos, le),
        yankedLinewise: false,
        pushUndo: true,
      };
    }

    // --- Motions ---
    case 'h':
    case 'ArrowLeft': {
      const ls = lineStartOf(text, pos);
      return { handled: true, nextMode: 'normal', nextPending: '', nextCursor: Math.max(ls, pos - 1) };
    }
    case 'l':
    case 'ArrowRight': {
      const le = lineEndOf(text, pos);
      const maxCol = le > lineStartOf(text, pos) ? le - 1 : le;
      return { handled: true, nextMode: 'normal', nextPending: '', nextCursor: Math.min(maxCol, pos + 1) };
    }
    case 'j':
    case 'ArrowDown': {
      const le = lineEndOf(text, pos);
      if (le >= text.length) return { handled: true, nextMode: 'normal', nextPending: '', nextCursor: pos };
      const col = pos - lineStartOf(text, pos);
      const nextLs = le + 1;
      const nextLe = lineEndOf(text, nextLs);
      const target = nextLe > nextLs ? Math.min(nextLe - 1, nextLs + col) : nextLs;
      return { handled: true, nextMode: 'normal', nextPending: '', nextCursor: target };
    }
    case 'k':
    case 'ArrowUp': {
      const ls = lineStartOf(text, pos);
      if (ls <= 0) return { handled: true, nextMode: 'normal', nextPending: '', nextCursor: pos };
      const col = pos - ls;
      const prevLe = ls - 1;
      const prevLs = lineStartOf(text, prevLe);
      const target = prevLe > prevLs ? Math.min(prevLe - 1, prevLs + col) : prevLs;
      return { handled: true, nextMode: 'normal', nextPending: '', nextCursor: target };
    }
    case '0':
      return { handled: true, nextMode: 'normal', nextPending: '', nextCursor: lineStartOf(text, pos) };
    case '^':
      return {
        handled: true,
        nextMode: 'normal',
        nextPending: '',
        nextCursor: firstNonBlankOfLine(text, pos),
      };
    case '$': {
      const ls = lineStartOf(text, pos);
      const le = lineEndOf(text, pos);
      return {
        handled: true,
        nextMode: 'normal',
        nextPending: '',
        nextCursor: le > ls ? le - 1 : ls,
      };
    }
    case 'w':
      return {
        handled: true,
        nextMode: 'normal',
        nextPending: '',
        nextCursor: clampNormalCursor(text, nextWordStart(text, pos)),
      };
    case 'b':
      return {
        handled: true,
        nextMode: 'normal',
        nextPending: '',
        nextCursor: prevWordStart(text, pos),
      };
    case 'e':
      return {
        handled: true,
        nextMode: 'normal',
        nextPending: '',
        nextCursor: nextWordEnd(text, pos),
      };
    case 'G': {
      const lastLs = lineStartOf(text, text.length);
      return {
        handled: true,
        nextMode: 'normal',
        nextPending: '',
        nextCursor: clampNormalCursor(text, lastLs),
      };
    }

    // --- Single-key edits & register ---
    case 'x': {
      if (pos >= text.length || text[pos] === '\n') {
        return { handled: true, nextMode: 'normal', nextPending: '', nextCursor: pos };
      }
      const killed = text[pos];
      const nextText = text.slice(0, pos) + text.slice(pos + 1);
      return {
        handled: true,
        nextMode: 'normal',
        nextPending: '',
        nextText,
        nextCursor: clampNormalCursor(nextText, pos),
        yankedText: killed,
        yankedLinewise: false,
        pushUndo: true,
      };
    }
    case 'X': {
      const ls = lineStartOf(text, pos);
      if (pos <= ls) return { handled: true, nextMode: 'normal', nextPending: '', nextCursor: pos };
      const killed = text[pos - 1];
      const nextText = text.slice(0, pos - 1) + text.slice(pos);
      return {
        handled: true,
        nextMode: 'normal',
        nextPending: '',
        nextText,
        nextCursor: clampNormalCursor(nextText, pos - 1),
        yankedText: killed,
        yankedLinewise: false,
        pushUndo: true,
      };
    }
    case 'D': {
      const le = lineEndOf(text, pos);
      return applyOperatorRange('d', text, pos, le);
    }
    case 'p': {
      if (!registerText) return { handled: true, nextMode: 'normal', nextPending: '', nextCursor: pos };
      if (registerLinewise) {
        const le = lineEndOf(text, pos);
        const nextText = text.slice(0, le) + '\n' + registerText + text.slice(le);
        return {
          handled: true,
          nextMode: 'normal',
          nextPending: '',
          nextText,
          nextCursor: le + 1,
          pushUndo: true,
        };
      }
      const insertAt = Math.min(text.length, pos + (text.length > 0 && text[pos] !== '\n' ? 1 : 0));
      const nextText = text.slice(0, insertAt) + registerText + text.slice(insertAt);
      return {
        handled: true,
        nextMode: 'normal',
        nextPending: '',
        nextText,
        nextCursor: clampNormalCursor(nextText, insertAt + registerText.length - 1),
        pushUndo: true,
      };
    }
    case 'P': {
      if (!registerText) return { handled: true, nextMode: 'normal', nextPending: '', nextCursor: pos };
      if (registerLinewise) {
        const ls = lineStartOf(text, pos);
        const nextText = text.slice(0, ls) + registerText + '\n' + text.slice(ls);
        return {
          handled: true,
          nextMode: 'normal',
          nextPending: '',
          nextText,
          nextCursor: ls,
          pushUndo: true,
        };
      }
      const nextText = text.slice(0, pos) + registerText + text.slice(pos);
      return {
        handled: true,
        nextMode: 'normal',
        nextPending: '',
        nextText,
        nextCursor: clampNormalCursor(nextText, pos + registerText.length - 1),
        pushUndo: true,
      };
    }
    case 'u':
      return { handled: true, nextMode: 'normal', nextPending: '', nextCursor: pos, popUndo: true };

    // --- Two-key operator prefixes ---
    case 'd':
    case 'c':
    case 'y':
    case 'g':
      return { handled: true, nextMode: 'normal', nextPending: key, nextCursor: pos };

    default:
      // In Normal mode, ignore printable non-command keys so typing never leaks raw chars
      if (key.length === 1) {
        return { handled: true, nextMode: 'normal', nextPending: '', nextCursor: pos };
      }
      return null;
  }
}
