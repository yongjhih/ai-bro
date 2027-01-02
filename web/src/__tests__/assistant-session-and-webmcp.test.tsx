import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AiChatView } from '@/components/WorkspaceViews';
import { MobileBottomDock } from '@/components/MobileBottomDock';
import { SidebarTree } from '@/components/SidebarTree';
import { buildWebUiMcpTools, registerWebUiMcpTools } from '@/lib/webmcp';
import { api } from '@/lib/api';
import type { AssistantInfo, WorkspaceTree } from '@/lib/types';

function makeTree(): WorkspaceTree {
  return {
    projects: [
      {
        id: '/tmp/ai-bro',
        name: 'ai-bro',
        path: '/tmp/ai-bro',
        sessions: [
          {
            id: 'agy:sess-1',
            adapterId: 'agy',
            projectId: '/tmp/ai-bro',
            projectPath: '/tmp/ai-bro',
            projectName: 'ai-bro',
            gitBranch: 'main',
            title: 'Waiting task',
            defaultTitle: 'Waiting task',
            isRenamed: false,
            lastPreview: 'Need input',
            startedAt: '2027-01-02T00:00:00Z',
            lastActivityAt: '2027-01-02T02:00:00Z',
            model: 'gemini-4-neon-high',
            permissionMode: 'default',
            usage: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 },
            attention: 'needs_input',
            attentionAuto: 'needs_input',
            attentionOverridden: false,
            attentionReason: 'waiting_for_user',
            pendingPrompt: null,
            unread: true,
            hibernated: null,
            pinned: false,
            snoozed: false,
            snoozedUntil: null,
            runtimeKind: 'background',
            runtime: null,
            hasDraft: false,
            pendingQueueCount: 0,
          },
        ],
        todos: [],
        unreadCount: 1,
        waitingCount: 1,
        runningCount: 0,
        lastActivityAt: '2027-01-02T02:00:00Z',
      },
    ],
    counts: { total: 1, waiting: 1, unread: 1, running: 0, pinned: 0, snoozed: 0, hibernated: 0, todosOpen: 0 },
    unassignedTodos: [],
    progress: { indexed: 1, total: 1, complete: true, lastScanAt: '2027-01-02T02:00:00Z' },
  };
}

function makeAssistantInfo(overrides: Partial<AssistantInfo> = {}): AssistantInfo {
  return {
    sessionId: null,
    sessionExists: false,
    session: null,
    mcpUrl: 'http://127.0.0.1:3847/mcp',
    mcpConfigPath: '/tmp/.ai-chat/assistant-mcp.json',
    mcpConfig: { mcpServers: { 'ai-chat': { type: 'http', url: 'http://127.0.0.1:3847/mcp' } } },
    stdioConfig: { mcpServers: { 'ai-chat': { command: 'node', args: ['bin/ai-chat.js', 'mcp'] } } },
    mcpTools: [
      { name: 'list_sessions', description: 'List sessions', readOnly: true },
      { name: 'open_view', description: 'Navigate UI', readOnly: false },
    ],
    safetyBoundary: 'Never submit replies or approve permissions on the user’s behalf.',
    ...overrides,
  };
}

describe('Web UI native WebMCP registration (zero ai-proxy)', () => {
  it('registers safe WebMCP tools via navigator.modelContext and blocks reply/approve tools', async () => {
    const registered: Array<{ name: string; execute: (args?: Record<string, unknown>) => Promise<unknown> }> = [];
    const unregistered: string[] = [];
    const onOpenView = vi.fn();
    const onAddTodo = vi.fn(async () => {});

    const origModelContext = (navigator as Navigator & { modelContext?: unknown }).modelContext;
    Object.defineProperty(navigator, 'modelContext', {
      configurable: true,
      value: {
        registerTool: (tool: { name: string; execute: (args?: Record<string, unknown>) => Promise<unknown> }) => {
          registered.push(tool);
          return { unregister: () => unregistered.push(tool.name) };
        },
      },
    });

    try {
      const reg = registerWebUiMcpTools({
        getTree: () => makeTree(),
        getUiState: () => ({
          view: 'ai-chat',
          activeSessionId: 'agy:sess-1',
          locale: 'zh-TW',
          isPhone: true,
          assistantSessionId: 'agy:sess-1',
        }),
        onOpenView,
        onAddTodo,
      });

      expect(reg.nativeModelContextSupported).toBe(true);
      expect(registered.map((t) => t.name)).toContain('ai_chat_open_view');
      expect(registered.map((t) => t.name)).toContain('ai_chat_list_sessions');
      expect(registered.some((t) => /reply|approve|send/i.test(t.name))).toBe(false);

      const listTool = registered.find((t) => t.name === 'ai_chat_list_sessions')!;
      const listed = (await listTool.execute({ waiting: true })) as { total: number; sessions: Array<{ id: string }> };
      expect(listed.total).toBe(1);
      expect(listed.sessions[0].id).toBe('agy:sess-1');

      const openTool = registered.find((t) => t.name === 'ai_chat_open_view')!;
      await openTool.execute({ sessionId: 'agy:sess-1', messageId: 'm-1' });
      expect(onOpenView).toHaveBeenCalledWith({
        view: undefined,
        sessionId: 'agy:sess-1',
        messageId: 'm-1',
      });

      reg.unregister();
      expect(unregistered.length).toBe(registered.length);
    } finally {
      Object.defineProperty(navigator, 'modelContext', {
        configurable: true,
        value: origModelContext,
      });
    }
  });
});

