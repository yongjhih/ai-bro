import { isCursorInsideCodeFence } from './code-fence';
import type { Locale } from './i18n';
import type { DiscoveredSkill } from './types';

export type SlashSubPickerKind = 'model' | 'mode' | 'theme';

export type SlashCommandKind = 'subpicker' | 'action' | 'agent' | 'skill';

export interface SlashCommandItem {
  id: string;
  /** Canonical command name without leading slash, e.g. 'model', 'compact', 'code-review' */
  name: string;
  aliases?: string[];
  description: string;
  kind: SlashCommandKind;
  subPicker?: SlashSubPickerKind;
  actionId?: 'rename' | 'search' | 'usage' | 'hibernate' | 'wake' | 'stop' | 'terminal';
  scope?: 'project' | 'user' | 'builtin' | 'plugin';
  /** Hint text displayed beside command, e.g. current model or shortcut */
  badge?: string;
}

export type SlashTrigger =
  | {
      mode: 'commands';
      /** Index of the leading '/' in the draft string */
      start: number;
      /** End index of the active slash token (usually cursor position) */
      end: number;
      /** Filter query after '/', e.g. 'mod' */
      query: string;
    }
  | {
      mode: 'subpicker';
      subPicker: SlashSubPickerKind;
      /** Index of the leading '/' in the draft string */
      start: number;
      /** End index of the active slash expression (usually cursor position) */
      end: number;
      /** Filter query after '/model ', e.g. 'opus' */
      query: string;
    };

const SUBPICKER_ALIASES: Record<string, SlashSubPickerKind> = {
  model: 'model',
  models: 'model',
  mode: 'mode',
  permission: 'mode',
  permissions: 'mode',
  theme: 'theme',
};

/**
 * Detects whether the cursor is currently inside an active `/command` or `/model <filter>` token.
 * - Never fires inside fenced ``` code blocks.
 * - Never fires mid-URL (`https://...`) or on multi-slash filesystem paths (`/Users/dev/...`).
 */
export function parseSlashTrigger(text: string, cursorPos: number): SlashTrigger | null {
  if (!text) return null;
  const pos = Math.max(0, Math.min(text.length, cursorPos));
  if (isCursorInsideCodeFence(text, pos)) return null;

  const before = text.slice(0, pos);
  // Find the start of the current line
  const lineStart = before.lastIndexOf('\n') + 1;
  const lineBefore = before.slice(lineStart);

  // 1. Check interactive sub-picker with space: `/model <query>`, `/mode <query>`, `/theme <query>`
  const subMatch = lineBefore.match(/(^|\s)\/(model|models|mode|permission|permissions|theme)\s+([^\n]*)$/i);
  if (subMatch) {
    const leadingWsLen = subMatch[1].length;
    const cmdRaw = subMatch[2].toLowerCase();
    const subPicker = SUBPICKER_ALIASES[cmdRaw];
    if (subPicker) {
      const start = lineStart + (subMatch.index ?? 0) + leadingWsLen;
      return {
        mode: 'subpicker',
        subPicker,
        start,
        end: pos,
        query: subMatch[3] || '',
      };
    }
  }

  // 2. Check top-level slash token right at cursor: `/` or `/mod` or `/code-review`
  // Only valid when preceded by start-of-line or whitespace, and containing no second `/`
  const cmdMatch = lineBefore.match(/(^|\s)\/([a-zA-Z0-9_-]*)$/);
  if (!cmdMatch) return null;

  const leadingWsLen = cmdMatch[1].length;
  const start = lineStart + (cmdMatch.index ?? 0) + leadingWsLen;
  // Don't trigger if immediately followed by non-whitespace characters (e.g. cursor in middle of `/Users/foo`)
  const charAfter = text[pos];
  if (charAfter && !/\s/.test(charAfter)) return null;

  return {
    mode: 'commands',
    start,
    end: pos,
    query: cmdMatch[2] || '',
  };
}

/**
 * Replaces the active slash trigger span [start, end) in `text` with `replacement`.
 */
