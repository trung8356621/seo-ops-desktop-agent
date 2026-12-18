'use strict';

/** Plain-text extraction from HTML without dependencies: title, description, dates, canonical, readable text. */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', copy: '©', reg: '®', trade: '™' };

function decode(s) {
  return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return Object.prototype.hasOwnProperty.call(ENTITIES, e.toLowerCase()) ? ENTITIES[e.toLowerCase()] : m;
  });
}

const clean = (s) => decode(String(s || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

function meta(html, names) {
  for (const n of names) {
    const re = new RegExp(`<meta[^>]+(?:name|property|itemprop)\\s*=\\s*["']${n.replace(/[.:]/g, '\\$&')}["'][^>]*>`, 'i');
    const tag = re.exec(html);
    if (tag) { const c = /content\s*=\s*["']([^"']*)["']/i.exec(tag[0]); if (c && c[1].trim()) return decode(c[1]).trim(); }
  }
  return null;
}

function isoDate(v) {
  if (!v) return null;
  const t = Date.parse(String(v).trim());
  return Number.isFinite(t) && t > Date.UTC(1995, 0, 1) && t < Date.now() + 2 * 86400000 ? new Date(t).toISOString() : null;
}

function publishedAt(html) {
  const m = meta(html, ['article:published_time', 'og:published_time', 'datePublished', 'pubdate', 'publish-date', 'date', 'dc.date', 'DC.date.issued']);
  if (isoDate(m)) return isoDate(m);
  const ld = /"datePublished"\s*:\s*"([^"]+)"/i.exec(html);
  if (ld && isoDate(ld[1])) return isoDate(ld[1]);
  const t = /<time[^>]+datetime\s*=\s*["']([^"']+)["']/i.exec(html);
  return t ? isoDate(t[1]) : null;
}

/**
 * @returns {{ title: string|null, description: string|null, published_at: string|null, modified_at: string|null,
 *   canonical: string|null, lang: string|null, text: string, headings: string[] }}
 */
function extractPage(html, { maxText = 12000 } = {}) {
  const src = String(html || '');
  const title = clean((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(src) || [])[1] || '') || meta(src, ['og:title', 'twitter:title']);
  const canonical = (/<link[^>]+rel\s*=\s*["']canonical["'][^>]*>/i.exec(src) || [''])[0].replace(/^[\s\S]*href\s*=\s*["']([^"']+)["'][\s\S]*$/i, '$1') || null;
  const lang = (/<html[^>]+lang\s*=\s*["']([^"']+)["']/i.exec(src) || [])[1] || null;
  let body = src
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe|form|button|select)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(nav|footer|header|aside)[\s\S]*?<\/\1>/gi, ' ');
  const main = /<(main|article)[^>]*>([\s\S]*?)<\/\1>/i.exec(body);
  if (main && clean(main[2]).length > 400) body = main[2];
  const headings = [...body.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi)].map((m) => clean(m[1])).filter(Boolean).slice(0, 20);
  const text = decode(body
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)[^>]*>/gi, '\n')
    .replace(/<(td|th)[^>]*>/gi, ' | ')
    .replace(/<[^>]+>/g, ' '))
    .split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter((l) => l.length > 1).join('\n')
    .slice(0, maxText);
  return {
    title: title ? title.slice(0, 300) : null,
    description: (meta(src, ['description', 'og:description', 'twitter:description']) || '').slice(0, 500) || null,
    published_at: publishedAt(src),
    modified_at: isoDate(meta(src, ['article:modified_time', 'og:updated_time', 'dateModified'])),
    canonical,
    lang,
    text,
    headings,
  };
}

/** Short excerpt of `text` around the first of `terms` found (or the beginning). */
function excerptOf(text, terms = [], max = 600) {
  const t = String(text || '');
  const low = t.toLowerCase();
  let at = -1;
  for (const term of terms) { const i = term ? low.indexOf(String(term).toLowerCase()) : -1; if (i >= 0 && (at < 0 || i < at)) at = i; }
  const start = at < 0 ? 0 : Math.max(0, at - Math.floor(max / 4));
  return t.slice(start, start + max).replace(/\s+/g, ' ').trim();
}

module.exports = { extractPage, excerptOf, decode, clean };