describe('AiChatView dedicated session setup (works on remote clients without ai-proxy)', () => {
  it('renders dedicated session launcher and existing session binder with zero ai-proxy links', async () => {
    const spy = vi.spyOn(api, 'configureAssistantSession').mockResolvedValue({
      ok: true,
      mode: 'bound',
      ...makeAssistantInfo({ sessionId: 'agy:sess-1', sessionExists: true }),
    });
    const onAssistantBound = vi.fn();
    const webmcpTools = buildWebUiMcpTools({
      getTree: () => makeTree(),
      getUiState: () => ({
        view: 'ai-chat',
        activeSessionId: null,
        locale: 'zh-TW',
        isPhone: false,
        assistantSessionId: null,
      }),
      onOpenView: () => {},
      onAddTodo: async () => {},
    }).map((t) => ({ name: t.name, description: t.description, readOnly: t.readOnly }));

    render(
      <AiChatView
        locale="zh-TW"
        isPhone={false}
        tree={makeTree()}
        assistantInfo={makeAssistantInfo()}
        webmcpTools={webmcpTools}
        nativeWebMcpSupported={false}
        onToggleSidebar={() => {}}
        onAssistantBound={onAssistantBound}
      />,
    );

    // Must NOT link out to ai-proxy dashboard
    expect(document.querySelector('a[href*="ai-proxy"]')).toBeNull();
    expect(screen.getByTestId('assistant-mcp-status-card').textContent).toContain('http://127.0.0.1:3847/mcp');
    expect(screen.getByTestId('webmcp-status-badge').textContent).toContain('WebMCP: 6 tools');

    // Clicking "設為助理" binds existing session directly
    fireEvent.click(screen.getByTestId('bind-assistant-session-agy:sess-1'));
    await waitFor(() => {
      expect(spy).toHaveBeenCalledWith({ sessionId: 'agy:sess-1' });
      expect(onAssistantBound).toHaveBeenCalledTimes(1);
    });
    spy.mockRestore();
  });

  it('removes standalone AI Assistant nav tab and pins the dedicated AI Assistant entry at top of SidebarTree', () => {
    const opened: boolean[] = [];
    render(
      <>
        <SidebarTree
          open={true}
          width={312}
          tree={makeTree()}
          loading={false}
          activeSessionId={null}
          activeView="chat"
          locale="zh-TW"
          dark={true}
          assistantInfo={makeAssistantInfo({
            sessionId: 'agy:sess-1',
            sessionExists: true,
            session: makeTree().projects[0].sessions[0],
          })}
          onOpenAssistant={(manage) => opened.push(Boolean(manage))}
          onSelectSession={() => {}}
          onSelectView={() => {}}
          onToggleTheme={() => {}}
          onAddTodo={async () => {}}
          onToggleTodo={async () => {}}
          onDeleteTodo={async () => {}}
        />
        <MobileBottomDock
          activeView="chat"
          locale="zh-TW"
          waitingCount={1}
          onSelectView={() => {}}
        />
      </>,
    );

    // Top nav and mobile dock have only 2 tabs (Chats + Usage), NO standalone AI Assistant tab
    expect(screen.getByTestId('sidebar-top-nav').querySelectorAll('button').length).toBe(2);
    expect(screen.queryByTestId('mobile-dock-tab-ai-chat')).toBeNull();
    expect(screen.getByTestId('mobile-dock-tab-chat')).toBeTruthy();
    expect(screen.getByTestId('mobile-dock-tab-usage')).toBeTruthy();

    // Pinned dedicated AI Assistant entry sits at top of conversation list
    expect(screen.getByTestId('sidebar-assistant-entry')).toBeTruthy();
    fireEvent.click(screen.getByTestId('sidebar-assistant-open-btn'));
    fireEvent.click(screen.getByTestId('sidebar-assistant-manage-btn'));
    expect(opened).toEqual([false, true]);
  });
});
