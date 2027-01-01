/**
 * Tổng quan Prepare (pure): which website can be planned, what it lacks, what waits for the Manager, what an agent can
 * prepare, and which data is old. It adds no condition of its own:
 *   - "đủ điều kiện" is the answer of SEO-OPS (prepare-audit, the same gate Planning uses);
 *   - decisions are ownerTasks(), where empty drafts and proposals without a change never appear;
 *   - a part that could not be read is "không đọc được", never missing and never 0.
 */
import { cycleOf, keywordOwnerTask, ownerTasks, siteState, tasksLoad } from './model.mjs';
import { NEW, toConfirm } from './factsModel.mjs';

/** The parts of Prepare in working order. need: what Planning makes of it (PlanningPrepareGate), never decided here. */
export const PARTS = Object.freeze([
  { id: 'industry_context', label: 'Kiến thức ngành', need: 'required', go: ['industry', 'main'] },
  { id: 'market_research', label: 'Nghiên cứu thị trường', need: 'advisory', go: ['market-research', 'main'] },
  { id: 'website_direction', label: 'Định hướng website', need: 'required', go: ['website-strategy', 'main'] },
  { id: 'master_strategy', label: 'Chiến lược chủ đề', need: 'required', go: ['master-strategy', 'main'] },
  { id: 'keyword_foundation', label: 'Kho từ khóa', need: 'required', go: ['foundation', 'main'] },
  { id: 'business_facts', label: 'Dữ kiện doanh nghiệp', need: 'optional', go: ['overview', 'facts'] },
]);
export const NEED = Object.freeze({ required: 'Bắt buộc', advisory: 'Tham khảo', optional: 'Tùy chọn' });
const PART = Object.fromEntries(PARTS.map((p) => [p.id, p]));
const PART_OF_STEP = { research: 'market_research', direction: 'website_direction', strategy: 'master_strategy', keywords: 'keyword_foundation' };

const CELL = {
  ok: { label: 'Đã duyệt', tone: 'ok' }, wait: { label: 'Chờ bạn duyệt', tone: 'info' }, review: { label: 'Nên cập nhật', tone: 'warn' },
  missing: { label: 'Còn thiếu', tone: 'err' }, none: { label: 'Chưa có', tone: '' }, unread: { label: 'Không đọc được', tone: 'err' }, loading: { label: 'Đang tải…', tone: '' },
};
const cell = (state, text = null, label = null) => ({ state, ...CELL[state], ...(label ? { label } : {}), text });

/** Messages of SEO-OPS in the words of the screens. */
const WORDS = [[/Market Research/g, 'nghiên cứu thị trường'], [/Master Strategy/g, 'chiến lược chủ đề'], [/Keyword Foundation/g, 'kho từ khóa'], [/Keyword Audit/g, 'khảo sát từ khóa'], [/Industry Context/g, 'kiến thức ngành'],
  [/Website Direction/g, 'định hướng website'], [/Topical Map/g, 'bản đồ chủ đề'], [/\bsnapshot\b/gi, 'báo cáo'], [/\brefresh\b/gi, 'cập nhật'], [/\blegacy\b/gi, 'cũ'], [/\bOwner\b/g, 'bạn'], [/\bkeyword\b/gi, 'từ khóa']];
export function plainWords(text) {
  const s = WORDS.reduce((t, [a, b]) => t.replace(a, b), String(text || '')).trim();
  return s ? s[0].toUpperCase() + s.slice(1) : '';
}

/** What a warning asks for and what it means for the next plan. Nothing here blocks: only SEO-OPS says what does. */
const NOTICES = Object.freeze({
  foundation_strategy_mismatch: { title: 'Kho từ khóa chưa theo kịp chiến lược', effect: 'Vẫn lập được kế hoạch. Từ khóa của chủ đề đã đổi được xếp sau cho tới khi khảo sát lại.' },
  strategy_review_suggested: { title: 'Định hướng đổi sau khi lập chiến lược', effect: 'Vẫn lập được kế hoạch. Chủ đề và từ khóa đang có giữ nguyên.' },
  website_direction_review_suggested: { title: 'Có nghiên cứu mới hơn định hướng', effect: 'Vẫn lập được kế hoạch. Định hướng đã xác nhận giữ nguyên hiệu lực.' },
  market_research_expired: { title: 'Nghiên cứu thị trường đã quá hạn', effect: 'Vẫn lập được kế hoạch. Nghiên cứu chỉ để tham khảo.' },
  market_research_required: { title: 'Chưa có nghiên cứu thị trường được duyệt', effect: 'Vẫn lập được kế hoạch. Nghiên cứu chỉ để tham khảo.' },
  market_research_stale_industry_context: { title: 'Kiến thức ngành đổi sau khi duyệt nghiên cứu', effect: 'Vẫn lập được kế hoạch. Nghiên cứu chỉ để tham khảo.' },
  facts_pending: { title: 'Dữ kiện doanh nghiệp chờ xác nhận', effect: 'Vẫn lập được kế hoạch. Bài viết chưa dùng các dữ kiện này.' },
  facts_none_confirmed: { title: 'Chưa có dữ kiện doanh nghiệp nào được xác nhận', effect: 'Vẫn lập được kế hoạch. Bài viết không có số liệu đã xác nhận để dùng.' },
  facts_not_set: { title: 'Chưa có dữ kiện doanh nghiệp', effect: 'Không bắt buộc. Bài viết mới không có số liệu đã xác nhận để dùng.' },
});

