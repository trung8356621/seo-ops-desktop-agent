'use strict';

/**
 * Where the numbers of an answer come from. A model words the answer, so code compares each number with what the tools read:
 * it has to be there, and in a sentence about one website it has to belong to that website (or to the whole cluster).
 * It proves that a number was read, not that the sentence around it uses it for the right thing.
 */

const { plainText } = require('../../shared/readable-text');
const { mentions } = require('./resolve');

const ALL = 0; // not of one website
/** Ids, versions and times are not business numbers; a match with one of them would prove nothing. */
const TECHNICAL = /(?:^|_)(?:id|ids|ref|refs|hash|key|version|versions|at|rev|revision)$/i;
const STAMP = /^\d{4}-\d{2}-\d{2}T|^[0-9a-f]{16,}$/i;
const NUMBER = /(?<![\p{L}\d_])\d{1,3}(?:\.\d{3})+(?:,\d+)?(?![\d\p{L}])|(?<![\p{L}\d_])\d+(?:[.,]\d+)?(?![\d\p{L}])/gu;

const value = (s) => Number(/^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s.replace(',', '.'));
const numbers = (text) => [...String(text).matchAll(NUMBER)].map((m) => value(m[0]));
/** Months and dates are checked when the order is read, not here. */
const undated = (text) => text.replace(/\b\d{1,2}\/\d{1,2}\/20\d\d\b|\b\d{1,2}\/20\d\d\b|\b20\d\d-\d\d(?:-\d\d)?\b|(?:tháng|ngày|năm|quý)\s+\d+(?:\/\d+){0,2}/giu, ' ');

/** "Không có nghĩa là có 0 từ khóa", "không phải bằng 0": a zero that is denied claims nothing. */
const DENIED_ZERO = /(?:không có nghĩa|không phải|chứ không)[^.;!?\n]{0,80}?(?<![\d.,])0(?![\d.,]*\d)/giu;

/** number → the websites it was read for. */
function readNumbers(results, sites) {
  const seen = new Map();
  const add = (n, site) => { if (!Number.isFinite(n)) return; if (!seen.has(n)) seen.set(n, new Set()); seen.get(n).add(site); };
  const known = new Set(sites.map((s) => s.site_id));
  const walk = (v, site, key = '') => {
    if (typeof v === 'number') { if (!TECHNICAL.test(key)) add(Math.abs(v), site); return; }
    if (typeof v === 'string') { if (!TECHNICAL.test(key) && !STAMP.test(v)) numbers(v).forEach((n) => add(n, site)); return; }
    if (Array.isArray(v)) {
      // What a person may count or add up from the rows: how many, how many of each state, the total of a column.
      add(v.length, site);
      const sums = new Map(); const kinds = new Map();
      v.forEach((row) => {
        if (row && typeof row === 'object' && !Array.isArray(row)) Object.entries(row).forEach(([k, x]) => {
          if (TECHNICAL.test(k)) return;
          if (typeof x === 'number' && x) sums.set(k, [...(sums.get(k) || []), x]);
          else if (typeof x === 'string' && x.length < 40) kinds.set(`${k}:${x}`, (kinds.get(`${k}:${x}`) || 0) + 1);
        });
        walk(row, site, key);
      });
      // A "total" with one part is the number of that one row, not of all of them.
      [...[...sums.values()].filter((p) => p.length > 1).map((p) => p.reduce((a, b) => a + b, 0)), ...kinds.values()].forEach((n) => add(n, site));
      return;
    }
    if (v && typeof v === 'object') {
      const own = known.has(v.site_id) ? v.site_id : site;
      Object.entries(v).forEach(([k, x]) => walk(x, known.has(Number(k)) ? Number(k) : own, k));
    }
  };
  results.forEach((r) => walk(r, ALL));
  return seen;
}

/** The numbers of `text` that no result holds, as they were written. `said`: what the person or the app already said. */
function unsourced(text, { results, said = [], sites = [] }) {
  const seen = readNumbers(results, sites);
  const given = new Set([...said.flatMap((s) => numbers(s)), ...sites.map((s) => s.n), sites.length]);
  const out = [];
  for (const line of plainText(text).split(/\n|(?<=[.;!?])\s+/u)) {
    const about = sites.filter((s) => mentions(line, s.domain));
    const bare = undated(about.reduce((t, s) => t.split(s.domain).join(' '), line)).replace(/^\s*\d+[.)]\s/, ' ').replace(DENIED_ZERO, ' ');
    for (const m of bare.matchAll(NUMBER)) {
      const n = value(m[0]);
      const of = seen.get(n);
      const ok = given.has(n) || (of && (about.length !== 1 || of.has(ALL) || of.has(about[0].site_id)));
      if (!ok && !out.includes(m[0])) out.push(m[0]);
    }
  }
  return out;
}

module.exports = { unsourced };
