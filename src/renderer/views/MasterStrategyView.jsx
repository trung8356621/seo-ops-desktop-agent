import { expansionGate } from '../../shared/strategy-expansion.js';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, unwrap } from '../api';
import { RadarChart } from './industry/charts/RadarChart';
import { ClassificationBuckets } from './ClassificationBuckets';
import { OrientationStep, StrategyAdditions } from './OrientationStep';
import { selectedRevisionHelpers } from './industry/branchActions';
import { WEBSITE_STRATEGY_CRITERIA } from '../../shared/website-strategy.js';
import {
  strategicNodeIdsFromDirections,
  buildStrategicRadarAxes,
  buildMasterStrategyExport,
  masterStrategyToMarkdown,
} from '../../shared/master-strategy-presentation.js';

/**
 * Master Strategy: 5 strategic topics × 5 ideas, then the effective strategy's lifecycle (shown first when it exists).
 * Keyword Foundation follows it — do not send the Manager to a locked Foundation menu.
 */
const TEXT = [
  ['audiences', 'Đối tượng nội dung ưu tiên', 3],
  ['goals', 'Mục tiêu SEO', 3], ['focus', 'Trọng tâm nội dung', 2], ['content_scope', 'Phạm vi nội dung', 3],
  ['restrictions', 'Giới hạn / không làm', 3], ['foundation_summary', 'Tóm tắt khởi tạo', 3],
];
const OFFICIAL_KEYS = ['business_profile', 'industry', 'products_services'];
const OFFICIAL_LABEL = { business_profile: 'Hồ sơ (tham chiếu)', industry: 'Ngành (tham chiếu)', products_services: 'Sản phẩm/dịch vụ (tham chiếu)' };
const DIR_FIELDS = [['name', 'Tên chủ đề chiến lược'], ['goal', 'Mục tiêu'], ['audience', 'Đối tượng'], ['content_scope', 'Phạm vi nội dung'], ['limits', 'Giới hạn'], ['focus', 'Trọng tâm'], ['keywords_hint', 'Từ khóa gợi ý (phẩy)']];
const ORIGIN = { initialization: 'Khởi tạo', generated: 'Agent đề xuất', manual: 'Thủ công' };
const WEBSITE_TYPE = { news: 'News', production: 'Manufacturer', 'e-commerce': 'Ecommerce' };
const PHASE = {
  context: 'Tải ngữ cảnh website', survey: 'Khảo sát từ khóa', synthesize: 'Tổng hợp bằng chứng', strategy: 'Soạn bản nháp Strategy', review: 'Chờ duyệt',
};
const emptyDir = () => ({ name: '', goal: '', audience: '', content_scope: '', limits: '', focus: '', keywords_hint: [], supports_product: false, status: 'active' });
const listText = (v) => (Array.isArray(v) ? v.join(', ') : v || '');
const toList = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);

function StrategySkeleton({ label = 'Đang tải Master Strategy…' }) {
  return (
    <div className="stack" data-ms="loading">
      <div className="card skeleton">{label}</div>
      <div className="card skeleton muted">Không mở form nhập khi dữ liệu chưa sẵn sàng.</div>
    </div>
  );
}

function normalizeSiteContext(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = raw.identity && typeof raw.identity === 'object' ? raw.identity : {};
  const wc = raw.writing_context && typeof raw.writing_context === 'object' ? raw.writing_context : {};
  const important = raw.important_pages;
  const importantItems = Array.isArray(important) ? important : (important && Array.isArray(important.items) ? important.items : []);
  const links = raw.domain_link_list;
  const linkItems = Array.isArray(links) ? links : (links && Array.isArray(links.items) ? links.items : []);
  return {
    ...raw,
    website_type: raw.website_type || id.website_type || null,
    website_type_label: raw.website_type_label || id.website_type_label || null,
    company: raw.company || id.company_short_identity || id.brand || id.site_title || null,
    short_description: raw.short_description || id.short_description || wc.business_summary || null,
    industry: raw.industry || id.industry_context_key || id.website_type_label || null,
    products_services: raw.products_services || null,
    primary_language: raw.primary_language || id.primary_language || null,
    important_pages: important,
    important_pages_count: typeof (important && important.total) === 'number' ? important.total : importantItems.length,
    domain_link_list: links,
    domain_link_total: typeof (links && links.total) === 'number' ? links.total : linkItems.length,
    verified_product_cats: raw.verified_product_cats || null,
    seo_targets: raw.seo_targets || null,
    seo_structure: raw.seo_structure || null,
  };
}

function OfficialProfilePanel({ siteContext }) {
  const sc = normalizeSiteContext(siteContext);
  if (!sc) return null;
  const typeLabel = sc.website_type_label || WEBSITE_TYPE[sc.website_type] || sc.website_type;
  const ip = sc.important_pages && typeof sc.important_pages === 'object' && !Array.isArray(sc.important_pages) ? sc.important_pages : null;
  const dl = sc.domain_link_list && typeof sc.domain_link_list === 'object' && !Array.isArray(sc.domain_link_list) ? sc.domain_link_list : null;
  const cats = sc.verified_product_cats && typeof sc.verified_product_cats === 'object' && !Array.isArray(sc.verified_product_cats) ? sc.verified_product_cats : null;
  const targets = sc.seo_targets && typeof sc.seo_targets === 'object' && !Array.isArray(sc.seo_targets) ? sc.seo_targets : null;
  const stats = (targets && targets.stats)
    || (sc.seo_structure && sc.seo_structure.seo_target_stats)
    || null;
  const targetItems = (targets && Array.isArray(targets.items) ? targets.items : [])
    || (Array.isArray(targets) ? targets : []);
  return (
    <details className="card stack small" data-ms="official-profile" open>
      <summary><b>Hồ sơ doanh nghiệp chính thức</b> (chỉ đọc · Site Configuration)</summary>
      {typeLabel && <div>Loại website: <b>{typeLabel}</b></div>}
      {sc.company && <div>Công ty / thương hiệu: <b>{sc.company}</b></div>}
      {sc.short_description && <div className="muted">{sc.short_description}</div>}
      {sc.industry && <div>Ngành / ngữ cảnh: <b>{sc.industry}</b></div>}
      {sc.primary_language && <div>Ngôn ngữ chính: <b>{sc.primary_language}</b></div>}
      <div>Product Categories (nguồn): <b>{cats ? (cats.total ?? (cats.items || []).length) : '—'}</b>{cats && cats.source ? <span className="muted"> · {cats.source}</span> : null}</div>
      <div>Domain Links (nguồn): <b>{dl ? `${dl.total ?? 0}` : (sc.domain_link_total ?? '—')}</b>{dl && dl.source ? <span className="muted"> · {dl.source}</span> : null}</div>
      <div>Important Pages (nguồn): <b>{ip ? `${ip.total ?? 0}` : (sc.important_pages_count ?? '—')}</b>{ip && ip.source ? <span className="muted"> · {ip.source}</span> : null}</div>
      {stats && (
        <div className="stack small" data-ms="seo-target-stats">
          <div>Trùng Domain Link ↔ product_cat: <b>{stats.overlap_domain_link_with_product_cat ?? 0}</b></div>
          <div>Trùng Important ↔ product_cat: <b>{stats.overlap_important_with_product_cat ?? 0}</b></div>
          <div>Label Domain Link cùng URL: <b>{stats.domain_link_extra_labels_same_url ?? 0}</b></div>
          <div>SEO Targets sau chuẩn hóa: <b>{stats.unique_seo_targets ?? targets?.total ?? '—'}</b></div>
          <div className="muted small">{stats.note || 'Dedup theo term_id / URL chuẩn hóa — alias không merge Keyword.'}</div>
        </div>
      )}
      {targetItems.length > 0 && (
        <details className="small" data-ms="seo-target-list">
          <summary>Xem SEO Targets ({targetItems.length})</summary>
          <div className="stack small">
            {targetItems.map((t) => (
              <div key={t.id || t.url} className="card stack small">
                <div><b>{t.name || t.id}</b> <span className="muted">· {t.kind}</span></div>
                {t.url && <div className="muted small">{t.url}</div>}
                <div className="muted small">sources: {(t.sources || []).join(', ') || '—'}</div>
                {(t.aliases || []).length > 0 && (
                  <div className="muted small">aliases: {(t.aliases || []).map((a) => a.label || a.url).filter(Boolean).join(' · ')}</div>
                )}
                {t.term_id != null && <div className="muted small">term_id={t.term_id} · parent={t.parent_term_id ?? '—'} · depth={t.depth ?? '—'}</div>}
              </div>
            ))}
          </div>
        </details>
      )}
      <div className="muted small">Không nhập lại tại Master Strategy. Domain Link List Owner không bị xóa.</div>
    </details>
  );
}

