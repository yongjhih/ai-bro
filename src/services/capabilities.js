import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';

const execFileAsync = promisify(execFile);

async function hasBinary(name) {
  try {
    await execFileAsync(process.platform === 'win32' ? 'where' : 'which', [name], { timeout: 1500 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Inspects optional integrations (gh, Jira, Docker, iTerm2, Claude CLI).
 * Missing tools cleanly disable only their respective feature.
 */
export async function detectCapabilities() {
  const [gh, docker, claude] = await Promise.all([
    hasBinary('gh'),
    hasBinary('docker'),
    hasBinary('claude'),
  ]);

  const jiraConfigured = Boolean(
    process.env.JIRA_BASE_URL && (process.env.JIRA_API_TOKEN || process.env.JIRA_EMAIL),
  );
  const itermInstalled =
    process.platform === 'darwin' && fs.existsSync('/Applications/iTerm.app');

  return {
    claude,
    iterm: itermInstalled,
    gh,
    jira: jiraConfigured,
    docker,
    platform: process.platform,
  };
}
