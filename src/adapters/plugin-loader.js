import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { BaseAdapter } from './interface.js';
import { GenericCliAdapter } from './generic-cli.js';
import { resolveCliBinary, resolveSafeCwd } from '../services/cli-spawn.js';

/**
 * Synchronously loads declarative JSON CLI adapters from `~/.ai-chat/adapters/*.json`.
 * Each JSON file describes a CLI agent (e.g. `grok.json`, `aider.json`, `gemini.json`)
 * and is instantiated as a zero-boilerplate `GenericCliAdapter`.
 */
export function loadJsonAdaptersSync(registry, adaptersDir) {
  if (!adaptersDir || !fs.existsSync(adaptersDir)) return;
  let entries;
  try {
    entries = fs.readdirSync(adaptersDir, { withFileTypes: true });
  } catch (err) {
    registry.pluginErrors.push({ file: adaptersDir, error: err.message });
    return;
  }

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const fullPath = path.join(adaptersDir, entry.name);
    try {
      const raw = fs.readFileSync(fullPath, 'utf8');
      const spec = JSON.parse(raw);
      const specs = Array.isArray(spec) ? spec : [spec];
      for (const item of specs) {
        if (!item || typeof item !== 'object') continue;
        const adapter = new GenericCliAdapter({
          ...item,
          source: 'json',
        });
        registry.register(adapter);
      }
    } catch (err) {
      registry.pluginErrors.push({
        file: fullPath,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}

/**
 * Asynchronously loads custom ESM JS adapter plugins from `~/.ai-chat/plugins/*.mjs`.
 *
 * A plugin module may export:
 * - `export function createAdapter(ctx)` -> returns `BaseAdapter` or `BaseAdapter[]`
 * - `export default` -> a `BaseAdapter` instance, a factory function `(ctx) => ...`, or a declarative spec object
 */
export async function loadJsAdapterPlugins(registry, config) {
  const pluginsDir = config?.pluginsDir;
  if (!pluginsDir || !fs.existsSync(pluginsDir)) return;
  let entries;
  try {
    entries = fs.readdirSync(pluginsDir, { withFileTypes: true });
  } catch (err) {
    registry.pluginErrors.push({ file: pluginsDir, error: err.message });
    return;
  }

  const ctx = {
    config,
    BaseAdapter,
    GenericCliAdapter,
    resolveCliBinary,
    resolveSafeCwd,
  };

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.mjs')) continue;
    const fullPath = path.join(pluginsDir, entry.name);
    try {
      const mod = await import(`${pathToFileURL(fullPath).href}?t=${Date.now()}`);
      const factory =
        typeof mod.createAdapter === 'function'
          ? mod.createAdapter
          : typeof mod.default === 'function'
            ? mod.default
            : null;
      const produced = factory ? await factory(ctx) : mod.default;
      const list = Array.isArray(produced) ? produced : produced ? [produced] : [];
      for (const item of list) {
        if (item instanceof BaseAdapter) {
          if (!item.source || item.source === 'json') item.source = 'plugin';
          registry.register(item);
        } else if (item && typeof item === 'object' && item.id) {
          registry.register(new GenericCliAdapter({ ...item, source: 'plugin' }));
        }
      }
    } catch (err) {
      registry.pluginErrors.push({
        file: fullPath,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