const isUnread = (i) => i.code === 'unreadable' || i.code === 'facts_pending_unknown';

function auditCell(part, site, waiting) {
  const layer = (site.layers || {})[part.id];
  const issues = (site.issues || []).filter((i) => i.layer === part.id);
  const text = issues.map((i) => plainWords(i.message)).join(' ') || null;
  if (!layer || layer.status === 'unreadable' || issues.some(isUnread)) return cell('unread', text);
  if (issues.some((i) => i.severity === 'blocking')) return cell('missing', text);
  if (waiting) return cell('wait', waiting);
  if (layer.status === 'missing') return part.need === 'required' ? cell('missing', text) : cell('none', text);
  if (issues.some((i) => i.severity === 'warning')) return cell('review', text, part.id === 'business_facts' ? 'Cần xác nhận' : null);
  return cell('ok', null, part.id === 'business_facts' ? 'Đã xác nhận' : null);
}

/** Without the answer of SEO-OPS the parts still show what their own reads say; nothing is said about planning. */
function localCell(part, row, cluster, waiting) {
  const s = siteState(row, cluster);
  const of = (load, ok, text) => (load ? cell(load === 'loading' ? 'loading' : 'unread') : waiting ? cell('wait', waiting) : cell(ok ? 'ok' : part.need === 'required' ? 'missing' : 'none', text));
  if (part.id === 'industry_context') { const a = (cluster && cluster.assets.industry) || {}; return of(a.load, !!a.effective); }
  if (part.id === 'market_research') return of(cluster && cluster.researchLoad, !!(cluster && cluster.research && cluster.research.current_snapshot));
  if (part.id === 'website_direction') return of(s.direction.load, s.direction.effective);
  if (part.id === 'master_strategy') return of(s.strategy.load, s.strategy.version != null);
  if (part.id === 'keyword_foundation') return of(s.keywords.load, s.keywords.applied > 0);
  return cell('loading', null, 'Chưa kiểm tra');
}

/** A new report that found nothing else than the one in use: nothing to decide. An edited summary is a change. */
export function unchangedReport(cluster) {
  const r = (cluster && !cluster.researchLoad && cluster.research) || null;
  const s = r && r.current_snapshot ? r.open_session : null;
  return !!s && s.status === 'review' && s.trigger !== 'revision' && s.changed_findings === 0;
}

/** What the Manager decides, and apart from it what an agent would prepare once somebody starts it. */
const STARTS = /^(research-start|strategy-new-)/;
export function decisions(cluster, facts = null) {
  const all = cluster ? ownerTasks(cluster) : [];
  // A finished cycle still gets keywords to decide, from a survey after a strategy change.
  if (cluster && !cycleOf(cluster).open) all.push(...cluster.sites.map(keywordOwnerTask).filter(Boolean));
  const same = unchangedReport(cluster);
  // A queue that was not read is not a decision: it only keeps the list from being called complete.
  const unread = all.map((t) => t.unread).filter(Boolean);
  const own = all.filter((t) => !t.unread && !STARTS.test(t.id) && !(same && t.id === 'research-review'));
  for (const b of (facts && facts.businesses) || []) {
    const n = toConfirm(b.facts);
    if (n > 0) own.push({ id: `facts-${b.key}`, step: 'facts', title: `Dữ kiện doanh nghiệp · ${b.name}`, text: `${n} dữ kiện cần bạn xác nhận. Bài viết chưa dùng các dữ kiện này.`, action: 'Xem và xác nhận', go: { module: 'overview', screen: 'facts', params: { tab: 'facts', key: b.key } } });
  }
  return { own, starts: all.filter((t) => STARTS.test(t.id)), load: tasksLoad(cluster) || (unread.includes('failed') ? 'failed' : unread[0] || null) };
}

