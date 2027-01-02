import { useEffect, useRef } from 'react';
import {
  BarChart3,
  Check,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Moon,
  Palette,
  Pencil,
  Search,
  Shield,
  Sparkles,
  Square,
  Sun,
  Terminal,
  Wand2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Locale } from '@/lib/i18n';
import type { SlashCommandItem, SlashSubPickerKind } from '@/lib/slash-commands';

export interface SlashSubPickerOption {
  value: string;
  label: string;
  description?: string;
  active?: boolean;
  swatch?: string;
}

function CommandIcon({ item }: { item: SlashCommandItem }) {
  if (item.subPicker === 'model') return <Cpu className="size-3.5 shrink-0 text-primary" />;
  if (item.subPicker === 'mode') return <Shield className="size-3.5 shrink-0 text-primary" />;
  if (item.subPicker === 'theme') return <Palette className="size-3.5 shrink-0 text-primary" />;
  if (item.actionId === 'search') return <Search className="size-3.5 shrink-0 text-primary" />;
  if (item.actionId === 'usage') return <BarChart3 className="size-3.5 shrink-0 text-primary" />;
  if (item.actionId === 'rename') return <Pencil className="size-3.5 shrink-0 text-primary" />;
  if (item.actionId === 'hibernate') return <Moon className="size-3.5 shrink-0 text-[var(--status-hibernated)]" />;
  if (item.actionId === 'wake') return <Sun className="size-3.5 shrink-0 text-[var(--status-running)]" />;
  if (item.actionId === 'stop') return <Square className="size-3.5 shrink-0 text-destructive" />;
  if (item.actionId === 'terminal') return <Terminal className="size-3.5 shrink-0 text-primary" />;
  if (item.kind === 'skill') return <Sparkles className="size-3.5 shrink-0 text-[var(--status-waiting)]" />;
  return <Wand2 className="size-3.5 shrink-0 text-muted-foreground" />;
}

function getSectionLabels(locale: Locale) {
  if (locale === 'zh-TW') {
    return {
      title: '斜線指令與內建技能',
      subModel: '/model — 切換 AI 模型',
      subMode: '/mode — 切換權限模式',
      subTheme: '/theme — 切換聊天佈景',
      groupInteractive: '互動工具',
      groupAgent: '內建指令',
      groupSkill: '已安裝技能（Skills）',
      empty: '找不到符合的指令或技能',
      hint: '↑↓ 選擇 · Enter / Tab 套用 · Esc 關閉',
      back: '返回指令清單',
      scopeProject: '專案',
      scopeUser: '使用者',
      scopeBuiltin: '內建',
      scopePlugin: '外掛',
    };
  }
  if (locale === 'ja') {
    return {
      title: 'スラッシュコマンド & スキル',
      subModel: '/model — AI モデル切替',
      subMode: '/mode — 権限モード切替',
      subTheme: '/theme — チャットテーマ変更',
      groupInteractive: 'インタラクティブ',
      groupAgent: 'ビルトインコマンド',
      groupSkill: 'スキル (Skills)',
      empty: '一致するコマンドまたはスキルがありません',
      hint: '↑↓ 選択 · Enter / Tab 確定 · Esc 閉じる',
      back: '一覧へ戻る',
      scopeProject: 'プロジェクト',
      scopeUser: 'ユーザー',
      scopeBuiltin: '内蔵',
      scopePlugin: 'プラグイン',
    };
  }
  if (locale === 'ko') {
    return {
      title: '슬래시 명령어 & 스킬',
      subModel: '/model — AI 모델 전환',
      subMode: '/mode — 권한 모드 전환',
      subTheme: '/theme — 채팅 테마 변경',
      groupInteractive: '인터랙티브',
      groupAgent: '내장 명령어',
      groupSkill: '설치된 스킬 (Skills)',
      empty: '일치하는 명령어나 스킬이 없습니다',
      hint: '↑↓ 이동 · Enter / Tab 선택 · Esc 닫기',
      back: '목록으로',
      scopeProject: '프로젝트',
      scopeUser: '사용자',
      scopeBuiltin: '내장',
      scopePlugin: '플러그인',
    };
  }
  return {
    title: 'Slash Commands & Skills',
    subModel: '/model — Switch AI Model',
    subMode: '/mode — Switch Permission Mode',
    subTheme: '/theme — Switch Chat Theme',
    groupInteractive: 'Interactive',
    groupAgent: 'Built-in Commands',
    groupSkill: 'Installed Skills',
    empty: 'No matching commands or skills',
    hint: '↑↓ Navigate · Enter / Tab Select · Esc Close',
    back: 'Back to commands',
    scopeProject: 'project',
    scopeUser: 'user',
    scopeBuiltin: 'builtin',
    scopePlugin: 'plugin',
  };
}

