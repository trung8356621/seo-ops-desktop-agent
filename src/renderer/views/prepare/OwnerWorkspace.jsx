import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, unwrap } from '../../api';
import { deriveLifecycle } from '../../lifecycle';
import { PrepareOverview } from '../PrepareOverview';
import { buildWorkspace, nextAction, STEP_IDS, STEP_LABELS, STEP_NUMBERS, STEP_SCOPE, STATE_LABELS } from './workspaceModel.mjs';
import './workspace.css';

/**
 * Prepare · Owner workspace.
 * Every website the connection can access, grouped by industry cluster, independent of the global website selector.
 * Shared results (Industry Context, Market Research) are shown once per cluster; per-website results (Direction,
 * Strategy, Keyword Foundation) in the readiness matrix and the website detail. Read only: every action opens the
 * existing step, whose own gates and approvals stay in charge.
 */

const fmt = (v) => (v == null ? '—' : Number(v).toLocaleString('vi-VN'));
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

function Cell({ cell, onClick, title }) {
  return (
    <button type="button" className={`pw-cell pw-${cell.state}`} onClick={onClick} title={title || cell.detail} data-pw-state={cell.state}>
      {STATE_LABELS[cell.state] || cell.state}
      {cell.review && <span className="pw-review" data-pw-review={cell.review}>{cell.review === 'review_suggested' ? ' · nên xem lại' : ' · có đề xuất'}</span>}
    </button>
  );
}

function ScopeTag({ scope }) {
  return <span className={`pw-scope pw-scope-${scope}`}>{scope === 'cluster' ? 'Dùng chung · cụm' : 'Riêng · website'}</span>;
}

function StepBars({ cluster }) {
  return (
    <div className="pw-stepbars" data-pw-stepbars={cluster.key}>
      {STEP_IDS.map((id) => {
        const s = cluster.perStep[id];
        return (
          <div key={id} className="pw-stepbar">
            <span>{STEP_NUMBERS[id]} · {STEP_LABELS[id]}</span>
            <div className="pw-track"><i style={{ width: `${pct(s.pass, s.total)}%` }} /></div>
            <b>{s.pass}/{s.total}</b>
          </div>
        );
      })}
    </div>
  );
}

function IndustryCard({ cluster, onOpen }) {
  const sum = cluster.summary || {};
  const cat = sum.skill_catalog || {};
  const branches = Object.entries(sum.branches || {});
  return (
    <div className="card stack pw-shared" data-pw-industry={cluster.key}>
      <div className="row between"><b>Industry Context</b><ScopeTag scope="cluster" /></div>
      {sum.available === false
        ? <span className="muted small">Không đọc được tóm tắt Industry Context{sum.error ? `: ${sum.error.message}` : ''}.</span>
        : <>
          <div className="pw-mini-kpis">
            <div><strong>{fmt(cat.node_count)}</strong><span>Skill Node</span></div>
            <div><strong>{fmt(cat.topic_count)}</strong><span>Topic</span></div>
            <div><strong>{fmt(cat.idea_count)}</strong><span>Idea</span></div>
          </div>
          <div className="row wrap small">{branches.map(([k, b]) => <span key={k} className={`pill ${b.stale ? 'pill-partial' : b.active ? 'pill-ok' : ''}`}>{k}{b.stale ? ' · cũ' : ''}</span>)}</div>
          <span className="muted small">Catalog {cat.status || '—'}{cat.revision ? ` · revision ${cat.revision}` : ''}{cat.activated_at ? ` · kích hoạt ${String(cat.activated_at).slice(0, 10)}` : ''}</span>
        </>}
      <button type="button" onClick={onOpen} data-pw-open="industry">Mở Industry Context</button>
    </div>
  );
}

function ResearchCard({ cluster, gateMode, onOpen }) {
  const r = cluster.research;
  const cell = cluster.researchCell;
  return (
    <div className="card stack pw-shared" data-pw-research={cluster.key}>
      <div className="row between"><b>Market Research (Bước 1.5)</b><ScopeTag scope="cluster" /></div>
      <div className="row wrap"><Cell cell={cell} onClick={onOpen} /><span className="pill">{gateMode === 'enforce' ? 'Gate bắt buộc' : 'Gate khuyến nghị'}</span></div>
      <span className="small">{cell.detail}</span>
      {r && r.current_snapshot && <span className="muted small">Snapshot {r.current_snapshot.snapshot_ref}{r.current_snapshot.research_date ? ` · nghiên cứu ${r.current_snapshot.research_date}` : ''}</span>}
      {r && r.open_session && <span className="muted small">Phiên {r.open_session.session_ref}</span>}
      <button type="button" className={cell.review ? 'primary' : ''} onClick={onOpen} data-pw-open="market-research">{cell.review ? 'Duyệt kết quả' : 'Mở Market Research'}</button>
    </div>
  );
}