export function replaceSlashTrigger(
  text: string,
  trigger: Pick<SlashTrigger, 'start' | 'end'>,
  replacement: string,
): { nextText: string; nextCursor: number } {
  const before = text.slice(0, trigger.start);
  const after = text.slice(trigger.end);
  // If clearing the slash command completely, also trim redundant spaces left behind
  if (!replacement) {
    const trimmedBefore = before.replace(/[ \t]+$/, '');
    const trimmedAfter = after.replace(/^[ \t]+/, '');
    const glue = trimmedBefore && trimmedAfter ? ' ' : '';
    const nextText = `${trimmedBefore}${glue}${trimmedAfter}`;
    return { nextText, nextCursor: trimmedBefore.length + glue.length };
  }
  const needsTrailingSpace =
    !replacement.endsWith(' ') && after.length > 0 && !/^\s/.test(after);
  const inserted = needsTrailingSpace ? `${replacement} ` : replacement;
  const nextText = `${before}${inserted}${after}`;
  return { nextText, nextCursor: before.length + inserted.length };
}

function localizedDesc(
  locale: Locale,
  dict: { zh: string; en: string; ja: string; ko: string },
): string {
  if (locale === 'zh-TW') return dict.zh;
  if (locale === 'ja') return dict.ja;
  if (locale === 'ko') return dict.ko;
  return dict.en;
}

