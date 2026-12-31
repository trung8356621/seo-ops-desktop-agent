'use strict';

/**
 * Business facts, assisted: gather what is known about a company, let one agent run read it, check what it says and keep
 * the proposal on this computer until a person decides. Nothing is written to the record here; saving is facts-save.
 *
 *   SEO-OPS (facts-evidence)   website settings, Site MCP draft, sentences the article check found (rules, no AI)
 *   the websites themselves    a few public pages SEO-OPS only has the address of; robots.txt is respected
 *   the public tax register    only when a person gives the tax code
 */

const { taskPrompt } = require('./foundation');
const { RULES: READING, NOT_ASKED, asked, figures, relevantLines, numbered, forAgent, review, against, signature } = require('../../../shared/facts-proposal');

const STORE = 'facts-agent';
const REGISTER = 'https://api.vietqr.io/v2/business/';
const MAX_PROMPT = 110000;
/** Sentences kept per page and per website. */
const LINES = { product: 3, page: 10, site: 45 };

const RULES = [
  'Task: from `evidence`, list what this company says about itself, one row per kind and case, for its owner to confirm. The owner decides; you never decide which of two values is true.',
  'Use only `evidence`. Do not browse, open files or call tools. Every row names in `refs` the entries that contain the value; a value without such an entry must not be written.',
  'Copy figures as written, with their unit. Never calculate one: a founding or registration year is not a number of years of experience.',
  'If entries disagree, write one row per value. Do not choose the more frequent one and do not merge them into a range.',
  'If an entry says when a value holds (order size, product, website, printing), write that in `condition`, in Vietnamese and in the words of the entry. Otherwise leave `condition` empty.',
  '`moq` is the smallest order the company accepts. A price step, discount or free-delivery level is not one.',
  '`sample_time` and `production_time` are different things. The experience of one person is not the experience of the company.',
  '`address`: keep different house numbers apart. An address from the business register is not evidence for a workshop.',
  '`shipping`, `design_support`: one short clear offer per row in Vietnamese, close to the words of the entry; leave out slogans.',
  'Only the kinds in `kinds`. Do not report the number of staff, promises of quality or advertising claims.',
  '`not_company`: entries that are not about this company itself (a person, a customer, another brand, the trade in general, a material), with a short Vietnamese reason.',
  '`note`: at most one short Vietnamese sentence for the owner when something must be checked, else empty. Name the page or article, never an entry number like E12; the same in `condition`.',
  '`name`: how the company is called, only if an entry says so. A slogan or a list of products is not a name.',
  'Leave out kinds without evidence. Never fill a gap.',
];
const TEMPLATE = '{"name":{"value":"","refs":["E1"]},"facts":[{"kind":"moq","value":"","condition":"","refs":["E1"],"note":""}],"not_company":[{"ref":"E1","why":""}]}';

function tagged(kind, message, extra = {}) { return Object.assign(new Error(message), { kind, ...extra }); }
const later = (ms) => new Promise((r) => setTimeout(r, ms));
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };
const limited = (e) => e && (e.kind === 'rate_limited' || /\b429\b/.test(String(e.message)));

const KINDS = ['experience', 'moq', 'sample_time', 'production_time', 'warranty', 'shipping', 'design_support', 'address'];
/** A sentence found for a kind nobody asks for stays only for the figure it has of another kind. */
const wanted = (rows, kinds) => rows.flatMap((e) => {
  if (!NOT_ASKED.includes(e.kind)) return [e];
  return asked(kinds).some((k) => k.figure && figures(k.key, e.text).length && k.key !== 'moq') || /tối thiểu|\bmoq\b|nhận[^.;]{0,40}từ/iu.test(e.text) ? [{ ...e, kind: null, value: null }] : [];
});

class FactsAgent {
  constructor({ call, runTask, parse, store, emit = () => {}, web = null, conversation = () => null, sleep = later, now = () => new Date().toISOString() }) {
    Object.assign(this, { call, runTask, parse, store, emit, web, conversation, sleep, now });
    this.run = null; // { slot, phase, message, startedAt, cancel }
  }