export function SlashCommandPopover({
  mode,
  subPicker,
  query,
  commands,
  subOptions,
  activeIndex,
  locale,
  onHoverIndex,
  onSelectCommand,
  onSelectSubOption,
  onBackToCommands,
  onClose,
}: {
  mode: 'commands' | 'subpicker';
  subPicker: SlashSubPickerKind | null;
  query: string;
  commands: SlashCommandItem[];
  subOptions: SlashSubPickerOption[];
  activeIndex: number;
  locale: Locale;
  onHoverIndex: (idx: number) => void;
  onSelectCommand: (item: SlashCommandItem) => void;
  onSelectSubOption: (opt: SlashSubPickerOption) => void;
  onBackToCommands: () => void;
  onClose: () => void;
}) {
  const L = getSectionLabels(locale);
  const activeElRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    activeElRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex, mode, subPicker]);

  const scopeLabel = (scope?: SlashCommandItem['scope']) => {
    if (scope === 'project') return L.scopeProject;
    if (scope === 'user') return L.scopeUser;
    if (scope === 'builtin') return L.scopeBuiltin;
    if (scope === 'plugin') return L.scopePlugin;
    return null;
  };

  if (mode === 'subpicker' && subPicker) {
    const title =
      subPicker === 'model' ? L.subModel : subPicker === 'mode' ? L.subMode : L.subTheme;

    return (
      <div
        data-testid="slash-command-popover"
        data-slash-mode={`subpicker:${subPicker}`}
        role="listbox"
        aria-label={title}
        onMouseDown={(e) => e.preventDefault()}
        className="absolute inset-x-2 bottom-full z-30 mb-1.5 flex max-h-72 max-w-[520px] flex-col overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-xl ring-1 ring-black/10 sm:right-auto sm:left-5 sm:w-[520px]"
      >
        <div className="flex items-center justify-between gap-2 border-b bg-muted/40 px-2.5 py-1.5 text-[11px]">
          <div className="flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              data-testid="slash-subpicker-back"
              onClick={onBackToCommands}
              className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
              title={L.back}
              aria-label={L.back}
            >
              <ChevronLeft className="size-3.5" />
            </button>
            <span className="truncate font-semibold text-foreground">{title}</span>
            {query.trim() && (
              <span className="rounded bg-primary/12 px-1.5 py-0.5 font-mono text-[10px] text-primary">
                {query.trim()}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            Esc
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-1">
          {subOptions.length === 0 ? (
            <div className="px-3 py-4 text-center text-xs text-muted-foreground">{L.empty}</div>
          ) : (
            subOptions.map((opt, idx) => {
              const isSelected = idx === activeIndex;
              return (
                <button
                  key={`${subPicker}:${opt.value || '__default'}`}
                  ref={isSelected ? activeElRef : null}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  data-testid={`slash-suboption-${opt.value || 'default'}`}
                  onMouseEnter={() => onHoverIndex(idx)}
                  onClick={() => onSelectSubOption(opt)}
                  className={cn(
                    'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors',
                    isSelected
                      ? 'bg-accent text-accent-foreground'
                      : 'text-popover-foreground hover:bg-accent/60',
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {opt.swatch ? (
                      <span
                        className="size-4 shrink-0 rounded-full shadow-xs ring-1 ring-black/15"
                        style={{ background: opt.swatch }}
                      />
                    ) : null}
                    <div className="min-w-0">
                      <div className="truncate font-medium">{opt.label}</div>
                      {opt.description && (
                        <div className="truncate text-[11px] text-muted-foreground">
                          {opt.description}
                        </div>
                      )}
                    </div>
                  </div>
                  {opt.active && <Check className="size-3.5 shrink-0 text-primary" />}
                </button>
              );
            })
          )}
        </div>

        <div className="hidden border-t bg-muted/25 px-3 py-1 text-[10px] text-muted-foreground sm:block">
          {L.hint}
        </div>
      </div>
    );
  }

  // Top-level commands & skills list (grouped visually while preserving linear index for ↑↓ keys)
  let lastGroup: string | null = null;
  const groupNameFor = (item: SlashCommandItem) =>
    item.kind === 'subpicker' || item.kind === 'action'
      ? L.groupInteractive
      : item.kind === 'agent'
        ? L.groupAgent
        : L.groupSkill;

  return (
    <div
      data-testid="slash-command-popover"
      data-slash-mode="commands"
      role="listbox"
      aria-label={L.title}
      onMouseDown={(e) => e.preventDefault()}
      className="absolute right-0 bottom-full left-0 z-30 mb-1.5 flex max-h-72 w-full max-w-[520px] flex-col overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-xl ring-1 ring-black/10"
    >
      <div className="flex items-center justify-between gap-2 border-b bg-muted/40 px-3 py-1.5 text-[11px]">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-semibold text-foreground">{L.title}</span>
          {query.trim() && (
            <span className="rounded bg-primary/12 px-1.5 py-0.5 font-mono text-[10px] text-primary">
              /{query.trim()}
            </span>
          )}
        </div>
        <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">
          {commands.length}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto p-1">
        {commands.length === 0 ? (
          <div className="px-3 py-4 text-center text-xs text-muted-foreground">{L.empty}</div>
        ) : (
          commands.map((item, idx) => {
            const isSelected = idx === activeIndex;
            const grp = groupNameFor(item);
            const showGroupHeader = !query.trim() && grp !== lastGroup;
            lastGroup = grp;
            const scLabel = scopeLabel(item.scope);

            return (
              <div key={item.id}>
                {showGroupHeader && (
                  <div className="px-2.5 pt-1.5 pb-0.5 text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                    {grp}
                  </div>
                )}
                <button
                  ref={isSelected ? activeElRef : null}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  data-testid={`slash-cmd-${item.name}`}
                  onMouseEnter={() => onHoverIndex(idx)}
                  onClick={() => onSelectCommand(item)}
                  className={cn(
                    'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors',
                    isSelected
                      ? 'bg-accent text-accent-foreground'
                      : 'text-popover-foreground hover:bg-accent/60',
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <CommandIcon item={item} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs font-semibold">/{item.name}</span>
                        {scLabel && (
                          <span className="rounded bg-muted px-1 py-0 text-[9px] font-medium text-muted-foreground">
                            {scLabel}
                          </span>
                        )}
                      </div>
                      <div className="truncate text-[11px] text-muted-foreground">
                        {item.description}
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {item.badge && (
                      <span className="max-w-28 truncate rounded-full border border-border/70 bg-background/70 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        {item.badge}
                      </span>
                    )}
                    {item.kind === 'subpicker' && (
                      <ChevronRight className="size-3.5 text-muted-foreground" />
                    )}
                  </div>
                </button>
              </div>
            );
          })
        )}
      </div>

      <div className="hidden border-t bg-muted/25 px-3 py-1 text-[10px] text-muted-foreground sm:block">
        {L.hint}
      </div>
    </div>
  );
}