/** Which part of which website a decision is about, so the table points at the same work as the list. */
function waitingOf(own, row) {
  const out = {};
  for (const t of own) {
    const part = PART_OF_STEP[t.step];
    if (!part || (t.go.siteId != null && Number(t.go.siteId) !== Number(row.site_id))) continue;
    const a = row.assets['website-strategy'];
    if (t.step === 'direction' && !(a && (t.id === 'direction-drafts' ? a.pending : a.review))) continue;
    out[part] = t.title;
  }
  return out;
}

/**
 * One row per website of the cluster. audit: store entry of prepare-audit.
 * plan: 'ready' | 'incomplete' | 'unread' | 'loading' | 'unknown' (SEO-OPS did not answer).
 */
export function siteRows(cluster, audit, own = []) {
  const byId = new Map((((audit && audit.data) || {}).sites || []).map((s) => [Number(s.site_id), s]));
  return ((cluster && cluster.sites) || []).map((row) => {
    const site = byId.get(Number(row.site_id)) || null;
    const waiting = waitingOf(own, row);
    const cells = Object.fromEntries(PARTS.map((p) => [p.id, site ? auditCell(p, site, waiting[p.id]) : localCell(p, row, cluster, waiting[p.id])]));
    const plan = site ? (site.state === 'ready' ? 'ready' : site.state === 'incomplete' ? 'incomplete' : 'unread') : audit && audit.data ? 'unread' : audit && audit.status === 'error' ? 'unknown' : 'loading';
    const states = PARTS.map((p) => cells[p.id].state);
    return { site_id: row.site_id, domain: row.domain, cells, plan, issues: site ? site.issues || [] : [], lacks: PARTS.filter((p) => p.need === 'required' && cells[p.id].state === 'missing').map((p) => p.label),
      review: PARTS.some((p) => p.need !== 'optional' && cells[p.id].state === 'review'), unread: plan === 'unread' || states.includes('unread') };
  });
}

export const PLAN = Object.freeze({
  ready: { label: 'Đủ điều kiện', tone: 'ok' }, incomplete: { label: 'Chưa đủ', tone: 'err' }, unread: { label: 'Chưa đọc được', tone: 'err' },
  loading: { label: 'Đang kiểm tra…', tone: '' }, unknown: { label: 'Chưa kiểm tra được', tone: '' },
});

export const FILTERS = Object.freeze([
  { id: 'all', label: 'Tất cả', test: () => true },
  { id: 'ready', label: 'Đủ điều kiện', test: (r) => r.plan === 'ready' },
  { id: 'incomplete', label: 'Còn thiếu', test: (r) => r.plan === 'incomplete' },
  { id: 'review', label: 'Nên cập nhật', test: (r) => r.review },
  { id: 'unread', label: 'Chưa đọc được', test: (r) => r.unread },
]);

/** Numbers of the cluster. null = SEO-OPS has not said yet: the screen writes that, never 0. */
export function clusterNumbers(rows) {
  const known = rows.length > 0 && rows.every((r) => !['loading', 'unknown'].includes(r.plan));
  const n = (id) => rows.filter(FILTERS.find((f) => f.id === id).test).length;
  return { total: rows.length, known, ready: known ? n('ready') : null, incomplete: known ? n('incomplete') : null, review: known ? n('review') : null, unread: known ? n('unread') : null };
}

/** The sentence a Manager reads first. */
export function headline(rows, audit) {
  const n = clusterNumbers(rows);
  if (!n.known) {
    return audit && audit.status === 'error' ? { tone: 'warn', title: 'Chưa kiểm tra được điều kiện lập kế hoạch', text: 'Bảng bên dưới vẫn cho biết tình trạng từng phần.' }
      : { tone: '', title: 'Đang kiểm tra điều kiện lập kế hoạch…', text: null };
  }
  const title = `${n.ready}/${n.total} website đủ điều kiện lập kế hoạch`;
  if (n.ready === n.total) return { tone: 'ok', title, text: n.review ? `Có thể lập kế hoạch tổng quan ngay. ${n.review} website có dữ liệu nên cập nhật, không bắt buộc.` : 'Có thể lập kế hoạch tổng quan ngay.' };
  const lacking = rows.filter((r) => r.plan === 'incomplete').map((r) => `${r.domain}${r.lacks.length ? ` (${r.lacks.join(', ').toLowerCase()})` : ''}`);
  const unread = rows.filter((r) => r.plan === 'unread').map((r) => r.domain);
  return { tone: 'warn', title, text: ['Kế hoạch tổng quan cần mọi website trong cụm đủ điều kiện.', lacking.length ? `Còn thiếu: ${lacking.join('; ')}.` : null, unread.length ? `Chưa đọc được: ${unread.join(', ')}.` : null].filter(Boolean).join(' ') };
}

