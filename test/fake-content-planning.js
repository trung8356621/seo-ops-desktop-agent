'use strict';

/**
 * In-memory fake of the SEO-OPS V0.3 /manager/workflows/* contract (Content Plans, Quarantine, Link Pool,
 * SEO Audit) for Desktop unit/E2E tests only. Response shapes mirror the backend
 * (ContentPlanningWorkflowProvider); backend behaviour itself is verified by PHPUnit against the real services.
 * Synthetic data only — never shown as customer data.
 */

function createContentPlanningFake() {
  const articles = {}; // siteId -> [{id,title,url,focus_keyword,seo_score,in_project,inbound}]
  const keywords = {};
  for (const sid of [5, 7, 9]) {
    articles[sid] = Array.from({ length: 12 }, (_, i) => ({ id: sid * 1000 + i + 1, title: `Bài ${sid}-${i + 1}`, url: `https://site${sid}.test/bai-${i + 1}`, focus_keyword: `từ khóa ${i + 1}`, seo_score: 40 + i, in_project: i >= 9, inbound: i % 3 }));
    keywords[sid] = Array.from({ length: 8 }, (_, i) => ({ id: sid * 100 + i + 1, phrase: `chủ đề mới ${sid}-${i + 1}`, search_volume: 100 * (i + 1) }));
  }
  const state = { plans: [], seq: 1, quarantine: [], reqSeq: 1, pool: [], drafts: [], taskSeq: 900, publishes: [] };
  for (const sid of [5, 7]) {
    state.drafts.push({ id: state.taskSeq++, site_id: sid, domain: `site${sid}.test`, title: `Draft SEO Audit ${sid}`, keyword: `audit ${sid}`, type: 'rewrite', plan_label: 'Rewrite', source_label: 'SEO Audit', planning_reviewed: false, planning_source: 'manual_plan', embed_links: [] });
  }

  const ok = (body) => ({ status: 200, body });
  const err = (status, code, message, extra = {}) => ({ status, body: { error: { code, message }, ...extra } });
  const quarantined = (sid, type, id) => state.quarantine.some((q) => q.site_id === sid && q.object_type === type && q.object_id === id);
  const reserved = (sid, type, id, exceptPlan = null) => state.plans.some((p) => p.id !== exceptPlan && p.site_id === sid && ['candidates', 'ideas', 'publishing'].includes(p.status) && p.items.some((i) => i.object_type === type && i.object_id === id && i.reserved));
  const inScope = (a, scope) => (scope === 'outside_projects' ? !a.in_project : scope === 'inside_projects' ? a.in_project : true);
  const eligibleArticles = (sid, scope) => articles[sid].filter((a) => inScope(a, scope) && !quarantined(sid, 'article', a.id) && !reserved(sid, 'article', a.id));
  const eligibleKeywords = (sid) => keywords[sid].filter((k) => !quarantined(sid, 'keyword', k.id) && !reserved(sid, 'keyword', k.id));
  const allocation = (sid, scope, count, pct) => {
    const rw = Math.round(count * pct / 100);
    const nw = count - rw;
    const ra = eligibleArticles(sid, scope).length;
    const na = eligibleKeywords(sid).length;
    return { requested: count, rewrite_percent: pct, rewrite_wanted: rw, new_wanted: nw, rewrite_available: ra, new_available: na, satisfiable: ra >= rw && na >= nw, shortage: { rewrite: Math.max(0, rw - ra), new: Math.max(0, nw - na) } };
  };
  const itemRef = (i) => `${i.object_type}:${i.object_id}`;
  const presentItem = (i) => ({ ref: itemRef(i), kind: i.kind, object_type: i.object_type, object_id: i.object_id, state: i.state, reserved: i.reserved, original: i.original, proposal: i.proposal, instruction: i.instruction, urgency: i.urgency, embed_links: i.embed_links, regen_count: i.regen_count, task_id: i.task_id });
  const present = (p, items = true) => ({
    plan_ref: p.plan_ref, site_ref: `site:${p.site_id}`, data_language: p.language, status: p.status, step: { candidates: 1, ideas: 2, publishing: 3, completed: 4, cancelled: 2 }[p.status], title: p.title,
    requested_count: p.requested_count, rewrite_percent: p.rewrite_percent, article_scope: p.article_scope, allocation: p.allocation, publish: p.publish, skill_versions: p.skill_versions,
    can_cancel: ['candidates', 'ideas'].includes(p.status), created_at: p.created_at, completed_at: p.completed_at, cancelled_at: p.cancelled_at,
    ...(items ? { items: p.items.map(presentItem) } : {}),
  });
  const find = (ref, siteIds) => state.plans.find((p) => p.plan_ref === ref && siteIds.includes(p.site_id)) || null;
  const releaseAll = (p) => { for (const i of p.items) if (i.state !== 'quarantined') i.reserved = false; };

  function handle(workflow, action, method, input, siteIds) {
    const key = `${workflow}.${action}`;
    const sid = input.site_id !== undefined && input.site_id !== null && input.site_id !== '' ? Number(input.site_id) : null;
    if (sid !== null && !siteIds.includes(sid)) return err(403, 'external_agent_site_scope_denied', 'Requested site is outside this connection scope.');
    const plan = key.startsWith('content-plans.') && !['stats', 'list', 'history', 'create', 'writers'].includes(action) || key === 'link-pool.match-plan' ? find(String(input.plan_ref || ''), siteIds) : null;
    if ((key.startsWith('content-plans.') && !['stats', 'list', 'history', 'create', 'writers'].includes(action) || key === 'link-pool.match-plan') && !plan) return err(404, 'plan_not_found', 'Content Plan not found in your websites.');
    const lang = input.data_language || 'all';
    switch (key) {
      case 'content-plans.stats': {
        const scope = input.article_scope || 'outside_projects';
        const base = articles[sid].filter((a) => inScope(a, scope));
        return ok({
          stats: { site_ref: `site:${sid}`, data_language: lang, article_scope: scope,
            rewrite: { eligible: eligibleArticles(sid, scope).length, in_scope: base.length, quarantined: base.filter((a) => quarantined(sid, 'article', a.id)).length, reserved: base.filter((a) => reserved(sid, 'article', a.id)).length, in_planning_work: 0 },
            new: { eligible: eligibleKeywords(sid).length, quarantined: state.quarantine.filter((q) => q.site_id === sid && q.object_type === 'keyword').length, reserved: keywords[sid].filter((k) => reserved(sid, 'keyword', k.id)).length } },
          allocation: input.count ? allocation(sid, scope, Number(input.count), Number(input.rewrite_percent ?? 50)) : null,
        });
      }
      case 'content-plans.create': {
        const scope = input.article_scope || 'outside_projects';
        const count = Number(input.count);
        const alloc = allocation(sid, scope, count, Number(input.rewrite_percent));
        if (!alloc.satisfiable && input.accept_shortage !== true) return err(409, 'candidate_shortage', 'Not enough eligible candidates for the requested ratio.', { allocation: alloc });
        const p = { id: state.seq, plan_ref: `cplan:${state.seq++}`, site_id: sid, language: lang, status: 'candidates', title: input.title || `Content Plan ${new Date().toISOString().slice(0, 10)}`, requested_count: count, rewrite_percent: Number(input.rewrite_percent), article_scope: scope, allocation: alloc, publish: null, skill_versions: [], created_at: new Date().toISOString(), completed_at: null, cancelled_at: null, items: [] };
        for (const a of eligibleArticles(sid, scope).slice(0, alloc.rewrite_wanted)) p.items.push({ kind: 'rewrite', object_type: 'article', object_id: a.id, state: 'candidate', reserved: true, original: { title: a.title, url: a.url, focus_keyword: a.focus_keyword, seo_score: a.seo_score }, proposal: null, instruction: null, urgency: null, embed_links: [], regen_count: 0, task_id: null });
        for (const k of eligibleKeywords(sid).slice(0, alloc.new_wanted)) p.items.push({ kind: 'new', object_type: 'keyword', object_id: k.id, state: 'candidate', reserved: true, original: { phrase: k.phrase, search_volume: k.search_volume }, proposal: null, instruction: null, urgency: null, embed_links: [], regen_count: 0, task_id: null });
        state.plans.push(p);
        return ok({ plan: present(p) });
      }
      case 'content-plans.list': return ok({ plans: state.plans.filter((p) => siteIds.includes(p.site_id) && (!sid || p.site_id === sid)).map((p) => present(p, false)) });
      case 'content-plans.show': return ok({ plan: present(plan), history: {} });
      case 'content-plans.writers': return ok({ writers: { month: `${input.month || '2027-01'}-01`, writers: [{ id: 11, name: 'Writer A (fake)', capacity: 20, current: 2, remaining: 18, assignable: true }, { id: 12, name: 'Writer B (fake)', capacity: 10, current: 10, remaining: 0, assignable: false }] } });
      case 'content-plans.ideas': {
        if (!['candidates', 'ideas'].includes(plan.status)) return err(409, 'plan_not_editable', 'Ideas can only change before Publish.');
        let updated = 0;
        const errors = [];
        for (const idea of input.ideas || []) {
          const it = plan.items.find((i) => itemRef(i) === idea.ref);
          if (!it || ['quarantined', 'transferred'].includes(it.state)) { errors.push({ ref: idea.ref, code: 'unknown_ref' }); continue; }
          if (idea.recommendation === 'skip') { it.state = 'excluded'; updated++; continue; }
          it.proposal = { title: idea.title, primary_keyword: idea.primary_keyword, description: idea.description, writing_direction: idea.writing_direction || null, reason: idea.reason || null };
          it.urgency = Math.max(1, Math.min(5, Number(idea.urgency) || 3));
          if (input.regen === true) it.regen_count++;
          if (it.state === 'candidate') it.state = 'idea';
          updated++;
        }
        plan.status = 'ideas';
        if (Array.isArray(input.skill_versions)) plan.skill_versions = input.skill_versions;
        return { status: errors.length ? 207 : 200, body: { updated, errors, plan: present(plan) } };
      }
      case 'content-plans.edit': {
        const it = plan.items.find((i) => itemRef(i) === input.ref);
        if (!it) return err(404, 'item_not_found', 'Item not found.');
        const f = input.fields || {};
        if ('instruction' in f) it.instruction = f.instruction || null;
        for (const k of ['title', 'primary_keyword', 'description']) if (k in f && it.proposal) it.proposal[k] = String(f[k]);
        return ok({ item: presentItem(it) });
      }
      case 'content-plans.exclude':
      case 'content-plans.include': {
        let n = 0;
        for (const it of plan.items) if ((input.refs || []).includes(itemRef(it)) && ['candidate', 'idea', 'excluded'].includes(it.state)) { it.state = action === 'exclude' ? 'excluded' : (it.proposal ? 'idea' : 'candidate'); n++; }
        return ok({ changed: n, plan: present(plan) });
      }
      case 'content-plans.quarantine': {
        let n = 0;
        for (const it of plan.items) {
          if (!(input.refs || []).includes(itemRef(it)) || it.state === 'transferred') continue;
          it.state = 'quarantined';
          it.reserved = false;
          if (!quarantined(plan.site_id, it.object_type, it.object_id)) state.quarantine.push({ site_id: plan.site_id, object_type: it.object_type, object_id: it.object_id, reason: input.reason || null, source: 'desktop_plan', created_at: new Date().toISOString() });
          n++;
        }
        return ok({ quarantined: n, plan: present(plan) });
      }
      case 'content-plans.cancel': {
        if (!['candidates', 'ideas'].includes(plan.status)) return err(409, 'plan_not_cancellable', 'A Plan can only be cancelled in Step 1–2.');
        plan.status = 'cancelled';
        plan.cancelled_at = new Date().toISOString();
        releaseAll(plan);
        return ok({ plan: present(plan) });
      }
      case 'content-plans.publish': {
        if (plan.status === 'completed') return err(409, 'plan_already_published', 'Plan already published.');
        if (!/^\d{4}-\d{2}$/.test(String(input.month || ''))) return err(422, 'invalid_month', 'month must be YYYY-MM.');
        plan.status = 'publishing';
        let moved = 0;
        for (const it of plan.items) {
          if (it.state !== 'idea') continue;
          it.state = 'transferred';
          it.task_id = state.taskSeq++;
          moved++;
          state.publishes.push({ plan_ref: plan.plan_ref, task_id: it.task_id, embed_links: it.embed_links });
          for (const l of it.embed_links) { const r = state.pool.find((x) => x.id === l.requirement_id); if (r) { r.matched_task_id = it.task_id; } }
        }
        plan.publish = { month: input.month, writer_ids: input.writer_ids, moved, pending: 0, waiting_capacity: 0, last_error: null };
        plan.status = 'completed';
        plan.completed_at = new Date().toISOString();
        releaseAll(plan);
        return ok({ plan: present(plan), publish: plan.publish });
      }
      case 'quarantine.list': {
        const rows = state.quarantine.filter((q) => (sid ? q.site_id === sid : siteIds.includes(q.site_id)) && (!input.object_type || q.object_type === input.object_type));
        return ok({ items: rows.map((q) => {
          const a = q.object_type === 'article' ? articles[q.site_id].find((x) => x.id === q.object_id) : null;
          const k = q.object_type === 'keyword' ? keywords[q.site_id].find((x) => x.id === q.object_id) : null;
          return { ref: `${q.object_type}:${q.object_id}`, object_type: q.object_type, object_id: q.object_id, site_ref: `site:${q.site_id}`, site_id: q.site_id, domain: `site${q.site_id}.test`, reason: q.reason, source: q.source, created_by: 1, created_at: q.created_at, title: a ? a.title : k ? k.phrase : null, url: a ? a.url : null, wp_admin_url: a ? `https://site${q.site_id}.test/wp-admin/post.php?post=${q.object_id}&action=edit` : null, exists: !!(a || k) };
        }), total: rows.length, page: 1, per_page: 50 });
      }
      case 'quarantine.restore': {
        const before = state.quarantine.length;
        state.quarantine = state.quarantine.filter((q) => !(q.site_id === sid && q.object_type === input.object_type && (input.ids || []).map(Number).includes(q.object_id)));
        return ok({ restored: before - state.quarantine.length });
      }
      case 'link-pool.list': {
        const rows = state.pool.filter((r) => r.site_id === sid && (input.status ? r.status === input.status : r.status !== 'dropped'));
        const c = (s) => state.pool.filter((r) => r.site_id === sid && r.status === s).length;
        return ok({ counts: { waiting: c('waiting'), matched: c('matched'), fulfilled: c('fulfilled') }, items: rows.map((r) => ({ id: r.id, target_ref: `article:${r.target_article_id}`, target_title: r.target_title, target_url: r.target_url, status: r.status, reason: r.reason, anchor_hint: r.anchor_hint, matched_item: r.matched_item, matched_task_id: r.matched_task_id, batch_ref: r.batch_ref })) });
      }
      case 'link-pool.candidates': return ok({ status: 'ok', candidates: articles[sid].filter((a) => !state.pool.some((r) => r.target_article_id === a.id && ['waiting', 'matched'].includes(r.status))).map((a) => ({ article_id: a.id, title: a.title, url: a.url, focus_keyword: a.focus_keyword, inbound: a.inbound })), scanned: articles[sid].length });
      case 'link-pool.replenish': {
        const entries = (input.entries || []).slice(0, 100);
        const batch = `batch:${Date.now()}`;
        let added = 0;
        let skipped = 0;
        for (const e of entries) {
          const a = articles[sid].find((x) => x.id === Number(e.article_id));
          if (!a || state.pool.some((r) => r.target_article_id === a.id && ['waiting', 'matched'].includes(r.status))) { skipped++; continue; }
          state.pool.push({ id: state.reqSeq++, site_id: sid, target_article_id: a.id, target_title: a.title, target_url: a.url, status: 'waiting', reason: e.reason || null, anchor_hint: e.anchor_hint || a.focus_keyword, matched_item: null, matched_task_id: null, batch_ref: batch });
          added++;
        }
        return ok({ batch_ref: batch, added, skipped, pool: { waiting: state.pool.filter((r) => r.site_id === sid && r.status === 'waiting').length } });
      }
      case 'link-pool.match-plan': {
        if (!['candidates', 'ideas'].includes(plan.status)) return err(409, 'plan_not_editable', 'Links are matched before Publish.');
        let applied = 0;
        const rejected = [];
        for (const m of input.matches || []) {
          const it = plan.items.find((i) => itemRef(i) === m.item_ref && i.state === 'idea');
          const r = state.pool.find((x) => x.id === Number(m.requirement_id) && x.site_id === plan.site_id && x.status === 'waiting');
          if (!it || !r || (it.object_type === 'article' && it.object_id === r.target_article_id)) { rejected.push({ ...m, reason: 'invalid' }); continue; }
          r.status = 'matched';
          r.matched_item = it.object_id;
          it.embed_links.push({ requirement_id: r.id, target_ref: `article:${r.target_article_id}`, target_url: r.target_url, anchor: m.anchor || r.anchor_hint });
          applied++;
        }
        return ok({ matched: applied, rejected, pool: {} });
      }
      case 'link-pool.match-tasks': return ok({ matched: 0, rejected: input.matches || [], pool: {} });
      case 'link-pool.verify': {
        const res = { fulfilled: 0, released: 0, pending: 0 };
        for (const r of state.pool.filter((x) => x.site_id === sid && x.status === 'matched')) { if (r.matched_task_id) { r.status = 'fulfilled'; res.fulfilled++; } else res.pending++; }
        return ok(res);
      }
      case 'seo-audit.overview': {
        const rows = state.drafts.filter((d) => siteIds.includes(d.site_id));
        return ok({ month: input.month || '2027-01', publish_month: null, site_planning: { status: 'ok', rows: siteIds.map((s) => ({ site_id: s })) }, writers: { status: 'ok' }, writer_capacity: { status: 'ok', writers: [{ id: 11, name: 'Writer A (fake)', remaining: 18, assignable: true }] }, draft: { available: true, counts: { all: rows.length, reviewed: rows.filter((r) => r.planning_reviewed).length, unreviewed: rows.filter((r) => !r.planning_reviewed).length } } });
      }
      case 'seo-audit.drafts': {
        let rows = state.drafts.filter((d) => (sid ? d.site_id === sid : siteIds.includes(d.site_id)));
        if (input.review === 'reviewed') rows = rows.filter((r) => r.planning_reviewed);
        if (input.review === 'unreviewed') rows = rows.filter((r) => !r.planning_reviewed);
        return ok({ rows, counts: { all: rows.length, reviewed: rows.filter((r) => r.planning_reviewed).length, unreviewed: rows.filter((r) => !r.planning_reviewed).length } });
      }
      case 'seo-audit.edit': {
        const d = state.drafts.find((x) => x.id === Number(input.task_id) && siteIds.includes(x.site_id));
        if (!d) return err(404, 'draft_item_not_found', 'Draft item not found in your websites.');
        for (const k of ['title', 'keyword']) if (input.attributes && k in input.attributes) d[k] = String(input.attributes[k]);
        return ok({ result: { success: true } });
      }
      case 'seo-audit.review': {
        let n = 0;
        for (const d of state.drafts) if ((input.task_ids || []).map(Number).includes(d.id) && siteIds.includes(d.site_id)) { d.planning_reviewed = input.reviewed !== false; n++; }
        return ok({ changed: n });
      }
      case 'seo-audit.remove': {
        const before = state.drafts.length;
        state.drafts = state.drafts.filter((d) => !((input.task_ids || []).map(Number).includes(d.id) && siteIds.includes(d.site_id)));
        return ok({ removed: before - state.drafts.length });
      }
      case 'seo-audit.publish': {
        const ids = (input.task_ids || []).map(Number);
        const rows = state.drafts.filter((d) => ids.includes(d.id) && siteIds.includes(d.site_id));
        state.drafts = state.drafts.filter((d) => !rows.includes(d));
        for (const r of rows) state.publishes.push({ manual: true, task_id: r.id });
        return ok({ result: { success: true, message: `Đã publish ${rows.length} mục`, moved: rows.length } });
      }
      default: return err(404, 'unknown_action', `Unknown workflow action ${key}.`);
    }
  }

  return { handle, state };
}

module.exports = { createContentPlanningFake };
