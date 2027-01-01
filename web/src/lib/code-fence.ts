export interface ComposerCodeBlock {
  index: number;
  language: string;
  code: string;
  closed: boolean;
  openFenceStart: number;
  langStart: number;
  langEnd: number;
}

const FENCE_LINE_RE = /^[ \t]*```([\w+-]*)[ \t]*$/;

/**
 * Returns true if the text contains at least one fenced code block opener (` ``` `).
 */
export function hasCodeFence(text: string): boolean {
  return /(?:^|\n)[ \t]*```/.test(text);
}

/**
 * Returns true when `cursorPos` is currently inside a fenced code block
 * (an odd number of line-start ` ``` ` fences appear before `cursorPos`,
 * or the current line itself is an opening ` ```lang ` fence).
 */
export function isCursorInsideCodeFence(text: string, cursorPos: number): boolean {
  const before = text.slice(0, cursorPos);
  const lines = before.split('\n');
  let inside = false;
  for (let i = 0; i < lines.length; i += 1) {
    if (FENCE_LINE_RE.test(lines[i])) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Extracts all fenced code blocks (including in-progress unclosed ones) for live syntax highlighting.
 */
export function extractComposerCodeBlocks(text: string): ComposerCodeBlock[] {
  const lines = text.split('\n');
  const blocks: ComposerCodeBlock[] = [];
  let offset = 0;
  let current: {
    language: string;
    codeLines: string[];
    openFenceStart: number;
    langStart: number;
    langEnd: number;
  } | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const fenceMatch = line.match(FENCE_LINE_RE);
    if (fenceMatch) {
      if (!current) {
        const tickPos = line.indexOf('```');
        const lang = fenceMatch[1] || '';
        current = {
          language: lang,
          codeLines: [],
          openFenceStart: offset + tickPos,
          langStart: offset + tickPos + 3,
          langEnd: offset + tickPos + 3 + lang.length,
        };
      } else {
        blocks.push({
          index: blocks.length,
          language: current.language,
          code: current.codeLines.join('\n'),
          closed: true,
          openFenceStart: current.openFenceStart,
          langStart: current.langStart,
          langEnd: current.langEnd,
        });
        current = null;
      }
    } else if (current) {
      current.codeLines.push(line);
    }
    offset += line.length + 1;
  }

  if (current) {
    blocks.push({
      index: blocks.length,
      language: current.language,
      code: current.codeLines.join('\n'),
      closed: false,
      openFenceStart: current.openFenceStart,
      langStart: current.langStart,
      langEnd: current.langEnd,
    });
  }

  return blocks;
}

/**
 * Smart Enter inside composer code blocks:
 * - If cursor is at the end of a freshly typed opening ` ```lang ` line and total fences are odd,
 *   auto-closes `\n\n``` ` and puts cursor cleanly inside the block.
 * - If cursor is anywhere inside a code fence, inserts a newline preserving indentation (never sends).
 * - Outside code fences, returns `null` so normal Enter submits the message.
 */
export function handleFenceEnter(
  text: string,
  selectionStart: number,
  selectionEnd: number,
): { nextText: string; nextCursor: number } | null {
  if (!isCursorInsideCodeFence(text, selectionStart)) return null;

  const before = text.slice(0, selectionStart);
  const after = text.slice(selectionEnd);
  const lastNewline = before.lastIndexOf('\n');
  const currentLine = before.slice(lastNewline + 1);

  // Count total fence lines in the full draft
  const totalFences = text.split('\n').filter((l) => FENCE_LINE_RE.test(l)).length;
  const isOpeningFenceLine = FENCE_LINE_RE.test(currentLine) && totalFences % 2 === 1;

  if (isOpeningFenceLine) {
    const insert = '\n\n```';
    const nextText = `${before}${insert}${after}`;
    return { nextText, nextCursor: selectionStart + 1 };
  }

  const indentMatch = currentLine.match(/^([ \t]*)/);
  const indent = indentMatch ? indentMatch[1] : '';
  const nextText = `${before}\n${indent}${after}`;
  return { nextText, nextCursor: selectionStart + 1 + indent.length };
}

/**
 * Inserts a fenced code block around the current selection (or an empty block) and positions cursor inside.
 */
export function insertCodeBlockSnippet(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  lang = '',
): { nextText: string; nextCursor: number } {
  const before = text.slice(0, selectionStart);
  const selected = text.slice(selectionStart, selectionEnd);
  const after = text.slice(selectionEnd);
  const needsLeadingNewline = before.length > 0 && !before.endsWith('\n');
  const needsTrailingNewline = after.length > 0 && !after.startsWith('\n');
  const prefix = `${needsLeadingNewline ? '\n' : ''}\`\`\`${lang}\n`;
  const suffix = `\n\`\`\`${needsTrailingNewline ? '\n' : ''}`;
  const nextText = `${before}${prefix}${selected}${suffix}${after}`;
  const nextCursor = before.length + prefix.length + selected.length;
  return { nextText, nextCursor };
}

/**
 * Inserts 2-space indentation when pressing Tab inside a code block.
 */
export function insertCodeIndent(
  text: string,
  selectionStart: number,
  selectionEnd: number,
): { nextText: string; nextCursor: number } {
  const before = text.slice(0, selectionStart);
  const after = text.slice(selectionEnd);
  return {
    nextText: `${before}  ${after}`,
    nextCursor: selectionStart + 2,
  };
}