/** Where the state of a part is worked on. A missing or old part opens the screen that mends it, not only the module. */
export function goOf(partId, row, { business = null } = {}) {
  const c = row.cells[partId];
  const [module, screen] = PART[partId].go;
  const siteId = row.site_id;
  if (partId === 'business_facts') return [module, screen, c.state === 'none' ? { tab: 'assist', key: NEW } : { tab: 'facts', ...(business ? { key: business } : {}) }];
  if (partId === 'keyword_foundation' && c.state === 'review') return [module, 'survey', { siteId }];
  if (partId === 'website_direction' && ['review', 'missing'].includes(c.state)) return [module, 'edit', { siteId }];
  return [module, screen, ['industry_context', 'market_research'].includes(partId) ? {} : { siteId }];
}

/** The plan cell: to Planning when it can be planned, else to the first thing that stops it. */
export function planGo(row) {
  if (row.plan === 'ready') return ['planning'];
  const first = PARTS.find((p) => p.need === 'required' && ['missing', 'unread'].includes(row.cells[p.id].state));
  return first ? goOf(first.id, row) : ['sites', 'site', { siteId: row.site_id }];
}

/**
 * Work an agent can prepare with the tools that exist. Opens the screen where it is started; nothing runs or is approved
 * from here. keywords: keyword-store overview (optional): how many keywords ask for a survey, per website.
 */
export function agentJobs({ cluster, rows, starts = [], facts = null, keywords = null }) {
  const jobs = [];
  const sitesWith = (code) => rows.filter((r) => r.issues.some((i) => i.code === code)).map((r) => ({ site_id: r.site_id, domain: r.domain }));
  const branches = Object.values((cluster && cluster.summary && cluster.summary.branches) || {});
  if (branches.some((b) => b.stale || b.expiry_status === 'expired')) jobs.push({ id: 'knowledge', title: 'Cập nhật kiến thức ngành', text: 'Kiến thức ngành đã quá hạn. Agent phân tích lại và đưa đề xuất để bạn so sánh.', go: ['industry', 'update', {}], action: 'Mở phân tích' });
  const research = starts.find((t) => t.id === 'research-start');
  if (research || rows.some((r) => r.issues.some((i) => i.code === 'market_research_expired'))) jobs.push({ id: 'research', title: research ? 'Nghiên cứu thị trường cho cụm' : 'Nghiên cứu lại thị trường', text: 'Agent tìm và ghi nguồn. Báo cáo chờ bạn duyệt.', go: ['market-research', 'new', {}], action: 'Mở nghiên cứu mới' });
  const fresh = starts.filter((t) => t.id.startsWith('strategy-new-')).map((t) => ({ site_id: t.go.siteId, domain: (rows.find((r) => r.site_id === t.go.siteId) || {}).domain }));
  if (fresh.length) jobs.push({ id: 'strategy-new', title: 'Đề xuất bộ chủ đề ban đầu', text: 'Định hướng đã xác nhận. Agent đề xuất chủ đề, bạn chọn và duyệt.', sites: fresh, go: ['master-strategy', 'initial'] });
  const review = sitesWith('strategy_review_suggested');
  if (review.length) jobs.push({ id: 'strategy-review', title: 'Đề xuất chủ đề theo định hướng mới', text: 'Định hướng đổi sau khi lập chiến lược. Agent so lại và chỉ đề xuất thêm.', sites: review, go: ['master-strategy', 'expand'] });
  const count = new Map(((keywords && keywords.sites) || []).map((s) => [Number(s.site_id), s.counts ? Number(s.counts.to_survey) : null]));
  const old = new Set(sitesWith('foundation_strategy_mismatch').map((s) => s.site_id));
  const survey = rows.filter((r) => old.has(r.site_id) || count.get(Number(r.site_id)) > 0).map((r) => ({ site_id: r.site_id, domain: r.domain, count: count.get(Number(r.site_id)) || null }));
  if (survey.length) jobs.push({ id: 'survey', title: 'Khảo sát từ khóa theo chủ đề đang dùng', text: 'Agent xếp từ khóa chưa khảo sát hoặc thuộc chủ đề đã đổi. Từ chưa chắc chắn chờ bạn quyết định.', sites: survey, go: ['foundation', 'survey'] });
  if (facts && facts.ready !== false && facts.businesses && !facts.businesses.length) jobs.push({ id: 'facts', title: 'Lập hồ sơ dữ kiện doanh nghiệp', text: 'Tùy chọn. Chưa có hồ sơ thì bài mới không có số liệu đã xác nhận để dùng. Agent đọc các bài đã có và đề xuất, bạn chọn giá trị đúng.', go: ['overview', 'facts', { tab: 'assist', key: NEW }], action: 'Mở hồ sơ' });
  return jobs;
}

