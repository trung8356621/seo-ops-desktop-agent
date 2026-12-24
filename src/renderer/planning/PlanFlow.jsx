import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StatusLine, dayLabel, num, siteLabel, useAction } from './shared';
import { STAGE_LABEL, STAGE_PILL, chunkByPlan, clusterRows, countStages, itemsOf, missingTargets, workIndex } from './plan-flow.mjs';

const POLL_MS = 2500;
const KIND = { new: 'Viết mới', rewrite: 'Viết lại' };
const STEPS = [['scope', '1 · Phạm vi'], ['ideas', '2 · Content Ideas'], ['handoff', '3 · Bàn giao']];
const FILTERS = ['review', 'approved', 'missing', 'excluded', 'quarantined', 'handed', 'failed'];

/** Full detail (items with their website and topic) of some plans. `reload` keeps the old rows on screen meanwhile. */
export function usePlans(transport, refs) {
  const key = refs.join(',');
  const [state, setState] = useState({ plans: null, error: '' });
  const reload = useCallback(async () => {
    try {
      const plans = await Promise.all((key ? key.split(',') : []).map((r) => transport.planShow(r)));
      setState({ plans, error: '' });
      return plans;
    } catch (e) {
      setState((s) => ({ ...s, error: (e && e.message) || 'Không đọc được kế hoạch.' }));
      return null;
    }
  }, [transport, key]);
  useEffect(() => { reload(); }, [reload]);
  return { ...state, reload };
}

/** Idea runs live in the Desktop process, so they are found again after the Owner opened another screen. */
export function useIdeaJobs(transport, onProgress) {
  const [jobs, setJobs] = useState([]);
  const last = useRef('');
  const cb = useRef(onProgress);
  cb.current = onProgress;
  const refresh = useCallback(async () => {
    const list = await transport.ideasStatus();
    const mark = list.map((j) => [j.siteId, j.startedAt, j.status, j.updated].join(':')).join('|');
    if (last.current && last.current !== mark && cb.current) cb.current();
    last.current = mark || 'none';
    setJobs(list);
    return list;
  }, [transport]);
  useEffect(() => { refresh().catch(() => {}); }, [refresh]);
  const running = jobs.some((j) => j.status === 'running');
  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(() => { refresh().catch(() => {}); }, POLL_MS);
    return () => clearInterval(t);
  }, [running, refresh]);
  return { jobs, refresh };
}

function JobLine({ job, sites, onCancel }) {
  if (!job) return null;
  const n = job.total ? job.updated + '/' + job.total : String(job.updated);
  if (job.status === 'running') {
    return (
      <div className="banner row between" data-job="running">
        <span>Agent đang tạo Content Ideas cho {siteLabel(sites, job.siteId)}: {n} bài đã lưu. Có thể mở màn hình khác, tiến trình vẫn chạy.</span>
        <button data-act="ideas-cancel" onClick={onCancel}>Dừng</button>
      </div>
    );
  }
  if (job.status === 'failed') return <div className="banner danger" data-job="failed">Agent dừng sau {n} bài: {job.message} Các Idea đã lưu được giữ nguyên.</div>;
  if (job.status === 'cancelled') return <div className="banner warn" data-job="cancelled">Đã dừng. {n} bài đã có Idea và được giữ lại.</div>;
  return <div className={'banner ' + (job.errors ? 'warn' : 'ok')} data-job="done">Agent đã xong {n} bài{job.errors ? '. ' + job.errors + ' phần không dùng được, bấm tạo tiếp để làm lại' : ''}.</div>;
}

/**
 * The one plan detail of the app: 1 scope (read only) → 2 Content Ideas (the Owner decides) → 3 hand-over.
 * Planning opens it for one website of the overview plan, Kế hoạch lẻ for one plan. `handoff` renders step 3.
 */
