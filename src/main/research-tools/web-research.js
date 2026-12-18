'use strict';

/**
 * Read-only web research tools that Desktop runs for an agent (market research evidence).
 *
 * The agent never reaches the network itself: it calls `web_search` / `web_fetch` on Desktop's MCP server
 * (mcp-server.js), Native Agent Core maps those calls to application capabilities (`appTools`, operation `app`)
 * and Desktop's permission rule allows exactly those two capabilities. Every result is recorded in a per-run
 * ledger with a stable source ref (WEB-n), the URL, the time Desktop retrieved it and an excerpt, so the host
 * can verify every web source the agent cites (the agent cannot invent a retrieval).
 *
 * Search backends are discovered at runtime (`backends()`): a keyless HTML search endpoint is built in; more
 * (for example a paid SERP API) can be registered with `registerBackend` without touching the agent side.
 * A backend that answers with a bot challenge is reported unavailable: Desktop never tries to get past it.
 */

const crypto = require('node:crypto');
const { fetchText, Robots, checkUrl } = require('./fetcher');
const { extractPage, excerptOf, decode, clean } = require('./extract');

const CAPABILITIES = Object.freeze({ search: 'web.search', fetch: 'web.fetch' });
// Searches + fetches stay below the run's Core tool-call budget (market-research BUDGET.maxToolCalls), so the
// Desktop budget answers first with a tool error and the agent can still finish its answer.
const DEFAULT_LIMITS = Object.freeze({ searches: 5, fetches: 6, results: 8, pageChars: 6000 });
const MARKET_REGION = { VN: 'vn-vi', US: 'us-en', UK: 'uk-en', GB: 'uk-en', SG: 'sg-en', AU: 'au-en', JP: 'jp-jp', KR: 'kr-kr', TH: 'th-th', ID: 'id-id' };

function tagged(kind, message, extra = {}) { return Object.assign(new Error(message), { kind }, extra); }
function host(u) { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } }

/** Keyless HTML search (DuckDuckGo HTML endpoint, intended for clients without JavaScript). */
const duckduckgoHtml = {
  id: 'duckduckgo-html',
  name: 'DuckDuckGo (HTML, không cần key)',
  requires_key: false,
  async search(query, { market = null, limit = 8, fetcher = fetchText, signal = null } = {}) {
    const region = MARKET_REGION[String(market || '').toUpperCase()] || 'wt-wt';
    const r = await fetcher('https://html.duckduckgo.com/html/', {
      method: 'POST',
      body: new URLSearchParams({ q: query, kl: region }).toString(),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: 'https://html.duckduckgo.com/' },
      signal,
    });
    if (r.status === 202 || r.status === 403 || r.status === 429 || /anomaly-modal|challenge-form|captcha/i.test(r.body)) {
      throw tagged('blocked', 'Dịch vụ tìm kiếm yêu cầu xác minh chống bot; Desktop không vượt qua bước này.', { status: r.status });
    }
    if (r.status !== 200) throw tagged('search_failed', `Dịch vụ tìm kiếm trả HTTP ${r.status}.`, { status: r.status });
    const out = [];
    const parts = r.body.split(/<div[^>]+class="([^"]*\bresult\b[^"]*)"/i);
    for (let i = 1; i + 1 < parts.length; i += 2) {
      const cls = parts[i];
      const b = parts[i + 1];
      if (/result--ad\b/.test(cls)) continue;
      const a = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(b);
      if (!a) continue;
      let url = decode(a[1]);
      const uddg = /[?&]uddg=([^&]+)/.exec(url);
      if (uddg) url = decodeURIComponent(uddg[1]);
      if (url.startsWith('//')) url = `https:${url}`;
      if (!/^https?:\/\//i.test(url) || /duckduckgo\.com\/y\.js/.test(url)) continue;
      const snip = /class="result__snippet"[^>]*>([\s\S]*?)<\/(a|div|td)>/i.exec(b);
      out.push({ url, title: clean(a[2]).slice(0, 300), snippet: snip ? clean(snip[1]).slice(0, 500) : '' });
      if (out.length >= limit) break;
    }
    return { results: out, region };
  },
};

class WebResearch {
  /**
   * @param {object} [o]
   * @param {Function} [o.fetcher] fetchText-compatible (tests)
   * @param {() => number} [o.now]
   */
  constructor({ fetcher = fetchText, now = () => Date.now(), robots = null } = {}) {
    this.fetcher = fetcher;
    this.now = now;
    this.robots = robots || new Robots({ fetcher });
    this.registry = new Map([[duckduckgoHtml.id, duckduckgoHtml]]);
    this.lastTest = null;
  }

  registerBackend(backend) {
    if (!backend || !backend.id || typeof backend.search !== 'function') throw tagged('invalid_config', 'Backend tìm kiếm cần id và search().');
    this.registry.set(backend.id, backend);
  }

