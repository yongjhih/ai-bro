import { memo, useMemo, useState } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import hljs from 'highlight.js/lib/common';
import { Braces, Check, Copy, FileCode2, FileText, Table as TableIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { parseCsvOrTsv, tryParseRejson } from '@/lib/rejson';
import { normalizeTerminalOutput } from '@/lib/terminal-output';
import { enrichMarkdownLinks, parseMessageAttachments } from '@/lib/attachments';
import { api } from '@/lib/api';
import { RejsonViewer } from './RejsonViewer';
import { HoverPreviewLink } from './LinkHoverPreview';
import type { Locale } from '@/lib/i18n';
import type { UploadedAttachment } from '@/lib/types';

const REMARK_PLUGINS = [remarkGfm];
const safeUrlTransform = (url: string) => (/^(https?:|mailto:|file:|#|\/)/i.test(url) ? url : '');

function highlightCode(code: string, lang: string): { html: string; detectedLang: string } {
  const normalized = lang.toLowerCase().trim();
  try {
    if (normalized && hljs.getLanguage(normalized)) {
      const res = hljs.highlight(code, { language: normalized, ignoreIllegals: true });
      return { html: res.value, detectedLang: normalized };
    }
    if (code.length <= 20_000) {
      const auto = hljs.highlightAuto(code);
      return { html: auto.value, detectedLang: normalized || auto.language || 'text' };
    }
  } catch {
    // fallback plain text
  }
  const escaped = code
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return { html: escaped, detectedLang: normalized || 'text' };
}

function CodeBlock({
  code: rawCode,
  language,
  locale,
}: {
  code: string;
  language: string;
  locale: Locale;
}) {
  const code = useMemo(() => normalizeTerminalOutput(rawCode), [rawCode]);
  const [copied, setCopied] = useState(false);
  const rejsonParsed = useMemo(() => tryParseRejson(code, language), [code, language]);
  const csvRows = useMemo(() => {
    const l = language.toLowerCase();
    if (l === 'csv') return parseCsvOrTsv(code, ',');
    if (l === 'tsv') return parseCsvOrTsv(code, '\t');
    return null;
  }, [code, language]);

  // Auto-default to rejson tree when nested wrappers (JWT/Base64/escaped-JSON/URL) are detected!
  const [mode, setMode] = useState<'code' | 'rejson' | 'table'>(() =>
    rejsonParsed && rejsonParsed.nestedWrappers > 0 ? 'rejson' : 'code',
  );

  const highlighted = useMemo(() => highlightCode(code, language), [code, language]);

  const handleCopy = () => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="my-2 w-full max-w-full overflow-hidden rounded-lg border bg-background text-foreground">
      <div className="flex items-center justify-between gap-2 border-b bg-muted/50 px-3 py-1.5 text-[11px]">
        <span className="font-mono font-medium text-muted-foreground">
          {language || highlighted.detectedLang}
        </span>
        <div className="flex items-center gap-1.5">
          {rejsonParsed && (
            <button
              type="button"
              onClick={() => setMode((m) => (m === 'rejson' ? 'code' : 'rejson'))}
              className={cn(
                'inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-medium transition-colors',
                mode === 'rejson'
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-background/80 text-muted-foreground hover:text-foreground',
              )}
            >
              <Braces className="size-3" />
              <span>
                rejson{rejsonParsed.nestedWrappers > 0 ? ` (${rejsonParsed.nestedWrappers})` : ''}
              </span>
            </button>
          )}
          {csvRows && (
            <button
              type="button"
              onClick={() => setMode((m) => (m === 'table' ? 'code' : 'table'))}
              className={cn(
                'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors',
                mode === 'table'
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-background/80 text-muted-foreground hover:text-foreground',
              )}
            >
              <TableIcon className="size-3" />
              <span>{locale === 'zh-TW' ? '表格' : 'Table'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-background hover:text-foreground"
          >
            {copied ? (
              <Check className="size-3 text-[var(--status-running)]" />
            ) : (
              <Copy className="size-3" />
            )}
            <span>{copied ? (locale === 'zh-TW' ? '已複製' : 'Copied') : locale === 'zh-TW' ? '複製' : 'Copy'}</span>
          </button>
        </div>
      </div>

      {mode === 'rejson' && rejsonParsed ? (
        <div className="p-2">
          <RejsonViewer result={rejsonParsed} compact />
        </div>
      ) : mode === 'table' && csvRows ? (
        <div className="max-h-80 w-full max-w-full overflow-auto p-2">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b bg-muted/40">
                {csvRows[0].map((h, i) => (
                  <th key={i} className="px-2 py-1 font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {csvRows.slice(1).map((row, ri) => (
                <tr key={ri} className="border-b last:border-b-0">
                  {row.map((cell, ci) => (
                    <td key={ci} className="px-2 py-1 font-mono text-[11px]">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <pre className="max-h-[420px] max-w-full overflow-auto p-3 font-mono text-xs leading-relaxed">
          <code
            className="hljs"
            dangerouslySetInnerHTML={{ __html: highlighted.html }}
          />
        </pre>
      )}
    </div>
  );
}

/**
 * Multi-format message renderer supporting:
 * - Full GFM Markdown (headings, lists, task checklists, tables, blockquotes, links, file:// chips)
 * - Syntax-highlighted fenced code blocks with Copy + CSV/TSV table view
 * - Automatic `rejson` recursive decoding for JSON/YAML/CSV/TSV/JWT/Base64/escaped-JSON/URLs
 */
export const RichMessageContent = memo(function RichMessageContent({
  text,
  variant,
  locale,
  githubRepo,
  explicitAttachments,
}: {
  text: string;
  variant: 'user' | 'assistant';
  locale: Locale;
  githubRepo?: string | null;
  explicitAttachments?: UploadedAttachment[] | null;
}) {
  const { cleanText, attachments } = useMemo(
    () => parseMessageAttachments(text, explicitAttachments),
    [text, explicitAttachments],
  );
  const enrichedMarkdown = useMemo(
    () => enrichMarkdownLinks(cleanText, githubRepo),
    [cleanText, githubRepo],
  );
  const standaloneRejson = useMemo(() => tryParseRejson(cleanText), [cleanText]);
  const [showRawStandalone, setShowRawStandalone] = useState(false);

  const isUser = variant === 'user';

  // Memoize markdown components so parent SSE/poll re-renders NEVER unmount HoverPreviewLink!
  const markdownComponents = useMemo<Components>(
    () => ({
      h1: ({ children }) => <h1 className="mt-3 mb-1.5 text-base font-bold first:mt-0">{children}</h1>,
      h2: ({ children }) => <h2 className="mt-3 mb-1.5 text-[15px] font-bold first:mt-0">{children}</h2>,
      h3: ({ children }) => <h3 className="mt-2.5 mb-1 text-sm font-semibold first:mt-0">{children}</h3>,
      p: ({ children }) => <p className="my-1.5 first:mt-0 last:mb-0">{children}</p>,
      ul: ({ children }) => <ul className="my-1.5 list-disc pl-5 first:mt-0 last:mb-0">{children}</ul>,
      ol: ({ children }) => <ol className="my-1.5 list-decimal pl-5 first:mt-0 last:mb-0">{children}</ol>,
      li: ({ children }) => <li className="my-0.5">{children}</li>,
      blockquote: ({ children }) => (
        <blockquote
          className={cn(
            'my-2 border-l-2 pl-3 italic',
            isUser ? 'border-primary-foreground/50 opacity-90' : 'border-border text-muted-foreground',
          )}
        >
          {children}
        </blockquote>
      ),
      hr: () => <hr className="my-2.5 border-border/70" />,
      table: ({ children }) => (
        <div className="my-2 w-full max-w-full overflow-x-auto rounded-md border bg-background text-foreground">
          <table className="w-full border-collapse text-left text-xs">{children}</table>
        </div>
      ),
      thead: ({ children }) => <thead className="border-b bg-muted/50">{children}</thead>,
      th: ({ children }) => <th className="px-2.5 py-1.5 font-semibold">{children}</th>,
      td: ({ children }) => <td className="border-t px-2.5 py-1.5">{children}</td>,
      a: ({ href, children }) => {
        const url = href || '';
        if (url.startsWith('file://')) {
          const cleanPath = decodeURIComponent(url.replace(/^file:\/\//, ''));
          return (
            <button
              type="button"
              onClick={() => navigator.clipboard?.writeText(cleanPath).catch(() => {})}
              title={`${cleanPath} (${locale === 'zh-TW' ? '點擊複製路徑' : 'Click to copy path'})`}
              className={cn(
                'inline-flex max-w-full items-center gap-1 rounded px-1.5 py-0.5 text-left font-mono text-[12px] align-baseline break-all [overflow-wrap:anywhere] transition-colors',
                isUser
                  ? 'bg-primary-foreground/15 text-primary-foreground hover:bg-primary-foreground/25'
                  : 'bg-muted text-foreground hover:bg-accent',
              )}
            >
              <FileCode2 className="size-3 shrink-0 opacity-75" />
              <span className="min-w-0 break-all">{children}</span>
            </button>
          );
        }
        if (/^https?:\/\//i.test(url)) {
          return (
            <HoverPreviewLink
              href={url}
              locale={locale}
              className={cn(
                'break-words [overflow-wrap:anywhere] underline underline-offset-2',
                isUser ? 'text-primary-foreground' : 'text-primary',
              )}
            >
              {children}
            </HoverPreviewLink>
          );
        }
        return (
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className={cn(
              'break-words [overflow-wrap:anywhere] underline underline-offset-2',
              isUser ? 'text-primary-foreground' : 'text-primary',
            )}
          >
            {children}
          </a>
        );
      },
      pre: ({ children }) => <>{children}</>,
      code: ({ className, children }) => {
        const raw = String(children ?? '').replace(/\n$/, '');
        const match = /language-([\w+-]+)/.exec(className || '');
        const isBlock = Boolean(match) || raw.includes('\n');
        if (isBlock) {
          return <CodeBlock code={raw} language={match?.[1] || ''} locale={locale} />;
        }
        const trimmed = raw.trim();
        if (/^https?:\/\/\S+$/i.test(trimmed)) {
          return (
            <HoverPreviewLink
              href={trimmed}
              locale={locale}
              className={cn(
                'inline max-w-full rounded px-1.5 py-0.5 font-mono text-[0.86em] break-all [overflow-wrap:anywhere] underline underline-offset-2 transition-colors',
                isUser
                  ? 'bg-primary-foreground/15 text-primary-foreground hover:bg-primary-foreground/25'
                  : 'bg-muted text-primary hover:bg-accent',
              )}
            >
              {trimmed}
            </HoverPreviewLink>
          );
        }
        if (/^file:\/\/\S+$/i.test(trimmed)) {
          const cleanPath = decodeURIComponent(trimmed.replace(/^file:\/\//i, ''));
          return (
            <button
              type="button"
              onClick={() => navigator.clipboard?.writeText(cleanPath).catch(() => {})}
              title={`${cleanPath} (${locale === 'zh-TW' ? '點擊複製路徑' : 'Click to copy path'})`}
              className={cn(
                'inline-flex max-w-full items-center gap-1 rounded px-1.5 py-0.5 text-left font-mono text-[0.86em] align-baseline break-all [overflow-wrap:anywhere] transition-colors',
                isUser
                  ? 'bg-primary-foreground/15 text-primary-foreground hover:bg-primary-foreground/25'
                  : 'bg-muted text-foreground hover:bg-accent',
              )}
            >
              <FileCode2 className="size-3 shrink-0 opacity-75" />
              <span className="min-w-0 break-all">{trimmed}</span>
            </button>
          );
        }
        return (
          <code
            className={cn(
              'rounded px-1.5 py-0.5 font-mono text-[0.86em] break-words [overflow-wrap:anywhere]',
              isUser
                ? 'bg-primary-foreground/15 text-primary-foreground'
                : 'bg-muted text-foreground',
            )}
          >
            {children}
          </code>
        );
      },
    }),
    [isUser, locale],
  );

  const attachmentsView =
    attachments.length > 0 ? (
      <div className={cn('flex flex-wrap gap-2', cleanText && 'mt-2')}>
        {attachments.map((att) => {
          const resolvedUrl = att.url ? api.resolveUploadUrl(att.url) : null;
          if (att.isImage && resolvedUrl) {
            return (
              <a
                key={att.id}
                href={resolvedUrl}
                target="_blank"
                rel="noreferrer"
                title={att.filename}
                className="group relative block overflow-hidden rounded-lg border border-border/50 bg-background/20"
              >
                <img
                  src={resolvedUrl}
                  alt={att.filename}
                  data-testid="attachment-image-preview"
                  className="max-h-48 max-w-full rounded-lg object-cover transition-opacity group-hover:opacity-90 sm:max-w-64"
                />
                <span className="pointer-events-none absolute inset-x-0 bottom-0 truncate bg-black/55 px-2 py-0.5 text-[10px] text-white">
                  {att.filename}
                </span>
              </a>
            );
          }
          return (
            <button
              key={att.id}
              type="button"
              onClick={() => {
                if (resolvedUrl) window.open(resolvedUrl, '_blank', 'noreferrer');
                else navigator.clipboard?.writeText(att.localPath).catch(() => {});
              }}
              title={att.localPath}
              className={cn(
                'inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-colors sm:max-w-64',
                variant === 'user'
                  ? 'border-primary-foreground/25 bg-primary-foreground/15 text-primary-foreground hover:bg-primary-foreground/25'
                  : 'border-border bg-muted/60 text-foreground hover:bg-accent',
              )}
            >
              <FileText className="size-3.5 shrink-0" />
              <span className="truncate">{att.filename}</span>
            </button>
          );
        })}
      </div>
    ) : null;

  if (standaloneRejson && !showRawStandalone) {
    return (
      <div className="flex min-w-0 max-w-full flex-col gap-1.5 overflow-hidden">
        <RejsonViewer result={standaloneRejson} compact />
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setShowRawStandalone(true)}
            className="text-[10px] opacity-75 hover:underline hover:opacity-100"
          >
            {locale === 'zh-TW' ? '檢視原始文字' : 'View raw text'}
          </button>
        </div>
        {attachmentsView}
      </div>
    );
  }

  return (
    <div className={cn('ai-chat-md min-w-0 max-w-full text-sm leading-relaxed break-words [overflow-wrap:anywhere]', isUser && 'ai-chat-md-user')}>
      {enrichedMarkdown && (
        <ReactMarkdown
          remarkPlugins={REMARK_PLUGINS}
          urlTransform={safeUrlTransform}
          components={markdownComponents}
        >
          {enrichedMarkdown}
        </ReactMarkdown>
      )}
      {attachmentsView}
      {standaloneRejson && showRawStandalone && (
        <div className="mt-1.5 flex justify-end">
          <button
            type="button"
            onClick={() => setShowRawStandalone(false)}
            className="text-[10px] opacity-75 hover:underline hover:opacity-100"
          >
            {locale === 'zh-TW' ? '使用 rejson 展開' : 'Decode with rejson'}
          </button>
        </div>
      )}
    </div>
  );
});
