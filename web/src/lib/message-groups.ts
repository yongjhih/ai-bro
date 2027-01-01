import type { MessageBlock, SessionMessage } from './types';

export type ConversationStreamItem =
  | { kind: 'message'; message: SessionMessage }
  | {
      kind: 'trace_group';
      id: string;
      messageIds: string[];
      blocks: MessageBlock[];
    };

function isTraceOnlyMessage(msg: SessionMessage): boolean {
  if (msg.side === 'right' || msg.role === 'user') return false;
  if (msg.isError) return false;
  if (msg.text && msg.text.trim().length > 0) return false;
  return msg.blocks.length > 0;
}

/**
 * Merges consecutive thinking / tool_use / tool_result-only messages into a single
 * compact collapsible trace group so intermediate agent steps never spam the Messenger stream.
 */
export function groupConversationItems(messages: SessionMessage[]): ConversationStreamItem[] {
  const out: ConversationStreamItem[] = [];
  let currentGroup: {
    kind: 'trace_group';
    id: string;
    messageIds: string[];
    blocks: MessageBlock[];
  } | null = null;

  for (const msg of messages) {
    if (isTraceOnlyMessage(msg)) {
      if (!currentGroup) {
        currentGroup = {
          kind: 'trace_group',
          id: `trace-${msg.id}`,
          messageIds: [msg.id],
          blocks: [...msg.blocks],
        };
        out.push(currentGroup);
      } else {
        currentGroup.messageIds.push(msg.id);
        currentGroup.blocks.push(...msg.blocks);
      }
    } else {
      currentGroup = null;
      out.push({ kind: 'message', message: msg });
    }
  }

  return out;
}
