import {
  type ClipboardEvent,
  type KeyboardEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import hljs from 'highlight.js/lib/common';
import { hasCodeFence, hasCodeMarkdown, renderHighlightedComposerHtml } from '@/lib/code-fence';
import { cn } from '@/lib/utils';

export const DEFAULT_COMPOSER_MAX_HEIGHT = 220;
export const MIN_COMPOSER_MAX_HEIGHT = 100;
export const MAX_COMPOSER_MAX_HEIGHT = 500;

export function clampComposerMaxHeight(value?: number | null): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_COMPOSER_MAX_HEIGHT;
  return Math.min(MAX_COMPOSER_MAX_HEIGHT, Math.max(MIN_COMPOSER_MAX_HEIGHT, Math.round(n)));
}

function highlightForComposer(code: string, lang: string): string {
  const normalized = lang.toLowerCase().trim();
  if (!code) return '';
  try {
    if (normalized && hljs.getLanguage(normalized)) {
      return hljs.highlight(code, { language: normalized, ignoreIllegals: true }).value;
    }
    if (code.length <= 10_000) {
      return hljs.highlightAuto(code).value;
    }
  } catch {
    // fallback plain escaped
  }
  return code.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Messenger composer input with automatic multi-line height growth (up to configurable maxHeightPx)
 * and IN-PLACE ` ``` ` / `` `inline` `` code syntax highlighting:
 * - Auto-grows cleanly from 1 line up to `maxHeightPx`, then scrolls internally.
 * - Uses a pixel-aligned synced `highlight.js` backdrop behind the native `<textarea>`.
 * - Automatically yields to native text color during CJK IME composition so candidate
 *   underlines & pre-edit text are 100% visible and never disturbed.
 */
export function InlineCodeComposer({
  textareaRef,
  value,
  placeholder,
  onChange,
  onCursorChange,
  onPaste,
  onKeyDown,
  onCompositionStart,
  onCompositionEnd,
  vimMode = 'insert',
  vimPending = '',
  shellMode = false,
  onExitNormalMode,
  maxHeightPx = DEFAULT_COMPOSER_MAX_HEIGHT,
  enterKeyHint,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  placeholder: string;
  onChange: (val: string) => void;
  onCursorChange?: (pos: number) => void;
  onPaste: (e: ClipboardEvent<HTMLTextAreaElement>) => void;
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  onCompositionStart?: () => void;
  onCompositionEnd?: () => void;
  vimMode?: 'insert' | 'normal';
  vimPending?: string;
  shellMode?: boolean;
  onExitNormalMode?: () => void;
  maxHeightPx?: number;
  enterKeyHint?: 'enter' | 'done' | 'go' | 'next' | 'previous' | 'search' | 'send';
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const [composing, setComposing] = useState(false);

  const hasFence = useMemo(() => !shellMode && hasCodeFence(value), [value, shellMode]);
  const hasCode = useMemo(() => !shellMode && hasCodeMarkdown(value), [value, shellMode]);
  const showHighlightOverlay = hasCode && !composing;

  const minHeight = hasFence ? 88 : 44;
  const resolvedMaxHeight = Math.max(minHeight, clampComposerMaxHeight(maxHeightPx));

  const highlightedHtml = useMemo(
    () => (showHighlightOverlay ? renderHighlightedComposerHtml(value, highlightForComposer) : ''),
    [value, showHighlightOverlay],
  );

  // Shared typography & spacing metrics MUST match 1:1 between backdrop and textarea
  const sharedTextClass = cn(
    'w-full whitespace-pre-wrap break-words px-3 py-2.5 leading-relaxed',
    shellMode ? 'font-mono text-xs sm:text-sm' : hasFence ? 'font-mono text-xs' : 'font-sans text-sm',
  );

  const syncScroll = useCallback(() => {
    if (backdropRef.current && textareaRef.current) {
      backdropRef.current.scrollTop = textareaRef.current.scrollTop;
      backdropRef.current.scrollLeft = textareaRef.current.scrollLeft;
    }
  }, [textareaRef]);

  const adjustHeight = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    // Reset to 0px first so shrinking on delete measures exact content scrollHeight
    ta.style.height = '0px';
    const rawScrollHeight = ta.scrollHeight;
    const needed = Math.max(minHeight, rawScrollHeight);
    const nextHeight = Math.min(needed, resolvedMaxHeight);
    ta.style.height = `${nextHeight}px`;
    ta.style.overflowY = needed > resolvedMaxHeight ? 'auto' : 'hidden';
    syncScroll();
  }, [textareaRef, minHeight, resolvedMaxHeight, syncScroll]);

  useLayoutEffect(() => {
    adjustHeight();
  }, [adjustHeight, value, hasFence, resolvedMaxHeight]);

  // Re-measure when container width changes (e.g. sidebar resize or window resize changes line wrapping)
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(() => {
      adjustHeight();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [adjustHeight]);

  return (
    <div
      ref={containerRef}
      data-testid="composer-auto-grow-wrap"
      data-shell-mode={shellMode ? 'true' : undefined}
      data-max-height={resolvedMaxHeight}
      style={{ maxHeight: `${resolvedMaxHeight}px` }}
      className={cn(
        'relative flex-1 overflow-hidden rounded-md border bg-transparent shadow-xs transition-[color,box-shadow] focus-within:ring-[3px] dark:bg-input/30',
        vimMode === 'normal' || shellMode
          ? 'border-[var(--status-waiting)] focus-within:border-[var(--status-waiting)] focus-within:ring-[var(--status-waiting)]/30'
          : 'border-input focus-within:border-ring focus-within:ring-ring/50',
      )}
    >
      {vimMode === 'normal' && (
        <button
          type="button"
          data-testid="vim-mode-pill"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onExitNormalMode?.()}
          title="Vim NORMAL mode — press i/a or click to return to Insert mode"
          className="absolute right-1.5 bottom-1.5 z-20 inline-flex items-center gap-1 rounded bg-[var(--status-waiting)]/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wide text-[var(--status-waiting)] ring-1 ring-[var(--status-waiting)]/35 transition-colors hover:bg-[var(--status-waiting)]/25"
        >
          <span>NORMAL</span>
          {vimPending && <span className="opacity-85">· {vimPending}</span>}
        </button>
      )}
      {/* Synced in-input syntax-highlighted backdrop (only active when code markdown exists & not IME composing) */}
      {showHighlightOverlay && (
        <div
          ref={backdropRef}
          aria-hidden="true"
          data-testid="composer-inline-highlight"
          className={cn(
            sharedTextClass,
            'pointer-events-none absolute inset-0 overflow-hidden text-foreground',
          )}
          dangerouslySetInnerHTML={{ __html: highlightedHtml }}
        />
      )}

      <textarea
        ref={textareaRef}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          onCursorChange?.(e.target.selectionStart ?? e.target.value.length);
          syncScroll();
        }}
        onClick={(e) => onCursorChange?.(e.currentTarget.selectionStart ?? value.length)}
        onKeyUp={(e) => onCursorChange?.(e.currentTarget.selectionStart ?? value.length)}
        onSelect={(e) => onCursorChange?.(e.currentTarget.selectionStart ?? value.length)}
        onScroll={syncScroll}
        onPaste={onPaste}
        onCompositionStart={() => {
          setComposing(true);
          onCompositionStart?.();
        }}
        onCompositionEnd={() => {
          setComposing(false);
          onCompositionEnd?.();
        }}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        enterKeyHint={enterKeyHint}
        rows={1}
        style={{ minHeight: `${minHeight}px`, maxHeight: `${resolvedMaxHeight}px` }}
        className={cn(
          sharedTextClass,
          'relative z-10 block resize-none bg-transparent outline-none placeholder:text-muted-foreground',
          showHighlightOverlay
            ? 'text-transparent caret-foreground selection:bg-primary/25'
            : 'text-foreground',
        )}
      />
    </div>
  );
}
