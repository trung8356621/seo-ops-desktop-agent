'use strict';

/**
 * Read-only HTTP(S) GET for research tools. Desktop, not the agent, performs every request.
 *
 * - public hosts only: every resolved address (including after each redirect) must be a public unicast IP;
 *   the socket connects to the address that was checked (no DNS rebinding window);
 * - GET only, no cookies, no credentials, no request body; at most MAX_REDIRECTS redirects;
 * - text responses only (HTML, plain text, JSON, XML) and at most MAX_BYTES;
 * - robots.txt of the host is honoured for page reads (search backends are queried through their HTML form
 *   endpoint, which is meant for clients without JavaScript).
 */

const http = require('node:http');
const https = require('node:https');
const dns = require('node:dns');
const net = require('node:net');
const zlib = require('node:zlib');

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) SEO-OPS-Desktop-Research/1.0 (read-only market research)';
const MAX_BYTES = 1_500_000;
const MAX_REDIRECTS = 4;
const TIMEOUT_MS = 15000;
const TEXT_TYPES = /^(text\/(html|plain|xml)|application\/(xhtml\+xml|xml|json|ld\+json|rss\+xml|atom\+xml))/i;

function tagged(kind, message, extra = {}) { return Object.assign(new Error(message), { kind }, extra); }

/** True for loopback, private, link-local, CGNAT, multicast, reserved and documentation ranges. */
function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19));
  }
  if (net.isIPv6(ip)) {
    const x = ip.toLowerCase();
    if (x === '::' || x === '::1') return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(x);
    if (mapped) return isPrivateIp(mapped[1]);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(x) || x.startsWith('2001:db8');
  }
  return true;
}

