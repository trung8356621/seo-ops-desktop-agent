/**
 * Prepare V2 read cache (pure; no React). One entry per read key.
 *   - A read runs once; screens reuse it (no duplicate calls when switching screens); reload is explicit.
 *   - Every read settles: success → ready; failure or timeout → error with a kind (rate_limited for HTTP 429), and the
 *     last good data is kept, so a spinner can never stay forever and Retry always works.
 *   - Reads of one lane share a small concurrency limit (the backend has few workers). Waiting in the lane does not
 *     count against the read's timeout, and one failed or slow read never fails the others.
 */
/** Longer than the main process may take for one call (up to 180 s) or for a call that waits its turn (HTTP 429). */
const READ_TIMEOUT_MS = 300000;

export function withTimeout(promise, ms = READ_TIMEOUT_MS) {
  let t;
  const timeout = new Promise((_, reject) => { t = setTimeout(() => { const e = new Error('Hết thời gian chờ SEO-OPS trả lời.'); e.kind = 'timeout'; reject(e); }, ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(t));
}

export const errKind = (e) => {
  const m = String((e && e.message) || e || '');
  // The main process tags HTTP 429 as a generic refusal; the message still says so.
  if ((e && e.kind === 'rate_limited') || /\b429\b|too many|rate.?limit/i.test(m)) return 'rate_limited';
  if (e && e.kind) return e.kind;
  return 'error';
};

/** Lane by key prefix → how many of its reads run at once. */
const LANES = { 'fnd:status:': 2, 'fnd:strategy:': 2, 'ind:summary:': 2, 'kws:site:': 1 };

export function createStore(onChange = () => {}, { onSiteChanged = () => {}, timeoutMs = READ_TIMEOUT_MS, lanes = LANES } = {}) {
  const entries = new Map();
  const loaders = new Map();
  const inflight = new Map();
  const started = new Set();
  const running = new Map();
  const waiting = new Map();
  const inLane = (key, start) => {
    const lane = Object.keys(lanes).find((p) => key.startsWith(p));
    if (!lane) return start();
    const next = () => {
      const q = waiting.get(lane) || [];
      if (!q.length || (running.get(lane) || 0) >= lanes[lane]) return;
      running.set(lane, (running.get(lane) || 0) + 1);
      q.shift()();
    };
    return new Promise((resolve, reject) => {
      waiting.set(lane, [...(waiting.get(lane) || []), () => start().then(resolve, reject).finally(() => { running.set(lane, running.get(lane) - 1); next(); })]);
      next();
    });
  };
  const set = (key, v) => { entries.set(key, v); onChange(); };
  const load = (key, loader, force = false) => {
    if (loader) loaders.set(key, loader);
    const fn = loaders.get(key);
    if (!fn) return Promise.resolve(null);
    if (inflight.has(key)) return inflight.get(key);
    const cur = entries.get(key);
    if (cur && cur.status === 'ready' && !force) return Promise.resolve(cur.data);
    set(key, { status: 'loading', data: cur ? cur.data : null, error: null, kind: null });
    const p = inLane(key, () => { started.add(key); return withTimeout(Promise.resolve().then(fn), timeoutMs); })
      .then((data) => { set(key, { status: 'ready', data, error: null, kind: null, at: Date.now() }); return data; })
      .catch((e) => { set(key, { status: 'error', data: cur ? cur.data : null, message: String((e && e.message) || e), kind: errKind(e) }); return null; })
      .finally(() => { inflight.delete(key); started.delete(key); });
    inflight.set(key, p);
    return p;
  };
  // A read already running may predate the change that asks for the refresh: read once more when it ends.
  const refresh = (key) => (started.has(key) ? inflight.get(key).then(() => load(key, null, true)) : load(key, null, true));
  return {
    entry: (key) => entries.get(key) || null,
    has: (key) => entries.has(key),
    load,
    /** Reload every cached read whose key starts with one of the prefixes (only reads already made). */
    invalidate: (...prefixes) => { for (const key of [...entries.keys()]) if (prefixes.some((p) => key.startsWith(p))) refresh(key); if (prefixes.some((p) => p.startsWith('fnd:status'))) onSiteChanged(null); },
    /** Reload the per-website reads (`fnd:<read>:<siteId>…`, `kws:site|show:<siteId>…`) of one website, and the sum they are in. */
    invalidateSite: (siteId) => { for (const key of [...entries.keys()]) if (key === 'kws:overview' || ((key.startsWith('fnd:') || key.startsWith('kws:site:') || key.startsWith('kws:show:')) && key.split(':')[2] === String(siteId))) refresh(key); onSiteChanged(Number(siteId)); },
    peek: (key) => (entries.get(key) || {}).data || null,
  };
}

