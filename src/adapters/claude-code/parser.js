import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { estimateCostUSD } from './billing.js';
import { normalizeTerminalOutput } from '../../services/terminal-output.js';

const HEAD_BYTES = 16 * 1024;
const TAIL_BYTES = 64 * 1024;

/**
 * Decodes Claude Code's encoded project directory name back into a readable path fallback.
 * Prefer `cwd` recorded inside JSONL whenever available because directory encoding is lossy for hyphens.
 */
export function decodeProjectDirFallback(encodedDirName) {
  if (!encodedDirName) return '';
  if (encodedDirName.startsWith('-')) {
    return encodedDirName.replace(/-/g, '/');
  }
  return encodedDirName;
}

export function extractProjectName(cwd, fallbackDirName = '') {
  const target = cwd || decodeProjectDirFallback(fallbackDirName);
  if (!target) return 'unknown';
  const normalized = target.replace(/[\\/]+$/, '');
  const parts = normalized.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || target;
}

function normalizeText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const block of content) {
    if (!block || typeof block !== 'object') continue;
    if (block.type === 'text' && typeof block.text === 'string') {
      parts.push(block.text);
    } else if (block.type === 'tool_result') {
      if (typeof block.content === 'string') parts.push(block.content);
      else if (Array.isArray(block.content)) {
        for (const inner of block.content) {
          if (inner?.type === 'text' && typeof inner.text === 'string') parts.push(inner.text);
        }
      }
    }
  }
  return parts.join('\n').trim();
}

function extractBlocks(content) {
  if (typeof content === 'string') {
    return content.trim() ? [{ type: 'text', text: content }] : [];
  }
  if (!Array.isArray(content)) return [];
  const blocks = [];
  for (const block of content) {
    if (!block || typeof block !== 'object') continue;
    if (block.type === 'text' && typeof block.text === 'string') {
      blocks.push({ type: 'text', text: block.text });
    } else if (block.type === 'thinking' && typeof block.thinking === 'string') {
      blocks.push({ type: 'thinking', text: block.thinking });
    } else if (block.type === 'tool_use') {
      blocks.push({
        type: 'tool_use',
        id: block.id || null,
        name: block.name || 'tool',
        input: block.input || {},
      });
    } else if (block.type === 'tool_result') {
      blocks.push({
        type: 'tool_result',
        toolUseId: block.tool_use_id || null,
        isError: Boolean(block.is_error),
        text: normalizeTerminalOutput(normalizeText(block.content)),
      });
    }
  }
  return blocks;
}

function extractAskUserQuestion(blocks) {
  for (const b of blocks) {
    if (b.type === 'tool_use' && b.name === 'AskUserQuestion' && b.input) {
      const questions = Array.isArray(b.input.questions)
        ? b.input.questions.map((q) => ({
            header: q.header || '',
            question: q.question || '',
            multiSelect: Boolean(q.multiSelect),
            options: Array.isArray(q.options)
              ? q.options.map((opt, idx) => ({
                  index: idx + 1,
                  label: typeof opt === 'string' ? opt : opt.label || '',
                  description: typeof opt === 'object' ? opt.description || '' : '',
                }))
              : [],
          }))
        : [];
      return {
        kind: 'choice',
        toolUseId: b.id,
        questions,
      };
    }
  }
  return null;
}

