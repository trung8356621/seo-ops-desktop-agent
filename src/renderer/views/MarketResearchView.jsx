import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api, unwrap } from '../api';
import { ReviewViews } from './market-research/ReviewViews';
import { AuditQueue, ExternalContext, useAudit, useContexts } from './market-research/ReviewTools';
import { QuickAudit, ToolPanel, toolActions, useTools } from './market-research/ToolReadiness';
import { researchAsset } from './prepare/assetModel.mjs';
import { sessionState, withCurrentSummaries } from './prepare/v2/model.mjs';
import { researchPresence } from './market-research/presence.mjs';

/**
 * Prepare · Market Research (cluster level, refreshed periodically).
 * One click starts research; Desktop discovers skills, capabilities and imported datasets dynamically, runs the
 * agent and shows progress. The Owner reviews findings, sources and missing evidence, approves the version shown once,
 * requests changes, refreshes, compares versions and exports. Approved snapshots feed Direction and Strategy.
 */

const CLAIM = {
  verified_fact: { label: 'Dữ kiện đã kiểm chứng', tone: 'mr-c-fact' },
  inference: { label: 'Nhận định', tone: 'mr-c-inf' },
  assumption: { label: 'Giả định', tone: 'mr-c-asm' },
  missing_evidence: { label: 'Thiếu bằng chứng', tone: 'mr-c-miss' },
};
const CAP_STATUS = {
  verified: ['Đã kiểm chứng', 'se-ok'], available: ['Có dữ liệu', 'se-ok'], server: ['Backend kiểm tra', ''], needs_probe: ['Cần gọi thử', 'se-warn'],
  untested: ['Chưa kiểm chứng', 'se-warn'], unavailable: ['Không có', 'se-err'], declared: ['Đã khai báo', 'se-warn'], unverified: ['Chưa kiểm chứng', 'se-warn'], failed: ['Lỗi', 'se-err'],
};
const SESSION_STATUS = { awaiting_agent: 'Chờ agent', researching: 'Agent đang nghiên cứu', review: 'Chờ Owner duyệt', approved: 'Đã duyệt', rejected: 'Đã từ chối', cancelled: 'Đã hủy' };
const STEP_STATUS = { pending: '○', running: '◔', retry: '↻', done: '✓', skipped: '–', failed: '✕', cancelled: '✕' };
const SECTION_LABEL = { market_demand: 'Nhu cầu thị trường', customer_segments: 'Phân khúc khách hàng', search_intent: 'Ý định tìm kiếm', competitors: 'Đối thủ cạnh tranh', products_pricing: 'Sản phẩm & giá', opportunities: 'Cơ hội', seasonality: 'Tính mùa vụ', market_trends: 'Xu hướng thị trường', content_gaps: 'Khoảng trống nội dung', business_implications: 'Hàm ý kinh doanh' };
const tokenTotal = (t) => (t ? (t.total ?? ((Number(t.input) || 0) + (Number(t.output) || 0))) : null);
const BASIS = { external: 'Nguồn ngoài', internal: 'Dữ liệu nội bộ', mixed: 'Ngoài + nội bộ', findings: 'Từ phát hiện khác', none: 'Không nguồn' };

function Badge({ children, tone = '' }) { return <span className={`se-badge ${tone}`}>{children}</span>; }
function Err({ error }) { return error ? <div className="banner err small" data-mr-error="1">{error}</div> : null; }

