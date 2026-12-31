import React, { useEffect, useMemo, useState } from 'react';
import { Readable } from '../../RichText';
import { api, unwrap } from '../../api';
import { classifyFindings, scopeCounts, findingsForSite, sourcesForSite, compareSites, SCOPE_LABELS } from '../prepare/workspaceModel.mjs';
import '../prepare/workspace.css';
import { FindingTools } from './ReviewTools';

/**
 * Market Research review in two views over the same result:
 *   1. Cluster overview: scope mix, comparable GSC metrics per website, sections with every finding.
 *   2. Website: one website's metrics, monthly trend, top queries, the findings and sources that concern it.
 * Scopes come from each finding's own `site_ids`; metrics come from the research input (what the agent saw).
 * Nothing here decides or writes: gaps, approval and exports stay in the review below.
 */

const fmt = (v) => (v == null ? '—' : Number(v).toLocaleString('vi-VN'));
const pctf = (v, d = 1) => (v == null ? '—' : `${(v * 100).toFixed(d).replace('.', ',')}%`);
const chg = (v) => (v == null ? <span className="muted">—</span> : <span className={v >= 0 ? 'mrv-chg-up' : 'mrv-chg-down'}>{v > 0 ? '+' : ''}{String(v).replace('.', ',')}%</span>);
const SCOPE_ORDER = ['shared', 'cluster', 'multi', 'site'];

function ScopeChip({ scope, onPick }) {
  if (!onPick) return <span className={`pw-scope pw-scope-${scope}`}>{SCOPE_LABELS[scope]}</span>;
  return <button type="button" className={`pw-scope pw-scope-${scope} mr-pick`} title="Lọc theo phạm vi này" onClick={() => onPick(scope)} data-mr-pick-scope={scope}>{SCOPE_LABELS[scope]}</button>;
}

/** Earlier versions of one finding (collapsed; loaded on open). The report itself only shows the current version. */
function FindingHistory({ sessionRef, findingId, revision, CLAIM }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState(null);
  const load = async (e) => {
    if (!e.currentTarget.open || rows) return;
    try { const r = await unwrap(api.marketResearch.findingHistory(sessionRef, findingId)); setRows(r.revisions || []); } catch (x) { setErr(x.message); }
  };
  useEffect(() => { setRows(null); }, [sessionRef, findingId, revision]);
  return (
    <details className="small mr-fhistory" onToggle={load} data-mr-fhistory={findingId}>
      <summary className="muted">Các phiên bản trước ({Number(revision) - 1})</summary>
      {err && <div className="muted">{err}</div>}
      {(rows || []).filter((x) => x.revision < revision || !x.changed).slice().reverse().map((x, i) => (
        <div key={`${x.revision}-${i}`} className="mr-fhistory-row" data-mr-fhistory-rev={x.revision}>
          <span className="muted">bản {x.revision} · {x.event}{x.at ? ` · ${String(x.at).slice(0, 16)}` : ''}</span> <span className={`se-badge ${CLAIM[x.claim_type]?.tone || ''}`}>{CLAIM[x.claim_type]?.label || x.claim_type}</span>{x.confidence ? <span className="muted"> · tin cậy {x.confidence}</span> : null}
          <Readable text={x.statement} />
          {x.audit && x.audit.objection ? <div className="muted mr-prewrap">Phản biện: {x.audit.objection}</div> : null}
        </div>
      ))}
    </details>
  );
}

