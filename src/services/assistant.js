import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getMcpToolDefinitions } from '../mcp/server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_BIN_PATH = path.resolve(__dirname, '../../bin/ai-chat.js');

export const ASSISTANT_SAFETY_BOUNDARY =
  'AI assistants may inspect sessions, search workspace, check usage, manage to-dos, and navigate the Web UI (open_view), but may NEVER submit replies or approve permission prompts on the user’s behalf.';

/**
 * Writes `<dataDir>/assistant-mcp.json` (strictly under ~/.ai-chat, never ~/.claude)
 * pointing directly at this local ai-chat server's built-in MCP endpoint — zero ai-proxy required.
 */
export function ensureAssistantMcpConfig({ dataDir, mcpUrl }) {
  try {
    fs.mkdirSync(dataDir, { recursive: true });
  } catch {
    // Non-fatal
  }
  const mcpConfigPath = path.join(dataDir, 'assistant-mcp.json');
  const mcpConfig = {
    mcpServers: {
      'ai-chat': {
        type: 'http',
        url: mcpUrl,
      },
    },
  };
  try {
    fs.writeFileSync(mcpConfigPath, `${JSON.stringify(mcpConfig, null, 2)}\n`, { mode: 0o600 });
  } catch {
    // Non-fatal on read-only fallback dirs
  }
  return {
    mcpConfigPath,
    mcpConfig,
    stdioConfig: {
      mcpServers: {
        'ai-chat': {
          command: 'node',
          args: [REPO_BIN_PATH, 'mcp'],
        },
      },
    },
  };
}

/**
 * Builds the bootstrap prompt for a dedicated AI Assistant session so any adapter
 * (Claude Code, agy, Codex, Grok, ACP) immediately knows how to use ai-chat's MCP tools
 * and Web UI navigation bridge while honoring the human-only reply/approval boundary.
 */
export function buildAssistantBootstrapPrompt({ userPrompt = '', mcpUrl, mcpTools = [] }) {
  const toolList = mcpTools.length > 0 ? mcpTools.join(', ') : 'list_sessions, get_session, search_workspace, get_usage, list_todos, add_todo, open_view';
  const task = String(userPrompt || '').trim() || '請先幫我盤點目前需要我處理（等待回覆／等待批准）或未讀的對話摘要。';
  return [
    '[ai-chat Workspace Assistant Context]',
    'You are the user’s dedicated ai-chat Workspace Assistant session (accessible from both desktop and remote mobile web clients).',
    `- Local ai-chat MCP endpoint: ${mcpUrl}`,
    `- Available safe MCP tools: ${toolList}`,
    '- Calling `open_view` navigates the user’s live Web UI (desktop & mobile) directly to a session, message, or view.',
    `- Safety rule (NON-NEGOTIABLE): ${ASSISTANT_SAFETY_BOUNDARY}`,
    '',
    task,
  ].join('\n');
}

/**
 * Builds the `/api/assistant` status payload consumed by both local and remote web clients.
 */
export function buildAssistantInfo({ config, store, index, extensionManager = null, actualPort = null }) {
  const port = actualPort || config.port || 3847;
  const mcpUrl = `http://127.0.0.1:${port}/mcp`;
  const settings = store.getSettings();
  const boundId = typeof settings.assistantSessionId === 'string' && settings.assistantSessionId.trim()
    ? settings.assistantSessionId.trim()
    : null;
  const boundSession = boundId ? index.getSessionSummary(boundId) || null : null;
  const builtinTools = getMcpToolDefinitions().map((t) => ({
    name: t.name,
    description: t.description,
    readOnly: Boolean(t.annotations?.readOnlyHint),
  }));
  const extTools = extensionManager
    ? extensionManager.getMcpToolDefinitions().map((t) => ({
        name: t.name,
        description: t.description,
        readOnly: Boolean(t.annotations?.readOnlyHint),
      }))
    : [];
  const mcpTools = [...builtinTools, ...extTools];
  const { mcpConfigPath, mcpConfig, stdioConfig } = ensureAssistantMcpConfig({
    dataDir: config.dataDir,
    mcpUrl,
  });

  return {
    sessionId: boundSession ? boundSession.id : boundId,
    sessionExists: Boolean(boundSession),
    session: boundSession,
    mcpUrl,
    mcpConfigPath,
    mcpConfig,
    stdioConfig,
    mcpTools,
    safetyBoundary: ASSISTANT_SAFETY_BOUNDARY,
  };
}
