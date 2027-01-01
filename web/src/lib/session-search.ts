import type { ConversationStreamItem } from './message-groups';
import type { MessageBlock } from './types';

export interface SessionSearchMatch {
  id: string;
  kind: 'message' | 'trace_group';
  elementId: string;
}

function blockMatches(b: MessageBlock, needle: string): boolean {
  if (b.text && b.text.toLowerCase().includes(needle)) return true;
  if (b.name && b.name.toLowerCase().includes(needle)) return true;
  if (b.input) {
    try {
      if (JSON.stringify(b.input).toLowerCase().includes(needle)) return true;
    } catch {
      // ignore
    }
  }
  return false;
}

/**
 * Finds all matching messages and collapsed trace groups inside a single conversation.
 */
export function findConversationMatches(
  groupedStream: ConversationStreamItem[],
  query: string,
): SessionSearchMatch[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];

  const matches: SessionSearchMatch[] = [];
  for (const entry of groupedStream) {
    if (entry.kind === 'trace_group') {
      if (entry.blocks.some((b) => blockMatches(b, needle))) {
        matches.push({
          id: entry.id,
          kind: 'trace_group',
          elementId: `trace-${entry.id}`,
        });
      }
      continue;
    }

    const msg = entry.message;
    const hit =
      (msg.text && msg.text.toLowerCase().includes(needle)) ||
      (msg.blocks || []).some((b) => blockMatches(b, needle));
    if (hit) {
      matches.push({
        id: msg.id,
        kind: 'message',
        elementId: `msg-${msg.id}`,
      });
    }
  }

  return matches;
}
