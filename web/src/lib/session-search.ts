import type { ConversationStreamItem } from './message-groups';
import type { MessageBlock, SessionSearchResultItem, SessionSearchRole } from './types';

export interface SessionSearchOptions {
  role?: SessionSearchRole;
  includeThinking?: boolean;
}

function extractSnippet(text: string, matchIdx: number, matchLen: number, maxLen = 150) {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (!flat) return { snippet: '', matchStart: -1, matchLength: 0 };
  if (flat.length <= maxLen) {
    return { snippet: flat, matchStart: matchIdx, matchLength: matchLen };
  }
  const half = Math.floor((maxLen - matchLen) / 2);
  let start = Math.max(0, matchIdx - half);
  let end = Math.min(flat.length, start + maxLen);
  if (end - start < maxLen) {
    start = Math.max(0, end - maxLen);
  }
  const prefix = start > 0 ? '…' : '';
  const suffix = end < flat.length ? '…' : '';
  const slice = flat.slice(start, end);
  const adjustedStart =
    matchIdx >= start && matchIdx < end ? matchIdx - start + prefix.length : -1;
  return {
    snippet: `${prefix}${slice}${suffix}`,
    matchStart: adjustedStart,
    matchLength: adjustedStart >= 0 ? matchLen : 0,
  };
}

function getBlockText(b: MessageBlock): string {
  if (b.type === 'thinking' || b.type === 'tool_result' || b.type === 'text') {
    return String(b.text || '');
  }
  if (b.type === 'tool_use') {
    const parts = [b.name || ''];
    if (b.input) {
      try {
        parts.push(JSON.stringify(b.input));
      } catch {
        // ignore
      }
    }
    return parts.filter(Boolean).join(' ');
  }
  return '';
}

/**
 * Finds all matching messages inside a single conversation with role filtering and
 * thinking exclusion by default. Returns matches newest-first for a Messenger-style list.
 */
export function findConversationMatches(
  groupedStream: ConversationStreamItem[],
  query: string,
  options: SessionSearchOptions = {},
): SessionSearchResultItem[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];

  const roleFilter: SessionSearchRole = options.role || 'all';
  const includeThinking = Boolean(options.includeThinking);
  const matches: SessionSearchResultItem[] = [];

  for (let i = groupedStream.length - 1; i >= 0; i -= 1) {
    const entry = groupedStream[i];
    if (entry.kind === 'trace_group') {
      if (!includeThinking || roleFilter === 'user') continue;
      for (const b of entry.blocks) {
        const raw = getBlockText(b).replace(/\s+/g, ' ').trim();
        if (!raw) continue;
        const pos = raw.toLowerCase().indexOf(needle);
        if (pos !== -1) {
          const { snippet, matchStart, matchLength } = extractSnippet(raw, pos, needle.length);
          matches.push({
            id: entry.id,
            kind: 'trace_group',
            elementId: `trace-${entry.id}`,
            streamIndex: i,
            role: 'assistant',
            timestamp: null,
            matchedIn: b.type === 'thinking' ? 'thinking' : 'tool',
            snippet,
            matchStart,
            matchLength,
          });
          break;
        }
      }
      continue;
    }

    const msg = entry.message;
    const effectiveRole: 'user' | 'assistant' =
      msg.side === 'right' || msg.role === 'user' ? 'user' : 'assistant';
    if (roleFilter !== 'all' && effectiveRole !== roleFilter) continue;

    // 1. Primary conversational text (always searched)
    const flatText = String(msg.text || '').replace(/\s+/g, ' ').trim();
    if (flatText) {
      const pos = flatText.toLowerCase().indexOf(needle);
      if (pos !== -1) {
        const { snippet, matchStart, matchLength } = extractSnippet(flatText, pos, needle.length);
        matches.push({
          id: msg.id,
          kind: 'message',
          elementId: `msg-${msg.id}`,
          streamIndex: i,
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

    // 2. Thinking / tool blocks ONLY when `includeThinking` is explicitly enabled
    if (includeThinking && Array.isArray(msg.blocks)) {
      for (const b of msg.blocks) {
        if (b.type !== 'thinking' && b.type !== 'tool_use' && b.type !== 'tool_result') continue;
        const raw = getBlockText(b).replace(/\s+/g, ' ').trim();
        if (!raw) continue;
        const pos = raw.toLowerCase().indexOf(needle);
        if (pos !== -1) {
          const { snippet, matchStart, matchLength } = extractSnippet(raw, pos, needle.length);
          matches.push({
            id: msg.id,
            kind: 'message',
            elementId: `msg-${msg.id}`,
            streamIndex: i,
            role: effectiveRole,
            timestamp: msg.timestamp || null,
            matchedIn: b.type === 'thinking' ? 'thinking' : 'tool',
            snippet,
            matchStart,
            matchLength,
          });
          break;
        }
      }
    }
  }

  return matches;
}