function Field({ label, value }) {
  if (!value || (Array.isArray(value) && !value.length)) return null;
  return <div className="small"><b>{label}:</b> {Array.isArray(value) ? value.join(', ') : value}</div>;
}

function StrategyPreview({ body, title }) {
  if (!body) return null;
  const scopeIds = body.skill_node_ids || [];
  const reasons = body.skill_node_reasons || [];
  return (
    <div className="card stack" data-ms="preview">
      {title && <b>{title}</b>}
      {OFFICIAL_KEYS.map((k) => <Field key={k} label={OFFICIAL_LABEL[k]} value={body[k]} />)}
      {TEXT.map(([k, l]) => <Field key={k} label={l} value={body[k]} />)}
      <Field label="Topic cốt lõi" value={body.core_topics} />
      <Field label="Topic hỗ trợ" value={body.support_topics} />
      <Field label="Directions" value={(body.directions || []).map((d) => `${d.name}${d.status === 'paused' ? ' (tạm dừng)' : ''}`)} />
      {scopeIds.length > 0 && (
        <div className="small"><b>Skill Nodes (phạm vi):</b> {scopeIds.join(', ')}</div>
      )}
      {reasons.slice(0, 8).map((r) => (
        <div key={r.node_id} className="muted small">{r.node_id}: {r.reason}</div>
      ))}
      {(body.directions || []).some((d) => (d.skill_node_ids || []).length) && (
        <div className="stack small">
          {(body.directions || []).filter((d) => (d.skill_node_ids || []).length).map((d) => (
            <div key={d.id || d.name} className="muted">{d.name}: {(d.skill_node_ids || []).join(', ')}</div>
          ))}
        </div>
      )}
    </div>
  );
}

/** bare: only the map, for a host that shows its own title and numbers (Kho từ khóa). */
export function StrategyScopeRadar({ body, metrics, catalogNodes = [], confirmed = false, bare = false, onSelect = null, selectedId = null }) {
  const fromDirs = strategicNodeIdsFromDirections(body?.directions || []);
  const strategicIds = fromDirs.length
    ? fromDirs
    : [...new Set((body?.skill_node_ids || []).map(String))];
  const nodeCov = (metrics && metrics.node_coverage && metrics.node_coverage.nodes) || [];
  const usableCov = nodeCov.filter((n) => n && n.applicable !== false && n.status !== 'unavailable'
    && n.coverage != null && Number.isFinite(Number(n.coverage)));
  const industryNodes = (catalogNodes && catalogNodes.length)
    ? catalogNodes
    : (usableCov.length
      ? usableCov.map((n) => ({ id: n.node_id, name: n.name || n.node_id }))
      : strategicIds.map((id) => ({ id, name: id })));
  const hasActual = usableCov.length >= 3;
  const axes = buildStrategicRadarAxes({
    catalogNodes: industryNodes,
    strategicIds,
    coverageNodes: hasActual ? nodeCov : null,
  });
  const buckets = bare ? null : <ClassificationBuckets metrics={metrics} scope="master-strategy" />;
  if (strategicIds.length === 0 || axes.length < 3) return buckets;
  if (bare) {
    return <div data-ms="skill-radar" data-ms-bare="1"><RadarChart axes={axes} mode={hasActual ? 'auto' : 'knowledge'} legendCards={false} onSelect={onSelect} selectedId={selectedId} coverageLegend="Thực tế: chủ đề đã có từ khóa áp dụng · chấm viền đậm: thuộc chiến lược" /></div>;
  }
  const strategicStage = confirmed ? 'Strategic chính thức' : 'Strategic Preview (chưa xác nhận)';
  const surveyStatus = metrics && metrics.survey && metrics.survey.status;
  const actualStage = hasActual
    ? 'Actual chính thức (sau Apply + Verify)'
    : (surveyStatus === 'partial' || surveyStatus === 'complete'
      ? 'Survey Preview đang có tại Keyword Foundation — Actual chính thức cần Apply + Verify'
      : 'Actual chưa có Coverage chính thức — cần Apply + Verify (≠ 0%)');
  return (
    <div className="stack">
    <div className="card stack small" data-ms="skill-radar">
      <div className="row between wrap">
        <b>Strategic Skill Map</b>
        <span className="pill skill-map-totals">{strategicIds.length} / {industryNodes.length} lãnh địa chiến lược</span>
      </div>
      <div className="muted small">
        Industry · {strategicStage} · {actualStage}.
      </div>
      <RadarChart axes={axes} mode={hasActual ? 'auto' : 'knowledge'} />
    </div>
    {buckets}
    </div>
  );
}

function isLegacyDraft(draft) {
  if (!draft) return false;
  if (draft.legacy === true || draft.methodology_current === false) return true;
  const src = draft.provenance && draft.provenance.source;
  return ['agent_initialization', 'agent_post_survey_rc2', 'reopen_review'].includes(src);
}

function isLegacyExecution(fndStatus, runner) {
  if (runner && runner.legacy) return true;
  if (!fndStatus) return false;
  if (fndStatus.legacy_execution) return true;
  if (fndStatus.requires_reinit) return true;
  if ((fndStatus.reasons || []).includes('methodology_outdated')) return true;
  const current = fndStatus.current_methodology;
  const method = fndStatus.methodology_version;
  if (fndStatus.legacy_run && fndStatus.legacy_run.run_ref) return true;
  if (current && method && method !== current) return true;
  return false;
}

