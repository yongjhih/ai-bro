export interface AiChatClientOptions {
  baseUrl?: string;
  token?: string | null;
  fetchImpl?: typeof fetch;
}

export interface SseEventEnvelope<TPayload = unknown> {
  id: string | null;
  type: string;
  version: '1';
  ts: string;
  sessionId: string | null;
  payload: TPayload;
}

export interface SubscribeOptions {
  lastEventId?: string | number | null;
  signal?: AbortSignal | null;
  reconnect?: boolean;
  reconnectDelayMs?: number;
  onError?: (err: unknown) => void;
}

export interface AdapterManifest {
  id: string;
  displayName: string;
  cliBinary: string;
  cliInstalled?: boolean;
  source: 'builtin' | 'json' | 'plugin' | string;
  description?: string;
  models: Array<{ value: string; label: string }>;
  permissionModes: Array<{ value: string; label: string }>;
  capabilities?: Record<string, boolean>;
}

export interface ServerCapabilities {
  apiVersion: 'v1';
  serverVersion: string;
  openapiUrl: string;
  eventsUrl: string;
  mcpUrl: string;
  customWebDir: boolean;
  auth: {
    passkey: boolean;
    originConsent: boolean;
    lanAccessPolicy: 'ask' | 'allow';
  };
  transports: {
    http: boolean;
    https: boolean;
    dualProtocol: boolean;
    sse: boolean;
    sseLastEventId: boolean;
  };
  features: Record<string, boolean>;
  adapters: AdapterManifest[];
  extensions?: Array<Record<string, unknown>>;
  system?: Record<string, unknown>;
}

export class AiChatError extends Error {
  status: number;
  code: string | null;
  payload: unknown;
  constructor(
    message: string,
    opts?: { status?: number; code?: string | null; payload?: unknown },
  );
}

export class AiChatClient {
  baseUrl: string;
  token: string | null;

  constructor(options?: AiChatClientOptions);
  setToken(token: string | null): void;
  request<T = unknown>(path: string, init?: RequestInit): Promise<T>;

  health(): Promise<Record<string, unknown>>;
  capabilities(): Promise<ServerCapabilities>;
  openapi(): Promise<Record<string, unknown>>;
  adapters(): Promise<{ adapters: AdapterManifest[]; pluginDirs: Record<string, string>; errors: unknown[] }>;
  extensions(): Promise<{ extensions: Array<Record<string, unknown>>; pluginDirs: Record<string, string>; errors: unknown[] }>;
  extRequest<T = unknown>(extId: string, subPath?: string, init?: RequestInit): Promise<T>;
  extensions(): Promise<{ extensions: unknown[]; extensionsDir: string; errors: unknown[] }>;
  extensionRequest<T = unknown>(extId: string, subPath?: string, init?: RequestInit): Promise<T>;
  skills(projectPath?: string): Promise<{ skills: unknown[] }>;

  tree(): Promise<Record<string, unknown>>;
  listSessions(filters?: Record<string, unknown>): Promise<{ sessions: unknown[]; progress: unknown }>;
  getSession(sessionId: string, opts?: { limit?: number; before?: number; fromIndex?: number }): Promise<Record<string, unknown>>;
  patchSession(sessionId: string, patch: Record<string, unknown>): Promise<Record<string, unknown>>;
  createSession(payload: {
    projectPath: string;
    adapterId?: string;
    prompt?: string;
    mode?: 'headless' | 'terminal';
    model?: string;
    permissionMode?: string;
  }): Promise<Record<string, unknown>>;
  sendMessage(sessionId: string, payload: Record<string, unknown>): Promise<Record<string, unknown>>;
  controlSession(sessionId: string, action: Record<string, unknown>): Promise<Record<string, unknown>>;
  searchSession(sessionId: string, opts: { q: string; role?: string; includeThinking?: boolean; offset?: number; limit?: number }): Promise<Record<string, unknown>>;

  patchQueueItem(queueId: string, patch: { text?: string; paused?: boolean; pausedReason?: 'editing' | 'manual' | null; retry?: boolean }): Promise<Record<string, unknown>>;
  deleteQueueItem(queueId: string): Promise<{ ok: boolean }>;
  clearFailedQueue(sessionId: string): Promise<{ ok: boolean; removed: number }>;

  listShellRuns(sessionId: string): Promise<{ runs: unknown[] }>;
  runShell(sessionId: string, command: string, opts?: { cwd?: string; timeoutMs?: number }): Promise<Record<string, unknown>>;
  cancelShell(sessionId: string, runId: string): Promise<Record<string, unknown>>;
  deleteShell(sessionId: string, runId: string): Promise<{ ok: boolean }>;

  search(q: string, opts?: { sessionId?: string; limit?: number }): Promise<Record<string, unknown>>;
  usage(sessionId?: string): Promise<Record<string, unknown>>;
  hibernation(): Promise<Record<string, unknown>>;
  hibernateIdle(payload?: { sessionIds?: string[]; closeTerminal?: boolean }): Promise<Record<string, unknown>>;

  listTodos(): Promise<{ todos: unknown[] }>;
  addTodo(payload: Record<string, unknown>): Promise<Record<string, unknown>>;
  patchTodo(id: string, patch: Record<string, unknown>): Promise<Record<string, unknown>>;
  deleteTodo(id: string): Promise<{ ok: boolean }>;

  settings(): Promise<{ settings: Record<string, unknown> }>;
  patchSettings(patch: Record<string, unknown>): Promise<{ settings: Record<string, unknown> }>;

  subscribe(
    onEvent: (envelope: SseEventEnvelope) => void,
    options?: SubscribeOptions,
  ): () => void;
}
