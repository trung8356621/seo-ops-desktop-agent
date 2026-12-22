import React, { useCallback, useEffect, useState } from 'react';
import { StatusLine, dayLabel, errText, siteLabel, useAction } from './shared';
import { PrepareGateCard } from './MasterPlanTab';

const KIND = { new: 'Viết mới', rewrite: 'Viết lại' };

/**
 * Cluster readiness for this tab: read once on open, again on "Kiểm tra lại" and after the backend refuses a write.
 * Plan writes stay off until it says ready; loading and unreadable count as not ready.
 */
function usePrepareGate(transport) {
  const [state, setState] = useState({ status: 'loading', prepare: null, error: null });
  const reload = useCallback(async () => {
    try {
      const prepare = await transport.prepareReadiness();
      setState({ status: prepare && prepare.ready === true ? 'ready' : 'blocked', prepare: prepare || {}, error: null });
      return prepare;
    } catch (e) {
      setState({ status: 'error', prepare: null, error: e });
      return null;
    }
  }, [transport]);
  useEffect(() => { reload(); }, [reload]);
  const locked = state.status !== 'ready';
  const why = { loading: 'Đang kiểm tra Prepare', error: 'Chưa đọc được trạng thái Prepare', blocked: 'Hoàn tất Prepare toàn cụm trước' }[state.status] || '';
  return { ...state, locked, why, reload };
}

/**
 * Kế hoạch lẻ: plans outside the Owner-wide session. No session needed, never shows child plans.
 * Shares Owner capacity at transfer time, but never the part an approved overview plan still needs.
 * Creating or changing a plan needs Prepare of the whole cluster; existing plans stay readable without it.
 */