function safeParseLine(line) {
  if (!line || line[0] !== '{') return null;
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

function parseEntryToMessage(obj, index) {
  if (!obj || !obj.type) return null;
  if (obj.isSidechain) return null;

  if (obj.type === 'user') {
    const content = obj.message?.content;
    const blocks = extractBlocks(content);
    const isToolResultOnly =
      blocks.length > 0 && blocks.every((b) => b.type === 'tool_result');
    const text = normalizeText(content);

    // Skip purely internal meta entries with no readable content
    if (obj.isMeta && !text) return null;

    return {
      id: obj.uuid || `u-${index}`,
      parentId: obj.parentUuid || null,
      role: isToolResultOnly ? 'tool' : 'user',
      side: isToolResultOnly ? 'left' : 'right',
      timestamp: obj.timestamp || null,
      text,
      blocks,
      isMeta: Boolean(obj.isMeta),
      permissionMode: obj.permissionMode || null,
    };
  }

  if (obj.type === 'assistant') {
    const content = obj.message?.content;
    const blocks = extractBlocks(content);
    const text = normalizeText(content);
    const usage = obj.message?.usage || null;
    const model = obj.message?.model || null;
    const stopReason = obj.message?.stop_reason || null;

    if (!text && blocks.length === 0 && !obj.error) return null;

    return {
      id: obj.uuid || `a-${index}`,
      parentId: obj.parentUuid || null,
      role: 'assistant',
      side: 'left',
      timestamp: obj.timestamp || null,
      text: text || (obj.error ? String(obj.error) : ''),
      blocks,
      model,
      stopReason,
      usage: usage
        ? {
            inputTokens: Number(usage.input_tokens || 0),
            outputTokens: Number(usage.output_tokens || 0),
            cacheReadTokens: Number(usage.cache_read_input_tokens || 0),
            cacheCreationTokens: Number(usage.cache_creation_input_tokens || 0),
          }
        : null,
      costUSD: usage ? estimateCostUSD(model, usage) : 0,
      isError: Boolean(obj.isApiErrorMessage || obj.error),
      error: obj.error || null,
    };
  }

  if (obj.type === 'system' && obj.subtype) {
    return {
      id: obj.uuid || `s-${index}`,
      parentId: obj.parentUuid || null,
      role: 'system',
      side: 'left',
      timestamp: obj.timestamp || null,
      text: obj.subtype === 'turn_duration'
        ? `Turn completed (${Math.round((obj.durationMs || 0) / 1000)}s)`
        : String(obj.subtype),
      blocks: [{ type: 'system', subtype: obj.subtype, durationMs: obj.durationMs || null }],
      subtype: obj.subtype,
    };
  }

  return null;
}

/**
 * Fast O(1)-memory summary scanner: reads only the first 16 KB and last 64 KB of a JSONL file.
 * Makes indexing hundreds of sessions / hundreds of MB practically instantaneous.
 */
export async function scanClaudeSessionSummary(descriptor) {
  const { filePath, sessionId, encodedProjectDir, size, mtimeMs } = descriptor;
  const fh = await fs.promises.open(filePath, 'r');
  let headText = '';
  let tailText = '';
  try {
    if (size <= HEAD_BYTES + TAIL_BYTES) {
      const buf = Buffer.alloc(size);
      await fh.read(buf, 0, size, 0);
      headText = buf.toString('utf8');
      tailText = headText;
    } else {
      const headBuf = Buffer.alloc(HEAD_BYTES);
      const tailBuf = Buffer.alloc(TAIL_BYTES);
      await fh.read(headBuf, 0, HEAD_BYTES, 0);
      await fh.read(tailBuf, 0, TAIL_BYTES, size - TAIL_BYTES);
      headText = headBuf.toString('utf8');
      tailText = tailBuf.toString('utf8');
      // Trim partial first line in tail chunk
      const firstNl = tailText.indexOf('\n');
      if (firstNl !== -1) tailText = tailText.slice(firstNl + 1);
    }
  } finally {
    await fh.close();
  }

  const headLines = headText.split('\n');
  const isTruncated = headText !== tailText;
  const tailLines = isTruncated ? tailText.split('\n') : [];
  const combined = [...headLines, ...tailLines];
  const tailStartIndex = isTruncated ? headLines.length : 0;

  let cwd = null;
  let gitBranch = null;
  let firstPrompt = null;
  let lastPrompt = null;
  let startedAt = null;
  let lastActivityAt = null;
  let lastConversationAt = null;
  let model = null;
  let permissionMode = null;
  let costState = null;
  let lastUserMessage = null;
  let lastAssistantMessage = null;
  let lastMeaningfulEvent = null;
  let unresolvedToolUses = new Map();
  let approxUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, costUSD: 0 };
  const seenUuids = new Set();

  for (let i = 0; i < combined.length; i += 1) {
    const obj = safeParseLine(combined[i]);
    if (!obj) continue;

    if (obj.uuid) {
      if (seenUuids.has(obj.uuid)) continue;
      seenUuids.add(obj.uuid);
    }

    if (!cwd && obj.cwd) cwd = obj.cwd;
    if (obj.gitBranch) gitBranch = obj.gitBranch;
    if (obj.permissionMode) permissionMode = obj.permissionMode;
    if (obj.type === 'permission-mode' && obj.permissionMode) permissionMode = obj.permissionMode;
    if (obj.type === 'last-prompt' && obj.lastPrompt) lastPrompt = obj.lastPrompt;
    if (obj.type === 'cost-state') costState = obj;

    if (obj.timestamp) {
      if (!startedAt) startedAt = obj.timestamp;
      lastActivityAt = obj.timestamp;
    }

    const msg = parseEntryToMessage(obj, i);
    if (!msg) continue;

    if (msg.role === 'user' && !msg.isMeta) {
      if (!firstPrompt && msg.text) firstPrompt = msg.text;
      if (msg.text && msg.timestamp) lastConversationAt = msg.timestamp;
      lastUserMessage = msg;
      lastMeaningfulEvent = msg;
    } else if (msg.role === 'tool') {
      if (i >= tailStartIndex) {
        for (const b of msg.blocks) {
          if (b.type === 'tool_result' && b.toolUseId) {
            unresolvedToolUses.delete(b.toolUseId);
          }
        }
      }
      lastMeaningfulEvent = msg;
    } else if (msg.role === 'assistant') {
      if (msg.model) model = msg.model;
      if (msg.text && msg.timestamp) lastConversationAt = msg.timestamp;
      if (msg.usage) {
        approxUsage.inputTokens += msg.usage.inputTokens;
        approxUsage.outputTokens += msg.usage.outputTokens;
        approxUsage.cacheReadTokens += msg.usage.cacheReadTokens;
        approxUsage.cacheCreationTokens += msg.usage.cacheCreationTokens;
        approxUsage.costUSD += msg.costUSD;
      }
      // Only track pending tool_use from the tail chunk when middle lines were skipped,
      // preventing stale head tool_use calls from triggering false needs_approval.
      if (i >= tailStartIndex) {
        for (const b of msg.blocks) {
          if (b.type === 'tool_use' && b.id) {
            unresolvedToolUses.set(b.id, b);
          }
        }
      }
      lastAssistantMessage = msg;
      lastMeaningfulEvent = msg;
    }
  }

  // Merge exact cost-state if present in JSONL
  let usage = { ...approxUsage, exact: false };
  if (costState) {
    let inputTokens = 0;
    let outputTokens = 0;
    let cacheReadTokens = 0;
    let cacheCreationTokens = 0;
    if (costState.modelUsage && typeof costState.modelUsage === 'object') {
      for (const mUsage of Object.values(costState.modelUsage)) {
        inputTokens += Number(mUsage.inputTokens || mUsage.input_tokens || 0);
        outputTokens += Number(mUsage.outputTokens || mUsage.output_tokens || 0);
        cacheReadTokens += Number(mUsage.cacheReadInputTokens || mUsage.cache_read_input_tokens || 0);
        cacheCreationTokens += Number(
          mUsage.cacheCreationInputTokens || mUsage.cache_creation_input_tokens || 0,
        );
      }
    }
    usage = {
      inputTokens: inputTokens || approxUsage.inputTokens,
      outputTokens: outputTokens || approxUsage.outputTokens,
      cacheReadTokens: cacheReadTokens || approxUsage.cacheReadTokens,
      cacheCreationTokens: cacheCreationTokens || approxUsage.cacheCreationTokens,
      costUSD:
        typeof costState.totalCostUSD === 'number' ? costState.totalCostUSD : approxUsage.costUSD,
      exact: true,
    };
  }

  const pendingTools = [...unresolvedToolUses.values()];
  const pendingChoice = lastAssistantMessage
    ? extractAskUserQuestion(pendingTools)
    : null;

  const projectPath = cwd || decodeProjectDirFallback(encodedProjectDir);
  const projectName = extractProjectName(cwd, encodedProjectDir);
  const defaultTitle = (firstPrompt || lastPrompt || sessionId.slice(0, 8))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);

  const previewSource = lastAssistantMessage?.text || lastUserMessage?.text || lastPrompt || '';
  const lastPreview = previewSource.replace(/\s+/g, ' ').trim().slice(0, 140);

  return {
    sessionId,
    parentSessionId: descriptor.parentSessionId || null,
    isSubagent: Boolean(descriptor.isSubagent || descriptor.parentSessionId),
    adapterId: 'claude-code',
    filePath,
    size,
    mtimeMs,
    projectId: projectPath || encodedProjectDir,
    projectPath,
    projectName,
    gitBranch: gitBranch || null,
    defaultTitle,
    lastPreview,
    startedAt: startedAt || new Date(mtimeMs).toISOString(),
    lastActivityAt: lastConversationAt || lastActivityAt || new Date(mtimeMs).toISOString(),
    model,
    permissionMode: permissionMode || 'default',
    usage,
    lastEventRole: lastMeaningfulEvent?.role || null,
    lastEventTimestamp: lastMeaningfulEvent?.timestamp || null,
    lastAssistantError: Boolean(lastAssistantMessage?.isError),
    lastAssistantStopReason: lastAssistantMessage?.stopReason || null,
    pendingTools,
    pendingChoice,
  };
}

