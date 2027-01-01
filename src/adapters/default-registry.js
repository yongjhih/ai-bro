import { AdapterRegistry } from './registry.js';
import { ClaudeCodeAdapter } from './claude-code/index.js';
import { CodexAdapter } from './codex/index.js';
import { AgyAdapter } from './agy/index.js';
import { OpenCodeAdapter } from './opencode/index.js';

export function createDefaultRegistry(config, overrides = {}) {
  const registry = new AdapterRegistry();
  const enabled = overrides.adapters || ['claude-code', 'codex', 'agy', 'opencode'];

  if (enabled.includes('claude-code')) {
    registry.register(new ClaudeCodeAdapter(config));
  }
  if (enabled.includes('codex')) {
    registry.register(new CodexAdapter({ codexDir: overrides.codexDir }));
  }
  if (enabled.includes('agy')) {
    registry.register(new AgyAdapter({ agyBrainDir: overrides.agyBrainDir }));
  }
  if (enabled.includes('opencode')) {
    registry.register(new OpenCodeAdapter({ opencodeDir: overrides.opencodeDir }));
  }
  return registry;
}
