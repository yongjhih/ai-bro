import fs from 'node:fs';
import path from 'node:path';

/**
 * Fallback USD pricing per 1M tokens when cost-state is absent.
 * Updated conservatively for Claude 4.x / 3.7 / 3.5 families.
 */
const MODEL_PRICING = [
  { match: /opus/i, input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 },
  { match: /sonnet/i, input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  { match: /haiku/i, input: 0.8, output: 4, cacheRead: 0.08, cacheWrite: 1.0 },
];

export function estimateCostUSD(model, usage) {
  if (!usage) return 0;
  const pricing = MODEL_PRICING.find((p) => p.match.test(model || '')) || MODEL_PRICING[1];
  const input = Number(usage.input_tokens || 0);
  const output = Number(usage.output_tokens || 0);
  const cacheRead = Number(usage.cache_read_input_tokens || 0);
  const cacheWrite = Number(usage.cache_creation_input_tokens || 0);

  return (
    (input * pricing.input +
      output * pricing.output +
      cacheRead * pricing.cacheRead +
      cacheWrite * pricing.cacheWrite) /
    1_000_000
  );
}

/**
 * Auto-detects Claude Code billing/routing mode without hardcoding a single path.
 * Strictly read-only on ~/.claude/settings.json and process.env.
 */
export function detectClaudeBilling({ claudeDir, env = process.env, settings = null, model = null } = {}) {
  let loadedSettings = settings;
  if (!loadedSettings && claudeDir) {
    try {
      const settingsPath = path.join(claudeDir, 'settings.json');
      if (fs.existsSync(settingsPath)) {
        loadedSettings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
      }
    } catch {
      loadedSettings = {};
    }
  }
  const mergedEnv = {
    ...(loadedSettings?.env || {}),
    ...env,
  };

  if (mergedEnv.ANTHROPIC_BASE_URL) {
    let host = mergedEnv.ANTHROPIC_BASE_URL;
    try {
      host = new URL(mergedEnv.ANTHROPIC_BASE_URL).host;
    } catch {
      // keep raw string
    }
    return {
      mode: 'gateway',
      provider: host,
      detail: `Custom gateway (${host})`,
      includedInPlan: false,
    };
  }

  if (
    mergedEnv.CLAUDE_CODE_USE_BEDROCK === '1' ||
    mergedEnv.CLAUDE_CODE_USE_BEDROCK === 'true'
  ) {
    return {
      mode: 'cloud',
      provider: 'aws-bedrock',
      detail: 'AWS Bedrock',
      includedInPlan: false,
    };
  }

  if (
    mergedEnv.CLAUDE_CODE_USE_VERTEX === '1' ||
    mergedEnv.CLAUDE_CODE_USE_VERTEX === 'true'
  ) {
    return {
      mode: 'cloud',
      provider: 'google-vertex',
      detail: 'Google Cloud Vertex AI',
      includedInPlan: false,
    };
  }

  if (
    mergedEnv.CLAUDE_CODE_USE_FOUNDRY === '1' ||
    mergedEnv.CLAUDE_CODE_USE_FOUNDRY === 'true'
  ) {
    return {
      mode: 'cloud',
      provider: 'azure-foundry',
      detail: 'Azure AI Foundry',
      includedInPlan: false,
    };
  }

  if (mergedEnv.ANTHROPIC_API_KEY || loadedSettings?.apiKeyHelper) {
    return {
      mode: 'api_key',
      provider: 'anthropic-api',
      detail: loadedSettings?.apiKeyHelper ? 'API key helper' : 'Anthropic API key',
      includedInPlan: false,
    };
  }

  return {
    mode: 'subscription',
    provider: 'claude-plan',
    detail: model ? `Claude Subscription (${model})` : 'Claude Subscription',
    includedInPlan: true,
  };
}