export function PlanFlow({ transport, plans, siteId, sites, provider, language, readOnly = '', locked = '', jobs, refreshJobs, reload, workPlan = null, handoff, extraActions = null }) {
  const items = useMemo(() => itemsOf(plans, siteId), [plans, siteId]);
  const c = countStages(items);
  const [step, setStep] = useState(() => (countStages(items).ideas > 0 ? 'ideas' : 'scope'));
  const act = useAction();
  const planRefs = plans.map((p) => p.plan_ref);
  const job = jobs.find((j) => Number(j.siteId) === Number(siteId) && j.planRefs.some((r) => planRefs.includes(r))) || null;
  const other = jobs.find((j) => j.status === 'running' && j !== job) || null;
  const why = readOnly || locked || (!provider ? 'Chọn Agent Provider trước' : other ? 'Agent đang tạo Ideas cho ' + siteLabel(sites, other.siteId) : job && job.status === 'running' ? 'Agent đang chạy' : '');

  const start = (targets, instruction = '') => act.run('ideas', async () => {
    await transport.ideasStart({ siteId, dataLanguage: language(siteId), provider, targets, instruction });
    await refreshJobs();
    setStep('ideas');
  });
  const cancel = () => act.run('cancel', async () => { await transport.ideasCancel(siteId); await refreshJobs(); });
  const ctx = { transport, items, counts: c, siteId, sites, act, reload, readOnly, locked, why, start, workPlan, extraActions };

  return (
    <div className="stack pf" data-flow={step} data-flow-site={siteId}>
      <div className="tabs" role="tablist" data-stepper={step}>
        {STEPS.map(([k, label]) => <button key={k} role="tab" aria-selected={step === k} className={step === k ? 'on' : ''} data-step={k} onClick={() => setStep(k)}>{label}{k === 'ideas' && c.review > 0 ? ' (' + c.review + ' chờ duyệt)' : ''}</button>)}
      </div>
      {readOnly && <div className="banner" data-state="read-only">{readOnly}</div>}
      {!readOnly && locked && <div className="banner warn" data-state="locked">{locked}</div>}
      <JobLine job={job} sites={sites} onCancel={cancel} />
      <StatusLine error={act.error} notice={act.notice} busy={act.busy} />
      {step === 'scope' && <StepScope {...ctx} />}
      {step === 'ideas' && <StepIdeas {...ctx} />}
      {step === 'handoff' && <div className="stack" data-panel="handoff">{handoff({ items, counts: c, act })}</div>}
    </div>
  );
}

function CreateIdeas({ items, counts, why, act, start }) {
  if (counts.missing === 0) return null;
  const label = counts.ideas > 0 ? 'Tạo tiếp Ideas cho ' + counts.missing + ' bài còn lại' : 'Tạo Content Ideas (' + counts.missing + ' bài)';
  return <button className="primary" data-act="create-ideas" disabled={!!act.busy || !!why} title={why} onClick={() => start(missingTargets(items))}>{label}</button>;
}

const originalTitle = (it) => { const o = it.original || {}; return it.kind === 'rewrite' ? (o.title || it.ref) : (o.phrase || o.title || it.ref); };

