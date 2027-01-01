import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { isImeEvent } from '@/lib/ime';
import { AttentionBadge, HibernatedTag, UnreadDot } from '@/components/StatusIndicators';
import { getMessages } from '@/lib/i18n';
import { groupConversationItems } from '@/lib/message-groups';
import type { SessionMessage } from '@/lib/types';

describe('IME composition safety', () => {
  it('blocks shortcuts when isComposing is true or keyCode is 229', () => {
    const composing = { isComposing: true, key: 'Escape', keyCode: 27 } as unknown as KeyboardEvent;
    expect(isImeEvent(composing, 0)).toBe(true);

    const legacy229 = { isComposing: false, key: 'ArrowDown', keyCode: 229 } as unknown as KeyboardEvent;
    expect(isImeEvent(legacy229, 0)).toBe(true);

    const postWindow = { isComposing: false, key: 'Enter', keyCode: 13 } as unknown as KeyboardEvent;
    expect(isImeEvent(postWindow, Date.now())).toBe(true);

    const normal = { isComposing: false, key: 'Enter', keyCode: 13 } as unknown as KeyboardEvent;
    expect(isImeEvent(normal, Date.now() - 500)).toBe(false);
  });
});

describe('Orthogonal status indicators & bilingual glossary', () => {
  it('renders attention, unread, and hibernated simultaneously without occluding each other', () => {
    render(
      <div>
        <UnreadDot unread={true} label="未讀" />
        <AttentionBadge attention="needs_input" locale="zh-TW" compact />
        <HibernatedTag hibernated={{ at: '2027-01-01T00:00:00.000Z' }} locale="zh-TW" />
      </div>,
    );
    expect(screen.getByLabelText('未讀')).toBeTruthy();
    expect(screen.getByText('等待回覆')).toBeTruthy();
    expect(screen.getByText('已休眠')).toBeTruthy();
  });

  it('supports both zh-TW and en canonical glossary labels', () => {
    expect(getMessages('zh-TW').attention.needs_approval).toBe('等待批准');
    expect(getMessages('en').attention.needs_approval).toBe('Waiting for approval');
    expect(getMessages('zh-TW').delivery.read_by_ai).toBe('AI 已讀');
    expect(getMessages('en').delivery.read_by_ai).toBe('Read by AI');
  });
});

describe('Conversation trace grouping', () => {
  it('merges consecutive thinking and tool-only messages into a single collapsible group', () => {
    const msgs: SessionMessage[] = [
      { id: 'u1', parentId: null, role: 'user', side: 'right', timestamp: '2027-01-01T00:00:00Z', text: 'Check logs', blocks: [{ type: 'text', text: 'Check logs' }] },
      { id: 't1', parentId: null, role: 'assistant', side: 'left', timestamp: '2027-01-01T00:00:01Z', text: '', blocks: [{ type: 'thinking', text: 'step 1' }, { type: 'tool_use', name: 'read_file', input: {} }] },
      { id: 't2', parentId: null, role: 'tool', side: 'left', timestamp: '2027-01-01T00:00:02Z', text: '', blocks: [{ type: 'tool_result', text: 'ok' }] },
      { id: 't3', parentId: null, role: 'assistant', side: 'left', timestamp: '2027-01-01T00:00:03Z', text: '', blocks: [{ type: 'thinking', text: 'step 2' }] },
      { id: 'a1', parentId: null, role: 'assistant', side: 'left', timestamp: '2027-01-01T00:00:05Z', text: 'Logs look healthy.', blocks: [{ type: 'text', text: 'Logs look healthy.' }] },
    ];
    const grouped = groupConversationItems(msgs);
    expect(grouped.length).toBe(3);
    expect(grouped[0].kind).toBe('message');
    expect(grouped[1].kind).toBe('trace_group');
    if (grouped[1].kind === 'trace_group') {
      expect(grouped[1].blocks.length).toBe(4);
      expect(grouped[1].messageIds).toEqual(['t1', 't2', 't3']);
    }
    expect(grouped[2].kind).toBe('message');
  });
});