export function FindingRow({ item, sectionKey, CLAIM, BASIS, domainOf, sourceBy, flagged, hideScope, review = null, contexts = null, onPickScope = null, onPickClaim = null }) {
  const f = item.finding;
  const doms = item.siteIds.map((id) => domainOf(id));
  return (
    <div className="mr-finding" data-mr-finding={`${sectionKey}/${f.key}`} data-mr-claim={f.claim_type} data-mr-scope={item.scope}>
      <div className="row wrap">
        {onPickClaim ? <button type="button" className={`se-badge mr-pick ${CLAIM[f.claim_type]?.tone || ''}`} title="Lọc theo loại khẳng định này" onClick={() => onPickClaim(f.claim_type)} data-mr-pick-claim={f.claim_type}>{CLAIM[f.claim_type]?.label || f.claim_type}</button> : <span className={`se-badge ${CLAIM[f.claim_type]?.tone || ''}`}>{CLAIM[f.claim_type]?.label || f.claim_type}</span>}
        {!hideScope && <ScopeChip scope={item.scope} onPick={onPickScope} />}
        {f.confidence && <span className="muted small">tin cậy {f.confidence}</span>}
        {f.evidence_basis && <span className="muted small">· {BASIS[f.evidence_basis] || f.evidence_basis}</span>}
        {item.scope !== 'shared' && item.scope !== 'cluster' && doms.length > 0 && <span className="muted small" data-mr-sites={doms.join(',')}>· {doms.join(', ')}</span>}
        {flagged.has(`${sectionKey}/${f.key}`) && <span className="se-badge se-err" data-mr-untraced="1">số {flagged.get(`${sectionKey}/${f.key}`)} chưa truy được</span>}
        {Number(f.revision) > 1 && <span className="se-badge se-info" data-mr-revision={f.revision} title={f.revised_at ? `Cập nhật ${f.revised_at}` : undefined}>Đã cập nhật · bản {f.revision}</span>}
      </div>
      <Readable text={f.statement} />
      {Number(f.revision) > 1 && f.id != null && review && <FindingHistory sessionRef={review.sessionRef} findingId={f.id} revision={f.revision} CLAIM={CLAIM} />}
      {f.missing && <div className="muted small">Thiếu: {f.missing.what}{f.missing.capability ? ` · cần ${f.missing.capability}` : ''}{f.missing.how_to_obtain ? ` · cách lấy: ${f.missing.how_to_obtain}` : ''}</div>}
      {f.evidence_refs?.length > 0 && <div className="small mr-refs">Bằng chứng: {f.evidence_refs.map((x) => { const src = sourceBy.get(x); return <span key={x} className="mr-ref" title={src ? `${src.title || ''} ${src.url || ''}` : x}>{x}{src ? ` (${src.source_type})` : ''}</span>; })}</div>}
      {review && contexts && <FindingTools fkey={`${sectionKey}/${f.key}`} review={review} contexts={contexts} />}
    </div>
  );
}

function SourcesTable({ sources, label = 'Nguồn' }) {
  return (
    <details data-mr-sources="1"><summary>{label} ({sources.length})</summary>
      <table className="dt"><thead><tr><th>Ref</th><th>Loại</th><th>Tiêu đề / URL</th><th>Ngày lấy</th><th>Chức năng</th></tr></thead><tbody>
        {sources.map((x) => <tr key={x.ref} data-mr-source={x.ref}><td>{x.ref}</td><td>{x.source_type}{x.origin ? ` · ${x.origin}` : ''}</td><td>{x.title}{x.url && <div className="muted small">{x.url}</div>}{x.excerpt && <div className="muted small">“{x.excerpt}”</div>}</td><td>{String(x.retrieved_at || '').slice(0, 10)}</td><td>{x.capability || x.tool || '—'}</td></tr>)}
      </tbody></table>
    </details>
  );
}

function ScopeMix({ counts, onPick = null, active = null }) {
  const total = SCOPE_ORDER.reduce((a, k) => a + counts[k], 0) || 1;
  return (
    <div className="stack" data-mr-scope-mix={SCOPE_ORDER.map((k) => `${k}:${counts[k]}`).join(',')}>
      <div className="mrv-scopebar">{SCOPE_ORDER.map((k) => counts[k] ? <i key={k} className={`s-${k}${onPick ? ' mr-pickable' : ''}${active === k ? ' on' : ''}`} style={{ width: `${(counts[k] / total) * 100}%` }} title={`${SCOPE_LABELS[k]}: ${counts[k]}${onPick ? ' · bấm để lọc' : ''}`} onClick={onPick ? () => onPick(k) : undefined} data-mr-scope-seg={k} /> : null)}</div>
      <div className="row wrap small">{SCOPE_ORDER.map((k) => <span key={k} className="row"><ScopeChip scope={k} onPick={onPick} /> {counts[k]}</span>)}</div>
    </div>
  );
}

