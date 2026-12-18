'use strict';
/*
 * Generates SYNTHETIC SEO report exports in the shapes vendors use (headers, encodings, JSON envelopes).
 * All domains, keywords and numbers are invented. Deterministic: rerun to regenerate.
 *   node test/fixtures/seo-import/generate.js
 */
const fs = require('node:fs');
const path = require('node:path');

const OUT = __dirname;
const SITE = 'site7.test';
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const KW = ['balo laptop', 'balo laptop 15.6 inch', 'balo chống nước', 'balo du lịch', 'balo học sinh', 'balo nam đẹp', 'balo nữ thời trang', 'túi chống sốc laptop', 'balo công sở', 'balo phượt', 'balo trẻ em', 'balo giá rẻ', 'balo da', 'balo đựng máy ảnh', 'balo thể thao', 'balo kéo', 'túi xách laptop', 'balo đi học cấp 3', 'balo chống trộm', 'balo in logo'];
const csv = (rows) => rows.map((r) => r.map((c) => (/[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : c)).join(',')).join('\n');

// 1) Ahrefs Organic keywords export: UTF-16 LE with BOM, tab separated.
{
  const head = ['Keyword', 'Current position', 'Previous position', 'Volume', 'KD', 'CPC', 'Current URL', 'Current organic traffic', 'Parent Topic'];
  const rows = KW.map((k, i) => [k, i % 5 === 0 ? 3 : 4 + Math.floor(rnd() * 25), 10 + Math.floor(rnd() * 20), Math.round(200 + rnd() * 9000), Math.floor(rnd() * 70), (0.1 + rnd() * 1.5).toFixed(2), `https://${SITE}/${k.replace(/\s+/g, '-').replace(/[^\w-]/g, '')}`, Math.round(rnd() * 800), k.split(' ').slice(0, 2).join(' ')]);
  rows.push(rows[0]); // duplicate row on purpose
  const text = [head, ...rows].map((r) => r.join('\t')).join('\r\n');
  fs.writeFileSync(path.join(OUT, 'ahrefs_site7.test-organic-keywords_2026-12-10.csv'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]));
}

// 2) Ahrefs Backlinks export (UTF-8 CSV).
{
  const head = ['Referring page title', 'Referring page URL', 'Domain rating', 'UR', 'Target URL', 'Anchor', 'Nofollow', 'First seen', 'Last seen', 'Lost'];
  const domains = ['blog-a.test', 'news-b.test', 'forum-c.test', 'review-d.test', 'shop-e.test', 'dir-f.test'];
  const rows = [];
  for (let i = 0; i < 40; i++) {
    const d = pick(domains);
    rows.push([`Bài viết ${i}`, `https://${d}/bai-${i}`, Math.floor(5 + rnd() * 70), Math.floor(rnd() * 30), `https://${SITE}/${pick(['', 'balo-laptop', 'balo-du-lich', 'lien-he'])}`, pick(['balo laptop', SITE, 'xem thêm', 'balo chống nước', 'tại đây']), rnd() < 0.3 ? 'true' : 'false', `2026-${String(1 + Math.floor(rnd() * 11)).padStart(2, '0')}-1${Math.floor(rnd() * 9)}`, '2026-12-08', rnd() < 0.1 ? 'true' : 'false']);
  }
  fs.writeFileSync(path.join(OUT, 'ahrefs_site7.test-backlinks_2026-12-08.csv'), `\uFEFF${csv([head, ...rows])}`);
}

// 3) Semrush Keyword Magic Tool export.
{
  const head = ['Keyword', 'Intent', 'Volume', 'Trend', 'Keyword Difficulty', 'CPC (USD)', 'Competitive Density', 'SERP Features', 'Number of Results'];
  const rows = KW.map((k) => [k, pick(['Commercial', 'Transactional', 'Informational', 'Commercial, Transactional']), Math.round(100 + rnd() * 12000), '0.54,0.66,0.81,1.00', Math.floor(rnd() * 90), (rnd() * 2).toFixed(2), rnd().toFixed(2), 'Image pack, Reviews', Math.round(rnd() * 5e6)]);
  fs.writeFileSync(path.join(OUT, 'semrush_keyword-magic_balo_2026-12-05.csv'), csv([head, ...rows]));
}

// 4) Semrush Backlinks export (semicolon separated, European style).
{
  const head = ['Page ascore', 'Source title', 'Source url', 'Target url', 'Anchor', 'Nofollow', 'First seen', 'Last seen'];
  const rows = [];
  for (let i = 0; i < 25; i++) rows.push([Math.floor(rnd() * 60), `Nguồn ${i}`, `https://${pick(['blog-a.test', 'mag-g.test', 'site-h.test'])}/p${i}`, `https://${SITE}/`, pick(['balo', 'trang chủ', SITE]), pick(['true', 'false']), '2026-06-01', '2026-11-30']);
  fs.writeFileSync(path.join(OUT, 'semrush_backlinks_site7.test.csv'), `sep=;\n${rows.length ? [head, ...rows].map((r) => r.join(';')).join('\n') : ''}`);
}

