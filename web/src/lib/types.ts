export type AttentionState =
  | 'needs_input'
  | 'needs_approval'
  | 'running'
  | 'idle'
  | 'ended'
  | 'error';

export type DeliveryState = 'sending' | 'queued' | 'delivered' | 'read_by_ai' | 'failed';

export type ShellRunStatus = 'running' | 'completed' | 'failed' | 'cancelled' | 'timed_out';

export interface ShellRun {
  id: string;
  sessionId: string;
  command: string;
  cwd: string;
  status: ShellRunStatus;
  output: string;
  truncated?: boolean;
  exitCode: number | null;
  signal?: string | null;
  error?: string | null;
  durationMs: number;
  createdAt: string;
  finishedAt?: string | null;
}

export interface UsageSummary {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  totalTokens?: number;
  costUSD: number;
  byModel?: Array<{
    model: string;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheCreationTokens: number;
    costUSD: number;
    turns?: number;
  }>;
  exact?: boolean;
}

export interface PendingChoiceQuestion {
  header: string;
  question: string;
  multiSelect: boolean;
  options: Array<{ index: number; label: string; description?: string }>;
}

export interface PendingPrompt {
  kind: 'choice' | 'approval' | 'reply';
  toolUseId?: string;
  toolName?: string;
  input?: Record<string, unknown>;
  question?: string;
  questions?: PendingChoiceQuestion[];
}

export interface HibernatedInfo {
  at: string;
  cwd?: string;
  resumeCommand?: string | null;
  closedTerminal?: boolean;
  itermTabId?: string | null;
  itermWindowId?: string | null;
  itermSessionId?: string | null;
}

export interface HibernationHistoryEntry {
  id: string;
  sessionId: string;
  title: string;
  projectName: string;
  projectPath: string;
  adapterId: string;
  runtimeKind: string;
  closedTerminal: boolean;
  previousAttention: AttentionState;
  resumeCommand?: string | null;
  hibernatedAt: string;
  wokenAt: string | null;
  wokeIn: string | null;
}

export interface SessionAvatarOverride {
  name?: string | null;
  variant?: number | null;
  palette?: string | null;
  emoji?: string | null;
}

export interface SessionSummary {
  id: string;
  parentSessionId?: string | null;
  isSubagent?: boolean;
  subagents?: SessionSummary[];
  adapterId: string;
  projectId: string;
  projectPath: string;
  projectName: string;
  gitBranch: string | null;
  title: string;
  defaultTitle: string;
  isRenamed: boolean;
  lastPreview: string;
  startedAt: string;
  lastActivityAt: string;
  model: string | null;
  permissionMode: string;
  chatTheme?: string | null;
  avatar?: SessionAvatarOverride | null;
  usage: UsageSummary;
  attention: AttentionState;
  attentionAuto: AttentionState;
  attentionOverridden: boolean;
  attentionReason: string;
  pendingPrompt: PendingPrompt | null;
  unread: boolean;
  hibernated: HibernatedInfo | null;
  pinned: boolean;
  snoozed: boolean;
  snoozedUntil: string | null;
  runtimeKind: 'iterm' | 'background' | 'ended';
  runtime: {
    pid?: number;
    tty?: string | null;
    rssKb?: number;
    iterm?: { windowId: string; tabIndex: number; itermSessionId: string; tty: string; name: string } | null;
  } | null;
  hasDraft: boolean;
  pendingQueueCount: number;
  failedQueueCount?: number;
}

export interface MessageBlock {
  type: 'text' | 'thinking' | 'tool_use' | 'tool_result' | 'system';
  text?: string;
  id?: string | null;
  name?: string;
  input?: Record<string, unknown>;
  toolUseId?: string | null;
  isError?: boolean;
  subtype?: string;
  durationMs?: number | null;
}

export interface SessionMessage {
  id: string;
  parentId: string | null;
  role: 'user' | 'assistant' | 'tool' | 'system';
  side: 'left' | 'right';
  timestamp: string | null;
  text: string;
  blocks: MessageBlock[];
  model?: string | null;
  costUSD?: number;
  isError?: boolean;
}

