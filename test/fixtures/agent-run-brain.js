'use strict';

/**
 * A stand-in for the model of an Agent Run in tests: NOT an AI. It reads exactly what a model gets (the tags of
 * src/main/agent-run/prompt.js) and answers by a few written rules, so both ways to call a model can be compared on the
 * same order. It proves that the state, the tools and the results reach a model and come back; it proves nothing about how
 * well a real model understands a sentence.
 *
 *   think(text) → { type: 'call'|'ask'|'final', ... } | null when the text is not an Agent Run turn
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/** While this file is there the next turn fails once, as when a provider breaks (Electron tests). */
const FAIL_ONCE = path.join(os.tmpdir(), 'seo-ops-agent-run-fail-once');

const last = (text, tag) => { const all = [...String(text).matchAll(new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`, 'g'))]; return all.length ? JSON.parse(all.at(-1)[1]) : null; };
const every = (text, tag) => [...String(text).matchAll(new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`, 'g'))].flatMap((m) => JSON.parse(m[1]));
const fold = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase();
const call = (tool, input = {}) => ({ type: 'call', tool, input });
const say = (text) => ({ type: 'final', text });

function decide({ goal, state, done, before }) {
  const g = fold(goal);
  const did = (tool) => done.filter((x) => x.cong_cu === tool);
  const sites = state.website_duoc_nhac.filter((x) => !x.bi_loai_tru);
  const site = (sites[0] || state.website_dang_noi_toi || state.man_hinh.website_dang_chon || {}).site_id;
  const all = done.map((x) => x.tom_tat).filter(Boolean).join('\n\n');

  if (/du dieu kien/.test(g)) {
    if (!state.thang) return { type: 'ask', text: 'Bạn muốn kiểm tra cho tháng nào?' };
    if (!did('prepare.readiness.read').length) return call('prepare.readiness.read');
    if (!did('prepare.audit').length) return call('prepare.audit');
    return say([state.thang_suy_ra, all].filter(Boolean).join('\n\n'));
  }
  if (/lap thu lai|chay lai (rieng )?website/.test(g) && site) return did('planning.simulate').length ? say(all) : call('planning.simulate', { month: state.thang, site_ids: [site], ...(state.tham_so.articles_per_writer ? { articles_per_writer: state.tham_so.articles_per_writer } : {}) });
  if (/lap thu|chay thu/.test(g)) {
    if (!state.thang) return { type: 'ask', text: 'Bạn muốn lập thử tháng nào?' };
    if (!did('planning.simulate').length) return call('planning.simulate', { month: state.thang, ...(state.tham_so.articles_per_writer ? { articles_per_writer: state.tham_so.articles_per_writer } : {}) });
    const short = ((did('planning.simulate')[0].du_lieu || {}).sites || []).flatMap((s) => (s.reasons || []).map((r) => `- **${s.domain}**: ${r.message}`));
    return say([state.thang_suy_ra, all, ...short, state.dieu_cam.some((c) => c.ma === 'no_assign') ? 'Chưa giao bài cho ai.' : ''].filter(Boolean).join('\n\n'));
  }
  // Uses the writing tool that exists only in tests (agent-run-writes.js): read, write after a confirmation, read again.
  if (/bo sung phan thieu/.test(g)) {
    if (!did('prepare.audit').length) return call('prepare.audit');
    if (!did('test.add').length) return call('test.add', { site_id: 5, count: 20 });
    if (did('test.add')[0].trang_thai !== 'done') return say(`Chưa bổ sung. ${all}`);
    if (!did('planning.simulate').length) return call('planning.simulate', { month: state.thang });
    return say(all);
  }
  if (/de xuat 3 idea/.test(g)) return did('planning.ideas.propose').length ? say(all) : call('planning.ideas.propose', { site_id: site || 1, ideas: ['a', 'b', 'c'].map((name) => ({ name, reason: 'Khách hay hỏi.' })) });
  if (/giao bai|giao luon/.test(g)) return state.dieu_cam.some((c) => c.ma === 'no_assign') ? say('Chưa giao vì bạn đã dặn chưa giao cho ai.') : say('Chưa có công cụ giao bài.');
  if (/trung chu de/.test(g)) return did('ui.open').length ? say(all) : call('ui.open', { view: 'planning', tab: 'items', params: { hold: 'decision' } });
  if (/^mo .*tu khoa/.test(g)) {
    if (!did('ui.open').length) return call('ui.open', { view: 'prepare', module: 'foundation', screen: 'lookup', params: { ...(site ? { siteId: site } : {}), ...(/chua xac dinh chu de/.test(g) ? { topic: 'none' } : /chua xac dinh/.test(g) ? { state: 'unknown' } : {}) } });
    return say(all);
  }
  if (/thieu tu khoa|tu khoa phu hop/.test(g)) return did('keywords.overview.read').length ? say(all) : call('keywords.overview.read');
  if (/(doi|chuyen) chu de/.test(g)) {
    const topic = state.muc_duoc_nhac.find((x) => x.loai === 'topic');
    if (!topic) return { type: 'ask', text: 'Bạn muốn nói chủ đề nào?' };
    return did('strategy.move.impact').length ? say(all) : call('strategy.move.impact', { site_id: topic.site_id, topic_id: topic.ma });
  }
  if (/phan tich/.test(g)) {
    if (!site) return { type: 'ask', text: 'Bạn muốn phân tích website nào?' };
    if (!did('keywords.overview.read').length) return call('keywords.overview.read', { site_ids: [site] });
    return say(all);
  }
  if (/ket qua (cu|truoc|vua roi)/.test(g)) {
    const ref = before.filter((b) => b.ma_ket_qua).at(-1);
    return done.length ? say(all) : ref ? call('conversation.result.read', { result_ref: ref.ma_ket_qua }) : say('Chưa có kết quả nào.');
  }
  return say(all || 'Tôi chưa hiểu yêu cầu này.');
}

/** `text`: everything the model has been sent so far in its thread. */
function think(text, extra = []) {
  const goal = last(text, 'yeu_cau');
  if (goal === null) return null;
  if (fs.existsSync(FAIL_ONCE) && /<ket_qua>/.test(text)) { fs.rmSync(FAIL_ONCE); process.exit(17); }
  // Only the results of the current order: those that came after its text, or inside the same turn.
  const at = text.lastIndexOf('<yeu_cau>');
  const start = Math.max(0, text.lastIndexOf('<trang_thai>'));
  const done = [...every(text.slice(start, at), 'ket_qua'), ...every(text.slice(at), 'ket_qua'), ...extra];
  return decide({ goal, state: last(text, 'trang_thai'), done, before: [...(last(text, 'luot_truoc') || []).flatMap((t) => t.buoc), ...every(text.slice(0, start), 'ket_qua')] });
}

module.exports = { think, FAIL_ONCE };
