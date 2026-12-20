import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, unwrap } from '../../api';
import { deriveLifecycle } from '../../lifecycle';
import { buildWorkspace, nextAction } from './workspaceModel.mjs';
import { ASSET_GROUPS, MODULES, assetLines, strategyAsset, keywordAsset } from './assetModel.mjs';
import './workspace.css';

/**
 * Prepare · Overview.
 * Every website the connection can access, grouped by industry cluster, independent of the global website selector.
 * Modules are shown in their three groups (foundation, recurring decisions, accumulated assets). Each cell says what
 * is in effect and what waits for the Owner, using the same asset definitions as the module details (assetModel.mjs).
 * Read only: every action opens the module, whose own approvals stay in charge.
 */

const fmt = (v) => (v == null ? '—' : Number(v).toLocaleString('vi-VN'));

/** One module for one website or cluster: effective first, then what waits; click opens the module. */
function AssetCell({ asset, onClick, testId }) {
  const l = assetLines(asset);
  return (
    <button type="button" className={`pw-asset pw-asset-${l.tone}`} onClick={onClick} data-pw-asset={testId} data-pw-asset-tone={l.tone} title="Mở phân hệ">
      <span className="pw-asset-main">{l.main}</span>
      {l.sub && <span className="pw-asset-sub">{l.sub}</span>}
    </button>
  );
}

function Kpi({ label, value, sub, testId }) {
  return (
    <div className="pw-kpi" data-pw-kpi={testId}>
      <span className="muted small">{label}</span>
      <strong>{value}</strong>
      {sub && <span className="muted small">{sub}</span>}
    </div>
  );
}

function SharedCard({ title, asset, scopeNote, onOpen, testId, children = null }) {
  const l = assetLines(asset);
  return (
    <div className="card stack pw-shared" data-pw-shared={testId}>
      <div className="row between"><b>{title}</b><span className="pw-scope pw-scope-cluster">Dùng chung · cụm</span></div>
      <span className="muted small">{scopeNote}</span>
      <div className={`pw-asset-line pw-asset-${l.tone}`}><span className="pw-asset-main">{l.main}</span>{l.sub && <span className="pw-asset-sub">{l.sub}</span>}</div>
      {children}
      {asset && asset.next && <div><button type="button" onClick={onOpen} data-pw-open={testId}>{asset.next}</button></div>}
    </div>
  );
}

function IndustryStats({ summary }) {
  const cat = (summary && summary.skill_catalog) || {};
  if (!summary || summary.available === false) return null;
  return (
    <details className="small" data-pw-industry-details="1">
      <summary className="muted">Chi tiết kỹ thuật</summary>
      <div className="muted">{fmt(cat.node_count)} nhóm kỹ năng · {fmt(cat.topic_count)} chủ đề · {fmt(cat.idea_count)} ý tưởng{cat.revision ? ` · bản ${cat.revision}` : ''}{cat.activated_at ? ` · kích hoạt ${String(cat.activated_at).slice(0, 10)}` : ''}</div>
    </details>
  );
}

