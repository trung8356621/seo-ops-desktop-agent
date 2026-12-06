'use strict';

const { assertAdapter } = require('./contract');

/** Product Adapter Registry: the only way the Core reaches a product. */
class ProductAdapterRegistry {
  constructor() { this.adapters = new Map(); }

  register(adapter) {
    assertAdapter(adapter);
    if (this.adapters.has(adapter.id)) throw new Error(`Adapter ${adapter.id} is already registered`);
    this.adapters.set(adapter.id, adapter);
    return adapter;
  }

  get(id) {
    const a = this.adapters.get(id);
    if (!a) { const e = new Error(`Unknown product adapter "${id}"`); e.kind = 'unsupported'; throw e; }
    return a;
  }

  has(id) { return this.adapters.has(id); }

  list() { return [...this.adapters.values()].map((a) => ({ id: a.id, label: a.label, resourceType: a.resourceType })); }
}

module.exports = { ProductAdapterRegistry };
