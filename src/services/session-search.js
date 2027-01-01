/**
 * Fast, role-filtered, thinking-aware paginated search within a single session's messages.
 * Default `includeThinking: false` searches only conversational message text (user / assistant)
 * and skips thinking/tool trace blocks for high signal and speed.
 */

function extractSnippet(text, matchIdx, matchLen, maxLen = 150) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  if (!flat) return { snippet: '', matchStart: -1, matchLength: 0 };
  const lower = flat.toLowerCase();
  const needlePos = matchIdx >= 0 ? matchIdx : 0;
  if (flat.length <= maxLen) {
    return { snippet: flat, matchStart: needlePos, matchLength: matchLen };
  }
  const half = Math.floor((maxLen - matchLen) / 2);
  let start = Math.max(0, needlePos - half);
  let end = Math.min(flat.length, start + maxLen);
  if (end - start < maxLen) {
    start = Math.max(0, end - maxLen);
  }
  const prefix = start > 0 ? '…' : '';
  const suffix = end < flat.length ? '…' : '';
  const slice = flat.slice(start, end);
  const adjustedStart = needlePos >= start && needlePos < end ? needlePos - start + prefix.length : -1;
  return {
    snippet: `${prefix}${slice}${suffix}`,
    matchStart: adjustedStart,
    matchLength: adjustedStart >= 0 ? matchLen : 0,
  };
}

function getBlockSearchableText(block) {
  if (!block) return '';
  if (block.type === 'thinking' || block.type === 'tool_result' || block.type === 'text') {
    return String(block.text || '');
  }
  if (block.type === 'tool_use') {
    const parts = [block.name || ''];
    if (block.input) {
      try {
        parts.push(JSON.stringify(block.input));
      } catch {
        // ignore
      }
    }
    return parts.filter(Boolean).join(' ');
  }
  return '';
}

/**
 * Searches a single session's messages with role filter, thinking toggle, and pagination.
 * Results are returned newest-first so recent relevant messages appear at the top.
 */
export function searchSessionMessages(
  messages = [],
  {
    query = '',
    role = 'all',
    includeThinking = false,
    offset = 0,
    limit = 30,
  } = {},
) {
  const needle = String(query || '').trim().toLowerCase();
  const safeOffset = Math.max(0, Number(offset) || 0);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 30));
  const safeRole = role === 'user' || role === 'assistant' ? role : 'all';

  if (!needle) {
    return {
      query: '',
      role: safeRole,
      includeThinking: Boolean(includeThinking),
      total: 0,
      offset: safeOffset,
      limit: safeLimit,
      hasMore: false,
      items: [],
    };
  }

  const matches = [];

  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (!msg) continue;

    const effectiveRole = msg.side === 'right' || msg.role === 'user' ? 'user' : 'assistant';
    if (safeRole !== 'all' && effectiveRole !== safeRole) continue;

    // 1. Check primary conversational text first
    const flatText = String(msg.text || '').replace(/\s+/g, ' ').trim();
    if (flatText) {
      const pos = flatText.toLowerCase().indexOf(needle);
      if (pos !== -1) {
        const { snippet, matchStart, matchLength } = extractSnippet(flatText, pos, needle.length);
        matches.push({
          id: msg.id,
          messageIndex: i,
          role: effectiveRole,
          timestamp: msg.timestamp || null,
          matchedIn: 'text',
          snippet,
          matchStart,
          matchLength,
        });
        continue;
      }
    }

    // 2. Only scan thinking / tool blocks when `includeThinking` is explicitly enabled
    if (includeThinking && Array.isArray(msg.blocks)) {
      for (const block of msg.blocks) {
        if (block.type !== 'thinking' && block.type !== 'tool_use' && block.type !== 'tool_result') {
          continue;
        }
        const raw = getBlockSearchableText(block).replace(/\s+/g, ' ').trim();
        if (!raw) continue;
        const pos = raw.toLowerCase().indexOf(needle);
        if (pos !== -1) {
          const { snippet, matchStart, matchLength } = extractSnippet(raw, pos, needle.length);
          matches.push({
            id: msg.id,
            messageIndex: i,
            role: effectiveRole,
            timestamp: msg.timestamp || null,
            matchedIn: block.type === 'thinking' ? 'thinking' : 'tool',
            snippet,
            matchStart,
            matchLength,
          });
          break;
        }
      }
    }
  }

  const page = matches.slice(safeOffset, safeOffset + safeLimit);
  return {
    query: String(query || '').trim(),
    role: safeRole,
    includeThinking: Boolean(includeThinking),
    total: matches.length,
    offset: safeOffset,
    limit: safeLimit,
    hasMore: safeOffset + page.length < matches.length,
    items: page,
  };
}