function SiteComparison({ cmp, onPick, findingCounts }) {
  if (!cmp.rows.length) return <div className="muted small">Chưa có số liệu GSC trong dữ liệu đầu vào của nghiên cứu.</div>;
  const max = Math.max(...cmp.rows.map((r) => r.clicks || 0), 1);
  const maxI = Math.max(...cmp.rows.map((r) => r.impressions || 0), 1);
  return (
    <div className="stack" data-mr-site-compare={cmp.rows.length}>
      {cmp.rows.map((r) => (
        <div key={r.site_id} className="mrv-sitebar" data-mr-site-bar={r.domain}>
          <button type="button" className="linklike" onClick={() => onPick(r.site_id)} title="Mở góc nhìn website"><b>{r.domain}</b></button>
          <div className="stack" style={{ gap: 2 }}>
            <div className="pw-track" title={`Lượt nhấp 12 tháng: ${fmt(r.clicks)}`}><i style={{ width: `${Math.max(1, (r.clicks / max) * 100)}%` }} /></div>
            <div className="pw-track" title={`Lượt hiển thị 12 tháng: ${fmt(r.impressions)}`}><i className="imp" style={{ width: `${Math.max(1, (r.impressions / maxI) * 100)}%` }} /></div>
          </div>
          <span className="small">{fmt(r.clicks)}</span>
          <span className="small muted">{pctf(r.clickShare, 1)}</span>
        </div>
      ))}
      <div className="row small muted"><span><i className="pw-track" style={{ display: 'inline-block', width: 18, verticalAlign: 'middle' }} /> lượt nhấp</span><span>· thanh nhạt: lượt hiển thị · cột cuối: tỷ trọng lượt nhấp của cụm</span></div>
      <table className="dt" data-mr-site-table="1"><thead><tr><th>Website</th><th>Nhấp 12T</th><th>Hiển thị 12T</th><th>CTR</th><th>Vị trí TB</th><th>Δ nhấp 28N</th><th>Δ nhấp 90N</th><th>Truy vấn 90N</th><th>Phát hiện</th></tr></thead><tbody>
        {cmp.rows.map((r) => <tr key={r.site_id}><td><button type="button" className="linklike" onClick={() => onPick(r.site_id)}>{r.domain}</button></td><td>{fmt(r.clicks)}</td><td>{fmt(r.impressions)}</td><td>{pctf(r.ctr, 2)}</td><td>{r.position == null ? '—' : String(r.position).replace('.', ',')}</td><td>{chg(r.change28)}</td><td>{chg(r.change90)}</td><td>{fmt(r.distinctQueries)}</td><td>{fmt(findingCounts.get(r.site_id) || 0)}</td></tr>)}
        <tr className="small"><td><b>Toàn cụm</b></td><td><b>{fmt(cmp.totalClicks)}</b></td><td><b>{fmt(cmp.totalImpressions)}</b></td><td colSpan={6} className="muted">tổng của các website có dữ liệu GSC</td></tr>
      </tbody></table>
      {cmp.unavailable.length > 0 && <div className="muted small">Không có GSC: {cmp.unavailable.join(', ')}</div>}
    </div>
  );
}

function Months({ monthly }) {
  const rows = (monthly || []).filter((m) => m.clicks != null);
  if (!rows.length) return null;
  const max = Math.max(...rows.map((m) => m.clicks), 1);
  return (
    <div className="mrv-months" data-mr-months={rows.length}>
      {rows.map((m) => <div key={m.month} title={`${m.month}: ${fmt(m.clicks)} nhấp · ${fmt(m.impressions)} hiển thị`}><i style={{ height: `${Math.max(2, (m.clicks / max) * 70)}px` }} />{m.month.slice(5)}</div>)}
    </div>
  );
}