// 5) DataForSEO Labs keyword ideas (task envelope JSON).
{
  const items = KW.slice(0, 12).map((k) => ({ se_type: 'google', keyword: k, location_code: 2704, language_code: 'vi', keyword_info: { search_volume: Math.round(100 + rnd() * 8000), cpc: Number((rnd() * 1.4).toFixed(2)), competition: Number(rnd().toFixed(2)) }, keyword_properties: { keyword_difficulty: Math.floor(rnd() * 80) }, search_intent_info: { main_intent: pick(['commercial', 'transactional', 'informational']) } }));
  const doc = { version: '0.1.20250101', status_code: 20000, tasks: [{ id: 'synthetic-task', status_code: 20000, result: [{ seed_keyword: 'balo', datetime: '2026-12-09 08:00:00 +00:00', items_count: items.length, items }] }] };
  fs.writeFileSync(path.join(OUT, 'dataforseo_keyword_ideas.json'), JSON.stringify(doc, null, 2));
}

// 6) DataForSEO SERP (organic) for one keyword.
{
  const doms = ['competitor-a.test', SITE, 'marketplace-b.test', 'competitor-c.test', 'blog-a.test', 'news-b.test', 'competitor-a.test', 'video-d.test', 'shop-e.test', 'competitor-c.test'];
  const items = doms.map((d, i) => ({ type: i === 7 ? 'video' : 'organic', rank_group: i + 1, rank_absolute: i + 1, domain: d, title: `Kết quả ${i + 1} cho balo laptop`, url: `https://${d}/balo-laptop` }));
  const doc = { tasks: [{ result: [{ keyword: 'balo laptop', datetime: '2026-12-11 02:00:00 +00:00', items }] }] };
  fs.writeFileSync(path.join(OUT, 'dataforseo_serp_balo-laptop.json'), JSON.stringify(doc, null, 2));
}

// 7) Google Search Console Performance export ("Queries.csv").
{
  const head = ['Top queries', 'Clicks', 'Impressions', 'CTR', 'Position'];
  const rows = KW.map((k, i) => { const imp = Math.round(500 + rnd() * 20000); const pos = i % 4 === 0 ? 2 + rnd() * 2 : 5 + rnd() * 15; const ctr = pos < 4 ? 0.08 + rnd() * 0.1 : 0.002 + rnd() * 0.02; return [k, Math.round(imp * ctr), imp, `${(ctr * 100).toFixed(2)}%`, pos.toFixed(1)]; });
  fs.writeFileSync(path.join(OUT, 'gsc_Queries_2026-12-01.csv'), csv([head, ...rows]));
}

// 8) GSC export by query + page (cannibalization).
{
  const head = ['Query', 'Page', 'Clicks', 'Impressions', 'CTR', 'Position'];
  const rows = [];
  for (const k of KW.slice(0, 8)) {
    rows.push([k, `https://${SITE}/${k.replace(/\s+/g, '-')}`, Math.round(rnd() * 80), Math.round(400 + rnd() * 3000), `${(rnd() * 5).toFixed(2)}%`, (3 + rnd() * 10).toFixed(1)]);
    if (rnd() < 0.5) rows.push([k, `https://${SITE}/blog/${k.replace(/\s+/g, '-')}-review`, Math.round(rnd() * 20), Math.round(100 + rnd() * 900), `${(rnd() * 3).toFixed(2)}%`, (8 + rnd() * 10).toFixed(1)]);
  }
  fs.writeFileSync(path.join(OUT, 'gsc_query-page_2026-12-01.csv'), csv([head, ...rows]));
}

// 9) Screaming Frog Internal: All export.
{
  const head = ['Address', 'Content Type', 'Status Code', 'Status', 'Indexability', 'Indexability Status', 'Title 1', 'Meta Description 1', 'H1-1', 'Canonical Link Element 1', 'Word Count', 'Crawl Depth', 'Unique Inlinks', 'Response Time'];
  const rows = [];
  for (let i = 0; i < 30; i++) {
    const code = i % 11 === 0 ? 404 : i % 13 === 0 ? 301 : 200;
    const url = `https://${SITE}/${i === 0 ? '' : `trang-${i}`}`;
    rows.push([url, 'text/html; charset=UTF-8', code, code === 200 ? 'OK' : code === 404 ? 'Not Found' : 'Moved Permanently', code === 200 && i % 7 ? 'Indexable' : 'Non-Indexable', code === 200 && i % 7 ? '' : (code === 200 ? 'Canonicalised' : 'Client Error'), i % 9 === 0 ? '' : (i % 5 === 0 ? 'Balo laptop chính hãng' : `Trang ${i} | Balo`), i % 6 === 0 ? '' : 'Mô tả trang', i % 8 === 0 ? '' : `Tiêu đề ${i}`, url, Math.round(200 + rnd() * 1500), 1 + (i % 4), Math.round(rnd() * 40), (rnd() * 1.5).toFixed(3)]);
  }
  fs.writeFileSync(path.join(OUT, 'screaming-frog_internal_all.csv'), csv([head, ...rows]));
}

// 10) Generic competitors list with a credential column that must be dropped.
{
  const head = ['Domain', 'Common keywords', 'Organic keywords', 'Organic traffic', 'api_key'];
  const rows = [['competitor-a.test', 420, 3200, 18000, 'sk-THISISAFAKEKEYTHATMUSTBEDROPPED000'], ['competitor-c.test', 260, 1900, 9000, ''], ['marketplace-b.test', 180, 250000, 900000, ''], ['shop-e.test', 75, 800, 2100, '']];
  fs.writeFileSync(path.join(OUT, 'generic_competitors.csv'), csv([head, ...rows]));
}

// 11) Refused: a browser cookie jar.
fs.writeFileSync(path.join(OUT, 'refused_cookies.txt'), '# Netscape HTTP Cookie File\n.example.test\tTRUE\t/\tTRUE\t0\tsession\tSYNTHETIC\n');

console.log('generated', fs.readdirSync(OUT).filter((f) => f !== 'generate.js').length, 'files');
