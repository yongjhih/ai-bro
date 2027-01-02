import { GenericCliAdapter } from './generic-cli.js';

/**
 * Built-in declarative preset for Grok CLI (`grok`).
 * Read-only on `~/.grok/sessions` (or `AI_CHAT_GROK_HOME`) and gracefully degrades
 * to zero noise when `grok` is not installed.
 *
 * Also serves as a clean reference template for adding any other CLI coding agent
 * via `~/.ai-chat/adapters/<name>.json`.
 */
export function createGrokAdapter(overrides = {}) {
  return new GenericCliAdapter({
    id: 'grok',
    displayName: 'Grok CLI',
    cliBinary: 'grok',
    source: 'builtin',
    provider: 'xAI',
    description: 'Grok CLI coding agent (xAI)',
    transcriptsDir: overrides.grokDir || '~/.grok/sessions',
    transcriptsEnvVar: overrides.grokDir ? '' : 'AI_CHAT_GROK_HOME',
    transcriptFormat: 'jsonl',
    modelFlag: '--model',
    terminalArgs: ['{prompt}'],
    headlessArgs: ['-p', '{prompt}'],
    resumeArgs: ['--resume', '{sessionId}', '-p', '{prompt}'],
    models: [
      { value: 'grok-4', label: 'Grok 4' },
      { value: 'grok-3', label: 'Grok 3' },
      { value: 'grok-3-mini', label: 'Grok 3 Mini' },
    ],
    permissionModes: [
      { value: 'default', label: 'Default' },
    ],
  });
}

/**
 * Canonical manifest metadata for core built-in adapters so `GET /api/adapters`
 * exposes one unified schema across built-in, JSON-declarative, and JS plugin adapters.
 */
export const BUILTIN_ADAPTER_META = {
  'claude-code': {
    cliBinary: 'claude',
    source: 'builtin',
    description: 'Anthropic Claude Code CLI',
    models: [
      { value: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5' },
      { value: 'claude-opus-4-5', label: 'Claude Opus 4.5' },
      { value: 'claude-haiku-4-5', label: 'Claude Haiku 4.5' },
    ],
    permissionModes: [
      { value: 'default', label: 'Default' },
      { value: 'acceptEdits', label: 'Accept edits' },
      { value: 'plan', label: 'Plan mode' },
      { value: 'bypassPermissions', label: 'Bypass permissions' },
    ],
    capabilities: {
      discover: true,
      reply: true,
      headlessNewSession: true,
      terminalNewSession: true,
      hibernate: true,
    },
  },
  agy: {
    cliBinary: 'agy',
    source: 'builtin',
    description: 'Antigravity CLI agent',
    models: [
      { value: 'Gemini Neon (High)', label: 'Gemini Neon (High)' },
      { value: 'Gemini Neon (Medium)', label: 'Gemini Neon (Medium)' },
      { value: 'Gemini Carbon (High)', label: 'Gemini Carbon (High)' },
      { value: 'Gemini Helium (High)', label: 'Gemini Helium (High)' },
      { value: 'Gemini Helium (Low)', label: 'Gemini Helium (Low)' },
      { value: 'Claude Opus 5.5 (High)', label: 'Claude Opus 5.5 (High)' },
      { value: 'Claude Sonnet 5.5 (High)', label: 'Claude Sonnet 5.5 (High)' },
    ],
    permissionModes: [
      { value: 'default', label: 'Default' },
      { value: 'auto', label: 'Auto' },
      { value: 'accept-edits', label: 'Accept edits' },
      { value: 'plan', label: 'Plan mode' },
      { value: 'bypassPermissions', label: 'Bypass permissions' },
    ],
    capabilities: {
      discover: true,
      reply: true,
      headlessNewSession: true,
      terminalNewSession: true,
      hibernate: true,
    },
  },
  codex: {
    cliBinary: 'codex',
    source: 'builtin',
    description: 'OpenAI Codex CLI',
    models: [
      { value: 'o3', label: 'o3' },
      { value: 'o4-mini', label: 'o4-mini' },
      { value: 'gpt-5', label: 'gpt-5' },
    ],
    permissionModes: [
      { value: 'default', label: 'Default' },
    ],
    capabilities: {
      discover: true,
      reply: true,
      headlessNewSession: true,
      terminalNewSession: true,
      hibernate: false,
    },
  },
  opencode: {
    cliBinary: 'opencode',
    source: 'builtin',
    description: 'opencode CLI agent',
    models: [],
    permissionModes: [
      { value: 'default', label: 'Default' },
    ],
    capabilities: {
      discover: true,
      reply: true,
      headlessNewSession: true,
      terminalNewSession: true,
      hibernate: false,
    },
  },
};