  /** The proposal waiting for a person, for a business key or '' (no record yet). */
  proposal(slot) {
    const p = this.all()[slot || ''] || null;
    if (!p || p.reading === READING) return p;
    const next = this.reread(p);
    if (next) this.put(slot, next);
    return next || p;
  }

  /** The reading got better since: the kept answer is read again. No agent, no network. Null when the answer is gone. */
  reread(p) {
    try {
      let { answer, evidence } = p;
      if (!answer) {
        const talk = this.conversation(p);
        const [asks, says] = ['user', 'assistant'].map((role) => (talk.messages || []).filter((m) => m.role === role).pop());
        const line = asks.text.split('\n').find((l) => l.startsWith('{"kinds"'));
        const old = new Map(p.evidence.map((e) => [e.ref, e]));
        // The prompt has every sentence, the proposal the address and the count of those it used.
        evidence = JSON.parse(line).evidence.map(({ from, ...e }) => old.get(e.ref) || { kind: null, value: null, article_id: null, url: null, places: 1, ...e, source: from });
        answer = this.parse(says.text);
      }
      const kinds = [...new Set([...p.items.map((x) => x.kind), ...KINDS])].map((key) => ({ key, many: key === 'address' }));
      const found = review(answer, { evidence, kinds, siteIds: p.siteIds });
      return found.items.length ? { ...p, ...found, answer, evidence, reading: READING } : null;
    } catch { return null; }
  }

  all() { try { return this.store().load(STORE) || {}; } catch { return {}; } }

  put(slot, value) {
    const all = { ...this.all() };
    if (value) all[slot || ''] = value; else delete all[slot || ''];
    this.store().save(STORE, all);
  }

  state() { return this.run ? { slot: this.run.slot, phase: this.run.phase, message: this.run.message, startedAt: this.run.startedAt } : null; }

  cancel() {
    if (!this.run) return { ok: false };
    this.run.cancelled = true;
    if (this.run.cancel) this.run.cancel();
    return { ok: true };
  }

  step(phase, message) {
    if (this.run.cancelled) throw tagged('cancelled', 'Đã dừng phân tích.');
    Object.assign(this.run, { phase, message });
    this.emit({ type: 'facts.progress', slot: this.run.slot, phase, message });
  }

