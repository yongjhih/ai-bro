import { api } from './api';
import type { Locale } from './i18n';
import type { WorkspaceTree } from './types';

export interface WebMcpToolDescriptor {
  name: string;
  description: string;
  readOnly: boolean;
  inputSchema: Record<string, unknown>;
  execute: (args?: Record<string, unknown>) => Promise<unknown>;
}

export interface WebMcpBridgeContext {
  getTree: () => WorkspaceTree | null;
  getUiState: () => {
    view: string;
    activeSessionId: string | null;
    locale: Locale;
    isPhone: boolean;
    assistantSessionId: string | null;
  };
  onOpenView: (target: { view?: string; sessionId?: string | null; messageId?: string | null }) => void;
  onAddTodo: (payload: { title: string; projectId?: string | null }) => Promise<void>;
}

export interface WebMcpRegistrationResult {
  nativeModelContextSupported: boolean;
  tools: Array<{ name: string; description: string; readOnly: boolean }>;
  unregister: () => void;
}

interface NavigatorModelContext {
  registerTool?: (tool: {
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
    annotations?: Record<string, unknown>;
    execute: (args?: Record<string, unknown>) => Promise<unknown>;
  }) => { unregister?: () => void } | void;
  unregisterTool?: (name: string) => void;
}

/**
 * Registers safe WebMCP (MCP Pages) tools directly inside the live ai-chat Web UI
 * using standard `navigator.modelContext` (when available) without requiring ai-proxy.
 *
 * SAFETY BOUNDARY (NON-NEGOTIABLE):
 * Never registers any tool that submits replies or approves permission prompts on the user's behalf.
 */
export function buildWebUiMcpTools(ctx: WebMcpBridgeContext): WebMcpToolDescriptor[] {
  return [
    {
      name: 'ai_chat_get_ui_state',
      description: 'Read the current live Web UI view, active session ID, locale, and waiting/unread counts.',
      readOnly: true,
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      async execute() {
        const ui = ctx.getUiState();
        const tree = ctx.getTree();
        return {
          ...ui,
          counts: tree?.counts || { total: 0, waiting: 0, unread: 0, running: 0, pinned: 0, snoozed: 0, hibernated: 0, todosOpen: 0 },
        };
      },
    },
    {
      name: 'ai_chat_list_sessions',
      description: 'List AI coding sessions visible in the Web UI (optionally filtering by waiting or unread).',
      readOnly: true,
      inputSchema: {
        type: 'object',
        properties: {
          waiting: { type: 'boolean', description: 'Only include sessions waiting for input or approval.' },
          unread: { type: 'boolean', description: 'Only include unread sessions.' },
          limit: { type: 'number', description: 'Maximum sessions to return (default 30).' },
        },
        additionalProperties: false,
      },
      async execute(args = {}) {
        const tree = ctx.getTree();
        let list = (tree?.projects || []).flatMap((p) => p.sessions);
        if (args.waiting) {
          list = list.filter((s) => s.attention === 'needs_input' || s.attention === 'needs_approval');
        }
        if (args.unread) {
          list = list.filter((s) => s.unread);
        }
        const limit = typeof args.limit === 'number' && args.limit > 0 ? Math.min(args.limit, 100) : 30;
        return {
          total: list.length,
          sessions: list.slice(0, limit).map((s) => ({
            id: s.id,
            title: s.title,
            adapterId: s.adapterId,
            projectName: s.projectName,
            attention: s.attention,
            unread: s.unread,
            hibernated: Boolean(s.hibernated),
            lastActivityAt: s.lastActivityAt,
          })),
        };
      },
    },
    {
      name: 'ai_chat_search_workspace',
      description: 'Search messages, sessions, and to-dos across the ai-chat workspace.',
      readOnly: true,
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search keywords.' },
          sessionId: { type: 'string', description: 'Optional session ID to scope search.' },
        },
        required: ['query'],
        additionalProperties: false,
      },
      async execute(args = {}) {
        const q = String(args.query || '').trim();
        if (!q) return { query: '', total: 0, results: [] };
        return api.search(q, typeof args.sessionId === 'string' ? args.sessionId : null);
      },
    },
    {
      name: 'ai_chat_get_usage',
      description: 'Read global token usage, estimated cost, and subscription billing summary.',
      readOnly: true,
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string', description: 'Optional session ID for per-session usage.' },
        },
        additionalProperties: false,
      },
      async execute(args = {}) {
        return api.usage(typeof args.sessionId === 'string' ? args.sessionId : null);
      },
    },
    {
      name: 'ai_chat_open_view',
      description:
        'Navigate the live ai-chat Web UI to a specific session, message, or top-level view (chat, usage, ai-chat, hibernation).',
      readOnly: false,
      inputSchema: {
        type: 'object',
        properties: {
          view: { type: 'string', enum: ['chat', 'usage', 'ai-chat', 'hibernation'] },
          sessionId: { type: 'string', description: 'Session ID to open in the conversation pane.' },
          messageId: { type: 'string', description: 'Optional message ID to highlight and scroll to.' },
        },
        additionalProperties: false,
      },
      async execute(args = {}) {
        const target = {
          view: typeof args.view === 'string' ? args.view : undefined,
          sessionId: typeof args.sessionId === 'string' ? args.sessionId : null,
          messageId: typeof args.messageId === 'string' ? args.messageId : null,
        };
        ctx.onOpenView(target);
        return { navigated: true, ...target };
      },
    },
    {
      name: 'ai_chat_add_todo',
      description: 'Add a workspace to-do item in the project tree (read/organize helper only).',
      readOnly: false,
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'To-do item title.' },
          projectId: { type: 'string', description: 'Optional project path.' },
        },
        required: ['title'],
        additionalProperties: false,
      },
      async execute(args = {}) {
        const title = String(args.title || '').trim();
        if (!title) throw new Error('title is required');
        await ctx.onAddTodo({
          title,
          projectId: typeof args.projectId === 'string' ? args.projectId : null,
        });
        return { ok: true, title };
      },
    },
  ];
}