/** Step 1: what this website will get. Keyword Foundation already checked the keywords, so nothing is picked here. */
function StepScope(ctx) {
  const { items, counts, workPlan, why } = ctx;
  const work = useMemo(() => workIndex(workPlan), [workPlan]);
  const clusters = useMemo(() => clusterRows(items, work), [items, work]);
  const live = items.filter((i) => i.stage !== 'excluded' && i.stage !== 'quarantined');
  const row = (it) => work.get(it.site_id + ':' + it.ref);
  const prio = (p) => live.filter((i) => row(i) && row(i).priority === p).length;
  const writer = (id) => { const w = ((workPlan && workPlan.writers) || []).find((x) => x.id === id); return w ? w.name : '—'; };
  return (
    <div className="stack" data-panel="scope">
      <div className="pl-facts">
        <div><span className="muted small">Bài viết mới</span><b>{num(live.filter((i) => i.kind !== 'rewrite').length)}</b></div>
        <div><span className="muted small">Bài viết lại</span><b>{num(live.filter((i) => i.kind === 'rewrite').length)}</b></div>
        <div><span className="muted small">Cụm chủ đề</span><b>{num(clusters.length)}</b></div>
        {workPlan && <div><span className="muted small">Ưu tiên P1 / P2 / P3</span><b>{prio('P1')} / {prio('P2')} / {prio('P3')}</b></div>}
        <div><span className="muted small">Đã có Idea</span><b>{num(counts.ideas)} / {num(counts.active)}</b></div>
      </div>
      {items.length === 0 ? <div className="muted" data-state="empty">Kế hoạch này không có bài nào cho website.</div> : (
        <>
          <div className="table-wrap">
            <table className="dt" data-table="clusters">
              <thead><tr><th className="num">STT</th><th>Cụm chủ đề</th><th className="num">Viết mới</th><th className="num">Viết lại</th>{workPlan && <th className="num">P1</th>}<th className="num">Đã có Idea</th></tr></thead>
              <tbody>
                {clusters.map((cl, i) => (
                  <tr key={cl.key}>
                    <td className="num">{i + 1}</td>
                    <td title={cl.source === 'keyword_foundation_topic' ? 'Chủ đề trong Kho từ khóa' : 'Nhóm theo cụm từ đầu của từ khóa'}>{cl.label}</td>
                    <td className="num">{cl.new}</td>
                    <td className="num">{cl.rewrite}</td>
                    {workPlan && <td className="num">{cl.p1}</td>}
                    <td className="num">{cl.ideas}/{cl.total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <details data-panel="scope-items">
            <summary>Xem từ khóa và bài cần viết lại ({items.length}) · chỉ tham khảo</summary>
            <div className="table-wrap">
              <table className="dt">
                <thead><tr><th className="num">STT</th><th>Loại</th><th>Từ khóa / bài hiện có</th><th>Cụm</th><th className="num">Volume / SEO Score</th>{workPlan && <><th>Ưu tiên</th><th>Nhân viên duyệt</th><th>Agent soạn xong</th><th>Hạn duyệt</th></>}</tr></thead>
                <tbody>
                  {items.map((it, i) => {
                    const o = it.original || {};
                    const w = row(it);
                    return (
                      <tr key={it.key} data-item={it.ref}>
                        <td className="num">{i + 1}</td>
                        <td className="small">{KIND[it.kind] || it.kind}</td>
                        <td>{originalTitle(it)}{!['missing', 'review', 'approved'].includes(it.stage) && <span className="muted small"> · {STAGE_LABEL[it.stage]}</span>}</td>
                        <td className="small">{it.cluster || '—'}</td>
                        <td className="num">{it.kind === 'rewrite' ? (o.seo_score ?? '—') : num(o.search_volume)}</td>
                        {workPlan && <><td title={(w && w.priority_reason) || ''}>{w ? w.priority : '—'}{w && w.status === 'held' ? ' · tạm giữ' : ''}</td><td className="small">{w ? writer(w.staff_id != null ? w.staff_id : w.writer_id) : '—'}</td><td>{dayLabel(w && w.prepare_due)}</td><td>{dayLabel(w && w.review_due)}</td></>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
      <div className="row">
        <CreateIdeas {...ctx} />
        {counts.missing > 0 && why && <span className="muted small" data-field="ideas-why">{why}</span>}
        {counts.missing === 0 && counts.active > 0 && <span className="muted small">Mọi bài đã có Idea. Duyệt ở bước 2.</span>}
      </div>
    </div>
  );
}

/** Step 2: the Owner reads every Idea and decides. Nothing is approved without a click here. */
function StepIdeas(ctx) {
  const { transport, items, counts, siteId, act, reload, readOnly, locked, why, start, extraActions } = ctx;
  const [filter, setFilter] = useState(null);
  const [picked, setPicked] = useState(() => new Set());
  const [regen, setRegen] = useState(null);
  const [editing, setEditing] = useState(null);
  const shown = filter ? items.filter((i) => i.stage === filter) : items;
  const pickable = readOnly ? [] : shown.filter((i) => ['missing', 'review', 'approved', 'excluded'].includes(i.stage));
  const selected = pickable.filter((i) => picked.has(i.key));
  const all = pickable.length > 0 && selected.length === pickable.length;
  const of = (...stages) => selected.filter((i) => stages.includes(i.stage));
  const off = !!act.busy || !!locked;

  const bulk = (name, list, fn, done) => act.run(name, async () => {
    const res = [];
    try {
      for (const part of chunkByPlan(list)) res.push(await fn(part));
    } finally { await reload(); }
    setPicked(new Set());
    return res;
  }, done);
  const approve = () => bulk('approve', of('review'), (p) => transport.approveBulk(p.planRef, p.refs, siteId), (r) => {
    const skipped = r.flatMap((x) => x.skipped || []);
    return 'Đã duyệt ' + r.reduce((n, x) => n + (x.approved || 0), 0) + ' Idea' + (skipped.length ? '; bỏ qua ' + skipped.length + ': ' + skipped[0].reason : '') + '. Chưa giao việc cho nhân viên.';
  });
  const exclude = (list, excluded) => bulk('exclude', list, (p) => transport.itemsExclude(p.planRef, p.refs, excluded, siteId), 'Đã ' + (excluded ? 'loại ' : 'đưa lại ') + list.length + ' bài.');
  const count = (n) => (n ? ' (' + n + ')' : '');

  return (
    <div className="stack" data-panel="ideas">
      <div className="row wrap" data-panel="idea-filters">
        <button className={'chip' + (filter === null ? ' on' : '')} data-filter="all" onClick={() => setFilter(null)}>Tất cả ({counts.total})</button>
        {FILTERS.filter((k) => counts[k] > 0).map((k) => <button key={k} className={'chip' + (filter === k ? ' on' : '')} data-filter={k} onClick={() => setFilter(k)}>{STAGE_LABEL[k]} ({counts[k]})</button>)}
      </div>
      {!readOnly && (
        <div className="row wrap" data-panel="idea-actions">
          <button className="primary" data-act="ideas-approve" disabled={off || !of('review').length} title={locked || (of('review').length ? '' : 'Chọn Idea đang chờ duyệt')} onClick={approve}>Duyệt{count(of('review').length)}</button>
          <button data-act="ideas-exclude" disabled={off || !of('missing', 'review', 'approved').length} title={of('missing', 'review', 'approved').length ? 'Bỏ bài khỏi kế hoạch, có thể đưa lại' : 'Chọn bài cần loại'} onClick={() => exclude(of('missing', 'review', 'approved'), true)}>Loại{count(of('missing', 'review', 'approved').length)}</button>
          <button data-act="ideas-include" disabled={off || !of('excluded').length} title={of('excluded').length ? '' : 'Chọn bài đã loại'} onClick={() => exclude(of('excluded'), false)}>Đưa lại{count(of('excluded').length)}</button>
          <button data-act="ideas-regen" disabled={!!act.busy || !!why || !of('review', 'approved').length} title={why || (of('review', 'approved').length ? 'Idea tạo lại phải được duyệt lại' : 'Chọn Idea cần tạo lại')} onClick={() => setRegen('')}>Tạo lại{count(of('review', 'approved').length)}</button>
          {extraActions && extraActions({ selected, bulk, off, why, act })}
          <CreateIdeas {...ctx} />
        </div>
      )}
      {regen !== null && (
        <div className="stack pl-child" data-form="regen">
          <label className="field">Yêu cầu cho {of('review', 'approved').length} Idea tạo lại (không bắt buộc)
            <textarea rows={2} value={regen} onChange={(e) => setRegen(e.target.value)} data-field="regen-instruction" placeholder="Ví dụ: nhắm vào khách đặt số lượng lớn, tiêu đề ngắn hơn" />
          </label>
          <div className="row">
            <button className="primary" data-act="ideas-regen-confirm" disabled={!!act.busy || !!why || !of('review', 'approved').length} title={why} onClick={() => { start(chunkByPlan(of('review', 'approved'), 400), regen.trim()); setRegen(null); setPicked(new Set()); }}>Tạo lại bằng Agent</button>
            <button className="link" onClick={() => setRegen(null)}>Hủy</button>
          </div>
        </div>
      )}
      <div className="table-wrap">
        <table className="dt pf-ideas" data-table="ideas">
          <thead>
            <tr>
              <th>{!readOnly && <input type="checkbox" aria-label="Chọn tất cả" data-act="select-all" checked={all} disabled={!pickable.length} onChange={() => setPicked(all ? new Set() : new Set(pickable.map((i) => i.key)))} />}</th>
              <th className="num">STT</th><th>Content Idea</th><th>Từ khóa chính</th><th>Loại</th><th>Trạng thái</th><th />
            </tr>
          </thead>
          <tbody>
            {shown.map((it, i) => (
              <IdeaRow key={it.key} n={i + 1} it={it} readOnly={!!readOnly} busy={off}
                checked={picked.has(it.key)} canPick={pickable.includes(it)}
                onPick={() => setPicked((s) => { const next = new Set(s); if (next.has(it.key)) next.delete(it.key); else next.add(it.key); return next; })}
                editing={editing === it.key} onEdit={setEditing}
                loadTargets={() => transport.linkTargets(it.planRef, siteId, it.ref)}
                onSave={(fields, links) => act.run('edit', async () => {
                  await transport.itemEdit(it.planRef, it.ref, fields, siteId);
                  const r = links ? await transport.setLinks(it.planRef, siteId, it.ref, links) : null;
                  await reload();
                  setEditing(null);
                  return r;
                }, (r) => 'Đã lưu Idea.' + (r && r.rejected && r.rejected.length ? ' Không gắn được ' + r.rejected.length + ' liên kết: ' + (LINK_REJECT[r.rejected[0].reason] || r.rejected[0].reason) + '.' : ''))} />
            ))}
            {shown.length === 0 && <tr><td colSpan={7} className="muted">Không có bài nào ở mục này.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const LINK_REJECT = { target_not_available: 'trang đích không còn xuất bản trên website này', self_link: 'bài không tự liên kết tới chính nó', duplicate_target_url: 'trang đích bị trùng', too_many_links: 'tối đa 5 liên kết mỗi bài' };
const MAX_LINKS = 5;
const linkId = (l) => Number(l.target_article_id || String(l.target_ref || '').replace('article:', '')) || 0;

/** Internal links the Agent chose for this article. */
function IdeaLinks({ links }) {
  if (!links.length) return <div className="small muted" data-links="0">Chưa có liên kết nội bộ phù hợp</div>;
  return (
    <div className="small" data-links={links.length}>
      <span className="muted">Liên kết nội bộ:</span>
      <ul className="pf-links">{links.map((l) => <li key={l.target_url} title={l.target_url}>“{l.anchor || l.anchor_hint || l.target_url}” <span className="muted">→ {l.target_title || l.target_url}</span></li>)}</ul>
    </div>
  );
}

/** The Owner changes the anchor, drops a link or adds a suggested page. SEO-OPS checks the page and sets the address. */
function LinksEditor({ links, setLinks, loadTargets }) {
  const [found, setFound] = useState({ state: 'loading', targets: [] });
  useEffect(() => {
    let alive = true;
    loadTargets().then((r) => alive && setFound({ state: r.status, targets: r.targets || [] }), (e) => alive && setFound({ state: 'error', targets: [], message: e.message }));
    return () => { alive = false; };
  }, []);
  const free = found.targets.filter((t) => !links.some((l) => l.article_id === t.article_id));
  const hint = found.state === 'loading' ? 'Đang tìm trang phù hợp…' : found.state === 'error' ? found.message : found.state === 'link_map_unavailable' ? 'Website chưa có dữ liệu liên kết nội bộ' : links.length >= MAX_LINKS ? 'Đã đủ ' + MAX_LINKS + ' liên kết' : free.length ? 'Thêm trang cần liên kết…' : 'Không còn trang phù hợp';
  return (
    <div className="stack" data-form="idea-links">
      <div className="small muted">Liên kết nội bộ ({links.length})</div>
      {links.map((l, i) => (
        <div className="row pf-link" key={l.article_id} data-link={l.article_id}>
          <input aria-label={'Chữ gắn liên kết ' + (i + 1)} value={l.anchor} onChange={(e) => setLinks(links.map((x) => (x === l ? { ...x, anchor: e.target.value } : x)))} data-field="anchor" />
          <span className="small" title={l.url}>→ {l.title}</span>
          <button className="link" data-act="link-remove" onClick={() => setLinks(links.filter((x) => x !== l))}>Bỏ</button>
        </div>
      ))}
      <select aria-label="Thêm liên kết nội bộ" data-field="link-add" value="" disabled={!free.length || links.length >= MAX_LINKS} onChange={(e) => { const t = free.find((x) => String(x.article_id) === e.target.value); if (t) setLinks([...links, { article_id: t.article_id, anchor: t.anchor_hint || t.title, title: t.title, url: t.url }]); }}>
        <option value="">{hint}</option>
        {free.map((t) => <option key={t.article_id} value={t.article_id} title={(t.why || []).join('; ')}>{t.title} ({t.inbound_sources} bài đang liên kết tới)</option>)}
      </select>
    </div>
  );
}

function IdeaRow({ n, it, readOnly, busy, checked, canPick, onPick, editing, onEdit, onSave, loadTargets }) {
  const p = it.proposal || {};
  const hasIdea = it.stage !== 'missing' && !!p.title;
  const [draft, setDraft] = useState(null);
  const [links, setLinks] = useState([]);
  // A link typed by hand elsewhere has no article: it stays as it is unless the list is changed.
  const own = (it.embed_links || []).filter((l) => linkId(l)).map((l) => ({ article_id: linkId(l), anchor: l.anchor || l.anchor_hint || '', title: l.target_title || l.target_url, url: l.target_url }));
  const changed = JSON.stringify(links) !== JSON.stringify(own);
  const editable = !readOnly && ['review', 'approved'].includes(it.stage);
  useEffect(() => { setDraft(editing ? { title: p.title || '', primary_keyword: p.primary_keyword || '', description: p.description || '' } : null); setLinks(own); }, [editing]);
  return (
    <tr data-item={it.ref} data-stage={it.stage}>
      <td>{!readOnly && <input type="checkbox" aria-label={'Chọn bài ' + n} checked={checked} disabled={!canPick} onChange={onPick} />}</td>
      <td className="num">{n}</td>
      <td>
        {draft ? (
          <div className="stack" data-form="idea-edit">
            <label className="field">Tiêu đề<input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} data-field="title" /></label>
            <label className="field">Từ khóa chính<input value={draft.primary_keyword} onChange={(e) => setDraft({ ...draft, primary_keyword: e.target.value })} data-field="primary_keyword" /></label>
            <label className="field">Hướng viết<textarea rows={3} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} data-field="description" /></label>
            <LinksEditor links={links} setLinks={setLinks} loadTargets={loadTargets} />
            <div className="row"><button className="primary" data-act="idea-save" disabled={busy || !draft.title.trim()} title={draft.title.trim() ? '' : 'Nhập tiêu đề'} onClick={() => onSave(draft, changed ? links.map((l) => ({ article_id: l.article_id, anchor: l.anchor })) : null)}>Lưu</button><button className="link" onClick={() => onEdit(null)}>Hủy</button></div>
          </div>
        ) : (
          <>
            {hasIdea ? <b>{p.title}</b> : <span className="muted">Chưa có Idea</span>}
            {hasIdea && p.description && <div className="small">{p.description}</div>}
            {hasIdea && p.writing_direction && p.writing_direction !== p.description && <div className="small muted">{p.writing_direction}</div>}
            {hasIdea && p.reason && <div className="small muted">Lý do: {p.reason}</div>}
            {hasIdea && it.stage !== 'excluded' && it.stage !== 'quarantined' && (!readOnly || (it.embed_links || []).length > 0) && <IdeaLinks links={it.embed_links || []} />}
            <div className="small muted">{it.kind === 'rewrite' ? 'Bài hiện có: ' : 'Từ khóa gốc: '}{originalTitle(it)}</div>
          </>
        )}
      </td>
      <td className="small">{hasIdea ? (p.primary_keyword || '—') : '—'}</td>
      <td className="small">{KIND[it.kind] || it.kind}</td>
      <td><span className={'pill ' + STAGE_PILL[it.stage]}>{STAGE_LABEL[it.stage]}</span>{it.stage === 'excluded' && p.recommendation === 'skip' && <div className="small muted">Agent đề nghị bỏ</div>}{it.regen_count > 0 && <div className="small muted">Tạo lại {it.regen_count} lần</div>}</td>
      <td>{editable && !draft && <button className="link" data-act="idea-edit" disabled={busy} onClick={() => onEdit(it.key)}>Sửa</button>}</td>
    </tr>
  );
}