function deriveLifecycle({ loading, fndStatus, runner, active, draft }) {
  if (loading) return 'loading';
  const life = fndStatus && fndStatus.lifecycle;
  const legacyExec = isLegacyExecution(fndStatus, runner);
  const legacyDraft = isLegacyDraft(draft);
  const currentActive = active && !isLegacyDraft(active) ? active : (active && active.methodology_current !== false && !isLegacyDraft(active) ? active : null);
  const currentDraft = legacyDraft ? null : draft;

  if (life === 'growth_ready' || (fndStatus && fndStatus.unlocked)) return 'active';
  if (life === 'awaiting_orientation_confirm') return 'awaiting_orientation';
  if (life === 'orientation_confirmed') return 'orientation_confirmed';
  if (life === 'industry_confirmed' || life === 'awaiting_industry') return 'empty';
  if (currentActive && life && ['keyword_audit', 'keyword_review', 'applying'].includes(life)) return 'active';
  if (currentActive) return 'active';

  // Legacy Foundation/Strategy checkpoints are history only — never resume as current surveying/draft.
  if (legacyExec || legacyDraft) {
    if (life === 'awaiting_orientation_confirm') return 'awaiting_orientation';
    return 'empty';
  }

  const runLive = runner && !runner.legacy && (runner.live || runner.status === 'running' || runner.status === 'paused' || runner.status === 'interrupted');
  const phase = runner && runner.phase;
  if (runLive || (fndStatus && fndStatus.state === 'surveying' && fndStatus.run_ref)) {
    if (phase === 'synthesize' || phase === 'strategy') return 'synthesizing';
    return 'surveying';
  }
  if (currentDraft && currentDraft.body && ((currentDraft.body.directions || []).length > 0 || currentDraft.body.goals || currentDraft.body.foundation_summary)) return 'draft';
  if (currentDraft) return 'draft';
  if (fndStatus && (fndStatus.state === 'not_started' || !fndStatus.run_ref)) return 'empty';
  if (phase === 'synthesize' || phase === 'strategy') return 'synthesizing';
  return 'empty';
}