  /** @param {{ slot?: string, siteIds: number[], taxCode?: string, provider: string }} req */
  async analyze({ slot = '', siteIds, taxCode = '', provider }) {
    if (this.run) throw tagged('busy', 'Đang phân tích hồ sơ doanh nghiệp. Chờ hoàn tất hoặc dừng lượt đó trước.');
    if (!provider) throw tagged('unavailable', 'Chưa chọn AI. Chọn AI ở thanh trên cùng rồi thử lại.');
    if (!siteIds.length) throw tagged('unsupported', 'Chọn ít nhất một website.');
    const tax = String(taxCode).replace(/\s+/g, '');
    if (tax && !/^\d{10}(?:-\d{3})?$/.test(tax)) throw tagged('unsupported', 'Mã số thuế gồm 10 số, hoặc 10 số và 3 số chi nhánh (0123456789-001).');
    this.run = { slot, phase: 'preparing', message: '', startedAt: Date.now(), cancelled: false, cancel: null };
    try {
      this.step('settings', 'Đang đọc cài đặt website và dữ liệu bài viết');
      const facts = await this.call('facts', 'GET');
      const business = slot ? (facts.businesses || []).find((b) => b.key === slot) : null;
      if (slot && !business) throw tagged('unsupported', 'Không tìm thấy hồ sơ doanh nghiệp này. Tải lại rồi thử lại.');
      const got = await this.checked(siteIds);
      const pages = await this.pages(got.sites);
      const registry = tax ? await this.registry(tax, siteIds) : null;
      const evidence = numbered(wanted([...got.evidence, ...pages.evidence, ...(registry && registry.evidence ? registry.evidence : [])], facts.kinds));
      if (!evidence.length) throw tagged('unsupported', 'Chưa có dữ liệu nào về doanh nghiệp để phân tích. Nhập thủ công hoặc điền cài đặt website trước.');

      const { prompt, left } = this.prompt(evidence, facts.kinds, got.sites);
      this.step('agent', `AI đang đọc ${evidence.length - left} bằng chứng`);
      const out = await this.runTask({ siteId: null, dataLanguage: 'all', provider, kind: 'industry.business_facts', title: 'Dữ kiện doanh nghiệp · Phân tích', prompt, workspaceScope: 'facts', // isolated: no instruction files, no tools
        onStart: ({ cancel }) => { this.run.cancel = cancel; } });
      this.run.cancel = null;
      this.step('checking', 'Đang đối chiếu kết quả với bằng chứng');
      let parsed;
      try { parsed = this.parse(out.text); } catch { throw tagged('unsupported', 'AI trả kết quả chưa đúng định dạng nên không được dùng. Thử phân tích lại.', { conversationId: out.conversationId }); }
      const found = review(parsed, { evidence, kinds: facts.kinds, siteIds });
      const before = this.proposal(slot);
      const decided = (before && before.decided) || {};
      const cmp = against(found.items, business, decided);
      const result = {
        at: this.now(), provider, model: out.model || null, conversationId: out.conversationId || null, promptChars: prompt.length,
        siteIds, taxCode: tax, version: business ? business.version : 0,
        ...found, same: cmp.same, known: cmp.known, evidence, answer: parsed, reading: READING,
        read: { evidence: evidence.length, left, more: got.more || {}, articles: got.sites.reduce((a, s) => a + s.checked, 0), pages: pages.read, failed: pages.failed, registry: tax ? (registry.error || 'ok') : null },
        decided,
      };
      this.put(slot, result);
      return result;
    } catch (e) {
      throw this.run.cancelled ? tagged('cancelled', 'Đã dừng phân tích.') : e;
    } finally { this.run = null; }
  }

  /** The evidence of SEO-OPS; articles never checked are checked first (rules on the server, the articles stay as they are). */
  async checked(siteIds) {
    const read = () => this.call('facts-evidence', 'GET', { site_ids: siteIds.join(',') });
    const got = await this.patient(read);
    const open = got.sites.filter((s) => s.checked < s.readable).map((s) => s.site_id);
    if (!open.length) return got;
    let after = 0;
    let done = 0;
    while (after != null) {
      const from = after;
      const r = await this.patient(() => this.call('facts-scan', 'POST', { site_ids: open, after: from, with_text: true }));
      done += r.checked + r.unread;
      this.step('articles', `Đang kiểm tra bài viết bằng quy tắc của SEO-OPS: ${done}/${r.total}`);
      after = r.next;
    }
    return this.patient(read);
  }

  async patient(fn) {
    for (let i = 0; ; i++) {
      this.step(this.run.phase, this.run.message);
      try { return await fn(); } catch (e) { if (!limited(e) || i >= 5) throw e; await this.sleep(15000); }
    }
  }

  /** About, contact, policy and product pages, one after another per website. A page that cannot be read is only noted. */
  async pages(sites) {
    const out = { evidence: [], read: 0, failed: [] };
    if (!this.web) return out;
    const all = sites.flatMap((s) => s.pages.map((p) => ({ ...p, site_id: s.site_id, domain: s.domain })));
    const ledger = this.web.newLedger({ runId: 'business-facts', limits: { fetches: 60, searches: 0 } });
    let done = 0;
    await Promise.all(sites.map(async (s) => {
      let left = LINES.site;
      for (const p of all.filter((x) => x.site_id === s.site_id)) {
        this.step('pages', `Đang đọc trang giới thiệu, liên hệ, chính sách, sản phẩm: ${done}/${all.length}`);
        try {
          const v = await ledger.fetch({ url: p.url });
          if (host(v.url) !== host(`https://${p.domain}`)) throw tagged('moved', 'Trang chuyển sang tên miền khác.');
          const rec = ledger.get(v.source_ref);
          const lines = relevantLines(rec.text, { max: Math.min(left, p.type === 'product' ? LINES.product : LINES.page) });
          left -= lines.length;
          out.read += 1;
          for (const text of lines) out.evidence.push({ source: 'page', title: p.title || rec.title || p.url, text, site_ids: [p.site_id], url: p.url });
        } catch (e) { out.failed.push({ url: p.url, why: String((e && e.message) || e).slice(0, 200) }); }
        done += 1;
      }
    }));
    this.step('pages', this.run.message);
    return out;
  }

