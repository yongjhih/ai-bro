import { BaseAdapter } from './interface.js';

export class AdapterRegistry {
  constructor() {
    this.adapters = new Map();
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
}
