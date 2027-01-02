import { AdapterRegistry } from './registry.js';
import { ClaudeCodeAdapter } from './claude-code/index.js';
import { CodexAdapter } from './codex/index.js';
import { AgyAdapter } from './agy/index.js';
import { OpenCodeAdapter } from './opencode/index.js';
import { createGrokAdapter } from './presets.js';
import { loadJsonAdaptersSync, loadJsAdapterPlugins } from './plugin-loader.js';

export function createDefaultRegistry(config, overrides = {}) {
  const registry = new AdapterRegistry();
  const enabled = overrides.adapters || ['claude-code', 'codex', 'agy', 'opencode', 'grok'];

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
  if (enabled.includes('grok')) {
    registry.register(createGrokAdapter({ grokDir: overrides.grokDir }));
  }

  // Load user-provided declarative JSON CLI & ACP adapters (`~/.ai-chat/adapters/*.json`)
  if (overrides.loadExternalAdapters !== false) {
    loadJsonAdaptersSync(registry, overrides.adaptersDir || config?.adaptersDir, config);
  }

  // Allow programmatic extra adapter instances (useful for embedding & tests)
  if (Array.isArray(overrides.extraAdapters)) {
    for (const extra of overrides.extraAdapters) {
      registry.register(extra);
    }
  }

  // Expose async plugin loader for `~/.ai-chat/plugins/*.mjs`
  registry.loadPlugins = async (cfg = config) => {
    if (overrides.loadExternalAdapters === false) return;
    await loadJsAdapterPlugins(registry, {
      ...cfg,
      pluginsDir: overrides.pluginsDir || cfg?.pluginsDir,
    });
  };

  return registry;
}
