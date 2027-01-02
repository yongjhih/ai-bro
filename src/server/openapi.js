export const API_VERSION = 'v1';

/**
 * Generates a standards-compliant OpenAPI 3.1.0 specification for ai-chat's
 * versioned `/api/v1/*` HTTP + SSE contract with zero runtime dependencies.
 */
export function buildOpenApiSpec({
  version = '0.1.0',
  serverUrl = 'http://127.0.0.1:3847',
  adapters = [],
  extensions = [],
} = {}) {
  const adapterIds = adapters.map((a) => a.id).filter(Boolean);

  return {
    openapi: '3.1.0',
    info: {
      title: 'ai-chat Local Session Gateway API',
      version,
      summary: 'Local-first REST & SSE API for managing concurrent AI coding sessions',
      description:
        'Versioned API (`/api/v1/*`) exposed by ai-chat. Enables third-party Web UIs, native apps, TUIs, and extensions to inspect sessions, queue & pause replies, execute local `!` shell commands, manage todos/hibernation, and subscribe to real-time SSE event envelopes with `Last-Event-ID` replay.',
      license: { name: 'MIT' },
    },
    servers: [{ url: serverUrl, description: 'Local ai-chat server' }],
    security: [{}, { bearerAuth: [] }],
    tags: [
      { name: 'Meta', description: 'Health, capabilities, OpenAPI contract, adapters & skills' },
      { name: 'Sessions', description: 'Multi-tool session tree, detail, replies, controls & shell runs' },
      { name: 'Queue', description: 'Persistent outbound delivery queue with edit-pause & retry' },
      { name: 'Workspace', description: 'Search, usage analytics, hibernation, todos & settings' },
      { name: 'Events', description: 'Unified SSE event stream with Last-Event-ID replay' },
      { name: 'Auth', description: 'Local origin consent & WebAuthn Passkey authentication' },
    ],
    paths: {
      '/api/v1/health': {
        get: {
          tags: ['Meta'],
          operationId: 'getHealth',
          summary: 'Server health, TLS status, LAN URLs, and running session count',
          responses: {
            200: {
              description: 'Healthy server status',
              content: { 'application/json': { schema: { type: 'object' } } },
            },
          },
        },
      },
      '/api/v1/capabilities': {
        get: {
          tags: ['Meta'],
          operationId: 'getCapabilities',
          summary: 'Server API version, transports, features, adapters, and plugin metadata',
          responses: {
            200: {
              description: 'Server capabilities manifest',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ServerCapabilities' },
                },
              },
            },
          },
        },
      },
      '/api/v1/openapi.json': {
        get: {
          tags: ['Meta'],
          operationId: 'getOpenApiSpec',
          summary: 'OpenAPI 3.1.0 machine-readable contract',
          responses: {
            200: {
              description: 'OpenAPI 3.1.0 JSON document',
              content: { 'application/json': { schema: { type: 'object' } } },
            },
          },
        },
      },
      '/api/v1/adapters': {
        get: {
          tags: ['Meta'],
          operationId: 'listAdapters',
          summary: 'List all registered built-in, JSON declarative, and ESM plugin adapters',
          responses: {
            200: {
              description: 'Adapter manifests and plugin directory locations',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      adapters: {
                        type: 'array',
                        items: { $ref: '#/components/schemas/AdapterManifest' },
                      },
                      pluginDirs: { type: 'object' },
                      errors: { type: 'array', items: { type: 'object' } },
                    },
                  },
                },
              },
            },
          },
        },
      },
      '/api/v1/assistant': {
        get: {
          tags: ['Assistant'],
          operationId: 'getAssistantInfo',
          summary: 'Inspect the dedicated AI Assistant session and built-in MCP configuration (no ai-proxy required)',
          responses: {
            200: {
              description: 'Dedicated assistant session binding, MCP endpoint, and safe tool catalog',
              content: { 'application/json': { schema: { type: 'object' } } },
            },
          },
        },
      },
      '/api/v1/assistant/session': {
        post: {
          tags: ['Assistant'],
          operationId: 'configureAssistantSession',
          summary: 'Start a dedicated AI Assistant session wired to /mcp, or bind/unbind an existing session',
          requestBody: {
            required: false,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    sessionId: { type: ['string', 'null'] },
                    action: { type: 'string', enum: ['unbind'] },
                    adapterId: { type: 'string' },
                    projectPath: { type: 'string' },
                    model: { type: 'string' },
                    permissionMode: { type: 'string' },
                    prompt: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: {
            200: { description: 'Updated dedicated assistant session binding' },
            422: { description: 'Selected adapter CLI unavailable on this host' },
          },
        },
      },
      '/api/v1/skills': {
        get: {
          tags: ['Meta'],
          operationId: 'listSkills',
          summary: 'Discover read-only local and project SKILL.md / slash commands',
          parameters: [
            {
              name: 'projectPath',
              in: 'query',
              required: false,
              schema: { type: 'string' },
            },
          ],
          responses: {
            200: {
              description: 'Discovered local skills',
              content: { 'application/json': { schema: { type: 'object' } } },
            },
          },
        },
      },
      '/api/v1/events': {
        get: {
          tags: ['Events'],
          operationId: 'streamEvents',
          summary: 'Subscribe to unified v1 SSE event envelopes (supports Last-Event-ID replay)',
          parameters: [
            {
              name: 'Last-Event-ID',
              in: 'header',
              required: false,
              schema: { type: 'string' },
              description: 'Replay buffered events strictly after this event ID',
            },
            {
              name: 'lastEventId',
              in: 'query',
              required: false,
              schema: { type: 'string' },
            },
          ],
          responses: {
            200: {
              description: 'text/event-stream emitting SseEventEnvelope JSON payloads',
              content: {
                'text/event-stream': {
                  schema: { $ref: '#/components/schemas/SseEventEnvelope' },
                },
              },
            },
          },
        },
      },
      '/api/v1/tree': {
        get: {
          tags: ['Sessions'],
          operationId: 'getWorkspaceTree',
          summary: 'Get unified project/session/todo workspace tree',
          responses: {
            200: {
              description: 'Workspace tree',
              content: { 'application/json': { schema: { type: 'object' } } },
            },
          },
        },
      },
      '/api/v1/sessions': {
        get: {
          tags: ['Sessions'],
          operationId: 'listSessions',
          summary: 'List indexed sessions across all adapters with optional filters',
          parameters: [
            { name: 'projectId', in: 'query', schema: { type: 'string' } },
            { name: 'attention', in: 'query', schema: { type: 'string' } },
            { name: 'unread', in: 'query', schema: { type: 'boolean' } },
            { name: 'waiting', in: 'query', schema: { type: 'boolean' } },
            { name: 'pinned', in: 'query', schema: { type: 'boolean' } },
          ],
          responses: {
            200: {
              description: 'Filtered session summaries',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      sessions: {
                        type: 'array',
                        items: { $ref: '#/components/schemas/SessionSummary' },
                      },
                      progress: { type: 'object' },
                    },
                  },
                },
              },
            },
          },
        },
      },
      '/api/v1/sessions/new': {
        post: {
          tags: ['Sessions'],
          operationId: 'createSession',
          summary: 'Launch a new AI coding session (headless or in terminal) for any registered adapter',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['projectPath'],
                  properties: {
                    projectPath: { type: 'string' },
                    adapterId: {
                      type: 'string',
                      ...(adapterIds.length > 0 ? { examples: adapterIds } : {}),
                    },
                    prompt: { type: 'string' },
                    mode: { type: 'string', enum: ['headless', 'terminal'] },
                    model: { type: 'string' },
                    permissionMode: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: {
            200: { description: 'Session launched' },
            400: { description: 'Invalid project directory' },
          },
        },
      },
      '/api/v1/sessions/{id}': {
        get: {
          tags: ['Sessions'],
          operationId: 'getSession',
          summary: 'Get session detail, paginated messages, queue, shellRuns, and extracted resources',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'limit', in: 'query', schema: { type: 'integer' } },
            { name: 'before', in: 'query', schema: { type: 'integer' } },
            { name: 'fromIndex', in: 'query', schema: { type: 'integer' } },
          ],
          responses: {
            200: {
              description: 'Session detail',
              content: {
                'application/json': { schema: { $ref: '#/components/schemas/SessionDetail' } },
              },
            },
            404: { description: 'Session not found' },
          },
        },
        patch: {
          tags: ['Sessions'],
          operationId: 'patchSession',
          summary: 'Update ai-chat session metadata (title, unread, pinned, snoozedUntil, draft, avatar, chatTheme)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: true,
            content: { 'application/json': { schema: { type: 'object' } } },
          },
          responses: { 200: { description: 'Updated session metadata' } },
        },
      },
      '/api/v1/sessions/{id}/messages': {
        post: {
          tags: ['Sessions'],
          operationId: 'sendMessage',
          summary: 'Send or queue a reply, choice selection, or approval response to a session',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    text: { type: 'string' },
                    quoteId: { type: ['string', 'null'] },
                    kind: {
                      type: 'string',
                      enum: ['reply', 'choice', 'approve', 'deny'],
                    },
                    payload: { type: ['object', 'null'] },
                  },
                },
              },
            },
          },
          responses: {
            200: { description: 'Delivered or queued' },
            409: { description: 'Delivery failed (persisted in queue for retry)' },
          },
        },
      },
      '/api/v1/sessions/{id}/control': {
        post: {
          tags: ['Sessions'],
          operationId: 'controlSession',
          summary: 'Run a session control action (interrupt, switch_model, switch_mode, hibernate, wake, jump_to_terminal)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: true,
            content: { 'application/json': { schema: { type: 'object' } } },
          },
          responses: { 200: { description: 'Control action succeeded' } },
        },
      },
      '/api/v1/sessions/{id}/search': {
        get: {
          tags: ['Sessions'],
          operationId: 'searchSessionMessages',
          summary: 'Search messages inside a single session with role & thinking filters',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'q', in: 'query', required: true, schema: { type: 'string' } },
            { name: 'role', in: 'query', schema: { type: 'string', enum: ['all', 'user', 'assistant'] } },
            { name: 'includeThinking', in: 'query', schema: { type: 'boolean' } },
            { name: 'offset', in: 'query', schema: { type: 'integer' } },
            { name: 'limit', in: 'query', schema: { type: 'integer' } },
          ],
          responses: { 200: { description: 'Paginated in-session search results' } },
        },
      },
      '/api/v1/sessions/{id}/shell': {
        get: {
          tags: ['Sessions'],
          operationId: 'listShellRuns',
          summary: 'List local `!command` shell runs for a session',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { 200: { description: 'Shell runs list' } },
        },
        post: {
          tags: ['Sessions'],
          operationId: 'runShellCommand',
          summary: 'Execute a local `!command` in the session working directory (human-only, never exposed to MCP)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['command'],
                  properties: {
                    command: { type: 'string' },
                    cwd: { type: 'string' },
                    timeoutMs: { type: 'integer' },
                  },
                },
              },
            },
          },
          responses: {
            200: {
              description: 'Shell run started',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      ok: { type: 'boolean' },
                      run: { $ref: '#/components/schemas/ShellRun' },
                    },
                  },
                },
              },
            },
          },
        },
      },
      '/api/v1/sessions/{id}/shell/{runId}': {
        delete: {
          tags: ['Sessions'],
          operationId: 'deleteShellRun',
          summary: 'Cancel (if running) and remove a shell run record',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
          ],
          responses: { 200: { description: 'Shell run removed' } },
        },
      },
      '/api/v1/sessions/{id}/shell/{runId}/cancel': {
        post: {
          tags: ['Sessions'],
          operationId: 'cancelShellRun',
          summary: 'Cancel a currently running shell command',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
          ],
          responses: { 200: { description: 'Cancellation requested' } },
        },
      },
      '/api/v1/queue/{id}': {
        patch: {
          tags: ['Queue'],
          operationId: 'patchQueueItem',
          summary: 'Edit queued text, pause/detach while editing, resume, or retry a failed item',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    text: { type: 'string' },
                    paused: { type: 'boolean' },
                    pausedReason: { type: ['string', 'null'], enum: ['editing', 'manual', null] },
                    retry: { type: 'boolean' },
                  },
                },
              },
            },
          },
          responses: {
            200: {
              description: 'Updated queue item',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      ok: { type: 'boolean' },
                      item: { $ref: '#/components/schemas/QueueItem' },
                    },
                  },
                },
              },
            },
          },
        },
        delete: {
          tags: ['Queue'],
          operationId: 'deleteQueueItem',
          summary: 'Cancel a queued item or dismiss a failed item',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { 200: { description: 'Queue item deleted' } },
        },
      },
      '/api/v1/search': {
        get: {
          tags: ['Workspace'],
          operationId: 'searchWorkspace',
          summary: 'Full-text search across all sessions and todos',
          parameters: [
            { name: 'q', in: 'query', required: true, schema: { type: 'string' } },
            { name: 'sessionId', in: 'query', schema: { type: 'string' } },
            { name: 'limit', in: 'query', schema: { type: 'integer' } },
          ],
          responses: { 200: { description: 'Search results' } },
        },
      },
      '/api/v1/usage': {
        get: {
          tags: ['Workspace'],
          operationId: 'getUsage',
          summary: 'Token & cost analytics globally or for a single session',
          parameters: [{ name: 'sessionId', in: 'query', schema: { type: 'string' } }],
          responses: { 200: { description: 'Usage analytics' } },
        },
      },
      '/api/v1/hibernation': {
        get: {
          tags: ['Workspace'],
          operationId: 'getHibernation',
          summary: 'List hibernated sessions, idle candidates, and hibernation history',
          responses: { 200: { description: 'Hibernation overview' } },
        },
      },
      '/api/v1/todos': {
        get: {
          tags: ['Workspace'],
          operationId: 'listTodos',
          summary: 'List workspace todos',
          responses: { 200: { description: 'Todo list' } },
        },
        post: {
          tags: ['Workspace'],
          operationId: 'addTodo',
          summary: 'Create a workspace todo',
          requestBody: {
            required: true,
            content: { 'application/json': { schema: { type: 'object' } } },
          },
          responses: { 201: { description: 'Todo created' } },
        },
      },
      '/api/v1/settings': {
        get: {
          tags: ['Workspace'],
          operationId: 'getSettings',
          summary: 'Read persisted user settings',
          responses: { 200: { description: 'Settings object' } },
        },
        patch: {
          tags: ['Workspace'],
          operationId: 'patchSettings',
          summary: 'Update persisted user settings',
          requestBody: {
            required: true,
            content: { 'application/json': { schema: { type: 'object' } } },
          },
          responses: { 200: { description: 'Updated settings' } },
        },
      },
    },
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'Passkey session token required for approved cross-origin clients',
        },
      },
      schemas: {
        ErrorResponse: {
          type: 'object',
          properties: {
            error: { type: 'string' },
            code: { type: 'string' },
          },
        },
        ServerCapabilities: {
          type: 'object',
          properties: {
            apiVersion: { type: 'string', const: 'v1' },
            serverVersion: { type: 'string' },
            openapiUrl: { type: 'string' },
            eventsUrl: { type: 'string' },
            mcpUrl: { type: 'string' },
            customWebDir: { type: 'boolean' },
            auth: { type: 'object' },
            transports: { type: 'object' },
            features: { type: 'object' },
            adapters: {
              type: 'array',
              items: { $ref: '#/components/schemas/AdapterManifest' },
            },
            extensions: {
              type: 'array',
              items: { type: 'object' },
              default: extensions,
            },
          },
        },
        AdapterManifest: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            displayName: { type: 'string' },
            cliBinary: { type: 'string' },
            cliInstalled: { type: 'boolean' },
            source: { type: 'string', enum: ['builtin', 'json', 'plugin'] },
            models: { type: 'array', items: { type: 'object' } },
            permissionModes: { type: 'array', items: { type: 'object' } },
            capabilities: { type: 'object' },
          },
        },
        SessionSummary: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            adapterId: { type: 'string' },
            projectPath: { type: 'string' },
            projectName: { type: 'string' },
            title: { type: 'string' },
            attention: {
              type: 'string',
              enum: ['needs_input', 'needs_approval', 'running', 'idle', 'ended', 'error'],
            },
            unread: { type: 'boolean' },
            lastActivityAt: { type: 'string', format: 'date-time' },
          },
        },
        SessionDetail: {
          allOf: [
            { $ref: '#/components/schemas/SessionSummary' },
            {
              type: 'object',
              properties: {
                messages: { type: 'array', items: { type: 'object' } },
                queue: { type: 'array', items: { $ref: '#/components/schemas/QueueItem' } },
                shellRuns: { type: 'array', items: { $ref: '#/components/schemas/ShellRun' } },
              },
            },
          ],
        },
        QueueItem: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            sessionId: { type: 'string' },
            text: { type: 'string' },
            delivery: {
              type: 'string',
              enum: ['sending', 'queued', 'delivered', 'read_by_ai', 'failed'],
            },
            paused: { type: 'boolean' },
            pausedReason: { type: ['string', 'null'], enum: ['editing', 'manual', null] },
            error: { type: ['string', 'null'] },
          },
        },
        ShellRun: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            sessionId: { type: 'string' },
            command: { type: 'string' },
            cwd: { type: 'string' },
            status: {
              type: 'string',
              enum: ['running', 'completed', 'failed', 'cancelled', 'timed_out'],
            },
            output: { type: 'string' },
            exitCode: { type: ['integer', 'null'] },
            durationMs: { type: 'number' },
          },
        },
        SseEventEnvelope: {
          type: 'object',
          required: ['id', 'type', 'version', 'ts', 'payload'],
          properties: {
            id: { type: 'string' },
            type: { type: 'string' },
            version: { type: 'string', const: '1' },
            ts: { type: 'string', format: 'date-time' },
            sessionId: { type: ['string', 'null'] },
            payload: { type: 'object' },
          },
        },
      },
    },
  };
}
