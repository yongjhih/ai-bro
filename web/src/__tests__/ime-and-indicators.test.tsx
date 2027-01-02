import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { isImeEvent } from '@/lib/ime';
import { AttentionBadge, HibernatedTag, UnreadDot } from '@/components/StatusIndicators';
import { getMessages } from '@/lib/i18n';
import { classifyFormFactor, computeEffectiveSidebarWidth } from '@/lib/use-viewport';
import { normalizeTerminalOutput } from '@/lib/terminal-output';
import { groupConversationItems } from '@/lib/message-groups';
import { tryParseRejson, extractDecodedValue } from '@/lib/rejson';
import { RichMessageContent } from '@/components/RichMessageContent';
import { HoverPreviewLink, PrStatePill } from '@/components/LinkHoverPreview';
import { ConversationPane } from '@/components/ConversationPane';
import { SidebarTree } from '@/components/SidebarTree';
import { MobileBottomDock } from '@/components/MobileBottomDock';
import { LiveActivityFeed } from '@/components/LiveActivityFeed';
import { InlineCodeComposer } from '@/components/InlineCodeComposer';
import { DailyUsageChart, ModelDonutChart, ProjectBarChart, TokenMixBar } from '@/components/UsageCharts';
import { StatusBar } from '@/components/StatusBar';
import { AuthorizedClientsDialog } from '@/components/AuthorizedClientsDialog';
import { NewConversationPane } from '@/components/NewConversationPane';
import { SettingsDialog } from '@/components/SettingsDialog';
import { RemoteConnectGate } from '@/components/RemoteConnectGate';
import { getSessionPersona } from '@/lib/session-avatar';
import { LocalConsentDialog } from '@/components/LocalConsentDialog';
import {
  buildLocalNetworkFetchInit,
  isDirectLocalOrLanHostname,
  normalizeServerUrl,
  resolveTargetAddressSpace,
  scanLanServers,
} from '@/lib/lan-discovery';
import { api } from '@/lib/api';
import { parseMessageAttachments } from '@/lib/attachments';
import {
  extractComposerCodeBlocks,
  handleFenceEnter,
  hasInlineCode,
  insertCodeBlockSnippet,
  insertCodeIndent,
  wrapSelectionWithBacktick,
} from '@/lib/code-fence';
import type { HealthInfo, SessionDetail, SessionMessage, WorkspaceTree } from '@/lib/types';

describe('IME composition safety', () => {
  it('blocks shortcuts when isComposing is true or keyCode is 229', () => {
    const composing = { isComposing: true, key: 'Escape', keyCode: 27 } as unknown as KeyboardEvent;
    expect(isImeEvent(composing, 0)).toBe(true);

    const legacy229 = { isComposing: false, key: 'ArrowDown', keyCode: 229 } as unknown as KeyboardEvent;
    expect(isImeEvent(legacy229, 0)).toBe(true);

    const postWindow = { isComposing: false, key: 'Enter', keyCode: 13 } as unknown as KeyboardEvent;
    expect(isImeEvent(postWindow, Date.now())).toBe(true);

    const normal = { isComposing: false, key: 'Enter', keyCode: 13 } as unknown as KeyboardEvent;
    expect(isImeEvent(normal, Date.now() - 500)).toBe(false);
  });
});

describe('Orthogonal status indicators & bilingual glossary', () => {
  it('renders attention, unread, and hibernated simultaneously without occluding each other', () => {
    render(
      <div>
        <UnreadDot unread={true} label="未讀" />
        <AttentionBadge attention="needs_input" locale="zh-TW" compact />
        <HibernatedTag hibernated={{ at: '2027-01-01T00:00:00.000Z' }} locale="zh-TW" />
      </div>,
    );
    expect(screen.getByLabelText('未讀')).toBeTruthy();
    expect(screen.getByText('等待回覆')).toBeTruthy();
    expect(screen.getByText('已休眠')).toBeTruthy();
  });

  it('supports both zh-TW and en canonical glossary labels', () => {
    expect(getMessages('zh-TW').attention.needs_approval).toBe('等待批准');
    expect(getMessages('en').attention.needs_approval).toBe('Waiting for approval');
    expect(getMessages('zh-TW').delivery.read_by_ai).toBe('AI 已讀');
    expect(getMessages('en').delivery.read_by_ai).toBe('Read by AI');
  });
});

describe('Conversation trace grouping', () => {
  it('merges consecutive thinking and tool-only messages into a single collapsible group', () => {
    const msgs: SessionMessage[] = [
      { id: 'u1', parentId: null, role: 'user', side: 'right', timestamp: '2027-01-01T00:00:00Z', text: 'Check logs', blocks: [{ type: 'text', text: 'Check logs' }] },
      { id: 't1', parentId: null, role: 'assistant', side: 'left', timestamp: '2027-01-01T00:00:01Z', text: '', blocks: [{ type: 'thinking', text: 'step 1' }, { type: 'tool_use', name: 'read_file', input: {} }] },
      { id: 't2', parentId: null, role: 'tool', side: 'left', timestamp: '2027-01-01T00:00:02Z', text: '', blocks: [{ type: 'tool_result', text: 'ok' }] },
      { id: 't3', parentId: null, role: 'assistant', side: 'left', timestamp: '2027-01-01T00:00:03Z', text: '', blocks: [{ type: 'thinking', text: 'step 2' }] },
      { id: 'a1', parentId: null, role: 'assistant', side: 'left', timestamp: '2027-01-01T00:00:05Z', text: 'Logs look healthy.', blocks: [{ type: 'text', text: 'Logs look healthy.' }] },
    ];
    const grouped = groupConversationItems(msgs);
    expect(grouped.length).toBe(3);
    expect(grouped[0].kind).toBe('message');
    expect(grouped[1].kind).toBe('trace_group');
    if (grouped[1].kind === 'trace_group') {
      expect(grouped[1].blocks.length).toBe(4);
      expect(grouped[1].messageIds).toEqual(['t1', 't2', 't3']);
    }
    expect(grouped[2].kind).toBe('message');
  });
});

describe('rejson recursive decoder & rich markdown rendering', () => {
  it('recursively decodes nested escaped-json, base64, url, and jwt inside json', () => {
    const jwtHeader = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).replace(/=+$/, '');
    const jwtPayload = btoa(JSON.stringify({ sub: 'alice', role: 'admin' })).replace(/=+$/, '');
    const token = `${jwtHeader}.${jwtPayload}.sig1234567890`;
    const innerJson = JSON.stringify({ token });
    const outer = JSON.stringify({
      envelope: innerJson,
      link: 'https://example.com/cb?next=home&mode=passkey',
    });

    const parsed = tryParseRejson(outer, 'json');
    expect(parsed).not.toBeNull();
    expect(parsed!.nestedWrappers).toBeGreaterThanOrEqual(3);
    const decoded = extractDecodedValue(parsed!.root) as any;
    expect(decoded.envelope.token.payload.role).toBe('admin');
    expect(decoded.link.params.mode).toBe('passkey');
  });

  it('renders markdown headings, bold text, file:// chips, and highlighted code blocks', () => {
    const md = '### Summary\n- **PR #13**: updated [SidebarTree.tsx](file:///repo/SidebarTree.tsx)\n\n```ts\nconst x = 42;\n```';
    render(<RichMessageContent text={md} variant="assistant" locale="zh-TW" />);
    expect(screen.getByText('Summary')).toBeTruthy();
    expect(screen.getByText('PR #13')).toBeTruthy();
    expect(screen.getByText('SidebarTree.tsx')).toBeTruthy();
    expect(screen.getByText('ts')).toBeTruthy();
  });
});

