'use strict';
// Scores a speech recogniser on the 40 trap sentences. Input: JSON lines {id, transcript, latency_ms, model?, machine?,
// room?, speaker?}; it reads text only, no audio, no model, no network. Usage: node test/voice/score.js results.jsonl
const fs = require('node:fs');
const path = require('node:path');
const V = require('../../src/shared/voice-text');

const LIMITS = { entities: 0.95, numbers: 0.98, negation: 1, latency_p95_ms: 1500 };

function wer(ref, got) {
  const a = V.words(ref); const b = V.words(got);
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) { const next = [i]; for (let j = 1; j <= b.length; j += 1) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next; }
  return a.length ? row[b.length] / a.length : 0;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const at = (list, p) => (list.length ? [...list].sort((x, y) => x - y)[Math.max(0, Math.ceil(p * list.length) - 1)] : null);

/** Compares what the rules read in the transcript with what they read in the true sentence. */
function score(results, set = require('./commands-40.json')) {
  const by = new Map(set.cases.map((c) => [c.id, c]));
  const part = () => ({ total: 0, right: 0, wrong: [] });
  const out = { sentences: 0, numbers: part(), entities: part(), negation: part() };
  const mark = (p, id, ok) => { p.total += 1; if (ok) p.right += 1; else p.wrong.push(id); };
  const lat = []; const errors = [];
  for (const r of results) {
    const c = by.get(Number(r.id)); if (!c) continue;
    const a = V.understand(c.said, { sites: set.sites }); const b = V.understand(r.transcript, { sites: set.sites });
    out.sentences += 1;
    const nums = (u) => [u.numbers, u.month, u.ordinals, u.excluded, u.superseded];
    if (a.numbers.length || a.month || a.ordinals.length || a.excluded.length || !same(nums(a), nums(b))) mark(out.numbers, c.id, same(nums(a), nums(b)));
    const names = (u) => [u.sites.map((s) => s.id), u.site_candidates.map((s) => s.id), u.terms];
    if (names(a).some((x) => x.length)) mark(out.entities, c.id, same(names(a), names(b)));
    const neg = (u) => [[...u.constraints].sort(), u.lift, u.unclear];
    // A prohibition that appears from nothing is wrong too.
    if (a.constraints.length || a.lift.length || a.unclear || !same(neg(a), neg(b))) mark(out.negation, c.id, same(neg(a), neg(b)));
    if (Number.isFinite(r.latency_ms)) lat.push(r.latency_ms);
    errors.push(wer(c.said, r.transcript));
  }
  for (const k of ['numbers', 'entities', 'negation']) out[k].rate = out[k].total ? out[k].right / out[k].total : null;
  const seen = new Set(results.map((r) => Number(r.id)));
  out.missing = set.cases.filter((c) => !seen.has(c.id)).map((c) => c.id);
  out.latency = { measured: lat.length, p50_ms: at(lat, 0.5), p95_ms: at(lat, 0.95) };
  out.wer = errors.length ? errors.reduce((s, x) => s + x, 0) / errors.length : null;
  // Word error alone never decides; an incomplete run never passes.
  out.pass = !out.missing.length && ['numbers', 'entities', 'negation'].every((k) => out[k].rate >= LIMITS[k]) && lat.length === out.sentences && out.latency.p95_ms <= LIMITS.latency_p95_ms;
  return out;
}

if (require.main === module) {
  const file = process.argv[2];
  if (!file) { console.error('node test/voice/score.js <kết-quả.jsonl>'); process.exit(2); }
  const rows = fs.readFileSync(path.resolve(file), 'utf8').split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l));
  const groups = new Map();
  for (const r of rows) { const k = [r.model, r.machine, r.room, r.speaker].filter(Boolean).join(' · ') || 'tất cả'; groups.set(k, [...(groups.get(k) || []), r]); }
  console.log(JSON.stringify(Object.fromEntries([...groups].map(([k, v]) => [k, score(v)])), null, 2));
}

module.exports = { score, wer, LIMITS };
