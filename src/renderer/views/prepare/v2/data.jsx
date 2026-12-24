import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, unwrap } from '../../../api';
import { createStore } from './store.mjs';

/**
 * Prepare V2 data layer: one cache per Prepare screen tree, keyed by read.
 *   - Each read runs once; switching screens reuses it (no duplicate calls), a screen asks for a reload explicitly.
 *   - Every read ends: success → ready, failure or timeout → error with kind (rate_limited for HTTP 429), so no
 *     spinner can stay forever, and every error offers Retry.
 *   - No polling. Refresh comes from explicit Retry / after a mutation / from the app's own done-events.
 */

const StoreCtx = createContext(null);

// The context value changes with every store change (tick), so every screen that reads the store re-renders when a
// read settles. A stable value would let React skip consumers and leave a finished read showing "Đang tải".
/** onSiteChanged: a step of a website was changed here (apply, verify, confirm…), so the app must read its locks again. */
export function StoreProvider({ children, onSiteChanged }) {
  const changed = useRef(onSiteChanged);
  changed.current = onSiteChanged;
  const [tick, setTick] = useState(0);
  const ref = useRef(null);
  if (!ref.current) ref.current = createStore(() => setTick((n) => n + 1), { onSiteChanged: (id) => { if (changed.current) changed.current(id); } });
  const value = useMemo(() => ({ store: ref.current, tick }), [tick]);
  return <StoreCtx.Provider value={value}>{children}</StoreCtx.Provider>;
}

export function useStore() { return useContext(StoreCtx).store; }

/** One read. key null = not needed yet (idle). */
export function useResource(key, loader) {
  const { store } = useContext(StoreCtx);
  const lref = useRef(loader);
  lref.current = loader;
  useEffect(() => { if (key) store.load(key, () => lref.current()); }, [key, store]);
  const e = key ? store.entry(key) : null;
  const reload = useCallback(() => (key ? store.load(key, () => lref.current(), true) : null), [key, store]);
  return useMemo(() => ({ status: key ? (e ? e.status : 'loading') : 'idle', data: e ? e.data : null, message: e ? e.message : null, kind: e ? e.kind : null, reload }), [key, e, reload]);
}

/**
 * Several reads whose list can change (one per website, one per cluster): key → entry. Each settles on its own; a key
 * already read, loading or failed is not read again until its own reload. The map only changes when an entry does.
 * @param reqs [{ key, load }]
 */
export function useResources(reqs) {
  const { store } = useContext(StoreCtx);
  const rref = useRef(reqs);
  rref.current = reqs;
  const keys = reqs.map((r) => r.key).join('|');
  useEffect(() => { for (const r of rref.current) if (!store.has(r.key)) store.load(r.key, r.load); }, [keys, store]);
  const last = useRef({});
  const next = Object.fromEntries(reqs.map((r) => [r.key, store.entry(r.key)]));
  const names = Object.keys(next);
  if (names.length !== Object.keys(last.current).length || names.some((k) => last.current[k] !== next[k])) last.current = next;
  return last.current;
}

/** A mutation with its busy / error / notice state. */
export function useAction() {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const run = useCallback(async (name, fn, okText = null) => {
    setBusy(name); setError(null); setNotice(null);
    try { const r = await fn(); if (okText) setNotice(okText); return r; } catch (e) { setError(String((e && e.message) || e)); return null; } finally { setBusy(null); }
  }, []);
  return { busy, error, notice, run, setError, setNotice };
}

export { api, unwrap };
