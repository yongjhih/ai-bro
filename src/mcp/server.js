import readline from 'node:readline';
import { searchWorkspace } from '../services/search.js';
import { getTimeline, getUsageAnalytics } from '../services/analytics.js';

/**
 * Zero-dependency MCP (Model Context Protocol) JSON-RPC 2.0 server.
 * Supports BOTH:
 *   1. Pure server mode (`ai-chat mcp`, stdio OR HTTP `/mcp`)
 *   2. Web-connected mode (`ai-chat mcp --with-web`, dispatching `open_view` to live browser UI)
 *
 * SAFETY BOUNDARY (NON-NEGOTIABLE):
 * AI agents may inspect sessions, manage to-dos, rename/mark sessions, and open views,
 * but NO tool is exposed to submit replies or approve permission prompts on the user's behalf.
 */
export function getMcpToolDefinitions() {
  return [
    {
      name: 'list_sessions',
      description: 'List AI coding sessions with project, attention state, unread flag, and hibernation status.',
      inputSchema: {
        type: 'object',
        properties: {
          waiting: { type: 'boolean', description: 'Only return sessions waiting for reply or approval.' },
          unread: { type: 'boolean', description: 'Only return unread sessions.' },
          projectId: { type: 'string', description: 'Optional project path filter.' },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    {
      name: 'get_session',
      description: 'Read a single session detail including recent messages, pending prompts, timeline, and usage.',
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string', description: 'Session ID or prefix.' },
          tail: { type: 'number', description: 'Number of most recent messages to include (default 30).' },
        },
        required: ['sessionId'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    {
      name: 'search_workspace',
      description: 'Search across a single session or all sessions and to-dos.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          sessionId: { type: 'string' },
          limit: { type: 'number' },
        },
        required: ['query'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    {
      name: 'get_timeline',
      description: 'Get chronological timeline events for one session or globally.',
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
          limit: { type: 'number' },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    {
      name: 'get_usage',
      description: 'Get token counts, estimated USD cost, and auto-detected billing mode (single session or global).',
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    {
      name: 'list_todos',
      description: 'List workspace to-do items stored in the project tree.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    {
      name: 'add_todo',
      description: 'Add a to-do item to the workspace tree. Invoke only when requested by the human user.',
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          projectId: { type: 'string' },
          sessionId: { type: 'string' },
          links: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                type: { type: 'string', enum: ['jira', 'github', 'url'] },
                key: { type: 'string' },
                url: { type: 'string' },
              },
              required: ['type', 'url'],
            },
          },
        },
        required: ['title'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    {
      name: 'update_todo',
      description: 'Update a to-do item (title, done, pinned, snoozedUntil). Invoke only when requested by the user.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          done: { type: 'boolean' },
          pinned: { type: 'boolean' },
        },
        required: ['id'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    {
      name: 'rename_session',
      description: 'Rename a session title directly (no alias/codename). Invoke only when requested by the user.',
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
          title: { type: 'string' },
        },
        required: ['sessionId', 'title'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    {
      name: 'open_view',
      description: 'Open a specific session or workspace view (search, timeline, usage) in the user’s ai-chat Web UI. Never submits replies or approvals.',
      inputSchema: {
        type: 'object',
        properties: {
          view: { type: 'string', enum: ['chat', 'search', 'timeline', 'usage', 'ai-chat'] },
          sessionId: { type: 'string' },
          messageId: { type: 'string' },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
  ];
}

export async function handleMcpJsonRpc(
  request,
  { index, store, registry, extensionManager = null, onOpenView = null },
) {
  const id = request.id ?? null;
  const method = request.method;
  const params = request.params || {};

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2025-03-26',
        capabilities: { tools: {} },
        serverInfo: { name: 'ai-chat', version: '0.1.0' },
      },
    };
  }

  if (method === 'notifications/initialized') {
    return null;
  }

  if (method === 'tools/list') {
    const extTools = extensionManager ? extensionManager.getMcpToolDefinitions() : [];
    return {
      jsonrpc: '2.0',
      id,
      result: { tools: [...getMcpToolDefinitions(), ...extTools] },
    };
  }

  if (method === 'tools/call') {
    const name = params.name;
    const args = params.arguments || {};

    try {
      let data;
      if (name === 'list_sessions') {
        data = index.listSessions({
          waiting: Boolean(args.waiting),
          unread: Boolean(args.unread),
          projectId: args.projectId || null,
        });
      } else if (name === 'get_session') {
        const match = index
          .listSessions()
          .find((s) => s.id === args.sessionId || s.id.startsWith(args.sessionId));
        if (!match) throw new Error(`Session not found: ${args.sessionId}`);
        const detail = await index.getSessionDetail(match.id);
        const tail = Number(args.tail || 30);
        data = { ...detail, messages: detail.messages.slice(-tail) };
      } else if (name === 'search_workspace') {
        data = await searchWorkspace({
          index,
          store,
          query: args.query,
          sessionId: args.sessionId || null,
          limit: args.limit || 50,
        });
      } else if (name === 'get_timeline') {
        data = await getTimeline({ index, sessionId: args.sessionId || null, limit: args.limit || 100 });
      } else if (name === 'get_usage') {
        data = await getUsageAnalytics({ index, registry, sessionId: args.sessionId || null });
      } else if (name === 'list_todos') {
        data = store.listTodos();
      } else if (name === 'add_todo') {
        data = store.addTodo(args);
      } else if (name === 'update_todo') {
        data = store.updateTodo(args.id, args);
        if (!data) throw new Error(`Todo not found: ${args.id}`);
      } else if (name === 'rename_session') {
        data = store.updateSessionMeta(args.sessionId, { title: args.title });
      } else if (name === 'open_view') {
        const target = {
          view: args.view || (args.sessionId ? 'chat' : 'chat'),
          sessionId: args.sessionId || null,
          messageId: args.messageId || null,
        };
        if (onOpenView) await onOpenView(target);
        data = { opened: true, ...target };
      } else if (extensionManager) {
        const extRes = await extensionManager.callMcpTool(name, args);
        if (extRes.found) {
          data = extRes.result;
        } else {
          throw new Error(
            `Tool "${name}" is not available. AI agents cannot submit replies or approve permission prompts on the user's behalf.`,
          );
        }
      } else {
        // Explicit safety guard in case an agent attempts a forbidden tool name
        throw new Error(
          `Tool "${name}" is not available. AI agents cannot submit replies or approve permission prompts on the user's behalf.`,
        );
      }

      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
          structuredContent: typeof data === 'object' && data !== null && !Array.isArray(data) ? data : { items: data },
        },
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: err.message || String(err) }],
        },
      };
    }
  }

  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

/**
 * Starts a newline-delimited JSON-RPC stdio MCP loop (`ai-chat mcp`).
 */
export function startMcpStdioServer(ctx, input = process.stdin, output = process.stdout) {
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const req = JSON.parse(trimmed);
      const res = await handleMcpJsonRpc(req, ctx);
      if (res) {
        output.write(`${JSON.stringify(res)}\n`);
      }
    } catch (err) {
      output.write(
        `${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: err.message } })}\n`,
      );
    }
  });
  return rl;
}