  /** Name and registered address behind a tax code. The register is public; a failure leaves the analysis as it is. */
  async registry(tax, siteIds) {
    this.step('registry', 'Đang tra đăng ký doanh nghiệp theo mã số thuế');
    if (!this.web) return { error: 'Desktop chưa bật công cụ đọc web.' };
    try {
      const url = REGISTER + tax;
      const ledger = this.web.newLedger({ runId: 'business-facts', limits: { fetches: 1, searches: 0 } });
      const v = await ledger.fetch({ url });
      const r = JSON.parse(ledger.get(v.source_ref).text);
      if (!r || r.code !== '00' || !r.data || !r.data.name) return { error: 'Không tìm thấy doanh nghiệp với mã số thuế này.' };
      const base = { source: 'registry', title: 'Đăng ký thuế, VietQR tổng hợp từ Cục Thuế', site_ids: siteIds, url };
      const line = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 300);
      return { evidence: [{ ...base, kind: 'name', text: line(r.data.name) }, ...(line(r.data.address) ? [{ ...base, kind: 'address', value: line(r.data.address), text: line(r.data.address) }] : [])] };
    } catch (e) { return { error: `Chưa tra được đăng ký doanh nghiệp: ${String((e && e.message) || e).slice(0, 160)}` }; }
  }

  /**
   * Too much evidence: sentences from articles stay out, second ones of a value first, then the rarest values; never the
   * settings, the pages or the register. The person still sees every value.
   */
  prompt(evidence, kinds, sites) {
    const build = (list) => taskPrompt('industry.business_facts', {
      kinds: asked(kinds).map((k) => ({ kind: k.key, label: k.label, needs_figure: k.figure })),
      websites: sites.map((s) => ({ site_id: s.site_id, domain: s.domain })),
      evidence: list.map(forAgent), output_template: TEMPLATE,
    }, RULES);
    const seen = new Set();
    const second = new Set(evidence.filter((e) => { const k = `${e.kind}|${e.value}`; const again = e.source === 'article' && seen.has(k); seen.add(k); return again; }));
    const spare = evidence.filter((e) => e.source === 'article').sort((a, b) => second.has(b) - second.has(a) || a.places - b.places);
    let list = evidence;
    let text = build(list);
    while (text.length > MAX_PROMPT) {
      if (!spare.length) throw tagged('unsupported', 'Dữ liệu của các website này quá lớn cho một lượt phân tích. Chọn ít website hơn.');
      const out = new Set(spare.splice(0, 10));
      list = list.filter((e) => !out.has(e));
      text = build(list);
    }
    return { prompt: text, left: evidence.length - list.length };
  }

  /**
   * After a person confirmed: the values seen for these groups are remembered, so the next analysis only calls new ones
   * new. The proposal itself stays, to look at the values and their sentences again.
   * @param {{ slot?: string, key?: string, version?: number, itemIds: string[] }} req key: the record the decisions belong to now
   */
  decide({ slot = '', key = slot, version = null, itemIds }) {
    const p = this.proposal(slot);
    if (!p) return null;
    const decided = { ...((key !== slot && this.proposal(key) || {}).decided || {}), ...p.decided };
    for (const x of p.items) if (itemIds.includes(x.id)) for (const o of x.options) decided[signature(x, o)] = this.now().slice(0, 10);
    const next = { ...p, decided, version: version == null ? p.version : version };
    if (key !== slot) this.put(slot, null);
    this.put(key, next);
    return next;
  }
}

module.exports = { FactsAgent, RULES };
