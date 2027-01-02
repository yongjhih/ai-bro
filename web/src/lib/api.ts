import type {
  AdapterManifest,
  AppSettings,
  AssistantInfo,
  AuthOriginsResponse,
  DiscoveredSkill,
  GithubPrDetail,
  HealthInfo,
  HibernationHistoryEntry,
  LinkPreviewData,
  SearchResult,
  SessionDetail,
  SessionSearchResponse,
  SessionSearchRole,
  SessionSummary,
  ShellRun,
  TimelineEvent,
  UploadedAttachment,
  WorkspaceTodo,
  WorkspaceTree,
} from './types';

import { buildLocalNetworkFetchInit, isDirectLocalOrLanHostname } from './lan-discovery';

function isRemoteBrowserHost(): boolean {
  if (typeof window === 'undefined') return false;
  return !isDirectLocalOrLanHostname(window.location.hostname);
}

function getApiBase(): string {
  if (typeof window === 'undefined') return '';
  if (!isRemoteBrowserHost()) return '';
  const stored =
    window.localStorage.getItem('ai-chat:server-url') ||
    window.localStorage.getItem('ai-bro:server-url');
  if (stored) return stored.replace(/\/+$/, '');
  return 'http://127.0.0.1:3847';
}

let lastRevokeProbeAt = 0;
async function probeRemoteAuthRevoked() {
  if (typeof window === 'undefined' || !isRemoteBrowserHost()) return;
  const now = Date.now();
  if (now - lastRevokeProbeAt < 2500) return;
  lastRevokeProbeAt = now;
  try {
    const base = getApiBase();
    const probeUrl = `${base}/api/auth/origin-status?origin=${encodeURIComponent(window.location.origin)}`;
    const res = await fetch(probeUrl, buildLocalNetworkFetchInit(probeUrl));
    if (!res.ok) return;
    const data = await res.json();
    if (
      data.status === 'blocked_forever' ||
      data.status === 'cooldown' ||
      data.status === 'none' ||
      data.status === 'denied'
    ) {
      window.dispatchEvent(
        new CustomEvent('ai-chat:auth-revoked', {
          detail: {
            status: 403,
            code:
              data.status === 'blocked_forever'
                ? 'ORIGIN_BLOCKED_FOREVER'
                : data.status === 'cooldown'
                  ? 'ORIGIN_COOLDOWN'
                  : 'ORIGIN_NOT_APPROVED',
            forever: Boolean(data.forever),
            retryAfterSec: data.retryAfterSec,
            cooldownUntil: data.cooldownUntil,
          },
        }),
      );
    }
  } catch {
    // server truly offline
  }
}