export function registerWebUiMcpTools(ctx: WebMcpBridgeContext): WebMcpRegistrationResult {
  const tools = buildWebUiMcpTools(ctx);
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { modelContext?: NavigatorModelContext }) : null;
  const modelContext = nav?.modelContext;
  const nativeModelContextSupported = Boolean(modelContext && typeof modelContext.registerTool === 'function');
  const disposers: Array<() => void> = [];

  if (nativeModelContextSupported && modelContext?.registerTool) {
    for (const tool of tools) {
      try {
        const handle = modelContext.registerTool({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema,
          annotations: {
            readOnlyHint: tool.readOnly,
            destructiveHint: false,
            idempotentHint: tool.readOnly,
            openWorldHint: false,
          },
          execute: tool.execute,
        });
        if (handle && typeof handle.unregister === 'function') {
          disposers.push(() => handle.unregister?.());
        } else if (typeof modelContext.unregisterTool === 'function') {
          disposers.push(() => modelContext.unregisterTool?.(tool.name));
        }
      } catch {
        // Ignore duplicate/unsupported registration errors gracefully
      }
    }
  }

  const summaryTools = tools.map((t) => ({
    name: t.name,
    description: t.description,
    readOnly: t.readOnly,
  }));

  if (typeof window !== 'undefined') {
    (window as Window & { __AI_CHAT_WEBMCP__?: unknown }).__AI_CHAT_WEBMCP__ = {
      nativeModelContextSupported,
      tools: summaryTools,
    };
  }

  return {
    nativeModelContextSupported,
    tools: summaryTools,
    unregister() {
      for (const dispose of disposers) {
        try {
          dispose();
        } catch {
          // ignore
        }
      }
    },
  };
}
