import React, { useCallback, useEffect, useState } from 'react';
import { api, unwrap } from '../api';

function valueText(v) {
  if (v == null) return '—';
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(' · ');
  if (typeof v === 'object') {
    const entries = Object.entries(v).slice(0, 8);
    return entries.map(([k, val]) => `${k}: ${typeof val === 'object' ? JSON.stringify(val) : String(val)}`).join(' · ');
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
      {keys.length === 0 ? (
        <div className="muted">Trống.</div>
      ) : (
        <div className="stack small">
          {keys.slice(0, 12).map((k) => (
            <div key={k} className="small">
              <b>{k}</b>
              <div className="muted">{valueText(ctx[k])}</div>
            </div>
          ))}
          {keys.length > 12 && <div className="muted small">+{keys.length - 12} trường khác</div>}
        </div>
      )}
      <details>
        <summary className="muted small">Revision list / so sánh</summary>
        <ul className="small">
          {revs.map((r) => (
            <li key={r.id}>#{r.id} {r.is_active ? '(active)' : ''} · {r.updated_at || '—'} · {r.expiry_status || ''}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}

export function IndustryView({ siteId, dataLanguage, provider, siteLabel, onGo }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [overview, setOverview] = useState(null);
  const [proposal, setProposal] = useState(null);
  const [workspaceKey, setWorkspaceKey] = useState('');
  const [workspace, setWorkspace] = useState(null);
  const [siteStep0, setSiteStep0] = useState(null);
  const [genName, setGenName] = useState('');
  const [genType, setGenType] = useState('core');

  const act = useCallback(async (fn, okMsg) => {
    setBusy(true); setErr(null);
    try {
      const r = await fn();
      if (okMsg) setErr(null);
      return r;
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

  return (
    <div className="stack" data-view="industry">
      <div className="row">
        <h2>Industry Context</h2>
        <span className="muted">Bước 0 · Kiến thức ngành dùng chung nhiều website</span>
        <button disabled={busy} onClick={load}>Làm mới</button>
        {onGo && <button onClick={() => onGo('foundation')}>Keyword Foundation →</button>}
      </div>
      {err && <div className="banner error">{err}</div>}

      {siteId && (
        <div className="card stack small" data-fnd="step0-site">
          <b>Website hiện tại: {siteLabel || `site:${siteId}`}</b>
          <div>Step 0: {siteStep0?.state || '…'} {siteStep0?.ready ? <span className="pill pill-ok">Sẵn sàng Step 1</span> : <span className="pill pill-partial">Chưa xác nhận</span>}</div>
          {siteStep0?.industry_context_key && <div>Key: <code>{siteStep0.industry_context_key}</code> · Core rev #{siteStep0.core_revision_id || '—'}</div>}
          <div className="row">
            <button className="primary" disabled={busy || !siteStep0 || siteStep0.ready || !siteStep0.industry_context_key} onClick={() => act(() => unwrap(api.industry.confirmSite(siteId)), 'Đã xác nhận Step 0').then(load)}>Xác nhận Industry cho website</button>
          </div>
        </div>
      )}

      <div className="card stack" data-fnd="auto-group">
        <b>Auto Group</b>
        <div className="muted small">Agent đọc Official Site Configuration trong phạm vi Manager và đề xuất nhóm ngành. Không tự bind.</div>
        <div className="row">
          <button className="primary" disabled={busy || !provider} onClick={() => act(() => unwrap(api.industry.proposeAutoGroup({ dataLanguage, provider })), 'Đã lưu đề xuất nhóm').then(load)}>Agent phân nhóm website</button>
          <button disabled={busy || !(proposal && proposal.status === 'draft')} onClick={() => act(() => unwrap(api.industry.confirmGroupProposal(proposal.proposal_id)), 'Đã xác nhận nhóm (bind reuse)').then(load)}>Xác nhận nhóm đề xuất</button>
        </div>
        {proposal && (
          <div className="stack small">
            <div>Proposal #{proposal.proposal_id} · <span className={`pill ${proposal.status === 'confirmed' ? 'pill-ok' : 'pill-partial'}`}>{proposal.status}</span></div>
            {(proposal.proposal?.groups || []).map((g, i) => (
              <div key={i} className="card small">
                <div><b>{g.name}</b> · key <code>{g.key}</code> · {g.key_action}</div>
                <div>Sites: {(g.site_ids || []).join(', ')}</div>
                <div className="muted">{(g.reasons || []).join(' · ')}</div>
                {(g.differences || []).length > 0 && <div className="muted">Khác biệt: {g.differences.join(' · ')}</div>}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card stack" data-fnd="industry-overview">
        <b>Overview</b>
        <div className="muted small">Unbound: {overview?.unbound_count ?? '—'} / {overview?.site_count ?? '—'}</div>
        <div className="stack">
          {(overview?.industries || []).map((ind) => (
            <button key={ind.key} className="card small left" disabled={busy} onClick={() => setWorkspaceKey(ind.key)} data-industry={ind.key}>
              <div><b>{ind.name}</b> · <code>{ind.key}</code></div>
              <div className="muted">{(ind.sites || []).length} website · updated {ind.updated_at || '—'}</div>
            </button>
          ))}
          {(overview?.unbound_sites || []).map((s) => (
            <div key={s.site_id} className="muted small">Chưa bind: site:{s.site_id} {s.domain || ''}</div>
          ))}
        </div>
      </div>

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
            type: genType, name: genName.trim(), key: workspaceKey || undefined, provider, dataLanguage, persist: true, activate: false,
          })), 'Đã Generate (chưa activate)').then((r) => { if (r && r.key) setWorkspaceKey(r.key); return load(); })}>Generate {genType}</button>
        </div>
        <div className="muted small">API/Native dùng chung contract. Cursor không chạy Provider thật khi nghiệm thu kỹ thuật.</div>
      </div>

      {workspace && (
        <div className="stack" data-fnd="industry-workspace">
          <div className="row">
            <h3>{workspace.name} · <code>{workspace.key}</code></h3>
            <button disabled={busy || !(workspace.branches?.core?.revisions || []).some((r) => !r.is_active)} onClick={() => {
              const draft = (workspace.branches.core.revisions || []).find((r) => !r.is_active);
              if (!draft) return;
              return act(() => unwrap(api.industry.activate(draft.id)), 'Đã activate revision').then(load);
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
