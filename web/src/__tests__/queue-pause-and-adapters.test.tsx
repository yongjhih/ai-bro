import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ConversationPane } from '@/components/ConversationPane';
import { NewConversationPane } from '@/components/NewConversationPane';
import {
  getAdapterList,
  getModelOptions,
  registerRuntimeAdapters,
} from '@/lib/model-options';
import type { SessionDetail } from '@/lib/types';

function makeQueuedSession(paused = false, pausedReason: 'editing' | 'manual' | null = null): SessionDetail {
  return {
    id: 'sess-q-1',
    adapterId: 'claude-code',
    projectId: '/Users/dev/demo',
    projectPath: '/Users/dev/demo',
    projectName: 'demo',
    gitBranch: 'main',
    title: 'Queue pause test',
    defaultTitle: 'Queue pause test',
    isRenamed: false,
    lastPreview: 'Running...',
    startedAt: '2027-01-02T00:00:00.000Z',
    lastActivityAt: '2027-01-02T00:05:00.000Z',
    model: 'claude-sonnet-4-5',
    permissionMode: 'default',
    usage: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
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
    pendingQueueCount: 1,
    billing: { mode: 'subscription', provider: 'anthropic' },
    draft: '',
    draftQuoteId: null,
    pinnedMessageIds: [],
    queue: [
      {
        id: 'q-edit-1',
        sessionId: 'sess-q-1',
        text: 'Original queued prompt',
        quoteId: null,
        kind: 'reply',
        payload: null,
        delivery: 'queued',
        paused,
        pausedReason,
        error: null,
        createdAt: '2027-01-02T00:05:01.000Z',
        updatedAt: '2027-01-02T00:05:01.000Z',
      },
    ],
    messages: [],
    timeline: [],
  };
}

afterEach(() => {
  registerRuntimeAdapters([]);
});

describe('Queued message pause & detach while editing', () => {
  it('pauses queued message immediately on Edit, displays detached hint, and resumes on Save or Cancel', async () => {
    const onPatchQueueItem = vi.fn().mockResolvedValue(undefined);

    render(
      <ConversationPane
        session={makeQueuedSession(false, null)}
        loading={false}
        locale="zh-TW"
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={async () => {}}
        onControlSession={async () => {}}
        onPatchQueueItem={onPatchQueueItem}
      />,
    );

    // Click Edit -> immediately calls paused: true, pausedReason: 'editing'
    fireEvent.click(screen.getByTestId('queue-edit-q-edit-1'));
    await waitFor(() => {
      expect(onPatchQueueItem).toHaveBeenCalledWith('sess-q-1', 'q-edit-1', {
        paused: true,
        pausedReason: 'editing',
      });
    });

    expect(screen.getByTestId('queue-editing-paused-hint')).toBeTruthy();

    // Edit text and Save -> sends updated text + paused: false to rejoin queue
    const editBox = screen.getByDisplayValue('Original queued prompt');
    fireEvent.change(editBox, { target: { value: 'Updated queued prompt' } });
    fireEvent.click(screen.getByRole('button', { name: '儲存並排隊' }));

    await waitFor(() => {
      expect(onPatchQueueItem).toHaveBeenCalledWith('sess-q-1', 'q-edit-1', {
        text: 'Updated queued prompt',
        paused: false,
      });
    });
  });

  it('supports manual Pause/Resume button on queued bubbles and shows paused badge', async () => {
    const onPatchQueueItem = vi.fn().mockResolvedValue(undefined);

    const { rerender } = render(
      <ConversationPane
        session={makeQueuedSession(false, null)}
        loading={false}
        locale="en"
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={async () => {}}
        onControlSession={async () => {}}
        onPatchQueueItem={onPatchQueueItem}
      />,
    );

    fireEvent.click(screen.getByTestId('queue-pause-q-edit-1'));
    await waitFor(() => {
      expect(onPatchQueueItem).toHaveBeenCalledWith('sess-q-1', 'q-edit-1', {
        paused: true,
        pausedReason: 'manual',
      });
    });

    rerender(
      <ConversationPane
        session={makeQueuedSession(true, 'manual')}
        loading={false}
        locale="en"
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={async () => {}}
        onControlSession={async () => {}}
        onPatchQueueItem={onPatchQueueItem}
      />,
    );

    expect(screen.getByTestId('queue-paused-badge-q-edit-1')).toBeTruthy();
    fireEvent.click(screen.getByTestId('queue-resume-q-edit-1'));
    await waitFor(() => {
      expect(onPatchQueueItem).toHaveBeenCalledWith('sess-q-1', 'q-edit-1', {
        paused: false,
        pausedReason: null,
      });
    });
  });
});

describe('Dynamic pluggable AI agent adapters (Grok CLI & custom plugins)', () => {
  it('registers runtime adapter manifests and renders Grok + custom CLI adapters & models in NewConversationPane', () => {
    registerRuntimeAdapters([
      {
        id: 'claude-code',
        displayName: 'Claude Code',
        cliBinary: 'claude',
        source: 'builtin',
        models: [{ value: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5' }],
        permissionModes: [{ value: 'default', label: 'Default' }],
      },
      {
        id: 'grok',
        displayName: 'Grok CLI',
        cliBinary: 'grok',
        source: 'builtin',
        models: [
          { value: 'grok-4', label: 'Grok 4' },
          { value: 'grok-3', label: 'Grok 3' },
        ],
        permissionModes: [{ value: 'default', label: 'Default' }],
      },
      {
        id: 'aider',
        displayName: 'Aider CLI',
        cliBinary: 'aider',
        source: 'json',
        models: [{ value: 'deepseek-r1', label: 'DeepSeek R1' }],
        permissionModes: [{ value: 'default', label: 'Default' }],
      },
    ]);

    const adapters = getAdapterList();
    expect(adapters.map((a) => a.id)).toEqual(['claude-code', 'grok', 'aider']);
    expect(getModelOptions('grok', null, 'en').map((m) => m.value)).toContain('grok-4');
    expect(getModelOptions('aider', null, 'en').map((m) => m.value)).toContain('deepseek-r1');

    render(
      <NewConversationPane
        preset={{ source: 'global', adapterId: 'grok' }}
        projects={[]}
        locale="en"
        sidebarOpen={true}
        onToggleSidebar={() => {}}
        onSessionStarted={() => {}}
      />,
    );

    const adapterSelect = screen.getByTestId('new-chat-adapter-select') as HTMLSelectElement;
    const optionValues = Array.from(adapterSelect.options).map((o) => o.value);
    expect(optionValues).toContain('grok');
    expect(optionValues).toContain('aider');
  });
});