describe('Hover-only link preview & PR status pills', () => {
  it('stays inline-clean until hovered, then fetches and displays preview card', async () => {
    const loader = vi.fn(async () => ({
      kind: 'link' as const,
      url: 'https://example.org/guide',
      domain: 'example.org',
      siteName: 'Example Guide',
      title: 'Hover Preview Works',
      description: 'Only fetched when hovered.',
      image: null,
    }));

    render(
      <HoverPreviewLink
        href="https://example.org/guide"
        locale="zh-TW"
        previewLoader={loader}
        openDelayMs={10}
      >
        example.org/guide
      </HoverPreviewLink>,
    );

    // Before hover: no preview card rendered, no network fetch made
    expect(screen.queryByTestId('link-hover-preview')).toBeNull();
    expect(loader).not.toHaveBeenCalled();

    // Hover over link -> preview card appears with fetched metadata
    fireEvent.mouseEnter(screen.getByText('example.org/guide'));
    await waitFor(() => {
      expect(screen.getByTestId('link-hover-preview')).toBeTruthy();
      expect(screen.getByText('Hover Preview Works')).toBeTruthy();
    });
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('renders localized PR state badges', () => {
    render(
      <div>
        <PrStatePill state="MERGED" locale="zh-TW" />
        <PrStatePill state="OPEN" locale="en" />
      </div>,
    );
    expect(screen.getByText('已合併')).toBeTruthy();
    expect(screen.getByText('Open')).toBeTruthy();
  });
});

describe('Click-to-read on open conversation & one-click hibernate header controls', () => {
  const baseSession: SessionDetail = {
    id: 'sess-click-read',
    adapterId: 'claude-code',
    projectId: '/tmp/proj',
    projectPath: '/tmp/proj',
    projectName: 'proj',
    gitBranch: 'main',
    title: 'Active session',
    defaultTitle: 'Active session',
    isRenamed: false,
    lastPreview: 'Done!',
    startedAt: '2027-01-01T10:00:00Z',
    lastActivityAt: '2027-01-01T10:01:00Z',
    model: 'claude-sonnet-4-5',
    permissionMode: 'default',
    usage: { inputTokens: 10, outputTokens: 10, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
    attention: 'idle',
    attentionAuto: 'idle',
    attentionOverridden: false,
    attentionReason: 'idle',
    pendingPrompt: null,
    unread: true,
    hibernated: null,
    pinned: false,
    snoozed: false,
    snoozedUntil: null,
    runtimeKind: 'iterm',
    runtime: { pid: 1234, tty: '/dev/ttys001', iterm: null },
    hasDraft: false,
    pendingQueueCount: 0,
    billing: { mode: 'subscription', provider: 'anthropic' },
    draft: '',
    draftQuoteId: null,
    pinnedMessageIds: [],
    queue: [],
    messages: [
      {
        id: 'm1',
        parentId: null,
        role: 'assistant',
        side: 'left',
        timestamp: '2027-01-01T10:01:00Z',
        text: 'Ready for review.',
        blocks: [{ type: 'text', text: 'Ready for review.' }],
      },
    ],
    timeline: [],
  };

  it('keeps an open unread conversation unread until explicitly clicked, and exposes one-click hibernate button', () => {
    const onPatch = vi.fn(async () => {});
    const onControl = vi.fn(async () => {});

    render(
      <ConversationPane
        session={baseSession}
        loading={false}
        locale="zh-TW"
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onBack={() => {}}
        onForward={() => {}}
        onPatchSession={onPatch}
        onSendMessage={async () => {}}
        onControlSession={onControl}
      />,
    );

    // Must NOT auto-mark read on render!
    expect(onPatch).not.toHaveBeenCalled();
    expect(screen.getByTestId('unread-click-banner')).toBeTruthy();

    // One-click hibernate terminal button is directly accessible in header
    const hibBtn = screen.getByText('休眠終端');
    fireEvent.click(hibBtn);
    expect(onControl).toHaveBeenCalledWith('sess-click-read', { type: 'hibernate' });

    // Explicit click inside conversation body marks it read
    fireEvent.mouseDown(screen.getByTestId('conversation-body'));
    expect(onPatch).toHaveBeenCalledWith('sess-click-read', { unread: false });
  });
});

describe('Hyperlinks in inline code/PR mentions, queued image previews, and live activity feed', () => {
  it('turns backtick-wrapped URLs and plain PR #N mentions into clickable hyperlinks', () => {
    const text = '目前 PR #15（`https://github.com/yongjhih/ai-chat/pull/15`）正在跑 CI。';
    render(
      <RichMessageContent
        text={text}
        variant="assistant"
        locale="zh-TW"
        githubRepo="yongjhih/ai-chat"
      />,
    );
    const prLink = screen.getByText('PR #15').closest('a');
    expect(prLink?.getAttribute('href')).toBe('https://github.com/yongjhih/ai-chat/pull/15');
    const urlLink = screen.getByText('https://github.com/yongjhih/ai-chat/pull/15').closest('a');
    expect(urlLink?.getAttribute('href')).toBe('https://github.com/yongjhih/ai-chat/pull/15');
  });

  it('renders inline image previews for [Attachment: ...] in queued and sent bubbles', () => {
    const raw =
      '請看這張圖\n[Attachment: /Users/dev/.ai-chat/uploads/4d6d3c0c-1fe-截圖 2027-01-02 凌晨1.30.19.png]';
    const parsed = parseMessageAttachments(raw);
    expect(parsed.cleanText).toBe('請看這張圖');
    expect(parsed.attachments.length).toBe(1);
    expect(parsed.attachments[0].isImage).toBe(true);
    expect(parsed.attachments[0].url).toBe(
      '/api/uploads/4d6d3c0c-1fe/' + encodeURIComponent('截圖 2027-01-02 凌晨1.30.19.png'),
    );

    render(<RichMessageContent text={raw} variant="user" locale="zh-TW" />);
    const img = screen.getByTestId('attachment-image-preview') as HTMLImageElement;
    expect(img.getAttribute('src')).toContain('/api/uploads/4d6d3c0c-1fe/');
    expect(screen.queryByText(/\[Attachment:/)).toBeNull();
  });

  it('renders CLI-style LiveActivityFeed with thought, grouped actions, and checklist steps', () => {
    render(
      <LiveActivityFeed
        locale="zh-TW"
        liveActivity={{
          kind: 'tool',
          toolName: 'run_command',
          thought: 'Checking state store patch logic',
          actions: [
            { id: 'a1', kind: 'read', label: 'Explored 3 files', detail: 'App.tsx, store.js, delivery.js', status: 'done' },
            { id: 'a2', kind: 'run', label: 'Ran', detail: 'npm test', status: 'running' },
          ],
          steps: [
            { title: 'Fix backend store', status: 'done' },
            { title: 'Run verification', status: 'in_progress' },
          ],
        }}
      />,
    );
    expect(screen.getByTestId('live-activity-feed')).toBeTruthy();
    expect(screen.getByText('Explored 3 files')).toBeTruthy();
    expect(screen.getByText('1/2 steps')).toBeTruthy();
    expect(screen.getByText('Run verification')).toBeTruthy();
  });
});

describe('Composer ``` code block editing & live highlight.js preview', () => {
  it('auto-closes ```ts on Enter, inserts newline inside fence, and allows normal Enter outside fence', () => {
    const opened = handleFenceEnter('```ts', 5, 5);
    expect(opened).not.toBeNull();
    expect(opened!.nextText).toBe('```ts\n\n```');
    expect(opened!.nextCursor).toBe(6);

    const inside = handleFenceEnter('```ts\n  const x = 1;\n```', 20, 20);
    expect(inside).not.toBeNull();
    expect(inside!.nextText).toBe('```ts\n  const x = 1;\n  \n```');

    const outside = handleFenceEnter('```ts\nconst x = 1;\n```\nhello', 28, 28);
    expect(outside).toBeNull();

    const indented = insertCodeIndent('```ts\nx\n```', 6, 6);
    expect(indented.nextText).toBe('```ts\n  x\n```');

    const wrapped = insertCodeBlockSnippet('const a = 1;', 0, 12, 'ts');
    expect(wrapped.nextText).toBe('```ts\nconst a = 1;\n```');
  });

  it('renders in-input syntax-highlighted backdrop for ``` code blocks and hides it during IME composition', () => {
    const draft = 'Check this:\n```ts\nconst answer: number = 42;\n```';
    const blocks = extractComposerCodeBlocks(draft);
    expect(blocks.length).toBe(1);
    expect(blocks[0].language).toBe('ts');

    const ref = { current: null as HTMLTextAreaElement | null };
    const { container } = render(
      <InlineCodeComposer
        textareaRef={ref}
        value={draft}
        placeholder="Reply"
        onChange={() => {}}
        onPaste={() => {}}
        onKeyDown={() => {}}
      />,
    );
    expect(screen.getByTestId('composer-inline-highlight')).toBeTruthy();
    expect(container.querySelector('.hljs-keyword')?.textContent).toBe('const');

    // During CJK IME composition, overlay yields so native IME text stays 100% visible
    const textarea = screen.getByPlaceholderText('Reply');
    fireEvent.compositionStart(textarea);
    expect(screen.queryByTestId('composer-inline-highlight')).toBeNull();
    fireEvent.compositionEnd(textarea);
    expect(screen.getByTestId('composer-inline-highlight')).toBeTruthy();
  });

  it('highlights single and double backtick inline code directly inside InlineCodeComposer and wraps selection on backtick', () => {
    expect(hasInlineCode('Run `npm test` now')).toBe(true);
    expect(hasInlineCode('Use ``a`b`` here')).toBe(true);
    expect(hasInlineCode('plain text')).toBe(false);

    const wrapped = wrapSelectionWithBacktick('Run npm test now', 4, 12);
    expect(wrapped?.nextText).toBe('Run `npm test` now');
    const wrappedDouble = wrapSelectionWithBacktick('Use a`b here', 4, 7);
    expect(wrappedDouble?.nextText).toBe('Use ``a`b`` here');

    const ref = { current: null as HTMLTextAreaElement | null };
    const { container } = render(
      <InlineCodeComposer
        textareaRef={ref}
        value="執行 `npm test` 與 ``a`b`` 檢查"
        placeholder="Reply"
        onChange={() => {}}
        onPaste={() => {}}
        onKeyDown={() => {}}
      />,
    );
    const overlay = screen.getByTestId('composer-inline-highlight');
    expect(overlay).toBeTruthy();
    expect(container.querySelectorAll('[data-testid="composer-inline-highlight"] span.bg-primary\\/15').length).toBe(2);
  });

  it('exposes a single Stop Thinking button beside composer Send while running and triggers interrupt', () => {
    const onControl = vi.fn(async () => {});
    const runningSession: SessionDetail = {
      id: 'sess-run',
      adapterId: 'claude-code',
      projectId: '/tmp/proj',
      projectPath: '/tmp/proj',
      projectName: 'proj',
      gitBranch: 'main',
      title: 'Running task',
      defaultTitle: 'Running task',
      isRenamed: false,
      lastPreview: 'Thinking...',
      startedAt: '2027-01-01T10:00:00Z',
      lastActivityAt: '2027-01-01T10:01:00Z',
      model: 'claude-sonnet-4-5',
      permissionMode: 'default',
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
      attention: 'running',
      attentionAuto: 'running',
      attentionOverridden: false,
      attentionReason: 'running',
      pendingPrompt: null,
      unread: false,
      hibernated: null,
      pinned: false,
      snoozed: false,
      snoozedUntil: null,
      runtimeKind: 'iterm',
      runtime: null,
      hasDraft: false,
      pendingQueueCount: 0,
      billing: { mode: 'subscription', provider: 'anthropic' },
      liveActivity: { kind: 'thinking', thought: 'Planning refactor' },
      draft: '',
      draftQuoteId: null,
      pinnedMessageIds: [],
      messages: [],
      timeline: [],
      queue: [],
    };
    render(
      <ConversationPane
        session={runningSession}
        loading={false}
        locale="zh-TW"
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onBack={() => {}}
        onForward={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={async () => {}}
        onControlSession={onControl}
      />,
    );
    expect(screen.queryByTestId('stop-thinking-btn')).toBeNull();
    fireEvent.click(screen.getByTestId('composer-stop-btn'));
    expect(onControl).toHaveBeenCalledWith('sess-run', { type: 'interrupt' });
  });

  it('allows inline editing queued messages (preserving attachments), cancelling queued, and dismissing failed messages', async () => {
    const onPatchQueue = vi.fn(async () => {});
    const onDeleteQueue = vi.fn(async () => {});
    const onClearFailed = vi.fn(async () => {});

    const sessionWithQueue: SessionDetail = {
      id: 'sess-q',
      adapterId: 'claude-code',
      projectId: '/tmp/proj',
      projectPath: '/tmp/proj',
      projectName: 'proj',
      gitBranch: 'main',
      title: 'Queue test',
      defaultTitle: 'Queue test',
      isRenamed: false,
      lastPreview: 'Hi',
      startedAt: '2027-01-01T10:00:00Z',
      lastActivityAt: '2027-01-01T10:01:00Z',
      model: 'claude-sonnet-4-5',
      permissionMode: 'default',
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
      attention: 'idle',
      attentionAuto: 'idle',
      attentionOverridden: false,
      attentionReason: 'idle',
      pendingPrompt: null,
      unread: false,
      hibernated: null,
      pinned: false,
      snoozed: false,
      snoozedUntil: null,
      runtimeKind: 'ended',
      runtime: null,
      hasDraft: false,
      pendingQueueCount: 1,
      billing: { mode: 'subscription', provider: 'anthropic' },
      draft: '',
      draftQuoteId: null,
      pinnedMessageIds: [],
      messages: [],
      timeline: [],
      queue: [
        {
          id: 'q-edit',
          sessionId: 'sess-q',
          text: 'Original queued\n[Attachment: /Users/dev/.ai-chat/uploads/4d6d3c0c-1fe-pic.png]',
          quoteId: null,
          kind: 'reply',
          payload: null,
          delivery: 'queued',
          error: null,
          createdAt: '2027-01-01T10:02:00Z',
          updatedAt: '2027-01-01T10:02:00Z',
        },
        {
          id: 'q-fail-1',
          sessionId: 'sess-q',
          text: 'Failed 1',
          quoteId: null,
          kind: 'reply',
          payload: null,
          delivery: 'failed',
          error: 'Adapter error',
          createdAt: '2027-01-01T10:03:00Z',
          updatedAt: '2027-01-01T10:03:00Z',
        },
        {
          id: 'q-fail-2',
          sessionId: 'sess-q',
          text: 'Failed 2',
          quoteId: null,
          kind: 'reply',
          payload: null,
          delivery: 'failed',
          error: 'Adapter error',
          createdAt: '2027-01-01T10:04:00Z',
          updatedAt: '2027-01-01T10:04:00Z',
        },
      ],
    };

    render(
      <ConversationPane
        session={sessionWithQueue}
        loading={false}
        locale="zh-TW"
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onBack={() => {}}
        onForward={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={async () => {}}
        onControlSession={async () => {}}
        onPatchQueueItem={onPatchQueue}
        onDeleteQueueItem={onDeleteQueue}
        onClearFailedQueue={onClearFailed}
      />,
    );

    // Edit queued message: pauses immediately to detach from queue, preserves attachment line, and resumes on save
    fireEvent.click(screen.getByTestId('queue-edit-q-edit'));
    await waitFor(() => {
      expect(onPatchQueue).toHaveBeenCalledWith('sess-q', 'q-edit', {
        paused: true,
        pausedReason: 'editing',
      });
    });
    const editBox = screen.getByDisplayValue('Original queued');
    fireEvent.change(editBox, { target: { value: 'Updated queued' } });
    fireEvent.click(screen.getByText('儲存並排隊'));
    await waitFor(() => {
      expect(onPatchQueue).toHaveBeenCalledWith('sess-q', 'q-edit', {
        text: 'Updated queued\n[Attachment: /Users/dev/.ai-chat/uploads/4d6d3c0c-1fe-pic.png]',
        paused: false,
      });
    });

    // Dismiss a failed message
    fireEvent.click(screen.getByTestId('queue-delete-q-fail-1'));
    expect(onDeleteQueue).toHaveBeenCalledWith('sess-q', 'q-fail-1');

    // Clear all failed messages pill
    fireEvent.click(screen.getByTestId('clear-all-failed-btn'));
    expect(onClearFailed).toHaveBeenCalledWith('sess-q');
  });

  it('makes the entire sidebar session card clickable (including area right of subagent badge) without triggering on subagent toggle', () => {
    const onSelect = vi.fn();
    const tree: WorkspaceTree = {
      projects: [
        {
          id: '/repo/app',
          name: 'app',
          path: '/repo/app',
          unreadCount: 0,
          waitingCount: 0,
          runningCount: 0,
          lastActivityAt: '2027-01-01T10:00:00Z',
          todos: [],
          sessions: [
            {
              id: 'parent-1',
              adapterId: 'agy',
              projectId: '/repo/app',
              projectPath: '/repo/app',
              projectName: 'app',
              gitBranch: 'main',
              title: 'Parent session',
              defaultTitle: 'Parent session',
              isRenamed: false,
              lastPreview: 'Working...',
              startedAt: '2027-01-01T09:00:00Z',
              lastActivityAt: '2027-01-01T10:00:00Z',
              model: 'gemini',
              permissionMode: 'default',
              usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
              attention: 'idle',
              attentionAuto: 'idle',
              attentionOverridden: false,
              attentionReason: 'idle',
              pendingPrompt: null,
              unread: false,
              hibernated: null,
              pinned: false,
              snoozed: false,
              snoozedUntil: null,
              runtimeKind: 'ended',
              runtime: null,
              hasDraft: false,
              pendingQueueCount: 0,
              subagents: [
                {
                  id: 'sub-1',
                  parentSessionId: 'parent-1',
                  isSubagent: true,
                  adapterId: 'agy',
                  projectId: '/repo/app',
                  projectPath: '/repo/app',
                  projectName: 'app',
                  gitBranch: null,
                  title: 'Subagent task',
                  defaultTitle: 'Subagent task',
                  isRenamed: false,
                  lastPreview: '',
                  startedAt: '2027-01-01T09:30:00Z',
                  lastActivityAt: '2027-01-01T09:35:00Z',
                  model: 'gemini',
                  permissionMode: 'default',
                  usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
                  attention: 'idle',
                  attentionAuto: 'idle',
                  attentionOverridden: false,
                  attentionReason: 'idle',
                  pendingPrompt: null,
                  unread: false,
                  hibernated: null,
                  pinned: false,
                  snoozed: false,
                  snoozedUntil: null,
                  runtimeKind: 'ended',
                  runtime: null,
                  hasDraft: false,
                  pendingQueueCount: 0,
                },
              ],
            },
          ],
        },
      ],
      unassignedTodos: [],
      counts: { total: 1, waiting: 0, unread: 0, running: 0, pinned: 0, snoozed: 0, hibernated: 0, todosOpen: 0 },
      progress: { total: 1, indexed: 1, complete: true, lastScanAt: '2027-01-01T10:00:00Z' },
    };

    render(
      <SidebarTree
        open={true}
        width={312}
        tree={tree}
        loading={false}
        activeSessionId={null}
        activeView="chat"
        locale="zh-TW"
        dark={true}
        onSelectSession={onSelect}
        onSelectView={() => {}}
        onToggleLocale={() => {}}
        onToggleTheme={() => {}}
        onAddTodo={async () => {}}
        onToggleTodo={async () => {}}
        onDeleteTodo={async () => {}}
      />,
    );

    // Clicking the bottom badge row (area next to subagent toggle) selects the parent session
    fireEvent.click(screen.getByTestId('session-card-meta-parent-1'));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('parent-1');

    // Clicking the subagent toggle expands subagents WITHOUT selecting parent again
    onSelect.mockClear();
    fireEvent.click(screen.getByText('1 個子代理'));
    expect(onSelect).not.toHaveBeenCalled();

    // Clicking the expanded subagent selects the subagent session
    fireEvent.click(screen.getByText('Subagent task'));
    expect(onSelect).toHaveBeenCalledWith('sub-1');
  });

  it('renders interactive UsageCharts (DailyUsageChart, TokenMixBar, ModelDonutChart, ProjectBarChart)', () => {
    render(
      <div>
        <DailyUsageChart
          locale="zh-TW"
          byDay={[
            { day: '2027-01-01', sessions: 2, inputTokens: 10000, outputTokens: 2000, cacheReadTokens: 8000, totalTokens: 20000, costUSD: 0.12 },
            { day: '2027-01-02', sessions: 3, inputTokens: 25000, outputTokens: 5000, cacheReadTokens: 15000, totalTokens: 45000, costUSD: 0.31 },
          ]}
        />
        <TokenMixBar inputTokens={35000} outputTokens={7000} cacheReadTokens={23000} locale="zh-TW" />
        <ModelDonutChart
          locale="zh-TW"
          byModel={[
            { model: 'claude-sonnet-4-5', totalTokens: 45000, costUSD: 0.25 },
            { model: 'claude-opus-4-5', totalTokens: 20000, costUSD: 0.18 },
          ]}
        />
        <ProjectBarChart
          locale="zh-TW"
          byProject={[
            { projectId: 'p1', projectName: 'payments-api', sessions: 3, totalTokens: 45000, costUSD: 0.28 },
            { projectId: 'p2', projectName: 'design-system', sessions: 2, totalTokens: 20000, costUSD: 0.15 },
          ]}
        />
      </div>,
    );

    expect(screen.getByTestId('daily-usage-chart')).toBeTruthy();
    expect(screen.getByTestId('token-mix-bar')).toBeTruthy();
    expect(screen.getByTestId('model-donut-chart')).toBeTruthy();
    expect(screen.getByTestId('project-bar-chart')).toBeTruthy();

    // Toggle metric to Cost ($)
    fireEvent.click(screen.getByTestId('usage-metric-cost'));
    expect(screen.getByText('$0.3100')).toBeTruthy();
  });

  it('supports in-session search message list with role filters, default thinking exclusion, click-to-jump, and incremental rendering', () => {
    const manyMessages = Array.from({ length: 75 }, (_, i) => ({
      id: `m-${i}`,
      parentId: i > 0 ? `m-${i - 1}` : null,
      role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      side: (i % 2 === 0 ? 'right' : 'left') as 'right' | 'left',
      timestamp: `2027-01-01T10:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}Z`,
      text:
        i === 2
          ? 'Early user Passkey requirement at top of history.'
          : i === 72
            ? 'Recent user Passkey follow-up.'
            : i === 73
              ? 'Recent AI Passkey verification complete.'
              : `Normal conversation turn #${i}`,
      blocks:
        i === 71
          ? [{ type: 'thinking' as const, text: 'Internal thinking Passkey scratchpad only.' }]
          : [
              {
                type: 'text' as const,
                text:
                  i === 2
                    ? 'Early user Passkey requirement at top of history.'
                    : i === 72
                      ? 'Recent user Passkey follow-up.'
                      : i === 73
                        ? 'Recent AI Passkey verification complete.'
                        : `Normal conversation turn #${i}`,
              },
            ],
    }));
    manyMessages[71].text = '';

    const searchSession: SessionDetail = {
      id: 'sess-search',
      adapterId: 'claude-code',
      projectId: '/tmp/proj',
      projectPath: '/tmp/proj',
      projectName: 'proj',
      gitBranch: 'main',
      title: 'Searchable session',
      defaultTitle: 'Searchable session',
      isRenamed: false,
      lastPreview: 'Passkey ready',
      startedAt: '2027-01-01T10:00:00Z',
      lastActivityAt: '2027-01-01T10:03:00Z',
      model: 'claude-sonnet-4-5',
      permissionMode: 'default',
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
      attention: 'idle',
      attentionAuto: 'idle',
      attentionOverridden: false,
      attentionReason: 'idle',
      pendingPrompt: null,
      unread: false,
      hibernated: null,
      pinned: false,
      snoozed: false,
      snoozedUntil: null,
      runtimeKind: 'ended',
      runtime: null,
      hasDraft: false,
      pendingQueueCount: 0,
      billing: { mode: 'subscription', provider: 'anthropic' },
      draft: '',
      draftQuoteId: null,
      pinnedMessageIds: [],
      queue: [],
      timeline: [],
      messages: manyMessages,
    };

    render(
      <ConversationPane
        session={searchSession}
        loading={false}
        locale="zh-TW"
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onBack={() => {}}
        onForward={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={async () => {}}
        onControlSession={async () => {}}
      />,
    );

    // Incremental rendering: initial render mounts latest 60 items, so early m-2 is NOT in DOM yet
    expect(document.getElementById('msg-m-2')).toBeNull();
    expect(screen.getByTestId('load-older-messages-btn')).toBeTruthy();

    // Open in-session search bar & type "passkey"
    fireEvent.click(screen.getByTestId('session-search-toggle'));
    const input = screen.getByTestId('session-search-input');
    fireEvent.change(input, { target: { value: 'passkey' } });

    // Default excludes thinking (m-71): 3 conversational hits (m-73, m-72, m-2)
    expect(screen.getByTestId('session-search-count').textContent).toContain('3');
    expect(screen.getByTestId('session-search-results')).toBeTruthy();

    // Role filter: user only -> 2 hits (m-72, m-2)
    fireEvent.click(screen.getByTestId('session-search-role-user'));
    expect(screen.getByTestId('session-search-count').textContent).toContain('2');

    // Role filter: AI only -> 1 hit (m-73; m-71 thinking excluded by default)
    fireEvent.click(screen.getByTestId('session-search-role-assistant'));
    expect(screen.getByTestId('session-search-count').textContent).toContain('1');

    // Toggle "包含思考／工具" -> now 2 AI hits (m-73 + m-71 thinking)
    fireEvent.click(screen.getByTestId('session-search-include-thinking'));
    expect(screen.getByTestId('session-search-count').textContent).toContain('2');

    // Switch back to user filter & click early hit m-2 -> expands incremental render window & mounts #msg-m-2!
    fireEvent.click(screen.getByTestId('session-search-role-user'));
    fireEvent.click(screen.getByTestId('session-search-item-m-2'));
    expect(document.getElementById('msg-m-2')).not.toBeNull();

    // Escape closes the search bar
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByTestId('session-search-bar')).toBeNull();
  });

  it('project item + starts a new conversation (not manual todo) and idle terminal button displays RAM', async () => {
    window.localStorage.setItem('ai-chat:sidebar-group-mode', 'projects');
    const newSessionCalls: Array<{ projectPath?: string; projectName?: string; adapterId?: string } | undefined> = [];
    let hibernatedCalled = 0;

    const tree: WorkspaceTree = {
      projects: [
        {
          id: '/Users/dev/works/payments',
          name: 'payments',
          path: '/Users/dev/works/payments',
          unreadCount: 0,
          waitingCount: 0,
          runningCount: 0,
          lastActivityAt: '2027-01-02T01:00:00Z',
          todos: [],
          sessions: [
            {
              id: 'agy:11111111-1111-1111-1111-111111111111',
              parentSessionId: null,
              isSubagent: false,
              adapterId: 'agy',
              projectId: '/Users/dev/works/payments',
              projectPath: '/Users/dev/works/payments',
              projectName: 'payments',
              gitBranch: 'main',
              title: 'Idle agy session',
              defaultTitle: 'Idle agy session',
              isRenamed: false,
              lastPreview: 'Done.',
              startedAt: '2027-01-02T00:00:00Z',
              lastActivityAt: '2027-01-02T01:00:00Z',
              model: 'antigravity',
              permissionMode: 'default',
              usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
              attention: 'idle',
              attentionAuto: 'idle',
              attentionOverridden: false,
              attentionReason: 'idle',
              pendingPrompt: null,
              unread: false,
              hibernated: null,
              pinned: false,
              snoozed: false,
              snoozedUntil: null,
              runtimeKind: 'background',
              runtime: { pid: 12345, tty: '/dev/ttys001', rssKb: 524288 },
              hasDraft: false,
              pendingQueueCount: 0,
            },
          ],
        },
      ],
      unassignedTodos: [],
      counts: {
        total: 1,
        waiting: 0,
        unread: 0,
        running: 0,
        pinned: 0,
        snoozed: 0,
        hibernated: 0,
        idleTerminals: 2,
        idleRamMb: 1536,
        todosOpen: 0,
      },
      progress: { total: 1, indexed: 1, complete: true, lastScanAt: '2027-01-02T01:00:00Z' },
    };

    render(
      <SidebarTree
        open={true}
        width={312}
        tree={tree}
        loading={false}
        activeSessionId={null}
        activeView="chat"
        locale="zh-TW"
        dark={true}
        onSelectSession={() => {}}
        onSelectView={() => {}}
        onToggleLocale={() => {}}
        onToggleTheme={() => {}}
        onNewSession={(preset) => newSessionCalls.push(preset)}
        onAddTodo={async () => {}}
        onToggleTodo={async () => {}}
        onDeleteTodo={async () => {}}
        onHibernateIdleAll={async () => {
          hibernatedCalled += 1;
          return { hibernated: [{ sessionId: 'agy:1111', title: 'Idle' }], skipped: [] };
        }}
      />,
    );

    // One-click hibernate button shows count and RAM (~1.5 GB)
    const hibBtn = screen.getByText(/休眠閒置終端 \(2 · ~1\.5 GB\)/);
    fireEvent.click(hibBtn);
    await waitFor(() => expect(hibernatedCalled).toBe(1));

    // Clicking + on project item invokes onNewSession with project path (uses Settings default AI tool)
    fireEvent.click(screen.getByTestId('project-new-session-/Users/dev/works/payments'));
    expect(newSessionCalls).toHaveLength(1);
    expect(newSessionCalls[0]).toMatchObject({
      projectPath: '/Users/dev/works/payments',
      projectName: 'payments',
      source: 'project',
    });

    // Global new session button passes source: 'global'
    fireEvent.click(screen.getByTestId('sidebar-new-session-btn'));
    expect(newSessionCalls).toHaveLength(2);
    expect(newSessionCalls[1]).toMatchObject({ source: 'global' });
    window.localStorage.removeItem('ai-chat:sidebar-group-mode');
  });

  it('displays auto-detected session files, PRs, Jira/GitHub issues, repos, and links in header popover', () => {
    const sessionWithResources: SessionDetail = {
      id: 'res-sess-1',
      adapterId: 'claude-code',
      projectId: '/tmp/proj',
      projectPath: '/tmp/proj',
      projectName: 'payments',
      gitBranch: 'feat/resources',
      title: 'Inspect files & links',
      defaultTitle: 'Inspect files & links',
      isRenamed: false,
      lastPreview: 'Done',
      startedAt: '2027-01-02T00:00:00Z',
      lastActivityAt: '2027-01-02T01:00:00Z',
      model: 'claude-sonnet-4-5',
      permissionMode: 'default',
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
      attention: 'idle',
      attentionAuto: 'idle',
      attentionOverridden: false,
      attentionReason: 'idle',
      pendingPrompt: null,
      unread: false,
      hibernated: null,
      pinned: false,
      snoozed: false,
      snoozedUntil: null,
      runtimeKind: 'ended',
      runtime: null,
      hasDraft: false,
      pendingQueueCount: 0,
      billing: { mode: 'subscription', provider: 'anthropic' },
      draft: '',
      draftQuoteId: null,
      pinnedMessageIds: [],
      queue: [],
      timeline: [],
      messages: [],
      resources: {
        attachments: [
          {
            path: '/Users/dev/.ai-chat/uploads/shot.png',
            name: 'shot.png',
            kind: 'image',
            source: 'attachment',
            previewUrl: '/api/uploads/shot.png',
            timestamp: '2027-01-02T01:00:00Z',
          },
        ],
        prs: [{ repo: 'acme/payments', number: 42, url: 'https://github.com/acme/payments/pull/42' }],
        issues: [
          { kind: 'jira', key: 'PAY-109', repo: null, number: null, url: 'https://acme.atlassian.net/browse/PAY-109' },
          { kind: 'github', key: 'acme/payments#18', repo: 'acme/payments', number: 18, url: 'https://github.com/acme/payments/issues/18' },
        ],
        repos: [{ provider: 'github', repo: 'acme/payments', url: 'https://github.com/acme/payments', isProjectRepo: true }],
        links: [{ url: 'https://docs.example.com/webhooks', host: 'docs.example.com' }],
        totalCount: 6,
      },
    };

    render(
      <ConversationPane
        session={sessionWithResources}
        loading={false}
        locale="zh-TW"
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onBack={() => {}}
        onForward={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={async () => {}}
        onControlSession={async () => {}}
      />,
    );

    fireEvent.click(screen.getByTestId('session-resources-trigger'));
    expect(screen.getByText('shot.png')).toBeTruthy();
    expect(screen.getByText('acme/payments#42')).toBeTruthy();
    expect(screen.getByText('PAY-109')).toBeTruthy();
    expect(screen.getByText('acme/payments#18')).toBeTruthy();
    expect(screen.getByText('acme/payments')).toBeTruthy();
    expect(screen.getByText('docs.example.com')).toBeTruthy();

    // Clicking preview button opens in-app Attachment Preview Dialog
    fireEvent.click(screen.getByTestId('preview-attachment-btn-shot.png'));
    expect(screen.getByTestId('attachment-preview-dialog')).toBeTruthy();
  });

  it('keeps scroll position when new messages arrive while scrolled up (shows floating pill) and exposes universal Jump to Terminal button', () => {
    const controlActions: Array<Record<string, unknown>> = [];
    const baseSession: SessionDetail = {
      id: 'agy:live-scroll-test',
      adapterId: 'agy',
      projectId: '/tmp/proj',
      projectPath: '/tmp/proj',
      projectName: 'payments',
      gitBranch: 'main',
      title: 'Live agy session',
      defaultTitle: 'Live agy session',
      isRenamed: false,
      lastPreview: 'Msg 1',
      startedAt: '2027-01-02T00:00:00Z',
      lastActivityAt: '2027-01-02T01:00:00Z',
      model: 'antigravity',
      permissionMode: 'default',
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
      attention: 'idle',
      attentionAuto: 'idle',
      attentionOverridden: false,
      attentionReason: 'idle',
      pendingPrompt: null,
      unread: false,
      hibernated: null,
      pinned: false,
      snoozed: false,
      snoozedUntil: null,
      runtimeKind: 'background',
      runtime: { pid: 5555, tty: '/dev/ttys007' },
      hasDraft: false,
      pendingQueueCount: 0,
      billing: { mode: 'subscription', provider: 'google-antigravity' },
      draft: '',
      draftQuoteId: null,
      pinnedMessageIds: [],
      queue: [],
      timeline: [],
      messages: [
        {
          id: 's1',
          parentId: null,
          role: 'user',
          side: 'right',
          timestamp: '2027-01-02T01:00:00Z',
          text: 'Initial message',
          blocks: [{ type: 'text', text: 'Initial message' }],
        },
      ],
    };

    const { rerender } = render(
      <ConversationPane
        session={baseSession}
        loading={false}
        locale="zh-TW"
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onBack={() => {}}
        onForward={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={async () => {}}
        onControlSession={async (_id, act) => {
          controlActions.push(act);
        }}
      />,
    );

    // Universal Jump to Terminal button renders even for background/cmux agy sessions!
    fireEvent.click(screen.getByTestId('jump-to-terminal-btn'));
    expect(controlActions).toEqual([{ type: 'jump_to_terminal' }]);

    // Simulate user scrolled UP far from the bottom
    const scroller = screen.getByTestId('message-scroll-container');
    Object.defineProperty(scroller, 'scrollHeight', { value: 2000, configurable: true });
    Object.defineProperty(scroller, 'clientHeight', { value: 500, configurable: true });
    Object.defineProperty(scroller, 'scrollTop', { value: 200, configurable: true });
    fireEvent.scroll(scroller);

    // New AI reply arrives while user is scrolled up -> floating pill appears!
    rerender(
      <ConversationPane
        session={{
          ...baseSession,
          messages: [
            ...baseSession.messages,
            {
              id: 's2',
              parentId: 's1',
              role: 'assistant',
              side: 'left',
              timestamp: '2027-01-02T01:01:00Z',
              text: 'Brand new reply arrived while scrolled up!',
              blocks: [{ type: 'text', text: 'Brand new reply arrived while scrolled up!' }],
            },
          ],
        }}
        loading={false}
        locale="zh-TW"
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onBack={() => {}}
        onForward={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={async () => {}}
        onControlSession={async (_id, act) => {
          controlActions.push(act);
        }}
      />,
    );

    const pill = screen.getByTestId('new-messages-pill');
    expect(pill.textContent).toContain('1');
    // Clicking the floating pill clears it and scrolls to latest
    fireEvent.click(pill);
    expect(screen.queryByTestId('new-messages-pill')).toBeNull();
  });

  it('merges hibernate/wake into a single header button and renders queued messages AFTER live thinking feed', () => {
    const actions: Array<Record<string, unknown>> = [];
    const runningWithQueue: SessionDetail = {
      id: 'sess-order-hib',
      adapterId: 'claude-code',
      projectId: '/tmp/proj',
      projectPath: '/tmp/proj',
      projectName: 'payments',
      gitBranch: 'main',
      title: 'Order & Hibernate test',
      defaultTitle: 'Order & Hibernate test',
      isRenamed: false,
      lastPreview: 'Running',
      startedAt: '2027-01-02T00:00:00Z',
      lastActivityAt: '2027-01-02T01:00:00Z',
      model: 'claude-sonnet-4-5',
      permissionMode: 'default',
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
      attention: 'running',
      attentionAuto: 'running',
      attentionOverridden: false,
      attentionReason: 'running',
      pendingPrompt: null,
      unread: false,
      hibernated: {
        at: '2027-01-02T00:30:00Z',
        closedTerminal: true,
        itermSessionId: null,
        cwd: '/tmp/proj',
      },
      pinned: false,
      snoozed: false,
      snoozedUntil: null,
      runtimeKind: 'ended',
      runtime: null,
      hasDraft: false,
      pendingQueueCount: 1,
      billing: { mode: 'subscription', provider: 'anthropic' },
      liveActivity: {
        kind: 'tool',
        toolName: 'run_command',
        thought: 'Verifying light and dark themes',
        actions: [{ id: 'a1', kind: 'run', label: 'Ran', detail: 'npm test', status: 'running' }],
        steps: null,
      },
      draft: '',
      draftQuoteId: null,
      pinnedMessageIds: [],
      queue: [
        {
          id: 'q-after-think',
          sessionId: 'sess-order-hib',
          text: 'Queued follow-up should appear BELOW thinking',
          quoteId: null,
          kind: 'reply',
          payload: null,
          delivery: 'queued',
          error: null,
          createdAt: '2027-01-02T01:00:05Z',
          updatedAt: '2027-01-02T01:00:05Z',
        },
      ],
      timeline: [],
      messages: [],
    };

    render(
      <ConversationPane
        session={runningWithQueue}
        loading={false}
        locale="zh-TW"
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onBack={() => {}}
        onForward={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={async () => {}}
        onControlSession={async (_id, act) => {
          actions.push(act);
        }}
      />,
    );

    // Only ONE unified hibernate/wake button in header (no duplicate static badge + wake button!)
    const hibBtns = screen.getAllByTestId('hibernate-wake-toggle');
    expect(hibBtns).toHaveLength(1);
    fireEvent.click(hibBtns[0]);
    expect(actions).toEqual([{ type: 'wake' }]);

    // LiveActivityFeed MUST precede queued message in DOM order
    const feed = screen.getByTestId('live-activity-feed');
    const queued = screen.getByTestId('queue-item-q-after-think');
    expect(Boolean(feed.compareDocumentPosition(queued) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  });

  it('restores composer draft on network send error (zero loss) and renders failedQueueCount badge in sidebar', async () => {
    const sess: SessionDetail = {
      id: 'sess-zero-loss',
      adapterId: 'claude-code',
      projectId: '/tmp/proj',
      projectPath: '/tmp/proj',
      projectName: 'proj',
      gitBranch: 'main',
      title: 'Zero loss test',
      defaultTitle: 'Zero loss test',
      isRenamed: false,
      lastPreview: 'hi',
      startedAt: '2027-01-02T00:00:00Z',
      lastActivityAt: '2027-01-02T01:00:00Z',
      model: 'claude-sonnet-4-5',
      permissionMode: 'default',
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
      attention: 'idle',
      attentionAuto: 'idle',
      attentionOverridden: false,
      attentionReason: 'idle',
      pendingPrompt: null,
      unread: false,
      hibernated: null,
      pinned: false,
      snoozed: false,
      snoozedUntil: null,
      runtimeKind: 'ended',
      runtime: null,
      hasDraft: false,
      pendingQueueCount: 0,
      failedQueueCount: 2,
      billing: { mode: 'subscription', provider: 'anthropic' },
      draft: '',
      draftQuoteId: null,
      pinnedMessageIds: [],
      queue: [],
      timeline: [],
      messages: [],
    };

    render(
      <ConversationPane
        session={sess}
        loading={false}
        locale="zh-TW"
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onBack={() => {}}
        onForward={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={async () => {
          throw new TypeError('Failed to fetch');
        }}
        onControlSession={async () => {}}
      />,
    );

    const textarea = screen.getByPlaceholderText(/輸入訊息回覆/) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'Important message during restart' } });
    fireEvent.keyDown(textarea, { key: 'Enter' });

    // On network failure, draft MUST be restored so nothing is ever lost!
    await waitFor(() => expect(textarea.value).toBe('Important message during restart'));
  });

  it('supports GNU Readline shortcuts in composer (Ctrl+A/E/K/U/W/Y/D/H/T, Alt+B/F/D, Ctrl+P/N history) and stays IME-safe', () => {
    const sess: SessionDetail = {
      id: 'sess-readline',
      adapterId: 'claude-code',
      projectId: '/tmp/proj',
      projectPath: '/tmp/proj',
      projectName: 'proj',
      gitBranch: 'main',
      title: 'Readline test',
      defaultTitle: 'Readline test',
      isRenamed: false,
      lastPreview: 'hi',
      startedAt: '2027-01-02T00:00:00Z',
      lastActivityAt: '2027-01-02T01:00:00Z',
      model: 'claude-sonnet-4-5',
      permissionMode: 'default',
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
      attention: 'idle',
      attentionAuto: 'idle',
      attentionOverridden: false,
      attentionReason: 'idle',
      pendingPrompt: null,
      unread: false,
      hibernated: null,
      pinned: false,
      snoozed: false,
      snoozedUntil: null,
      runtimeKind: 'ended',
      runtime: null,
      hasDraft: false,
      pendingQueueCount: 0,
      billing: { mode: 'subscription', provider: 'anthropic' },
      draft: '',
      draftQuoteId: null,
      pinnedMessageIds: [],
      queue: [],
      timeline: [],
      messages: [
        {
          id: 'u1',
          parentId: null,
          role: 'user',
          side: 'right',
          timestamp: '2027-01-02T01:00:00Z',
          text: 'first sent prompt',
          blocks: [{ type: 'text', text: 'first sent prompt' }],
        },
        {
          id: 'u2',
          parentId: 'u1',
          role: 'user',
          side: 'right',
          timestamp: '2027-01-02T01:01:00Z',
          text: 'second sent prompt',
          blocks: [{ type: 'text', text: 'second sent prompt' }],
        },
      ],
    };

    render(
      <ConversationPane
        session={sess}
        loading={false}
        locale="zh-TW"
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onBack={() => {}}
        onForward={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={async () => {}}
        onControlSession={async () => {}}
      />,
    );

    const ta = screen.getByPlaceholderText(/輸入訊息回覆/) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: 'hello world foo' } });
    ta.setSelectionRange(15, 15);

    // Ctrl+W kills previous word ("foo") into kill ring
    fireEvent.keyDown(ta, { key: 'w', ctrlKey: true });
    expect(ta.value).toBe('hello world ');

    // Ctrl+A moves to line start (0), Ctrl+Y yanks "foo" at start -> "foohello world "
    fireEvent.keyDown(ta, { key: 'a', ctrlKey: true });
    expect(ta.selectionStart).toBe(0);
    fireEvent.keyDown(ta, { key: 'y', ctrlKey: true });
    expect(ta.value).toBe('foohello world ');

    // Ctrl+K kills from cursor (3) to end of line -> "foo"
    fireEvent.keyDown(ta, { key: 'k', ctrlKey: true });
    expect(ta.value).toBe('foo');

    // Ctrl+T transposes last two chars -> "f" + "o" + "o" (let's test with "ab")
    fireEvent.change(ta, { target: { value: 'ab' } });
    ta.setSelectionRange(2, 2);
    fireEvent.keyDown(ta, { key: 't', ctrlKey: true });
    expect(ta.value).toBe('ba');

    // Ctrl+U kills to start of line
    ta.setSelectionRange(2, 2);
    fireEvent.keyDown(ta, { key: 'u', ctrlKey: true });
    expect(ta.value).toBe('');

    // Ctrl+P recalls previous sent history ("second sent prompt", then "first sent prompt"), Ctrl+N restores draft
    fireEvent.change(ta, { target: { value: 'wip' } });
    ta.setSelectionRange(3, 3);
    fireEvent.keyDown(ta, { key: 'p', ctrlKey: true });
    expect(ta.value).toBe('second sent prompt');
    fireEvent.keyDown(ta, { key: 'p', ctrlKey: true });
    expect(ta.value).toBe('first sent prompt');
    fireEvent.keyDown(ta, { key: 'n', ctrlKey: true });
    expect(ta.value).toBe('second sent prompt');
    fireEvent.keyDown(ta, { key: 'n', ctrlKey: true });
    expect(ta.value).toBe('wip');

    // IME safety: Ctrl+K while composing (keyCode 229) MUST NOT kill text!
    ta.setSelectionRange(0, 0);
    fireEvent.keyDown(ta, { key: 'k', ctrlKey: true, keyCode: 229 });
    expect(ta.value).toBe('wip');
  });

  it('supports Vim mode starting in Insert mode, entering Normal mode ONLY on non-IME Escape', async () => {
    const sent: string[] = [];
    const sess: SessionDetail = {
      id: 'sess-vim',
      adapterId: 'claude-code',
      projectId: '/tmp/proj',
      projectPath: '/tmp/proj',
      projectName: 'proj',
      gitBranch: 'main',
      title: 'Vim test',
      defaultTitle: 'Vim test',
      isRenamed: false,
      lastPreview: 'hi',
      startedAt: '2027-01-02T00:00:00Z',
      lastActivityAt: '2027-01-02T01:00:00Z',
      model: 'claude-sonnet-4-5',
      permissionMode: 'default',
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
      attention: 'idle',
      attentionAuto: 'idle',
      attentionOverridden: false,
      attentionReason: 'idle',
      pendingPrompt: null,
      unread: false,
      hibernated: null,
      pinned: false,
      snoozed: false,
      snoozedUntil: null,
      runtimeKind: 'ended',
      runtime: null,
      hasDraft: false,
      pendingQueueCount: 0,
      billing: { mode: 'subscription', provider: 'anthropic' },
      draft: '',
      draftQuoteId: null,
      pinnedMessageIds: [],
      queue: [],
      timeline: [],
      messages: [],
    };

    render(
      <ConversationPane
        session={sess}
        loading={false}
        locale="zh-TW"
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onBack={() => {}}
        onForward={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={async (_id, payload) => {
          sent.push(payload.text);
        }}
        onControlSession={async () => {}}
      />,
    );

    const ta = screen.getByPlaceholderText(/輸入訊息回覆/) as HTMLTextAreaElement;

    // 1. Starts in Insert mode by default — NO NORMAL pill rendered!
    expect(screen.queryByTestId('vim-mode-pill')).toBeNull();

    fireEvent.change(ta, { target: { value: 'hello world foo' } });
    ta.setSelectionRange(15, 15);

    // 2. Escape during CJK IME composition (keyCode 229) MUST NOT enter Normal mode!
    fireEvent.keyDown(ta, { key: 'Escape', keyCode: 229 });
    expect(screen.queryByTestId('vim-mode-pill')).toBeNull();

    // 3. Real Escape enters Normal mode and displays the subtle NORMAL pill
    fireEvent.keyDown(ta, { key: 'Escape' });
    expect(screen.getByTestId('vim-mode-pill').textContent).toContain('NORMAL');
    expect(ta.selectionStart).toBe(14); // backs 1 char from EOL

    // 4. Motions: '0' goes to line start, 'w' jumps to "world" (index 6)
    fireEvent.keyDown(ta, { key: '0' });
    expect(ta.selectionStart).toBe(0);
    fireEvent.keyDown(ta, { key: 'w' });
    expect(ta.selectionStart).toBe(6);

    // 5. Two-key operator 'dw': shows pending 'd' pill, then deletes "world "
    fireEvent.keyDown(ta, { key: 'd' });
    expect(screen.getByTestId('vim-mode-pill').textContent).toContain('· d');
    fireEvent.keyDown(ta, { key: 'w' });
    expect(ta.value).toBe('hello foo');
    expect(screen.getByTestId('vim-mode-pill').textContent).toBe('NORMAL');

    // 6. 'u' undoes the deletion back to "hello world foo"
    fireEvent.keyDown(ta, { key: 'u' });
    expect(ta.value).toBe('hello world foo');

    // 7. 'x' deletes single char under cursor, 'p' pastes it after cursor
    fireEvent.keyDown(ta, { key: '0' });
    fireEvent.keyDown(ta, { key: 'x' });
    expect(ta.value).toBe('ello world foo');
    fireEvent.keyDown(ta, { key: 'p' });
    expect(ta.value).toBe('ehllo world foo');
    fireEvent.keyDown(ta, { key: 'u' });
    fireEvent.keyDown(ta, { key: 'u' });
    expect(ta.value).toBe('hello world foo');

    // 8. 'yy' yanks whole line, 'p' pastes line below, 'dd' deletes that second line
    fireEvent.keyDown(ta, { key: 'y' });
    fireEvent.keyDown(ta, { key: 'y' });
    fireEvent.keyDown(ta, { key: 'p' });
    expect(ta.value).toBe('hello world foo\nhello world foo');
    fireEvent.keyDown(ta, { key: 'd' });
    fireEvent.keyDown(ta, { key: 'd' });
    expect(ta.value).toBe('hello world foo');

    // 9. 'A' enters Insert mode at end of line and hides the NORMAL pill
    fireEvent.keyDown(ta, { key: 'A' });
    expect(screen.queryByTestId('vim-mode-pill')).toBeNull();
    expect(ta.selectionStart).toBe(15);

    // 10. Re-enter Normal mode with Escape, then Enter sends message and returns to Insert mode
    fireEvent.keyDown(ta, { key: 'Escape' });
    expect(screen.getByTestId('vim-mode-pill')).toBeTruthy();
    fireEvent.keyDown(ta, { key: 'Enter' });
    await waitFor(() => expect(sent).toEqual(['hello world foo']));
    expect(screen.queryByTestId('vim-mode-pill')).toBeNull();
  });

  it('renders StatusBar with total usage, session counts, and authorized clients button', () => {
    const selectedViews: string[] = [];
    let openedClients = 0;

    render(
      <StatusBar
        locale="zh-TW"
        isRemote={false}
        tree={{
          projects: [],
          unassignedTodos: [],
          counts: {
            total: 12,
            waiting: 2,
            unread: 3,
            running: 1,
            pinned: 1,
            snoozed: 0,
            hibernated: 4,
            todosOpen: 2,
          },
          usageSummary: {
            inputTokens: 10_000,
            outputTokens: 2_500,
            cacheReadTokens: 0,
            cacheCreationTokens: 0,
            totalTokens: 12_500,
            costUSD: 1.25,
          },
          progress: { total: 12, indexed: 12, complete: true, lastScanAt: null },
        }}
        health={{
          ok: true,
          name: 'ai-chat',
          version: '0.1.0',
          pid: 1,
          uptimeSec: 10,
          runningSessions: 1,
          billing: { mode: 'api_key', provider: 'anthropic' },
          authSummary: { approvedOrigins: 1, pendingOrigins: 0, passkeys: 1, activeSessions: 2 },
          capabilities: { claude: true, iterm: true, gh: true, jira: false, docker: false, platform: 'darwin' },
        }}
        onSelectView={(v) => selectedViews.push(v)}
        onOpenClients={() => {
          openedClients += 1;
        }}
      />,
    );

    const bar = screen.getByTestId('app-status-bar');
    expect(bar.textContent).toContain('2 等我處理');
    expect(bar.textContent).toContain('1 執行中');
    expect(bar.textContent).toContain('4 已休眠');
    expect(screen.getByTestId('status-bar-usage').textContent).toContain('12.5K tok');
    expect(screen.getByTestId('status-bar-usage').textContent).toContain('$1.25');
    expect(screen.getByTestId('status-bar-clients').textContent).toContain('已授權裝置 (2)');

    fireEvent.click(screen.getByTestId('status-bar-usage'));
    expect(selectedViews).toEqual(['usage']);
    fireEvent.click(screen.getByTestId('status-bar-clients'));
    expect(openedClients).toBe(1);
  });

  it('lists authorized origins, sessions, and passkeys in AuthorizedClientsDialog and supports revocation', async () => {
    const originsSpy = vi.spyOn(api, 'authOrigins').mockResolvedValue({
      approved: [
        { origin: 'https://yongjhih.github.io', approvedAt: '2027-01-02T01:00:00Z', approvedBy: 'local-web' },
      ],
      pending: [],
      passkeys: [
        { credentialId: 'cred-abc123456789', origin: 'https://yongjhih.github.io', signCount: 3, label: 'Touch ID', createdAt: '2027-01-02T01:00:00Z' },
      ],
      sessions: [
        {
          id: 'sess-tok-1',
          origin: 'https://yongjhih.github.io',
          credentialId: 'cred-abc123456789',
          label: 'Touch ID',
          userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0.0.0 Safari/537.36',
          createdAt: '2027-01-02T01:00:00Z',
          lastUsedAt: '2027-01-02T01:10:00Z',
          expiresAt: '2027-01-02T13:00:00Z',
        },
      ],
      cooldowns: [],
      events: [
        {
          id: 'ev-1',
          type: 'origin_requested',
          origin: 'https://yongjhih.github.io',
          userAgent: 'Mozilla/5.0 Chrome/131.0.0.0',
          detail: '',
          code: '123456',
          at: '2027-01-02T01:00:00Z',
        },
      ],
    });
    const revokeSessSpy = vi.spyOn(api, 'revokeClientSession').mockResolvedValue({ ok: true });
    const revokeOriginSpy = vi.spyOn(api, 'revokeOrigin').mockResolvedValue({ ok: true });

    render(<AuthorizedClientsDialog open={true} locale="zh-TW" onOpenChange={() => {}} />);

    await waitFor(() => {
      expect(screen.getByTestId('authorized-origin-https://yongjhih.github.io')).toBeTruthy();
      expect(screen.getByTestId('authorized-session-sess-tok-1')).toBeTruthy();
      expect(screen.getByTestId('authorized-passkey-cred-abc123456789')).toBeTruthy();
      expect(screen.getByTestId('auth-request-log')).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId('revoke-session-sess-tok-1'));
    await waitFor(() => expect(revokeSessSpy).toHaveBeenCalledWith('sess-tok-1'));

    // Pick 'forever' block duration before revoking origin!
    fireEvent.change(screen.getByTestId('revoke-cooldown-select'), {
      target: { value: 'forever' },
    });
    fireEvent.click(screen.getByTestId('revoke-origin-https://yongjhih.github.io'));
    await waitFor(() =>
      expect(revokeOriginSpy).toHaveBeenCalledWith('https://yongjhih.github.io', {
        forever: true,
      }),
    );

    originsSpy.mockRestore();
    revokeSessSpy.mockRestore();
    revokeOriginSpy.mockRestore();
  });

  it('starts a new conversation directly inline in NewConversationPane without any modal dialog', async () => {
    const createSpy = vi.spyOn(api, 'createSession').mockResolvedValue({
      ok: true,
      mode: 'headless',
      sessionId: 'agy:new-inline-123',
      adapterId: 'agy',
      projectPath: '/tmp/demo',
      projectName: 'demo',
      launchedIn: 'headless',
      command: 'agy -p "Hi"',
      error: null,
    });
    const startedIds: Array<string | null> = [];

    render(
      <NewConversationPane
        preset={{ projectPath: '/tmp/demo', adapterId: 'agy' }}
        projects={[
          {
            id: '/tmp/demo',
            name: 'demo',
            path: '/tmp/demo',
            sessions: [],
            todos: [],
            unreadCount: 0,
            waitingCount: 0,
            runningCount: 0,
            lastActivityAt: '2027-01-02T00:00:00Z',
          },
        ]}
        locale="zh-TW"
        sidebarOpen={true}
        onToggleSidebar={() => {}}
        onBack={() => {}}
        onForward={() => {}}
        onSessionStarted={(sid) => startedIds.push(sid)}
      />,
    );

    expect(screen.getByTestId('new-conversation-pane')).toBeTruthy();
    const ta = screen.getByPlaceholderText(/輸入訊息回覆/) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: 'Hello inline thread' } });
    fireEvent.keyDown(ta, { key: 'Enter' });

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith({
        projectPath: '/tmp/demo',
        adapterId: 'agy',
        prompt: 'Hello inline thread',
        mode: 'headless',
        model: undefined,
        permissionMode: 'default',
      });
      expect(startedIds).toEqual(['agy:new-inline-123']);
    });

    createSpy.mockRestore();
  });

  it('exposes Model and Permission controls right next to composer, and respects Settings defaults for global vs project new chats', async () => {
    const controls: Array<Record<string, unknown>> = [];
    const sess: SessionDetail = {
      id: 'agy:ctrl-test',
      adapterId: 'agy',
      projectId: '/tmp/proj',
      projectPath: '/tmp/proj',
      projectName: 'proj',
      gitBranch: 'main',
      title: 'Controls near composer',
      defaultTitle: 'Controls near composer',
      isRenamed: false,
      lastPreview: 'hi',
      startedAt: '2027-01-02T00:00:00Z',
      lastActivityAt: '2027-01-02T01:00:00Z',
      model: 'Gemini Neon (High)',
      permissionMode: 'default',
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
      attention: 'idle',
      attentionAuto: 'idle',
      attentionOverridden: false,
      attentionReason: 'idle',
      pendingPrompt: null,
      unread: false,
      hibernated: null,
      pinned: false,
      snoozed: false,
      snoozedUntil: null,
      runtimeKind: 'ended',
      runtime: null,
      hasDraft: false,
      pendingQueueCount: 0,
      billing: { mode: 'subscription', provider: 'google-antigravity' },
      draft: '',
      draftQuoteId: null,
      pinnedMessageIds: [],
      queue: [],
      timeline: [],
      messages: [],
    };

    const { unmount } = render(
      <ConversationPane
        session={sess}
        loading={false}
        locale="zh-TW"
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onBack={() => {}}
        onForward={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={async () => {}}
        onControlSession={async (_id, act) => {
          controls.push(act);
        }}
      />,
    );

    fireEvent.change(screen.getByTestId('composer-model-select'), {
      target: { value: 'Claude Opus 5.5 (High)' },
    });
    fireEvent.change(screen.getByTestId('composer-permission-select'), {
      target: { value: 'plan' },
    });
    expect(controls).toEqual([
      { type: 'switch_model', model: 'Claude Opus 5.5 (High)' },
      { type: 'switch_mode', mode: 'plan' },
    ]);
    unmount();

    // Global new chat respects Settings (fixed workdir + defaultAdapter + defaultModel + defaultPermissionMode)
    const savedSettings = {
      locale: 'zh-TW' as const,
      theme: 'dark' as const,
      defaultAdapter: 'claude-code' as const,
      defaultWorkdirMode: 'fixed' as const,
      defaultWorkdirPath: '/Users/dev/fixed-repo',
      lastUsedWorkdir: '/Users/dev/last-repo',
      defaultModel: 'claude-opus-4-5',
      defaultPermissionMode: 'acceptEdits',
    };
    const { unmount: unmountNew } = render(
      <NewConversationPane
        preset={{ source: 'global' }}
        settings={savedSettings}
        projects={[
          {
            id: '/Users/dev/fixed-repo',
            name: 'fixed-repo',
            path: '/Users/dev/fixed-repo',
            sessions: [],
            todos: [],
            unreadCount: 0,
            waitingCount: 0,
            runningCount: 0,
            lastActivityAt: '2027-01-02T00:00:00Z',
          },
        ]}
        locale="zh-TW"
        sidebarOpen={true}
        onToggleSidebar={() => {}}
        onBack={() => {}}
        onForward={() => {}}
        onSessionStarted={() => {}}
      />,
    );

    expect((screen.getByTestId('new-chat-project-select') as HTMLSelectElement).value).toBe('/Users/dev/fixed-repo');
    expect((screen.getByTestId('new-chat-adapter-select') as HTMLSelectElement).value).toBe('claude-code');
    expect((screen.getByTestId('composer-model-select') as HTMLSelectElement).value).toBe('claude-opus-4-5');
    expect((screen.getByTestId('composer-permission-select') as HTMLSelectElement).value).toBe('acceptEdits');
    unmountNew();

    // SettingsDialog persists updated defaults cleanly
    const updates: Array<Record<string, unknown>> = [];
    render(
      <SettingsDialog
        open={true}
        settings={savedSettings}
        projects={[]}
        locale="zh-TW"
        dark={true}
        isRemote={false}
        onOpenChange={() => {}}
        onUpdateSettings={async (patch) => {
          updates.push(patch);
        }}
        onToggleLocale={() => {}}
        onToggleTheme={() => {}}
        onOpenClients={() => {}}
      />,
    );
    fireEvent.click(screen.getByTestId('settings-adapter-agy'));
    fireEvent.click(screen.getByTestId('settings-workdir-last-used'));
    fireEvent.click(screen.getByTestId('settings-save-btn'));
    await waitFor(() =>
      expect(updates[0]).toMatchObject({
        defaultAdapter: 'agy',
        defaultWorkdirMode: 'last_used',
      }),
    );
  });

  it('displays anti-spam cooldown countdown on RemoteConnectGate after revocation and auto-retries when cooldown ends', async () => {
    let callCount = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/auth/origin-request')) {
        callCount += 1;
        if (callCount === 1) {
          return new Response(
            JSON.stringify({
              status: 'cooldown',
              retryAfterSec: 1,
              cooldownUntil: new Date(Date.now() + 1000).toISOString(),
            }),
            { status: 429, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            status: 'pending',
            code: '654321',
            authorizeUrl: 'http://127.0.0.1:3847/authorize?origin=test&code=654321',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ status: 'pending', code: '654321' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      render(<RemoteConnectGate locale="zh-TW" revoked={true} onConnected={() => {}} />);

      await waitFor(() => {
        expect(screen.getByTestId('remote-cooldown-card')).toBeTruthy();
        expect(screen.getByTestId('remote-cooldown-seconds').textContent).toBe('1s');
      });

      // After 1s cooldown ticks to 0, RemoteConnectGate automatically re-requests authorization once!
      await waitFor(
        () => {
          expect(screen.getByText('654321')).toBeTruthy();
        },
        { timeout: 3000 },
      );
      expect(callCount).toBe(2);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('shows optimistic outbound bubble immediately while sending and handles drag-and-drop files via DataTransfer.items', async () => {
    let resolveSend!: () => void;
    const sendPromise = new Promise<void>((r) => {
      resolveSend = r;
    });
    const uploadSpy = vi.spyOn(api, 'uploadFile').mockResolvedValue({
      upload: {
        id: 'up-dnd-1',
        filename: 'diagram.png',
        mimeType: 'image/png',
        size: 128,
        localPath: '/tmp/diagram.png',
        url: '/api/uploads/up-dnd-1/diagram.png',
        isImage: true,
      },
    });

    const sess: SessionDetail = {
      id: 'sess-opt-dnd',
      adapterId: 'agy',
      projectId: '/tmp/proj',
      projectPath: '/tmp/proj',
      projectName: 'proj',
      gitBranch: 'main',
      title: 'Optimistic & DnD test',
      defaultTitle: 'Optimistic & DnD test',
      isRenamed: false,
      lastPreview: 'hi',
      startedAt: '2027-01-02T00:00:00Z',
      lastActivityAt: '2027-01-02T01:00:00Z',
      model: 'Gemini Neon (High)',
      permissionMode: 'default',
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
      attention: 'idle',
      attentionAuto: 'idle',
      attentionOverridden: false,
      attentionReason: 'idle',
      pendingPrompt: null,
      unread: false,
      hibernated: null,
      pinned: false,
      snoozed: false,
      snoozedUntil: null,
      runtimeKind: 'ended',
      runtime: null,
      hasDraft: false,
      pendingQueueCount: 0,
      billing: { mode: 'subscription', provider: 'google-antigravity' },
      draft: '',
      draftQuoteId: null,
      pinnedMessageIds: [],
      queue: [],
      timeline: [],
      messages: [],
    };

    render(
      <ConversationPane
        session={sess}
        loading={false}
        locale="zh-TW"
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onBack={() => {}}
        onForward={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={() => sendPromise}
        onControlSession={async () => {}}
      />,
    );

    // 1. Drag-and-drop file via DataTransfer.items (even when dt.files is empty!)
    const fakeFile = new File(['pngbytes'], 'diagram.png', { type: 'image/png' });
    fireEvent.drop(screen.getByTestId('conversation-body'), {
      dataTransfer: {
        types: ['Files'],
        files: [],
        items: [{ kind: 'file', getAsFile: () => fakeFile }],
      },
    });
    await waitFor(() => expect(uploadSpy).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByText('diagram.png')).toBeTruthy());

    // 2. Hit Enter -> optimistic bubble MUST appear IMMEDIATELY before onSendMessage resolves!
    const ta = screen.getByPlaceholderText(/輸入訊息回覆/) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: 'Check this diagram!' } });
    fireEvent.keyDown(ta, { key: 'Enter' });

    await waitFor(() => {
      expect(screen.getByText('Check this diagram!')).toBeTruthy();
      expect(screen.getByText('送出中')).toBeTruthy();
    });

    resolveSend();
    await waitFor(() => expect(screen.queryByText('送出中')).toBeNull());
    uploadSpy.mockRestore();
  });

  it('supports zh-TW, en, ja, and ko i18n locales and configurable Shift+Enter send shortcut', async () => {
    expect(getMessages('ja').settingsTitle).toBe('環境設定');
    expect(getMessages('ja').send).toBe('送信');
    expect(getMessages('ko').settingsTitle).toBe('환경설정');
    expect(getMessages('ko').send).toBe('전송');

    // SettingsDialog lets user pick ja/ko and Shift+Enter send shortcut
    const updates: Array<Record<string, unknown>> = [];
    const { unmount } = render(
      <SettingsDialog
        open={true}
        settings={{
          locale: 'zh-TW',
          theme: 'dark',
          defaultAdapter: 'agy',
          defaultWorkdirMode: 'last_used',
          defaultWorkdirPath: '',
          lastUsedWorkdir: '',
          defaultModel: '',
          defaultPermissionMode: 'default',
          sendShortcut: 'enter',
        }}
        projects={[]}
        locale="zh-TW"
        dark={true}
        isRemote={false}
        onOpenChange={() => {}}
        onUpdateSettings={async (patch) => {
          updates.push(patch);
        }}
        onToggleTheme={() => {}}
        onOpenClients={() => {}}
      />,
    );
    fireEvent.click(screen.getByTestId('settings-locale-ko'));
    fireEvent.click(screen.getByTestId('settings-send-shift-enter'));
    fireEvent.click(screen.getByTestId('settings-save-btn'));
    await waitFor(() =>
      expect(updates[0]).toMatchObject({
        locale: 'ko',
        sendShortcut: 'shift_enter',
      }),
    );
    unmount();

    // ConversationPane with sendShortcut='shift_enter' does NOT send on plain Enter, DOES send on Shift+Enter!
    const sent: string[] = [];
    const sess: SessionDetail = {
      id: 'sess-shift-enter',
      adapterId: 'agy',
      projectId: '/tmp/proj',
      projectPath: '/tmp/proj',
      projectName: 'proj',
      gitBranch: 'main',
      title: 'Shift+Enter test',
      defaultTitle: 'Shift+Enter test',
      isRenamed: false,
      lastPreview: 'hi',
      startedAt: '2027-01-02T00:00:00Z',
      lastActivityAt: '2027-01-02T01:00:00Z',
      model: 'Gemini Neon (High)',
      permissionMode: 'default',
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
      attention: 'idle',
      attentionAuto: 'idle',
      attentionOverridden: false,
      attentionReason: 'idle',
      pendingPrompt: null,
      unread: false,
      hibernated: null,
      pinned: false,
      snoozed: false,
      snoozedUntil: null,
      runtimeKind: 'ended',
      runtime: null,
      hasDraft: false,
      pendingQueueCount: 0,
      billing: { mode: 'subscription', provider: 'google-antigravity' },
      draft: '',
      draftQuoteId: null,
      pinnedMessageIds: [],
      queue: [],
      timeline: [],
      messages: [],
    };
    render(
      <ConversationPane
        session={sess}
        loading={false}
        locale="ja"
        sendShortcut="shift_enter"
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onBack={() => {}}
        onForward={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={async (_id, p) => {
          sent.push(p.text);
        }}
        onControlSession={async () => {}}
      />,
    );

    const ta = screen.getByPlaceholderText(/Shift\+Enter で送信/) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: 'Line 1' } });
    // Plain Enter MUST NOT send when sendShortcut === 'shift_enter'
    fireEvent.keyDown(ta, { key: 'Enter', shiftKey: false });
    expect(sent).toEqual([]);
    // Shift+Enter MUST send immediately!
    fireEvent.keyDown(ta, { key: 'Enter', shiftKey: true });
    await waitFor(() => expect(sent).toEqual(['Line 1']));
  });

  it('uses MoreHorizontal overflow icon and keeps drag-and-drop upload working while dropdown menu is open', async () => {
    const uploadSpy = vi.spyOn(api, 'uploadFile').mockResolvedValue({
      upload: {
        id: 'up-dnd-menu',
        filename: 'shot.png',
        mimeType: 'image/png',
        size: 4,
        localPath: '/tmp/.ai-chat/uploads/up-dnd-menu-shot.png',
        url: '/api/uploads/up-dnd-menu/shot.png',
        isImage: true,
      },
    });
    const sess: SessionDetail = {
      id: 'agy:dnd-menu',
      adapterId: 'agy',
      projectId: '/tmp/proj',
      projectPath: '/tmp/proj',
      projectName: 'proj',
      gitBranch: 'main',
      title: 'DND with open menu',
      defaultTitle: 'DND with open menu',
      isRenamed: false,
      lastPreview: 'hi',
      startedAt: '2027-01-02T00:00:00Z',
      lastActivityAt: '2027-01-02T01:00:00Z',
      model: 'Gemini Neon (High)',
      permissionMode: 'default',
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
      attention: 'idle',
      attentionAuto: 'idle',
      attentionOverridden: false,
      attentionReason: 'idle',
      pendingPrompt: null,
      unread: false,
      hibernated: null,
      pinned: false,
      snoozed: false,
      snoozedUntil: null,
      runtimeKind: 'background',
      runtime: null,
      hasDraft: false,
      pendingQueueCount: 0,
      billing: { mode: 'subscription', provider: 'google-antigravity' },
      draft: '',
      draftQuoteId: null,
      pinnedMessageIds: [],
      queue: [],
      timeline: [],
      messages: [],
    };

    render(
      <ConversationPane
        session={sess}
        loading={false}
        locale="zh-TW"
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onBack={() => {}}
        onForward={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={async () => {}}
        onControlSession={async () => {}}
      />,
    );

    const moreBtn = screen.getByTestId('session-more-actions-btn');
    expect(moreBtn).toBeTruthy();

    // Open the overflow dropdown menu (modal={false} MUST NOT lock body pointer-events!)
    fireEvent.pointerDown(moreBtn);
    fireEvent.click(moreBtn);
    expect(document.body.style.pointerEvents).not.toBe('none');

    // Dropping a file on window while dropdown is open still uploads cleanly!
    const file = new File(['data'], 'shot.png', { type: 'image/png' });
    const dropEvent = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(dropEvent, 'dataTransfer', {
      value: { types: ['Files'], files: [file], items: [{ kind: 'file', getAsFile: () => file }] },
    });
    window.dispatchEvent(dropEvent);

    await waitFor(() => expect(uploadSpy).toHaveBeenCalledTimes(1));
    expect(uploadSpy.mock.calls[0][0].filename).toBe('shot.png');
    uploadSpy.mockRestore();
  });

  it('persists draft attachments across refresh and hides stale read_by_ai queue bubbles after AI replies or batched transcript match', async () => {
    const patchSpy = vi.spyOn(api, 'patchSession').mockResolvedValue({ sessionId: 'agy:draft-att', meta: {} });
    const uploadSpy = vi.spyOn(api, 'uploadFile').mockResolvedValue({
      upload: {
        id: 'att-persist-1',
        filename: 'spec.png',
        mimeType: 'image/png',
        size: 1024,
        localPath: '/tmp/uploads/att-persist-1-spec.png',
        url: '/api/uploads/att-persist-1/spec.png',
        isImage: true,
      },
    });

    const baseSess: SessionDetail = {
      id: 'agy:draft-att',
      adapterId: 'agy',
      projectId: '/tmp/proj',
      projectPath: '/tmp/proj',
      projectName: 'proj',
      gitBranch: 'main',
      title: 'Draft attachments & stale queue test',
      defaultTitle: 'Draft attachments & stale queue test',
      isRenamed: false,
      lastPreview: 'Done',
      startedAt: '2027-01-02T03:00:00Z',
      lastActivityAt: '2027-01-02T03:05:00Z',
      model: 'Gemini Neon (High)',
      permissionMode: 'default',
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
      attention: 'idle',
      attentionAuto: 'idle',
      attentionOverridden: false,
      attentionReason: 'idle',
      pendingPrompt: null,
      unread: false,
      hibernated: null,
      pinned: false,
      snoozed: false,
      snoozedUntil: null,
      runtimeKind: 'ended',
      runtime: null,
      hasDraft: true,
      pendingQueueCount: 0,
      billing: { mode: 'subscription', provider: 'google-antigravity' },
      draft: 'Check attached image',
      draftQuoteId: null,
      draftAttachments: [
        {
          id: 'att-saved-0',
          filename: 'reloaded-diagram.png',
          mimeType: 'image/png',
          size: 512,
          localPath: '/tmp/uploads/att-saved-0-reloaded-diagram.png',
          url: '/api/uploads/att-saved-0/reloaded-diagram.png',
          isImage: true,
        },
      ],
      pinnedMessageIds: [],
      timeline: [],
      messages: [
        {
          id: 'u-batch',
          parentId: null,
          role: 'user',
          side: 'right',
          timestamp: '2027-01-02T03:02:00Z',
          text: 'First batched prompt\nSecond batched prompt',
          blocks: [{ type: 'text', text: 'First batched prompt\nSecond batched prompt' }],
        },
        {
          id: 'a-reply',
          parentId: 'u-batch',
          role: 'assistant',
          side: 'left',
          timestamp: '2027-01-02T03:03:00Z',
          text: 'Both handled!',
          blocks: [{ type: 'text', text: 'Both handled!' }],
        },
      ],
      queue: [
        {
          id: 'q-stale-read',
          sessionId: 'agy:draft-att',
          text: 'First batched prompt',
          quoteId: null,
          kind: 'reply',
          payload: null,
          delivery: 'read_by_ai',
          error: null,
          createdAt: '2027-01-02T03:01:55Z',
          updatedAt: '2027-01-02T03:01:58Z',
        },
      ],
    };

    render(
      <ConversationPane
        session={baseSess}
        loading={false}
        locale="zh-TW"
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onBack={() => {}}
        onForward={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={async () => {}}
        onControlSession={async () => {}}
      />,
    );

    // 1. Persisted draft attachment is hydrated immediately after refresh!
    expect(screen.getByText('reloaded-diagram.png')).toBeTruthy();

    // 2. Stale read_by_ai bubble is hidden because it's already in the transcript AND AI replied after it!
    expect(screen.queryByTestId('queue-item-q-stale-read')).toBeNull();

    // 3. Uploading another file persists the updated draftAttachments array to server & localStorage
    const file = new File(['img'], 'spec.png', { type: 'image/png' });
    const dropEvent = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(dropEvent, 'dataTransfer', {
      value: { types: ['Files'], files: [file], items: [{ kind: 'file', getAsFile: () => file }] },
    });
    window.dispatchEvent(dropEvent);

    await waitFor(() => expect(screen.getByText('spec.png')).toBeTruthy());
    expect(patchSpy).toHaveBeenCalledWith(
      'agy:draft-att',
      expect.objectContaining({
        draftAttachments: expect.arrayContaining([
          expect.objectContaining({ id: 'att-saved-0' }),
          expect.objectContaining({ id: 'att-persist-1' }),
        ]),
      }),
    );

    window.localStorage.removeItem('ai-chat:draft-attachments:agy:draft-att');
    patchSpy.mockRestore();
    uploadSpy.mockRestore();
  });

  it('supports per-conversation Messenger chat themes and default chat theme selection in Settings', async () => {
    const patches: Array<Record<string, unknown>> = [];
    const sess: SessionDetail = {
      id: 'agy:theme-demo',
      adapterId: 'agy',
      projectId: '/tmp/proj',
      projectPath: '/tmp/proj',
      projectName: 'proj',
      gitBranch: 'main',
      title: 'Theme picker test',
      defaultTitle: 'Theme picker test',
      isRenamed: false,
      lastPreview: 'hi',
      startedAt: '2027-01-02T03:00:00Z',
      lastActivityAt: '2027-01-02T03:05:00Z',
      model: 'Gemini Neon (High)',
      permissionMode: 'default',
      chatTheme: null,
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
      attention: 'idle',
      attentionAuto: 'idle',
      attentionOverridden: false,
      attentionReason: 'idle',
      pendingPrompt: null,
      unread: false,
      hibernated: null,
      pinned: false,
      snoozed: false,
      snoozedUntil: null,
      runtimeKind: 'ended',
      runtime: null,
      hasDraft: false,
      pendingQueueCount: 0,
      billing: { mode: 'subscription', provider: 'google-antigravity' },
      draft: '',
      draftQuoteId: null,
      pinnedMessageIds: [],
      queue: [],
      timeline: [],
      messages: [],
    };

    // 1. Inherits defaultChatTheme ('ocean') when session.chatTheme is null
    const { rerender, unmount } = render(
      <ConversationPane
        session={sess}
        loading={false}
        locale="zh-TW"
        defaultChatTheme="ocean"
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onBack={() => {}}
        onForward={() => {}}
        onPatchSession={async (_id, p) => {
          patches.push(p);
        }}
        onSendMessage={async () => {}}
        onControlSession={async () => {}}
      />,
    );

    expect(screen.getByTestId('conversation-pane').getAttribute('data-chat-theme')).toBe('ocean');

    // Open per-conversation swatch picker & choose 'sunset'
    fireEvent.keyDown(screen.getByTestId('chat-theme-trigger'), { key: 'Enter' });
    await waitFor(() => expect(screen.getByTestId('chat-theme-option-sunset')).toBeTruthy());
    fireEvent.click(screen.getByTestId('chat-theme-option-sunset'));
    expect(patches[0]).toEqual({ chatTheme: 'sunset' });

    // 2. When session.chatTheme is overridden ('sunset'), pane uses 'sunset' and offers "Use default" reset
    rerender(
      <ConversationPane
        session={{ ...sess, chatTheme: 'sunset' }}
        loading={false}
        locale="zh-TW"
        defaultChatTheme="ocean"
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onBack={() => {}}
        onForward={() => {}}
        onPatchSession={async (_id, p) => {
          patches.push(p);
        }}
        onSendMessage={async () => {}}
        onControlSession={async () => {}}
      />,
    );
    expect(screen.getByTestId('conversation-pane').getAttribute('data-chat-theme')).toBe('sunset');
    await waitFor(() => expect(screen.getByTestId('chat-theme-use-default')).toBeTruthy());
    fireEvent.click(screen.getByTestId('chat-theme-use-default'));
    expect(patches[1]).toEqual({ chatTheme: null });
    unmount();

    // 3. SettingsDialog lets user pick and save defaultChatTheme ('lavender')
    const savedSettings: Array<Record<string, unknown>> = [];
    render(
      <SettingsDialog
        open={true}
        settings={{
          locale: 'zh-TW',
          theme: 'dark',
          defaultAdapter: 'agy',
          defaultWorkdirMode: 'last_used',
          defaultWorkdirPath: '',
          lastUsedWorkdir: '',
          defaultModel: '',
          defaultPermissionMode: 'default',
          sendShortcut: 'enter',
          defaultChatTheme: 'classic',
        }}
        projects={[]}
        locale="zh-TW"
        dark={true}
        isRemote={false}
        onOpenChange={() => {}}
        onUpdateSettings={async (patch) => {
          savedSettings.push(patch);
        }}
        onToggleTheme={() => {}}
        onOpenClients={() => {}}
      />,
    );
    fireEvent.click(screen.getByTestId('settings-chat-theme-lavender'));
    fireEvent.click(screen.getByTestId('settings-save-btn'));
    await waitFor(() => expect(savedSettings[0]).toMatchObject({ defaultChatTheme: 'lavender' }));
  });

  it('auto-scans LAN ai-chat servers when localhost is offline and lets phones connect in one tap', async () => {
    expect(normalizeServerUrl('192.168.1.42')).toBe('http://192.168.1.42:3847');
    expect(normalizeServerUrl('MacBook.local:3900')).toBe('http://macbook.local:3900');
    expect(normalizeServerUrl('https://mac.tail123.ts.net/')).toBe('https://mac.tail123.ts.net');
    expect(isDirectLocalOrLanHostname('192.168.1.42')).toBe(true);
    expect(isDirectLocalOrLanHostname('MacBook.local')).toBe(true);
    expect(isDirectLocalOrLanHostname('yongjhih.github.io')).toBe(false);

    // 1. Unit test scanLanServers directly on a bounded subnet slice
    const scanRes = await scanLanServers({
      subnetPrefix: '192.168.1.',
      port: 3847,
      octets: [40, 41, 42],
      pageProtocol: 'http:',
      timeoutMs: 300,
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === 'http://192.168.1.42:3847/api/discover') {
          return new Response(
            JSON.stringify({
              ok: true,
              service: 'ai-chat',
              version: '0.1.0',
              hostname: 'MacBook-Pro.local',
              port: 3847,
              lanBound: true,
              lanUrls: ['http://192.168.1.42:3847'],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        throw new Error('ECONNREFUSED');
      }) as typeof fetch,
    });
    expect(scanRes.found).toHaveLength(1);
    expect(scanRes.found[0]).toMatchObject({
      url: 'http://192.168.1.42:3847',
      hostname: 'MacBook-Pro.local',
      kind: 'lan',
    });

    // 2. Integration test: RemoteConnectGate auto-scans LAN when 127.0.0.1 is offline (phone scenario)
    window.localStorage.removeItem('ai-chat:server-url');
    const origFetch = globalThis.fetch;
    const requestedOrigins: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'http://192.168.1.42:3847/api/discover') {
        return new Response(
          JSON.stringify({
            ok: true,
            service: 'ai-chat',
            version: '0.1.0',
            hostname: 'Studio-Mac.local',
            port: 3847,
            lanBound: true,
            lanUrls: ['http://192.168.1.42:3847'],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === 'http://192.168.1.42:3847/api/auth/origin-request') {
        requestedOrigins.push(url);
        return new Response(
          JSON.stringify({
            status: 'pending',
            code: '246810',
            authorizeUrl: 'http://192.168.1.42:3847/authorize?code=246810',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error('offline');
    }) as typeof fetch;

    try {
      render(<RemoteConnectGate locale="zh-TW" onConnected={() => {}} />);

      // Wait for auto-scan to discover Studio-Mac.local on 192.168.1.42 and display it
      await waitFor(
        () => {
          expect(screen.getByTestId('lan-server-http://192.168.1.42:3847')).toBeTruthy();
          expect(screen.getByText('Studio-Mac.local')).toBeTruthy();
        },
        { timeout: 5000 },
      );

      // Single discovered LAN server auto-initiates connection & displays verification code!
      await waitFor(
        () => {
          expect(requestedOrigins).toContain('http://192.168.1.42:3847/api/auth/origin-request');
          expect(screen.getByText('246810')).toBeTruthy();
        },
        { timeout: 3000 },
      );
    } finally {
      globalThis.fetch = origFetch;
      window.localStorage.removeItem('ai-chat:server-url');
    }
  });

  it('quotes attached files, PRs, issues, repos, links, and pinned messages from inspector into the composer', async () => {
    const sess: SessionDetail = {
      id: 'sess-quote-res',
      adapterId: 'agy',
      projectId: '/tmp/proj',
      projectPath: '/tmp/proj',
      projectName: 'proj',
      gitBranch: 'main',
      title: 'Resource quoting test',
      defaultTitle: 'Resource quoting test',
      isRenamed: false,
      lastPreview: 'Check attachments',
      startedAt: '2027-01-02T00:00:00Z',
      lastActivityAt: '2027-01-02T01:00:00Z',
      model: 'claude-sonnet-4-6',
      permissionMode: 'default',
      usage: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0.01 },
      attention: 'idle',
      attentionAuto: 'idle',
      attentionOverridden: false,
      attentionReason: 'idle',
      pendingPrompt: null,
      unread: false,
      hibernated: null,
      pinned: false,
      snoozed: false,
      snoozedUntil: null,
      runtimeKind: 'ended',
      runtime: null,
      hasDraft: false,
      pendingQueueCount: 0,
      billing: { mode: 'subscription', provider: 'anthropic' },
      draft: '',
      draftQuoteId: null,
      pinnedMessageIds: ['m-pin-1'],
      queue: [],
      timeline: [],
      resources: {
        attachments: [
          {
            path: '/Users/dev/.ai-chat/uploads/spec.md',
            name: 'spec.md',
            kind: 'file',
            source: 'attachment',
            previewUrl: null,
            timestamp: '2027-01-02T00:05:00Z',
          },
        ],
        prs: [
          {
            repo: 'yongjhih/ai-chat',
            number: 48,
            url: 'https://github.com/yongjhih/ai-chat/pull/48',
          },
        ],
        issues: [
          {
            kind: 'jira',
            key: 'PROJ-42',
            repo: null,
            number: null,
            url: 'https://jira.example.com/browse/PROJ-42',
          },
        ],
        repos: [
          {
            provider: 'github',
            repo: 'yongjhih/ai-chat',
            url: 'https://github.com/yongjhih/ai-chat',
            isProjectRepo: true,
          },
        ],
        links: [
          {
            url: 'https://docs.example.com/guide',
            host: 'docs.example.com',
          },
        ],
        totalCount: 5,
      },
      messages: [
        {
          id: 'm-pin-1',
          parentId: null,
          role: 'assistant',
          side: 'left',
          timestamp: '2027-01-02T00:05:00Z',
          text: 'Important architectural decision to keep in mind.',
          blocks: [{ type: 'text', text: 'Important architectural decision to keep in mind.' }],
        },
      ],
    };

    const ghPrSpy = vi.spyOn(api, 'githubPr').mockResolvedValue({ available: false, pr: null });
    try {
      render(
        <ConversationPane
          session={sess}
          loading={false}
          locale="zh-TW"
          sidebarOpen={true}
          highlightMessageId={null}
          onToggleSidebar={() => {}}
          onBack={() => {}}
          onForward={() => {}}
          onPatchSession={async () => {}}
          onSendMessage={async () => {}}
          onControlSession={async () => {}}
        />,
      );

      // Open right-side inspector
      const toggleBtn = screen.getByTestId('inspector-toggle-btn');
      fireEvent.click(toggleBtn);

      // Click Quote on attachment, PR, issue, repo, and external link
      fireEvent.click(screen.getByTestId('quote-attachment-btn-spec.md'));
      fireEvent.click(screen.getByTestId('quote-pr-btn-yongjhih/ai-chat#48'));
      fireEvent.click(screen.getByTestId('quote-issue-btn-PROJ-42'));
      fireEvent.click(screen.getByTestId('quote-repo-btn-yongjhih/ai-chat'));
      fireEvent.click(screen.getByTestId('quote-link-btn-0'));

      const composer = screen.getByRole('textbox') as HTMLTextAreaElement;
      expect(composer.value).toContain('`/Users/dev/.ai-chat/uploads/spec.md`');
      expect(composer.value).toContain('yongjhih/ai-chat#48 (https://github.com/yongjhih/ai-chat/pull/48)');
      expect(composer.value).toContain('PROJ-42 (https://jira.example.com/browse/PROJ-42)');
      expect(composer.value).toContain('yongjhih/ai-chat (https://github.com/yongjhih/ai-chat)');
      expect(composer.value).toContain('https://docs.example.com/guide');

      // Switch to Pinned tab in right-side inspector and click Quote to attach native quote-reply
      const pinnedTab = screen.getByRole('tab', { name: '釘選' });
      fireEvent.mouseDown(pinnedTab, { button: 0 });
      fireEvent.click(pinnedTab);
      await waitFor(() => expect(screen.getByTestId('quote-pinned-btn-m-pin-1')).toBeTruthy());
      fireEvent.click(screen.getByTestId('quote-pinned-btn-m-pin-1'));
      await waitFor(() => {
        expect(screen.getByText(/引用訊息/)).toBeTruthy();
      });
    } finally {
      ghPrSpy.mockRestore();
    }
  });

  it('shows Messenger preview shell, Wi-Fi/BT server list with auto-requested status, client device/IP, and LAN policy setting', async () => {
    // 1. RemoteConnectGate displays Messenger preview shell, auto-requested badge, policy badge & client device/IP
    window.localStorage.removeItem('ai-chat:server-url');
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'http://192.168.1.55:3847/api/discover') {
        return new Response(
          JSON.stringify({
            ok: true,
            service: 'ai-chat',
            version: '0.1.0',
            hostname: 'Office-Mac.local',
            port: 3847,
            lanBound: true,
            lanUrls: ['http://192.168.1.55:3847'],
            lanAccessPolicy: 'ask',
            clientInfo: { ip: '192.168.1.104', deviceName: 'iPhone · Safari', isLanClient: true },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === 'http://192.168.1.55:3847/api/auth/origin-request') {
        return new Response(
          JSON.stringify({
            status: 'pending',
            code: '778899',
            authorizeUrl: 'http://192.168.1.55:3847/authorize?code=778899',
            lanAccessPolicy: 'ask',
            clientInfo: { ip: '192.168.1.104', deviceName: 'iPhone · Safari', isLanClient: true },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error('offline');
    }) as typeof fetch;

    try {
      const { unmount } = render(<RemoteConnectGate locale="zh-TW" onConnected={() => {}} />);
      expect(screen.getByTestId('remote-messenger-shell')).toBeTruthy();

      await waitFor(
        () => {
          expect(screen.getByTestId('lan-server-http://192.168.1.55:3847')).toBeTruthy();
          expect(screen.getByTestId('lan-server-auto-requested-http://192.168.1.55:3847')).toBeTruthy();
          expect(screen.getByText('778899')).toBeTruthy();
          expect(screen.getByTestId('remote-device-identity').textContent).toContain('iPhone · Safari · 192.168.1.104');
        },
        { timeout: 5000 },
      );
      unmount();
    } finally {
      globalThis.fetch = origFetch;
      window.localStorage.removeItem('ai-chat:server-url');
    }

    // 2. LocalConsentDialog shows requesting client device name & IP
    const { unmount: unmountConsent } = render(
      <LocalConsentDialog
        request={{
          origin: 'https://yongjhih.github.io',
          code: '778899',
          deviceName: 'iPhone · Safari',
          clientIp: '192.168.1.104',
        }}
        locale="zh-TW"
        onResolved={() => {}}
      />,
    );
    expect(screen.getByTestId('local-consent-client-info').textContent).toContain('iPhone · Safari · 192.168.1.104');
    unmountConsent();

    // 3. SettingsDialog lets local owner toggle lanAccessPolicy between 'ask' and 'allow'
    const saved: Array<Record<string, unknown>> = [];
    render(
      <SettingsDialog
        open={true}
        settings={{
          locale: 'zh-TW',
          theme: 'dark',
          defaultAdapter: 'agy',
          defaultWorkdirMode: 'last_used',
          defaultWorkdirPath: '',
          lastUsedWorkdir: '',
          defaultModel: '',
          defaultPermissionMode: 'default',
          sendShortcut: 'enter',
          defaultChatTheme: 'classic',
          lanAccessPolicy: 'ask',
        }}
        projects={[]}
        locale="zh-TW"
        dark={true}
        isRemote={false}
        onOpenChange={() => {}}
        onUpdateSettings={async (patch) => {
          saved.push(patch);
        }}
        onToggleTheme={() => {}}
        onOpenClients={() => {}}
      />,
    );
    fireEvent.click(screen.getByTestId('settings-lan-policy-allow'));
    fireEvent.click(screen.getByTestId('settings-save-btn'));
    await waitFor(() => expect(saved[0]).toMatchObject({ lanAccessPolicy: 'allow' }));
  });

  it('omits redundant browser back/forward navigation arrows from ConversationPane and NewConversationPane headers', () => {
    const { unmount } = render(
      <ConversationPane
        session={null}
        loading={false}
        locale="zh-TW"
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={async () => {}}
        onControlSession={async () => {}}
      />,
    );
    expect(screen.queryByLabelText('上一頁')).toBeNull();
    expect(screen.queryByLabelText('下一頁')).toBeNull();
    unmount();

    render(
      <NewConversationPane
        preset={null}
        projects={[]}
        settings={{
          locale: 'zh-TW',
          theme: 'dark',
          defaultAdapter: 'agy',
          defaultWorkdirMode: 'last_used',
          defaultWorkdirPath: '',
          lastUsedWorkdir: '',
          defaultModel: '',
          defaultPermissionMode: 'default',
          sendShortcut: 'enter',
          defaultChatTheme: 'classic',
          lanAccessPolicy: 'ask',
        }}
        locale="zh-TW"
        sidebarOpen={true}
        onToggleSidebar={() => {}}
        onSessionStarted={() => {}}
      />,
    );
    expect(screen.queryByLabelText('上一頁')).toBeNull();
    expect(screen.queryByLabelText('下一頁')).toBeNull();
  });

  it('auto-grows InlineCodeComposer height up to configured maxHeightPx and lets Settings configure composerMaxHeight', async () => {
    const ref = { current: null as HTMLTextAreaElement | null };
    const { rerender, unmount } = render(
      <InlineCodeComposer
        textareaRef={ref}
        value="line 1"
        placeholder="Type..."
        maxHeightPx={180}
        onChange={() => {}}
        onPaste={() => {}}
        onKeyDown={() => {}}
      />,
    );

    const ta = screen.getByRole('textbox') as HTMLTextAreaElement;
    const wrap = screen.getByTestId('composer-auto-grow-wrap');
    expect(wrap.getAttribute('data-max-height')).toBe('180');

    // Simulate multi-line scrollHeight growth below maxHeight (120px < 180px)
    Object.defineProperty(ta, 'scrollHeight', { configurable: true, get: () => 120 });
    rerender(
      <InlineCodeComposer
        textareaRef={ref}
        value={'line 1\nline 2\nline 3\nline 4'}
        placeholder="Type..."
        maxHeightPx={180}
        onChange={() => {}}
        onPaste={() => {}}
        onKeyDown={() => {}}
      />,
    );
    expect(ta.style.height).toBe('120px');
    expect(ta.style.overflowY).toBe('hidden');

    // Simulate tall content exceeding maxHeight (360px > 180px) -> caps at 180px and enables scroll
    Object.defineProperty(ta, 'scrollHeight', { configurable: true, get: () => 360 });
    rerender(
      <InlineCodeComposer
        textareaRef={ref}
        value={'line 1\nline 2\nline 3\nline 4\nline 5\nline 6\nline 7\nline 8\nline 9\nline 10'}
        placeholder="Type..."
        maxHeightPx={180}
        onChange={() => {}}
        onPaste={() => {}}
        onKeyDown={() => {}}
      />,
    );
    expect(ta.style.height).toBe('180px');
    expect(ta.style.overflowY).toBe('auto');
    unmount();

    // SettingsDialog lets user pick & save composerMaxHeight (340px)
    const saved: Array<Record<string, unknown>> = [];
    render(
      <SettingsDialog
        open={true}
        settings={{
          locale: 'zh-TW',
          theme: 'dark',
          defaultAdapter: 'agy',
          defaultWorkdirMode: 'last_used',
          defaultWorkdirPath: '',
          lastUsedWorkdir: '',
          defaultModel: '',
          defaultPermissionMode: 'default',
          sendShortcut: 'enter',
          defaultChatTheme: 'classic',
          lanAccessPolicy: 'ask',
          composerMaxHeight: 220,
        }}
        projects={[]}
        locale="zh-TW"
        dark={true}
        isRemote={false}
        onOpenChange={() => {}}
        onUpdateSettings={async (patch) => {
          saved.push(patch);
        }}
        onToggleTheme={() => {}}
        onOpenClients={() => {}}
      />,
    );
    fireEvent.click(screen.getByTestId('settings-composer-max-height-340'));
    fireEvent.click(screen.getByTestId('settings-save-btn'));
    await waitFor(() => expect(saved[0]).toMatchObject({ composerMaxHeight: 340 }));
  });

  it('marks an unread conversation as read when typing/editing in composer or sending a new message', async () => {
    const patches: Array<Record<string, unknown>> = [];
    const sent: Array<{ text: string }> = [];
    const makeUnreadSession = (id: string, draft = ''): SessionDetail => ({
      id,
      adapterId: 'agy',
      projectId: '/tmp/proj',
      projectPath: '/tmp/proj',
      projectName: 'proj',
      gitBranch: 'main',
      title: 'Unread typing & send test',
      defaultTitle: 'Unread typing & send test',
      isRenamed: false,
      lastPreview: 'AI replied',
      startedAt: '2027-01-02T00:00:00Z',
      lastActivityAt: '2027-01-02T01:00:00Z',
      model: 'claude-sonnet-4-6',
      permissionMode: 'default',
      usage: { inputTokens: 10, outputTokens: 10, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
      attention: 'idle',
      attentionAuto: 'idle',
      attentionOverridden: false,
      attentionReason: 'idle',
      pendingPrompt: null,
      unread: true,
      hibernated: null,
      pinned: false,
      snoozed: false,
      snoozedUntil: null,
      runtimeKind: 'ended',
      runtime: null,
      hasDraft: Boolean(draft),
      pendingQueueCount: 0,
      billing: { mode: 'subscription', provider: 'anthropic' },
      draft,
      draftQuoteId: null,
      pinnedMessageIds: [],
      queue: [],
      timeline: [],
      messages: [],
    });

    // 1. Typing / editing in composer marks unread session read immediately (without clicking body)
    const { unmount } = render(
      <ConversationPane
        session={makeUnreadSession('sess-unread-type')}
        loading={false}
        locale="zh-TW"
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onPatchSession={async (_id, p) => {
          patches.push(p);
        }}
        onSendMessage={async (_id, payload) => {
          sent.push({ text: payload.text });
        }}
        onControlSession={async () => {}}
      />,
    );
    const ta1 = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(ta1, { target: { value: 'hello there' } });
    expect(patches).toContainEqual({ unread: false });
    unmount();

    // 2. Submitting an existing draft (Enter) while session became unread marks it read immediately
    patches.length = 0;
    render(
      <ConversationPane
        session={makeUnreadSession('sess-unread-send', 'ship it')}
        loading={false}
        locale="zh-TW"
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onPatchSession={async (_id, p) => {
          patches.push(p);
        }}
        onSendMessage={async (_id, payload) => {
          sent.push({ text: payload.text });
        }}
        onControlSession={async () => {}}
      />,
    );
    const ta2 = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.keyDown(ta2, { key: 'Enter' });
    await waitFor(() => {
      expect(patches).toContainEqual({ unread: false });
      expect(sent[0]).toEqual({ text: 'ship it' });
    });
  });

  it('closes SettingsDialog on Save and auto-scans 192.168.86.x when subnetPrefix is empty', async () => {
    const openStates: boolean[] = [];
    const { unmount } = render(
      <SettingsDialog
        open={true}
        settings={{
          locale: 'zh-TW',
          theme: 'dark',
          defaultAdapter: 'agy',
          defaultWorkdirMode: 'last_used',
          defaultWorkdirPath: '',
          lastUsedWorkdir: '',
          defaultModel: '',
          defaultPermissionMode: 'default',
          sendShortcut: 'enter',
          defaultChatTheme: 'classic',
          lanAccessPolicy: 'ask',
          composerMaxHeight: 220,
        }}
        projects={[]}
        locale="zh-TW"
        dark={true}
        isRemote={false}
        onOpenChange={(next) => openStates.push(next)}
        onUpdateSettings={async () => {}}
        onToggleTheme={() => {}}
        onOpenClients={() => {}}
      />,
    );
    fireEvent.click(screen.getByTestId('settings-save-btn'));
    await waitFor(() => expect(openStates).toContain(false));
    unmount();

    // Multi-subnet sweep discovers 192.168.86.157 automatically even when WebRTC returns null
    const scanRes = await scanLanServers({
      subnetPrefix: null,
      port: 3847,
      octets: [155, 156, 157],
      pageProtocol: 'http:',
      detectSubnetImpl: async () => null,
      fetchImpl: (async (input: RequestInfo | URL) => {
        if (String(input) === 'http://192.168.86.157:3847/api/discover') {
          return new Response(
            JSON.stringify({
              ok: true,
              service: 'ai-chat',
              version: '0.1.0',
              hostname: 'mac.lan',
              port: 3847,
              lanBound: true,
              lanUrls: ['http://192.168.86.157:3847'],
              lanAccessPolicy: 'allow',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        throw new Error('offline');
      }) as typeof fetch,
    });
    expect(scanRes.found.some((s) => s.url === 'http://192.168.86.157:3847')).toBe(true);
  });

  it('renders scannable Phone QR Code + TLS CA download in AuthorizedClientsDialog and probes HTTPS first on https: pages', async () => {
    const authOriginsSpy = vi.spyOn(api, 'authOrigins').mockResolvedValue({
      approved: [],
      pending: [],
      passkeys: [],
      sessions: [],
      cooldowns: [],
      events: [],
    });

    try {
      const tlsHealth: HealthInfo = {
        ok: true,
        name: 'ai-chat',
        version: '0.1.0',
        hostname: 'mac.lan',
        host: '0.0.0.0',
        port: 3847,
        protocol: 'http',
        dualProtocol: true,
        tls: {
          enabled: true,
          dualProtocol: true,
          source: 'openssl-local-ca',
          caCertAvailable: true,
          sans: ['localhost', '127.0.0.1', '192.168.86.157', 'mac.lan'],
        },
        lanBound: true,
        lanUrls: ['https://192.168.86.157:3847', 'https://mac.lan:3847'],
        httpLanUrls: ['http://192.168.86.157:3847', 'http://mac.lan:3847'],
        lanAccessPolicy: 'allow',
        apiUrl: 'http://127.0.0.1:3847',
        httpsApiUrl: 'https://127.0.0.1:3847',
        webUrl: 'http://127.0.0.1:3847',
        pid: 1234,
        uptimeSec: 10,
        runningSessions: 0,
        billing: null,
        capabilities: {
          claude: true,
          iterm: true,
          gh: true,
          jira: false,
          docker: false,
          platform: 'darwin',
        },
      };

      const { unmount } = render(
        <AuthorizedClientsDialog
          open={true}
          locale="zh-TW"
          health={tlsHealth}
          onOpenChange={() => {}}
        />,
      );

      // Defaults to GitHub Pages /app/?server=<https-lan-url> when TLS is enabled
      const qrBox = screen.getByTestId('lan-qr-code');
      expect(qrBox.getAttribute('data-qr-url')).toBe(
        'https://yongjhih.github.io/ai-chat/app/?server=https%3A%2F%2F192.168.86.157%3A3847',
      );
      // Supports both HTTP (zero-cert) and HTTPS direct LAN QR codes
      fireEvent.click(screen.getByTestId('qr-mode-direct'));
      expect(screen.getByTestId('lan-qr-code').getAttribute('data-qr-url')).toBe(
        'http://192.168.86.157:3847',
      );
      fireEvent.click(screen.getByTestId('qr-mode-direct-https'));
      expect(screen.getByTestId('lan-qr-code').getAttribute('data-qr-url')).toBe(
        'https://192.168.86.157:3847',
      );
      fireEvent.click(screen.getByTestId('qr-mode-pages'));
      expect(qrBox.querySelector('svg path')?.getAttribute('d')).toBeTruthy();
      expect(screen.getByTestId('tls-status-badge').textContent).toContain('HTTP + HTTPS');
      expect(screen.getByTestId('tls-ca-download-link').getAttribute('href')).toBe('/api/tls/ca.pem?download=1');

      // Toggling to Direct LAN mode uses warning-free HTTP LAN URL on dual-protocol port
      fireEvent.click(screen.getByTestId('qr-mode-direct'));
      expect(screen.getByTestId('lan-qr-code').getAttribute('data-qr-url')).toBe(
        'http://192.168.86.157:3847',
      );

      // Toggling to Phone CA Cert QR uses warning-free HTTP Apple .mobileconfig profile URL
      fireEvent.click(screen.getByTestId('qr-mode-ca'));
      expect(screen.getByTestId('lan-qr-code').getAttribute('data-qr-url')).toBe(
        'http://192.168.86.157:3847/api/tls/ca.mobileconfig',
      );

      // Clicking the second LAN URL switches the QR target to mac.lan
      fireEvent.click(screen.getByText('https://mac.lan:3847'));
      expect(screen.getByTestId('lan-qr-code').getAttribute('data-qr-url')).toBe(
        'http://mac.lan:3847/api/tls/ca.mobileconfig',
      );
      unmount();

      // On https: pages, scanLanServers MUST probe https:// LAN targets BEFORE http://
      const probedOrder: string[] = [];
      const httpsScan = await scanLanServers({
        subnetPrefix: '192.168.86.',
        port: 3847,
        octets: [157],
        concurrency: 1,
        pageProtocol: 'https:',
        detectSubnetImpl: async () => '192.168.86.',
        fetchImpl: (async (input: RequestInfo | URL) => {
          const u = String(input);
          probedOrder.push(u);
          if (u === 'https://192.168.86.157:3847/api/discover') {
            return new Response(
              JSON.stringify({
                ok: true,
                service: 'ai-chat',
                version: '0.1.0',
                hostname: 'mac.lan',
                port: 3847,
                protocol: 'https',
                tls: true,
                tlsSource: 'openssl-self-signed',
                lanBound: true,
                lanUrls: ['https://192.168.86.157:3847'],
                lanAccessPolicy: 'allow',
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          throw new Error('blocked or offline');
        }) as typeof fetch,
      });

      const httpsIdx = probedOrder.indexOf('https://192.168.86.157:3847/api/discover');
      const httpIdx = probedOrder.indexOf('http://192.168.86.157:3847/api/discover');
      expect(httpsIdx).toBeGreaterThanOrEqual(0);
      expect(httpIdx).toBe(-1);
      expect(httpsScan.mixedContentBlocked).toBe(false);
      expect(httpsScan.found[0]).toMatchObject({
        url: 'https://192.168.86.157:3847',
        tls: true,
        kind: 'lan',
      });
    } finally {
      authOriginsSpy.mockRestore();
    }
  });

  it('assigns deterministic session avatars & persona names in sidebar and chat window, toggleable in Settings', async () => {
    const pUuid = getSessionPersona('agy:132fd3ed-62fc-4145-a6a7-9a69b066b5bf', null, 'Raw first prompt text', false);
    expect(pUuid.shortId).toBe('132fd3ed');
    expect(pUuid.name).toBe('132fd3ed');

    const pRenamed = getSessionPersona('agy:132fd3ed-62fc-4145-a6a7-9a69b066b5bf', null, 'ReVox iOS', true);
    expect(pRenamed.name).toBe('ReVox iOS');

    const p1 = getSessionPersona('agy:demo-avatar-1', null, 'Avatar Sidebar Test', false);
    const p1Again = getSessionPersona('agy:demo-avatar-1', null, 'Avatar Sidebar Test', false);
    expect(p1.name).toBe('demo-avatar-1');
    expect(p1.shortId).toBe('demo-avatar-1');
    expect(p1.palette.id).toBe(p1Again.palette.id);
    expect(p1.variant).toBe(p1Again.variant);

    const tree: WorkspaceTree = {
      projects: [
        {
          id: '/tmp/proj',
          name: 'proj',
          path: '/tmp/proj',
          sessions: [
            {
              id: 'agy:demo-avatar-1',
              adapterId: 'agy',
              projectId: '/tmp/proj',
              projectPath: '/tmp/proj',
              projectName: 'proj',
              gitBranch: 'main',
              title: 'Avatar Sidebar Test',
              defaultTitle: 'Avatar Sidebar Test',
              isRenamed: false,
              lastPreview: 'Hello avatar',
              startedAt: '2027-01-02T00:00:00Z',
              lastActivityAt: '2027-01-02T01:00:00Z',
              model: 'claude-sonnet-4-6',
              permissionMode: 'default',
              usage: { inputTokens: 10, outputTokens: 10, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
              attention: 'idle',
              attentionAuto: 'idle',
              attentionOverridden: false,
              attentionReason: 'idle',
              pendingPrompt: null,
              unread: true,
              hibernated: null,
              pinned: false,
              snoozed: false,
              snoozedUntil: null,
              runtimeKind: 'ended',
              runtime: null,
              hasDraft: false,
              pendingQueueCount: 0,
            },
          ],
          todos: [],
          unreadCount: 1,
          waitingCount: 0,
          runningCount: 0,
          lastActivityAt: '2027-01-02T01:00:00Z',
        },
      ],
      unassignedTodos: [],
      counts: {
        total: 1,
        waiting: 0,
        unread: 1,
        running: 0,
        pinned: 0,
        snoozed: 0,
        hibernated: 0,
        todosOpen: 0,
      },
      progress: { total: 1, indexed: 1, complete: true, lastScanAt: '2027-01-02T01:00:00Z' },
    };

    // 1. Sidebar displays session avatar by default and hides it when showAvatars={false}
    const { rerender: rerenderSidebar, unmount: unmountSidebar } = render(
      <SidebarTree
        open={true}
        width={300}
        tree={tree}
        loading={false}
        activeSessionId="agy:demo-avatar-1"
        activeView="chat"
        locale="zh-TW"
        dark={true}
        showAvatars={true}
        onSelectSession={() => {}}
        onSelectView={() => {}}
        onToggleLocale={() => {}}
        onToggleTheme={() => {}}
        onAddTodo={async () => {}}
        onToggleTodo={async () => {}}
        onDeleteTodo={async () => {}}
      />,
    );
    expect(screen.getByTestId('sidebar-session-avatar-agy:demo-avatar-1')).toBeTruthy();

    rerenderSidebar(
      <SidebarTree
        open={true}
        width={300}
        tree={tree}
        loading={false}
        activeSessionId="agy:demo-avatar-1"
        activeView="chat"
        locale="zh-TW"
        dark={true}
        showAvatars={false}
        onSelectSession={() => {}}
        onSelectView={() => {}}
        onToggleLocale={() => {}}
        onToggleTheme={() => {}}
        onAddTodo={async () => {}}
        onToggleTodo={async () => {}}
        onDeleteTodo={async () => {}}
      />,
    );
    expect(screen.queryByTestId('sidebar-session-avatar-agy:demo-avatar-1')).toBeNull();
    unmountSidebar();

    // 2. ConversationPane displays header + AI bubble avatar & persona name by default, hides when showChatAvatars={false}
    const sess: SessionDetail = {
      ...tree.projects[0].sessions[0],
      billing: { mode: 'subscription', provider: 'anthropic' },
      draft: '',
      draftQuoteId: null,
      pinnedMessageIds: [],
      queue: [],
      timeline: [],
      messages: [
        {
          id: 'm-ai-1',
          parentId: null,
          role: 'assistant',
          side: 'left',
          timestamp: '2027-01-02T01:00:00Z',
          text: 'Hi! I have a session avatar and companion name.',
          blocks: [{ type: 'text', text: 'Hi! I have a session avatar and companion name.' }],
        },
      ],
    };

    const { rerender: rerenderChat, unmount: unmountChat } = render(
      <ConversationPane
        session={sess}
        loading={false}
        locale="zh-TW"
        showChatAvatars={true}
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={async () => {}}
        onControlSession={async () => {}}
      />,
    );
    expect(screen.getByTestId('chat-header-avatar')).toBeTruthy();
    expect(screen.getByTestId('chat-header-persona-name').textContent).toBe(`#${p1.shortId}`);
    expect(screen.getByTestId('chat-msg-avatar-m-ai-1')).toBeTruthy();
    expect(screen.getByTestId('chat-msg-persona-m-ai-1').textContent).toBe('demo-avatar-1');

    // When session is explicitly renamed by user, default avatar nickname uses the renamed title
    rerenderChat(
      <ConversationPane
        session={{ ...sess, isRenamed: true, title: 'Renamed Session' }}
        loading={false}
        locale="zh-TW"
        showChatAvatars={true}
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={async () => {}}
        onControlSession={async () => {}}
      />,
    );
    expect(screen.getByTestId('chat-msg-persona-m-ai-1').textContent).toBe('Renamed Session');

    rerenderChat(
      <ConversationPane
        session={{ ...sess, avatar: { name: 'Custom Nick' } }}
        loading={false}
        locale="zh-TW"
        showChatAvatars={true}
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={async () => {}}
        onControlSession={async () => {}}
      />,
    );
    expect(screen.getByTestId('chat-header-persona-name').textContent).toBe('Custom Nick');
    expect(screen.getByTestId('chat-msg-persona-m-ai-1').textContent).toBe('Custom Nick');

    rerenderChat(
      <ConversationPane
        session={sess}
        loading={false}
        locale="zh-TW"
        showChatAvatars={false}
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={async () => {}}
        onControlSession={async () => {}}
      />,
    );
    expect(screen.queryByTestId('chat-header-avatar')).toBeNull();
    expect(screen.queryByTestId('chat-msg-avatar-m-ai-1')).toBeNull();
    unmountChat();

    // 3. SettingsDialog lets user toggle showSidebarAvatars & showChatAvatars and persists on Save
    const savedPatches: Array<Record<string, unknown>> = [];
    render(
      <SettingsDialog
        open={true}
        settings={{
          locale: 'zh-TW',
          theme: 'dark',
          defaultAdapter: 'agy',
          defaultWorkdirMode: 'last_used',
          defaultWorkdirPath: '',
          lastUsedWorkdir: '',
          defaultModel: '',
          defaultPermissionMode: 'default',
          sendShortcut: 'enter',
          defaultChatTheme: 'classic',
          showSidebarAvatars: true,
          showChatAvatars: true,
        }}
        projects={[]}
        locale="zh-TW"
        dark={true}
        isRemote={false}
        onOpenChange={() => {}}
        onUpdateSettings={async (patch) => {
          savedPatches.push(patch);
        }}
        onToggleTheme={() => {}}
        onOpenClients={() => {}}
      />,
    );
    fireEvent.click(screen.getByTestId('settings-toggle-sidebar-avatars'));
    fireEvent.click(screen.getByTestId('settings-toggle-chat-avatars'));
    fireEvent.click(screen.getByTestId('settings-save-btn'));
    await waitFor(() =>
      expect(savedPatches[0]).toMatchObject({
        showSidebarAvatars: false,
        showChatAvatars: false,
      }),
    );
  });

  it('annotates local/loopback fetches with Chrome Local Network Access targetAddressSpace and probes HTTP LAN servers on HTTPS when LNA is supported', async () => {
    expect(resolveTargetAddressSpace('http://127.0.0.1:3847/api/health')).toBe('loopback');
    expect(resolveTargetAddressSpace('http://localhost:3847/api/discover')).toBe('loopback');
    expect(resolveTargetAddressSpace('http://192.168.86.157:3847/api/discover')).toBe('local');
    expect(resolveTargetAddressSpace('https://mac.lan:3847/api/discover')).toBe('local');
    expect(resolveTargetAddressSpace('https://yongjhih.github.io/ai-chat/')).toBeUndefined();

    const init = buildLocalNetworkFetchInit('http://192.168.86.157:3847/api/discover', {
      method: 'GET',
    }) as RequestInit & { targetAddressSpace?: string };
    expect(init.targetAddressSpace).toBe('local');

    // On an HTTPS page in Chrome 142+ (localNetworkAccessSupported: true), scanner probes
    // plain http:// with targetAddressSpace: 'local' so LAN servers work without CA install!
    const seenSpaceByUrl = new Map<string, string | undefined>();
    const res = await scanLanServers({
      subnetPrefix: '192.168.86.',
      port: 3847,
      octets: [157],
      pageProtocol: 'https:',
      localNetworkAccessSupported: true,
      timeoutMs: 300,
      fetchImpl: (async (input: RequestInfo | URL, reqInit?: RequestInit) => {
        const u = String(input);
        seenSpaceByUrl.set(u, (reqInit as RequestInit & { targetAddressSpace?: string })?.targetAddressSpace);
        if (u === 'http://192.168.86.157:3847/api/discover') {
          return new Response(
            JSON.stringify({
              ok: true,
              service: 'ai-chat',
              version: '0.1.0',
              hostname: 'mac.lan',
              port: 3847,
              lanBound: true,
              lanUrls: ['http://192.168.86.157:3847'],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        throw new Error('offline');
      }) as typeof fetch,
    });

    expect(seenSpaceByUrl.get('http://192.168.86.157:3847/api/discover')).toBe('local');
    expect(seenSpaceByUrl.get('http://127.0.0.1:3847/api/discover')).toBe('loopback');
    expect(res.mixedContentBlocked).toBe(false);
    expect(res.found.some((s) => s.url === 'http://192.168.86.157:3847')).toBe(true);
  });

  it('opens AvatarPersonaDialog when clicking session avatar and saves custom name, style, palette, or emoji', async () => {
    const patches: Array<Record<string, unknown>> = [];
    const sess: SessionDetail = {
      id: 'agy:custom-avatar-test',
      adapterId: 'agy',
      projectId: '/tmp/proj',
      projectPath: '/tmp/proj',
      projectName: 'proj',
      gitBranch: 'main',
      title: 'Editable Avatar Session',
      defaultTitle: 'Editable Avatar Session',
      isRenamed: false,
      lastPreview: 'Hello',
      startedAt: '2027-01-02T00:00:00Z',
      lastActivityAt: '2027-01-02T01:00:00Z',
      model: 'claude-sonnet-4-6',
      permissionMode: 'default',
      usage: { inputTokens: 10, outputTokens: 10, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
      attention: 'idle',
      attentionAuto: 'idle',
      attentionOverridden: false,
      attentionReason: 'idle',
      pendingPrompt: null,
      unread: false,
      hibernated: null,
      pinned: false,
      snoozed: false,
      snoozedUntil: null,
      runtimeKind: 'ended',
      runtime: null,
      billing: { mode: 'subscription', provider: 'anthropic' },
      hasDraft: false,
      pendingQueueCount: 0,
      draft: '',
      draftQuoteId: null,
      pinnedMessageIds: [],
      queue: [],
      timeline: [],
      messages: [
        {
          id: 'm-1',
          parentId: null,
          role: 'assistant',
          side: 'left',
          timestamp: '2027-01-02T01:00:00Z',
          text: 'Click my avatar to customize!',
          blocks: [{ type: 'text', text: 'Click my avatar to customize!' }],
        },
      ],
    };

    render(
      <ConversationPane
        session={sess}
        loading={false}
        locale="zh-TW"
        showChatAvatars={true}
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onPatchSession={async (_id, p) => {
          patches.push(p);
        }}
        onSendMessage={async () => {}}
        onControlSession={async () => {}}
      />,
    );

    // Click AI message avatar -> opens AvatarPersonaDialog
    fireEvent.click(screen.getByTestId('chat-msg-avatar-m-1'));
    await waitFor(() => expect(screen.getByTestId('avatar-editor-dialog')).toBeTruthy());

    // Edit name, pick style 4, palette 'sunset', and emoji '🦊'
    fireEvent.change(screen.getByTestId('avatar-persona-name-input'), {
      target: { value: 'Fox Helper' },
    });
    fireEvent.click(screen.getByTestId('avatar-style-option-4'));
    fireEvent.click(screen.getByTestId('avatar-palette-option-sunset'));
    fireEvent.click(screen.getByTestId('avatar-emoji-option-🦊'));
    fireEvent.click(screen.getByTestId('avatar-editor-save-btn'));

    await waitFor(() =>
      expect(patches[0]).toEqual({
        avatar: {
          name: 'Fox Helper',
          variant: 4,
          palette: 'sunset',
          emoji: '🦊',
        },
      }),
    );
  });

  it('defaults cleared avatar nickname back to short session ID (even on renamed sessions) and shows shortId placeholder', async () => {
    const patches: Array<Record<string, unknown>> = [];
    const baseSess: SessionDetail = {
      id: 'agy:132fd3ed-62fc-4145-a6a7-9a69b066b5bf',
      adapterId: 'agy',
      projectId: '/tmp/proj',
      projectPath: '/tmp/proj',
      projectName: 'proj',
      gitBranch: 'main',
      title: 'Release QA',
      defaultTitle: 'Original first prompt title',
      isRenamed: true,
      lastPreview: 'Hello',
      startedAt: '2027-01-02T00:00:00Z',
      lastActivityAt: '2027-01-02T01:00:00Z',
      model: 'claude-sonnet-4-6',
      permissionMode: 'default',
      usage: { inputTokens: 10, outputTokens: 10, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
      attention: 'idle',
      attentionAuto: 'idle',
      attentionOverridden: false,
      attentionReason: 'idle',
      pendingPrompt: null,
      unread: false,
      hibernated: null,
      pinned: false,
      snoozed: false,
      snoozedUntil: null,
      runtimeKind: 'ended',
      runtime: null,
      billing: { mode: 'subscription', provider: 'anthropic' },
      hasDraft: false,
      pendingQueueCount: 0,
      draft: '',
      draftQuoteId: null,
      pinnedMessageIds: [],
      queue: [],
      timeline: [],
      avatar: { name: 'Custom Nick', variant: 2, palette: 'ocean', emoji: null },
      messages: [
        {
          id: 'm-1',
          parentId: null,
          role: 'assistant',
          side: 'left',
          timestamp: '2027-01-02T01:00:00Z',
          text: 'Hello',
          blocks: [{ type: 'text', text: 'Hello' }],
        },
      ],
    };

    const { rerender } = render(
      <ConversationPane
        session={baseSess}
        loading={false}
        locale="zh-TW"
        showChatAvatars={true}
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onPatchSession={async (_id, p) => {
          patches.push(p);
        }}
        onSendMessage={async () => {}}
        onControlSession={async () => {}}
      />,
    );

    // On a renamed session, clearing the nickname input completely falls back to shortId ('132fd3ed')
    fireEvent.click(screen.getByTestId('chat-header-avatar-btn'));
    await waitFor(() => expect(screen.getByTestId('avatar-editor-dialog')).toBeTruthy());
    const input = screen.getByTestId('avatar-persona-name-input') as HTMLInputElement;
    expect(input.placeholder).toBe('132fd3ed');
    expect(input.value).toBe('Custom Nick');

    fireEvent.change(input, { target: { value: '' } });
    fireEvent.click(screen.getByTestId('avatar-editor-save-btn'));

    await waitFor(() =>
      expect(patches[0]).toEqual({
        avatar: {
          name: '132fd3ed',
          variant: 2,
          palette: 'ocean',
          emoji: null,
        },
      }),
    );

    // On an unrenamed session with a custom nickname, clearing the nickname clears avatar.name to null (shortId default)
    const unrenamedSess: SessionDetail = {
      ...baseSess,
      isRenamed: false,
      title: 'Original first prompt title',
      avatar: { name: 'Custom Nick', variant: null, palette: null, emoji: null },
    };
    rerender(
      <ConversationPane
        session={unrenamedSess}
        loading={false}
        locale="zh-TW"
        showChatAvatars={true}
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onPatchSession={async (_id, p) => {
          patches.push(p);
        }}
        onSendMessage={async () => {}}
        onControlSession={async () => {}}
      />,
    );

    fireEvent.click(screen.getByTestId('chat-header-avatar-btn'));
    await waitFor(() => expect(screen.getByTestId('avatar-editor-dialog')).toBeTruthy());
    const input2 = screen.getByTestId('avatar-persona-name-input') as HTMLInputElement;
    expect(input2.placeholder).toBe('132fd3ed');
    fireEvent.change(input2, { target: { value: '' } });
    fireEvent.click(screen.getByTestId('avatar-editor-save-btn'));

    await waitFor(() => expect(patches[1]).toEqual({ avatar: null }));
  });

  it('offers both HTTP (zero-cert) and HTTPS direct LAN web client links on mobile RemoteConnectGate', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => {
      throw new Error('ERR_CERT_AUTHORITY_INVALID');
    }) as typeof fetch;
    window.localStorage.setItem('ai-chat:server-url', 'https://192.168.86.157:3847');
    try {
      render(<RemoteConnectGate locale="zh-TW" onConnected={() => {}} />);

      await waitFor(() => {
        expect(screen.getByTestId('lan-direct-https-link')).toBeTruthy();
        expect(screen.getByTestId('lan-direct-http-link')).toBeTruthy();
      });

      expect(screen.getByTestId('lan-direct-https-link').getAttribute('href')).toBe(
        'https://192.168.86.157:3847',
      );
      expect(screen.getByTestId('lan-direct-http-link').getAttribute('href')).toBe(
        'http://192.168.86.157:3847',
      );
      expect(screen.getByTestId('lan-direct-open-https-btn')).toBeTruthy();
      expect(screen.getByTestId('lan-direct-open-btn')).toBeTruthy();
    } finally {
      globalThis.fetch = origFetch;
      window.localStorage.removeItem('ai-chat:server-url');
    }
  });

  it('adapts layout cleanly across phone, unfolded foldable, tablet, and desktop viewports with mobile slide-over inspector', () => {
    // 1. Viewport form factor classification & sidebar width clamping
    expect(classifyFormFactor(390)).toBe('phone');
    expect(classifyFormFactor(412)).toBe('phone');
    expect(classifyFormFactor(717)).toBe('foldable');
    expect(classifyFormFactor(820)).toBe('tablet');
    expect(classifyFormFactor(1280)).toBe('desktop');

    expect(computeEffectiveSidebarWidth(312, 390, 'phone')).toBe(390);
    expect(computeEffectiveSidebarWidth(380, 717, 'foldable')).toBe(265);
    expect(computeEffectiveSidebarWidth(380, 820, 'tablet')).toBe(295);
    expect(computeEffectiveSidebarWidth(312, 1280, 'desktop')).toBe(312);

    // 2. SidebarTree renders full-width on phones (zero squished split)
    const { unmount: unmountSidebar } = render(
      <SidebarTree
        open={true}
        width={390}
        mobileFullWidth={true}
        tree={null}
        loading={false}
        activeSessionId={null}
        activeView="chat"
        locale="zh-TW"
        dark={true}
        onSelectSession={() => {}}
        onSelectView={() => {}}
        onToggleTheme={() => {}}
        onAddTodo={async () => {}}
        onToggleTodo={async () => {}}
        onDeleteTodo={async () => {}}
      />,
    );
    const aside = screen.getByTestId('workspace-sidebar');
    expect(aside.getAttribute('data-mobile-full')).toBe('true');
    expect(aside.style.width).toBe('');
    unmountSidebar();

    // 3. ConversationPane shows mobile back button and slide-over inspector drawer on phones
    let toggled = 0;
    const sess: SessionDetail = {
      id: 'sess-mobile-1',
      adapterId: 'agy',
      projectId: '/tmp/proj',
      projectPath: '/tmp/proj',
      projectName: 'ai-bro',
      gitBranch: 'main',
      title: 'Mobile & Foldable Test',
      defaultTitle: 'Mobile & Foldable Test',
      isRenamed: false,
      lastPreview: 'hello',
      startedAt: '2027-01-02T00:00:00Z',
      lastActivityAt: '2027-01-02T01:00:00Z',
      model: 'claude-sonnet-4-6',
      permissionMode: 'default',
      usage: { inputTokens: 100, outputTokens: 200, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0.01 },
      attention: 'idle',
      attentionAuto: 'idle',
      attentionOverridden: false,
      attentionReason: 'idle',
      pendingPrompt: null,
      unread: false,
      hibernated: null,
      pinned: false,
      snoozed: false,
      snoozedUntil: null,
      runtimeKind: 'ended',
      runtime: null,
      hasDraft: false,
      pendingQueueCount: 0,
      billing: { mode: 'subscription', provider: 'anthropic' },
      draft: '',
      draftQuoteId: null,
      pinnedMessageIds: [],
      queue: [],
      timeline: [],
      messages: [],
    };
    render(
      <ConversationPane
        session={sess}
        loading={false}
        locale="zh-TW"
        isPhone={true}
        sidebarOpen={false}
        highlightMessageId={null}
        onToggleSidebar={() => {
          toggled += 1;
        }}
        onPatchSession={async () => {}}
        onSendMessage={async () => {}}
        onControlSession={async () => {}}
      />,
    );
    fireEvent.click(screen.getByTestId('mobile-back-to-list-btn'));
    expect(toggled).toBe(1);

    fireEvent.click(screen.getByTestId('inspector-toggle-btn'));
    expect(screen.getByTestId('session-inspector-pane')).toBeTruthy();
    expect(screen.getByTestId('mobile-inspector-backdrop')).toBeTruthy();
    fireEvent.click(screen.getByTestId('inspector-close-btn'));
    expect(screen.queryByTestId('session-inspector-pane')).toBeNull();
  });

  it('dynamically coalesces terminal carriage-return and repeated git/vite progress output in traces', () => {
    const noisy = [
      'Counting objects: 2% (1/44)\rCounting objects: 50% (22/44)\rCounting objects: 100% (44/44), done.',
      'Writing objects: 76% (20/26) Writing objects: 80% (21/26) Writing objects: 100% (26/26), done.',
      'remote: Resolving deltas: 5% (1/17)',
      'remote: Resolving deltas: 11% (2/17)',
      'remote: Resolving deltas: 100% (17/17), completed with 17 local objects.',
      '⣾\r⣽\r⣻\r⢿',
      'https://github.com/yongjhih/ai-chat/pull/66',
    ].join('\n');
    const clean = normalizeTerminalOutput(noisy);
    expect(clean).toContain('Counting objects: 100% (44/44), done.');
    expect(clean).not.toContain('Counting objects: 2%');
    expect(clean).toContain('Writing objects: 100% (26/26), done.');
    expect(clean).not.toContain('Writing objects: 76%');
    expect(clean).toContain('remote: Resolving deltas: 100% (17/17), completed with 17 local objects.');
    expect(clean).not.toContain('remote: Resolving deltas: 5%');
    expect(clean).not.toMatch(/[⣾⣽⣻⢿]/);
    expect(clean).toContain('https://github.com/yongjhih/ai-chat/pull/66');
  });

  it('keeps mobile header and composer spacious like FB Messenger even when running with 73 PRs', () => {
    const sess: SessionDetail = {
      id: 'agy:mobile-stress-73',
      adapterId: 'agy',
      projectId: '/tmp/ai-bro',
      projectPath: '/tmp/ai-bro',
      projectName: 'ai-bro',
      gitBranch: 'main',
      title: 'ai-bro：如果重來一次，第一天可以這樣說',
      defaultTitle: 'ai-bro：如果重來一次，第一天可以這樣說',
      isRenamed: false,
      lastPreview: 'running...',
      startedAt: '2027-01-02T00:00:00Z',
      lastActivityAt: '2027-01-02T01:00:00Z',
      model: 'gemini-4-neon-high',
      permissionMode: 'default',
      usage: { inputTokens: 10, outputTokens: 10, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
      attention: 'running',
      attentionAuto: 'running',
      attentionOverridden: false,
      attentionReason: 'running',
      pendingPrompt: null,
      unread: false,
      hibernated: null,
      pinned: false,
      snoozed: false,
      snoozedUntil: null,
      runtimeKind: 'background',
      runtime: { pid: 1234 },
      billing: { mode: 'subscription', provider: 'google-antigravity' },
      hasDraft: false,
      pendingQueueCount: 0,
      draft: '',
      draftQuoteId: null,
      pinnedMessageIds: [],
      queue: [],
      timeline: [],
      resources: {
        attachments: [],
        prs: Array.from({ length: 73 }, (_, i) => ({
          repo: 'yongjhih/ai-chat',
          number: i + 1,
          url: `https://github.com/yongjhih/ai-chat/pull/${i + 1}`,
        })),
        issues: [],
        repos: [],
        links: [],
        totalCount: 87,
      },
      messages: [],
    };

    render(
      <ConversationPane
        session={sess}
        loading={false}
        locale="zh-TW"
        isPhone={true}
        sidebarOpen={false}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={async () => {}}
        onControlSession={async () => {}}
      />,
    );

    expect(screen.getByTestId('mobile-back-to-list-btn')).toBeTruthy();
    expect(screen.getByTestId('mobile-header-status-subtitle').textContent).toContain('ai-bro');
    expect(screen.getByTestId('inspector-resource-count-badge').textContent).toBe('87');
    const ta = screen.getByPlaceholderText('輸入訊息…') as HTMLTextAreaElement;
    expect(ta).toBeTruthy();
    expect(screen.getByTestId('composer-stop-btn')).toBeTruthy();
  });

  it('prevents horizontal scrolling on mobile conversation pane even with long inline code URLs and file:// paths', () => {
    const sess: SessionDetail = {
      id: 'agy:mobile-no-x-scroll',
      adapterId: 'agy',
      projectId: '/tmp/devsandbox',
      projectPath: '/tmp/devsandbox',
      projectName: 'devsandbox',
      gitBranch: 'main',
      title: 'Long inline URLs test',
      defaultTitle: 'Long inline URLs test',
      isRenamed: false,
      lastPreview: 'Done',
      startedAt: '2027-01-02T00:00:00Z',
      lastActivityAt: '2027-01-02T01:00:00Z',
      model: 'gemini-4-neon-high',
      permissionMode: 'default',
      usage: { inputTokens: 10, outputTokens: 10, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
      attention: 'idle',
      attentionAuto: 'idle',
      attentionOverridden: false,
      attentionReason: 'idle',
      pendingPrompt: null,
      unread: false,
      hibernated: null,
      pinned: false,
      snoozed: false,
      snoozedUntil: null,
      runtimeKind: 'background',
      runtime: { pid: 1234 },
      billing: { mode: 'subscription', provider: 'google-antigravity' },
      hasDraft: false,
      pendingQueueCount: 0,
      draft: '',
      draftQuoteId: null,
      pinnedMessageIds: [],
      queue: [],
      timeline: [],
      messages: [
        {
          id: 'm-long-url',
          parentId: null,
          role: 'assistant',
          side: 'left',
          timestamp: '2027-01-02T01:00:00Z',
          text:
            'Badge URL: `https://yongjhih.github.io/devsandbox/covpages/badge.svg`\n\n' +
            'File chip: `file:///Users/yongjhih/works/ai-bro/web/src/components/RichMessageContent.tsx`',
          blocks: [],
        },
      ],
    };

    render(
      <ConversationPane
        session={sess}
        loading={false}
        locale="zh-TW"
        isPhone={true}
        sidebarOpen={false}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={async () => {}}
        onControlSession={async () => {}}
      />,
    );

    const scroller = screen.getByTestId('message-scroll-container');
    expect(scroller.className).toContain('overflow-x-hidden');
    expect(scroller.className).toContain('overscroll-x-none');

    const urlLink = screen.getByRole('link', {
      name: 'https://yongjhih.github.io/devsandbox/covpages/badge.svg',
    });
    expect(urlLink.className).toContain('break-all');
    expect(urlLink.className).not.toContain('inline-block');

    const fileBtn = screen.getByRole('button', {
      name: 'file:///Users/yongjhih/works/ai-bro/web/src/components/RichMessageContent.tsx',
    });
    expect(fileBtn.className).toContain('max-w-full');
    expect(fileBtn.className).toContain('break-all');
  });

  it('opens /model and builtin skill slash command popup, switches model/theme interactively, and respects IME & Escape', async () => {
    const controlCalls: Array<Record<string, unknown>> = [];
    const patchCalls: Array<Record<string, unknown>> = [];
    const skillsSpy = vi.spyOn(api, 'skills').mockResolvedValue({
      skills: [
        {
          name: 'tdd',
          description: 'Test-driven red-green-refactor workflow',
          scope: 'plugin',
          source: 'agy',
        },
      ],
    });

    const sess: SessionDetail = {
      id: 'slash-sess-1',
      adapterId: 'claude-code',
      projectId: '/tmp/proj',
      projectPath: '/tmp/proj',
      projectName: 'payments',
      gitBranch: 'main',
      title: 'Slash Popup Session',
      defaultTitle: 'Slash Popup Session',
      isRenamed: false,
      lastPreview: 'Ready',
      startedAt: '2027-01-02T00:00:00Z',
      lastActivityAt: '2027-01-02T01:00:00Z',
      model: 'claude-sonnet-4-5',
      permissionMode: 'default',
      usage: { inputTokens: 10, outputTokens: 10, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
      attention: 'idle',
      attentionAuto: 'idle',
      attentionOverridden: false,
      attentionReason: 'idle',
      pendingPrompt: null,
      unread: false,
      hibernated: null,
      pinned: false,
      snoozed: false,
      snoozedUntil: null,
      runtimeKind: 'ended',
      runtime: null,
      billing: { mode: 'subscription', provider: 'anthropic' },
      hasDraft: false,
      pendingQueueCount: 0,
      draft: '',
      draftQuoteId: null,
      pinnedMessageIds: [],
      queue: [],
      timeline: [],
      messages: [],
    };

    try {
      render(
        <ConversationPane
          session={sess}
          loading={false}
          locale="zh-TW"
          sidebarOpen={true}
          highlightMessageId={null}
          onToggleSidebar={() => {}}
          onPatchSession={async (_id, p) => {
            patchCalls.push(p);
          }}
          onSendMessage={async () => {}}
          onControlSession={async (_id, a) => {
            controlCalls.push(a);
          }}
        />,
      );

      // 1. Click `/` trigger button -> opens slash command popup with /model and discovered /tdd skill
      fireEvent.click(screen.getByTestId('slash-command-trigger-btn'));
      await waitFor(() => {
        expect(screen.getByTestId('slash-command-popover')).toBeTruthy();
        expect(screen.getByTestId('slash-cmd-model')).toBeTruthy();
        expect(screen.getByTestId('slash-cmd-tdd')).toBeTruthy();
      });

      const ta = screen.getByRole('textbox') as HTMLTextAreaElement;

      // 2. IME composition Enter/Escape MUST NOT trigger or close slash popover
      fireEvent.compositionStart(ta);
      fireEvent.keyDown(ta, { key: 'Enter', isComposing: true, keyCode: 229 });
      fireEvent.keyDown(ta, { key: 'Escape', isComposing: true, keyCode: 229 });
      expect(screen.getByTestId('slash-command-popover')).toBeTruthy();
      fireEvent.compositionEnd(ta);

      // 3. Pressing Escape outside IME closes popover WITHOUT entering Vim Normal mode!
      await new Promise((r) => setTimeout(r, 140));
      fireEvent.keyDown(ta, { key: 'Escape' });
      expect(screen.queryByTestId('slash-command-popover')).toBeNull();
      expect(screen.queryByTestId('vim-mode-pill')).toBeNull();

      // 4. Typing `/mod` + Enter transitions into interactive `/model` sub-picker
      fireEvent.change(ta, { target: { value: '/mod', selectionStart: 4 } });
      expect(screen.getByTestId('slash-command-popover').getAttribute('data-slash-mode')).toBe('commands');
      fireEvent.keyDown(ta, { key: 'Enter' });
      expect(screen.getByTestId('slash-command-popover').getAttribute('data-slash-mode')).toBe('subpicker:model');

      // 5. Clicking Claude Opus 4.5 calls switch_model and clears composer
      fireEvent.click(screen.getByTestId('slash-suboption-claude-opus-4-5'));
      expect(controlCalls).toContainEqual({ type: 'switch_model', model: 'claude-opus-4-5' });
      expect(ta.value).toBe('');

      // 6. Typing `/theme ` opens interactive theme sub-picker and patches session chatTheme
      fireEvent.change(ta, { target: { value: '/theme ', selectionStart: 7 } });
      expect(screen.getByTestId('slash-command-popover').getAttribute('data-slash-mode')).toBe('subpicker:theme');
      fireEvent.click(screen.getByTestId('slash-suboption-ocean'));
      expect(patchCalls).toContainEqual({ chatTheme: 'ocean' });

      // 7. Selecting a discovered skill `/tdd` inserts `/tdd ` cleanly into composer
      fireEvent.change(ta, { target: { value: '/td', selectionStart: 3 } });
      fireEvent.click(screen.getByTestId('slash-cmd-tdd'));
      expect(ta.value).toBe('/tdd ');
    } finally {
      skillsSpy.mockRestore();
    }
  });

  it('renders 3-tab floating MobileBottomDock without standalone Search, reveals Advanced button on search input, and separates Recent/Projects list grouping', () => {
    const selectedViews: string[] = [];
    const advancedQueries: string[] = [];
    const { rerender } = render(
      <>
        <SidebarTree
          open={true}
          width={312}
          mobileFullWidth={true}
          tree={null}
          loading={false}
          activeSessionId={null}
          activeView="chat"
          locale="zh-TW"
          dark={true}
          onSelectSession={() => {}}
          onSelectView={(v) => selectedViews.push(v)}
          onOpenAdvancedSearch={(q) => advancedQueries.push(q)}
          onToggleTheme={() => {}}
          onAddTodo={async () => {}}
          onToggleTodo={async () => {}}
          onDeleteTodo={async () => {}}
        />
        <MobileBottomDock
          activeView="chat"
          locale="zh-TW"
          waitingCount={3}
          onSelectView={(v) => selectedViews.push(v)}
        />
      </>,
    );

    // Mobile full-width sidebar hides redundant top nav strip
    expect(screen.queryByTestId('sidebar-top-nav')).toBeNull();
    // Floating bottom dock has 3 primary tabs (no standalone Search tab)
    expect(screen.getByTestId('mobile-bottom-dock')).toBeTruthy();
    expect(screen.queryByTestId('mobile-dock-tab-search')).toBeNull();
    expect(screen.getByTestId('mobile-dock-tab-chat').getAttribute('aria-current')).toBe('page');
    expect(screen.getByTestId('mobile-dock-waiting-badge').textContent).toBe('3');

    // Advanced search button is hidden when search box is empty, appears as soon as user types
    expect(screen.queryByTestId('sidebar-advanced-search-btn')).toBeNull();
    const searchInput = screen.getByTestId('sidebar-search-input') as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: 'passkey' } });
    fireEvent.click(screen.getByTestId('sidebar-advanced-search-btn'));
    expect(advancedQueries).toEqual(['passkey']);

    // Recent / By-Project segmented control sits in its own list-controls row (decoupled from search)
    expect(screen.getByTestId('sidebar-list-controls')).toBeTruthy();
    const projectsBtn = screen.getByTestId('sidebar-group-projects');
    fireEvent.click(projectsBtn);
    expect(projectsBtn.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByTestId('mobile-dock-tab-usage'));
    expect(selectedViews).toEqual(['usage']);

    // Desktop sidebar (mobileFullWidth=false) still renders 3-tab top nav strip
    rerender(
      <SidebarTree
        open={true}
        width={312}
        mobileFullWidth={false}
        tree={null}
        loading={false}
        activeSessionId={null}
        activeView="usage"
        locale="zh-TW"
        dark={true}
        onSelectSession={() => {}}
        onSelectView={() => {}}
        onToggleTheme={() => {}}
        onAddTodo={async () => {}}
        onToggleTodo={async () => {}}
        onDeleteTodo={async () => {}}
      />,
    );
    expect(screen.getByTestId('sidebar-top-nav')).toBeTruthy();
    window.localStorage.removeItem('ai-chat:sidebar-group-mode');
  });
});