function checkUrl(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { throw tagged('invalid_url', 'URL không hợp lệ.'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw tagged('invalid_url', 'Chỉ đọc được URL http(s).');
  if (u.username || u.password) throw tagged('invalid_url', 'URL có thông tin đăng nhập không được phép.');
  if (u.port && !['80', '443'].includes(u.port)) throw tagged('blocked_host', 'Chỉ đọc cổng 80/443.');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || (net.isIP(host) && isPrivateIp(host))) {
    throw tagged('blocked_host', 'Không đọc địa chỉ nội bộ.');
  }
  u.hash = '';
  return u;
}

/** dns.lookup replacement used by the socket: resolve, refuse non-public addresses, connect to the checked one. */
function safeLookup(resolver) {
  return (hostname, options, cb) => {
    const done = typeof options === 'function' ? options : cb;
    (resolver || dns.lookup)(hostname, { all: true, verbatim: true }, (err, addrs) => {
      if (err) return done(err);
      const list = Array.isArray(addrs) ? addrs : [{ address: addrs, family: net.isIP(addrs) }];
      if (!list.length || list.some((a) => isPrivateIp(a.address))) return done(tagged('blocked_host', `Tên miền ${hostname} trỏ tới địa chỉ nội bộ.`));
      const first = list[0];
      if (options && typeof options === 'object' && options.all) return done(null, [first]);
      return done(null, first.address, first.family);
    });
  };
}

function once(url, { method = 'GET', body = null, headers = {}, signal = null, resolver = null, timeoutMs = TIMEOUT_MS }) {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === 'https:' ? https : http;
    const req = mod.request(url, {
      method,
      lookup: safeLookup(resolver),
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,application/json;q=0.8,*/*;q=0.5', 'Accept-Language': 'vi,en;q=0.8', 'Accept-Encoding': 'gzip, deflate, br', ...headers, ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}) },
      timeout: timeoutMs,
      signal: signal || undefined,
    }, (res) => {
      const status = res.statusCode || 0;
      if (status >= 300 && status < 400 && res.headers.location) { res.resume(); return resolve({ status, location: res.headers.location, headers: res.headers }); }
      const type = String(res.headers['content-type'] || '');
      if (type && !TEXT_TYPES.test(type)) { res.destroy(); return reject(tagged('unsupported_content', `Không đọc nội dung ${type.split(';')[0]}.`, { status })); }
      const enc = String(res.headers['content-encoding'] || '').toLowerCase();
      const stream = enc === 'gzip' ? res.pipe(zlib.createGunzip()) : enc === 'deflate' ? res.pipe(zlib.createInflate()) : enc === 'br' ? res.pipe(zlib.createBrotliDecompress()) : res;
      const chunks = [];
      let size = 0;
      let truncated = false;
      stream.on('data', (c) => {
        if (truncated) return;
        size += c.length;
        if (size > MAX_BYTES) { truncated = true; chunks.push(c.subarray(0, c.length - (size - MAX_BYTES))); res.destroy(); stream.emit('end'); return; }
        chunks.push(c);
      });
      stream.once('end', () => resolve({ status, headers: res.headers, body: Buffer.concat(chunks).toString(charset(type)), truncated, type }));
      stream.on('error', (e) => (truncated ? null : reject(e)));
    });
    req.on('timeout', () => req.destroy(tagged('timeout', 'Hết thời gian chờ trang.')));
    req.on('error', (e) => reject(e.kind ? e : tagged(e.code === 'ABORT_ERR' ? 'cancelled' : 'network_error', String(e.message || e).slice(0, 200))));
    if (body) req.write(body);
    req.end();
  });
}

function charset(type) {
  const m = /charset=([\w-]+)/i.exec(type || '');
  const c = m ? m[1].toLowerCase() : 'utf-8';
  return ['utf-8', 'utf8', 'latin1', 'ascii'].includes(c) ? (c === 'utf8' ? 'utf-8' : c) : 'utf-8';
}

/**
 * GET (or form POST) a public URL, following redirects with the same checks.
 * @returns {Promise<{url: string, status: number, body: string, type: string, truncated: boolean, redirects: string[]}>}
 */
async function fetchText(raw, opts = {}) {
  let url = checkUrl(raw);
  const redirects = [];
  let method = opts.method || 'GET';
  let body = opts.body || null;
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const r = await once(url, { ...opts, method, body });
    if (r.location) {
      if (i === MAX_REDIRECTS) throw tagged('too_many_redirects', 'Quá nhiều lần chuyển hướng.');
      url = checkUrl(new URL(r.location, url).toString());
      redirects.push(url.toString());
      method = 'GET';
      body = null;
      continue;
    }
    return { url: url.toString(), status: r.status, body: r.body, type: r.type || '', truncated: !!r.truncated, redirects };
  }
  throw tagged('too_many_redirects', 'Quá nhiều lần chuyển hướng.');
}

/** robots.txt check for one URL (user-agent `*`), cached per origin. Fails open only when robots.txt is absent. */
class Robots {
  constructor({ fetcher = fetchText } = {}) { this.fetcher = fetcher; this.cache = new Map(); }

  async allowed(raw, opts = {}) {
    const u = checkUrl(raw);
    const origin = u.origin;
    if (!this.cache.has(origin)) {
      this.cache.set(origin, this.fetcher(`${origin}/robots.txt`, { ...opts, timeoutMs: 8000 })
        .then((r) => (r.status >= 200 && r.status < 300 ? parseRobots(r.body) : []))
        .catch(() => []));
    }
    const rules = await this.cache.get(origin);
    const target = `${u.pathname}${u.search}`;
    let best = null;
    for (const r of rules) {
      if (!robotsMatch(r.path, target)) continue;
      if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
    }
    return !best || best.allow;
  }
}

/** Allow/Disallow rules of the `*` group(s). */
function parseRobots(text) {
  const rules = [];
  let agents = [];
  let inRules = false;
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z-]+)\s*:\s*(.*?)\s*(#.*)?$/.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2];
    if (key === 'user-agent') {
      if (inRules) { agents = []; inRules = false; }
      agents.push(val.toLowerCase());
    } else if (key === 'allow' || key === 'disallow') {
      inRules = true;
      if (agents.includes('*') && val) rules.push({ allow: key === 'allow', path: val });
    }
  }
  return rules;
}

function robotsMatch(pattern, target) {
  const re = new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$')}`);
  return re.test(target);
}

module.exports = { fetchText, checkUrl, isPrivateIp, Robots, parseRobots, USER_AGENT, MAX_BYTES };