  /** Search backends Desktop can use right now (keyless or configured). */
  backends() { return [...this.registry.values()].filter((b) => !b.requires_key || b.configured).map((b) => ({ id: b.id, name: b.name, requires_key: !!b.requires_key })); }

  /** Ledger of one research run. */
  newLedger({ runId = null, market = null, ownDomains = [], limits = {}, onRecord = null } = {}) {
    return new Ledger(this, { runId, market, ownDomains, limits: { ...DEFAULT_LIMITS, ...limits }, onRecord });
  }

  /**
   * Real retrieval test without AI: one search and one page read through the same code the agent uses.
   * @returns {Promise<{ok: boolean, checked_at: string, search: object, fetch: object, backend: string|null}>}
   */
  async selfTest({ query = 'thị trường balo Việt Nam', market = 'VN', signal = null } = {}) {
    const ledger = this.newLedger({ market, limits: { searches: 1, fetches: 2 } });
    const res = { ok: false, checked_at: new Date(this.now()).toISOString(), backend: null, search: { status: 'unavailable' }, fetch: { status: 'untested' } };
    try {
      const s = await ledger.search({ query, limit: 5 }, { signal });
      res.backend = s.backend;
      res.search = { status: s.results.length ? 'verified' : 'no_results', query, results: s.results.length, source_ref: s.source_ref, first_url: s.results[0] ? s.results[0].url : null };
      for (const r of s.results.slice(0, 2)) {
        try {
          const f = await ledger.fetch({ url: r.url }, { signal });
          res.fetch = { status: 'verified', url: f.url, title: f.title, chars: f.chars, source_ref: f.source_ref, http_status: f.http_status };
          break;
        } catch (e) { res.fetch = { status: 'failed', url: r.url, error: e.kind || 'error', message: String(e.message || e).slice(0, 200) }; }
      }
    } catch (e) {
      res.search = { status: e.kind === 'blocked' ? 'blocked' : 'unavailable', query, error: e.kind || 'error', message: String(e.message || e).slice(0, 200) };
    }
    res.ok = res.search.status === 'verified' && res.fetch.status === 'verified';
    res.records = ledger.records.map((x) => ({ ref: x.ref, kind: x.kind, url: x.url, title: x.title, retrieved_at: x.retrieved_at }));
    this.lastTest = res;
    return res;
  }
}

class Ledger {
  constructor(tools, { runId, market, ownDomains, limits, onRecord }) {
    this.tools = tools;
    this.runId = runId;
    this.market = market;
    this.own = new Set((ownDomains || []).map((d) => String(d).replace(/^www\./, '').toLowerCase()).filter(Boolean));
    this.limits = limits;
    this.onRecord = onRecord;
    this.records = [];
    this.pages = new Map(); // url → record (fetch)
    this.searches = 0;
    this.fetches = 0;
    this.seq = 0;
  }

  ref() { this.seq += 1; return `WEB-${this.seq}`; }

  push(rec) {
    this.records.push(rec);
    if (this.onRecord) { try { this.onRecord(rec); } catch { /* best effort */ } }
    return rec;
  }

  async search({ query, limit = null } = {}, { signal = null } = {}) {
    const q = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (q.length < 2) throw tagged('invalid_input', 'Thiếu truy vấn tìm kiếm.');
    if (this.searches >= this.limits.searches) throw tagged('budget_exceeded', `Đã dùng hết ${this.limits.searches} lượt tìm kiếm của lần chạy này.`);
    this.searches += 1;
    const backends = this.tools.backends();
    if (!backends.length) throw tagged('unavailable', 'Không có dịch vụ tìm kiếm nào khả dụng.');
    let lastErr = null;
    for (const b of backends) {
      const backend = this.tools.registry.get(b.id);
      try {
        const out = await backend.search(q, { market: this.market, limit: Math.min(Number(limit) || this.limits.results, this.limits.results), fetcher: this.tools.fetcher, signal });
        const rec = this.push({
          ref: this.ref(), kind: 'search', capability: 'web_search', backend: b.id, query: q, market: this.market, region: out.region || null,
          url: `https://duckduckgo.com/?q=${encodeURIComponent(q)}`, title: `Kết quả tìm kiếm: ${q}`,
          retrieved_at: new Date(this.tools.now()).toISOString(),
          results: out.results.map((r, i) => ({ position: i + 1, url: r.url, title: r.title, snippet: r.snippet, domain: host(r.url), own_site: this.own.has(host(r.url)) })),
        });
        rec.excerpt = rec.results.slice(0, 5).map((r) => `${r.position}. ${r.title} — ${r.domain}`).join(' | ').slice(0, 1000);
        return { source_ref: rec.ref, backend: b.id, query: q, retrieved_at: rec.retrieved_at, results: rec.results };
      } catch (e) { lastErr = e; }
    }
    throw lastErr || tagged('unavailable', 'Tìm kiếm thất bại.');
  }