export function MasterStrategyView({ siteId, dataLanguage, provider, providers = [], siteLabel, onGo, onLifecycleChanged, onChanged = null, onBusyChange = null }) {
  const [data, setData] = useState(null);
  const [siteContext, setSiteContext] = useState(null);
  const [fndStatus, setFndStatus] = useState(null);
  const [runner, setRunner] = useState(null);
  const [skillMetrics, setSkillMetrics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('lifecycle');
  const [msg, setMsg] = useState(null);
  // Failed read of the strategy itself (e.g. HTTP 429): ends loading, shows the error and an inline retry.
  const [loadError, setLoadError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [editDraft, setEditDraft] = useState(false);
  const [orientError, setOrientError] = useState(null);
  const [overviewError, setOverviewError] = useState(null);
  const [exportMsg, setExportMsg] = useState(null);
  const loadGen = useRef(0);
  // The effective strategy opens first; once the Owner picks a tab, loads no longer move them.
  const tabPicked = useRef(false);
  const reloadTimer = useRef(null);
  const providerKind = (() => {
    const p = (providers || []).find((x) => x.id === provider);
    return (p && (p.kind || p.providerKind)) || 'acp';
  })();

  const load = useCallback(async ({ soft = false, keepMsg = false } = {}) => {
    const gen = ++loadGen.current;
    if (!soft) setLoading(true);
    if (!soft && !keepMsg) setMsg(null);
    let ovErr = null;
    const [d, ov, st, rn, mx] = await Promise.all([
      unwrap(api.foundation.strategy(siteId)),
      unwrap(api.foundation.overview(siteId)).catch((e) => { ovErr = (e && e.message) || 'Không tải được Overview'; return null; }),
      unwrap(api.foundation.status(siteId)).catch(() => null),
      unwrap(api.foundation.runner(siteId)).catch(() => null),
      unwrap(api.foundation.metrics(siteId)).catch(() => null),
    ]);
    if (gen !== loadGen.current) return d;
    loadGen.dataLoaded = true;
    setLoadError(null);
    setData(d);
    setOverviewError(ovErr);
    setSiteContext(normalizeSiteContext((ov && ov.site_context) || (d && d.site_context) || null));
    setFndStatus(st);
    setRunner(rn);
    setSkillMetrics(mx);
    setLoading(false);
    return d;
  }, [siteId]);

  useEffect(() => {
    const gen = ++loadGen.current;
    setData(null); setSiteContext(null); setOverviewError(null); setFndStatus(null); setRunner(null); setSkillMetrics(null); setTab('lifecycle'); tabPicked.current = false; setEditDraft(false); setBusy(false); setMsg(null); setOrientError(null); setExportMsg(null); setLoadError(null); loadGen.dataLoaded = false;
    load().then(() => {
      if (gen + 1 !== loadGen.current) return null;
      return unwrap(api.foundation.hydrateOrientations({ siteId, dataLanguage, provider })).catch(() => null);
    })
      .then((hyd) => {
        if (!hyd || gen + 1 !== loadGen.current) return null;
        if (hyd.runner) setRunner(hyd.runner);
        if (hyd.recoverError) {
          setOrientError(hyd.recoverError);
          setMsg(hyd.recoverError);
        }
        if (hyd.recovered) {
          if (onChanged) onChanged();
          return load({ soft: true, keepMsg: true });
        }
        return null;
      })
      .catch((e) => {
        if (gen + 1 !== loadGen.current) return;
        if (!loadGen.dataLoaded) setLoadError(e.message || String(e)); else setMsg(e.message);
        setLoading(false);
      });
    return () => clearTimeout(reloadTimer.current);
  }, [siteId, load, dataLanguage]); // eslint-disable-line react-hooks/exhaustive-deps -- changing Provider must not reload or hydrate

  useEffect(() => api.onEvent((ev) => {
    // B-KF-19: a redraft that finished in the background (view remounted meanwhile) shows its new draft.
    if (ev.type === 'foundation.task' && ev.kind === 'redraft' && ev.siteId === siteId && ev.state && ev.state.status === 'done') {
      load({ soft: true, keepMsg: true }).catch(() => {});
    }
    if (ev.type === 'foundation.progress' && ev.siteId === siteId && (!ev.checkpoint?.kind || ev.checkpoint.kind === 'foundation.orientations')) {
      setRunner((cur) => ({ ...(cur || {}), ...ev.checkpoint, live: ev.checkpoint.status === 'running' || !!ev.checkpoint.live }));
      if (ev.checkpoint && ev.checkpoint.status === 'running' && !ev.checkpoint.error && !ev.checkpoint.parseError) {
        setOrientError(null);
      } else if (ev.checkpoint && ev.checkpoint.status === 'cancelled') {
        setOrientError(null);
        setMsg(ev.checkpoint.message || 'Đã dừng tác vụ.');
      } else if (ev.checkpoint && (ev.checkpoint.error || ev.checkpoint.parseError)) {
        setOrientError(ev.checkpoint.error || ev.checkpoint.parseError);
        setMsg(ev.checkpoint.error || ev.checkpoint.parseError);
      }
      clearTimeout(reloadTimer.current);
      reloadTimer.current = setTimeout(() => load({ soft: true, keepMsg: true }).catch(() => {}), 800);
    }
  }), [siteId, load]);

  const act = async (fn, ok) => {
    setBusy(true); setMsg(null);
    if (onBusyChange) onBusyChange(true);
    try {
      const r = await fn();
      if (onChanged) onChanged(); // the screen around this one has its own copy of the draft
      await load({ soft: true, keepMsg: true });
      if (ok) setMsg(typeof ok === 'function' ? ok(r) : ok);
      setOrientError(null);
      return r;
    } catch (e) {
      setMsg(e.message);
      setOrientError(e.message);
      return null;
    } finally {
      setBusy(false);
      if (onBusyChange) onBusyChange(false);
    }
  };

  const { active, draft, history } = data || {};
  const legacyExec = isLegacyExecution(fndStatus, runner);
  const legacyDraft = isLegacyDraft(draft);
  const currentActive = active && !isLegacyDraft(active) ? active : null;
  const currentDraft = legacyDraft ? null : draft;
  const lifecycle = deriveLifecycle({ loading, fndStatus, runner, active: currentActive, draft: currentDraft });
  useEffect(() => { if (!tabPicked.current && currentActive) setTab('active'); }, [currentActive && currentActive.version]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickTab = (t) => { tabPicked.current = true; setTab(t); };
  const orientationPending = !!(fndStatus && fndStatus.strategy_init && fndStatus.strategy_init.state !== 'confirmed'
    && (fndStatus.strategy_init.can_start_orientations
      || fndStatus.industry_init?.step0_ready
      || fndStatus.industry_init?.can_start_strategy
      || fndStatus.lifecycle === 'industry_confirmed'
      || fndStatus.lifecycle === 'awaiting_orientation_confirm'));
  const showOrientation = !loading && orientationPending && (lifecycle === 'empty' || lifecycle === 'awaiting_orientation');
  const cov = (!legacyExec && ((fndStatus && fndStatus.coverage) || (runner && !runner.legacy && runner.coverage))) || {};
  const legacyNote = legacyExec || legacyDraft
    ? `Checkpoint phương pháp cũ được giữ trong lịch sử${fndStatus?.legacy_run?.run_ref ? ` · run ${fndStatus.legacy_run.run_ref}` : ''}${legacyDraft && draft ? ` · draft v${draft.version}` : ''} — không phải execution hiện tại.`
    : null;
  const catalogNodes = useMemo(() => {
    const c = (fndStatus && fndStatus.strategy_init && fndStatus.strategy_init.skill_catalog)
      || (fndStatus && fndStatus.industry_init && fndStatus.industry_init.skill_catalog)
      || null;
    return (c && c.active && c.active.nodes) || [];
  }, [fndStatus]);
  const exportBody = (currentActive && currentActive.body) || (currentDraft && currentDraft.body) || null;
  const runExport = (kind) => {
    if (!exportBody) return;
    const payload = buildMasterStrategyExport({
      siteId,
      siteLabel,
      siteContext,
      status: fndStatus,
      draft: currentDraft,
      active: currentActive,
      directions: exportBody.directions,
      catalog: (fndStatus && fndStatus.strategy_init && fndStatus.strategy_init.skill_catalog)
        || (fndStatus && fndStatus.industry_init && fndStatus.industry_init.skill_catalog)
        || null,
      strategicScopeIds: strategicNodeIdsFromDirections(exportBody.directions || []),
    });
    if (kind === 'md') {
      selectedRevisionHelpers.copyText(masterStrategyToMarkdown(payload), () => setExportMsg('Đã copy Markdown Master Strategy'), (m) => setExportMsg(m || 'Copy thất bại'));
    } else if (kind === 'json') {
      selectedRevisionHelpers.copyText(selectedRevisionHelpers.fullJson(payload), () => setExportMsg('Đã copy JSON Master Strategy'), (m) => setExportMsg(m || 'Copy thất bại'));
    } else {
      selectedRevisionHelpers.exportJsonFile(`master-strategy-site-${siteId}.json`, payload);
      setExportMsg(`Đã export master-strategy-site-${siteId}.json`);
    }
  };

  if (loadError && !data) {
    const retryLoad = () => {
      setLoadError(null);
      const gen = loadGen.current + 1;
      load().catch((e) => { if (gen === loadGen.current) { setLoadError(e.message || String(e)); setLoading(false); } });
    };
    return (
      <div className="card stack small" data-ms="load-error">
        <b>Master Strategy · {siteLabel}</b>
        <div className="row wrap">
          <span>Không đọc được Master Strategy: {loadError}. Đây là lỗi tải; chiến lược đang dùng không thay đổi.</span>
          <button type="button" className="mini" onClick={retryLoad} data-act="ms-retry">Thử lại</button>
        </div>
      </div>
    );
  }

  return (
    <div className="stack" data-view="master-strategy" data-ms-phase={lifecycle}>
      <div className="row between">
        <h3>Master Strategy · {siteLabel}</h3>
        <div className="tabs">
          <button className={tab === 'active' ? 'on' : ''} onClick={() => pickTab('active')} data-tab="active">Đang dùng{currentActive ? ` · v${currentActive.version}` : ''}</button>
          <button className={tab === 'lifecycle' ? 'on' : ''} onClick={() => pickTab('lifecycle')} data-tab="lifecycle">Đề xuất & tạo mới</button>
          <button className={tab === 'draft' ? 'on' : ''} onClick={() => { pickTab('draft'); setEditDraft(false); }} data-tab="draft">Bản nháp{currentDraft ? ` · v${currentDraft.version}` : ''}</button>
          <button className={tab === 'history' ? 'on' : ''} onClick={() => pickTab('history')} data-tab="history">Lịch sử ({(history || []).length})</button>
        </div>
      </div>
      {msg && <div className="banner small" data-ms="msg">{msg}</div>}
      {exportMsg && <div className="banner small" data-ms="export-msg">{exportMsg}</div>}
      {legacyNote && <div className="banner warn small" data-ms="legacy">{legacyNote}</div>}
      {exportBody && !showOrientation && (
        <div className="row wrap">
          <button disabled={busy} onClick={() => runExport('md')} data-act="copy-ms-md">Copy Markdown</button>
          <button disabled={busy} onClick={() => runExport('json')} data-act="copy-ms-json">Copy JSON</button>
          <button disabled={busy} onClick={() => runExport('file')} data-act="export-ms-json">Export JSON</button>
        </div>
      )}
      <OfficialProfilePanel siteContext={siteContext} />
      <WebsiteStrategySummaryCard siteContext={siteContext} overviewError={overviewError} onGo={onGo} activeVersion={currentActive ? currentActive.version : null} />

      {tab === 'lifecycle' && currentActive && <div className="muted small" data-ms="lifecycle-note">Chiến lược v{currentActive.version} vẫn đang dùng trong khi xem đề xuất hoặc bản nháp ở đây.</div>}
      {tab === 'lifecycle' && (
        <div className="stack" data-ms="lifecycle">
          {lifecycle === 'loading' && <StrategySkeleton />}
          {showOrientation && fndStatus && (
            <OrientationStep
              key={`orient-${siteId}`}
              siteId={siteId}
              siteLabel={siteLabel}
              siteContext={siteContext}
              dataLanguage={dataLanguage}
              provider={provider}
              providerKind={providerKind}
              status={fndStatus}
              busy={busy}
              act={act}
              runner={runner}
              localError={orientError}
              onLocalError={setOrientError}
              onRefresh={(opts) => load({ soft: true, keepMsg: !!(opts && opts.keepMsg) })}
              onGo={onGo}
              onConfirmed={() => { if (onLifecycleChanged) onLifecycleChanged(); }}
              confirmLabel="Xác nhận Master Strategy"
            />
          )}
          {!showOrientation && fndStatus && (
            <StrategyAdditions
              key={`additions-${siteId}`}
              siteId={siteId}
              status={fndStatus}
              dataLanguage={dataLanguage}
              provider={provider}
              providerKind={providerKind}
              busy={busy}
              runner={runner}
              act={act}
              onLocalError={setOrientError}
              onRefresh={(opts) => load({ soft: true, keepMsg: !!(opts && opts.keepMsg) })}
            />
          )}
          {lifecycle === 'empty' && !showOrientation && (
            <div className="card stack" data-ms="empty">
              <b>Chưa thể tạo Master Strategy</b>
              <div className="muted">Tạo 5 chủ đề chiến lược cần Industry Context đã hoàn tất và Website Direction đã xác nhận cho cụm.</div>
              <div className="small">Lifecycle: <b>{(fndStatus && fndStatus.lifecycle) || (fndStatus && fndStatus.state) || '—'}</b></div>
              {onGo && <button className="primary" onClick={() => onGo('industry')}>Mở Industry Context</button>}
              {legacyDraft && draft && <StrategyPreview body={draft.body} title={`Lịch sử draft v${draft.version} (phương pháp cũ) — không dùng để duyệt`} />}
            </div>
          )}
          {lifecycle === 'orientation_confirmed' && (
            <div className="card stack" data-ms="orientation-confirmed">
              <b>Master Strategy đã xác nhận</b>
              <div className="muted">Các phân hệ tăng trưởng mở sau khi Keyword Foundation được duyệt và kiểm tra.</div>
              {currentActive && <StrategyPreview body={currentActive.body} title={`Directions đã xác nhận · v${currentActive.version}`} />}
              <StrategyScopeRadar body={(currentActive && currentActive.body) || (fndStatus?.strategy_init?.draft) || {}} metrics={skillMetrics} catalogNodes={catalogNodes} confirmed />
              {onGo && <button className="primary" onClick={() => onGo('foundation')} data-act="next-foundation">Tiếp theo · Keyword Foundation →</button>}
            </div>
          )}
          {lifecycle === 'surveying' && (
            <div className="card stack" data-ms="surveying">
              <b>Đang khảo sát Keyword</b>
              <div className="progress"><div className="bar" style={{ width: `${Math.min(100, cov.percent || 0)}%` }} /></div>
              <div className="small">{cov.evaluated ?? 0}/{cov.inventory_total ?? '—'} từ khóa · {PHASE[(runner && runner.phase) || 'survey']}</div>
              <div className="muted">Form chiến lược chưa mở — chờ Agent hoàn tất khảo sát.</div>
              {currentDraft && <StrategyPreview body={currentDraft.body} title={`Preview bản nháp tạm (v${currentDraft.version}) — chưa dùng để duyệt`} />}
            </div>
          )}
          {lifecycle === 'synthesizing' && (
            <div className="card stack" data-ms="synthesizing">
              <b>Đang tổng hợp & soạn Master Strategy</b>
              <div className="muted">{PHASE[(runner && runner.phase) || 'synthesize']}. Bản nháp sẽ xuất hiện khi Agent hoàn tất — không nhập tay trong bước này.</div>
              {currentDraft && <StrategyPreview body={currentDraft.body} title={`Preview v${currentDraft.version}`} />}
            </div>
          )}
          {lifecycle === 'draft' && currentDraft && (
            <div className="stack" data-ms="draft-ready">
              <div className="banner small">Bản nháp v{currentDraft.version} chờ duyệt{currentDraft.provenance && currentDraft.provenance.source ? ` · ${currentDraft.provenance.source}` : ''}</div>
              {!editDraft && (
                <>
                  <StrategyPreview body={currentDraft.body} title="Xem trước bản nháp" />
                  <StrategyScopeRadar body={currentDraft.body} metrics={skillMetrics} catalogNodes={catalogNodes} />
                  <div className="row">
                    <button className="primary" disabled={busy} onClick={() => setEditDraft(true)} data-act="open-draft-editor">Chỉnh sửa & duyệt</button>
                    <button disabled={busy || !(currentDraft.body.directions || []).some((d) => d.name && d.status !== 'paused')} onClick={() => act(() => unwrap(api.foundation.strategyActivate(siteId, currentDraft.version)), `Đã kích hoạt v${currentDraft.version}.`)} data-act="activate-from-preview">Duyệt nhanh (không sửa)</button>
                  </div>
                </>
              )}
              {editDraft && <DraftEditor key={`d${currentDraft.version}`} base={currentDraft} isDraft hydrated siteId={siteId} siteContext={siteContext} dataLanguage={dataLanguage} provider={provider} busy={busy} act={act} onActivated={() => { setTab('active'); setEditDraft(false); }} />}
            </div>
          )}
          {lifecycle === 'active' && currentActive && (
            <div className="stack">
              <div className="banner small ok">Đang hiệu lực · revision v{currentActive.version}</div>
              <StrategyScopeRadar body={currentActive.body} metrics={skillMetrics} catalogNodes={catalogNodes} confirmed />
              <ActiveStrategy key={`active-${siteId}`} expansion={fndStatus ? expansionGate(fndStatus) : null} s={currentActive} siteId={siteId} dataLanguage={dataLanguage} provider={provider} busy={busy} act={act} hasDraft={!!currentDraft} onEdit={() => { setTab('draft'); setEditDraft(true); }} />
            </div>
          )}
        </div>
      )}

      {tab === 'active' && !loading && (currentActive
        ? <div className="stack" data-ms="active-first">
          <ActiveStrategy key={`active-tab-${siteId}`} expansion={fndStatus ? expansionGate(fndStatus) : null} s={currentActive} siteId={siteId} dataLanguage={dataLanguage} provider={provider} busy={busy} act={act} hasDraft={!!currentDraft} onEdit={() => { pickTab('draft'); setEditDraft(true); }} />
          <StrategyScopeRadar body={currentActive.body} metrics={skillMetrics} catalogNodes={catalogNodes} confirmed />
          {fndStatus && (
            <div className="card stack" data-ms="active-proposals">
              <b>Đề xuất bổ sung</b>
              <div className="muted small">Tách khỏi chủ đề đã duyệt: chấp nhận thêm chủ đề mới hoặc bỏ đề xuất đều không sửa chủ đề đang dùng, ID và trạng thái tạm dừng.</div>
              <StrategyAdditions key={`additions-active-${siteId}`} siteId={siteId} status={fndStatus} dataLanguage={dataLanguage} provider={provider} providerKind={providerKind} busy={busy} runner={runner} act={act} onLocalError={setOrientError} onRefresh={(opts) => load({ soft: true, keepMsg: !!(opts && opts.keepMsg) })} />
            </div>
          )}
        </div>
        : <div className="card">Chưa có revision hiệu lực. {currentDraft ? 'Duyệt bản nháp ở tab Bản nháp.' : 'Tạo và xác nhận 5 chủ đề ở tab "Đề xuất & tạo mới".'}</div>)}

      {tab === 'draft' && !loading && (
        lifecycle === 'surveying' || lifecycle === 'synthesizing'
          ? <div className="card stack"><b>Chưa mở chỉnh sửa</b><div className="muted">Agent đang {lifecycle === 'surveying' ? 'khảo sát' : 'tổng hợp'}. Form nhập chiến lược chỉ mở khi có bản nháp hoàn chỉnh.</div>{currentDraft && <StrategyPreview body={currentDraft.body} />}</div>
          : currentDraft
            ? (editDraft || lifecycle === 'draft'
              ? <DraftEditor key={`${siteId}-d${currentDraft.version}`} base={currentDraft} isDraft hydrated siteId={siteId} siteContext={siteContext} dataLanguage={dataLanguage} provider={provider} busy={busy} act={act} onActivated={() => setTab('active')} />
              : <div className="stack"><StrategyPreview body={currentDraft.body} /><button onClick={() => setEditDraft(true)}>Chỉnh sửa bản nháp</button></div>)
            : currentActive
              ? <DraftEditor key={`${siteId}-from-active`} base={currentActive} isDraft={false} hydrated siteId={siteId} siteContext={siteContext} dataLanguage={dataLanguage} provider={provider} busy={busy} act={act} onActivated={() => setTab('active')} />
              : <div className="card">{legacyDraft ? 'Bản nháp hiện có thuộc phương pháp cũ, chỉ để tham khảo. Tạo bản mới ở tab "Đề xuất & tạo mới".' : 'Chưa có bản nháp. Dùng tab "Đề xuất & tạo mới" để tạo 5 chủ đề.'}</div>
      )}

      {tab === 'history' && !loading && <History siteId={siteId} history={history || []} />}
    </div>
  );
}

function ActiveStrategy({ s, siteId, dataLanguage, provider, busy, act, hasDraft, onEdit, expansion = null }) {
  const b = s.body;
  // Topic expansion needs Keyword Foundation applied + verified (shared rule; Electron main enforces it too).
  const locked = expansion && !expansion.allowed ? `Chưa thể thêm chủ đề: ${expansion.missing.join('; ')}.` : null;
  const [editing, setEditing] = useState(null);
  return (
    <div className="stack">
      <div className="card stack" data-ms="active">
        <div className="row between"><b>Revision v{s.version}</b><span className="muted small">{s.approved_at ? `duyệt ${String(s.approved_at).slice(0, 16).replace('T', ' ')}` : ''}{s.change_note ? ` · ${s.change_note}` : ''}</span></div>
        {OFFICIAL_KEYS.map((k) => <Field key={k} label={OFFICIAL_LABEL[k]} value={b[k]} />)}
        {TEXT.map(([k, l]) => <Field key={k} label={l} value={b[k]} />)}
        <Field label="Topic cốt lõi" value={b.core_topics} />
        <Field label="Topic hỗ trợ" value={b.support_topics} />
        <div className="row"><button onClick={onEdit} data-act="edit-strategy">{hasDraft ? 'Mở bản nháp' : 'Sửa (tạo bản nháp)'}</button></div>
      </div>
      <Ratio s={s} siteId={siteId} busy={busy} act={act} />
      <div className="card stack" data-ms="directions">
        <div className="row between"><b>Chủ đề chiến lược ({b.directions.filter((d) => d.status === 'active').length} đang hoạt động)</b><button disabled={busy || !!locked} title={locked || undefined} onClick={() => setEditing('new')} data-act="add-direction" data-ms-expansion-locked={locked ? '1' : undefined}>+ Thêm chủ đề</button></div>
        {editing === 'new' && <DirectionForm d={emptyDir()} busy={busy} onCancel={() => setEditing(null)} onSave={(d) => act(() => unwrap(api.foundation.direction(siteId, 'add', d)), 'Đã thêm chủ đề chiến lược.').then((r) => r && setEditing(null))} />}
        <table className="rt-table">
          <thead><tr><th>Chủ đề chiến lược</th><th>Mục tiêu</th><th>Nguồn</th><th>Trạng thái</th><th /></tr></thead>
          <tbody>{b.directions.map((d) => (
            <React.Fragment key={d.id}>
              <tr data-direction={d.id}>
                <td><b>{d.name}</b>{d.keywords_hint && d.keywords_hint.length ? <div className="muted small">{d.keywords_hint.slice(0, 6).join(', ')}</div> : null}{(d.skill_node_ids || []).length ? <div className="muted small">Nodes: {d.skill_node_ids.join(', ')}</div> : null}<div className="small" style={{ marginTop: 2 }}>{d.supports_product === true ? <span className="pill pill-ok">Hỗ trợ sản phẩm</span> : (d.supports_product === false ? <span className="pill">Không hỗ trợ sản phẩm</span> : <span className="muted">Sản phẩm: Chưa thiết lập</span>)}</div></td>
                <td className="small">{d.goal}</td>
                <td className="small">{ORIGIN[d.origin] || d.origin}</td>
                <td><span className={`pill ${d.status === 'active' ? 'pill-ok' : 'pill-unavailable'}`}>{d.status === 'active' ? 'Hoạt động' : 'Tạm dừng'}</span></td>
                <td className="row">
                  <button disabled={busy} onClick={() => setEditing(d.id)}>Sửa</button>
                  {d.status === 'active'
                    ? <button disabled={busy} onClick={() => act(() => unwrap(api.foundation.direction(siteId, 'pause', { id: d.id })), `Đã tạm dừng “${d.name}”.`)}>Tạm dừng</button>
                    : <button disabled={busy} onClick={() => act(() => unwrap(api.foundation.direction(siteId, 'resume', { id: d.id })), `Đã bật lại “${d.name}”.`)}>Bật lại</button>}
                </td>
              </tr>
              {editing === d.id && <tr><td colSpan={5}><DirectionForm d={d} busy={busy} onCancel={() => setEditing(null)} onSave={(x) => act(() => unwrap(api.foundation.direction(siteId, 'update', { ...x, id: d.id })), 'Đã cập nhật chủ đề chiến lược.').then((r) => r && setEditing(null))} /></td></tr>}
            </React.Fragment>
          ))}{b.directions.length === 0 && <tr><td colSpan={5} className="empty">Chưa có chủ đề chiến lược.</td></tr>}</tbody>
        </table>
      </div>
      {locked ? <div className="muted small" data-ms="expansion-locked">{locked}</div> : <GenDirections key={`gen-dir-${siteId}`} siteId={siteId} dataLanguage={dataLanguage} provider={provider} busy={busy} act={act} />}
    </div>
  );
}

function Ratio({ s, siteId, busy, act }) {
  const [on, setOn] = useState(s.new_article_ratio !== null && s.new_article_ratio !== undefined);
  const [v, setV] = useState(s.new_article_ratio ?? 50);
  useEffect(() => { setOn(s.new_article_ratio !== null && s.new_article_ratio !== undefined); setV(s.new_article_ratio ?? 50); }, [s.version, s.new_article_ratio]);
  const changed = on ? v !== s.new_article_ratio : s.new_article_ratio !== null && s.new_article_ratio !== undefined;
  return (
    <div className="card stack" data-ms="ratio">
      <b>Tỷ lệ bài mới / bài cũ</b>
      <label className="row small"><input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} /> Cấu hình tỷ lệ</label>
      {on && <div className="row"><input type="range" min={0} max={100} step={5} value={v} onChange={(e) => setV(Number(e.target.value))} style={{ flex: 1 }} /><span className="small"><b>{v}%</b> bài mới</span></div>}
      <button disabled={busy || !changed} onClick={() => act(() => unwrap(api.foundation.ratio(siteId, on ? v : null)), 'Đã lưu tỷ lệ.')}>Lưu tỷ lệ</button>
    </div>
  );
}

function DirectionForm({ d, onSave, onCancel, busy }) {
  const [x, setX] = useState({ ...emptyDir(), ...d });
  return (
    <div className="stack direction-form" data-ms="direction-form">
      {DIR_FIELDS.map(([k, l]) => (
        <label key={k} className="small">{l}
          {k === 'name'
            ? <input value={x.name} onChange={(e) => setX({ ...x, name: e.target.value })} />
            : <textarea rows={k === 'keywords_hint' ? 1 : 2} value={k === 'keywords_hint' ? listText(x.keywords_hint) : x[k] || ''} onChange={(e) => setX({ ...x, [k]: k === 'keywords_hint' ? toList(e.target.value) : e.target.value })} />}
        </label>
      ))}
      <label className="row small" style={{ gap: 6 }}>
        <input type="checkbox" checked={x.supports_product === true} onChange={(e) => setX({ ...x, supports_product: e.target.checked })} data-mf-supports-product="1" />
        Hỗ trợ phát triển sản phẩm
      </label>
      <div className="row"><button className="primary" disabled={busy || !x.name.trim()} onClick={() => onSave(x)}>Lưu</button><button onClick={onCancel}>Hủy</button></div>
    </div>
  );
}

/**
 * B-KF-19: follows a Provider task whose state lives in Main (same mechanism as the Keyword Foundation Benchmark).
 * Restores it on mount and on every `foundation.task` event; unmounting never cancels the task.
 */
function useMainTaskState(siteId, kind, apply) {
  useEffect(() => {
    let live = true;
    unwrap(api.foundation.taskStatus(siteId, kind)).then((st) => { if (live && st) apply(st); }).catch(() => {});
    const off = api.onEvent((ev) => { if (ev.type === 'foundation.task' && ev.kind === kind && ev.siteId === siteId) apply(ev.state); });
    return () => { live = false; if (typeof off === 'function') off(); };
  }, [siteId, kind, apply]);
}

function GenDirections({ siteId, dataLanguage, provider, busy, act }) {
  const [goal, setGoal] = useState('');
  const [res, setRes] = useState(null);
  const [running, setRunning] = useState(false);
  const [err, setErr] = useState(null);
  const [done, setDone] = useState({});
  const lastStart = useRef(null);
  const applyState = useCallback((st) => {
    setGoal(st.goal || '');
    setRunning(st.status === 'running');
    setErr(st.status === 'failed' ? st.error : null);
    if (st.status === 'done') setRes(st.result);
    if (st.startedAt !== lastStart.current) { lastStart.current = st.startedAt; setDone({}); } // a new run resets approvals
    if (st.status === 'running' || st.status === 'cancelled') setRes(null);
  }, []);
  useMainTaskState(siteId, 'directions', applyState);
  const run = async () => {
    setRunning(true); setErr(null); setRes(null); setDone({});
    try { setRes(await unwrap(api.foundation.proposeDirections({ siteId, dataLanguage, provider, goal }))); setRunning(false); } catch (e) {
      setErr(e.message);
      const st = await unwrap(api.foundation.taskStatus(siteId, 'directions')).catch(() => null);
      setRunning(!!(st && st.status === 'running')); // a duplicate start is rejected by Main; keep showing the running one
    }
  };
  return (
    <div className="card stack" data-ms="gen-directions">
      <b>Generate chủ đề mới</b>
      <textarea rows={2} placeholder="Mục tiêu (tùy chọn)" value={goal} onChange={(e) => setGoal(e.target.value)} />
      <div className="row wrap">
        <button className="primary" disabled={running || busy || !provider} onClick={run}>{running ? 'Đang nghiên cứu…' : 'Generate chủ đề mới'}</button>
        {running && <button type="button" onClick={() => unwrap(api.foundation.taskCancel(siteId, 'directions')).catch(() => {})} data-act="cancel-directions">Dừng</button>}
      </div>
      {err && <div className="banner danger small">{err}</div>}
      {res && res.proposals.map((p, i) => (
        <div key={i} className="card stack proposal">
          <div className="row between"><b>{p.name}</b>{p.duplicate_of && <span className="pill pill-error">Trùng “{p.duplicate_of.name}”</span>}</div>
          {p.goal && <div className="small">{p.goal}</div>}
          <div className="small">{p.supports_product === true ? <span className="pill pill-ok">Hỗ trợ sản phẩm</span> : (p.supports_product === false ? <span className="pill">Không hỗ trợ sản phẩm</span> : <span className="muted">Sản phẩm: Chưa thiết lập</span>)}</div>
          {done[i] ? <span className="pill pill-ok">{done[i]}</span> : (
            <div className="row">
              <button className="primary" disabled={busy} onClick={() => act(() => unwrap(api.foundation.addDirection(siteId, p, { provider, conversationId: res.conversationId })), `Đã thêm “${p.name}”.`).then((r) => r && setDone((d) => ({ ...d, [i]: 'Đã duyệt' })))}>Duyệt chủ đề này</button>
              <button onClick={() => setDone((d) => ({ ...d, [i]: 'Đã bỏ qua' }))}>Bỏ qua</button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function officialBodyFromContext(siteContext, body = {}) {
  const sc = normalizeSiteContext(siteContext) || {};
  const profile = [sc.company, sc.short_description].filter(Boolean).join('. ').trim();
  return {
    business_profile: profile || body.business_profile || '',
    industry: sc.industry || body.industry || '',
    products_services: sc.products_services || body.products_services || '',
  };
}

function DraftEditor({ base, isDraft, hydrated, siteId, siteContext, dataLanguage, provider, busy, act, onActivated }) {
  const [form, setForm] = useState({ ...Object.fromEntries(TEXT.map(([k]) => [k, ''])), core_topics: '', support_topics: '', directions: [] });
  const [note, setNote] = useState('');
  const [redraftNote, setRedraftNote] = useState('');
  const [redraft, setRedraft] = useState(null); // Main task state (B-KF-19)
  const redraftRef = useRef(null);
  const applyRedraft = useCallback((st) => {
    setRedraft(st);
    if (st.status === 'running') { setRedraftNote(st.note || ''); if (redraftRef.current) redraftRef.current.open = true; }
  }, []);
  useMainTaskState(siteId, 'redraft', applyRedraft);
  const redraftRunning = !!(redraft && redraft.status === 'running');
  useEffect(() => {
    if (!hydrated) return;
    const body = base ? base.body : {};
    setForm({
      ...Object.fromEntries(TEXT.map(([k]) => [k, body[k] || ''])),
      core_topics: listText(body.core_topics), support_topics: listText(body.support_topics),
      directions: (body.directions || []).map((d) => ({ ...d })),
    });
    setNote(isDraft && base ? base.change_note || '' : '');
  }, [hydrated, base, isDraft, siteId]);
  const body = () => ({
    ...officialBodyFromContext(siteContext, base ? base.body : {}),
    ...Object.fromEntries(TEXT.map(([k]) => [k, form[k]])),
    core_topics: toList(form.core_topics), support_topics: toList(form.support_topics),
    directions: form.directions.filter((d) => d.name.trim()),
    skill_node_ids: (base && base.body && base.body.skill_node_ids) || [],
    skill_node_reasons: (base && base.body && base.body.skill_node_reasons) || [],
  });
  const setDir = (i, patch) => setForm((f) => ({ ...f, directions: f.directions.map((d, j) => (j === i ? { ...d, ...patch } : d)) }));
  const officialOk = !!(officialBodyFromContext(siteContext, base ? base.body : {}).business_profile || '').trim();
  const canActivate = isDraft && hydrated && officialOk && form.directions.some((d) => d.name.trim() && d.status !== 'paused');
  if (!hydrated) return <StrategySkeleton />;
  return (
    <div className="stack" data-ms="draft">
      {!isDraft && base && <div className="banner small">Soạn từ v{base.version}; lưu tạo bản nháp mới.</div>}
      <div className="card stack" data-ms="strategy-fields">
        <div className="muted small">Chỉ chỉnh dữ liệu chiến lược. Hồ sơ doanh nghiệp lấy từ Official Site Configuration.</div>
        {TEXT.map(([k, l, rows]) => <label key={k} className="small">{l}<textarea rows={rows} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} data-mf={k} /></label>)}
        <label className="small">Topic cốt lõi (phẩy)<input value={form.core_topics} onChange={(e) => setForm({ ...form, core_topics: e.target.value })} /></label>
        <label className="small">Topic hỗ trợ (phẩy)<input value={form.support_topics} onChange={(e) => setForm({ ...form, support_topics: e.target.value })} /></label>
      </div>
      <div className="card stack">
        <div className="row between"><b>Chủ đề chiến lược ({form.directions.length})</b><button onClick={() => setForm((f) => ({ ...f, directions: [...f.directions, emptyDir()] }))}>+ Thêm chủ đề</button></div>
        {form.directions.map((d, i) => (
          <div key={d.id || `n${i}`} className="direction-row stack">
            <div className="row"><input value={d.name} placeholder="Tên chủ đề chiến lược" onChange={(e) => setDir(i, { name: e.target.value })} style={{ flex: 1 }} />
              <select value={d.status || 'active'} onChange={(e) => setDir(i, { status: e.target.value })}><option value="active">Hoạt động</option><option value="paused">Tạm dừng</option></select></div>
            <textarea rows={2} value={d.goal || ''} placeholder="Mục tiêu" onChange={(e) => setDir(i, { goal: e.target.value })} />
            <label className="row small" style={{ gap: 6 }}>
              <input type="checkbox" checked={d.supports_product === true} onChange={(e) => setDir(i, { supports_product: e.target.checked })} />
              Hỗ trợ phát triển sản phẩm
            </label>
          </div>
        ))}
      </div>
      <label className="small">Ghi chú<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <div className="row">
        <button disabled={busy} onClick={() => act(() => unwrap(api.foundation.strategySave(siteId, { body: body(), changeNote: note })), 'Đã lưu bản nháp.')}>Lưu bản nháp</button>
        {isDraft && <button className="primary" disabled={busy || !canActivate} onClick={() => act(() => unwrap(api.foundation.strategySave(siteId, { body: body(), changeNote: note })).then(() => unwrap(api.foundation.strategyActivate(siteId, base.version))), `Đã duyệt v${base.version}.`).then((r) => r && onActivated())}>Duyệt & kích hoạt</button>}
        {isDraft && !canActivate && <span className="muted small">{!officialOk ? 'Thiếu hồ sơ chính thức từ Site Configuration.' : 'Cần ít nhất một chủ đề chiến lược đang hoạt động.'}</span>}
      </div>
      <details className="card" ref={redraftRef}><summary>Nhờ Agent soạn lại</summary>
        <div className="stack"><textarea rows={2} value={redraftNote} onChange={(e) => setRedraftNote(e.target.value)} />
          <div className="row wrap">
            <button disabled={busy || redraftRunning || !provider} onClick={() => act(() => unwrap(api.foundation.redraftStrategy({ siteId, dataLanguage, provider, note: redraftNote })), 'Agent đã soạn lại bản nháp.')} data-act="ms-redraft">{redraftRunning ? 'Agent đang soạn lại…' : 'Soạn lại bằng Agent'}</button>
            {redraftRunning && <button type="button" onClick={() => unwrap(api.foundation.taskCancel(siteId, 'redraft')).catch(() => {})} data-act="cancel-redraft">Dừng</button>}
          </div>
          {redraft && redraft.status === 'done' && !busy && <span className="muted small" data-ms="redraft-done">Agent đã soạn lại bản nháp ({String(redraft.finishedAt || '').slice(11, 19)}).</span>}
          {redraft && redraft.status === 'failed' && !busy && <div className="banner danger small" data-ms="redraft-error">{redraft.error}</div>}</div>
      </details>
    </div>
  );
}

function History({ siteId, history }) {
  const [open, setOpen] = useState(null);
  const [view, setView] = useState(null);
  useEffect(() => { if (open) unwrap(api.foundation.strategy(siteId, open)).then((d) => setView(d.version)).catch(() => setView(null)); }, [open, siteId]);
  const STATUS = { active: ['Hiệu lực', 'pill-ok'], draft: ['Nháp', 'pill-partial'], superseded: ['Đã thay thế', 'pill-unavailable'], withdrawn: ['Thu hồi', 'pill-unavailable'] };
  return (
    <div className="card stack" data-ms="history">
      <table className="rt-table">
        <thead><tr><th>Revision</th><th>Trạng thái</th><th>Ghi chú</th><th /></tr></thead>
        <tbody>{history.map((h) => {
          const [l, c] = STATUS[h.status] || [h.status, ''];
          return <tr key={h.version}><td>v{h.version}</td><td><span className={`pill ${c}`}>{l}</span></td><td className="small">{h.change_note || ''}</td><td><button onClick={() => setOpen(h.version)}>Xem</button></td></tr>;
        })}</tbody>
      </table>
      {view && <StrategyPreview body={view.body} title={`Revision v${view.version}`} />}
    </div>
  );
}

function WebsiteStrategySummaryCard({ siteContext, overviewError, onGo, activeVersion = null }) {
  const ind = siteContext && siteContext.industry_context;
  const ws = ind && ind.confirmed_website_strategy;
  const direction = (ws && ws.direction) || (ind && ind.confirmed_group_direction) || null;
  const criteria = ws && Array.isArray(ws.criteria) && ws.criteria.length === 5 ? ws.criteria : null;

  return (
    <div className="card stack small" data-ms="website-strategy-summary">
      <div className="row between wrap">
        <div className="row" style={{ gap: 8, alignItems: 'center' }}>
          <b>Website Direction của website này</b>
          <span className={`pill ${direction ? 'pill-ok' : 'pill-partial'}`}>
            {overviewError ? 'Lỗi tải ngữ cảnh' : (direction ? 'Đã xác nhận' : 'Chưa xác nhận')}
          </span>
        </div>
        {onGo && (
          <button type="button" className="link" onClick={() => onGo('website-strategy')} data-act="open-website-strategy">
            Mở Website Direction →
          </button>
        )}
      </div>
      {overviewError ? (
        <div className="banner warn small">Không tải được Official Site Context ({overviewError}) — không suy diễn trạng thái Website Direction.</div>
      ) : !direction ? (
        <div className="muted small" data-ms-direction-missing="1">
          Website Direction của website này chưa được xác nhận (đang là bản nháp).
          {activeVersion != null
            ? ` Master Strategy v${activeVersion} đang dùng vẫn có hiệu lực; chỉ việc tạo Master Strategy mới cần Website Direction đã xác nhận cho cả cụm.`
            : ' Tạo Master Strategy cần Website Direction đã xác nhận cho cả cụm.'}
        </div>
      ) : (
        <>
          <div className="small">{direction}</div>
          {criteria ? (
            <div className="stack" style={{ gap: 6 }}>
              <div style={{ display: 'flex', height: 14, borderRadius: 4, overflow: 'hidden', background: '#f1f5f9' }}>
                {WEBSITE_STRATEGY_CRITERIA.map((meta) => {
                  const row = criteria.find((c) => c.id === meta.id);
                  const w = row ? Number(row.weight) : 0;
                  if (w <= 0) return null;
                  return (
                    <div
                      key={meta.id}
                      title={`${meta.label}: ${w}%`}
                      style={{
                        width: `${w}%`,
                        background: meta.color,
                        color: '#fff',
                        fontSize: 10,
                        fontWeight: 600,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      {w >= 10 ? `${w}%` : ''}
                    </div>
                  );
                })}
              </div>
              <div className="stack" style={{ gap: 3 }}>
                {WEBSITE_STRATEGY_CRITERIA.map((meta) => {
                  const row = criteria.find((c) => c.id === meta.id);
                  if (!row) return null;
                  return (
                    <div key={meta.id} className="row small" style={{ gap: 8, alignItems: 'baseline' }}>
                      <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: meta.color, flexShrink: 0 }} />
                      <b style={{ minWidth: 76 }}>{meta.label} ({row.weight}%)</b>
                      <span className="muted">{row.direction}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="muted small">Chưa thiết lập tỷ trọng 5 tiêu chí.</div>
          )}
        </>
      )}
    </div>
  );
}