function Matrix({ cluster, onOpenStep, onDetail, selected }) {
  return (
    <div className="pw-matrix-wrap">
      <table className="dt pw-matrix" data-pw-matrix={cluster.key}>
        <thead>
          <tr>
            <th>Website</th>
            {STEP_IDS.map((id) => <th key={id}><div>{STEP_NUMBERS[id]} · {STEP_LABELS[id]}</div><ScopeTag scope={STEP_SCOPE[id]} /></th>)}
            <th>Keyword</th><th />
          </tr>
        </thead>
        <tbody>
          {cluster.sites.map((row) => (
            <tr key={row.site_id} className={selected === row.site_id ? 'on' : ''} data-pw-site={row.domain}>
              <td><button type="button" className="linklike" onClick={() => onDetail(row.site_id)}><b>{row.domain}</b></button>{row.ready && <span className="pill pill-ok">Ready</span>}</td>
              {STEP_IDS.map((id) => <td key={id}><Cell cell={row.cells[id]} onClick={() => onOpenStep(id, row.site_id)} /></td>)}
              <td className="small">{row.keywords.total != null ? <>{fmt(row.keywords.applied)} / {fmt(row.keywords.total)}<div className="muted">đã Apply / tổng</div></> : '—'}</td>
              <td><button type="button" onClick={() => onDetail(row.site_id)} data-pw-detail={row.domain}>Chi tiết</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Criteria({ items }) {
  if (!items || !items.length) return <span className="muted small">Chưa có 5 tiêu chí đã xác nhận.</span>;
  return (
    <div className="pw-criteria">
      {items.map((c) => (
        <div key={c.id} className="pw-stepbar"><span title={c.direction}>{c.direction}</span><div className="pw-track"><i style={{ width: `${Math.min(100, c.weight || 0)}%` }} /></div><b>{c.weight}%</b></div>
      ))}
    </div>
  );
}

function SiteDetail({ row, cluster, onOpenStep, onGo, onClose }) {
  const [strategy, setStrategy] = useState({ loading: true, data: null, error: null });
  const [deep, setDeep] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setStrategy({ loading: true, data: null, error: null });
    setDeep(false);
    if (!row || !row.strategyVersion) { setStrategy({ loading: false, data: null, error: null }); return undefined; }
    unwrap(api.foundation.strategy(row.site_id)).then((d) => { if (!cancelled) setStrategy({ loading: false, data: d, error: null }); })
      .catch((e) => { if (!cancelled) setStrategy({ loading: false, data: null, error: e.message }); });
    return () => { cancelled = true; };
  }, [row && row.site_id, row && row.strategyVersion]);
  if (!row) return null;
  const dir = row.direction || {};
  const body = strategy.data && strategy.data.active && strategy.data.active.body;
  const directions = Array.isArray(body && body.directions) ? body.directions : [];
  const cov = row.life ? row.keywords : {};
  return (
    <div className="card stack pw-detail" data-pw-site-detail={row.domain}>
      <div className="row between wrap">
        <div><h2 className="prepare-section-title">{row.domain}</h2><span className="muted small">{cluster ? `Cụm ${cluster.name}` : 'Chưa gán cụm ngành'} · website #{row.site_id}</span></div>
        <div className="row"><button type="button" onClick={() => setDeep((v) => !v)} data-pw-deep="1">{deep ? 'Ẩn bảng điều khiển website' : 'Bảng điều khiển website'}</button><button type="button" onClick={onClose}>Đóng</button></div>
      </div>
      <div className="pw-detail-grid">
        <section className="stack" data-pw-detail-direction="1">
          <div className="row between"><b>2 · Định hướng website</b><Cell cell={row.cells['website-strategy']} onClick={() => onOpenStep('website-strategy', row.site_id)} /></div>
          <div className="pw-quote">{dir.direction || dir.direction_draft || <span className="muted">Chưa có câu định hướng.</span>}{!dir.direction && dir.direction_draft && <div className="muted small">Bản nháp, chưa xác nhận</div>}</div>
          {dir.direction_confirmed_at && <span className="muted small">Xác nhận {String(dir.direction_confirmed_at).slice(0, 10)}</span>}
          <Criteria items={dir.criteria} />
        </section>
        <section className="stack" data-pw-detail-strategy="1">
          <div className="row between"><b>3 · Master Strategy</b><Cell cell={row.cells['master-strategy']} onClick={() => onOpenStep('master-strategy', row.site_id)} /></div>
          <span className="small">{row.cells['master-strategy'].detail}</span>
          {strategy.loading && <span className="muted small">Đang đọc Strategy…</span>}
          {strategy.error && <span className="muted small">Không đọc được Strategy: {strategy.error}</span>}
          {directions.length > 0 && <div className="prepare-tags">{directions.map((d) => <span key={d.id || d.name}>{d.name || d.title || d.id}</span>)}</div>}
          {!strategy.loading && !directions.length && !strategy.error && <span className="muted small">Chưa có chủ đề chiến lược hiệu lực.</span>}
        </section>
        <section className="stack" data-pw-detail-foundation="1">
          <div className="row between"><b>4 · Keyword Foundation</b><Cell cell={row.cells.foundation} onClick={() => onOpenStep('foundation', row.site_id)} /></div>
          <div className="pw-mini-kpis">
            <div><strong>{fmt(cov.total)}</strong><span>Keyword</span></div>
            <div><strong>{fmt(cov.evaluated)}</strong><span>Đã đánh giá</span></div>
            <div><strong>{fmt(cov.applied)}</strong><span>Đã Apply</span></div>
          </div>
          {cov.total ? <div className="pw-track big"><i style={{ width: `${pct(cov.applied || 0, cov.total)}%` }} /></div> : null}
          <span className="muted small">{row.cells.foundation.detail}</span>
        </section>
      </div>
      <div className="row wrap small muted">Kết quả dùng chung của cụm: Industry Context <b>{STATE_LABELS[row.cells.industry.state]}</b> · Market Research <b>{STATE_LABELS[row.cells['market-research'].state]}</b></div>
      {deep && <PrepareOverview siteId={row.site_id} life={row.life || deriveLifecycle(null)} onOpenStep={(id) => onOpenStep(id, row.site_id)} onGo={onGo} />}
    </div>
  );
}

export function OwnerWorkspace({ sites, onOpenStep, onGo }) {
  const [state, setState] = useState({ loading: true, raw: null, error: null });
  const [detail, setDetail] = useState(null);
  const gen = useRef(0);
  const siteKey = (sites || []).map((s) => s.id).join(',');
  const load = useCallback(async (fresh = false) => {
    const g = ++gen.current;
    setState((cur) => ({ ...cur, loading: true, error: null }));
    try {
      const raw = await unwrap(api.prepare.workspace((sites || []).map((s) => ({ id: s.id, label: s.label })), { fresh }));
      if (g === gen.current) setState({ loading: false, raw, error: null });
    } catch (e) {
      if (g === gen.current) setState((cur) => ({ loading: false, raw: cur.raw, error: e.message }));
    }
  }, [siteKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  useEffect(() => api.onEvent((ev) => {
    if ((ev.type === 'marketResearch.progress' && ev.step === null) || (ev.type === 'industry.progress' && ev.phase === 'done') || ev.type === 'industry.directions_saved') load();
  }), [load]);

  const ws = useMemo(() => (state.raw ? buildWorkspace(state.raw, deriveLifecycle) : null), [state.raw]);
  const next = ws ? nextAction(ws) : null;
  const detailRow = ws && detail != null ? ws.rows.find((r) => r.site_id === detail) : null;
  const detailCluster = detailRow && ws.clusters.find((c) => c.key === detailRow.industry_key);

  if (!ws) return <div className="card skeleton" data-pw-loading="1">{state.error ? `Không tải được Prepare: ${state.error}` : 'Đang tổng hợp Prepare cho toàn bộ website…'}</div>;
  const o = ws.owner;
  return (
    <div className="stack pw" data-prepare-owner="1">
      <div className="card stack">
        <div className="row between wrap">
          <div><h2 className="prepare-section-title">Tổng quan Owner</h2><span className="muted small">{o.sites} website trong phạm vi kết nối · không phụ thuộc bộ chọn website · cập nhật {String(ws.generatedAt || '').slice(11, 16)} UTC</span></div>
          <button type="button" disabled={state.loading} onClick={() => load(true)} data-pw-refresh="1">{state.loading ? 'Đang tải…' : 'Làm mới'}</button>
        </div>
        <div className="prepare-kpis pw-kpis" data-pw-owner-kpis="1">
          <div className="prepare-kpi green"><span className="muted small">Website Ready</span><strong>{o.readySites}/{o.sites}</strong><span className="muted small">{o.clusters} cụm ngành{o.unassigned ? ` · ${o.unassigned} chưa gán` : ''}</span></div>
          <div className="prepare-kpi blue"><span className="muted small">Market Research</span><strong>{o.researchApproved}/{o.clusters}</strong><span className="muted small">cụm đã duyệt{o.researchReview ? ` · ${o.researchReview} chờ duyệt` : ''}</span></div>
          <div className="prepare-kpi purple"><span className="muted small">Định hướng</span><strong>{o.directionConfirmed}/{o.sites}</strong><span className="muted small">website đã xác nhận</span></div>
          <div className="prepare-kpi violet"><span className="muted small">Master Strategy</span><strong>{o.strategyConfirmed}/{o.sites}</strong><span className="muted small">website có Strategy hiệu lực</span></div>
          <div className="prepare-kpi amber"><span className="muted small">Keyword đã Apply</span><strong>{fmt(o.keywordsApplied)}</strong><span className="muted small">trên {fmt(o.keywordsTotal)} keyword</span></div>
        </div>
        {next && <div className="row between wrap pw-next" data-pw-next={next.step}><span><b>Việc tiếp theo:</b> {next.label}</span><button className="primary" type="button" onClick={() => onOpenStep(next.step, next.siteId)}>Mở →</button></div>}
        {(ws.errors.industry || ws.errors.research || o.unavailable > 0) && <div className="banner warn small" data-pw-partial="1">Một phần dữ liệu không đọc được{ws.errors.industry ? ` · Industry: ${ws.errors.industry.message}` : ''}{ws.errors.research ? ` · Market Research: ${ws.errors.research.message}` : ''}{o.unavailable ? ` · ${o.unavailable} website không trả trạng thái` : ''}. Ô "KHÔNG ĐỌC ĐƯỢC" không phải là khóa.</div>}
        <div className="row wrap small muted pw-legend"><ScopeTag scope="cluster" /> kết quả của cả cụm, một lần cho mọi website · <ScopeTag scope="site" /> kết quả riêng từng website · bấm vào ô để mở bước tương ứng.</div>
      </div>

      {ws.clusters.map((c) => (
        <section key={c.key} className="card stack pw-cluster" data-pw-cluster={c.key}>
          <div className="row between wrap">
            <div><h2 className="prepare-section-title">{c.name}</h2><span className="muted small">Cụm ngành · {c.sites.length} website{c.hiddenSiteIds.length ? ` (+${c.hiddenSiteIds.length} ngoài phạm vi kết nối)` : ''} · {c.readySites}/{c.sites.length} Ready</span></div>
            <div className="pw-ring" style={{ '--p': c.readiness }} data-pw-readiness={c.readiness}><span>{c.readiness}%</span></div>
          </div>
          <div className="pw-cluster-grid">
            <IndustryCard cluster={c} onOpen={() => onOpenStep('industry', c.sites[0] && c.sites[0].site_id)} />
            <ResearchCard cluster={c} gateMode={ws.gateMode} onOpen={() => onOpenStep('market-research', c.sites[0] && c.sites[0].site_id)} />
            <div className="card stack"><b>Tiến độ theo bước</b><span className="muted small">Số website PASS trên tổng website của cụm.</span><StepBars cluster={c} /></div>
          </div>
          <Matrix cluster={c} onOpenStep={onOpenStep} onDetail={setDetail} selected={detail} />
          {detailRow && detailRow.industry_key === c.key && <SiteDetail row={detailRow} cluster={detailCluster} onOpenStep={onOpenStep} onGo={onGo} onClose={() => setDetail(null)} />}
        </section>
      ))}

      {ws.unassigned.length > 0 && (
        <section className="card stack pw-cluster" data-pw-unassigned={ws.unassigned.length}>
          <div><h2 className="prepare-section-title">Website chưa gán cụm ngành</h2><span className="muted small">Cần gán Industry Context trước khi dùng kết quả chung của cụm. Kết quả riêng của website (nếu có) vẫn được giữ.</span></div>
          <table className="dt"><thead><tr><th>Website</th><th>Tình trạng</th><th>Master Strategy</th><th>Keyword Foundation</th><th /></tr></thead><tbody>
            {ws.unassigned.map((row) => (
              <tr key={row.site_id} data-pw-unassigned-site={row.domain}>
                <td><button type="button" className="linklike" onClick={() => setDetail(row.site_id)}><b>{row.domain}</b></button></td>
                <td className="small">{row.cells.industry.detail}</td>
                <td><Cell cell={row.cells['master-strategy']} onClick={() => onOpenStep('master-strategy', row.site_id)} /></td>
                <td><Cell cell={row.cells.foundation} onClick={() => onOpenStep('foundation', row.site_id)} /></td>
                <td><button type="button" onClick={() => onOpenStep('industry', row.site_id)}>Gán cụm</button></td>
              </tr>
            ))}
          </tbody></table>
          {detailRow && !detailRow.industry_key && <SiteDetail row={detailRow} cluster={null} onOpenStep={onOpenStep} onGo={onGo} onClose={() => setDetail(null)} />}
        </section>
      )}
      {!ws.clusters.length && !ws.unassigned.length && <div className="card muted">Kết nối chưa có website nào.</div>}
    </div>
  );
}
