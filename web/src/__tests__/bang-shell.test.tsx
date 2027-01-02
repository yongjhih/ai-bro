import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  extractRecentShellCommands,
  formatShellQuoteForAi,
  interleaveShellRuns,
  parseBangCommand,
} from '@/lib/bang-command';
import { ConversationPane } from '@/components/ConversationPane';
import type { SessionDetail, ShellRun } from '@/lib/types';

function makeSession(overrides: Partial<SessionDetail> = {}): SessionDetail {
  return {
    id: 'sess-bang-1',
    adapterId: 'claude-code',
    projectId: '/Users/dev/demo-repo',
    projectPath: '/Users/dev/demo-repo',
    projectName: 'demo-repo',
    gitBranch: 'main',
    title: 'Bang shell test session',
    defaultTitle: 'Bang shell test session',
    isRenamed: false,
    lastPreview: 'Ready',
    startedAt: '2027-01-02T00:00:00.000Z',
    lastActivityAt: '2027-01-02T00:05:00.000Z',
    model: 'claude-sonnet-4-5',
    permissionMode: 'default',
    usage: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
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
    runtimeKind: 'iterm',
    runtime: null,
    hasDraft: false,
    pendingQueueCount: 0,
    billing: { mode: 'subscription', provider: 'anthropic' },
    draft: '',
    draftQuoteId: null,
    pinnedMessageIds: [],
    queue: [],
    shellRuns: [],
    messages: [
      {
        id: 'm1',
        parentId: null,
        role: 'assistant',
        side: 'left',
        timestamp: '2027-01-02T00:01:00.000Z',
        text: 'Ready when you are.',
        blocks: [{ type: 'text', text: 'Ready when you are.' }],
      },
    ],
    timeline: [],
    ...overrides,
  };
}

describe('parseBangCommand & shell helpers', () => {
  it('detects leading ! as shell mode and ignores mid-text !', () => {
    expect(parseBangCommand('!git status')).toEqual({ isShellMode: true, command: 'git status' });
    expect(parseBangCommand('!')).toEqual({ isShellMode: true, command: '' });
    expect(parseBangCommand('!   ls -la  ')).toEqual({ isShellMode: true, command: 'ls -la' });
    expect(parseBangCommand('Hello world!')).toEqual({ isShellMode: false, command: '' });
    expect(parseBangCommand(' !not-leading')).toEqual({ isShellMode: false, command: '' });
  });

  it('formats shell run quotes cleanly for AI and deduplicates recent commands', () => {
    const run: ShellRun = {
      id: 'r1',
      sessionId: 'sess-bang-1',
      command: 'npm test',
      cwd: '/Users/dev/demo-repo',
      status: 'failed',
      output: 'FAIL test/a.test.js',
      exitCode: 1,
      durationMs: 420,
      createdAt: '2027-01-02T00:02:00.000Z',
    };
    const quoted = formatShellQuoteForAi(run);
    expect(quoted).toContain('$ npm test (exit 1)');
    expect(quoted).toContain('FAIL test/a.test.js');

    const recent = extractRecentShellCommands([
      { ...run, id: 'r1', command: 'git status' },
      { ...run, id: 'r2', command: 'npm test' },
      { ...run, id: 'r3', command: 'git status' },
    ]);
    expect(recent).toEqual(['git status', 'npm test']);
  });

  it('interleaves shell runs chronologically with conversation messages', () => {
    const msgs = [
      { id: 'm1', ts: '2027-01-02T00:01:00.000Z' },
      { id: 'm2', ts: '2027-01-02T00:05:00.000Z' },
    ];
    const runs: ShellRun[] = [
      {
        id: 'r-mid',
        sessionId: 's',
        command: 'pwd',
        cwd: '/tmp',
        status: 'completed',
        output: '/tmp',
        exitCode: 0,
        durationMs: 12,
        createdAt: '2027-01-02T00:03:00.000Z',
      },
      {
        id: 'r-end',
        sessionId: 's',
        command: 'ls',
        cwd: '/tmp',
        status: 'completed',
        output: 'README.md',
        exitCode: 0,
        durationMs: 9,
        createdAt: '2027-01-02T00:06:00.000Z',
      },
    ];
    const merged = interleaveShellRuns(msgs, runs, (m) => m.ts, true);
    expect(merged.map((x) => (x.kind === 'shell' ? x.run.id : x.item.id))).toEqual([
      'm1',
      'r-mid',
      'm2',
      'r-end',
    ]);
  });
});

