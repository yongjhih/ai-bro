import { useMemo } from 'react';
import hljs from 'highlight.js/lib/common';
import { Code2 } from 'lucide-react';
import { extractComposerCodeBlocks, type ComposerCodeBlock } from '@/lib/code-fence';
import { getMessages, type Locale } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const QUICK_LANGS = ['ts', 'js', 'json', 'bash', 'python', 'sql'] as const;

function highlightSnippet(code: string, lang: string): { html: string; detected: string } {
  const normalized = lang.toLowerCase().trim();
  if (!code) return { html: '', detected: normalized || 'text' };
  try {
    if (normalized && hljs.getLanguage(normalized)) {
      const res = hljs.highlight(code, { language: normalized, ignoreIllegals: true });
      return { html: res.value, detected: normalized };
    }
    if (code.length <= 12_000) {
      const auto = hljs.highlightAuto(code);
      return { html: auto.value, detected: normalized || auto.language || 'text' };
    }
  } catch {
    // fallback escaped
  }
  const escaped = code
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return { html: escaped, detected: normalized || 'text' };
}

function HighlightedBlockCard({
  block,
  locale,
  onChangeLanguage,
}: {
  block: ComposerCodeBlock;
  locale: Locale;
  onChangeLanguage: (block: ComposerCodeBlock, nextLang: string) => void;
}) {
  const highlighted = useMemo(
    () => highlightSnippet(block.code, block.language),
    [block.code, block.language],
  );

  return (
    <div className="overflow-hidden rounded-lg border bg-background text-foreground">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/50 px-2.5 py-1 text-[11px]">
        <div className="flex items-center gap-1.5 font-mono text-muted-foreground">
          <Code2 className="size-3 text-primary" />
          <span className="font-semibold text-foreground">
            {block.language || highlighted.detected}
          </span>
          {!block.closed && (
            <span className="rounded bg-primary/12 px-1 py-0.5 text-[10px] text-primary">
              {locale === 'zh-TW' ? '編輯中' : 'editing'}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          {QUICK_LANGS.map((lang) => {
            const active = block.language.toLowerCase() === lang;
            return (
              <button
                key={lang}
                type="button"
                onClick={() => onChangeLanguage(block, lang)}
                className={cn(
                  'rounded px-1.5 py-0.5 font-mono text-[10px] transition-colors',
                  active
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-background hover:text-foreground',
                )}
              >
                {lang}
              </button>
            );
          })}
        </div>
      </div>
      <pre className="max-h-44 overflow-auto px-3 py-2 font-mono text-xs leading-relaxed">
        {block.code ? (
          <code className="hljs" dangerouslySetInnerHTML={{ __html: highlighted.html }} />
        ) : (
          <span className="text-muted-foreground/70">
            {locale === 'zh-TW' ? '// 在下方輸入程式碼，即時語法高亮預覽…' : '// Type code below for live syntax highlighting…'}
          </span>
        )}
      </pre>
    </div>
  );
}

/**
 * Live highlight.js syntax-highlighted preview strip shown directly above the composer
 * whenever the draft contains a fenced ` ``` ` code block.
 */
export function ComposerCodePreview({
  draft,
  locale,
  onReplaceDraft,
}: {
  draft: string;
  locale: Locale;
  onReplaceDraft: (nextDraft: string) => void;
}) {
  const t = getMessages(locale);
  const blocks = useMemo(() => extractComposerCodeBlocks(draft), [draft]);

  if (blocks.length === 0) return null;

  const handleChangeLanguage = (block: ComposerCodeBlock, nextLang: string) => {
    const nextDraft = `${draft.slice(0, block.langStart)}${nextLang}${draft.slice(block.langEnd)}`;
    onReplaceDraft(nextDraft);
  };

  return (
    <div
      data-testid="composer-code-preview"
      className="flex flex-col gap-1.5 rounded-xl border bg-muted/30 p-2"
    >
      <div className="flex items-center justify-between gap-2 px-0.5 text-[11px] text-muted-foreground">
        <span className="font-medium text-foreground">{t.codeBlockPreviewLabel}</span>
        <span className="font-mono text-[10px]">{t.codeBlockShortcutHint}</span>
      </div>
      <div className="flex flex-col gap-1.5">
        {blocks.map((block) => (
          <HighlightedBlockCard
            key={block.index}
            block={block}
            locale={locale}
            onChangeLanguage={handleChangeLanguage}
          />
        ))}
      </div>
    </div>
  );
}