/** Old or unreadable data, one entry per cause with its websites, blocking causes first. */
export function dataNotices(rows) {
  const by = new Map();
  // No website has facts: that is said once, as work an agent can prepare.
  const noFacts = rows.every((r) => r.issues.some((i) => i.code === 'facts_not_set'));
  for (const r of rows) {
    for (const i of r.issues) {
      if (noFacts && i.code === 'facts_not_set') continue;
      const unread = isUnread(i);
      const key = unread ? `unread:${i.layer}` : i.code;
      if (!by.has(key)) {
        const part = PART[i.layer];
        const known = NOTICES[i.code];
        const blocking = i.severity === 'blocking';
        by.set(key, { id: key, part: part ? i.layer : null, kind: unread ? 'unread' : blocking ? 'blocking' : i.severity === 'info' ? 'info' : 'review',
          title: unread ? `Không đọc được ${part ? part.label.toLowerCase() : 'trạng thái Prepare'}` : known ? known.title : plainWords(i.message),
          effect: unread ? 'Chưa biết có ảnh hưởng hay không. Đây là lỗi đọc dữ liệu, không phải là thiếu.' : blocking ? 'Chưa lập được kế hoạch tổng quan cho tới khi xử lý xong.' : known ? known.effect : 'Vẫn lập được kế hoạch.', sites: [] });
      }
      by.get(key).sites.push({ site_id: r.site_id, domain: r.domain, text: plainWords(i.message) });
    }
  }
  const rank = { blocking: 0, unread: 1, review: 2, info: 3 };
  return [...by.values()].sort((a, b) => rank[a.kind] - rank[b.kind]);
}

/** Validity of the shared data, from the reads the modules already make. null = not known. */
export function sharedFreshness(cluster, overview, research) {
  const ind = ((overview && overview.industries) || []).find((i) => cluster && i.key === cluster.key) || null;
  const ends = Object.values((ind && ind.types) || {}).map((t) => t && t.expires_at).filter(Boolean).sort();
  const c = ((research && research.clusters) || []).find((x) => cluster && x.industry_context_key === cluster.key) || null;
  const ready = ((c && c.sites) || []).map((s) => s.readiness).find(Boolean) || null;
  const snap = c && c.current_snapshot;
  return {
    knowledge: ind ? { at: ind.updated_at || null, until: ends[0] || null } : null,
    research: c ? { at: (snap && snap.approved_at) || (ready && ready.confirmed_at) || null, until: (ready && ready.expires_at) || null } : null,
  };
}

/** One website's answer of prepare-impact, in two or three short sentences. */
export function impactText(r) {
  if (!r) return null;
  const errors = (r.read_errors || []).length > 0;
  if (r.impact === 'none' && !errors) return 'Không có kế hoạch nào đang chạy bị ảnh hưởng.';
  const old = (r.sessions || []).filter((s) => s.certainty === 'certain').map((s) => s.title).filter(Boolean);
  const loose = (r.plans || []).filter((p) => p.standalone && p.certainty === 'unknown').length;
  return [
    old.length ? `${old.join(', ')} được lập từ bản trước.` : null,
    r.blocks_handoff && r.blocks_handoff.will_block ? plainWords(r.blocks_handoff.message) : 'Việc giao bài không bị chặn.',
    'Bài đã giao giữ nguyên.',
    loose ? `${loose} kế hoạch lẻ không ghi được lập từ bản nào, nên chưa biết có ảnh hưởng hay không.` : null,
    errors ? 'Chưa đọc được đủ dữ liệu kế hoạch.' : null,
  ].filter(Boolean).join(' ');
}
