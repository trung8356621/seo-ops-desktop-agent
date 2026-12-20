/**
 * Prepare V2 read cache (pure; no React). One entry per read key.
 *   - A read runs once; screens reuse it (no duplicate calls when switching screens); reload is explicit.
 *   - Every read settles: success → ready; failure or timeout → error with a kind (rate_limited for HTTP 429), and the
 *     last good data is kept, so a spinner can never stay forever and Retry always works.
 */
const READ_TIMEOUT_MS = 45000;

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

export function createStore(onChange = () => {}, { timeoutMs = READ_TIMEOUT_MS } = {}) {
  const entries = new Map();
  const loaders = new Map();
  const inflight = new Map();
  const set = (key, v) => { entries.set(key, v); onChange(); };
  const load = (key, loader, force = false) => {
    if (loader) loaders.set(key, loader);
    const fn = loaders.get(key);
    if (!fn) return Promise.resolve(null);
    if (inflight.has(key)) return inflight.get(key);
    const cur = entries.get(key);
    if (cur && cur.status === 'ready' && !force) return Promise.resolve(cur.data);
    set(key, { status: 'loading', data: cur ? cur.data : null, error: null, kind: null });
    const p = withTimeout(Promise.resolve().then(fn), timeoutMs)
      .then((data) => { set(key, { status: 'ready', data, error: null, kind: null, at: Date.now() }); return data; })
      .catch((e) => { set(key, { status: 'error', data: cur ? cur.data : null, message: String((e && e.message) || e), kind: errKind(e) }); return null; })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  };
  return {
    entry: (key) => entries.get(key) || null,
    has: (key) => entries.has(key),
    load,
    /** Reload every cached read whose key starts with one of the prefixes (only reads already made). */
    invalidate: (...prefixes) => { for (const key of [...entries.keys()]) if (prefixes.some((p) => key.startsWith(p))) load(key, null, true); },
    peek: (key) => (entries.get(key) || {}).data || null,
  };
}

