import { type ClipboardEvent, type KeyboardEvent, type RefObject, useMemo, useRef, useState } from 'react';
import hljs from 'highlight.js/lib/common';
import { hasCodeFence, hasCodeMarkdown, renderHighlightedComposerHtml } from '@/lib/code-fence';
import { cn } from '@/lib/utils';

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
 * Messenger composer input with IN-PLACE ` ``` ` code block syntax highlighting:
 * - No extra preview panel or toolbar button needed.
 * - Uses a pixel-aligned synced `highlight.js` backdrop behind the native `<textarea>`.
 * - Automatically yields to native text color during CJK IME composition so candidate
 *   underlines & pre-edit text are 100% visible and never disturbed.
 */
export function InlineCodeComposer({
  textareaRef,
  value,
  placeholder,
  onChange,
  onPaste,
  onKeyDown,
  onCompositionStart,
  onCompositionEnd,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  placeholder: string;
  onChange: (val: string) => void;
  onPaste: (e: ClipboardEvent<HTMLTextAreaElement>) => void;
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  onCompositionStart?: () => void;
  onCompositionEnd?: () => void;
}) {
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const [composing, setComposing] = useState(false);

  const hasFence = useMemo(() => hasCodeFence(value), [value]);
  const hasCode = useMemo(() => hasCodeMarkdown(value), [value]);
  const showHighlightOverlay = hasCode && !composing;

  const highlightedHtml = useMemo(
    () => (showHighlightOverlay ? renderHighlightedComposerHtml(value, highlightForComposer) : ''),
    [value, showHighlightOverlay],
  );

  // Shared typography & spacing metrics MUST match 1:1 between backdrop and textarea
  const sharedTextClass = cn(
    'w-full whitespace-pre-wrap break-words px-3 py-2.5 leading-relaxed',
    hasFence ? 'font-mono text-xs' : 'font-sans text-sm',
  );

  const syncScroll = () => {
    if (backdropRef.current && textareaRef.current) {
      backdropRef.current.scrollTop = textareaRef.current.scrollTop;
      backdropRef.current.scrollLeft = textareaRef.current.scrollLeft;
    }
  };

  return (
    <div
      className={cn(
        'relative flex-1 overflow-hidden rounded-md border border-input bg-transparent shadow-xs transition-[color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50 dark:bg-input/30',
        hasFence ? 'min-h-[88px] max-h-56' : 'min-h-[44px] max-h-44',
      )}
    >
      {/* Synced in-input syntax-highlighted backdrop (only active when ``` fence exists & not IME composing) */}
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
          syncScroll();
        }}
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
        rows={hasFence ? 4 : 1}
        className={cn(
          sharedTextClass,
          'relative z-10 block h-full resize-none bg-transparent outline-none placeholder:text-muted-foreground',
          hasFence ? 'min-h-[88px] max-h-56' : 'min-h-[44px] max-h-44',
          showHighlightOverlay
            ? 'text-transparent caret-foreground selection:bg-primary/25'
            : 'text-foreground',
        )}
      />
    </div>
  );
}