export function ReviewViews({ session, clusterSites, CLAIM, BASIS, SECTION_LABEL, flagged, sourceBy, open, toggle, review = null, contexts = null, summary = null }) {
  const s = session.session;
  const r = session.result;
  const [view, setView] = useState('cluster');
  const [scopeFilter, setScopeFilter] = useState(null);
  const [claimFilter, setClaimFilter] = useState(null);
  const [siteFilter, setSiteFilter] = useState(null);
  const [packetMsg, setPacketMsg] = useState(null);
  const [siteId, setSiteId] = useState(null);
  const [metrics, setMetrics] = useState({ loading: true, data: null, error: null });
  const snapRef = s.status === 'approved' && session.snapshot ? session.snapshot.snapshot_ref : null;
  useEffect(() => {
    let cancelled = false;
    setMetrics({ loading: true, data: null, error: null });
    unwrap(api.marketResearch.siteMetrics(snapRef ? { snapshotRef: snapRef } : { sessionRef: s.session_ref }))
      .then((d) => { if (!cancelled) setMetrics({ loading: false, data: d, error: null }); })
      .catch((e) => { if (!cancelled) setMetrics({ loading: false, data: null, error: e.message }); });
    return () => { cancelled = true; };
  }, [s.session_ref, s.attempt, snapRef]);

  const clusterIds = useMemo(() => (s.cluster && s.cluster.site_ids) || (clusterSites || []).map((x) => Number(x.site_id)), [s, clusterSites]);
  const domains = useMemo(() => {
    const m = new Map();
    for (const x of clusterSites || []) if (x.domain) m.set(Number(x.site_id), x.domain);
    for (const x of (metrics.data && metrics.data.sites) || []) if (x.domain && !m.has(x.site_id)) m.set(x.site_id, x.domain);
    return m;
  }, [clusterSites, metrics.data]);
  const domainOf = (id) => domains.get(Number(id)) || `website ${id}`;
  const items = useMemo(() => classifyFindings(r, clusterIds), [r, clusterIds]);
  const counts = useMemo(() => scopeCounts(items), [items]);
  const cmp = useMemo(() => compareSites(metrics.data), [metrics.data]);
  const perSite = useMemo(() => new Map(clusterIds.map((id) => [Number(id), findingsForSite(items, id).length])), [items, clusterIds]);
  const current = siteId ?? (clusterIds[0] != null ? Number(clusterIds[0]) : null);
  const pick = (id) => { setSiteId(Number(id)); setView('site'); };
  const pickScope = (k) => setScopeFilter((cur) => (cur === k ? null : k));
  const pickClaim = (k) => setClaimFilter((cur) => (cur === k ? null : k));
  const rowProps = { CLAIM, BASIS, domainOf, sourceBy, flagged, review, contexts, onPickScope: pickScope, onPickClaim: pickClaim };
  // Website, scope and claim-type filters combine (AND); every coloured indicator toggles its own filter.
  const matches = (x) => (!scopeFilter || x.scope === scopeFilter) && (!claimFilter || x.finding.claim_type === claimFilter) && (siteFilter == null || x.siteIds.includes(siteFilter));
  const filtered = items.filter(matches);
  const filtering = !!(scopeFilter || claimFilter || siteFilter != null);
  const claimCounts = Object.keys(CLAIM).map((k) => [k, items.filter((x) => x.finding.claim_type === k && (!scopeFilter || x.scope === scopeFilter) && (siteFilter == null || x.siteIds.includes(siteFilter))).length]);
  const savePacket = async () => {
    setPacketMsg(null);
    try {
      const r = await unwrap(api.marketResearch.saveEvidencePacket(s.session_ref, filtered.map((x) => `${x.section}/${x.finding.key}`)));
      if (!r.canceled) setPacketMsg(`Đã lưu ${r.findings} phát hiện (${Math.round(r.bytes / 1024)} KB) vào ${r.file}`);
    } catch (e) { setPacketMsg(e.message); }
  };

  const bySection = (list) => {
    const out = new Map();
    for (const it of list) { if (!out.has(it.section)) out.set(it.section, []); out.get(it.section).push(it); }
    return out;
  };

  return (
    <div className="stack mrv" data-mr-views={view}>
      <div className="row between wrap">
        <div className="mrv-switch" role="tablist">
          <button type="button" className={view === 'cluster' ? 'on' : ''} onClick={() => setView('cluster')} data-mr-view-tab="cluster">Tất cả phát hiện</button>
          <button type="button" className={view === 'site' ? 'on' : ''} onClick={() => setView('site')} data-mr-view-tab="site">Theo website</button>
        </div>
        <span className="muted small">{clusterIds.length} website: {clusterIds.map(domainOf).join(', ')}</span>
      </div>

      {view === 'cluster' && <>
        {summary && <details className="small mr-report-summary" data-mr-summary="1"><summary><b>Tóm tắt báo cáo</b> <span className="muted">{String(summary).slice(0, 140)}{String(summary).length > 140 ? '…' : ''}</span></summary><div className="mr-summary"><Readable text={summary} /></div></details>}
        <div className="card stack mr-filters" data-mr-filters={`${siteFilter ?? ''}|${scopeFilter || ''}|${claimFilter || ''}`} data-mr-filtered={filtered.length}>
          <div className="row wrap small">
            <label className="row">Website <select value={siteFilter ?? ''} onChange={(e) => setSiteFilter(e.target.value === '' ? null : Number(e.target.value))} data-mr-site-filter="1"><option value="">Tất cả website</option>{clusterIds.map((id) => <option key={id} value={id}>{domainOf(id)} ({perSite.get(Number(id)) || 0})</option>)}</select></label>
            <span className="muted">Phạm vi:</span>{SCOPE_ORDER.map((k) => <button key={k} type="button" className={scopeFilter === k ? 'chip' : ''} onClick={() => pickScope(k)} data-mr-scope-filter={k}>{SCOPE_LABELS[k]} ({counts[k]})</button>)}
          </div>
          <div className="row wrap small">
            <span className="muted">Loại khẳng định:</span>{claimCounts.map(([k, n]) => <button key={k} type="button" className={claimFilter === k ? 'chip' : ''} onClick={() => pickClaim(k)} data-mr-claim-filter={k}><i className={`mr-dot ${CLAIM[k].tone}`} /> {CLAIM[k].label} ({n})</button>)}
            <span className="muted" data-mr-filter-count={filtered.length}>→ {filtered.length}/{items.length} phát hiện</span>
            {filtering && <button type="button" onClick={() => { setScopeFilter(null); setClaimFilter(null); setSiteFilter(null); }} data-mr-act="filters-clear">Bỏ lọc</button>}
            {review && <button type="button" className="mini" disabled={!filtered.length} onClick={savePacket} title="Lưu phát hiện đang lọc cùng bằng chứng thành file JSON" data-mr-act="evidence-json-filtered">Lưu JSON ({filtered.length})</button>}
          </div>
          {packetMsg && <div className="muted small" data-mr-packet-msg="1">{packetMsg}</div>}
        </div>
        <div className="mr-sections" data-mr-sections="1">
          {Object.entries(r.sections || {}).map(([key, sec]) => {
            const list = filtered.filter((x) => x.section === key);
            if (filtering && !list.length) return null;
            return (
              <div key={key} className="mr-sec" data-mr-section={key}>
                <div className="mr-sec-head">
                  <button type="button" className="linklike mr-sec-toggle" onClick={() => toggle(key)}><b>{sec.label || SECTION_LABEL[key] || key}</b></button>
                  <span className="row">{list.map((x) => <button key={x.finding.key} type="button" className={`mr-dot mr-dot-btn ${CLAIM[x.finding.claim_type]?.tone || ''}${claimFilter === x.finding.claim_type ? ' on' : ''}`} title={`${CLAIM[x.finding.claim_type]?.label} · bấm để lọc`} aria-label={CLAIM[x.finding.claim_type]?.label} onClick={() => pickClaim(x.finding.claim_type)} data-mr-dot={x.finding.claim_type} />)}<button type="button" className="linklike muted small" onClick={() => toggle(key)}>{list.length} phát hiện</button></span>
                </div>
                {(open.has(key) || filtering) && <div className="mr-sec-body">
                  {sec.summary && !filtering && <div className="muted small"><Readable text={sec.summary} /></div>}
                  {!sec.summary && !filtering && ((r.summary_state || {}).stale || []).includes(key) && <div className="muted small" data-mr-summary-stale={key}>Tóm tắt mục này chưa viết lại theo các phát hiện đã sửa.</div>}
                  {list.map((it) => <FindingRow key={it.finding.key} item={it} sectionKey={key} {...rowProps} />)}
                </div>}
              </div>
            );
          })}
        </div>
        <details className="card small" data-mr-gsc-details="1">
          <summary><b>So sánh website (GSC) và phạm vi phát hiện</b> <span className="muted">số liệu agent đã nhận khi nghiên cứu</span></summary>
        <div className="mrv-grid">
            <div className="card stack">
              <b>So sánh website (GSC trong dữ liệu đầu vào nghiên cứu)</b>
              <span className="muted small">{metrics.data && metrics.data.gsc_window ? `${metrics.data.gsc_window.start} → ${metrics.data.gsc_window.end} · ${metrics.data.gsc_window.days} ngày` : 'Số liệu agent đã nhận khi nghiên cứu'}</span>
              {metrics.loading ? <span className="muted small">Đang đọc số liệu…</span> : metrics.error ? <span className="muted small">Không đọc được số liệu đầu vào: {metrics.error}</span> : metrics.data && metrics.data.available === false ? <span className="muted small">Phiên này chưa có dữ liệu đầu vào.</span> : <SiteComparison cmp={cmp} onPick={pick} findingCounts={perSite} />}
            </div>
            <div className="card stack">
              <b>Phạm vi phát hiện</b>
              <span className="muted small">Theo site_ids của từng phát hiện: thị trường chung (không gắn website), toàn cụm, nhiều website, một website.</span>
              <ScopeMix counts={counts} onPick={pickScope} active={scopeFilter} />
              <table className="dt small" data-mr-site-scope="1"><thead><tr><th>Website</th><th>Riêng</th><th>Nhiều website</th><th>Toàn cụm</th></tr></thead><tbody>
                {clusterIds.map((id) => { const mine = findingsForSite(items, id); return <tr key={id}><td><button type="button" className="linklike" onClick={() => pick(id)}>{domainOf(id)}</button></td><td>{mine.filter((x) => x.scope === 'site').length}</td><td>{mine.filter((x) => x.scope === 'multi').length}</td><td>{mine.filter((x) => x.scope === 'cluster').length}</td></tr>; })}
              </tbody></table>
            </div>
          </div>
        </details>
        <SourcesTable sources={r.sources || []} />
      </>}

      {view === 'site' && current != null && (() => {
        const m = ((metrics.data && metrics.data.sites) || []).find((x) => Number(x.site_id) === current) || null;
        const mine = findingsForSite(items, current);
        const groups = [['site', 'Riêng website này'], ['multi', 'Chung với một số website khác'], ['cluster', 'Toàn cụm (áp dụng cho website này)']];
        const citedWeb = new Set(mine.flatMap((x) => x.finding.evidence_refs || []));
        const siteSources = [...sourcesForSite(r.sources, domainOf(current)), ...(r.sources || []).filter((x) => x.source_type === 'web' && citedWeb.has(x.ref))];
        const shared = items.filter((x) => x.scope === 'shared').length;
        return (
          <div className="stack" data-mr-site-view={domainOf(current)}>
            <div className="mrv-tabs">{clusterIds.map((id) => <button key={id} type="button" className={Number(id) === current ? 'on' : ''} onClick={() => setSiteId(Number(id))} data-mr-site-tab={domainOf(id)}>{domainOf(id)} <span className="muted small">{perSite.get(Number(id)) || 0}</span></button>)}</div>
            {groups.map(([scope, title]) => {
              const list = mine.filter((x) => x.scope === scope);
              if (!list.length) return null;
              const sections = bySection(list);
              return (
                <div key={scope} className="card stack" data-mr-site-group={scope}>
                  <div className="row between"><b>{title} ({list.length})</b><ScopeChip scope={scope} /></div>
                  {[...sections.entries()].map(([key, rows]) => <div key={key} className="stack"><span className="muted small"><b>{r.sections[key]?.label || SECTION_LABEL[key] || key}</b></span>{rows.map((it) => <FindingRow key={it.finding.key} item={it} sectionKey={key} {...rowProps} hideScope />)}</div>)}
                </div>
              );
            })}
            {!mine.length && <div className="muted small">Không có phát hiện nào gắn với website này.</div>}
            <details className="card small" data-mr-site-gsc={domainOf(current)}>
              <summary><b>{domainOf(current)} · số liệu GSC</b> <span className="muted">dữ liệu agent đã nhận khi nghiên cứu</span></summary>
            <div className="mrv-grid">
              <div className="card stack">
                <b>{domainOf(current)} · GSC</b>
                {!m || !m.available ? <span className="muted small">Không có số liệu GSC cho website này trong dữ liệu đầu vào.</span> : <>
                  <div className="pw-mini-kpis" data-mr-site-kpis="1">
                    <div><strong>{fmt(m.total_12m.clicks)}</strong><span>Nhấp 12 tháng</span></div>
                    <div><strong>{fmt(m.total_12m.impressions)}</strong><span>Hiển thị 12 tháng</span></div>
                    <div><strong>{pctf(m.total_12m.ctr, 2)}</strong><span>CTR · vị trí {String(m.total_12m.position ?? '—').replace('.', ',')}</span></div>
                  </div>
                  <div className="small">28 ngày: {fmt(m.last_28?.current?.clicks)} nhấp ({chg(m.last_28?.change?.clicks_pct ?? null)}) · 90 ngày: {fmt(m.last_90?.current?.clicks)} nhấp ({chg(m.last_90?.change?.clicks_pct ?? null)})</div>
                  <Months monthly={m.monthly} />
                  <span className="muted small">{m.days_with_data} ngày có dữ liệu · {m.first_date} → {m.last_date}{m.captured_at ? ` · lấy lúc ${String(m.captured_at).slice(0, 16).replace('T', ' ')}` : ''}</span>
                </>}
              </div>
              <div className="card stack">
                <b>Truy vấn nhiều hiển thị nhất (90 ngày)</b>
                {m && m.queries && m.queries.top.length ? <table className="dt small" data-mr-site-queries={m.queries.top.length}><thead><tr><th>Truy vấn</th><th>Nhấp</th><th>Hiển thị</th><th>Vị trí</th></tr></thead><tbody>
                  {m.queries.top.map((q) => <tr key={q.query}><td>{q.query}</td><td>{fmt(q.clicks)}</td><td>{fmt(q.impressions)}</td><td>{q.position == null ? '—' : String(q.position).replace('.', ',')}</td></tr>)}
                </tbody></table> : <span className="muted small">Không có danh sách truy vấn.</span>}
                {m && m.queries && <span className="muted small">{fmt(m.queries.distinct)} truy vấn khác nhau trong {m.queries.window_days} ngày</span>}
              </div>
            </div>
            </details>
            <div className="muted small">Ngoài ra có {shared} phát hiện về thị trường chung (không gắn website), xem ở Tổng quan cụm.</div>
            <SourcesTable sources={siteSources} label="Nguồn của website này" />
          </div>
        );
      })()}
    </div>
  );
}
