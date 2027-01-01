/**
 * Search across a single session or all sessions + todos.
 */
export async function searchWorkspace({ index, store, query, sessionId = null, limit = 50 }) {
  const q = String(query || '').trim();
  if (!q) return { query: '', total: 0, results: [] };
  const needle = q.toLowerCase();
  const results = [];

  const targetSessions = sessionId
    ? index.listSessions().filter((s) => s.id === sessionId)
    : index.listSessions();

  // 1. Search todos if global search
  if (!sessionId) {
    for (const todo of store.listTodos()) {
      const hay = `${todo.title} ${(todo.links || []).map((l) => `${l.key || ''} ${l.title || ''}`).join(' ')}`;
      if (hay.toLowerCase().includes(needle)) {
        results.push({
          kind: 'todo',
          id: todo.id,
          projectId: todo.projectId,
          sessionId: todo.sessionId,
          title: todo.title,
          snippet: todo.title,
          timestamp: todo.updatedAt,
        });
      }
    }
  }

  // 2. Search sessions (title/project/preview first, then full message contents)
  for (const s of targetSessions) {
    if (results.length >= limit) break;

    const metaHay = `${s.title} ${s.projectName} ${s.gitBranch || ''}`.toLowerCase();
    if (metaHay.includes(needle)) {
      results.push({
        kind: 'session',
        sessionId: s.id,
        projectName: s.projectName,
        title: s.title,
        snippet: s.lastPreview || s.title,
        timestamp: s.lastActivityAt,
      });
    }

    const detail = await index.getSessionDetail(s.id);
    if (!detail) continue;

    for (const msg of detail.messages) {
      if (results.length >= limit) break;
      const text = msg.text || '';
      const pos = text.toLowerCase().indexOf(needle);
      if (pos === -1) continue;

      const start = Math.max(0, pos - 40);
      const end = Math.min(text.length, pos + q.length + 80);
      const snippet = (start > 0 ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');

      results.push({
        kind: 'message',
        sessionId: s.id,
        messageId: msg.id,
        role: msg.role,
        projectName: s.projectName,
        title: s.title,
        snippet,
        timestamp: msg.timestamp || s.lastActivityAt,
      });
    }
  }

  return {
    query: q,
    sessionId,
    total: results.length,
    results: results.slice(0, limit),
  };
}
