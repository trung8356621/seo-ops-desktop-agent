import { useEffect } from 'react';
import contract from '../../shared/agent-run-contract.js';

/**
 * What is on screen, for the orders given from the command bar: every open screen publishes its own part, a closed screen
 * takes its part away. A snapshot is copied when an order is sent and never changes afterwards.
 *
 * Part ids: 'app' < 'planning' < 'planning:items'. A deeper part wins over the one above it; a value left out (null)
 * keeps what the part above says. Only ids, labels, order and filters: business numbers are read again from SEO-OPS.
 */
const depth = (id) => (id === 'app' ? 0 : id.split(':').length);

export function createScreenStore({ now = () => new Date().toISOString() } = {}) {
  const parts = new Map(); // id → { value, json }
  const listeners = new Set();
  let version = 0;
  const changed = () => { version += 1; [...listeners].forEach((fn) => fn()); };
  const store = {
    publish(id, value) {
      if (!value) { store.withdraw(id); return; }
      const json = JSON.stringify(value);
      if (parts.has(id) && parts.get(id).json === json) return;
      parts.set(id, { value: JSON.parse(json), json });
      changed();
    },
    withdraw(id) { if (parts.delete(id)) changed(); },
    has: (id) => parts.has(id),
    part: (id) => (parts.has(id) ? parts.get(id).value : null),
    snapshot() {
      const app = store.part('app') || {};
      const merged = { params: {}, filters: {} };
      for (const [, { value }] of [...parts].sort(([a], [b]) => depth(a) - depth(b))) {
        if (value.view && app.view && value.view !== app.view) continue; // a screen that is being left
        for (const [k, v] of Object.entries(value)) {
          if (v == null) continue;
          if (k === 'params') Object.assign(merged.params, v); else merged[k] = v;
        }
      }
      return contract.screenContext({ ...merged, captured_at: now() });
    },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    version: () => version,
  };
  return store;
}

/** The one store of the app. */
export const screen = createScreenStore();

/** A screen says what it shows (null: nothing to say yet); its part is withdrawn when the screen closes. */
export function useScreenContext(id, value, store = screen) {
  useEffect(() => { store.publish(id, value); });
  useEffect(() => () => store.withdraw(id), [id, store]);
}
