import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ConversationPane } from '@/components/ConversationPane';
import { shouldEnterInsertNewline } from '@/lib/use-viewport';
import type { SessionDetail } from '@/lib/types';

function makeSession(overrides: Partial<SessionDetail> = {}): SessionDetail {
  return {
    id: 'agy:mobile-attention-test',
    adapterId: 'agy',
    projectId: '/tmp/ai-bro',
    projectPath: '/tmp/ai-bro',
    projectName: 'ai-bro',
    gitBranch: 'main',
    title: 'Mobile attention & Enter test',
    defaultTitle: 'Mobile attention & Enter test',
    isRenamed: false,
    lastPreview: 'Waiting for user',
    startedAt: '2027-01-02T00:00:00Z',
    lastActivityAt: '2027-01-02T01:00:00Z',
    model: 'gemini-4-neon-high',
    permissionMode: 'default',
    usage: { inputTokens: 10, outputTokens: 10, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
    attention: 'needs_input',
    attentionAuto: 'needs_input',
    attentionOverridden: false,
    attentionReason: 'waiting_for_user',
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
    draft: 'hello line 1',
    draftQuoteId: null,
    pinnedMessageIds: [],
    queue: [],
    timeline: [],
    messages: [],
    ...overrides,
  };
}

describe('shouldEnterInsertNewline responsive keyboard policy', () => {
  it('defaults to Enter=Send on desktop / wide screen with keyboard, and Enter=Newline only on mobile/touch-only', () => {
    // Desktop (wide screen + fine pointer / physical keyboard) -> Enter sends
    expect(
      shouldEnterInsertNewline({
        sendShortcut: 'enter',
        isPhone: false,
        hasCoarsePointer: false,
        hasFinePointer: true,
      }),
    ).toBe(false);

    // Tablet / iPad with physical keyboard (fine pointer present) -> Enter sends
    expect(
      shouldEnterInsertNewline({
        sendShortcut: 'enter',
        isPhone: false,
        hasCoarsePointer: true,
        hasFinePointer: true,
      }),
    ).toBe(false);

    // Mobile Web UI (phone viewport width < 640px) -> Enter inserts newline
    expect(
      shouldEnterInsertNewline({
        sendShortcut: 'enter',
        isPhone: true,
        hasCoarsePointer: true,
        hasFinePointer: false,
      }),
    ).toBe(true);

    // Mobile viewport width even without touch media query -> Enter inserts newline
    expect(
      shouldEnterInsertNewline({
        sendShortcut: 'enter',
        isPhone: true,
        hasCoarsePointer: false,
        hasFinePointer: true,
      }),
    ).toBe(true);

    // Touch-only tablet without physical keyboard -> Enter inserts newline
    expect(
      shouldEnterInsertNewline({
        sendShortcut: 'enter',
        isPhone: false,
        hasCoarsePointer: true,
        hasFinePointer: false,
      }),
    ).toBe(true);

    // Explicit shift_enter user setting always inserts newline on plain Enter
    expect(
      shouldEnterInsertNewline({
        sendShortcut: 'shift_enter',
        isPhone: false,
        hasCoarsePointer: false,
        hasFinePointer: true,
      }),
    ).toBe(true);
  });
});

describe('Mobile attention override & Enter behavior in ConversationPane', () => {
  it('allows mobile users to mark a waiting session as no-action-needed (idle) via the header status trigger and overflow menu', async () => {
    const onPatchSession = vi.fn(async () => {});
    render(
      <ConversationPane
        session={makeSession({ attention: 'needs_input', attentionOverridden: false })}
        loading={false}
        locale="zh-TW"
        isPhone={true}
        sidebarOpen={false}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onPatchSession={onPatchSession}
        onSendMessage={async () => {}}
        onControlSession={async () => {}}
      />,
    );

    // 1. Mobile header status subtitle opens attention menu directly
    const statusTrigger = screen.getByTestId('mobile-header-status-subtitle');
    fireEvent.keyDown(statusTrigger, { key: 'Enter' });

    const markNoAction = await screen.findByTestId('mobile-status-mark-no-action');
    expect(markNoAction.textContent).toContain('不用處理');
    fireEvent.click(markNoAction);

    await waitFor(() => {
      expect(onPatchSession).toHaveBeenCalledWith('agy:mobile-attention-test', {
        attentionOverride: 'idle',
      });
    });

    // 2. Overflow menu (⋯) also provides one-tap "不用處理（標記閒置）"
    onPatchSession.mockClear();
    const moreBtn = screen.getByTestId('session-more-actions-btn');
    fireEvent.keyDown(moreBtn, { key: 'Enter' });

    const moreNoAction = await screen.findByTestId('more-mark-no-action-item');
    fireEvent.click(moreNoAction);
    await waitFor(() => {
      expect(onPatchSession).toHaveBeenCalledWith('agy:mobile-attention-test', {
        attentionOverride: 'idle',
      });
    });
  });

  it('inserts newline on plain Enter in mobile Web UI and sends on desktop Web UI by default', () => {
    const onSendMobile = vi.fn(async () => {});
    const { unmount } = render(
      <ConversationPane
        session={makeSession({ draft: 'mobile message' })}
        loading={false}
        locale="zh-TW"
        isPhone={true}
        sendShortcut="enter"
        sidebarOpen={false}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={onSendMobile}
        onControlSession={async () => {}}
      />,
    );

    const mobileTa = screen.getByPlaceholderText('輸入訊息…') as HTMLTextAreaElement;
    expect(mobileTa.getAttribute('enterkeyhint')).toBe('enter');

    // Plain Enter on mobile MUST NOT send
    fireEvent.keyDown(mobileTa, { key: 'Enter', shiftKey: false });
    expect(onSendMobile).not.toHaveBeenCalled();

    // Cmd/Ctrl+Enter still sends (for Bluetooth keyboard users)
    fireEvent.keyDown(mobileTa, { key: 'Enter', metaKey: true });
    expect(onSendMobile).toHaveBeenCalledTimes(1);

    unmount();

    // Desktop Web UI with default sendShortcut='enter' -> Enter sends!
    const onSendDesktop = vi.fn(async () => {});
    render(
      <ConversationPane
        session={makeSession({ draft: 'desktop message' })}
        loading={false}
        locale="zh-TW"
        isPhone={false}
        isTouchOnly={false}
        sendShortcut="enter"
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={onSendDesktop}
        onControlSession={async () => {}}
      />,
    );

    const desktopTa = screen.getByPlaceholderText(/Enter 送出/) as HTMLTextAreaElement;
    expect(desktopTa.getAttribute('enterkeyhint')).toBe('send');

    fireEvent.keyDown(desktopTa, { key: 'Enter', shiftKey: false });
    expect(onSendDesktop).toHaveBeenCalledTimes(1);
  });
});
