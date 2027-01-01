/**
 * Timeline & Usage analytics — supports both single-session and global views.
 */
export async function getTimeline({ index, sessionId = null, limit = 200 }) {
  if (sessionId) {
    const detail = await index.getSessionDetail(sessionId);
    if (!detail) return null;
    return {
      scope: 'session',
      sessionId,
      events: detail.timeline.slice(-limit).reverse(),
    };
  }

  const sessions = index.listSessions().slice(0, 60);
  const events = [];
  for (const s of sessions) {
    events.push({
      id: `global-act-${s.id}`,
      sessionId: s.id,
      sessionTitle: s.title,
      projectName: s.projectName,
      type: `attention_${s.attention}`,
      attention: s.attention,
      timestamp: s.lastActivityAt,
      summary: s.lastPreview || s.title,
    });
  }

  events.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

  return {
    scope: 'global',
    sessionId: null,
    events: events.slice(0, limit),
  };
}

export async function getUsageAnalytics({ index, registry, sessionId = null }) {
  const defaultAdapter = registry.get('claude-code') || registry.list()[0];
  const billing = defaultAdapter ? defaultAdapter.detectBilling() : { mode: 'subscription', provider: 'unknown' };

  if (sessionId) {
    const detail = await index.getSessionDetail(sessionId);
    if (!detail) return null;
    return {
      scope: 'session',
      sessionId,
      title: detail.title,
      projectName: detail.projectName,
      billing: detail.billing || billing,
      totals: {
        inputTokens: detail.usage.inputTokens,
        outputTokens: detail.usage.outputTokens,
        cacheReadTokens: detail.usage.cacheReadTokens,
        cacheCreationTokens: detail.usage.cacheCreationTokens,
        totalTokens: detail.usage.totalTokens,
        costUSD: detail.usage.costUSD,
      },
      byModel: detail.usage.byModel || [],
    };
  }

  const sessions = index.listSessions();
  const totals = {
    sessions: sessions.length,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    totalTokens: 0,
    costUSD: 0,
  };

  const byProjectMap = new Map();
  const byModelMap = new Map();
  const byDayMap = new Map();

  for (const s of sessions) {
    const u = s.usage || {};
    const input = Number(u.inputTokens || 0);
    const output = Number(u.outputTokens || 0);
    const cacheRead = Number(u.cacheReadTokens || 0);
    const cacheCreation = Number(u.cacheCreationTokens || 0);
    const total = input + output + cacheRead + cacheCreation;
    const costUSD = Number(u.costUSD || 0);

    totals.inputTokens += input;
    totals.outputTokens += output;
    totals.cacheReadTokens += cacheRead;
    totals.cacheCreationTokens += cacheCreation;
    totals.totalTokens += total;
    totals.costUSD += costUSD;

    const proj = byProjectMap.get(s.projectId) || {
      projectId: s.projectId,
      projectName: s.projectName,
      sessions: 0,
      totalTokens: 0,
      costUSD: 0,
    };
    proj.sessions += 1;
    proj.totalTokens += total;
    proj.costUSD += costUSD;
    byProjectMap.set(s.projectId, proj);

    const modelKey = s.model || 'unknown';
    const mod = byModelMap.get(modelKey) || {
      model: modelKey,
      sessions: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      totalTokens: 0,
      costUSD: 0,
    };
    mod.sessions += 1;
    mod.inputTokens += input;
    mod.outputTokens += output;
    mod.cacheReadTokens += cacheRead;
    mod.cacheCreationTokens += cacheCreation;
    mod.totalTokens += total;
    mod.costUSD += costUSD;
    byModelMap.set(modelKey, mod);

    const day = (s.lastActivityAt || new Date().toISOString()).slice(0, 10);
    const d = byDayMap.get(day) || {
      day,
      sessions: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      totalTokens: 0,
      costUSD: 0,
    };
    d.sessions += 1;
    d.inputTokens += input;
    d.outputTokens += output;
    d.cacheReadTokens += cacheRead;
    d.cacheCreationTokens += cacheCreation;
    d.totalTokens += total;
    d.costUSD += costUSD;
    byDayMap.set(day, d);
  }

  return {
    scope: 'global',
    sessionId: null,
    billing,
    totals,
    byProject: [...byProjectMap.values()].sort(
      (a, b) => b.costUSD - a.costUSD || b.totalTokens - a.totalTokens,
    ),
    byModel: [...byModelMap.values()].sort(
      (a, b) => b.costUSD - a.costUSD || b.totalTokens - a.totalTokens,
    ),
    byDay: [...byDayMap.values()].sort((a, b) => a.day.localeCompare(b.day)),
  };
}