  async fetch({ url, focus = null } = {}, { signal = null } = {}) {
    const u = checkUrl(url).toString();
    const cached = this.pages.get(u);
    if (cached) return this.view(cached, focus);
    if (this.fetches >= this.limits.fetches) throw tagged('budget_exceeded', `Đã dùng hết ${this.limits.fetches} lượt đọc trang của lần chạy này.`);
    this.fetches += 1;
    if (!(await this.tools.robots.allowed(u, { signal }))) throw tagged('robots_disallowed', 'robots.txt của website không cho phép đọc trang này.');
    const r = await this.tools.fetcher(u, { signal });
    if (r.status >= 400) throw tagged('http_error', `Trang trả HTTP ${r.status}.`, { status: r.status });
    const page = /html|xml/i.test(r.type) || /^\s*</.test(r.body) ? extractPage(r.body) : { title: null, description: null, published_at: null, modified_at: null, canonical: null, lang: null, text: String(r.body).slice(0, 12000), headings: [] };
    const rec = this.push({
      ref: this.ref(), kind: 'fetch', capability: 'web_fetch', url: r.url, requested_url: u, http_status: r.status, title: page.title, description: page.description,
      published_at: page.published_at, modified_at: page.modified_at, lang: page.lang, domain: host(r.url), own_site: this.own.has(host(r.url)),
      retrieved_at: new Date(this.tools.now()).toISOString(), truncated: r.truncated, chars: page.text.length,
      text: page.text, headings: page.headings, content_hash: crypto.createHash('sha256').update(page.text).digest('hex').slice(0, 16),
    });
    rec.excerpt = (page.description || excerptOf(page.text, [], 600)).slice(0, 1000);
    this.pages.set(u, rec);
    return this.view(rec, focus);
  }

  /** What the agent receives for a page: bounded text, focused around `focus` terms when given. */
  view(rec, focus) {
    const terms = String(focus || '').split(/[,;|]/).map((s) => s.trim()).filter(Boolean).slice(0, 5);
    const max = this.limits.pageChars;
    const text = terms.length ? excerptOf(rec.text, terms, max) : rec.text.slice(0, max);
    return { source_ref: rec.ref, url: rec.url, title: rec.title, published_at: rec.published_at, retrieved_at: rec.retrieved_at, own_site: rec.own_site, http_status: rec.http_status, chars: rec.chars, headings: rec.headings.slice(0, 12), text, truncated_for_agent: rec.text.length > text.length };
  }

  get(ref) { return this.records.find((r) => r.ref === ref) || null; }

  /** Market research `sources` entry for a ledger record (backend source contract). */
  source(ref, { market = null } = {}) {
    const r = this.get(ref);
    if (!r) return null;
    return {
      ref: r.ref,
      source_type: 'web',
      title: String(r.title || r.url).slice(0, 300),
      url: r.url,
      retrieved_at: r.retrieved_at,
      ...(r.published_at ? { published_at: r.published_at } : {}),
      market: market || this.market || null,
      capability: r.capability,
      excerpt: String(r.excerpt || '').slice(0, 1000),
    };
  }

  /** Evidence text for number tracing (search snippets and page text Desktop actually retrieved). */
  evidenceText() {
    return this.records.map((r) => (r.kind === 'search' ? r.results.map((x) => `${x.title} ${x.snippet}`).join('\n') : `${r.title || ''}\n${r.text || ''}`));
  }

  summary() {
    return {
      searches: this.searches,
      fetches: this.fetches,
      limits: this.limits,
      records: this.records.map((r) => ({ ref: r.ref, kind: r.kind, backend: r.backend || null, query: r.query || null, url: r.url, title: r.title, retrieved_at: r.retrieved_at, published_at: r.published_at || null, own_site: r.own_site || false, results: r.results ? r.results.length : undefined, chars: r.chars, http_status: r.http_status, content_hash: r.content_hash })),
    };
  }

  /**
   * The retrieved public text behind each WEB-n, as the agent could read it (search result titles/snippets, page
   * text). Kept in the local run record so findings can be audited against their cited source after the run: search
   * snippets change between retrievals and cannot be reproduced later.
   */
  evidenceRecords() {
    return this.records.map((r) => (r.kind === 'search'
      ? { ref: r.ref, kind: r.kind, query: r.query || null, retrieved_at: r.retrieved_at, results: r.results.map((x) => ({ position: x.position, title: x.title, url: x.url, snippet: x.snippet })) }
      : { ref: r.ref, kind: r.kind, url: r.url, retrieved_at: r.retrieved_at, title: r.title || null, content_hash: r.content_hash, text: r.text || '' }));
  }
}

module.exports = { WebResearch, Ledger, CAPABILITIES, DEFAULT_LIMITS, duckduckgoHtml };