describe('ConversationPane ! shell command mode', () => {
  it('switches composer to Shell mode on leading !, suppresses / slash menu, and executes locally instead of sending to AI', async () => {
    const onSendMessage = vi.fn().mockResolvedValue(undefined);
    const onRunShellCommand = vi.fn().mockResolvedValue(undefined);

    render(
      <ConversationPane
        session={makeSession()}
        loading={false}
        locale="en"
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={onSendMessage}
        onControlSession={async () => {}}
        onRunShellCommand={onRunShellCommand}
      />,
    );

    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;
    // Type `!ls /tmp` — must enter Shell mode AND NOT open slash command popover on `/tmp`
    fireEvent.change(textarea, { target: { value: '!ls /tmp' } });

    expect(screen.getByTestId('shell-mode-banner')).toBeTruthy();
    expect(screen.queryByTestId('slash-command-popover')).toBeNull();
    expect(screen.getByTestId('composer-run-shell-btn')).toBeTruthy();

    // IME composition Enter must be ignored!
    fireEvent.keyDown(textarea, { key: 'Enter', isComposing: true, keyCode: 229 });
    expect(onRunShellCommand).not.toHaveBeenCalled();

    // Normal Enter executes shell command and NEVER calls onSendMessage
    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(onRunShellCommand).toHaveBeenCalledWith('sess-bang-1', 'ls /tmp');
    expect(onSendMessage).not.toHaveBeenCalled();
  });

  it('toggles ! shell mode via toolbar button and renders ShellRunCard with Quote to AI, Re-run, and Delete', () => {
    const onRunShellCommand = vi.fn().mockResolvedValue(undefined);
    const onDeleteShellRun = vi.fn().mockResolvedValue(undefined);
    const run: ShellRun = {
      id: 'run-42',
      sessionId: 'sess-bang-1',
      command: 'git status -s',
      cwd: '/Users/dev/demo-repo',
      status: 'completed',
      output: ' M src/index.ts',
      exitCode: 0,
      durationMs: 35,
      createdAt: '2027-01-02T00:02:00.000Z',
    };

    render(
      <ConversationPane
        session={makeSession({ shellRuns: [run] })}
        loading={false}
        locale="en"
        sidebarOpen={true}
        highlightMessageId={null}
        onToggleSidebar={() => {}}
        onPatchSession={async () => {}}
        onSendMessage={async () => {}}
        onControlSession={async () => {}}
        onRunShellCommand={onRunShellCommand}
        onDeleteShellRun={onDeleteShellRun}
      />,
    );

    // Card renders command & output
    expect(screen.getByTestId('shell-run-card-run-42')).toBeTruthy();
    expect(screen.getByTestId('shell-run-output-run-42').textContent).toContain('M src/index.ts');

    // Quote to AI inserts formatted output into composer (NOT in shell mode)
    fireEvent.click(screen.getByTestId('shell-quote-btn-run-42'));
    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;
    expect(textarea.value).toContain('$ git status -s');
    expect(textarea.value).toContain('M src/index.ts');
    expect(textarea.value.startsWith('!')).toBe(false);

    // Re-run executes same command
    fireEvent.click(screen.getByTestId('shell-rerun-btn-run-42'));
    expect(onRunShellCommand).toHaveBeenCalledWith('sess-bang-1', 'git status -s');

    // Delete removes run
    fireEvent.click(screen.getByTestId('shell-delete-btn-run-42'));
    expect(onDeleteShellRun).toHaveBeenCalledWith('sess-bang-1', 'run-42');

    // Toolbar `! Shell` toggle activates shell mode
    fireEvent.change(textarea, { target: { value: '' } });
    fireEvent.click(screen.getByTestId('bang-command-trigger-btn'));
    expect(textarea.value).toBe('!');
    expect(screen.getByTestId('shell-mode-banner')).toBeTruthy();
  });
});
