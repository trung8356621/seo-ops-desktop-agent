import React, { useCallback, useEffect, useState } from 'react';
import { api, unwrap } from '../api';

function valueText(v) {
  if (v == null) return '—';
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(' · ');
  if (typeof v === 'object') {
    return Object.entries(v).slice(0, 8).map(([k, val]) => `${k}: ${typeof val === 'object' ? JSON.stringify(val) : String(val)}`).join(' · ');
  }
  return String(v);
}

function BranchPreview({ title, branch }) {
  const activeId = branch && branch.active_id;
  const revs = (branch && branch.revisions) || [];
  const active = revs.find((r) => r.id === activeId) || revs[0];
  if (!active) return <div className="banner small">Chưa có {title}.</div>;
  const ctx = active.context || {};
  const keys = Object.keys(ctx);
  return (
    <div className="card stack small" data-branch={title}>
      <div className="row">
        <b>{title}</b>
        <span className={`pill ${active.is_active ? 'pill-ok' : 'pill-unavailable'}`}>{active.is_active ? 'Active' : 'Inactive'}</span>
        <span className="muted">rev #{active.id}</span>
        {active.expiry_status && <span className="muted">{active.expiry_status}</span>}
        <span className="muted">{revs.length} revision(s)</span>
      </div>
      {keys.length === 0 ? <div className="muted">Trống.</div> : (
        <div className="stack small">
          {keys.slice(0, 12).map((k) => (
            <div key={k} className="small"><b>{k}</b><div className="muted">{valueText(ctx[k])}</div></div>
          ))}
          {keys.length > 12 && <div className="muted small">+{keys.length - 12} trường khác</div>}
        </div>
      )}
      <details>
        <summary className="muted small">Revision list</summary>
        <ul className="small">
          {revs.map((r) => (
            <li key={r.id}>#{r.id} {r.is_active ? '(active)' : ''} · {r.updated_at || '—'} · {r.expiry_status || ''}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}

const PHASE_LABEL = {
  preparing: 'Đang chuẩn bị ngữ cảnh website…',
  running: 'Agent đang phân nhóm…',
  saving: 'Đang lưu đề xuất nhóm…',
  done: 'Hoàn tất',
  error: 'Lỗi',
};

export function IndustryView({ siteId, dataLanguage, provider, siteLabel, resourceCount = 0, onGo, onLifecycleChanged }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [overview, setOverview] = useState(null);
  const [proposal, setProposal] = useState(null);
  const [workspaceKey, setWorkspaceKey] = useState('');
  const [workspace, setWorkspace] = useState(null);
  const [siteStep0, setSiteStep0] = useState(null);
  const [genName, setGenName] = useState('');
  const [genType, setGenType] = useState('core');
  const [phase, setPhase] = useState(null);
  const [phaseMsg, setPhaseMsg] = useState('');
  const [taskConvId, setTaskConvId] = useState(null);

  const act = useCallback(async (fn) => {
    setBusy(true); setErr(null);
    try {
      return await fn();
    } catch (e) {
      setErr(e.message || String(e));
      throw e;
    } finally {
      setBusy(false);
    }
  }, []);

  const load = useCallback(async () => {
    setBusy(true); setErr(null);
    try {
      const [ov, gp] = await Promise.all([
        unwrap(api.industry.overview()),
        unwrap(api.industry.groupProposal()).catch(() => ({ latest: null })),
      ]);
      setOverview(ov);
      setProposal(gp && gp.latest ? gp.latest : null);
      if (siteId) {
        const st = await unwrap(api.industry.siteStatus(siteId));
        setSiteStep0(st);
        if (st.industry_context_key) setWorkspaceKey(st.industry_context_key);
      } else {
        setSiteStep0(null);
      }
    } catch (e) {
      setErr(e.message || String(e));
    } finally {
      setBusy(false);
    }
  }, [siteId]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!workspaceKey) { setWorkspace(null); return; }
    let cancelled = false;
    (async () => {
      try {
        const ws = await unwrap(api.industry.workspace(workspaceKey));
        if (!cancelled) setWorkspace(ws);
      } catch (e) {
        if (!cancelled) setErr(e.message || String(e));
      }
    })();
    return () => { cancelled = true; };
  }, [workspaceKey]);

  useEffect(() => api.onEvent((ev) => {
    if (ev.type === 'task.started' && ev.kind === 'industry.auto_group') {
      setTaskConvId(ev.conversationId || null);
    }
    if (ev.type === 'task.finished' && ev.kind === 'industry.auto_group') {
      setTaskConvId(null);
    }
    if (ev.type !== 'industry.progress') return;
    setPhase(ev.phase || null);
    setPhaseMsg(ev.message || PHASE_LABEL[ev.phase] || '');
    if (ev.phase === 'done') {
      setTaskConvId(null);
      load().then(() => { if (onLifecycleChanged) onLifecycleChanged(); });
    }
    if (ev.phase === 'error') setTaskConvId(null);
  }), [load, onLifecycleChanged]);

  const runAutoGroup = async () => {
    if (busy) return;
    if (!provider) {
      setErr('Chưa chọn AI Provider khả dụng. Chọn Provider trên thanh công cụ / Settings trước.');
      return;
    }
    setPhase('preparing');
    setPhaseMsg(PHASE_LABEL.preparing);
    setErr(null);
    try {
      await act(() => unwrap(api.industry.proposeAutoGroup({ dataLanguage: dataLanguage || 'all', provider })));
      setPhase('done');
      setPhaseMsg('Đã lưu đề xuất nhóm.');
      await load();
      if (onLifecycleChanged) onLifecycleChanged();
    } catch (e) {
      setPhase('error');
      setPhaseMsg(e.message || String(e));
    }
  };

  const siteTotal = overview?.site_count ?? resourceCount;
  const unbound = overview?.unbound_count ?? 0;
  const bound = overview?.bound_count ?? Math.max(0, siteTotal - unbound);
  const ready = overview?.step0_ready_count ?? 0;
  const boundUnconfirmed = overview?.bound_unconfirmed_count ?? 0;
  const missingCore = overview?.bound_missing_core_count ?? 0;

  return (
    <div className="stack" data-view="industry" data-global="1">
      <div className="row">
        <h2>Industry Context</h2>
        <span className="muted">Bước 0 · Global · {siteTotal} website trong phạm vi</span>
        <button disabled={busy} onClick={load}>Làm mới</button>
        {onGo && <button onClick={() => onGo('foundation')} disabled={!siteStep0?.ready}>Keyword Foundation →</button>}
      </div>
      {err && <div className="banner error">{err}</div>}

      <div className="card stack" data-fnd="industry-overview">
        <b>Overview</b>
        <div className="row small">
          <span className="pill">Effective scope {siteTotal}</span>
          <span className="pill pill-partial">Unbound {unbound}</span>
          <span className="pill">Bound {bound}</span>
          <span className={`pill ${ready ? 'pill-ok' : 'pill-partial'}`}>Step 0 ready {ready}</span>
          {boundUnconfirmed > 0 && <span className="pill pill-partial">Bound chưa confirm {boundUnconfirmed}</span>}
          {missingCore > 0 && <span className="pill pill-error">Key thiếu Core {missingCore}</span>}
        </div>
        <div className="muted small">
          Effective scope = website thuộc account owner ∩ connection rule (exclude rỗng vẫn chỉ gồm site của owner — không mở rộng sang account khác).
          Auto Group xử lý cả {siteTotal} site trong scope, kể cả binding lỗi / thiếu Core — không chỉ Unbound.
          Binding meta key ≠ Step 0 Ready.
        </div>
        {overview?.primary_domain && (
          <div className="muted small" data-fnd="primary-domain">
            Main Domain:{' '}
            {overview.primary_domain.status === 'configured' && overview.primary_domain.primary_domain
              ? <><b>{overview.primary_domain.primary_domain}</b> · site:{overview.primary_domain.primary_site_id}</>
              : overview.primary_domain.status === 'not_configured'
                ? <span className="pill pill-partial">Chưa cấu hình trên Domain List</span>
                : overview.primary_domain.status === 'out_of_scope'
                  ? <span className="pill pill-partial">Ngoài phạm vi Agent hiện tại</span>
                  : <span className="pill pill-partial">Không khả dụng</span>}
          </div>
        )}
        <div className="stack">
          {(overview?.industries || []).map((ind) => (
            <button key={ind.key} className="card small left" disabled={busy} onClick={() => setWorkspaceKey(ind.key)} data-industry={ind.key}>
              <div><b>{ind.name}</b> · <code>{ind.key}</code></div>
              <div className="muted">
                {(ind.sites || []).length} website · Core {ind.types?.core?.has_active ? 'active' : 'missing'} · updated {ind.updated_at || '—'}
              </div>
              <div className="stack small">
                {(ind.sites || []).map((s) => (
                  <div key={s.site_id} className="muted small">
                    {s.domain || `site:${s.site_id}`}
                    {s.is_primary_domain ? ' — Main Domain' : ' — Website hỗ trợ'}
                    {' · '}
                    {s.status || '—'}
                    {' · Step0 '}
                    {s.step0?.ready ? 'ready' : (s.step0?.state || '—')}
                  </div>
                ))}
              </div>
            </button>
          ))}
          {(overview?.unbound_sites || []).map((s) => (
            <div key={`u-${s.site_id}`} className="muted small">Chưa bind: {s.domain || `site:${s.site_id}`}{s.is_primary_domain ? ' — Main Domain' : ''} · site:{s.site_id}</div>
          ))}
          {(overview?.bound_unconfirmed_sites || []).map((s) => (
            <div key={`b-${s.site_id}`} className="muted small">Đã bind, chưa Step 0: {s.domain || `site:${s.site_id}`}{s.is_primary_domain ? ' — Main Domain' : ''} · <code>{s.industry_context_key}</code></div>
          ))}
          {(overview?.bound_missing_core_sites || []).map((s) => (
            <div key={`m-${s.site_id}`} className="banner warn small">Key cũ / thiếu Core active: {s.domain || `site:${s.site_id}`} · <code>{s.industry_context_key}</code></div>
          ))}
        </div>
      </div>

      <div className="card stack" data-fnd="auto-group">
        <b>Auto Group</b>
        <div className="muted small">Agent đọc Official Site Configuration của toàn bộ {siteTotal || 'N'} website trong effective scope (kể cả site có binding cũ không hợp lệ). Không tự bind. Không phụ thuộc Growth Agent Ready hay website đang chọn.</div>
        <div className="row">
          <button className="primary" disabled={busy || phase === 'running' || phase === 'preparing' || phase === 'saving'} onClick={runAutoGroup} data-act="auto-group">
            {busy && (phase === 'preparing' || phase === 'running' || phase === 'saving') ? 'Đang chạy…' : 'Agent phân nhóm website'}
          </button>
          <button disabled={!taskConvId || !(phase === 'running' || phase === 'preparing')} onClick={() => taskConvId && unwrap(api.cancel(taskConvId)).catch((e) => setErr(e.message || String(e)))} data-act="auto-group-cancel">Hủy</button>
          <button disabled={busy || !(proposal && proposal.status === 'draft')} onClick={() => act(() => unwrap(api.industry.confirmGroupProposal(proposal.proposal_id))).then(load)}>Xác nhận nhóm đề xuất</button>
        </div>
        {phase && (
          <div className={`banner ${phase === 'error' ? 'error' : phase === 'done' ? 'ok' : 'warn'} small`} data-phase={phase}>
            <b>{PHASE_LABEL[phase] || phase}</b> {phaseMsg}
            {provider && phase !== 'done' && phase !== 'error' && <span className="muted"> · Provider: {provider}</span>}
            {phase === 'error' && <button disabled={busy} onClick={runAutoGroup}>Thử lại</button>}
          </div>
        )}
        {!provider && <div className="banner warn small">Chưa có Provider khả dụng — chọn Native/API Provider trước khi chạy Auto Group.</div>}
        {proposal && (
          <div className="stack small">
            <div>Proposal #{proposal.proposal_id} · <span className={`pill ${proposal.status === 'confirmed' ? 'pill-ok' : 'pill-partial'}`}>{proposal.status}</span></div>
            {(proposal.proposal?.groups || []).map((g, i) => (
              <div key={i} className="card small">
                <div><b>{g.name}</b> · key <code>{g.key}</code> · {g.key_action}</div>
                <div className="stack small">
                  {(g.site_ids || []).map((sid) => {
                    const meta = (overview?.primary_domain?.sites || []).find((s) => s.site_id === sid)
                      || (overview?.industries || []).flatMap((ind) => ind.sites || []).find((s) => s.site_id === sid)
                      || (overview?.unbound_sites || []).find((s) => s.site_id === sid)
                      || (overview?.bound_unconfirmed_sites || []).find((s) => s.site_id === sid)
                      || (overview?.bound_missing_core_sites || []).find((s) => s.site_id === sid)
                      || (overview?.step0_ready_sites || []).find((s) => s.site_id === sid);
                    const domain = meta?.domain || `site:${sid}`;
                    const main = !!(meta?.is_primary_domain || meta?.role === 'main');
                    return <div key={sid} className="muted">{domain}{main ? ' — Main Domain' : ' — Website hỗ trợ'}</div>;
                  })}
                </div>
                <div className="muted">{(g.reasons || []).join(' · ')}</div>
                {(g.differences || []).length > 0 && <div className="muted">Khác biệt: {g.differences.join(' · ')}</div>}
              </div>
            ))}
          </div>
        )}
      </div>

      {siteId && (
        <div className="card stack small" data-fnd="step0-site">
          <b>Step 0 theo website: {siteLabel || `site:${siteId}`}</b>
          <div>Trạng thái: {siteStep0?.state || '…'} {siteStep0?.ready ? <span className="pill pill-ok">Sẵn sàng Step 1</span> : <span className="pill pill-partial">Chưa xác nhận</span>}</div>
          {siteStep0?.industry_context_key && <div>Key: <code>{siteStep0.industry_context_key}</code> · Core rev #{siteStep0.core_revision_id || '—'}</div>}
          {(siteStep0?.reasons || []).length > 0 && <div className="muted small">{siteStep0.reasons.join(', ')}</div>}
          <div className="row">
            <button className="primary" disabled={busy || !siteStep0 || siteStep0.ready || !siteStep0.industry_context_key || !siteStep0.core_revision_id} onClick={() => act(() => unwrap(api.industry.confirmSite(siteId))).then(() => { load(); if (onLifecycleChanged) onLifecycleChanged(); })}>Xác nhận Industry cho website</button>
          </div>
        </div>
      )}

      <div className="card stack" data-fnd="industry-generate">
        <b>Generate (Manager yêu cầu)</b>
        <div className="row">
          <input value={genName} onChange={(e) => setGenName(e.target.value)} placeholder="Tên ngành" disabled={busy} />
          <select value={genType} onChange={(e) => setGenType(e.target.value)} disabled={busy}>
            <option value="core">Core</option>
            <option value="discovery">Discovery</option>
            <option value="breakout">Breakout</option>
            <option value="match">Match</option>
          </select>
          <button className="primary" disabled={busy || !provider || !genName.trim()} onClick={() => act(() => unwrap(api.industry.generateBranch({
            type: genType, name: genName.trim(), key: workspaceKey || undefined, provider, dataLanguage: dataLanguage || 'all', persist: true, activate: false,
          }))).then((r) => { if (r && r.key) setWorkspaceKey(r.key); return load(); })}>Generate {genType}</button>
        </div>
      </div>

      {workspace && (
        <div className="stack" data-fnd="industry-workspace">
          <div className="row">
            <h3>{workspace.name} · <code>{workspace.key}</code></h3>
            <button disabled={busy || !(workspace.branches?.core?.revisions || []).some((r) => !r.is_active)} onClick={() => {
              const draft = (workspace.branches.core.revisions || []).find((r) => !r.is_active);
              if (!draft) return;
              return act(() => unwrap(api.industry.activate(draft.id))).then(load);
            }}>Activate Core revision mới nhất (inactive)</button>
          </div>
          <BranchPreview title="Core" branch={workspace.branches?.core} />
          <BranchPreview title="Discovery" branch={workspace.branches?.discovery} />
          <BranchPreview title="Breakout" branch={workspace.branches?.breakout} />
          <BranchPreview title="Match" branch={workspace.branches?.match} />
        </div>
      )}
    </div>
  );
}