export interface QueueItem {
  id: string;
  sessionId: string;
  text: string;
  quoteId: string | null;
  kind: 'reply' | 'choice' | 'approve' | 'deny' | 'interrupt' | 'model' | 'mode';
  payload: Record<string, unknown> | null;
  delivery: DeliveryState;
  paused?: boolean;
  pausedReason?: 'editing' | 'manual' | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TimelineEvent {
  id: string;
  sessionId?: string;
  sessionTitle?: string;
  projectName?: string;
  messageId?: string;
  type: string;
  attention?: AttentionState;
  timestamp: string | null;
  summary: string;
}

export interface BillingInfo {
  mode: 'subscription' | 'api_key' | 'cloud' | 'gateway';
  provider: string;
  detail?: string;
  includedInPlan?: boolean;
}

export interface LiveActivityAction {
  id: string;
  kind: 'read' | 'edit' | 'run' | 'task' | 'search' | 'tool';
  label: string;
  detail: string;
  status: 'running' | 'done';
}

export interface LiveActivityStep {
  title: string;
  status: 'done' | 'in_progress' | 'pending' | 'skipped' | 'failed' | string;
}

export interface LiveActivity {
  kind: 'thinking' | 'tool' | 'replying';
  toolName?: string | null;
  detail?: string | null;
  thought?: string | null;
  actions?: LiveActivityAction[];
  steps?: LiveActivityStep[] | null;
}

export interface UploadedAttachment {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  localPath: string;
  url: string;
  isImage: boolean;
}

export interface MentionedPr {
  repo: string;
  number: number;
  url: string;
}

export interface GithubPrDetail {
  repo: string;
  number: number;
  title: string;
  state: 'OPEN' | 'MERGED' | 'CLOSED' | 'DRAFT' | string;
  isDraft: boolean;
  url: string;
  headRefName: string;
  baseRefName: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  author: string;
  updatedAt: string | null;
  summary: string;
}

export interface LinkPreviewData {
  kind: 'github_pr' | 'link';
  url: string;
  domain: string;
  siteName?: string;
  title: string;
  description: string;
  image?: string | null;
  pr?: GithubPrDetail;
}

export interface SessionAttachmentRef {
  path: string;
  name: string;
  kind: 'image' | 'file';
  source: 'attachment' | 'file_link';
  previewUrl: string | null;
  timestamp: string | null;
}

export interface SessionIssueRef {
  kind: 'github' | 'jira';
  key: string;
  repo: string | null;
  number: number | null;
  url: string | null;
}

export interface SessionRepoRef {
  provider: 'github' | 'gitlab' | 'bitbucket';
  repo: string;
  url: string;
  isProjectRepo: boolean;
}

export interface SessionLinkRef {
  url: string;
  host: string;
}

export interface SessionResources {
  attachments: SessionAttachmentRef[];
  prs: MentionedPr[];
  issues: SessionIssueRef[];
  repos: SessionRepoRef[];
  links: SessionLinkRef[];
  totalCount: number;
}

export interface SessionPagination {
  totalMessages: number;
  startIndex: number;
  endIndex: number;
  hasMoreBefore: boolean;
}

export type SessionSearchRole = 'all' | 'user' | 'assistant';

export interface SessionSearchResultItem {
  id: string;
  elementId?: string;
  kind?: 'message' | 'trace_group';
  messageIndex?: number;
  streamIndex?: number;
  role: 'user' | 'assistant';
  timestamp: string | null;
  matchedIn: 'text' | 'thinking' | 'tool';
  snippet: string;
  matchStart: number;
  matchLength: number;
}

export interface SessionSearchResponse {
  query: string;
  role: SessionSearchRole;
  includeThinking: boolean;
  total: number;
  offset: number;
  limit: number;
  hasMore: boolean;
  items: SessionSearchResultItem[];
}

export interface SessionDetail extends SessionSummary {
  billing: BillingInfo;
  liveActivity?: LiveActivity | null;
  githubRepo?: string | null;
  mentionedPrs?: MentionedPr[];
  resources?: SessionResources;
  pagination?: SessionPagination;
  draft: string;
  draftQuoteId: string | null;
  draftAttachments?: UploadedAttachment[];
  pinnedMessageIds: string[];
  queue: QueueItem[];
  shellRuns?: ShellRun[];
  messages: SessionMessage[];
  timeline: TimelineEvent[];
}

export interface TodoLink {
  type: 'jira' | 'github' | 'url';
  key?: string;
  url: string;
  title?: string;
}

export interface WorkspaceTodo {
  id: string;
  title: string;
  projectId: string | null;
  sessionId: string | null;
  done: boolean;
  pinned: boolean;
  snoozedUntil: string | null;
  links: TodoLink[];
  createdAt: string;
  updatedAt: string;
}

export interface ProjectNode {
  id: string;
  name: string;
  path: string;
  sessions: SessionSummary[];
  todos: WorkspaceTodo[];
  unreadCount: number;
  waitingCount: number;
  runningCount: number;
  lastActivityAt: string;
}

export interface WorkspaceTree {
  projects: ProjectNode[];
  unassignedTodos: WorkspaceTodo[];
  counts: {
    total: number;
    waiting: number;
    unread: number;
    running: number;
    pinned: number;
    snoozed: number;
    hibernated: number;
    idleTerminals?: number;
    idleRamMb?: number;
    todosOpen: number;
  };
  usageSummary?: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheCreationTokens: number;
    totalTokens: number;
    costUSD: number;
  };
  progress: {
    total: number;
    indexed: number;
    complete: boolean;
    lastScanAt: string | null;
  };
}

export interface SearchResult {
  kind: 'session' | 'message' | 'todo';
  id?: string;
  sessionId?: string;
  messageId?: string;
  role?: string;
  projectName?: string;
  title?: string;
  snippet: string;
  timestamp: string | null;
}