// Market Research is decided per cluster (Owner × Industry Context). `siteId` is only a hint; without it the view
// resolves the Owner's cluster itself and offers a cluster picker when there are several. Loading failures are never
// shown as "no research".
export function MarketResearchView({ siteId = null, clusterKey: clusterKeyProp = null, siteLabel, onGo, onChanged, provider = '', providers = [] }) {
  // null = not chosen yet: a stored result opens on the review tab (readable without reopening anything).
  const [tab, setTabState] = useState(null);
  const setTab = setTabState;
  const [ov, setOv] = useState(null);
  const [clusterKey, setClusterKey] = useState(clusterKeyProp);
  const [loadError, setLoadError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [session, setSession] = useState(null);
  const [run, setRun] = useState(null);
  const [runs, setRuns] = useState([]);
  const [opts, setOpts] = useState({ web: true, skill: true, skillId: null, market: 'VN', notes: '', datasetIds: null });
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  // Website-level calls (tools, External Context, start) use the cluster's first website: the research is the cluster's.
  const anchor = ov?.anchor_site_id ?? siteId ?? null;
  const contexts = useContexts(anchor);

  const ref = session?.session?.session_ref || ov?.cluster?.open_session?.session_ref || null;
  // Tool readiness (all tabs) and SERP Quick Audit for the session on screen.
  const tools = useTools(anchor, ref, provider);
  const [qaOpen, setQa] = useState(false);
  const tActs = toolActions({ tools, onGo, setQa });

  const load = useCallback(async () => {
    setError(null); setLoadError(null); setLoading(true);
    try {
      // Discovery describes the global Agent Provider: the one Start / Resume / Audit lại will run on.
      const o = await unwrap(api.marketResearch.overview(siteId ?? null, { providerId: provider || null, clusterKey: clusterKey || null }));
      setOv(o);
      if (onChanged) onChanged(o);
      if (o.run) setRun(o.run);
      // The session on screen: the open one, else the latest closed one (approved / rejected / cancelled research
      // stays readable with all its findings; it is never presented as "no research").
      const shown = o.cluster?.open_session?.session_ref || o.cluster?.latest_session?.session_ref || null;
      if (shown) {
        setSession(await unwrap(api.marketResearch.session(shown)));
        setRuns(await unwrap(api.marketResearch.runs(shown)).catch(() => []));
      } else setSession(null);
      setOpts((cur) => cur.datasetIds ? cur : { ...cur, datasetIds: (o.discovery?.datasets || []).filter((d) => d.selected).map((d) => d.id), skillId: o.discovery?.skills?.selected?.id || null });
    } catch (e) { setLoadError(e.message || String(e)); } finally { setLoading(false); }
  }, [siteId, clusterKey, onChanged, provider]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => api.onEvent((ev) => {
    if (ev.type !== 'marketResearch.progress') return;
    setRun({ ...ev.run, running: ev.step !== null });
    if (ev.step === null) {
      unwrap(api.marketResearch.session(ev.sessionRef)).then(setSession).catch(() => {});
      unwrap(api.marketResearch.runs(ev.sessionRef)).then(setRuns).catch(() => {});
      load();
    }
  }), [load]);

  const act = async (name, fn, okText = null) => {
    setBusy(name); setError(null); setNotice(null);
    try { const r = await fn(); if (okText) setNotice(okText); return r; } catch (e) { setError(e.message); return null; } finally { setBusy(null); }
  };

  const start = (refresh) => act('start', async () => {
    const r = await unwrap(api.marketResearch.start(anchor, { ...opts, refresh, providerId: provider || null, industryName: ov?.cluster?.name || undefined }));
    setSession(r);
    setRun({ id: r.run_id, status: 'running', running: true, steps: ov.steps.map((s) => ({ ...s, status: 'pending' })) });
  });
  const resume = () => act('resume', async () => { await unwrap(api.marketResearch.resume(ref, anchor, { ...opts, providerId: provider || null, industryName: ov?.cluster?.name || undefined })); setRun((cur) => ({ ...(cur || {}), status: 'running', running: true })); });
  const stop = () => act('stop', () => unwrap(api.marketResearch.stop(ref)), 'Đã gửi lệnh dừng.');

  const presence = researchPresence({ loading: loading && !ov, error: !ov ? loadError : null, overview: ov });
  if (presence.state === 'loading') return <div className="card skeleton" data-mr-presence="loading">Đang đọc trạng thái Market Research của cụm…</div>;
  if (presence.state === 'error') return (
    <div className="card" data-mr-presence="error">
      <div className="banner err small" data-mr-load-error="1"><b>Không đọc được Market Research.</b> Đây là lỗi tải dữ liệu, không có nghĩa là cụm chưa có nghiên cứu — kết quả đã lưu trên SEO-OPS không bị ảnh hưởng. <span className="muted">({presence.message})</span></div>
      <button type="button" onClick={load} disabled={loading} data-mr-act="retry">{loading ? 'Đang thử lại…' : 'Thử lại'}</button>
    </div>
  );

  const cluster = ov?.cluster;
  const status = session?.session?.status || cluster?.open_session?.status || null;
  const running = !!run?.running;
  const current = cluster?.current_snapshot || null;
  const canStart = cluster && !cluster.open_session && !running;
  const canResume = ref && ['awaiting_agent', 'researching'].includes(status) && !running;
  // Start / Resume run only on the selected Agent Provider; Desktop never switches to another one.
  const dp = ov?.discovery?.provider;
  const asset = researchAsset(cluster, ov?.notices);
  if (tab === null) {
    // Stored results (open, approved, rejected) open on the review tab; otherwise the research tab.
    if (session?.result && !running) setTab('review');
    else if (ov && !loading) setTab(session?.result ? 'review' : 'research');
  }
  const runBlocked = !provider ? 'Chưa chọn Agent Provider. Chọn provider ở thanh trên cùng để bắt đầu nghiên cứu.'
    : dp && dp.id === provider && dp.supported === false ? dp.message : dp && dp.id !== provider ? 'Đang đọc Agent Provider đã chọn…' : null;

  return (
    <div className="stack mr" data-mr-view="1" data-mr-presence={presence.state} data-mr-cluster={cluster?.industry_context_key || ''}>
      <div className="card">
        <div className="se-head">
          <div>
            <h2 className="prepare-section-title">Market Research</h2>
            <div className="muted small">Nghiên cứu có bằng chứng của {cluster ? `cụm "${cluster.name}" (${cluster.sites.length} website)` : siteLabel}. Bản đã duyệt được dùng cho Website Direction và Master Strategy; nghiên cứu mới chỉ gợi ý xem lại, không làm mất hiệu lực quyết định đã có.</div>
          </div>
          <span className="muted small" data-mr-gate={ov?.gate_mode || 'advisory'}>{ov?.gate_mode === 'enforce' ? 'Bắt buộc trước bước sau' : 'Khuyến nghị, không chặn bước sau'}</span>
        </div>
        <SessionStatus asset={asset} session={session} status={status} onView={() => setTab('review')} viewing={tab === 'review'} />
        {(ov?.clusters || []).length > 1 && <label className="field mr-narrow" data-mr-cluster-picker="1">Cụm (Industry Context)
          <select value={cluster?.industry_context_key || ''} onChange={(e) => { setClusterKey(e.target.value || null); setSession(null); }}>
            {ov.clusters.map((c) => <option key={c.industry_context_key} value={c.industry_context_key}>{c.name} · {c.sites.length} website</option>)}
          </select></label>}
        {loadError && ov && <div className="banner warn small" data-mr-reload-error="1">Không làm mới được trạng thái ({loadError}). Đang hiển thị dữ liệu đọc lần trước. <button type="button" onClick={load} disabled={loading} data-mr-act="retry">Thử lại</button></div>}
        {presence.state === 'no_cluster' && <div className="banner warn small" data-mr-no-cluster="1">Chưa có cụm website nào gắn Industry Context. Hoàn tất Industry Context trước.</div>}
        {ov?.unbound && <div className="banner warn small" data-mr-unbound="1">Website chưa gắn Industry Context nên chưa có cụm để nghiên cứu.</div>}
        {/* "No approved research" is already the status line above; only other notices (freshness, context change) show here. */}
        {(ov?.notices || []).filter((n) => n.kind !== 'research_missing').map((n) => <div key={n.id || n.kind} className="banner warn small" data-mr-notice-kind={n.kind}>{n.message}</div>)}
        <ToolPanel tools={tools} actions={tActs} sessionRef={ref} qaOpen={qaOpen} setQa={setQa} provider={provider} providers={providers} />
        {qaOpen && ref && <QuickAudit tools={tools} sessionRef={ref} onClose={() => setQa(false)} provider={provider} providers={providers} auditProviders={ov?.discovery?.providers || []} />}
        <div className="tabs">
          {[['review', 'Kết quả & duyệt'], ['research', 'Chạy nghiên cứu'], ['history', 'Lịch sử & xuất']].map(([id, label]) => <button key={id} type="button" className={tab === id ? 'on' : ''} onClick={() => setTab(id)} data-mr-tab={id}>{label}</button>)}
        </div>
        <Err error={error} />
        {notice && <div className="banner ok small" data-mr-notice="1">{notice}</div>}

        {tab === 'research' && (
          <div className="stack">
            <Discovery ov={ov} opts={opts} setOpts={setOpts} disabled={running} />
            {(canStart || canResume) && runBlocked && <div className="banner warn small" data-mr-run-blocked="1">{runBlocked}</div>}
            <div className="row">
              {canStart && <button className="primary" disabled={busy === 'start' || !!runBlocked} onClick={() => start(!!current)} data-mr-act={current ? 'refresh' : 'start'}>{busy === 'start' ? 'Đang bắt đầu…' : current ? 'Làm mới nghiên cứu' : 'Bắt đầu nghiên cứu'}</button>}
              {canResume && <button className="primary" disabled={busy === 'resume' || !!runBlocked} onClick={resume} data-mr-act="resume">Chạy agent cho phiên này</button>}
              {running && <button onClick={stop} disabled={busy === 'stop'} data-mr-act="stop">Dừng</button>}
              {status === 'review' && <button onClick={() => setTab('review')} data-mr-act="open-review">{sessionState(session).editing ? 'Mở bản sửa →' : 'Mở phần duyệt →'}</button>}
              <span className="muted small">Dữ liệu nhập là snapshot, không thay cho API trực tiếp. Không có công cụ nào thì agent ghi "thiếu bằng chứng", không bịa số.</span>
            </div>
            {run && <Progress run={run} runs={runs} />}
            {cluster && anchor != null && <ExternalContext siteId={anchor} clusterSites={cluster.sites || []} contexts={contexts} />}
          </div>
        )}

        {tab === 'review' && (session?.result
          ? <Review session={session} runs={runs} busy={busy} act={act} setSession={setSession} onDone={load} onGo={onGo} clusterSites={ov?.cluster?.sites || []} contexts={contexts} provider={provider} providers={providers} auditProviders={ov?.discovery?.providers || []} tools={tools} toolActs={tActs} />
          : <div className="muted small" data-mr-review-empty={presence.state}>{presence.state === 'empty' ? 'Cụm này chưa có phiên nghiên cứu nào.' : presence.state === 'open' ? `Phiên ${presence.session_ref} chưa có kết quả (${SESSION_STATUS[presence.status] || presence.status}).` : 'Chưa có kết quả để hiển thị.'}</div>)}

        {tab === 'history' && anchor != null && <History siteId={anchor} act={act} busy={busy} onOpen={async (r) => { const s = await act('open', () => unwrap(api.marketResearch.session(r))); if (s) { setSession(s); setRuns(await unwrap(api.marketResearch.runs(r)).catch(() => [])); setTab('review'); } }} />}
      </div>
      {current && tab !== 'research' && <UsedBy current={current} onGo={onGo} />}
    </div>
  );
}

/** One status line for the cluster's research: in effect, waiting, or the last decision, with the way to the findings. */
function SessionStatus({ asset, session, status, onView, viewing }) {
  if (!asset) return null;
  const r = session && session.result;
  const total = r ? Object.values(r.claim_counts || {}).reduce((n, v) => n + Number(v || 0), 0) : null;
  const s = session && session.session;
  const line = [
    asset.effective ? `Đang dùng: ${asset.effective.label}` : 'Chưa có nghiên cứu đã duyệt cho cụm',
    asset.freshness && asset.freshness.tone === 'warn' ? asset.freshness.label : null,
  ].filter(Boolean).join(' · ');
  const shown = s ? `${s.status === 'rejected' ? 'Phiên gần nhất bị từ chối' : s.status === 'cancelled' ? 'Phiên gần nhất đã hủy' : s.status === 'approved' ? 'Phiên gần nhất đã duyệt' : sessionState(session).editing ? 'Bản sửa đang mở, chưa có thay đổi' : SESSION_STATUS[s.status] || s.status}${r && r.research_date ? ` · nghiên cứu ngày ${r.research_date}` : ''}` : (asset.pending ? asset.pending[0].label : null);
  return (
    <div className="mr-status row between wrap" data-mr-status={status || 'none'}>
      <div className="stack" style={{ gap: 2 }}>
        <b data-mr-status-effective={asset.effective ? '1' : '0'}>{line}</b>
        {shown && <span className="small" data-mr-latest={s ? s.status : ''}>{shown}{s && s.status === 'rejected' ? '. Kết quả vẫn đọc được; chưa dùng cho Website Direction hay Master Strategy.' : ''}</span>}
      </div>
      {total != null && !viewing && <button type="button" className="primary" onClick={onView} data-mr-act="view-findings">Xem {total} phát hiện</button>}
    </div>
  );
}

function Discovery({ ov, opts, setOpts, disabled }) {
  const d = ov?.discovery;
  if (!d) return null;
  if (d.error) return <Err error={`Không đọc được kỹ năng/công cụ: ${d.error.message}`} />;
  const toggleDs = (id) => setOpts((o) => ({ ...o, datasetIds: (o.datasetIds || []).includes(id) ? o.datasetIds.filter((x) => x !== id) : [...(o.datasetIds || []), id] }));
  return (
    <div className="grid2 mr-disc" data-mr-discovery="1">
      <div className="stack mr-gap8">
        <h3>Kỹ năng & agent</h3>
        <label className="field">Kỹ năng nghiên cứu
          <select value={opts.skill ? (opts.skillId || '') : ''} disabled={disabled} onChange={(e) => setOpts((o) => ({ ...o, skill: !!e.target.value, skillId: e.target.value || null }))} data-mr-skill="1">
            <option value="">Không dùng kỹ năng</option>
            {d.skills.candidates.map((s) => <option key={s.id} value={s.id}>{s.name} v{s.version} · {s.repository || 'local'}{s.license ? ` · ${s.license}` : ''}</option>)}
          </select>
        </label>
        {!d.skills.candidates.length && <div className="muted small">Chưa có kỹ năng thật nào đang hoạt động. Cài kỹ năng ở Skills & Knowledge.</div>}
        {d.skills.excluded.length > 0 && <div className="muted small" data-mr-excluded="1">Không dùng: {d.skills.excluded.map((s) => `${s.name} (${s.reason})`).join('; ')}</div>}
        <div className="row small" data-mr-run-provider={d.provider.id || ''} data-mr-run-model={d.provider.model || ''}><Badge tone={d.provider.supported === false ? 'se-err' : d.provider.mock ? 'se-warn' : ''}>{d.provider.label}</Badge>{d.provider.selected_by === 'agent_provider' && <span className="muted">theo Agent Provider ·</span>}<span className="muted">Model: {d.provider.model || 'mặc định của provider'} · Ngân sách: {d.budget.maxTurns} lượt, {d.budget.maxToolCalls} lệnh công cụ, {Math.round(d.budget.maxDurationMs / 60000)} phút</span></div>
        <label className="row small mr-check"><input type="checkbox" checked={opts.web} disabled={disabled || !d.provider.web} onChange={(e) => setOpts((o) => ({ ...o, web: e.target.checked }))} data-mr-web="1" /> Cho agent dùng công cụ web chỉ đọc của Desktop (tìm kiếm, đọc trang; không đọc/ghi file, không chạy lệnh)</label>
        <div className="row"><label className="field mr-narrow">Thị trường<input value={opts.market} disabled={disabled} onChange={(e) => setOpts((o) => ({ ...o, market: e.target.value.slice(0, 64) }))} /></label>
          <label className="field mr-grow">Ghi chú cho agent<input value={opts.notes} disabled={disabled} placeholder="Ví dụ: tập trung balo laptop văn phòng" onChange={(e) => setOpts((o) => ({ ...o, notes: e.target.value.slice(0, 2000) }))} data-mr-notes="1" /></label></div>
      </div>
      <div className="stack mr-gap8">
        <h3>Chức năng & dữ liệu</h3>
        <table className="dt" data-mr-capabilities="1"><tbody>
          {d.capabilities.map((c) => <tr key={c.key} data-mr-cap={c.key} data-mr-cap-status={c.status}><td>{c.label}<div className="muted small">{c.detail}</div>{c.fallback_detail && <div className="muted small" data-mr-cap-fallback={c.key}>Dự phòng: {c.fallback_detail}</div>}</td><td><Badge tone={(CAP_STATUS[c.status] || [])[1]}>{(CAP_STATUS[c.status] || [c.status])[0]}</Badge></td></tr>)}
        </tbody></table>
        {d.web_tools && <div className="small" data-mr-web-tools={d.web_tools.last_test ? (d.web_tools.last_test.ok ? 'ok' : 'failed') : 'untested'}>
          <b>Công cụ web của Desktop</b>: {d.web_tools.backends.map((b) => b.name).join(', ') || 'không có dịch vụ tìm kiếm'}
          {d.web_tools.last_test ? <span className="muted"> · kiểm tra thật lúc {new Date(d.web_tools.last_test.checked_at).toLocaleString('vi-VN')}: tìm kiếm {d.web_tools.last_test.search === 'verified' ? 'đạt' : d.web_tools.last_test.search}, đọc trang {d.web_tools.last_test.fetch === 'verified' ? 'đạt' : d.web_tools.last_test.fetch}</span> : <span className="muted"> · sẽ tìm và đọc thử thật trước khi nhận phiên</span>}
        </div>}
        {(d.evidence || []).length > 0 && <div className="small" data-mr-evidence={d.evidence.length}><b>Bằng chứng ngoài đã nhập</b>: {d.evidence.map((e) => `${e.dataset_label} · ${e.rows} nguồn · thu thập ${e.collected_at}`).join('; ')} <span className="muted">(trích dẫn dạng EXT-n, nguồn thủ công có ngày)</span></div>}
        <div data-mr-datasets="1">
          <b className="small">Dataset SEO đã nhập ({d.datasets.length})</b>
          {!d.datasets.length && <div className="muted small">Chưa có. Nhập báo cáo Ahrefs/Semrush/DataForSEO… ở Skills & Knowledge → Dữ liệu.</div>}
          {d.datasets.map((x) => <label key={x.id} className="row small mr-ds mr-check"><input type="checkbox" disabled={disabled || !x.eligible} checked={(opts.datasetIds || []).includes(x.id)} onChange={() => toggleDs(x.id)} />{x.vendor_name} · {x.dataset_label} · {x.domain || (ov?.cluster?.sites || []).find((c) => Number(c.site_id) === Number(x.site_id))?.domain || `website ${x.site_id}`} · {x.rows} dòng · thu thập {x.collected_at}{x.freshness?.label ? ` (${x.freshness.label})` : ''}{!x.eligible && <span className="muted"> — {x.reason}</span>}</label>)}
        </div>
      </div>
    </div>
  );
}

function Progress({ run, runs }) {
  const last = runs && runs[0];
  return (
    <div className="card mr-progress" data-mr-progress={run.status}>
      <div className="row between"><b>Tiến trình {run.id ? `· ${run.id}` : ''}</b><span className="muted small">{run.provider ? `${run.provider.id}${run.provider.mock ? ' (mock)' : ''} · hồ sơ ${run.provider.profile}` : ''}{run.skill ? ` · kỹ năng ${run.skill.id}` : ''}</span></div>
      <ol className="mr-steps">
        {(run.steps || []).map((s) => <li key={s.id} className={`mr-step-${s.status}`} data-mr-step={s.id} data-mr-step-status={s.status}><span>{STEP_STATUS[s.status] || '○'}</span><b>{s.label}</b>{s.detail && <small className="muted">{s.detail}</small>}</li>)}
      </ol>
      <div className="row small muted">
        {run.tool_calls != null && <span>Lệnh công cụ: {run.tool_calls}</span>}
        {run.outcomes && run.outcomes.length > 0 && <span>Outcome: {run.outcomes.join(' → ')}</span>}
        {run.budget && <span data-mr-budget="1">Ngân sách đã dùng: {run.budget.turns} lượt · {run.budget.toolCalls} lệnh công cụ · {tokenTotal(run.budget.tokens) ?? '—'} token · {Math.round((run.budget.elapsedMs || 0) / 1000)} giây{run.budget.exceeded ? ` · VƯỢT ${run.budget.exceeded.limit || ''}` : ''}</span>}
        {run.precheck && <span>Kiểm tra: {run.precheck.ok ? 'hợp lệ' : `${run.precheck.issues} lỗi`} · số chưa truy được nguồn: {run.precheck.untraced}</span>}
      </div>
      {run.error && <div className="banner err small" data-mr-run-error="1">{run.error.message}</div>}
      {last && last.web && last.web.records && last.web.records.length > 0 && !run.running && (
        <details className="small" open><summary>Nguồn web Desktop đã lấy ({last.web.searches} lượt tìm, {last.web.fetches} trang)</summary>
          <table className="dt" data-mr-web-records={last.web.records.length}><thead><tr><th>Ref</th><th>Loại</th><th>Truy vấn / trang</th><th>Lấy lúc</th></tr></thead><tbody>
            {last.web.records.map((r) => <tr key={r.ref} data-mr-web-record={r.ref}><td>{r.ref}</td><td>{r.kind === 'search' ? 'tìm kiếm' : 'đọc trang'}{r.own_site ? ' · website Owner' : ''}</td><td>{r.kind === 'search' ? `"${r.query}" · ${r.results} kết quả` : <>{r.title}<div className="muted small">{r.url}{r.published_at ? ` · đăng ${String(r.published_at).slice(0, 10)}` : ''}</div></>}</td><td>{String(r.retrieved_at).slice(11, 19)}</td></tr>)}
          </tbody></table>
        </details>
      )}
      {last && last.tool_calls && last.tool_calls.length > 0 && !run.running && (
        <details className="small"><summary>Lệnh công cụ của agent ({last.tool_calls.length})</summary>
          <table className="dt" data-mr-tool-calls="1"><thead><tr><th>Công cụ</th><th>Quyền</th><th>Tài nguyên</th><th>Kết quả</th></tr></thead><tbody>
            {last.tool_calls.map((c) => <tr key={c.toolCallId}><td>{c.name || c.title}</td><td>{c.operation || '—'} · {c.allowed ? 'cho phép' : 'từ chối'}</td><td>{c.resource || '—'}</td><td>{c.status}</td></tr>)}
          </tbody></table>
        </details>
      )}
    </div>
  );
}

function Review({ session, runs, busy, act, setSession, onDone, onGo, clusterSites, contexts, provider, providers, auditProviders, tools = null, toolActs = null }) {
  const s = session.session;
  const r = session.result;
  const a = session.actions || {};
  const [ack, setAck] = useState(() => new Set(a.acknowledged_gaps || []));
  const [note, setNote] = useState('');
  const [open, setOpen] = useState(() => new Set(['market_demand']));
  useEffect(() => { setAck(new Set(a.acknowledged_gaps || [])); }, [s.session_ref, s.attempt, a.gaps_hash]);
  const lastRun = (runs || []).find((x) => x.precheck);
  const flagged = useMemo(() => new Map(((lastRun && lastRun.precheck && lastRun.precheck.trace && lastRun.precheck.trace.flagged) || []).map((f) => [f.finding, f.number])), [lastRun]);
  const sourceBy = useMemo(() => new Map((r.sources || []).map((x) => [x.ref, x])), [r]);
  const gaps = session.gaps || [];
  const pending = gaps.filter((g) => !(a.acknowledged_gaps || []).includes(g.id));
  const ackSave = () => act('ack', async () => { const res = await unwrap(api.marketResearch.acknowledgeGaps(s.session_ref, [...ack], a.gaps_hash)); setSession(res); }, 'Đã ghi nhận các mục thiếu bằng chứng.');
  // Single approval (backend approval_mode single_version): one explicit Owner decision on the exact draft version
  // shown (draft_hash) and its unresolved-gap summary. Older backends keep the per-gap acknowledgement.
  const single = a.approval_mode === 'single_version';
  const unresolved = session.unresolved_gaps || { count: gaps.length, by_section: {}, capabilities: [], items: [] };
  const [seen, setSeen] = useState(false);
  useEffect(() => { setSeen(false); }, [s.session_ref, a.draft_hash]);
  const approve = () => act('approve', async () => {
    const res = await unwrap(api.marketResearch.approve(s.session_ref, single ? [] : [...ack], null, single ? a.draft_hash : null));
    setSession(res); onDone();
  }, 'Đã duyệt. Snapshot mới được dùng cho Định hướng website và Master Strategy (chỉ các phát hiện phân tích; khoảng trống bằng chứng được liệt kê riêng).');
  const reload = async () => { const res = await unwrap(api.marketResearch.session(s.session_ref)); setSession(res); };
  const openRevision = () => act('revise', async () => { const res = await unwrap(api.marketResearch.openRevision(session.snapshot.snapshot_ref, note || null)); setSession(res); onDone(); }, 'Đã mở bản nháp mới từ snapshot. Snapshot đã duyệt giữ nguyên.');
  const changes = () => act('changes', async () => { const res = await unwrap(api.marketResearch.requestChanges(s.session_ref, note)); setSession(res); setNote(''); onDone(); }, 'Đã gửi yêu cầu chỉnh sửa. Bấm "Chạy agent cho phiên này" ở tab Nghiên cứu.');
  // Reject is final for this session: two steps and a reason (an accidental one-click reject hid 49 findings once).
  const [confirmReject, setConfirmReject] = useState(false);
  useEffect(() => { setConfirmReject(false); }, [s.session_ref, s.status]);
  const reject = () => act('reject', async () => { const res = await unwrap(api.marketResearch.reject(s.session_ref, note.trim())); setSession(res); setConfirmReject(false); setNote(''); onDone(); }, 'Đã từ chối kết quả. Phiên và toàn bộ phát hiện vẫn được lưu; có thể mở lại để duyệt.');
  const reopen = () => act('reopen', async () => { const res = await unwrap(api.marketResearch.reopen(s.session_ref, note.trim() || null)); setSession(res); setNote(''); onDone(); }, 'Đã mở lại phiên để duyệt. Phát hiện, bản sửa và lịch sử giữ nguyên; không chạy lại agent.');
  const lastReject = [...(session.decisions || [])].reverse().find((d) => d.decision === 'rejected') || null;
  const cancel = () => act('cancel', async () => { const res = await unwrap(api.marketResearch.cancel(s.session_ref, note || null)); setSession(res); onDone(); }, 'Đã hủy phiên.');
  const reviewable = s.status === 'review';
  const editing = sessionState(session).editing;
  const audit = useAudit(s.session_ref);
  const shown = useMemo(() => withCurrentSummaries(session, audit.state), [session, audit.state]);
  // Blocked findings (missing a tool's data) and the actions to configure / import / Quick Audit travel with the review.
  const review = { ...audit, blocked: (tools && tools.blocked) || {}, sufficiency: (tools && tools.sufficiency) || {}, toolActions: toolActs || {}, canApply: !!a.can_apply_audit, onApplied: () => reload().catch(() => {}) };
  const counts = r.claim_counts || {};
  const withdrawn = (session.draft && session.draft.withdrawn_findings) || 0;
  // What one approval passes downstream: analytical findings with their classification; gaps and withdrawn stay out.
  const downstream = `${counts.verified_fact || 0} dữ kiện, ${counts.inference || 0} nhận định, ${counts.assumption || 0} giả định (giữ nguyên phân loại và điều kiện)`;
  const excluded = `${counts.missing_evidence || 0} thiếu bằng chứng${withdrawn ? `, ${withdrawn} đã rút` : ''}`;
  return (
    <div className="stack" data-mr-review={s.status}>
      <div className="row between wrap" data-mr-review-head="1">
        <div className="stack" style={{ gap: 2 }}>
          <div><b>Kết quả nghiên cứu ngày {r.research_date}</b> <span className="muted small">lần {s.attempt} · {s.trigger === 'refresh' ? 'làm mới' : 'nghiên cứu mới'}{s.parent_snapshot_ref ? ' · so với snapshot trước' : ''}</span></div>
          {s.status === 'rejected' && <div className="small" data-mr-rejected="1">Đã từ chối{lastReject ? ` lúc ${String(lastReject.at).slice(0, 16)}` : ''}{lastReject && lastReject.note ? ` — lý do: ${lastReject.note}` : ' — không ghi lý do'}. Phát hiện, bằng chứng và lịch sử được giữ nguyên; kết quả chưa được dùng cho bước sau.</div>}
        </div>
        <div className="row">
          <SessionMenu s={s} a={a} busy={busy} note={note} setNote={setNote} reopen={reopen} cancel={cancel} reload={reload} reviewable={reviewable} />
          <Exports target={s.status === 'approved' && session.snapshot ? { snapshotRef: session.snapshot.snapshot_ref } : { sessionRef: s.session_ref }} act={act} busy={busy} />
        </div>
      </div>
      <div className="row wrap">{Object.entries(counts).map(([k, v]) => <span key={k} className={`se-badge ${CLAIM[k]?.tone || ''}`} data-mr-claim-count={k}>{CLAIM[k]?.label || k}: {v}</span>)}</div>

      <AuditQueue review={review} contexts={contexts} provider={provider} providers={providers} auditProviders={auditProviders} />

      <ReviewViews session={shown} clusterSites={clusterSites} CLAIM={CLAIM} BASIS={BASIS} SECTION_LABEL={SECTION_LABEL} flagged={flagged} sourceBy={sourceBy} open={open}
        toggle={(key) => setOpen((o) => { const n = new Set(o); if (n.has(key)) n.delete(key); else n.add(key); return n; })} review={review} contexts={contexts}
        summary={shown.result.summary} />

      <details className="card small" data-mr-supporting="1">
        <summary><b>Báo cáo bổ sung</b> <span className="muted">kiểm tra số liệu, so sánh phiên, dữ liệu nhập, chức năng đã dùng</span></summary>
        <div className="stack mr-gap8">
          {lastRun && lastRun.precheck && <div className="small" data-mr-trace={lastRun.precheck.trace ? lastRun.precheck.trace.untraced : 0}>Kiểm tra độc lập của Desktop: {lastRun.precheck.trace ? `${lastRun.precheck.trace.checked} số trong phát hiện, ${lastRun.precheck.trace.untraced} số không tìm thấy trong dữ liệu đầu vào hoặc trích dẫn nguồn` : '—'}.{lastRun.provider && lastRun.provider.mock ? ' Kết quả từ agent MOCK (không phải AI thật).' : ''}</div>}
          {session.comparison && <Comparison cmp={session.comparison} />}
          {(session.imports || []).length > 0 && <div className="muted" data-mr-imports="1">Dữ liệu nhập đã gắn: {session.imports.map((i) => `${i.source_ref} ${i.label} (${i.rows_stored}/${i.row_count} dòng, thu thập ${i.collected_at})`).join(' · ')}</div>}
          <div className="muted">Chức năng đã dùng: {(r.capabilities_used || []).join(', ') || '—'} · Còn thiếu: {(r.capabilities_missing || []).join(', ') || '—'}</div>
          <div className="muted">Mã phiên: {s.session_ref}</div>
        </div>
      </details>

      {single && reviewable && <UnresolvedGaps unresolved={unresolved} draft={session.draft} />}
      {!single && gaps.length > 0 && (
        <div className="card mr-gaps" data-mr-gaps={gaps.length}>
          <div className="row between"><b>Thiếu bằng chứng ({gaps.length}) — máy chủ cũ yêu cầu xác nhận trước khi duyệt</b>
            {reviewable && <span className="row"><button type="button" onClick={() => setAck(new Set(gaps.map((g) => g.id)))} data-mr-act="ack-all-select">Chọn tất cả</button><button type="button" disabled={busy === 'ack' || !ack.size} onClick={ackSave} data-mr-act="ack">Xác nhận đã biết</button></span>}</div>
          {gaps.map((g) => <label key={g.id} className="row small mr-check" data-mr-gap={g.id}><input type="checkbox" disabled={!reviewable} checked={ack.has(g.id)} onChange={() => setAck((cur) => { const n = new Set(cur); if (n.has(g.id)) n.delete(g.id); else n.add(g.id); return n; })} />{g.kind === 'capability_missing' ? `Thiếu chức năng: ${g.label}` : `${SECTION_LABEL[g.section] || g.section}: ${g.what || g.statement}`}{(a.acknowledged_gaps || []).includes(g.id) && <Badge tone="se-ok">đã xác nhận</Badge>}</label>)}
        </div>
      )}

      {reviewable && (
        <div className="card stack mr-gap8" data-mr-decision="1">
          <b>Quyết định của Owner</b>
          <div className="small" data-mr-downstream="1">Khi duyệt, chuyển cho Website Direction và Master Strategy: {downstream}. Không dùng làm đầu vào phân tích: {excluded} (vẫn hiển thị trong snapshot). Snapshot đã duyệt không bị sửa về sau.</div>
          <textarea rows={2} placeholder="Ghi chú (bắt buộc khi yêu cầu chỉnh sửa hoặc từ chối)" value={note} onChange={(e) => setNote(e.target.value)} data-mr-note="1" />
          <div className="row wrap">
            {single && <label className="row small mr-check" data-mr-approve-confirm="1"><input type="checkbox" checked={seen} onChange={() => setSeen((v) => !v)} />Tôi duyệt phiên bản này{session.draft ? ` (bản nháp ${session.draft.draft_revision})` : ''}; {unresolved.count} khoảng trống vẫn được ghi lại.</label>}
            {editing && <span className="muted small" data-mr-editing="1">Bản sửa chưa có thay đổi nào nên chưa cần duyệt.</span>}
            <button className="primary" disabled={!a.can_approve || editing || busy === 'approve' || (single ? !seen : pending.some((g) => !ack.has(g.id)))} onClick={approve} data-mr-act="approve">Duyệt phiên bản này</button>
            <button disabled={busy === 'changes' || !note.trim()} onClick={changes} data-mr-act="request-changes">Yêu cầu chỉnh sửa</button>
            {!confirmReject && <button disabled={busy === 'reject'} onClick={() => setConfirmReject(true)} data-mr-act="reject">Từ chối…</button>}
            {!single && pending.some((g) => !ack.has(g.id)) && <span className="muted small">Chọn và xác nhận hết các mục thiếu bằng chứng để duyệt.</span>}
          </div>
          {confirmReject && (
            <div className="banner warn small stack mr-gap8" data-mr-reject-confirm="1">
              <div><b>Từ chối kết quả này?</b> Kết quả sẽ không được dùng cho các bước sau. Phát hiện và lịch sử vẫn được lưu và có thể mở lại. Ghi lý do vào ô ghi chú phía trên.</div>
              <div className="row"><button disabled={busy === 'reject' || !note.trim()} onClick={reject} data-mr-act="reject-confirm">Xác nhận từ chối</button><button type="button" onClick={() => setConfirmReject(false)} data-mr-act="reject-cancel">Không từ chối</button>{!note.trim() && <span className="muted">Cần lý do.</span>}</div>
            </div>
          )}
        </div>
      )}
      {s.status === 'approved' && session.snapshot && <div className="banner ok small" data-mr-approved={session.snapshot.snapshot_ref}>Đã duyệt thành snapshot v{session.snapshot.version}. Snapshot không bị sửa; muốn cập nhật thì mở bản nháp mới. <button type="button" onClick={() => onGo && onGo('website-strategy')}>Mở Website Direction</button>{a.can_open_revision && <button type="button" disabled={busy === 'revise'} onClick={openRevision} data-mr-act="open-revision">Mở bản nháp mới để audit lại</button>}</div>}
    </div>
  );
}

/** Session actions that change the session's state, kept out of the reading flow (explicit, never automatic). */
function SessionMenu({ s, a, busy, note, setNote, reopen, cancel, reload, reviewable }) {
  const canReopen = s.status === 'rejected' && a.can_reopen;
  if (!canReopen && !reviewable && !(s.status === 'rejected' && a.can_reopen === undefined)) return null;
  return (
    <details className="mr-menu" data-mr-session-menu="1">
      <summary className="mini" data-mr-act="session-menu">Thao tác phiên ▾</summary>
      <div className="mr-menu-body stack mr-gap8">
        {canReopen && <>
          <div className="small muted">Mở lại để duyệt: phát hiện, bản sửa và lịch sử giữ nguyên; không chạy lại agent.</div>
          <input placeholder="Ghi chú khi mở lại (tuỳ chọn)" value={note} onChange={(e) => setNote(e.target.value)} data-mr-reopen-note="1" />
          <button type="button" disabled={busy === 'reopen'} onClick={reopen} data-mr-act="reopen">{busy === 'reopen' ? 'Đang mở lại…' : 'Mở lại để duyệt'}</button>
        </>}
        {s.status === 'rejected' && a.can_reopen === false && <div className="muted small">Không thể mở lại từ kết nối này (cần toàn quyền trên cụm).</div>}
        {s.status === 'rejected' && a.can_reopen === undefined && <div className="muted small" data-mr-reopen-unsupported="1">Máy chủ SEO-OPS chưa hỗ trợ mở lại phiên đã từ chối.</div>}
        {reviewable && <button type="button" onClick={() => reload().catch(() => {})} data-mr-act="reload">Tải lại bản nháp</button>}
        {reviewable && <button type="button" disabled={busy === 'cancel'} onClick={cancel} data-mr-act="cancel">Hủy phiên</button>}
      </div>
    </details>
  );
}

/** Unresolved evidence gaps of the current draft: a summary the Owner approves with, not a checklist. */
function UnresolvedGaps({ unresolved, draft }) {
  const bySection = Object.entries(unresolved.by_section || {});
  return (
    <div className="card mr-gaps" data-mr-unresolved={unresolved.count}>
      <div className="row between wrap"><b>Khoảng trống bằng chứng chưa giải quyết: {unresolved.count}</b>
        {draft && <span className="muted small" data-mr-draft-revision={draft.draft_revision}>Bản nháp {draft.draft_revision}{draft.revised_findings ? ` · ${draft.revised_findings} phát hiện đã cập nhật` : ''}{draft.withdrawn_findings ? ` · ${draft.withdrawn_findings} đã rút` : ''}</span>}</div>
      <div className="small muted">Các mục này không được dùng làm đầu vào phân tích cho Định hướng website, Master Strategy và Planning; chúng được lưu riêng trong snapshot. Không cần xác nhận từng mục.</div>
      {bySection.length > 0 && <div className="row wrap small">{bySection.map(([k, v]) => <span key={k} className="se-badge se-bad" data-mr-gap-section={k}>{SECTION_LABEL[k] || k}: {v}</span>)}</div>}
      {(unresolved.capabilities || []).length > 0 && <div className="small">Thiếu chức năng: {unresolved.capabilities.join(', ')}</div>}
      {(unresolved.items || []).length > 0 && (
        <details className="small"><summary>Xem danh sách</summary>
          {unresolved.items.map((g) => <div key={g.id} className="muted" data-mr-gap={g.id}>{g.kind === 'capability_missing' ? `Thiếu chức năng: ${g.label || g.capability}` : `${SECTION_LABEL[g.section] || g.section}: ${g.what || g.statement}`}</div>)}
        </details>
      )}
    </div>
  );
}

function Comparison({ cmp }) {
  return (
    <details className="card small" data-mr-comparison="1" open>
      <summary>So với {cmp.base?.snapshot_ref}: +{cmp.summary?.added || 0} mới · {cmp.summary?.changed || 0} thay đổi · −{cmp.summary?.removed || 0} bỏ</summary>
      <ul>{(cmp.changes || []).slice(0, 40).map((c) => <li key={`${c.section}/${c.key}`}>{c.section}/{c.key}: {c.change === 'added' ? 'mới' : c.change === 'removed' ? 'bỏ' : `đổi ${c.from || ''} → ${c.to || ''}`}</li>)}</ul>
    </details>
  );
}

function Exports({ target, act, busy }) {
  const [files, setFiles] = useState(null);
  const [saved, setSaved] = useState(null);
  return (
    <details className="mr-menu" data-mr-export="1">
      <summary className="mini" data-mr-act="export-menu">Xuất ▾</summary>
      <div className="mr-menu-body stack mr-gap8 small">
        <button disabled={busy === 'preview'} onClick={() => act('preview', async () => setFiles(await unwrap(api.marketResearch.exportPreview(target))))} data-mr-act="export-preview">Xem file xuất</button>
        <button disabled={busy === 'save'} onClick={() => act('save', async () => { const r = await unwrap(api.marketResearch.saveExport(target)); if (!r.canceled) setSaved(r); })} data-mr-act="export-save">Lưu file về máy</button>
        <button disabled={busy === 'drive'} onClick={() => act('drive', async () => { const r = await unwrap(api.marketResearch.exportDrive(target)); setSaved({ drive: r }); })} data-mr-act="export-drive">Xuất lên Google Drive</button>
        {files && <span className="muted" data-mr-export-files="1">{files.drive_folder}: {(files.files || []).map((f) => f.name).join(', ')}</span>}
        {saved && saved.folder && <span className="muted" data-mr-export-saved="1">Đã lưu {saved.files.join(', ')} vào {saved.folder}</span>}
        {saved && saved.drive && <span className="muted" data-mr-export-drive="1">{saved.drive.message || (saved.drive.queued ? 'Đã xếp hàng xuất Drive.' : 'Không xuất được lên Drive.')}</span>}
      </div>
    </details>
  );
}

function History({ siteId, act, busy, onOpen }) {
  const [h, setH] = useState(null);
  const [cmp, setCmp] = useState(null);
  const [herr, setHerr] = useState(null);
  const loadH = useCallback(() => { setHerr(null); unwrap(api.marketResearch.history(siteId)).then(setH).catch((e) => setHerr(e.message || String(e))); }, [siteId]);
  useEffect(() => { loadH(); }, [loadH]);
  if (herr) return <div className="banner err small" data-mr-history-error="1">Không đọc được lịch sử nghiên cứu ({herr}). Lịch sử trên SEO-OPS không bị ảnh hưởng. <button type="button" onClick={loadH} data-mr-act="retry-history">Thử lại</button></div>;
  if (!h) return <div className="muted small">Đang tải lịch sử…</div>;
  return (
    <div className="grid2" data-mr-history="1">
      <div>
        <b>Snapshot đã duyệt ({h.snapshots.length})</b>
        <table className="dt"><tbody>{h.snapshots.map((x) => <tr key={x.snapshot_ref} data-mr-snapshot={x.snapshot_ref}><td>v{x.version}{x.current && <Badge tone="se-ok">đang dùng</Badge>}</td><td>{x.research_date}<div className="muted small">{x.snapshot_ref}</div></td><td>{x.version > 1 && <button disabled={busy === 'cmp'} onClick={() => act('cmp', async () => setCmp(await unwrap(api.marketResearch.compare(x.snapshot_ref))))} data-mr-act="compare">So với bản trước</button>}<Exports target={{ snapshotRef: x.snapshot_ref }} act={act} busy={busy} /></td></tr>)}</tbody></table>
        {cmp && <Comparison cmp={cmp} />}
      </div>
      <div>
        <b>Phiên ({h.sessions.length})</b>
        <table className="dt"><tbody>{h.sessions.map((x) => <tr key={x.session_ref} data-mr-history-session={x.session_ref}><td>{x.session_ref}<div className="muted small">{String(x.created_at).slice(0, 16).replace('T', ' ')} · lần {x.attempt}</div></td><td>{SESSION_STATUS[x.status] || x.status}</td><td><button onClick={() => onOpen(x.session_ref)} data-mr-act="open-session">Xem</button></td></tr>)}</tbody></table>
      </div>
    </div>
  );
}

function UsedBy({ current, onGo }) {
  return (
    <div className="card small" data-mr-used-by="1">
      <b>Đang dùng:</b> snapshot v{current.version} (ngày nghiên cứu {current.research_date}) được gửi kèm phân loại bằng chứng (dữ kiện / nhận định / giả định) cho Website Direction và Master Strategy. Phát hiện thiếu bằng chứng và đã rút không được dùng làm đầu vào phân tích.
      <div className="row"><button type="button" onClick={() => onGo && onGo('website-strategy')} data-mr-go="website-strategy">Website Direction</button><button type="button" onClick={() => onGo && onGo('master-strategy')} data-mr-go="master-strategy">Master Strategy</button></div>
    </div>
  );
}
