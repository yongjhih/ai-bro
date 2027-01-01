import { useMemo, useState } from 'react';
import { getMessages, type Locale } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export interface DailyUsagePoint {
  day: string;
  sessions: number;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
  totalTokens: number;
  costUSD: number;
}

export interface ModelUsagePoint {
  model: string;
  sessions?: number;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  totalTokens?: number;
  costUSD: number;
}

export interface ProjectUsagePoint {
  projectId: string;
  projectName: string;
  sessions: number;
  totalTokens: number;
  costUSD: number;
}

const SERIES_COLORS = [
  'var(--primary)',
  'var(--status-running)',
  'var(--status-hibernated)',
  'var(--status-waiting)',
  'var(--status-approval)',
  'var(--status-idle)',
];

function formatCompactTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 100_000 ? 0 : 1)}K`;
  return String(Math.round(n));
}

function formatDayShort(day: string): string {
  const parts = day.split('-');
  return parts.length === 3 ? `${parts[1]}/${parts[2]}` : day;
}

/**
 * Proportional horizontal stacked bar showing Input / Output / Cache Read token mix.
 * Used in both the Global Usage dashboard and per-session Usage Inspector.
 */
export function TokenMixBar({
  inputTokens,
  outputTokens,
  cacheReadTokens,
  locale,
  compact = false,
}: {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  locale: Locale;
  compact?: boolean;
}) {
  const t = getMessages(locale);
  const total = Math.max(0, inputTokens) + Math.max(0, outputTokens) + Math.max(0, cacheReadTokens);

  if (total === 0) {
    return (
      <div className="text-[11px] text-muted-foreground">
        {locale === 'zh-TW' ? '尚無 Token 統計' : 'No token data yet'}
      </div>
    );
  }

  const segments = [
    { key: 'input', label: t.tokensInput, value: inputTokens, color: 'var(--primary)' },
    { key: 'output', label: t.tokensOutput, value: outputTokens, color: 'var(--status-running)' },
    { key: 'cache', label: t.tokensCacheRead, value: cacheReadTokens, color: 'var(--status-hibernated)' },
  ].filter((s) => s.value > 0);

  return (
    <div data-testid="token-mix-bar" className="flex flex-col gap-2 tabular-nums">
      <div className={cn('flex w-full overflow-hidden rounded-full bg-muted', compact ? 'h-2' : 'h-2.5')}>
        {segments.map((seg) => (
          <div
            key={seg.key}
            style={{
              width: `${Math.max(1.5, (seg.value / total) * 100)}%`,
              backgroundColor: seg.color,
            }}
            title={`${seg.label}: ${seg.value.toLocaleString()} (${Math.round((seg.value / total) * 100)}%)`}
            className="h-full transition-[width] duration-300"
          />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        {segments.map((seg) => (
          <span key={seg.key} className="inline-flex items-center gap-1.5">
            <span
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: seg.color }}
              aria-hidden="true"
            />
            <span>{seg.label}</span>
            <span className="font-mono font-medium text-foreground">
              {Math.round((seg.value / total) * 100)}%
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * Interactive SVG stacked bar chart for daily usage (last 14 active days).
 * Supports toggling between Token breakdown (Input / Output / Cache) and Estimated Cost ($).
 */
export function DailyUsageChart({
  byDay,
  locale,
}: {
  byDay: DailyUsagePoint[];
  locale: Locale;
}) {
  const t = getMessages(locale);
  const [metric, setMetric] = useState<'tokens' | 'cost'>('tokens');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const days = useMemo(() => byDay.slice(-14), [byDay]);
  const maxValue = useMemo(() => {
    const vals = days.map((d) => (metric === 'tokens' ? d.totalTokens : d.costUSD));
    return Math.max(...vals, metric === 'tokens' ? 1 : 0.0001);
  }, [days, metric]);

  if (days.length === 0) {
    return (
      <div className="py-8 text-center text-xs text-muted-foreground">
        {locale === 'zh-TW' ? '尚無每日用量紀錄' : 'No daily usage recorded yet'}
      </div>
    );
  }

  const chartW = 760;
  const chartH = 190;
  const padLeft = 48;
  const padRight = 12;
  const padTop = 14;
  const padBottom = 26;
  const plotW = chartW - padLeft - padRight;
  const plotH = chartH - padTop - padBottom;
  const slotW = plotW / Math.max(days.length, 1);
  const barW = Math.min(36, Math.max(10, slotW * 0.56));

  const activeDay = hoverIdx !== null ? days[hoverIdx] : days[days.length - 1];

  return (
    <div data-testid="daily-usage-chart" className="flex flex-col gap-3 tabular-nums">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {activeDay && (
            <>
              <span className="font-mono font-semibold text-foreground">{activeDay.day}</span>
              <span>·</span>
              <span>
                {activeDay.totalTokens.toLocaleString()} tok
              </span>
              <span>·</span>
              <span>${activeDay.costUSD.toFixed(4)}</span>
              <span>·</span>
              <span>
                {activeDay.sessions} {t.navChats}
              </span>
            </>
          )}
        </div>
        <div className="inline-flex rounded-md border bg-muted/40 p-0.5 text-[11px]">
          <button
            type="button"
            data-testid="usage-metric-tokens"
            onClick={() => setMetric('tokens')}
            className={cn(
              'rounded px-2 py-0.5 font-medium transition-colors',
              metric === 'tokens'
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            Token
          </button>
          <button
            type="button"
            data-testid="usage-metric-cost"
            onClick={() => setMetric('cost')}
            className={cn(
              'rounded px-2 py-0.5 font-medium transition-colors',
              metric === 'cost'
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {t.estimatedCost}
          </button>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${chartW} ${chartH}`}
        className="h-48 w-full overflow-visible"
        role="img"
        aria-label={t.usageDailyTrend}
      >
        {/* Horizontal guide lines */}
        {[0, 0.5, 1].map((ratio) => {
          const y = padTop + plotH * (1 - ratio);
          const val = maxValue * ratio;
          const label =
            metric === 'tokens' ? formatCompactTokens(val) : `$${val < 0.1 ? val.toFixed(3) : val.toFixed(2)}`;
          return (
            <g key={ratio}>
              <line
                x1={padLeft}
                x2={chartW - padRight}
                y1={y}
                y2={y}
                stroke="var(--border)"
                strokeDasharray={ratio === 0 ? undefined : '3 3'}
                strokeWidth="1"
              />
              <text
                x={padLeft - 6}
                y={y + 3}
                textAnchor="end"
                fill="var(--muted-foreground)"
                fontSize="10"
                fontFamily="ui-monospace, SFMono-Regular, monospace"
              >
                {label}
              </text>
            </g>
          );
        })}

        {/* Stacked daily bars */}
        {days.map((d, idx) => {
          const cx = padLeft + slotW * idx + slotW / 2;
          const x = cx - barW / 2;
          const isHovered = hoverIdx === idx;

          if (metric === 'cost') {
            const h = Math.max(d.costUSD > 0 ? 3 : 0, (d.costUSD / maxValue) * plotH);
            const y = padTop + plotH - h;
            return (
              <g
                key={d.day}
                onMouseEnter={() => setHoverIdx(idx)}
                onMouseLeave={() => setHoverIdx(null)}
                className="cursor-pointer"
              >
                <rect
                  x={padLeft + slotW * idx}
                  y={padTop}
                  width={slotW}
                  height={plotH}
                  fill={isHovered ? 'var(--accent)' : 'transparent'}
                  opacity={isHovered ? 0.35 : 0}
                  rx="4"
                />
                <rect
                  x={x}
                  y={y}
                  width={barW}
                  height={h}
                  rx="3"
                  fill="var(--status-waiting)"
                  opacity={hoverIdx === null || isHovered ? 0.95 : 0.45}
                />
                <text
                  x={cx}
                  y={chartH - 7}
                  textAnchor="middle"
                  fill={isHovered ? 'var(--foreground)' : 'var(--muted-foreground)'}
                  fontSize="10"
                  fontFamily="ui-monospace, SFMono-Regular, monospace"
                >
                  {formatDayShort(d.day)}
                </text>
              </g>
            );
          }

          const totalH = Math.max(d.totalTokens > 0 ? 3 : 0, (d.totalTokens / maxValue) * plotH);
          const input = Number(d.inputTokens || 0);
          const output = Number(d.outputTokens || 0);
          const cache = Number(d.cacheReadTokens || 0) + Number(d.cacheCreationTokens || 0);
          const knownSum = input + output + cache;

          const inputH = knownSum > 0 ? (input / knownSum) * totalH : totalH;
          const outputH = knownSum > 0 ? (output / knownSum) * totalH : 0;
          const cacheH = Math.max(0, totalH - inputH - outputH);

          const yInput = padTop + plotH - inputH;
          const yOutput = yInput - outputH;
          const yCache = yOutput - cacheH;
          const opacity = hoverIdx === null || isHovered ? 0.95 : 0.45;

          return (
            <g
              key={d.day}
              onMouseEnter={() => setHoverIdx(idx)}
              onMouseLeave={() => setHoverIdx(null)}
              className="cursor-pointer"
            >
              <rect
                x={padLeft + slotW * idx}
                y={padTop}
                width={slotW}
                height={plotH}
                fill={isHovered ? 'var(--accent)' : 'transparent'}
                opacity={isHovered ? 0.35 : 0}
                rx="4"
              />
              {cacheH > 0.5 && (
                <rect x={x} y={yCache} width={barW} height={cacheH} rx="2" fill="var(--status-hibernated)" opacity={opacity} />
              )}
              {outputH > 0.5 && (
                <rect x={x} y={yOutput} width={barW} height={outputH} rx="1" fill="var(--status-running)" opacity={opacity} />
              )}
              {inputH > 0.5 && (
                <rect x={x} y={yInput} width={barW} height={inputH} rx="2" fill="var(--primary)" opacity={opacity} />
              )}
              <text
                x={cx}
                y={chartH - 7}
                textAnchor="middle"
                fill={isHovered ? 'var(--foreground)' : 'var(--muted-foreground)'}
                fontSize="10"
                fontFamily="ui-monospace, SFMono-Regular, monospace"
              >
                {formatDayShort(d.day)}
              </text>
            </g>
          );
        })}
      </svg>

      {metric === 'tokens' && (
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-primary" />
            {t.tokensInput}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-[var(--status-running)]" />
            {t.tokensOutput}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-[var(--status-hibernated)]" />
            {t.tokensCacheRead}
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * SVG Donut Chart for Model Usage Share + interactive legend.
 */
export function ModelDonutChart({
  byModel,
  locale,
}: {
  byModel: ModelUsagePoint[];
  locale: Locale;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const items = useMemo(
    () =>
      byModel
        .map((m) => ({
          ...m,
          tokens:
            Number(m.totalTokens || 0) ||
            Number(m.inputTokens || 0) + Number(m.outputTokens || 0) + Number(m.cacheReadTokens || 0),
        }))
        .sort((a, b) => b.tokens - a.tokens)
        .slice(0, 6),
    [byModel],
  );

  const totalTokens = items.reduce((acc, m) => acc + m.tokens, 0);
  if (items.length === 0 || totalTokens === 0) {
    return (
      <div className="py-6 text-center text-xs text-muted-foreground">
        {locale === 'zh-TW' ? '尚無模型用量資料' : 'No model usage data yet'}
      </div>
    );
  }

  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  let offsetAcc = 0;

  const focused = hoverIdx !== null ? items[hoverIdx] : null;

  return (
    <div data-testid="model-donut-chart" className="flex flex-col items-center gap-4 sm:flex-row sm:items-center tabular-nums">
      <div className="relative size-36 shrink-0">
        <svg viewBox="0 0 140 140" className="size-full -rotate-90" role="img" aria-label="Model distribution">
          <circle
            cx="70"
            cy="70"
            r={radius}
            fill="none"
            stroke="var(--muted)"
            strokeWidth="16"
          />
          {items.map((m, idx) => {
            const fraction = m.tokens / totalTokens;
            const dash = Math.max(2, fraction * circumference);
            const dashOffset = -offsetAcc;
            offsetAcc += fraction * circumference;
            const color = SERIES_COLORS[idx % SERIES_COLORS.length];
            const isDimmed = hoverIdx !== null && hoverIdx !== idx;
            return (
              <circle
                key={m.model}
                cx="70"
                cy="70"
                r={radius}
                fill="none"
                stroke={color}
                strokeWidth={hoverIdx === idx ? '19' : '16'}
                strokeDasharray={`${dash} ${circumference}`}
                strokeDashoffset={dashOffset}
                opacity={isDimmed ? 0.35 : 0.95}
                onMouseEnter={() => setHoverIdx(idx)}
                onMouseLeave={() => setHoverIdx(null)}
                className="cursor-pointer transition-all duration-200"
              />
            );
          })}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-4 text-center">
          <div className="text-sm font-bold leading-tight text-foreground">
            {focused ? `${Math.round((focused.tokens / totalTokens) * 100)}%` : formatCompactTokens(totalTokens)}
          </div>
          <div className="max-w-20 truncate text-[10px] text-muted-foreground">
            {focused ? focused.model : 'tokens'}
          </div>
        </div>
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        {items.map((m, idx) => {
          const pct = Math.round((m.tokens / totalTokens) * 100);
          const color = SERIES_COLORS[idx % SERIES_COLORS.length];
          return (
            <div
              key={m.model}
              onMouseEnter={() => setHoverIdx(idx)}
              onMouseLeave={() => setHoverIdx(null)}
              className={cn(
                'flex items-center justify-between gap-2 rounded-md px-1.5 py-1 text-xs transition-colors',
                hoverIdx === idx && 'bg-accent/50',
              )}
            >
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: color }}
                  aria-hidden="true"
                />
                <span className="truncate font-mono text-[11px]">{m.model}</span>
              </div>
              <div className="flex shrink-0 items-center gap-2 text-[11px] text-muted-foreground">
                <span className="font-semibold text-foreground">{pct}%</span>
                <span>{formatCompactTokens(m.tokens)}</span>
                {m.costUSD > 0 && <span>${m.costUSD.toFixed(3)}</span>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Horizontal proportional bar chart ranking top projects by token usage & cost.
 */
export function ProjectBarChart({
  byProject,
  locale,
}: {
  byProject: ProjectUsagePoint[];
  locale: Locale;
}) {
  const items = useMemo(
    () =>
      [...byProject]
        .sort((a, b) => b.totalTokens - a.totalTokens || b.costUSD - a.costUSD)
        .slice(0, 8),
    [byProject],
  );
  const maxTokens = Math.max(...items.map((p) => p.totalTokens), 1);

  if (items.length === 0) {
    return (
      <div className="py-6 text-center text-xs text-muted-foreground">
        {locale === 'zh-TW' ? '尚無專案用量資料' : 'No project usage data yet'}
      </div>
    );
  }

  return (
    <div data-testid="project-bar-chart" className="flex flex-col gap-2.5 tabular-nums">
      {items.map((p, idx) => {
        const pct = Math.max(2, (p.totalTokens / maxTokens) * 100);
        const color = SERIES_COLORS[idx % SERIES_COLORS.length];
        return (
          <div key={p.projectId} className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="truncate font-medium text-foreground">{p.projectName}</span>
              <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                {formatCompactTokens(p.totalTokens)} tok · ${Number(p.costUSD).toFixed(4)}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
              <div
                style={{ width: `${pct}%`, backgroundColor: color }}
                className="h-full rounded-full transition-[width] duration-300"
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
