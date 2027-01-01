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

    // 2. Shorthand PR #12 / PR 12 / pull #12 / pull/12 (only when project's GitHub repo is known)
    if (defaultRepo) {
      for (const match of text.matchAll(/(?:^|[\s([「『（])(?:PR(?:\s+#?|\s*#)|pull(?:\s+request)?\s*#|pull\/)(\d+)\b/gi)) {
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

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
const JIRA_STOP_PREFIXES = new Set([
  'UTF', 'SHA', 'HTTP', 'HTTPS', 'TLS', 'SSL', 'ISO', 'RFC', 'ES', 'CSS', 'HTML',
  'GPT', 'PR', 'NODE', 'CVE', 'API', 'URL', 'URI', 'TCP', 'UDP', 'DNS', 'JWT',
  'AWS', 'GCP', 'SDK', 'CLI', 'MCP', 'SSE', 'DOM', 'IME', 'RAM', 'CPU', 'GPU',
  'ARM', 'RSA', 'AES', 'MD', 'JSON', 'YAML', 'SQL', 'BASE', 'OAI', 'LLM', 'MIME',
  'RGBA', 'OKLCH', 'HSL', 'RGB', 'X86', 'WIN', 'MAC', 'IOS', 'OSX', 'POSIX', 'ANSI',
]);
const GITHUB_RESERVED_OWNERS = new Set([
  'settings', 'features', 'orgs', 'topics', 'marketplace', 'explore', 'notifications',
  'pulls', 'issues', 'sponsors', 'pricing', 'enterprise', 'login', 'join', 'about', 'security',
]);

function cleanTrailingUrlPunctuation(raw) {
  let u = String(raw || '').trim();
  while (/[.,;:!?'"`>\]））」』】]$/.test(u)) {
    u = u.slice(0, -1);
  }
  while (u.endsWith(')') && (u.match(/\(/g) || []).length < (u.match(/\)/g) || []).length) {
    u = u.slice(0, -1);
  }
  return u;
}

/**
 * Auto-detects all resources referenced across a conversation's messages (and queued items):
 * - attachments: uploaded files/images (`[Attachment: ...]`) & `file://` links
 * - prs: GitHub Pull Request URLs & shorthand `PR #N`
 * - issues: GitHub Issue URLs, shorthand `issue #N` / `fixes #N`, Jira URLs & keys (`PROJ-123`)
 * - repos: Project GitHub repo + mentioned GitHub/GitLab/Bitbucket repo links
 * - links: Other external HTTP(S) links
 */
export function extractSessionResources(
  messages = [],
  projectPath = null,
  { queue = [], jiraBaseUrl = process.env.JIRA_BASE_URL || null, uploadsDir = null } = {},
) {
  const defaultRepo = detectGithubRepoFromPath(projectPath);
  const normalizedJiraBase = jiraBaseUrl ? String(jiraBaseUrl).replace(/\/+$/, '') : null;
  const normalizedUploadsDir = uploadsDir ? path.resolve(uploadsDir) : null;

  const attachmentsMap = new Map();
  const issuesMap = new Map();
  const reposMap = new Map();
  const linksMap = new Map();

  if (defaultRepo) {
    reposMap.set(`github:${defaultRepo.toLowerCase()}`, {
      provider: 'github',
      repo: defaultRepo,
      url: `https://github.com/${defaultRepo}`,
      isProjectRepo: true,
    });
  }

  const allEntries = [
    ...messages.map((m) => ({ text: String(m?.text || ''), timestamp: m?.timestamp || null, role: m?.role || 'assistant' })),
    ...queue.map((q) => ({ text: String(q?.text || ''), timestamp: q?.createdAt || null, role: 'user' })),
  ];

  const prs = extractMentionedPrs(allEntries, projectPath);
  const capturedUrls = new Set(prs.map((p) => p.url.toLowerCase()));

  for (const entry of allEntries) {
    const text = entry.text;
    if (!text) continue;

    // 1. Explicit `[Attachment: /abs/path]` tags
    for (const match of text.matchAll(/\[Attachment:\s*([^\]]+)\]/g)) {
      const rawPath = match[1].trim();
      if (!rawPath) continue;
      if (!attachmentsMap.has(rawPath)) {
        const name = path.basename(rawPath);
        const resolvedRaw = path.resolve(rawPath);
        const isUpload =
          /[\\/]\.ai-(?:chat|bro)[\\/]uploads[\\/]/.test(rawPath) ||
          Boolean(normalizedUploadsDir && resolvedRaw.startsWith(normalizedUploadsDir + path.sep));
        attachmentsMap.set(rawPath, {
          path: rawPath,
          name,
          kind: IMAGE_EXT_RE.test(name) ? 'image' : 'file',
          source: 'attachment',
          previewUrl: isUpload ? `/api/uploads/${encodeURIComponent(name)}` : null,
          timestamp: entry.timestamp,
        });
      }
    }

    // 2. `file:///abs/path` references
    for (const match of text.matchAll(/file:\/\/(\/[^\s)\]`"'>]+)/g)) {
      const rawWithAnchor = cleanTrailingUrlPunctuation(match[1]);
      const rawPath = rawWithAnchor.replace(/#.*$/, '');
      if (!rawPath) continue;
      let decodedPath = rawPath;
      try {
        decodedPath = decodeURIComponent(rawPath);
      } catch {
        // keep raw
      }
      if (!attachmentsMap.has(decodedPath)) {
        const name = path.basename(decodedPath);
        attachmentsMap.set(decodedPath, {
          path: decodedPath,
          name,
          kind: IMAGE_EXT_RE.test(name) ? 'image' : 'file',
          source: 'file_link',
          previewUrl: null,
          timestamp: entry.timestamp,
        });
      }
    }

    // 3. GitHub Issue URLs
    for (const match of text.matchAll(/https?:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/issues\/(\d+)/gi)) {
      const repo = match[1];
      const number = Number(match[2]);
      const url = `https://github.com/${repo}/issues/${number}`;
      const key = `gh:${repo.toLowerCase()}#${number}`;
      capturedUrls.add(url.toLowerCase());
      if (!issuesMap.has(key)) {
        issuesMap.set(key, {
          kind: 'github',
          key: `${repo}#${number}`,
          repo,
          number,
          url,
        });
      }
    }

    // 4. Shorthand GitHub Issues (`issue #45`, `fixes #45`, `closes #45`)
    if (defaultRepo) {
      for (const match of text.matchAll(/\b(?:issue|issues|fixes|fixed|closes|closed|resolves|resolved)\s+#(\d+)\b/gi)) {
        const number = Number(match[1]);
        if (!Number.isInteger(number) || number <= 0 || number > 1_000_000) continue;
        const key = `gh:${defaultRepo.toLowerCase()}#${number}`;
        if (!issuesMap.has(key)) {
          const url = `https://github.com/${defaultRepo}/issues/${number}`;
          issuesMap.set(key, {
            kind: 'github',
            key: `${defaultRepo}#${number}`,
            repo: defaultRepo,
            number,
            url,
          });
        }
      }
    }

    // 5. Jira browse URLs
    for (const match of text.matchAll(/https?:\/\/[^\s)\]`"'>]+\/browse\/([A-Z][A-Z0-9]{1,9}-\d{1,6})/g)) {
      const url = cleanTrailingUrlPunctuation(match[0]);
      const jiraKey = match[1];
      capturedUrls.add(url.toLowerCase());
      const mapKey = `jira:${jiraKey}`;
      issuesMap.set(mapKey, {
        kind: 'jira',
        key: jiraKey,
        repo: null,
        number: null,
        url,
      });
    }

    // 6. Jira issue keys in text (strict allowlist against common tech acronyms)
    for (const match of text.matchAll(/(?<![A-Za-z0-9_/-])([A-Z]{2,10})-(\d{1,6})(?![A-Za-z0-9_-])/g)) {
      const prefix = match[1];
      const num = match[2];
      if (JIRA_STOP_PREFIXES.has(prefix)) continue;
      const jiraKey = `${prefix}-${num}`;
      const mapKey = `jira:${jiraKey}`;
      if (!issuesMap.has(mapKey)) {
        issuesMap.set(mapKey, {
          kind: 'jira',
          key: jiraKey,
          repo: null,
          number: null,
          url: normalizedJiraBase ? `${normalizedJiraBase}/browse/${jiraKey}` : null,
        });
      }
    }

    // 7. All HTTP(S) URLs -> classify repos vs general links
    for (const match of text.matchAll(/https?:\/\/[^\s<>`"'()[\]{}\u4e00-\u9fff]+/gi)) {
      const url = cleanTrailingUrlPunctuation(match[0]);
      if (!url || url.length < 10) continue;
      const lower = url.toLowerCase();

      // Detect GitHub / GitLab / Bitbucket repo links
      const repoMatch = url.match(
        /^https?:\/\/(github\.com|gitlab\.com|bitbucket\.org)\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:\/|$|\?|#)/i,
      );
      if (repoMatch) {
        const host = repoMatch[1].toLowerCase();
        const owner = repoMatch[2];
        const repoName = repoMatch[3];
        if (!GITHUB_RESERVED_OWNERS.has(owner.toLowerCase())) {
          const provider = host.startsWith('github') ? 'github' : host.startsWith('gitlab') ? 'gitlab' : 'bitbucket';
          const fullRepo = `${owner}/${repoName}`;
          const repoUrl = `https://${host}/${fullRepo}`;
          const repoKey = `${provider}:${fullRepo.toLowerCase()}`;
          if (!reposMap.has(repoKey)) {
            reposMap.set(repoKey, {
              provider,
              repo: fullRepo,
              url: repoUrl,
              isProjectRepo: false,
            });
          }
          // Skip adding bare repo root to general links since it's in `repos`
          if (url.replace(/\/+$/, '').toLowerCase() === repoUrl.toLowerCase()) {
            capturedUrls.add(lower);
            continue;
          }
        }
      }

      if (capturedUrls.has(lower)) continue;
      if (/^https?:\/\/github\.com\/[^/]+\/[^/]+\/(?:pull|issues)\/\d+/i.test(url)) continue;

      if (!linksMap.has(lower)) {
        let host = '';
        try {
          host = new URL(url).hostname;
        } catch {
          continue;
        }
        linksMap.set(lower, { url, host });
      }
    }
  }

  const attachments = [...attachmentsMap.values()];
  const issues = [...issuesMap.values()];
  const repos = [...reposMap.values()];
  const links = [...linksMap.values()];
  const totalCount = attachments.length + prs.length + issues.length + repos.length + links.length;

  return {
    attachments,
    prs,
    issues,
    repos,
    links,
    totalCount,
  };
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