function getAuthHeaders(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  const token =
    window.sessionStorage.getItem('ai-chat:auth-token') ||
    window.sessionStorage.getItem('ai-bro:auth-token');
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    const fullUrl = `${getApiBase()}${path}`;
    res = await fetch(
      fullUrl,
      buildLocalNetworkFetchInit(fullUrl, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
          ...(init?.headers || {}),
        },
      }),
    );
  } catch (err) {
    // If a cross-origin request fails due to CORS/network error while connected, probe origin-status
    // so revoked clients immediately return to RemoteConnectGate instead of staying blank!
    probeRemoteAuthRevoked().catch(() => {});
    throw err;
  }
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    let errPayload: Record<string, unknown> = {};
    try {
      const err = await res.json();
      if (err && typeof err === 'object') errPayload = err as Record<string, unknown>;
      if (err?.error) msg = String(err.error);
    } catch {
      // ignore
    }
    if (
      (res.status === 401 || res.status === 403) &&
      typeof window !== 'undefined' &&
      (isRemoteBrowserHost() || Boolean(getApiBase()))
    ) {
      window.dispatchEvent(
        new CustomEvent('ai-chat:auth-revoked', {
          detail: {
            status: res.status,
            msg,
            code: errPayload.code,
            retryAfterSec: errPayload.retryAfterSec,
            cooldownUntil: errPayload.cooldownUntil,
          },
        }),
      );
    }
    throw Object.assign(new Error(msg), { status: res.status });
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () => request<HealthInfo>('/api/health'),
  settings: () => request<{ settings: AppSettings }>('/api/settings'),
  patchSettings: (patch: Partial<AppSettings>) =>
    request<{ settings: AppSettings }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  authOrigins: () => request<AuthOriginsResponse>('/api/auth/origins'),
  approveOrigin: (origin: string) =>
    request<{ ok: boolean }>('/api/auth/origin-approve', {
      method: 'POST',
      body: JSON.stringify({ origin }),
    }),
  denyOrigin: (origin: string, opts?: { cooldownSec?: number; forever?: boolean }) =>
    request<{ ok: boolean }>('/api/auth/origin-deny', {
      method: 'POST',
      body: JSON.stringify({ origin, ...(opts || {}) }),
    }),
  revokeOrigin: (origin: string, opts?: { cooldownSec?: number; forever?: boolean }) =>
    request<{ ok: boolean }>('/api/auth/origin-revoke', {
      method: 'POST',
      body: JSON.stringify({ origin, ...(opts || {}) }),
    }),
  revokePasskey: (credentialId: string) =>
    request<{ ok: boolean }>('/api/auth/passkey-revoke', {
      method: 'POST',
      body: JSON.stringify({ credentialId }),
    }),
  revokeClientSession: (sessionId: string) =>
    request<{ ok: boolean }>('/api/auth/session-revoke', {
      method: 'POST',
      body: JSON.stringify({ sessionId }),
    }),
  revokeAllClients: (opts?: { cooldownSec?: number; forever?: boolean }) =>
    request<{ ok: boolean; origins: number; passkeys: number; sessions: number }>(
      '/api/auth/revoke-all',
      { method: 'POST', body: JSON.stringify(opts || {}) },
    ),
  setAuthCooldown: (origin: string, opts: { cooldownSec?: number; forever?: boolean }) =>
    request<{ ok: boolean }>('/api/auth/cooldown-set', {
      method: 'POST',
      body: JSON.stringify({ origin, ...opts }),
    }),
  clearAuthCooldown: (origin?: string) =>
    request<{ ok: boolean }>('/api/auth/cooldown-clear', {
      method: 'POST',
      body: JSON.stringify(origin ? { origin } : {}),
    }),
  tree: () => request<WorkspaceTree>('/api/tree'),
  adapters: () =>
    request<{
      adapters: AdapterManifest[];
      pluginDirs: { json: string; plugins: string };
      errors: Array<{ file: string; error: string }>;
    }>('/api/adapters'),
  skills: (projectPath?: string | null) => {
    const qs = projectPath ? `?projectPath=${encodeURIComponent(projectPath)}` : '';
    return request<{ skills: DiscoveredSkill[] }>(`/api/skills${qs}`);
  },
  session: (id: string, opts?: { limit?: number; before?: number; fromIndex?: number }) => {
    const q = new URLSearchParams();
    if (opts?.limit !== undefined) q.set('limit', String(opts.limit));
    if (opts?.before !== undefined) q.set('before', String(opts.before));
    if (opts?.fromIndex !== undefined) q.set('fromIndex', String(opts.fromIndex));
    const qs = q.toString();
    return request<SessionDetail>(`/api/sessions/${encodeURIComponent(id)}${qs ? `?${qs}` : ''}`);
  },
  searchSession: (
    id: string,
    opts: {
      q: string;
      role?: SessionSearchRole;
      includeThinking?: boolean;
      offset?: number;
      limit?: number;
    },
  ) => {
    const params = new URLSearchParams({ q: opts.q });
    if (opts.role) params.set('role', opts.role);
    if (opts.includeThinking) params.set('includeThinking', 'true');
    if (opts.offset !== undefined) params.set('offset', String(opts.offset));
    if (opts.limit !== undefined) params.set('limit', String(opts.limit));
    return request<SessionSearchResponse>(
      `/api/sessions/${encodeURIComponent(id)}/search?${params.toString()}`,
    );
  },
  patchSession: (id: string, patch: Record<string, unknown>) =>
    request<{ sessionId: string; meta: Record<string, unknown> }>(
      `/api/sessions/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
    ),
  sendMessage: (id: string, payload: Record<string, unknown>) =>
    request<{ item: unknown; ok: boolean; error?: string }>(
      `/api/sessions/${encodeURIComponent(id)}/messages`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  controlSession: (id: string, action: Record<string, unknown>) =>
    request<{ ok: boolean; error?: string; data?: Record<string, unknown> }>(
      `/api/sessions/${encodeURIComponent(id)}/control`,
      { method: 'POST', body: JSON.stringify(action) },
    ),
  patchQueueItem: (
    id: string,
    patch: {
      text?: string;
      retry?: boolean;
      paused?: boolean;
      pausedReason?: 'editing' | 'manual' | null;
    },
  ) =>
    request<{ ok: boolean; item: unknown }>(`/api/queue/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteQueueItem: (id: string) =>
    request<{ ok: boolean }>(`/api/queue/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  clearFailedQueue: (sessionId: string) =>
    request<{ ok: boolean; removed: number }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/queue?delivery=failed`,
      { method: 'DELETE' },
    ),
  runShellCommand: (
    sessionId: string,
    payload: { command: string; cwd?: string; timeoutMs?: number; clearDraft?: boolean },
  ) =>
    request<{ ok: boolean; run: ShellRun }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/shell`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  cancelShellRun: (sessionId: string, runId: string) =>
    request<{ ok: boolean; cancelled: boolean; run: ShellRun | null }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/shell/${encodeURIComponent(runId)}/cancel`,
      { method: 'POST' },
    ),
  deleteShellRun: (sessionId: string, runId: string) =>
    request<{ ok: boolean }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/shell/${encodeURIComponent(runId)}`,
      { method: 'DELETE' },
    ),
  search: (q: string, sessionId?: string | null) => {
    const params = new URLSearchParams({ q });
    if (sessionId) params.set('sessionId', sessionId);
    return request<{ query: string; total: number; results: SearchResult[] }>(
      `/api/search?${params.toString()}`,
    );
  },
  timeline: (sessionId?: string | null) => {
    const params = new URLSearchParams();
    if (sessionId) params.set('sessionId', sessionId);
    return request<{ scope: 'session' | 'global'; events: TimelineEvent[] }>(
      `/api/timeline?${params.toString()}`,
    );
  },
  usage: (sessionId?: string | null) => {
    const params = new URLSearchParams();
    if (sessionId) params.set('sessionId', sessionId);
    return request<any>(`/api/usage?${params.toString()}`);
  },
  hibernation: () =>
    request<{
      active: SessionSummary[];
      idleCandidates: SessionSummary[];
      history: HibernationHistoryEntry[];
    }>('/api/hibernation'),
  hibernateIdle: (payload?: { sessionIds?: string[]; closeTerminal?: boolean }) =>
    request<{
      hibernated: Array<{ sessionId: string; title: string }>;
      skipped: Array<{ sessionId: string; title?: string; reason: string }>;
    }>('/api/sessions/hibernate-idle', {
      method: 'POST',
      body: JSON.stringify(payload || { closeTerminal: true }),
    }),
  getAssistant: () => request<AssistantInfo>('/api/assistant'),
  configureAssistantSession: (payload: {
    sessionId?: string | null;
    action?: 'unbind';
    adapterId?: string;
    projectPath?: string;
    model?: string;
    permissionMode?: string;
    prompt?: string;
  }) =>
    request<
      AssistantInfo & {
        ok: boolean;
        mode?: string;
        error?: string;
        code?: string;
      }
    >('/api/assistant/session', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  createSession: (payload: {
    projectPath: string;
    adapterId: string;
    prompt?: string;
    mode?: 'headless' | 'terminal';
    model?: string;
    permissionMode?: string;
  }) =>
    request<{
      ok: boolean;
      mode?: 'headless' | 'terminal';
      sessionId?: string | null;
      adapterId: string;
      projectPath: string;
      projectName: string;
      launchedIn: string | null;
      command: string;
      error: string | null;
    }>('/api/sessions/new', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  addTodo: (payload: {
    title: string;
    projectId?: string | null;
    sessionId?: string | null;
    links?: Array<{ type: 'jira' | 'github' | 'url'; key?: string; url: string; title?: string }>;
  }) => request<{ todo: WorkspaceTodo }>('/api/todos', { method: 'POST', body: JSON.stringify(payload) }),
  patchTodo: (id: string, patch: Partial<WorkspaceTodo>) =>
    request<{ todo: WorkspaceTodo }>(`/api/todos/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteTodo: (id: string) =>
    request<{ ok: boolean }>(`/api/todos/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  uploadFile: (payload: { filename: string; mimeType: string; dataBase64: string }) =>
    request<{ upload: UploadedAttachment }>('/api/uploads', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  resolveUploadUrl: (urlPath: string) => {
    const base = getApiBase();
    const token =
      typeof window !== 'undefined' ? window.sessionStorage.getItem('ai-chat:auth-token') : null;
    if (token) {
      const sep = urlPath.includes('?') ? '&' : '?';
      return `${base}${urlPath}${sep}token=${encodeURIComponent(token)}`;
    }
    return `${base}${urlPath}`;
  },
  attachmentPreview: (sessionId: string, filePath: string) =>
    request<{
      kind: 'image' | 'pdf' | 'text' | 'binary';
      name: string;
      path: string;
      size: number;
      mimeType: string;
      rawUrl: string;
      content?: string;
      truncated?: boolean;
    }>(
      `/api/attachments/preview?sessionId=${encodeURIComponent(sessionId)}&path=${encodeURIComponent(filePath)}&format=json`,
    ),
  linkPreview: (url: string) =>
    request<LinkPreviewData>(`/api/link-preview?url=${encodeURIComponent(url)}`),
  githubPr: (repo: string, number: number) =>
    request<{ available: boolean; pr: GithubPrDetail | null; error?: string }>(
      `/api/integrations/github/pr?repo=${encodeURIComponent(repo)}&number=${encodeURIComponent(String(number))}`,
    ),
  openEvents: (onEvent: (type: string, data: unknown) => void) => {
    const token =
      typeof window !== 'undefined' ? window.sessionStorage.getItem('ai-chat:auth-token') : null;
    const url = token
      ? `${getApiBase()}/api/events?token=${encodeURIComponent(token)}`
      : `${getApiBase()}/api/events`;
    const es = new EventSource(url);
    const types = [
      'connected',
      'index.updated',
      'index.progress',
      'session.updated',
      'session.meta',
      'queue.updated',
      'shell.updated',
      'todo.updated',
      'hibernation.updated',
      'settings.updated',
      'ui.navigate',
      'auth.origin_requested',
      'auth.origin_approved',
      'auth.origin_denied',
      'auth.clients_updated',
      'auth.revoked',
    ];
    for (const type of types) {
      es.addEventListener(type, (ev) => {
        try {
          onEvent(type, JSON.parse((ev as MessageEvent).data));
        } catch {
          onEvent(type, null);
        }
      });
    }
    es.onerror = () => {
      if (isRemoteBrowserHost()) {
        probeRemoteAuthRevoked().catch(() => {});
      }
    };
    return () => es.close();
  },
};