export interface DiscoveredSkill {
  name: string;
  description: string;
  scope: 'project' | 'user' | 'builtin' | 'plugin';
  source: string;
}

export interface AuthorizedOriginGrant {
  origin: string;
  approvedAt: string;
  approvedBy: string;
  clientIp?: string;
  deviceName?: string;
}

export interface PendingOriginGrant {
  origin: string;
  code: string;
  clientIp?: string;
  deviceName?: string;
  isLanClient?: boolean;
  createdAt: string;
}

export interface AuthorizedPasskey {
  credentialId: string;
  origin: string;
  signCount: number;
  label: string;
  createdAt: string;
}

export interface AuthorizedClientSession {
  id: string;
  origin: string;
  credentialId: string;
  label: string;
  userAgent: string;
  clientIp?: string;
  deviceName?: string;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
}

export interface AuthorizedCooldown {
  origin: string;
  reason: string;
  forever?: boolean;
  cooldownUntil: string | null;
  retryAfterSec: number | null;
}

export interface AuthAuditEvent {
  id: string;
  type:
    | 'origin_requested'
    | 'origin_approved'
    | 'origin_auto_approved'
    | 'origin_denied'
    | 'origin_revoked'
    | 'revoked_all'
    | 'request_blocked_cooldown'
    | 'request_blocked_forever'
    | 'cooldown_set'
    | 'cooldown_cleared'
    | string;
  origin: string | null;
  userAgent: string;
  clientIp?: string;
  deviceName?: string;
  detail: string;
  code: string | null;
  at: string;
}

export interface AuthOriginsResponse {
  approved: AuthorizedOriginGrant[];
  pending: PendingOriginGrant[];
  passkeys: AuthorizedPasskey[];
  sessions: AuthorizedClientSession[];
  cooldowns?: AuthorizedCooldown[];
  events?: AuthAuditEvent[];
}

export type SendShortcut = 'enter' | 'shift_enter';
export type LanAccessPolicy = 'ask' | 'allow';

export interface AdapterManifest {
  id: string;
  displayName: string;
  cliBinary: string;
  cliInstalled?: boolean;
  source: 'builtin' | 'json' | 'plugin' | string;
  description?: string;
  models: Array<{ value: string; label: string }>;
  permissionModes: Array<{ value: string; label: string }>;
  capabilities?: {
    discover?: boolean;
    reply?: boolean;
    headlessNewSession?: boolean;
    terminalNewSession?: boolean;
    hibernate?: boolean;
  };
}

export interface AppSettings {
  locale: 'zh-TW' | 'en' | 'ja' | 'ko';
  theme: 'light' | 'dark' | 'system';
  defaultAdapter: string;
  defaultWorkdirMode: 'last_used' | 'fixed';
  defaultWorkdirPath: string;
  lastUsedWorkdir: string;
  defaultModel: string;
  defaultPermissionMode: string;
  sendShortcut?: SendShortcut;
  defaultChatTheme?: string;
  lanAccessPolicy?: LanAccessPolicy;
  composerMaxHeight?: number;
  showSidebarAvatars?: boolean;
  showChatAvatars?: boolean;
  assistantSessionId?: string | null;
}

export interface AssistantMcpToolSummary {
  name: string;
  description: string;
  readOnly: boolean;
}

export interface AssistantInfo {
  sessionId: string | null;
  sessionExists: boolean;
  session: SessionSummary | null;
  mcpUrl: string;
  mcpConfigPath: string;
  mcpConfig: Record<string, unknown>;
  stdioConfig: Record<string, unknown>;
  mcpTools: AssistantMcpToolSummary[];
  safetyBoundary: string;
}

export interface TlsHealthInfo {
  enabled: boolean;
  dualProtocol?: boolean;
  source: 'custom' | 'mkcert' | 'openssl-local-ca' | 'openssl-self-signed' | string | null;
  caCertAvailable: boolean;
  sans: string[];
}

export interface HealthInfo {
  ok: boolean;
  name: string;
  version: string;
  hostname?: string;
  host?: string;
  port?: number;
  protocol?: 'http' | 'https';
  dualProtocol?: boolean;
  tls?: TlsHealthInfo;
  lanBound?: boolean;
  lanUrls?: string[];
  httpLanUrls?: string[];
  lanAccessPolicy?: LanAccessPolicy;
  apiUrl?: string;
  httpsApiUrl?: string | null;
  webUrl?: string | null;
  pid: number;
  uptimeSec: number;
  runningSessions: number;
  billing: BillingInfo | null;
  authSummary?: {
    approvedOrigins: number;
    pendingOrigins: number;
    passkeys: number;
    activeSessions: number;
  };
  capabilities: {
    claude: boolean;
    iterm: boolean;
    gh: boolean;
    jira: boolean;
    docker: boolean;
    platform: string;
  };
}
