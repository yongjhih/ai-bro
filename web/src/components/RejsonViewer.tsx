import { useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy, ExternalLink } from 'lucide-react';
import { cn } from '@/lib/utils';
import { extractDecodedValue, type RejsonCodec, type RejsonNode, type RejsonParseResult } from '@/lib/rejson';

const CODEC_LABELS: Partial<Record<RejsonCodec, string>> = {
  jwt: 'jwt',
  'escaped-json': 'escaped-json',
  url: 'url',
  base64: 'base64',
  base64url: 'base64url',
  'root-yaml': 'yaml',
  'root-csv': 'csv',
  'root-tsv': 'tsv',
};

function PrimitiveValue({ value }: { value: unknown }) {
  if (value === null) return <span className="text-muted-foreground">null</span>;
  if (typeof value === 'boolean') {
    return <span className="text-[var(--status-hibernated)]">{String(value)}</span>;
  }
  if (typeof value === 'number') {
    return <span className="text-[var(--status-waiting)] tabular-nums">{String(value)}</span>;
  }
  return <span className="break-all text-[var(--status-running)]">{JSON.stringify(String(value))}</span>;
}

function NodeRow({
  label,
  node,
  depth,
}: {
  label?: string;
  node: RejsonNode;
  depth: number;
}) {
  const [expanded, setExpanded] = useState(depth < 3);
  const [showRaw, setShowRaw] = useState(false);

  const codecTag = CODEC_LABELS[node.codec];
  const hasChildren =
    !showRaw &&
    node.children !== undefined &&
    (Array.isArray(node.children)
      ? node.children.length > 0
      : Object.keys(node.children).length > 0);

  const isArray = Array.isArray(node.children);
  const count = Array.isArray(node.children)
    ? node.children.length
    : node.children
      ? Object.keys(node.children).length
      : 0;

  return (
    <div className="font-mono text-[11px] leading-relaxed">
      <div className="flex flex-wrap items-start gap-1">
        {hasChildren ? (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label={expanded ? 'Collapse node' : 'Expand node'}
          >
            {expanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
          </button>
        ) : (
          <span className="inline-block w-4 shrink-0" />
        )}

        {label !== undefined && (
          <span className="shrink-0 font-semibold text-foreground">{label}:</span>
        )}

        {codecTag && node.raw !== undefined && (
          <button
            type="button"
            onClick={() => setShowRaw((v) => !v)}
            title={showRaw ? 'Show recursively decoded value' : 'Show original raw encoded string'}
            className={cn(
              'rounded border px-1 py-0 text-[10px] font-medium transition-colors',
              showRaw
                ? 'border-border bg-muted text-muted-foreground'
                : 'border-primary/40 bg-primary/10 text-primary hover:bg-primary/20',
            )}
          >
            [{codecTag}{showRaw ? ':raw' : ''}]
          </button>
        )}

        {showRaw && node.raw !== undefined ? (
          <span className="break-all text-muted-foreground">{JSON.stringify(node.raw)}</span>
        ) : hasChildren ? (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="text-muted-foreground hover:text-foreground"
          >
            {isArray ? `[${count}]` : `{${count}}`}
          </button>
        ) : (
          <PrimitiveValue value={node.value} />
        )}
      </div>

      {hasChildren && expanded && (
        <div className="ml-4 border-l border-border/70 pl-2.5">
          {Array.isArray(node.children)
            ? node.children.map((child, idx) => (
                <NodeRow key={idx} label={String(idx)} node={child} depth={depth + 1} />
              ))
            : Object.entries(node.children || {}).map(([k, child]) => (
                <NodeRow key={k} label={k} node={child} depth={depth + 1} />
              ))}
        </div>
      )}
    </div>
  );
}

export function RejsonViewer({
  result,
  compact = false,
}: {
  result: RejsonParseResult;
  compact?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopyDecoded = () => {
    const decoded = extractDecodedValue(result.root);
    navigator.clipboard?.writeText(JSON.stringify(decoded, null, 2)).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className={cn('min-w-0 max-w-full overflow-hidden rounded-lg border bg-background/80 text-foreground', compact ? 'p-2' : 'p-3')}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b pb-1.5 text-[10px]">
        <div className="flex items-center gap-1.5">
          <span className="rounded bg-primary/15 px-1.5 py-0.5 font-mono font-semibold text-primary">
            rejson
          </span>
          <span className="text-muted-foreground">
            {result.nestedWrappers > 0
              ? `${result.nestedWrappers} nested wrapper${result.nestedWrappers === 1 ? '' : 's'} decoded`
              : result.rootFormat.replace('root-', '').toUpperCase()}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopyDecoded}
            className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
          >
            {copied ? <Check className="size-3 text-[var(--status-running)]" /> : <Copy className="size-3" />}
            <span>{copied ? 'Copied' : 'Copy decoded'}</span>
          </button>
          <a
            href="https://yongjhih.github.io/rejson/"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-0.5 text-muted-foreground hover:text-primary"
          >
            <span>Workbench</span>
            <ExternalLink className="size-2.5" />
          </a>
        </div>
      </div>
      <div className="max-h-96 overflow-auto">
        <NodeRow node={result.root} depth={0} />
      </div>
    </div>
  );
}
