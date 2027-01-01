import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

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
