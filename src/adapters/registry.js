import fs from 'node:fs';
import path from 'node:path';
import { BaseAdapter } from './interface.js';
import { BUILTIN_ADAPTER_META } from './presets.js';
import { resolveCliBinary } from '../services/cli-spawn.js';

function isBinaryInstalled(binName) {
  if (!binName) return false;
  const resolved = resolveCliBinary(binName);
  if (!resolved) return false;
  if (path.isAbsolute(resolved)) {
    try {
      return fs.existsSync(resolved);
    } catch {
      return false;
    }
  }
  return false;
}

export class AdapterRegistry {
  constructor() {
    this.adapters = new Map();
    this.pluginErrors = [];
  }

  register(adapter) {
    if (!(adapter instanceof BaseAdapter)) {
      throw new Error('Adapter must extend BaseAdapter');
    }
    this.adapters.set(adapter.id, adapter);
    return this;
  }

  get(id) {
    return this.adapters.get(id) || null;
  }

  list() {
    return [...this.adapters.values()];
  }

  listManifests() {
    return this.list().map((adapter) => {
      const base = adapter.getManifest ? adapter.getManifest() : {};
      const meta = BUILTIN_ADAPTER_META[adapter.id] || {};
      const cliBinary = base.cliBinary && base.cliBinary !== adapter.id
        ? base.cliBinary
        : meta.cliBinary || base.cliBinary || adapter.id;
      const models = Array.isArray(base.models) && base.models.length > 0
        ? base.models
        : meta.models || [];
      const permissionModes =
        Array.isArray(base.permissionModes) && base.permissionModes.length > 0
          ? base.permissionModes
          : meta.permissionModes || [];
      const capabilities = {
        ...(meta.capabilities || {}),
        ...(base.capabilities || {}),
      };
      return {
        id: adapter.id,
        displayName: adapter.displayName,
        protocol: base.protocol || 'cli',
        cliBinary,
        cliInstalled: isBinaryInstalled(cliBinary),
        source: base.source || meta.source || 'builtin',
        description: base.description || meta.description || '',
        models,
        permissionModes,
        capabilities,
      };
    });
  }
}