function Matrix({ cluster, onOpenStep, onDetail, selected }) {
  return (
    <div className="pw-matrix-wrap">
      <table className="dt pw-matrix" data-pw-matrix={cluster.key}>
        <thead>
          <tr className="pw-group-row">
            <th />
            <th>{ASSET_GROUPS[1].label}</th>
            <th colSpan={2}>{ASSET_GROUPS[2].label}</th>
            <th />
          </tr>
          <tr>
            <th>Website</th>
            <th>{MODULES['website-strategy'].label}</th>
            <th>{MODULES['master-strategy'].label}</th>
            <th>{MODULES.foundation.label}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {cluster.sites.map((row) => (
            <tr key={row.site_id} className={selected === row.site_id ? 'on' : ''} data-pw-site={row.domain}>
              <td><button type="button" className="linklike" onClick={() => onDetail(row.site_id)}><b>{row.domain}</b></button>{row.growth && <div className="muted small">Đã mở tăng trưởng</div>}</td>
              {['website-strategy', 'master-strategy', 'foundation'].map((id) => <td key={id}><AssetCell asset={row.assets[id]} onClick={() => onOpenStep(id, row.site_id)} testId={`${row.domain}:${id}`} /></td>)}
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

function SiteDetail({ row, cluster, onOpenStep, onClose }) {
  const [strategy, setStrategy] = useState({ loading: true, data: null, error: null });
  const eff = row && row.assets['master-strategy'] && row.assets['master-strategy'].effective;
  useEffect(() => {
    let cancelled = false;
    setStrategy({ loading: true, data: null, error: null });
    if (!row || !eff) { setStrategy({ loading: false, data: null, error: null }); return undefined; }
    unwrap(api.foundation.strategy(row.site_id)).then((d) => { if (!cancelled) setStrategy({ loading: false, data: d, error: null }); })
      .catch((e) => { if (!cancelled) setStrategy({ loading: false, data: null, error: e.message }); });
    return () => { cancelled = true; };
  }, [row && row.site_id, eff && eff.version]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!row) return null;
  const dir = row.direction || {};
  const body = strategy.data && strategy.data.active && strategy.data.active.body;
  const directions = Array.isArray(body && body.directions) ? body.directions : [];
  const kw = (row.assets.foundation && row.assets.foundation.inventory) || {};
  return (
    <div className="card stack pw-detail" data-pw-site-detail={row.domain}>
      <div className="row between wrap">
        <div><h2 className="prepare-section-title">{row.domain}</h2><span className="muted small">{cluster ? `Cụm ${cluster.name}` : 'Chưa gán cụm ngành'}</span></div>
        <button type="button" onClick={onClose}>Đóng</button>
      </div>
      <div className="pw-detail-grid">
        <section className="stack" data-pw-detail-direction="1">
          <b>Website Direction</b>
          <AssetCell asset={row.assets['website-strategy']} onClick={() => onOpenStep('website-strategy', row.site_id)} testId={`detail:${row.domain}:website-strategy`} />
          <div className="pw-quote">{dir.direction || dir.direction_draft || <span className="muted">Chưa có câu định hướng.</span>}{!dir.direction && dir.direction_draft && <div className="muted small">Bản nháp, chưa xác nhận</div>}</div>
          <Criteria items={dir.criteria} />
        </section>
        <section className="stack" data-pw-detail-strategy="1">
          <b>Master Strategy</b>
          <AssetCell asset={row.assets['master-strategy']} onClick={() => onOpenStep('master-strategy', row.site_id)} testId={`detail:${row.domain}:master-strategy`} />
          {strategy.loading && <span className="muted small">Đang đọc chủ đề…</span>}
          {strategy.error && <span className="muted small">Không đọc được chủ đề: {strategy.error}</span>}
          {directions.length > 0 && <div className="prepare-tags">{directions.map((d) => <span key={d.id || d.name}>{d.name || d.title || d.id}</span>)}</div>}
          {!strategy.loading && !eff && <span className="muted small">Website này chưa có chiến lược đang dùng.</span>}
        </section>
        <section className="stack" data-pw-detail-foundation="1">
          <b>Keyword Foundation</b>
          <AssetCell asset={row.assets.foundation} onClick={() => onOpenStep('foundation', row.site_id)} testId={`detail:${row.domain}:foundation`} />
          <div className="pw-mini-kpis">
            <div><strong>{fmt(kw.total)}</strong><span>Keyword</span></div>
            <div><strong>{fmt(kw.proposed)}</strong><span>Chờ duyệt</span></div>
            <div><strong>{fmt(kw.applied)}</strong><span>Đã áp dụng</span></div>
          </div>
        </section>
      </div>
    </div>
  );
}

/** While the aggregate loads: each website's state as it arrives (progress, never a lock). */
function Progress({ sites, arrived, error }) {
  return (
    <div className="card stack" data-pw-loading="1">
      <b>{error ? `Không tải được Prepare: ${error}` : 'Đang tổng hợp Prepare cho toàn bộ website…'}</b>
      <div className="stack small" data-pw-progress={Object.keys(arrived).length}>
        {(sites || []).map((s) => {
          const a = arrived[s.id];
          const st = a && a.status;
          const strat = st ? assetLines(strategyAsset(st)) : null;
          const kw = st ? assetLines(keywordAsset(st)) : null;
          return (
            <div key={s.id} className="row wrap" data-pw-progress-site={s.label}>
              <b>{s.label}</b>
              {!a && <span className="muted">đang đọc…</span>}
              {a && a.error && <span className="se-err-text">không đọc được: {a.error.message}</span>}
              {st && <span className="muted">Master Strategy: {strat.main} · Keyword: {kw.main}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function OwnerWorkspace({ sites, onOpenStep }) {
  const [state, setState] = useState({ loading: true, raw: null, error: null });
  const [arrived, setArrived] = useState({});
  const [detail, setDetail] = useState(null);
  const gen = useRef(0);
  const siteKey = (sites || []).map((s) => s.id).join(',');
  const load = useCallback(async (fresh = false) => {
    const g = ++gen.current;
    setState((cur) => ({ ...cur, loading: true, error: null }));
    setArrived({});
    try {
      const raw = await unwrap(api.prepare.workspace((sites || []).map((s) => ({ id: s.id, label: s.label })), { fresh }));
      if (g === gen.current) setState({ loading: false, raw, error: null });
    } catch (e) {
      if (g === gen.current) setState((cur) => ({ loading: false, raw: cur.raw, error: e.message }));
    }
  }, [siteKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  useEffect(() => api.onEvent((ev) => {
    if (ev.type === 'prepare.workspaceSite' && ev.row) { setArrived((cur) => ({ ...cur, [ev.row.site_id]: ev.row })); return; }
    if ((ev.type === 'marketResearch.progress' && ev.step === null) || (ev.type === 'industry.progress' && ev.phase === 'done') || ev.type === 'industry.directions_saved') load();
  }), [load]);

  const ws = useMemo(() => (state.raw ? buildWorkspace(state.raw, deriveLifecycle) : null), [state.raw]);
  const next = ws ? nextAction(ws) : null;
  const detailRow = ws && detail != null ? ws.rows.find((r) => r.site_id === detail) : null;
  const detailCluster = detailRow && ws.clusters.find((c) => c.key === detailRow.industry_key);

  if (!ws) return <Progress sites={sites} arrived={arrived} error={state.error} />;
  const o = ws.owner;
  const industryEffective = ws.clusters.filter((c) => c.assets.industry && c.assets.industry.effective).length;
  return (
    <div className="stack pw" data-prepare-owner="1">
      <div className="card stack">
        <div className="row between wrap">
          <div><h2 className="prepare-section-title">Tổng quan</h2><span className="muted small">{o.sites} website trong phạm vi kết nối · {o.clusters} cụm ngành{o.unassigned ? ` · ${o.unassigned} chưa gán cụm` : ''} · cập nhật {String(ws.generatedAt || '').slice(11, 16)} UTC</span></div>
          <button type="button" disabled={state.loading} onClick={() => load(true)} data-pw-refresh="1">{state.loading ? 'Đang tải…' : 'Làm mới'}</button>
        </div>
        <div className="pw-kpi-groups" data-pw-owner-kpis="1">
          {ASSET_GROUPS.map((g) => (
            <div key={g.id} className="pw-kpi-group" data-pw-group={g.id}>
              <div className="pw-group-title"><b>{g.label}</b><span className="muted small">{g.hint}</span></div>
              <div className="pw-kpi-row">
                {g.modules.includes('industry') && <Kpi testId="industry" label="Industry Context" value={`${industryEffective}/${o.clusters} cụm`} sub="đang dùng chung" />}
                {g.modules.includes('market-research') && <Kpi testId="market-research" label="Market Research" value={`${o.researchApproved}/${o.clusters} cụm`} sub={o.researchReview ? `${o.researchReview} cụm có kết quả chờ duyệt` : o.researchLatestClosed ? 'có snapshot đã duyệt · phiên gần nhất chưa được duyệt, vẫn xem được' : 'có snapshot đã duyệt'} />}
                {g.modules.includes('website-strategy') && <Kpi testId="website-strategy" label="Website Direction" value={`${o.directionEffective}/${o.sites} website`} sub={`đã xác nhận${o.directionPending ? ` · ${o.directionPending} có bản nháp` : ''}`} />}
                {g.modules.includes('master-strategy') && <Kpi testId="master-strategy" label="Master Strategy" value={`${o.strategyEffective}/${o.sites} website`} sub={`có chiến lược đang dùng${o.strategyPending ? ` · ${o.strategyPending} có bản nháp hoặc đề xuất` : ''}`} />}
                {g.modules.includes('foundation') && <Kpi testId="foundation" label="Keyword Foundation" value={`${o.keywordEffective}/${o.sites} website`} sub={`có keyword đã áp dụng (${fmt(o.keywordsApplied)})${o.keywordsProposed ? ` · ${fmt(o.keywordsProposed)} đề xuất chờ duyệt` : ''}`} />}
              </div>
            </div>
          ))}
        </div>
        {next && <div className="row between wrap pw-next" data-pw-next={next.step}><span><b>Việc nên xem tiếp:</b> {next.label}</span><button className="primary" type="button" onClick={() => onOpenStep(next.step, next.siteId)}>Mở</button></div>}
        {(ws.errors.industry || ws.errors.research || o.unavailable > 0) && <div className="banner warn small" data-pw-partial="1">Một phần dữ liệu không đọc được{ws.errors.industry ? ` · Industry Context: ${ws.errors.industry.message}` : ''}{ws.errors.research ? ` · Market Research: ${ws.errors.research.message}` : ''}{o.unavailable ? ` · ${o.unavailable} website không trả trạng thái` : ''}. Ô "Không đọc được" là lỗi tải, không phải là khóa.</div>}
      </div>

      {ws.clusters.map((c) => (
        <section key={c.key} className="card stack pw-cluster" data-pw-cluster={c.key}>
          <div><h2 className="prepare-section-title">{c.name}</h2><span className="muted small">Cụm ngành · {c.sites.length} website{c.hiddenSiteIds.length ? ` (+${c.hiddenSiteIds.length} ngoài phạm vi kết nối)` : ''}</span></div>
          <div className="pw-cluster-grid two">
            <SharedCard title="Industry Context" testId="industry" asset={c.assets.industry} scopeNote={`${ASSET_GROUPS[0].label} · kho kiến thức dùng chung cho ${c.sites.length} website.`} onOpen={() => onOpenStep('industry', c.sites[0] && c.sites[0].site_id)}>
              <IndustryStats summary={c.summary} />
            </SharedCard>
            <SharedCard title="Market Research" testId="market-research" asset={c.assets['market-research']} scopeNote={`${ASSET_GROUPS[1].label} · nghiên cứu của cả cụm, làm mới định kỳ.`} onOpen={() => onOpenStep('market-research', c.sites[0] && c.sites[0].site_id)} />
          </div>
          <Matrix cluster={c} onOpenStep={onOpenStep} onDetail={setDetail} selected={detail} />
          {detailRow && detailRow.industry_key === c.key && <SiteDetail row={detailRow} cluster={detailCluster} onOpenStep={onOpenStep} onClose={() => setDetail(null)} />}
        </section>
      ))}

      {ws.unassigned.length > 0 && (
        <section className="card stack pw-cluster" data-pw-unassigned={ws.unassigned.length}>
          <div><h2 className="prepare-section-title">Website chưa gán cụm ngành</h2><span className="muted small">Gán Industry Context để dùng kết quả chung của cụm. Kết quả riêng của website (nếu có) vẫn được giữ.</span></div>
          <table className="dt"><thead><tr><th>Website</th><th>Tình trạng</th><th>Master Strategy</th><th>Keyword Foundation</th><th /></tr></thead><tbody>
            {ws.unassigned.map((row) => (
              <tr key={row.site_id} data-pw-unassigned-site={row.domain}>
                <td><button type="button" className="linklike" onClick={() => setDetail(row.site_id)}><b>{row.domain}</b></button></td>
                <td className="small">{row.cells.industry.detail}</td>
                <td><AssetCell asset={row.assets['master-strategy']} onClick={() => onOpenStep('master-strategy', row.site_id)} testId={`${row.domain}:master-strategy`} /></td>
                <td><AssetCell asset={row.assets.foundation} onClick={() => onOpenStep('foundation', row.site_id)} testId={`${row.domain}:foundation`} /></td>
                <td><button type="button" onClick={() => onOpenStep('industry', row.site_id)}>Gán cụm</button></td>
              </tr>
            ))}
          </tbody></table>
          {detailRow && !detailRow.industry_key && <SiteDetail row={detailRow} cluster={null} onOpenStep={onOpenStep} onClose={() => setDetail(null)} />}
        </section>
      )}
      {!ws.clusters.length && !ws.unassigned.length && <div className="card muted">Kết nối chưa có website nào.</div>}
    </div>
  );
}