/**
 * Full streaming parse of a Claude Code JSONL session for conversation view,
 * full-text search, timeline, and exact per-model token/cost accounting.
 */
export async function parseClaudeSessionFull(filePath) {
  const messages = [];
  const timeline = [];
  const byModel = new Map();
  let costState = null;
  let cwd = null;
  let gitBranch = null;
  let permissionMode = 'default';
  let model = null;
  let index = 0;

  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });

  const pendingTools = new Map();

  for await (const line of rl) {
    index += 1;
    const obj = safeParseLine(line);
    if (!obj) continue;

    if (!cwd && obj.cwd) cwd = obj.cwd;
    if (obj.gitBranch) gitBranch = obj.gitBranch;
    if (obj.type === 'permission-mode' && obj.permissionMode) {
      permissionMode = obj.permissionMode;
      timeline.push({
        id: `tl-mode-${index}`,
        type: 'mode_changed',
        timestamp: obj.timestamp || null,
        summary: `Permission mode: ${obj.permissionMode}`,
      });
      continue;
    }
    if (obj.type === 'cost-state') {
      costState = obj;
      continue;
    }

    const msg = parseEntryToMessage(obj, index);
    if (!msg) continue;

    messages.push(msg);

    if (msg.role === 'user' && !msg.isMeta) {
      timeline.push({
        id: `tl-${msg.id}`,
        messageId: msg.id,
        type: 'user_message',
        timestamp: msg.timestamp,
        summary: msg.text.replace(/\s+/g, ' ').slice(0, 100),
      });
    } else if (msg.role === 'tool') {
      for (const b of msg.blocks) {
        if (b.type === 'tool_result' && b.toolUseId) {
          pendingTools.delete(b.toolUseId);
        }
      }
    } else if (msg.role === 'assistant') {
      if (msg.model) model = msg.model;
      if (msg.usage) {
        const key = msg.model || 'unknown';
        const prev = byModel.get(key) || {
          model: key,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheCreationTokens: 0,
          costUSD: 0,
          turns: 0,
        };
        prev.inputTokens += msg.usage.inputTokens;
        prev.outputTokens += msg.usage.outputTokens;
        prev.cacheReadTokens += msg.usage.cacheReadTokens;
        prev.cacheCreationTokens += msg.usage.cacheCreationTokens;
        prev.costUSD += msg.costUSD;
        prev.turns += 1;
        byModel.set(key, prev);
      }

      for (const b of msg.blocks) {
        if (b.type === 'tool_use') {
          if (b.id) pendingTools.set(b.id, b);
          timeline.push({
            id: `tl-tool-${msg.id}-${b.id || b.name}`,
            messageId: msg.id,
            type: b.name === 'AskUserQuestion' ? 'question_asked' : 'tool_call',
            timestamp: msg.timestamp,
            summary: b.name === 'AskUserQuestion' ? 'Asked a question' : `Tool: ${b.name}`,
          });
        }
      }

      if (msg.isError) {
        timeline.push({
          id: `tl-err-${msg.id}`,
          messageId: msg.id,
          type: 'error',
          timestamp: msg.timestamp,
          summary: msg.text.slice(0, 100) || 'API error',
        });
      }
    }
  }

  let totalInput = 0;
  let totalOutput = 0;
  let totalCacheRead = 0;
  let totalCacheCreation = 0;
  let totalCostUSD = 0;
  for (const m of byModel.values()) {
    totalInput += m.inputTokens;
    totalOutput += m.outputTokens;
    totalCacheRead += m.cacheReadTokens;
    totalCacheCreation += m.cacheCreationTokens;
    totalCostUSD += m.costUSD;
  }

  if (costState && typeof costState.totalCostUSD === 'number') {
    totalCostUSD = costState.totalCostUSD;
  }

  const unresolved = [...pendingTools.values()];
  const pendingChoice = extractAskUserQuestion(unresolved);

  return {
    cwd,
    gitBranch,
    permissionMode,
    model,
    messages,
    timeline,
    pendingTools: unresolved,
    pendingChoice,
    usage: {
      inputTokens: totalInput,
      outputTokens: totalOutput,
      cacheReadTokens: totalCacheRead,
      cacheCreationTokens: totalCacheCreation,
      totalTokens: totalInput + totalOutput + totalCacheRead + totalCacheCreation,
      costUSD: totalCostUSD,
      byModel: [...byModel.values()],
      exact: Boolean(costState),
    },
  };
}
