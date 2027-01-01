import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const prCache = new Map();
const PR_CACHE_TTL_MS = 5 * 60 * 1000;

/**
 * Strictly read-only detection of GitHub `owner/repo` from `<projectPath>/.git/config`.
 */
export function detectGithubRepoFromPath(projectPath) {
  if (!projectPath) return null;
  try {
    const gitConfig = path.join(projectPath, '.git', 'config');
    if (!fs.existsSync(gitConfig)) return null;
    const raw = fs.readFileSync(gitConfig, 'utf8');
    const match = raw.match(/url\s*=\s*(?:https?:\/\/github\.com\/|git@github\.com:)([^/\s]+\/[^/\s]+?)(?:\.git)?\s*$/m);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

/**
 * Extracts deduplicated GitHub PR references mentioned in a conversation.
 * Supports full GitHub PR URLs and shorthand `PR #12` / `pull/12` (resolved against repo).
 */
export function extractMentionedPrs(messages = [], projectPath = null) {
  const defaultRepo = detectGithubRepoFromPath(projectPath);
  const found = new Map(); // "owner/repo#num" -> { repo, number, url }

  for (const m of messages) {
    const text = String(m?.text || '');
    if (!text) continue;

    // 1. Full GitHub PR URLs
    for (const match of text.matchAll(/https?:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)/gi)) {
      const repo = match[1];
      const number = Number(match[2]);
      const key = `${repo}#${number}`;
      if (!found.has(key)) {
        found.set(key, { repo, number, url: `https://github.com/${repo}/pull/${number}` });
      }
    }

    // 2. Shorthand PR #12 / pull #12 / pull/12 (only when project's GitHub repo is known)
    if (defaultRepo) {
      for (const match of text.matchAll(/\b(?:PR|pull(?:\s+request)?)\s*#?(\d+)\b/gi)) {
        const number = Number(match[1]);
        if (!Number.isInteger(number) || number <= 0 || number > 1_000_000) continue;
        const key = `${defaultRepo}#${number}`;
        if (!found.has(key)) {
          found.set(key, {
            repo: defaultRepo,
            number,
            url: `https://github.com/${defaultRepo}/pull/${number}`,
          });
        }
      }
    }
  }

  return [...found.values()].sort((a, b) => b.number - a.number);
}

/**
 * Fetches live PR metadata via optional `gh` CLI (gracefully degrades when missing).
 */
export async function getGithubPrDetail({ repo, number, runner = execFileAsync } = {}) {
  if (!repo || !number) {
    return { available: false, pr: null, error: 'repo and number are required' };
  }
  const cacheKey = `${repo}#${number}`;
  const cached = prCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const fields =
    'number,title,state,isDraft,url,headRefName,baseRefName,additions,deletions,changedFiles,author,updatedAt,body';
  try {
    const { stdout } = await runner(
      'gh',
      ['pr', 'view', String(number), '--repo', repo, '--json', fields],
      { timeout: 5000 },
    );
    const pr = JSON.parse(stdout || '{}');
    const data = {
      available: true,
      pr: {
        repo,
        number: pr.number || Number(number),
        title: pr.title || `PR #${number}`,
        state: pr.isDraft ? 'DRAFT' : pr.state || 'OPEN',
        isDraft: Boolean(pr.isDraft),
        url: pr.url || `https://github.com/${repo}/pull/${number}`,
        headRefName: pr.headRefName || '',
        baseRefName: pr.baseRefName || '',
        additions: Number(pr.additions || 0),
        deletions: Number(pr.deletions || 0),
        changedFiles: Number(pr.changedFiles || 0),
        author: pr.author?.login || '',
        updatedAt: pr.updatedAt || null,
        summary: String(pr.body || '').replace(/\s+/g, ' ').trim().slice(0, 220),
      },
    };
    prCache.set(cacheKey, { data, expiresAt: Date.now() + PR_CACHE_TTL_MS });
    return data;
  } catch (err) {
    return { available: false, pr: null, error: err.message };
  }
}

/**
 * Optional GitHub (`gh` CLI) and Jira REST integrations.
 * Strictly graceful degradation: missing tools/credentials cleanly disable only that integration.
 */
export async function getIntegrationsStatus(env = process.env) {
  let ghAvailable = false;
  try {
    await execFileAsync('gh', ['--version'], { timeout: 2000 });
    ghAvailable = true;
  } catch {
    ghAvailable = false;
  }

  const jiraBaseUrl = env.JIRA_BASE_URL ? env.JIRA_BASE_URL.replace(/\/+$/, '') : null;
  const jiraAvailable = Boolean(jiraBaseUrl && env.JIRA_API_TOKEN && env.JIRA_EMAIL);

  return {
    github: { available: ghAvailable },
    jira: { available: jiraAvailable, baseUrl: jiraAvailable ? jiraBaseUrl : null },
  };
}

export async function listGithubItems({ repo = null, limit = 20, runner = execFileAsync } = {}) {
  const args = ['issue', 'list', '--limit', String(limit), '--json', 'number,title,url,state'];
  if (repo) args.push('--repo', repo);
  try {
    const { stdout } = await runner('gh', args, { timeout: 5000 });
    const items = JSON.parse(stdout || '[]').map((it) => ({
      type: 'github',
      key: `#${it.number}`,
      title: it.title,
      url: it.url,
      state: it.state,
    }));
    return { available: true, items };
  } catch (err) {
    return { available: false, items: [], error: err.message };
  }
}

export async function listJiraIssues({
  jql = 'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC',
  limit = 20,
  env = process.env,
  fetchFn = fetch,
} = {}) {
  const baseUrl = env.JIRA_BASE_URL ? env.JIRA_BASE_URL.replace(/\/+$/, '') : null;
  if (!baseUrl || !env.JIRA_EMAIL || !env.JIRA_API_TOKEN) {
    return { available: false, items: [], error: 'Jira is not configured (set JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN).' };
  }
  const auth = Buffer.from(`${env.JIRA_EMAIL}:${env.JIRA_API_TOKEN}`).toString('base64');
  try {
    const url = `${baseUrl}/rest/api/3/search/jql?jql=${encodeURIComponent(jql)}&maxResults=${limit}&fields=summary,status`;
    const res = await fetchFn(url, {
      headers: {
        Authorization: `Basic ${auth}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      return { available: true, items: [], error: `Jira HTTP ${res.status}` };
    }
    const data = await res.json();
    const items = (data.issues || []).map((it) => ({
      type: 'jira',
      key: it.key,
      title: it.fields?.summary || it.key,
      url: `${baseUrl}/browse/${it.key}`,
      state: it.fields?.status?.name || '',
    }));
    return { available: true, items };
  } catch (err) {
    return { available: true, items: [], error: err.message };
  }
}
