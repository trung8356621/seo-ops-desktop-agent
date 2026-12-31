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
  state.writers = [{ id: 11, name: 'Writer A (fake)', capacity: 30, current: 12 }, { id: 12, name: 'Writer B (fake)', capacity: 30, current: 8 }, { id: 13, name: 'Writer C (fake)', capacity: 0, current: 0 }];
  state.monthly = { '5:2027-01': 7 };
  state.taskSite = {};
  for (const sid of [5, 7]) {
    state.drafts.push({ id: state.taskSeq++, site_id: sid, domain: `site${sid}.test`, title: `Draft SEO Audit ${sid}`, keyword: `audit ${sid}`, type: 'rewrite', plan_label: 'Rewrite', source_type: 'seo_audit', source_label: 'SEO Audit', planning_reviewed: false, planning_source: 'manual_plan', embed_links: [] });
  }
  // A few hundred synthetic Draft rows (pagination); every 7th is an Agent Plan item; most are reviewed.
  for (let i = 0; i < 240; i++) {
    const sid = i % 3 === 0 ? 7 : 5;
    const agent = i % 7 === 0;
    state.drafts.push({ id: state.taskSeq++, site_id: sid, domain: `site${sid}.test`, title: `Bài nháp ${i + 1}`, keyword: `từ khóa nháp ${i + 1}`, type: ['rewrite', 'create', 'improve'][i % 3], plan_label: ['Rewrite', 'Create', 'Improve'][i % 3], source_type: agent ? 'agent_plan' : 'manual', source_label: 'Manual', planning_reviewed: i % 4 !== 0, planning_source: agent ? 'agent_plan' : 'manual_plan', embed_links: [], added_label: '1 giờ trước' });
  }
  for (const d of state.drafts) state.taskSite[d.id] = d.site_id;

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
  const presentItem = (i) => ({ ref: itemRef(i), site_id: i.site_id || i.plan_site, approved_at: i.approved_at || null, kind: i.kind, content_type: i.content_type || 'article', object_type: i.object_type, object_id: i.object_id, state: i.state, reserved: i.reserved, original: i.original, proposal: i.proposal, instruction: i.instruction, urgency: i.urgency, embed_links: i.embed_links, regen_count: i.regen_count, task_id: i.task_id });
  const present = (p, items = true) => ({
    plan_ref: p.plan_ref, site_ref: `site:${p.site_id}`, data_language: p.language, status: p.status, step: { candidates: 1, ideas: 2, publishing: 3, completed: 4, cancelled: 2 }[p.status], title: p.title,
    requested_count: p.requested_count, rewrite_percent: p.rewrite_percent, article_scope: p.article_scope, allocation: p.allocation, publish: p.publish, skill_versions: p.skill_versions,
    can_cancel: ['candidates', 'ideas'].includes(p.status), created_at: p.created_at, completed_at: p.completed_at, cancelled_at: p.cancelled_at,
    ...(items ? { items: p.items.map((i) => presentItem({ ...i, plan_site: p.site_id })) } : {}),
  });
  const planning = (p) => ({ ...present(p), id: p.id, site_id: p.site_id, plan_kind: p.session ? 'child' : 'legacy', items: p.items.map((i) => ({ ...presentItem({ ...i, plan_site: p.site_id }), cluster: i.kind === 'rewrite' ? 'bài cũ' : 'chủ đề mới', cluster_source: 'phrase_head' })) });
  const find = (ref, siteIds) => state.plans.find((p) => p.plan_ref === ref && siteIds.includes(p.site_id)) || null;
  const releaseAll = (p) => { for (const i of p.items) if (i.state !== 'quarantined') i.reserved = false; };

  // Same composition as SeoAuditDesktopService::smartState (synthetic numbers; real arithmetic is PHPUnit-verified).
  function smartState(siteIds, month, limitOverride, writerIds) {
    const auto = { valid: true, limit: 20, writer_count: 2, per_writer_capacity: 30, site_count: 3, formula_text: '2 Writer × 30 bài ÷ 3 Site = 20 bài/site/tháng' };
    const limit = limitOverride || auto.limit;
    const rows = siteIds.map((sid) => {
      const existing = state.monthly[`${sid}:${month}`] || 0;
      const reviewed = state.drafts.filter((d) => d.site_id === sid && d.planning_reviewed).map((d) => d.id);
      const remaining = Math.max(0, limit - existing);
      const task_ids = reviewed.slice(0, remaining);
      return { site_id: sid, domain: `site${sid}.test`, existing, limit, remaining, approved_count: reviewed.length, publish_count: task_ids.length, kept_in_draft: reviewed.length - task_ids.length, task_ids };
    });
    const task_ids = rows.flatMap((r) => r.task_ids);
    const sp = { month, month_label: `${month.slice(5)}/${month.slice(0, 4)}`, limit, rows, task_ids, total_missing: rows.reduce((a, r) => a + r.remaining, 0), total_publish: task_ids.length, total_approved: rows.reduce((a, r) => a + r.approved_count, 0), total_kept: rows.reduce((a, r) => a + r.kept_in_draft, 0), receiving_domains: rows.filter((r) => r.publish_count > 0).map((r) => r.domain), can_publish: task_ids.length > 0 };
    const included = writerIds === null ? state.writers.filter((w) => w.capacity > 0).map((w) => w.id) : state.writers.map((w) => w.id).filter((id) => writerIds.includes(id));
    let left = task_ids.length;
    const writers = state.writers.map((w) => {
      const inc = included.includes(w.id);
      const remaining = w.capacity - w.current;
      const n = inc ? Math.min(Math.max(0, remaining), left) : 0;
      left -= n;
      return { id: w.id, name: w.name, current: w.current, capacity: w.capacity, remaining, included: inc, new_allocation: n, resulting: w.current + n, project_count: n ? Math.ceil(n / 30) : 0, assignable: w.capacity > 0 && remaining > 0, capacity_zero: w.capacity === 0, capacity_full: w.capacity > 0 && remaining <= 0 };
    });
    const domain_rows = rows.filter((r) => r.publish_count).map((r) => ({ site_id: r.site_id, domain: r.domain, count: r.publish_count, percent: Math.round(r.publish_count / Math.max(1, task_ids.length) * 1000) / 10, articles_per_day: Math.round(r.publish_count / 31 * 10) / 10 }));
    const positive = writers.some((w) => w.new_allocation > 0);
    return { month, month_label: sp.month_label, auto_limit: auto, limit, is_custom: !!limitOverride && limitOverride !== auto.limit, reviewed_count: state.drafts.filter((d) => d.planning_reviewed).length, total_missing: sp.total_missing, smart_publish: sp, writers, included_writer_ids: included, domain_rows, domain_count: domain_rows.length, domain_warning: null, selected: sp.total_publish, writer_count: included.length, can_create: sp.can_publish && included.length > 0 && positive, preview_hash: `h:${month}:${limit}:${task_ids.join('.')}`, blocked_reason: sp.can_publish ? null : 'Không có bài đã duyệt để tạo dự án.' };
  }

  // Address and title come from the page, never from the caller (InternalLinkPoolService::setItemLinks).
  function setLinks(it, sid, links) {
    const rejected = [];
    const key = `${sid}:${itemRef(it)}`;
    for (const r of state.pool.filter((x) => x.matched_item === key && x.status === 'matched')) { if (r.batch_ref === 'idea') state.pool.splice(state.pool.indexOf(r), 1); else Object.assign(r, { status: 'waiting', matched_item: null }); }
    it.embed_links = [];
    for (const l of links) {
      const a = articles[sid].find((x) => x.id === Number(l.article_id));
      const reason = !a ? 'target_not_available' : it.object_type === 'article' && a.id === it.object_id ? 'self_link' : it.embed_links.some((x) => x.target_article_id === a.id) ? 'duplicate_target_url' : null;
      if (reason) { rejected.push({ article_id: l.article_id, reason }); continue; }
      let req = state.pool.find((x) => x.site_id === sid && x.target_article_id === a.id);
      if (!req) { req = { id: state.reqSeq++, site_id: sid, target_article_id: a.id, target_title: a.title, target_url: a.url, status: 'waiting', reason: null, anchor_hint: a.focus_keyword, matched_item: null, matched_task_id: null, batch_ref: 'idea' }; state.pool.push(req); }
      const mine = req.status === 'waiting';
      if (mine) Object.assign(req, { status: 'matched', matched_item: key });
      it.embed_links.push({ requirement_id: mine ? req.id : null, target_ref: `article:${a.id}`, target_article_id: a.id, target_url: a.url, target_title: a.title, anchor: l.anchor || a.focus_keyword });
    }
    return rejected;
  }

  function handle(workflow, action, method, input, siteIds) {
    const key = `${workflow}.${action}`;
    const sid = input.site_id !== undefined && input.site_id !== null && input.site_id !== '' ? Number(input.site_id) : null;
    if (sid !== null && !siteIds.includes(sid)) return err(403, 'external_agent_site_scope_denied', 'Requested site is outside this connection scope.');
    const plan = key.startsWith('content-plans.') && !['stats', 'list', 'history', 'create', 'writers'].includes(action) || ['link-pool.targets', 'link-pool.set-links'].includes(key) ? find(String(input.plan_ref || ''), siteIds) : null;
    if ((key.startsWith('content-plans.') && !['stats', 'list', 'history', 'create', 'writers'].includes(action) || ['link-pool.targets', 'link-pool.set-links'].includes(key)) && !plan) return err(404, 'plan_not_found', 'Content Plan not found in your websites.');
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
      // Planning side of the same plans (PlanningContentService): Kế hoạch lẻ list, plan detail and approval.
      case 'planning.prepare-readiness': return ok({ ready: true, steps: [] });
      case 'planning.plans': return ok({ plans: state.plans.filter((p) => !p.session).map(planning) });
      case 'planning.plan-show': {
        const p = find(String(input.plan_ref || ''), siteIds);
        return p ? ok(planning(p)) : err(404, 'plan_not_found', 'Không tìm thấy kế hoạch.');
      }
      case 'planning.plan-approve-bulk': {
        const p = find(String(input.plan_ref || ''), siteIds);
        let approved = 0;
        const skipped = [];
        for (const ref of input.item_refs || []) {
          const it = p.items.find((i) => itemRef(i) === ref && (!sid || (i.site_id || p.site_id) === sid));
          if (!it) return err(422, 'planning_rejected', 'Không tìm thấy Plan Item.');
          if (it.state === 'excluded') { skipped.push({ ref, reason: 'Bài đã bị loại. Đưa lại trước khi duyệt.' }); continue; }
          it.state = 'idea'; it.approved_at = new Date().toISOString(); approved++;
        }
        return ok({ approved, skipped, plan: planning(p) });
      }
      // state.prepare: what the approved Prepare answers. Not set = a backend that does not have the action yet.
      case 'planning.idea-context': {
        if (!state.prepare) return err(404, 'unknown_action', `Unknown workflow action ${key}.`);
        const answer = typeof state.prepare === 'function' ? state.prepare(input) : state.prepare;
        if (answer.status) return answer;
        return ok({ version: 'prepare-idea-context.v1', plan_ref: input.plan_ref, site_id: input.site_id, layers: {}, cite: [], basis_ref: 'bas_1', missing: [], read_errors: [], ...answer, items: Object.fromEntries(input.refs.map((r) => [r, answer.item || { topic: null, topic_ref: null, findings: [] }])) });
      }
      case 'content-plans.ideas': {
        if (!['candidates', 'ideas'].includes(plan.status)) return err(409, 'plan_not_editable', 'Ideas can only change before Publish.');
        let updated = 0;
        const errors = [];
        for (const idea of input.ideas || []) {
          const it = plan.items.find((i) => itemRef(i) === idea.ref);
          if (!it || ['quarantined', 'transferred'].includes(it.state)) { errors.push({ ref: idea.ref, code: 'unknown_ref' }); continue; }
          if (idea.recommendation === 'skip') { it.state = 'excluded'; updated++; continue; }
          it.proposal = { title: idea.title, primary_keyword: idea.primary_keyword, description: idea.description, writing_direction: idea.writing_direction || null, reason: idea.reason || null, ...(input.context ? { prepare: { basis_ref: input.context.basis_ref, sources: idea.sources } } : {}) };
          it.urgency = Math.max(1, Math.min(5, Number(idea.urgency) || 3));
          if (input.regen === true) { it.regen_count++; it.approved_at = null; }
          if (it.state === 'candidate') it.state = 'idea';
          if (Array.isArray(idea.internal_links)) setLinks(it, it.site_id || plan.site_id, idea.internal_links);
          updated++;
        }
        plan.status = 'ideas';
        if (Array.isArray(input.skill_versions)) plan.skill_versions = input.skill_versions;
        return { status: errors.length ? 207 : 200, body: { updated, errors, plan: present(plan), ...(input.context ? { prepare_state: state.prepareState || 'current' } : {}) } };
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
        for (const it of plan.items) if ((input.refs || []).includes(itemRef(it)) && ['candidate', 'idea', 'excluded'].includes(it.state)) { it.approved_at = null; it.state = action === 'exclude' ? 'excluded' : (it.proposal ? 'idea' : 'candidate'); n++; }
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
      case 'link-pool.targets': {
        // The last three pages of the website need links; never the article itself.
        const targets = articles[sid].slice(-3).map((a) => ({ article_id: a.id, title: a.title, url: a.url, focus_keyword: a.focus_keyword, topic: 'Chủ đề A', inbound_sources: a.inbound || 0, anchor_hint: a.focus_keyword, why: ['Chưa có bài nào liên kết tới'] }));
        return ok({ status: 'ok', targets, items: Object.fromEntries(String(input.refs || '').split(',').filter(Boolean).map((r) => [r, targets.map((t) => t.article_id).filter((id) => r !== `article:${id}`)])) });
      }
      case 'link-pool.needs': {
        const pages = articles[sid];
        const targets = pages.slice(-3).map((a) => ({ article_id: a.id, title: a.title, url: a.url, focus_keyword: a.focus_keyword, inbound_sources: a.inbound || 0, why: ['Chưa có bài nào liên kết tới'], fits: 1 }));
        return ok({ status: 'ok', need: { pages: pages.length, without_links: pages.filter((a) => !a.inbound).length, waiting: state.pool.filter((r) => r.site_id === sid && r.status === 'waiting').length }, targets });
      }
      case 'link-pool.set-links': {
        const it = plan.items.find((i) => itemRef(i) === input.ref);
        if (!it || it.state !== 'idea') return err(409, 'item_not_editable', 'Chỉ sửa liên kết của Idea chưa bàn giao.');
        const rejected = setLinks(it, sid || plan.site_id, input.links || []);
        return ok({ item: presentItem({ ...it, plan_site: plan.site_id }), rejected });
      }
      case 'link-pool.match-tasks': return ok({ matched: 0, rejected: input.matches || [], pool: {} });
      case 'link-pool.verify': {
        const res = { fulfilled: 0, released: 0, pending: 0 };
        for (const r of state.pool.filter((x) => x.site_id === sid && x.status === 'matched')) { if (r.matched_task_id) { r.status = 'fulfilled'; res.fulfilled++; } else res.pending++; }
        return ok(res);
      }
      case 'seo-audit.overview': {
        const rows = state.drafts.filter((d) => siteIds.includes(d.site_id));
        return ok({ month: input.month || '2027-01', publish_month: '2027-01', site_planning: { status: 'ok', rows: siteIds.map((s) => ({ site_id: s })) }, writers: { status: 'ok' }, writer_capacity: { status: 'ok', writers: state.writers.map((w) => ({ ...w, remaining: w.capacity - w.current, assignable: w.capacity > w.current })) }, draft: { available: true, counts: { all: rows.length, reviewed: rows.filter((r) => r.planning_reviewed).length, unreviewed: rows.filter((r) => !r.planning_reviewed).length } } });
      }
      case 'seo-audit.drafts': {
        let rows = state.drafts.filter((d) => siteIds.includes(d.site_id) && (!input.domain || input.domain === 'all' || d.site_id === Number(input.domain)));
        const source_counts = { manual_plan: rows.filter((r) => r.planning_source === 'manual_plan').length, agent_plan: rows.filter((r) => r.planning_source === 'agent_plan').length };
        if (input.source) rows = rows.filter((r) => r.planning_source === input.source);
        const counts = { all: rows.length, reviewed: rows.filter((r) => r.planning_reviewed).length, unreviewed: rows.filter((r) => !r.planning_reviewed).length };
        if (input.review === 'reviewed') rows = rows.filter((r) => r.planning_reviewed);
        if (input.review === 'unreviewed') rows = rows.filter((r) => !r.planning_reviewed);
        if (input.type && input.type !== 'all') rows = rows.filter((r) => r.type === input.type);
        const per = Math.max(10, Math.min(200, Number(input.per_page || 50)));
        const last = Math.max(1, Math.ceil(rows.length / per));
        const page = Math.max(1, Math.min(last, Number(input.page || 1)));
        const pageRows = rows.slice((page - 1) * per, page * per).map((r, i) => ({ ...r, stt: (page - 1) * per + i + 1 }));
        return ok({ rows: pageRows, counts, source_counts, type_counts: {}, page, per_page: per, total: rows.length, last_page: last, unassigned: 0, sites: Object.fromEntries(siteIds.map((s) => [s, `site${s}.test`])) });
      }
      case 'seo-audit.publish-preview':
        if (!/^\d{4}-\d{2}$/.test(String(input.month || ''))) return err(422, 'invalid_month', 'Vui lòng chọn Tháng Publish trước khi Publish.');
        return ok(smartState(siteIds, String(input.month), input.limit ? Number(input.limit) : null, input.writer_ids !== undefined ? String(input.writer_ids).split(',').filter(Boolean).map(Number) : null));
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
        return ok({ result: { success: true, metadata: { archived_count: before - state.drafts.length } } });
      }
      case 'seo-audit.publish': {
        const writerIds = (input.writer_ids || []).map(Number);
        if (!writerIds.length) return err(422, 'writers_required', 'Giữ ít nhất một người phụ trách.');
        const s = smartState(siteIds, String(input.month), input.limit ? Number(input.limit) : null, writerIds);
        if (!s.smart_publish.task_ids.length) return err(422, 'nothing_to_publish', s.blocked_reason || 'Không có bài để Publish.', { preview: s });
        if (input.preview_hash !== s.preview_hash) return err(409, 'stale_preview', 'Dữ liệu tháng hoặc danh sách nháp đã thay đổi kể từ lúc xem trước. Vui lòng kiểm tra lại số liệu mới và xác nhận lại.', { preview: s });
        if (input.dry_run === true) return ok({ result: { success: true, code: 'PREVIEW_READY', metadata: { moved_count: s.smart_publish.task_ids.length } } });
        const ids = s.smart_publish.task_ids;
        state.drafts = state.drafts.filter((d) => !ids.includes(d.id));
        for (const id of ids) { state.publishes.push({ manual: true, task_id: id, writer_ids: writerIds, month: input.month }); state.monthly[`${state.taskSite[id]}:${input.month}`] = (state.monthly[`${state.taskSite[id]}:${input.month}`] || 0) + 1; }
        return ok({ result: { success: true, message: `${ids.length} items moved`, metadata: { moved_count: ids.length, project_count: 1, unallocated_count: 0 } } });
      }
      // Planning V2 GSC status read model (synthetic): site 7 connected with data, site 5 needs a property mapping.
      case 'planning.gsc-status': {
        const row = (id) => (id === 7
          ? { site_id: 7, domain: 'site7.test', blank: false, permission: 'connected', permission_label: 'Đã kết nối', connection: { state: 'connected', state_label: 'Đã kết nối', mapping: 'mapped', mapping_label: 'Đã ánh xạ property', property_url: 'sc-domain:site7.test', can_sync: true, block_reason: null }, daily: { present_days: 118, updated_at: '2026-12-16' }, metrics: { clicks: 4820, impressions: 196400, ctr: 0.0245, position: 13.6, available: true, updated_at: '2026-12-16' }, coverage: { status: 'partial', status_label: 'Thiếu một phần' }, last_sync_at: '2026-12-16T03:00:00Z', read_error: null, google_pending: false }
          : { site_id: id, domain: `site${id}.test`, blank: true, permission: 'mapping_required', permission_label: 'Cần ánh xạ property', connection: { state: 'connected', state_label: 'Đã kết nối Google', mapping: 'missing', mapping_label: 'Chưa ánh xạ', property_url: null, can_sync: false, block_reason: 'Website chưa được ánh xạ với property Search Console.' }, daily: { present_days: 0, updated_at: null }, metrics: { available: false }, coverage: { status: 'missing', status_label: 'Chưa có dữ liệu' }, last_sync_at: null, read_error: null, google_pending: false });
        return ok({ window: { start: '2025-12-01', end: '2026-12-16' }, sites: (sid !== null ? [sid] : siteIds).map(row) });
      }
      default: return err(404, 'unknown_action', `Unknown workflow action ${key}.`);
    }
  }

  return { handle, state };
}

module.exports = { createContentPlanningFake };