export function StandalonePlansTab({ transport, sites, filter, provider, dataLanguage, onOpenProjects, onGoPrepare }) {
  const [plans, setPlans] = useState(null);
  const [selected, setSelected] = useState('');
  const [plan, setPlan] = useState(null);
  const [creating, setCreating] = useState(null);
  const { busy, error, notice, run: runAction } = useAction();
  const gate = usePrepareGate(transport);
  const run = (name, fn, ok) => runAction(name, async () => {
    try { return await fn(); } catch (e) { if (e && e.kind === 'foundation_required') await gate.reload(); throw e; }
  }, ok);

  const loadPlans = useCallback(async () => {
    const r = await transport.plansScoped('standalone', filter);
    setPlans(r.plans || []);
    return r;
  }, [transport, filter]);

  const loadPlan = useCallback(async (ref) => {
    if (!ref) { setPlan(null); return null; }
    const p = await transport.planShow(ref);
    setPlan(p);
    return p;
  }, [transport]);

  useEffect(() => { loadPlans().catch(() => setPlans([])); }, [loadPlans]);
  useEffect(() => { loadPlan(selected).catch(() => setPlan(null)); }, [selected, loadPlan]);

  const refresh = async () => { await loadPlans(); if (selected) await loadPlan(selected); };

  return (
    <div className="stack" data-panel="standalone">
      <StatusLine error={error} notice={notice} busy={busy} />
      <div data-panel="standalone-gate" data-gate={gate.status}>
        {gate.status === 'loading' && <div className="muted small">Đang kiểm tra Prepare của cụm…</div>}
        {gate.status === 'error' && (
          <div className="banner warn row between">
            <span>Chưa đọc được trạng thái Prepare nên chưa tạo hay sửa được kế hoạch. {errText(gate.error)}</span>
            <button className="link" data-act="prepare-recheck" disabled={!!busy} onClick={() => runAction('gate', gate.reload)}>Kiểm tra lại</button>
          </div>
        )}
        {gate.status === 'blocked' && <PrepareGateCard prepare={gate.prepare} onGoPrepare={onGoPrepare} onReload={() => runAction('gate', gate.reload)} busy={busy} note="Chưa tạo, duyệt hay chuyển được kế hoạch viết mới và viết lại. Kế hoạch đã có vẫn xem được." />}
      </div>
      <section className="card stack">
        <div className="row between">
          <div>
            <h3>Kế hoạch lẻ</h3>
            <div className="muted small">Kế hoạch ngoài phiên tổng quan. Kế hoạch con của phiên tổng quan nằm ở tab Kế hoạch tổng quan.</div>
          </div>
          <div className="row">
            <button data-act="standalone-new" disabled={!!busy || gate.locked} title={gate.why} onClick={() => setCreating({ group: 'new', title: '', siteIds: sites.slice(0, 1).map((s) => s.id) })}>Tạo kế hoạch viết mới</button>
            <button data-act="standalone-rewrite" disabled={!!busy || gate.locked} title={gate.why} onClick={() => setCreating({ group: 'rewrite', title: '', siteIds: sites.slice(0, 1).map((s) => s.id) })}>Tạo kế hoạch viết lại</button>
          </div>
        </div>
        {creating && (
          <div className="stack pl-child" data-form="standalone-create">
            <b>{KIND[creating.group]}</b>
            <input placeholder="Tên kế hoạch" value={creating.title} onChange={(e) => setCreating({ ...creating, title: e.target.value })} data-field="standalone-title" />
            <div className="row">
              {sites.map((s) => (
                <label key={s.id} className="chip">
                  <input type="checkbox" checked={creating.siteIds.includes(s.id)} onChange={(e) => setCreating({ ...creating, siteIds: e.target.checked ? creating.siteIds.concat([s.id]) : creating.siteIds.filter((x) => x !== s.id) })} />
                  {s.domain}
                </label>
              ))}
            </div>
            <div className="row">
              <button className="primary" disabled={!!busy || gate.locked || !creating.title.trim() || creating.siteIds.length === 0} title={gate.why || (!creating.title.trim() ? 'Nhập tên kế hoạch' : (creating.siteIds.length === 0 ? 'Chọn website' : ''))} onClick={() => run('create', async () => {
                const p = await transport.createPlan({ standalone: true, plan_group: creating.group, title: creating.title.trim(), site_ids: creating.siteIds, data_language: dataLanguage || undefined });
                setCreating(null);
                await loadPlans();
                setSelected(p.plan_ref);
                return p;
              }, 'Đã tạo kế hoạch lẻ.')} data-act="standalone-create">Tạo</button>
              <button className="link" onClick={() => setCreating(null)}>Hủy</button>
            </div>
          </div>
        )}
        {plans == null ? <div className="muted" data-state="loading">Đang tải…</div> : plans.length === 0 ? (
          <div className="muted" data-state="empty">Chưa có kế hoạch lẻ.</div>
        ) : (
          <table className="dt">
            <thead><tr><th>Kế hoạch</th><th>Loại</th><th>Website</th><th>Mục</th><th>Đã giao</th><th>Ngày tạo</th><th /></tr></thead>
            <tbody>
              {plans.map((p) => (
                <tr key={p.plan_ref} className={selected === p.plan_ref ? 'on' : ''}>
                  <td>{p.title || 'Kế hoạch chưa đặt tên'}{p.plan_kind === 'legacy' && <span className="pill si-pill-gap" title="Kế hoạch cũ, giữ nguyên, không gắn vào phiên">Cũ</span>}</td>
                  <td>{KIND[p.plan_group] || 'Hỗn hợp'}</td>
                  <td>{siteLabel(sites, p.site_id)}</td>
                  <td className="num">{(p.items || []).length}</td>
                  <td className="num">{(p.items || []).filter((it) => it.task_id).length}</td>
                  <td>{dayLabel(p.created_at)}</td>
                  <td><button className="link" onClick={() => setSelected(selected === p.plan_ref ? '' : p.plan_ref)}>{selected === p.plan_ref ? 'Đóng' : 'Mở'}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {plan && <PlanDetail key={plan.plan_ref} gate={gate} plan={plan} sites={sites} transport={transport} busy={busy} run={run} refresh={refresh} provider={provider} dataLanguage={dataLanguage} onOpenProjects={onOpenProjects} />}
      <IdeaWarehouse gate={gate} transport={transport} sites={sites} filter={filter} busy={busy} run={run} planRef={plan && plan.plan_kind === 'standalone' ? plan.plan_ref : ''} provider={provider} dataLanguage={dataLanguage} refresh={refresh} />
    </div>
  );
}

function PlanDetail({ gate, plan, sites, transport, busy, run, refresh, onOpenProjects }) {
  const [candidates, setCandidates] = useState(null);
  const [picked, setPicked] = useState([]);
  const [q, setQ] = useState('');
  const [lastProjects, setLastProjects] = useState([]);
  const editable = plan.plan_kind === 'standalone';
  const approved = (plan.items || []).filter((it) => it.state === 'idea' && !it.task_id).length;
  const keyOf = (c) => (c.object_type || 'keyword') + ':' + c.object_id + ':' + c.site_id;

  return (
    <section className="card stack" data-panel="standalone-detail">
      <div className="row between">
        <h3>{plan.title}</h3>
        <span className="muted small">{KIND[plan.plan_group] || 'Hỗn hợp'} · {(plan.items || []).length} mục · {approved} mục đã duyệt chờ chuyển</span>
      </div>
      {!editable && <div className="banner">Kế hoạch cũ chỉ để xem. Dữ liệu được giữ nguyên và không gắn vào phiên tổng quan.</div>}
      {editable && (
        <div className="row">
          <input placeholder={plan.plan_group === 'rewrite' ? 'Tìm bài cần viết lại' : 'Tìm keyword'} value={q} onChange={(e) => setQ(e.target.value)} />
          <button disabled={!!busy || gate.locked} title={gate.why} onClick={() => run('cand', async () => { const c = await transport.planCandidates(plan.plan_ref, q); setCandidates(c); setPicked([]); return c; })} data-act="standalone-candidates">{plan.plan_group === 'rewrite' ? 'Tìm bài viết lại' : 'Tìm keyword'}</button>
        </div>
      )}
      {candidates && (
        <div className="stack">
          {(candidates.items || []).length === 0 && <div className="muted">Không có mục phù hợp.</div>}
          {(candidates.items || []).slice(0, 50).map((c) => (
            <label key={keyOf(c)}>
              <input type="checkbox" checked={picked.includes(keyOf(c))} onChange={(e) => setPicked(e.target.checked ? picked.concat([keyOf(c)]) : picked.filter((x) => x !== keyOf(c)))} />
              {siteLabel(sites, c.site_id)} · {c.phrase || c.title}
            </label>
          ))}
          {(candidates.items || []).length > 0 && (
            <div><button data-act="standalone-add" disabled={!!busy || gate.locked || picked.length === 0} title={gate.why || (picked.length === 0 ? 'Chọn ít nhất một mục' : '')} onClick={() => run('add', async () => {
              const items = (candidates.items || []).filter((c) => picked.includes(keyOf(c))).map((c) => ({
                site_id: c.site_id, kind: plan.plan_group || 'new', object_type: c.object_type, object_id: c.object_id,
                proposal: { title: c.title || c.phrase, primary_keyword: c.phrase || c.focus_keyword || c.title },
              }));
              const r = await transport.addItems(plan.plan_ref, items);
              setCandidates(null);
              await refresh();
              return r;
            }, 'Đã thêm mục đã chọn.')}>Thêm {picked.length} mục</button></div>
          )}
        </div>
      )}
      <ul className="pl-items">
        {(plan.items || []).map((it) => (
          <li key={it.ref}>
            <span>{siteLabel(sites, it.site_id)} · {(it.proposal && (it.proposal.title || it.proposal.primary_keyword)) || 'Chưa có tiêu đề'}</span>
            <span className="muted small"> · {it.task_id ? 'đã chuyển' : it.approved_at ? 'đã duyệt' : 'chờ duyệt'}</span>
            {editable && !it.approved_at && !it.task_id && <button className="link" data-act="standalone-approve" disabled={!!busy || gate.locked} title={gate.why} onClick={() => run('approve', async () => { await transport.approveItem(plan.plan_ref, it.ref); await refresh(); })}>Duyệt</button>}
            {editable && !it.task_id && <button className="link" disabled={!!busy} onClick={() => run('remove', async () => { await transport.removeItem(plan.plan_ref, it.ref); await refresh(); })}>Gỡ</button>}
          </li>
        ))}
        {(plan.items || []).length === 0 && <li className="muted">Chưa có mục. Tìm keyword, bài viết lại hoặc thêm từ Kho Idea.</li>}
      </ul>
      {editable && (
        <div className="row">
          <button data-act="standalone-approve-all" title={gate.why} disabled={!!busy || gate.locked || !(plan.items || []).some((it) => !it.approved_at && !it.task_id)} onClick={() => run('bulk', async () => { await transport.approveBulk(plan.plan_ref, plan.items.filter((it) => !it.approved_at && !it.task_id).map((it) => it.ref)); await refresh(); }, 'Đã duyệt tất cả mục.')}>Duyệt tất cả</button>
          <button className="primary" data-act="standalone-deploy" disabled={!!busy || gate.locked || approved === 0} title={gate.why || (approved === 0 ? 'Chưa có mục đã duyệt' : 'Chuyển sang Content Project tháng này')} onClick={() => run('deploy', async () => {
            const r = await transport.standaloneDeploy(plan.plan_ref);
            setLastProjects(r.project_ids || []);
            await refresh();
            return r;
          }, (r) => 'Đã chuyển ' + (r.assigned || 0) + ' bài sang Content Project' + (r.skipped_for_capacity ? '; ' + r.skipped_for_capacity + ' bài chờ vì năng lực tháng này đã dành cho kế hoạch tổng quan.' : '.'))}>Chuyển sang Content Project</button>
          {lastProjects.length > 0 && onOpenProjects && <button onClick={() => onOpenProjects(lastProjects)}>Mở Content Project</button>}
        </div>
      )}
      {editable && <div className="muted small">Kế hoạch lẻ chỉ dùng năng lực còn lại sau phần kế hoạch tổng quan đã duyệt cần trong tháng.</div>}
    </section>
  );
}

function IdeaWarehouse({ gate, transport, sites, filter, busy, run, planRef, provider, dataLanguage, refresh }) {
  const [site, setSite] = useState(String(filter || (sites[0] && sites[0].id) || ''));
  const [ideas, setIdeas] = useState(null);
  const [kw, setKw] = useState('');
  const [hits, setHits] = useState([]);
  const [text, setText] = useState('');
  const [picked, setPicked] = useState([]);
  const loadIdeas = useCallback(async () => { const r = await transport.ideas(site ? Number(site) : null); setIdeas(r); return r; }, [transport, site]);
  useEffect(() => { loadIdeas().catch(() => setIdeas({ available: false })); }, [loadIdeas]);
  const chosen = () => picked.map((i) => ideas.items[i]).filter(Boolean);

  return (
    <section className="card stack" data-panel="idea-warehouse">
      <div className="row between">
        <h3>Kho Idea</h3>
        <div className="si-toggle" role="group" aria-label="Website">
          {sites.map((s) => <button key={s.id} className={String(s.id) === String(site) ? 'on' : ''} onClick={() => { setSite(String(s.id)); setPicked([]); setHits([]); }}>{s.domain}</button>)}
        </div>
      </div>
      <div className="row">
        <input placeholder="Tìm keyword" value={kw} onChange={(e) => setKw(e.target.value)} />
        <button disabled={!site || !!busy} onClick={() => run('kw', async () => { const r = await transport.keywordSearch(Number(site), kw); setHits(r.items || []); return r; })}>Tìm keyword</button>
      </div>
      {hits.length > 0 && <div className="row">{hits.slice(0, 30).map((k) => <button key={k.object_id} className="chip" disabled={!!busy} onClick={() => run('intake', async () => { await transport.ideasIntake(Number(site), [{ keyword_id: k.object_id, phrase: k.phrase }]); await loadIdeas(); }, 'Đã đưa keyword vào Kho Idea.')}>{k.phrase}</button>)}</div>}
      <div className="row">
        <input placeholder="Idea thủ công" value={text} onChange={(e) => setText(e.target.value)} />
        <button disabled={!site || !text.trim() || !!busy} onClick={() => run('idea', async () => { await transport.addIdeas(Number(site), [{ seed_text: text.trim() }]); setText(''); await loadIdeas(); }, 'Đã thêm Idea.')}>Thêm Idea</button>
      </div>
      {!ideas ? <div className="muted">Đang tải…</div> : ideas.available === false ? <div className="muted">Kho Idea chưa sẵn sàng.</div> : (
        <div className="stack">
          {(ideas.items || []).length === 0 && <div className="muted">Kho Idea trống.</div>}
          {(ideas.items || []).slice(0, 60).map((idea, idx) => (
            <label key={idx}>
              <input type="checkbox" checked={picked.includes(idx)} onChange={(e) => setPicked(e.target.checked ? picked.concat([idx]) : picked.filter((x) => x !== idx))} />
              {idea.seed_text}{(idea.dna || []).length ? <span className="muted small"> · {(idea.dna || []).join(', ')}</span> : null}
            </label>
          ))}
        </div>
      )}
      <div className="row">
        <button data-act="ideas-generate" disabled={!!busy || gate.locked || !planRef || picked.length === 0} title={gate.why || (!planRef ? 'Mở một kế hoạch lẻ trước' : (picked.length === 0 ? 'Chọn Idea' : ''))} onClick={() => run('gen', async () => { const r = await transport.ideasGenerate({ plan_ref: planRef, target_site_id: Number(site), site_id: Number(site), ideas: chosen(), write: true }); await refresh(); return r; }, 'Đã đưa Idea vào kế hoạch, không tạo Draft.')}>Generate Ideas vào kế hoạch</button>
        <button data-act="agent-ideas" disabled={!!busy || gate.locked || !provider || !planRef || picked.length === 0} title={gate.why || (!provider ? 'Chọn Agent Provider trước' : (!planRef ? 'Mở một kế hoạch lẻ trước' : ''))} onClick={() => run('agent-ideas', () => transport.agentIdeas({ provider, siteId: Number(site), dataLanguage, planRef, ideas: chosen() }), 'Agent đã gợi ý Ideas. Owner xem rồi lưu.')}>Agent gợi ý Ideas</button>
      </div>
    </section>
  );
}