export function buildSlashCommands({
  adapterId,
  locale,
  currentModelLabel,
  currentModeLabel,
  currentThemeLabel,
  isRunning,
  isHibernated,
  canJumpTerminal,
  discoveredSkills = [],
}: {
  adapterId: string;
  locale: Locale;
  currentModelLabel?: string;
  currentModeLabel?: string;
  currentThemeLabel?: string;
  isRunning?: boolean;
  isHibernated?: boolean;
  canJumpTerminal?: boolean;
  discoveredSkills?: DiscoveredSkill[];
}): SlashCommandItem[] {
  const interactive: SlashCommandItem[] = [
    {
      id: 'builtin:model',
      name: 'model',
      aliases: ['models'],
      kind: 'subpicker',
      subPicker: 'model',
      badge: currentModelLabel,
      description: localizedDesc(locale, {
        zh: '切換目前對話使用的 AI 模型',
        en: 'Switch the AI model for this session',
        ja: 'この会話で使用する AI モデルを切り替え',
        ko: '이 세션에서 사용할 AI 모델 전환',
      }),
    },
    {
      id: 'builtin:mode',
      name: 'mode',
      aliases: ['permissions', 'permission'],
      kind: 'subpicker',
      subPicker: 'mode',
      badge: currentModeLabel,
      description: localizedDesc(locale, {
        zh: '切換權限模式（預設／自動／規劃／略過確認）',
        en: 'Switch permission mode (default / auto / plan / bypass)',
        ja: '権限モードを切り替え（デフォルト／自動／プラン等）',
        ko: '권한 모드 전환 (기본 / 자동 / 플랜 / 우회)',
      }),
    },
    {
      id: 'builtin:theme',
      name: 'theme',
      kind: 'subpicker',
      subPicker: 'theme',
      badge: currentThemeLabel,
      description: localizedDesc(locale, {
        zh: '切換目前聊天窗的 Messenger 佈景主題',
        en: 'Switch the Messenger chat theme for this conversation',
        ja: 'この会話のメッセンジャーテーマを変更',
        ko: '이 대화방의 메신저 테마 변경',
      }),
    },
    {
      id: 'builtin:search',
      name: 'search',
      kind: 'action',
      actionId: 'search',
      description: localizedDesc(locale, {
        zh: '開啟單對話訊息搜尋（Cmd/Ctrl+F）',
        en: 'Search messages inside this conversation',
        ja: 'この会話内のメッセージを検索',
        ko: '현재 대화 내 메시지 검색',
      }),
    },
    {
      id: 'builtin:usage',
      name: 'usage',
      aliases: ['cost'],
      kind: 'action',
      actionId: 'usage',
      description: localizedDesc(locale, {
        zh: '檢視目前對話的 Token 用量與預估花費',
        en: 'Inspect token usage and estimated cost for this session',
        ja: 'この会話のトークン使用量とコストを表示',
        ko: '이 세션의 토큰 사용량 및 예상 비용 보기',
      }),
    },
    {
      id: 'builtin:rename',
      name: 'rename',
      kind: 'action',
      actionId: 'rename',
      description: localizedDesc(locale, {
        zh: '重新命名目前對話標題',
        en: 'Rename the current session title',
        ja: '現在の会話タイトルを変更',
        ko: '현재 세션 제목 변경',
      }),
    },
  ];

  if (isRunning) {
    interactive.push({
      id: 'builtin:stop',
      name: 'stop',
      aliases: ['interrupt'],
      kind: 'action',
      actionId: 'stop',
      description: localizedDesc(locale, {
        zh: '立即停止 AI 目前的思考與執行',
        en: 'Interrupt the active AI turn immediately',
        ja: '実行中の AI 処理を中断',
        ko: '실행 중인 AI 작업 즉시 중단',
      }),
    });
  }

  if (isHibernated) {
    interactive.push({
      id: 'builtin:wake',
      name: 'wake',
      kind: 'action',
      actionId: 'wake',
      description: localizedDesc(locale, {
        zh: '喚醒此休眠對話並復原終端機',
        en: 'Wake this hibernated session and restore its terminal',
        ja: '休止中の会話を復帰してターミナルを復元',
        ko: '절전 세션을 깨우고 터미널 복원',
      }),
    });
  } else if (!isRunning && canJumpTerminal) {
    interactive.push({
      id: 'builtin:hibernate',
      name: 'hibernate',
      kind: 'action',
      actionId: 'hibernate',
      description: localizedDesc(locale, {
        zh: '休眠閒置終端機以釋放記憶體（傳訊即喚醒）',
        en: 'Hibernate idle terminal to reclaim RAM (wakes on reply)',
        ja: 'アイドル端末を休止してメモリを解放',
        ko: '유휴 터미널 절전으로 메모리 확보',
      }),
    });
  }

  if (canJumpTerminal && !isHibernated) {
    interactive.push({
      id: 'builtin:terminal',
      name: 'terminal',
      aliases: ['jump'],
      kind: 'action',
      actionId: 'terminal',
      description: localizedDesc(locale, {
        zh: '一鍵跳轉回目前對話對應的終端機分頁',
        en: 'Jump straight to the live terminal tab for this session',
        ja: 'この会話のターミナルタブへジャンプ',
        ko: '이 세션의 터미널 탭으로 바로 이동',
      }),
    });
  }

  // Adapter-aware built-in agent slash commands
  const agentCommands: SlashCommandItem[] =
    adapterId === 'agy'
      ? [
          {
            id: 'agent:plan',
            name: 'plan',
            kind: 'agent',
            description: localizedDesc(locale, {
              zh: '先規劃詳細實作步驟再動手修改',
              en: 'Create a careful step-by-step plan before execution',
              ja: '実装前に詳細なステップ計画を作成',
              ko: '실행 전 단계별 상세 계획 수립',
            }),
          },
          {
            id: 'agent:compact',
            name: 'compact',
            kind: 'agent',
            description: localizedDesc(locale, {
              zh: '壓縮摘要對話脈絡以釋放 Context Window',
              en: 'Compact and summarize conversation context',
              ja: '会話コンテキストを要約・圧縮',
              ko: '대화 컨텍스트 요약 및 압축',
            }),
          },
          {
            id: 'agent:code-review',
            name: 'code-review',
            aliases: ['review'],
            kind: 'agent',
            description: localizedDesc(locale, {
              zh: '從程式碼規範與需求規格雙軸審查變更',
              en: 'Review changes along Standards and Spec axes',
              ja: '規約と仕様の2軸でコードレビュー',
              ko: '표준 및 스펙 기준으로 변경 사항 코드 리뷰',
            }),
          },
          {
            id: 'agent:grill-me',
            name: 'grill-me',
            kind: 'agent',
            description: localizedDesc(locale, {
              zh: '透過互動追問反覆檢視並對齊設計決策',
              en: 'Stress-test a plan or design through interactive questions',
              ja: '対話形式で設計判断を徹底検証',
              ko: '대화형 질문으로 설계 결정 심층 검토',
            }),
          },
          {
            id: 'agent:goal',
            name: 'goal',
            kind: 'agent',
            description: localizedDesc(locale, {
              zh: '啟動長時程自動推進模式直到達成目標',
              en: 'Run an autonomous long-horizon task until goal completion',
              ja: '目標達成まで自律的に長時間タスクを実行',
              ko: '목표 달성까지 장기 자율 작업 실행',
            }),
          },
          {
            id: 'agent:boost',
            name: 'boost',
            kind: 'agent',
            description: localizedDesc(locale, {
              zh: '對複雜任務啟用深度思考與嚴謹驗證',
              en: 'Deep thinking, strategic planning, and rigorous verification',
              ja: '複雑な課題向けに深い思考と厳密検証を有効化',
              ko: '복잡한 작업에 심층 사고 및 철저한 검증 적용',
            }),
          },
          {
            id: 'agent:browser',
            name: 'browser',
            kind: 'agent',
            description: localizedDesc(locale, {
              zh: '透過真實瀏覽器檢查與操作網頁',
              en: 'Inspect and interact with web pages in a browser',
              ja: 'ブラウザで Web ページを確認・操作',
              ko: '브라우저로 웹 페이지 확인 및 조작',
            }),
          },
          {
            id: 'agent:schedule',
            name: 'schedule',
            kind: 'agent',
            description: localizedDesc(locale, {
              zh: '設定週期性排程或單次計時任務',
              en: 'Schedule a recurring job or one-shot timer',
              ja: '定期スケジュールまたは単発タイマーを設定',
              ko: '반복 스케줄 또는 일회성 타이머 설정',
            }),
          },
          {
            id: 'agent:teamwork',
            name: 'teamwork',
            kind: 'agent',
            description: localizedDesc(locale, {
              zh: '以多代理協作分工處理大型專案',
              en: 'Coordinate a team of autonomous agents on a large task',
              ja: '複数エージェントの協働で大規模タスクを進行',
              ko: '여러 자율 에이전트 협업으로 대형 작업 수행',
            }),
          },
          {
            id: 'agent:learn',
            name: 'learn',
            kind: 'agent',
            description: localizedDesc(locale, {
              zh: '將本次修正或偏好持久化記錄為長期規則',
              en: 'Persist a correction or workflow preference for future tasks',
              ja: '今回の修正やルールを今後の作業向けに保存',
              ko: '수정 사항이나 선호 규칙을 향후 작업을 위해 저장',
            }),
          },
        ]
      : adapterId === 'claude-code'
        ? [
            {
              id: 'agent:compact',
              name: 'compact',
              kind: 'agent',
              description: localizedDesc(locale, {
                zh: '壓縮對話脈絡以節省 Token 與 Context',
                en: 'Compact conversation history while preserving key context',
                ja: '会話履歴を圧縮してコンテキストを節約',
                ko: '핵심 맥락을 유지하며 대화 기록 압축',
              }),
            },
            {
              id: 'agent:clear',
              name: 'clear',
              kind: 'agent',
              description: localizedDesc(locale, {
                zh: '清除目前對話脈絡重新開始',
                en: 'Clear conversation history and start fresh',
                ja: '会話履歴をクリアして新規開始',
                ko: '대화 기록을 지우고 새로 시작',
              }),
            },
            {
              id: 'agent:plan',
              name: 'plan',
              kind: 'agent',
              description: localizedDesc(locale, {
                zh: '進入規劃模式，先出計畫再改程式碼',
                en: 'Switch into Plan Mode before editing code',
                ja: '編集前にプランモードへ切り替え',
                ko: '코드 편집 전 플랜 모드로 전환',
              }),
            },
            {
              id: 'agent:review',
              name: 'review',
              kind: 'agent',
              description: localizedDesc(locale, {
                zh: '請求 Claude Code 審查目前 PR 或變更',
                en: 'Request a code review of the current pull request or diff',
                ja: '現在の PR または差分をレビュー',
                ko: '현재 PR 또는 변경 사항 코드 리뷰 요청',
              }),
            },
            {
              id: 'agent:context',
              name: 'context',
              kind: 'agent',
              description: localizedDesc(locale, {
                zh: '檢視目前 Context Window 使用分佈',
                en: 'Inspect current context window usage breakdown',
                ja: '現在のコンテキスト使用状況を確認',
                ko: '현재 컨텍스트 윈도우 사용량 확인',
              }),
            },
            {
              id: 'agent:memory',
              name: 'memory',
              kind: 'agent',
              description: localizedDesc(locale, {
                zh: '檢視或編輯 CLAUDE.md 記憶檔',
                en: 'Edit CLAUDE.md memory files',
                ja: 'CLAUDE.md メモリファイルを確認・編集',
                ko: 'CLAUDE.md 메모리 파일 확인 및 편집',
              }),
            },
            {
              id: 'agent:mcp',
              name: 'mcp',
              kind: 'agent',
              description: localizedDesc(locale, {
                zh: '查看已連線的 MCP 伺服器狀態',
                en: 'Inspect connected MCP server status',
                ja: '接続中の MCP サーバー状態を確認',
                ko: '연결된 MCP 서버 상태 확인',
              }),
            },
            {
              id: 'agent:init',
              name: 'init',
              kind: 'agent',
              description: localizedDesc(locale, {
                zh: '為專案初始化 CLAUDE.md 開發指引',
                en: 'Initialize project CLAUDE.md guide',
                ja: 'プロジェクト向け CLAUDE.md を初期化',
                ko: '프로젝트용 CLAUDE.md 가이드 초기화',
              }),
            },
            {
              id: 'agent:doctor',
              name: 'doctor',
              kind: 'agent',
              description: localizedDesc(locale, {
                zh: '檢查 Claude Code 安裝與環境健康狀態',
                en: 'Check Claude Code installation health',
                ja: 'Claude Code の環境診断を実行',
                ko: 'Claude Code 설치 및 환경 진단',
              }),
            },
            {
              id: 'agent:help',
              name: 'help',
              kind: 'agent',
              description: localizedDesc(locale, {
                zh: '顯示所有可用的內建斜線指令說明',
                en: 'Show available slash commands and help',
                ja: '利用可能なスラッシュコマンド一覧を表示',
                ko: '사용 가능한 슬래시 명령어 도움말 표시',
              }),
            },
          ]
        : [
            {
              id: 'agent:compact',
              name: 'compact',
              kind: 'agent',
              description: localizedDesc(locale, {
                zh: '壓縮對話脈絡以釋放 Context',
                en: 'Compact conversation context',
                ja: '会話コンテキストを圧縮',
                ko: '대화 컨텍스트 압축',
              }),
            },
            {
              id: 'agent:clear',
              name: 'clear',
              kind: 'agent',
              description: localizedDesc(locale, {
                zh: '清除對話脈絡重新開始',
                en: 'Clear conversation context',
                ja: '会話コンテキストをクリア',
                ko: '대화 컨텍스트 초기화',
              }),
            },
            {
              id: 'agent:review',
              name: 'review',
              kind: 'agent',
              description: localizedDesc(locale, {
                zh: '審查目前程式碼變更',
                en: 'Review current code changes',
                ja: '現在のコード変更をレビュー',
                ko: '현재 코드 변경 사항 리뷰',
              }),
            },
            {
              id: 'agent:status',
              name: 'status',
              kind: 'agent',
              description: localizedDesc(locale, {
                zh: '查看目前 Session 與模型狀態',
                en: 'Show current session and model status',
                ja: '現在のセッションとモデル状態を表示',
                ko: '현재 세션 및 모델 상태 표시',
              }),
            },
          ];

  // Merge discovered local/project skills without duplicating interactive/agent command names
  const existingNames = new Set(
    [...interactive, ...agentCommands].map((c) => c.name.toLowerCase()),
  );
  const skillItems: SlashCommandItem[] = [];
  for (const sk of discoveredSkills) {
    const key = sk.name.toLowerCase();
    if (!key || existingNames.has(key)) continue;
    existingNames.add(key);
    skillItems.push({
      id: `skill:${sk.name}`,
      name: sk.name,
      kind: 'skill',
      scope: sk.scope,
      description:
        sk.description ||
        localizedDesc(locale, {
          zh: `執行本機技能 /${sk.name}`,
          en: `Invoke skill /${sk.name}`,
          ja: `スキル /${sk.name} を実行`,
          ko: `스킬 /${sk.name} 실행`,
        }),
    });
  }

  return [...interactive, ...agentCommands, ...skillItems];
}

export function filterSlashCommands(
  items: SlashCommandItem[],
  query: string,
): SlashCommandItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;

  const scored: Array<{ item: SlashCommandItem; rank: number }> = [];
  for (const item of items) {
    const name = item.name.toLowerCase();
    const aliases = (item.aliases || []).map((a) => a.toLowerCase());
    const desc = item.description.toLowerCase();
    if (name === q || aliases.includes(q)) {
      scored.push({ item, rank: 0 });
    } else if (name.startsWith(q) || aliases.some((a) => a.startsWith(q))) {
      scored.push({ item, rank: 1 });
    } else if (name.includes(q) || aliases.some((a) => a.includes(q))) {
      scored.push({ item, rank: 2 });
    } else if (desc.includes(q)) {
      scored.push({ item, rank: 3 });
    }
  }

  scored.sort((a, b) => a.rank - b.rank);
  return scored.map((s) => s.item);
}
