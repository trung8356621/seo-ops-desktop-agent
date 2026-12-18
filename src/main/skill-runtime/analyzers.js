'use strict';

/**
 * Deterministic capability analyzers used by the skill execution preview ("Chạy thử").
 *
 * An analyzer turns the data a source returned for one capability into a typed, UI-neutral output:
 *   { metrics: [{ label, value, hint? }], tables: [{ title, columns, rows }], findings: [{ tone, text }] }
 * No AI, no network, no writes. Analyzers are registered per capability, so a new skill or tool needs no UI
 * change: the execution panel renders any analyzer output generically.
 *
 * `run(input)`: input = { rows (imported rows, canonical fields), gsc (backend GSC read model), native (items
 * read through seo.data_read), dataset_types, site }.
 */

const registry = new Map();

function registerAnalyzer(a) {
  if (!a || !a.id || !Array.isArray(a.capabilities) || typeof a.run !== 'function') throw new Error('invalid analyzer');
  registry.set(a.id, Object.freeze({ ...a }));
  return a.id;
}

function analyzerFor(capability) {
  for (const a of registry.values()) if (a.capabilities.includes(capability)) return a;
  return null;
}

function listAnalyzers() { return [...registry.values()].map(({ run: _r, ...rest }) => rest); }

const sum = (xs) => xs.reduce((n, x) => n + (Number(x) || 0), 0);
const avg = (xs) => { const v = xs.filter((x) => x != null && Number.isFinite(Number(x))); return v.length ? Math.round((sum(v) / v.length) * 10) / 10 : null; };
const fmt = (n) => (n == null ? '—' : Number(n).toLocaleString('vi-VN'));
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return null; } };
const top = (map, n = 10) => [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
const countBy = (rows, fn) => { const m = new Map(); for (const r of rows) { const k = fn(r); if (k != null && k !== '') m.set(k, (m.get(k) || 0) + 1); } return m; };

registerAnalyzer({
  id: 'keyword_opportunities',
  label: 'Cơ hội từ khóa',
  capabilities: ['keyword.research', 'keyword.volume', 'keyword.difficulty'],
  dataset_types: ['keywords', 'organic_positions'],
  inputs: 'Danh sách từ khóa (lượng tìm kiếm, độ khó, vị trí nếu có).',
  outputs: ['Tổng từ khóa và lượng tìm kiếm', 'Từ khóa dễ (KD ≤ 30) có lượng tìm kiếm cao', 'Quick win: đang ở vị trí 4–20'],
  run({ rows }) {
    const byKw = new Map();
    for (const r of rows) {
      const k = String(r.keyword || '').toLowerCase();
      if (!k) continue;
      const prev = byKw.get(k) || {};
      byKw.set(k, { ...prev, ...Object.fromEntries(Object.entries(r).filter(([, v]) => v != null)) });
    }
    const kws = [...byKw.values()];
    const vol = kws.map((k) => k.volume).filter((v) => v != null);
    const easy = kws.filter((k) => k.difficulty != null && k.difficulty <= 30 && (k.volume || 0) > 0).sort((a, b) => (b.volume || 0) - (a.volume || 0));
    const quick = kws.filter((k) => k.position != null && k.position >= 4 && k.position <= 20).sort((a, b) => (b.volume || 0) - (a.volume || 0));
    const findings = [];
    if (easy.length) findings.push({ tone: 'ok', text: `${easy.length} từ khóa có độ khó ≤ 30 và có lượng tìm kiếm — ưu tiên nội dung mới hoặc tối ưu.` });
    if (quick.length) findings.push({ tone: 'info', text: `${quick.length} từ khóa đang ở vị trí 4–20: tối ưu on-page / liên kết nội bộ có thể đưa lên top 3.` });
    if (!vol.length) findings.push({ tone: 'warn', text: 'Dữ liệu không có lượng tìm kiếm: không xếp hạng được cơ hội theo nhu cầu.' });
    return {
      metrics: [
        { label: 'Từ khóa', value: fmt(kws.length) },
        { label: 'Tổng lượng tìm kiếm', value: fmt(sum(vol)) },
        { label: 'Độ khó trung bình', value: avg(kws.map((k) => k.difficulty)) ?? '—' },
        { label: 'Đang xếp hạng 4–20', value: fmt(quick.length) },
      ],
      tables: [
        easy.length ? { title: 'Từ khóa dễ, nhu cầu cao', columns: ['Từ khóa', 'Lượng tìm kiếm', 'KD', 'CPC'], rows: easy.slice(0, 10).map((k) => [k.keyword, fmt(k.volume), k.difficulty, k.cpc ?? '—']) } : null,
        quick.length ? { title: 'Quick win (vị trí 4–20)', columns: ['Từ khóa', 'Vị trí', 'Lượng tìm kiếm', 'URL'], rows: quick.slice(0, 10).map((k) => [k.keyword, k.position, fmt(k.volume), k.url || '—']) } : null,
      ].filter(Boolean),
      findings,
    };
  },
});

registerAnalyzer({
  id: 'backlink_profile',
  label: 'Hồ sơ backlink',
  capabilities: ['backlink.analysis'],
  dataset_types: ['backlinks', 'referring_domains'],
  inputs: 'Danh sách backlink hoặc tên miền giới thiệu.',
  outputs: ['Số backlink, tên miền giới thiệu', 'Tỉ lệ dofollow', 'Anchor phổ biến', 'Liên kết đã mất'],
  run({ rows }) {
    const links = rows.filter((r) => r.source_url);
    const domainsFromLinks = countBy(links, (r) => host(r.source_url));
    const domainRows = rows.filter((r) => r.domain && !r.source_url);
    const domains = new Set([...domainsFromLinks.keys(), ...domainRows.map((r) => r.domain)]);
    const dofollow = links.filter((r) => r.nofollow === false).length;
    const lost = links.filter((r) => r.lost === true).length;
    const anchors = countBy(links, (r) => (r.anchor ? String(r.anchor).toLowerCase() : null));
    const dr = new Map();
    for (const r of links) { const h = host(r.source_url); if (h && r.domain_rating != null) dr.set(h, Math.max(dr.get(h) || 0, r.domain_rating)); }
    for (const r of domainRows) if (r.domain_rating != null) dr.set(r.domain, Math.max(dr.get(r.domain) || 0, r.domain_rating));
    const findings = [];
    const topAnchor = top(anchors, 1)[0];
    if (links.length && topAnchor && topAnchor[1] / links.length > 0.4) findings.push({ tone: 'warn', text: `Anchor "${topAnchor[0]}" chiếm ${Math.round((topAnchor[1] / links.length) * 100)}% liên kết — phân bổ anchor chưa tự nhiên.` });
    if (lost) findings.push({ tone: 'warn', text: `${lost} liên kết đã mất: kiểm tra trang nguồn và liên hệ lại nếu cần.` });
    if (links.length && dofollow / links.length < 0.5) findings.push({ tone: 'info', text: 'Dưới một nửa liên kết là dofollow.' });
    if (!findings.length && links.length) findings.push({ tone: 'ok', text: 'Không thấy dấu hiệu bất thường rõ ràng trong hồ sơ liên kết đã nhập.' });
    return {
      metrics: [
        { label: 'Backlink', value: fmt(links.length) },
        { label: 'Tên miền giới thiệu', value: fmt(domains.size) },
        { label: 'Dofollow', value: links.length ? `${Math.round((dofollow / links.length) * 100)}%` : '—' },
        { label: 'Đã mất', value: fmt(lost) },
      ],
      tables: [
        { title: 'Tên miền giới thiệu mạnh nhất', columns: ['Tên miền', 'Điểm uy tín', 'Số liên kết'], rows: top(dr, 8).map(([d, v]) => [d, v, domainsFromLinks.get(d) || '—']) },
        anchors.size ? { title: 'Anchor phổ biến', columns: ['Anchor', 'Số liên kết'], rows: top(anchors, 8) } : null,
      ].filter(Boolean),
      findings,
    };
  },
});

registerAnalyzer({
  id: 'competitors',
  label: 'Đối thủ organic',
  capabilities: ['competitor.discovery'],
  dataset_types: ['competitors'],
  inputs: 'Danh sách tên miền đối thủ và số từ khóa chung.',
  outputs: ['Đối thủ trùng từ khóa nhiều nhất'],
  run({ rows }) {
    const list = rows.filter((r) => r.domain).sort((a, b) => (b.common_keywords || 0) - (a.common_keywords || 0));
    return {
      metrics: [{ label: 'Đối thủ', value: fmt(list.length) }, { label: 'Từ khóa chung (lớn nhất)', value: fmt(list[0] && list[0].common_keywords) }],
      tables: [{ title: 'Đối thủ theo từ khóa chung', columns: ['Tên miền', 'Từ khóa chung', 'Từ khóa organic', 'Traffic organic'], rows: list.slice(0, 10).map((r) => [r.domain, fmt(r.common_keywords), fmt(r.organic_keywords), fmt(r.organic_traffic)]) }],
      findings: list[0] ? [{ tone: 'info', text: `${list[0].domain} là đối thủ trùng nhiều từ khóa nhất (${fmt(list[0].common_keywords)}).` }] : [],
    };
  },
});

registerAnalyzer({
  id: 'serp_landscape',
  label: 'Bức tranh SERP',
  capabilities: ['serp.analysis'],
  dataset_types: ['serp'],
  inputs: 'Kết quả SERP (vị trí, URL) của các từ khóa.',
  outputs: ['Tên miền xuất hiện nhiều nhất', 'Vị trí của website trong SERP'],
  run({ rows, site }) {
    const domains = countBy(rows, (r) => host(r.url));
    const own = site && site.domain ? rows.filter((r) => host(r.url) === String(site.domain).replace(/^www\./, '')) : [];
    const keywords = new Set(rows.map((r) => r.keyword));
    const features = countBy(rows.filter((r) => r.feature && r.feature !== 'organic'), (r) => r.feature);
    return {
      metrics: [{ label: 'Từ khóa', value: fmt(keywords.size) }, { label: 'Kết quả', value: fmt(rows.length) }, { label: 'Website xuất hiện', value: own.length ? own.map((r) => `#${r.position}`).join(', ') : 'Không' }],
      tables: [
        { title: 'Tên miền chiếm nhiều vị trí', columns: ['Tên miền', 'Số kết quả'], rows: top(domains, 8) },
        features.size ? { title: 'Loại kết quả đặc biệt', columns: ['Loại', 'Số lần'], rows: top(features, 6) } : null,
      ].filter(Boolean),
      findings: own.length ? [{ tone: 'ok', text: `Website có mặt ở vị trí ${own.map((r) => r.position).join(', ')}.` }] : [{ tone: 'warn', text: 'Website không xuất hiện trong các kết quả SERP đã nhập.' }],
    };
  },
});

registerAnalyzer({
  id: 'search_performance',
  label: 'Hiệu suất tìm kiếm',
  capabilities: ['search.performance'],
  dataset_types: ['search_performance'],
  inputs: 'File xuất Search Console (truy vấn/trang) hoặc số liệu GSC cấp website từ SEO-OPS.',
  outputs: ['Tổng clicks, impressions, CTR, vị trí', 'Truy vấn CTR thấp ở top 10 (từ file nhập)'],
  run({ rows, gsc }) {
    if (gsc) {
      const m = gsc.metrics || {};
      const ctr = m.ctr == null ? null : (m.ctr <= 1 ? Math.round(m.ctr * 10000) / 100 : m.ctr);
      return {
        metrics: [
          { label: 'Clicks', value: fmt(m.clicks) }, { label: 'Impressions', value: fmt(m.impressions) },
          { label: 'CTR', value: ctr == null ? '—' : `${ctr}%` }, { label: 'Vị trí TB', value: m.position == null ? '—' : Math.round(m.position * 10) / 10 },
        ],
        tables: [{ title: 'Nguồn GSC (SEO-OPS)', columns: ['Mục', 'Giá trị'], rows: [['Property', gsc.property || '—'], ['Số ngày dữ liệu', fmt(gsc.present_days)], ['Cập nhật', gsc.updated_at || '—'], ['Độ phủ', gsc.coverage || '—']] }],
        findings: [{ tone: 'info', text: 'Số liệu tổng hợp cấp website. Phân tích theo truy vấn / trang cần file xuất GSC hoặc hợp đồng đọc GSC cho agent.' }],
      };
    }
    const clicks = sum(rows.map((r) => r.clicks));
    const impressions = sum(rows.map((r) => r.impressions));
    const expected = (pos) => (pos <= 1.5 ? 25 : pos <= 3 ? 12 : pos <= 5 ? 6 : pos <= 10 ? 2.5 : 1);
    const gaps = rows.filter((r) => r.position != null && r.position <= 10 && r.impressions >= 200 && r.ctr != null && r.ctr < expected(r.position) / 2).sort((a, b) => b.impressions - a.impressions);
    return {
      metrics: [
        { label: 'Clicks', value: fmt(clicks) }, { label: 'Impressions', value: fmt(impressions) },
        { label: 'CTR', value: impressions ? `${Math.round((clicks / impressions) * 10000) / 100}%` : '—' }, { label: 'Vị trí TB', value: avg(rows.map((r) => r.position)) ?? '—' },
      ],
      tables: [
        gaps.length ? { title: 'CTR thấp bất thường trong top 10', columns: ['Truy vấn / trang', 'Vị trí', 'Impressions', 'CTR'], rows: gaps.slice(0, 10).map((r) => [r.query || r.page || r.date, r.position, fmt(r.impressions), `${r.ctr}%`]) } : null,
        { title: 'Truy vấn / trang nhiều click nhất', columns: ['Truy vấn / trang', 'Clicks', 'Impressions', 'Vị trí'], rows: rows.slice().sort((a, b) => (b.clicks || 0) - (a.clicks || 0)).slice(0, 8).map((r) => [r.query || r.page || r.date, fmt(r.clicks), fmt(r.impressions), r.position ?? '—']) },
      ].filter(Boolean),
      findings: gaps.length ? [{ tone: 'warn', text: `${gaps.length} truy vấn/trang trong top 10 có CTR thấp hơn một nửa mức kỳ vọng: xem lại title và meta description.` }] : [{ tone: 'ok', text: 'Không thấy CTR thấp bất thường trong top 10.' }],
    };
  },
});

registerAnalyzer({
  id: 'cannibalization',
  label: 'Ăn thịt từ khóa',
  capabilities: ['content.cannibalization'],
  dataset_types: ['search_performance'],
  inputs: 'File xuất Search Console theo truy vấn + trang.',
  outputs: ['Truy vấn có nhiều trang cùng nhận impressions'],
  run({ rows }) {
    const byQ = new Map();
    for (const r of rows.filter((x) => x.query && x.page)) { if (!byQ.has(r.query)) byQ.set(r.query, []); byQ.get(r.query).push(r); }
    const hits = [...byQ.entries()].filter(([, ps]) => new Set(ps.map((p) => p.page)).size > 1);
    return {
      metrics: [{ label: 'Truy vấn kiểm tra', value: fmt(byQ.size) }, { label: 'Nghi ăn thịt', value: fmt(hits.length) }],
      tables: hits.length ? [{ title: 'Truy vấn có nhiều trang cạnh tranh', columns: ['Truy vấn', 'Trang', 'Impressions', 'Vị trí'], rows: hits.slice(0, 10).flatMap(([q, ps]) => ps.map((p) => [q, p.page, fmt(p.impressions), p.position ?? '—'])) }] : [],
      findings: hits.length ? [{ tone: 'warn', text: `${hits.length} truy vấn có từ 2 trang trở lên cùng nhận impressions: cân nhắc gộp hoặc phân định lại nội dung.` }] : [{ tone: 'ok', text: 'Không thấy truy vấn nào có nhiều trang cạnh tranh.' }],
    };
  },
});

registerAnalyzer({
  id: 'crawl_health',
  label: 'Sức khỏe kỹ thuật (từ crawl)',
  capabilities: ['website.crawl', 'website.http', 'website.canonical'],
  dataset_types: ['crawl'],
  inputs: 'Kết quả crawl (mã trạng thái, khả năng index, title, canonical).',
  outputs: ['Phân bố mã trạng thái', 'Trang không index được', 'Thiếu title / meta / H1', 'Title trùng'],
  run({ rows }) {
    const codes = countBy(rows, (r) => (r.status_code == null ? null : String(r.status_code)));
    const non = rows.filter((r) => r.indexability && /non|no|false/i.test(r.indexability));
    const noTitle = rows.filter((r) => r.status_code === 200 && !r.title);
    const noMeta = rows.filter((r) => r.status_code === 200 && 'meta_description' in r && !r.meta_description);
    const noH1 = rows.filter((r) => r.status_code === 200 && 'h1' in r && !r.h1);
    const titles = countBy(rows.filter((r) => r.title), (r) => r.title);
    const dupTitles = [...titles.entries()].filter(([, n]) => n > 1);
    const errors = rows.filter((r) => r.status_code >= 400);
    const findings = [];
    if (errors.length) findings.push({ tone: 'warn', text: `${errors.length} URL trả lỗi 4xx/5xx.` });
    if (noTitle.length) findings.push({ tone: 'warn', text: `${noTitle.length} trang 200 thiếu title.` });
    if (dupTitles.length) findings.push({ tone: 'warn', text: `${dupTitles.length} title bị trùng giữa nhiều trang.` });
    findings.push({ tone: 'info', text: 'Kết quả theo dữ liệu crawl tại ngày thu thập; không phải kiểm tra trực tiếp.' });
    return {
      metrics: [{ label: 'URL', value: fmt(rows.length) }, { label: 'Lỗi 4xx/5xx', value: fmt(errors.length) }, { label: 'Không index được', value: fmt(non.length) }, { label: 'Thiếu title', value: fmt(noTitle.length) }],
      tables: [
        { title: 'Mã trạng thái', columns: ['Mã', 'Số URL'], rows: top(codes, 8) },
        { title: 'Vấn đề on-page', columns: ['Vấn đề', 'Số trang'], rows: [['Thiếu title', noTitle.length], ['Thiếu meta description', noMeta.length], ['Thiếu H1', noH1.length], ['Title trùng', dupTitles.length]] },
        errors.length ? { title: 'URL lỗi', columns: ['URL', 'Mã'], rows: errors.slice(0, 8).map((r) => [r.url, r.status_code]) } : null,
      ].filter(Boolean),
      findings,
    };
  },
});

registerAnalyzer({
  id: 'native_read',
  label: 'Đọc dữ liệu SEO-OPS',
  capabilities: ['site.context', 'content.inventory', 'content.quality_signals', 'internal_links.analysis', 'links.outbound', 'keyword.inventory', 'keyword.mapping', 'content.plan'],
  dataset_types: [],
  inputs: 'Dữ liệu SEO-OPS đọc qua seo.data_read (chỉ đọc).',
  outputs: ['Số bản ghi đọc được', 'Mẫu trường dữ liệu'],
  run({ native }) {
    const items = Array.isArray(native && native.items) ? native.items : [];
    const fields = [...new Set(items.slice(0, 20).flatMap((i) => (i && typeof i === 'object' ? Object.keys(i) : [])))].slice(0, 12);
    return {
      metrics: [{ label: 'Bản ghi đọc được', value: fmt(items.length) }, { label: 'Trạng thái', value: (native && native.status) || 'ok' }],
      tables: fields.length ? [{ title: 'Trường dữ liệu có sẵn', columns: ['Trường'], rows: fields.map((f) => [f]) }] : [],
      findings: [{ tone: 'info', text: items.length ? 'Đã đọc dữ liệu thật từ SEO-OPS (chỉ đọc, giới hạn mẫu).' : 'SEO-OPS không trả bản ghi cho tài nguyên này.' }],
    };
  },
});

module.exports = { registerAnalyzer, analyzerFor, listAnalyzers };
