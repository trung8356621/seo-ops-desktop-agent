import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, unwrap } from '../api';
import { RadarChart } from './industry/charts/RadarChart';
import { ClassificationBuckets } from './ClassificationBuckets';

/**
 * Keyword Foundation — Step 2 only (Keyword Audit / Coverage / Alignment).
 * Step 1 (5 Directions) lives in Master Strategy. Do not unlock Foundation early to fix navigation.
 */
const STATE = {
  not_started: ['Chưa khởi tạo', 'pill-partial'], surveying: ['Đang khảo sát', 'pill-partial'], review: ['Chờ duyệt', 'pill-plan-approved'],
  applying: ['Đang áp dụng', 'pill-partial'], ready: ['Đã sẵn sàng', 'pill-ok'], unavailable: ['Backend chưa hỗ trợ', 'pill-error'],
};
const RUN = { idle: 'Chưa chạy', running: 'Đang chạy', paused: 'Đã tạm dừng', interrupted: 'Bị gián đoạn', done: 'Đã khảo sát xong', error: 'Lỗi' };
const PHASE = {
  starting: 'Preparing', context: 'Loading Context', survey: 'Agent running / Validating', synthesize: 'Synthesize',
  strategy: 'Persisting summary', review: 'Manager Review (sau full survey)', error: 'Dừng do lỗi',
};
/** B3 — confirmation text of "Khảo sát lại toàn bộ". Nothing is deleted; applied data is not touched. */
const RESTART_CONFIRM = (runRef) => [
  `Khảo sát lại toàn bộ sẽ THAY THẾ run hiện tại${runRef ? ` (${runRef})` : ''} bằng một run mới.`,
  '',
  '- Kết quả nghiên cứu CHƯA Apply của run hiện tại sẽ không còn xem, duyệt hay áp dụng được qua workflow thông thường.',
  '- Dữ liệu chính thức đã Apply (Topic, Quarantine, Tag) không bị thay đổi.',
  '- Dữ liệu lịch sử không bị xóa.',
  '',
  'Tiếp tục?',
].join('\n');
const TAG_STEP = {
  migrate: 'Server chưa có Canonical Tags (migration chưa áp dụng).',
  skill_catalog: 'Cần Skill Catalog active trước khi Generate Tags.',
  generate_tags: 'Chạy Generate Tags cho các Topic chưa có Tag.',
  review_tags: 'Xử lý Tag Review (giữ hoặc gộp) trước khi khảo sát.',
};
const CATS = [['', 'Tất cả'], ['quarantine', 'Cách ly'], ['topic', 'Chuyển Topic'], ['new_topic', 'Topic mới']];
const LSTATE = {
  retrieved: ['Chưa đánh giá', ''], evaluated: ['Giữ nguyên', ''], proposed: ['Đề xuất', 'pill-partial'], approved: ['Đã duyệt', 'pill-plan-approved'],
  rejected: ['Từ chối', 'pill-unavailable'], applied: ['Đã áp dụng', 'pill-ok'], stale: ['Dữ liệu đã đổi', 'pill-error'], failed: ['Lỗi áp dụng', 'pill-error'],
};
const QUALITY = {
  CTA_ANCHOR: 'Anchor kêu gọi', GENERIC_ANCHOR: 'Anchor chung chung', MALFORMED_TEXT: 'Văn bản lỗi', ENCODING_ERROR: 'Lỗi mã hóa',
  SENTENCE_LIKE: 'Giống câu văn', DUPLICATE_VARIANT: 'Biến thể trùng', TRAILING_SEQUENCE_NUMBER: 'Số thứ tự cuối', LANGUAGE_MISMATCH: 'Sai ngôn ngữ',
};
const RELEVANCE = {
  core: 'Cốt lõi', support: 'Hỗ trợ', support_expertise: 'Hỗ trợ chuyên môn', support_traffic: 'Hỗ trợ traffic',
  peripheral: 'Ngoại vi', peripheral_valuable: 'Ngoại vi có giá trị', off_strategy: 'Không phù hợp', junk: 'Rác / lỗi',
};
const CHECK = {
  survey_complete: 'Đã khảo sát toàn bộ từ khóa', decisions_made: 'Mọi đề xuất đã được duyệt hoặc từ chối', apply_complete: 'Đã áp dụng xong (không còn lỗi / dữ liệu đổi)',
  strategy_active: 'Master Strategy đang hiệu lực', quarantine_recorded: 'Cách ly đã ghi nhận đủ', clean_scope_verified: 'Phạm vi tăng trưởng sạch đã kiểm tra',
};
const ERR = { phrase_changed_since_survey: 'Từ khóa đã đổi sau khi khảo sát — cần khảo sát lại', keyword_deleted: 'Từ khóa không còn tồn tại' };
const WEBSITE_TYPE = { news: 'News', production: 'Manufacturer', 'e-commerce': 'Ecommerce' };

const sum = (o) => Object.values(o || {}).reduce((a, b) => a + b, 0);
const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function roleLabel(roles) {
  if (!roles || !roles.length) return '—';
  const set = new Set(roles.map((r) => String(r).toLowerCase()));
  if (set.has('focus') && set.has('anchor')) return 'Focus + Anchor';
  if (set.has('focus')) return 'Focus';
  if (set.has('anchor')) return 'Anchor';
  return roles.join(', ');
}
function seoTarget(i) {
  return i.seo_target_title || i.seo_target_url || (i.focus_article && i.focus_article.title) || i.target_url || (i.page && (i.page.title || i.page.url)) || '—';
}
function pageTypeOf(i) { return i.page_type || (i.page && i.page.type) || '—'; }
function topicCell(i) {
  if (i.topic_name) return i.topic_name;
  if (i.topic && typeof i.topic === 'object' && i.topic.name) return i.topic.name;
  if (typeof i.topic === 'string') return i.topic;
  return '—';
}

function countBag(block) {
  if (!block || typeof block !== 'object') return { total: null, returned: 0, truncated: false, items: [], availability: 'unknown', source: null, note: null };
  const all = Array.isArray(block.items) ? block.items : (Array.isArray(block) ? block : []);
  const preview = Array.isArray(block.preview) ? block.preview : all.slice(0, block.preview_limit || 20);
  const total = n(block.total);
  const returned = n(block.returned) ?? all.length;
  return {
    total: total != null ? total : all.length,
    returned,
    truncated: !!(block.truncated || (total != null && total > preview.length)),
    items: preview,
    availability: block.availability || (total > 0 || all.length ? 'available' : 'empty'),
    source: block.source || null,
    note: block.note || null,
    tree: block.tree || block.product_cat_tree || null,
    applicable: block.applicable,
  };
}

function Stat({ label, value, hint }) {
  return (
    <div className="small" data-stat={label}>
      <div className="muted">{label}</div>
      <div><b>{value == null || value === '' ? '—' : value}</b>{hint ? <span className="muted"> · {hint}</span> : null}</div>
    </div>
  );
}

function PreviewList({ title, block, renderItem }) {
  const c = countBag(block);
  let headline = '—';
  if (c.availability === 'empty' && (c.total === 0 || c.total == null)) headline = '0 (không có dữ liệu)';
  else if (c.truncated) headline = `${c.total} tổng · xem trước ${c.returned}`;
  else headline = String(c.total ?? c.returned);
  return (
    <details className="stack small" data-fnd-preview={title}>
      <summary><b>{title}</b>: {headline}{c.source ? <span className="muted"> · nguồn {c.source}</span> : null}</summary>
      {c.note && <div className="muted">{c.note}</div>}
      {c.tree && <div className="muted">product_cat: root {c.tree.root_product_cat ?? '—'} · child {c.tree.child_product_cat ?? '—'} · tổng {c.tree.product_cat_total ?? '—'}</div>}
      {c.items.length === 0 ? <div className="muted">Không có mục để xem trước.</div> : (
        <ul className="compact-list">{c.items.slice(0, 12).map((it, i) => <li key={i}>{renderItem(it)}</li>)}</ul>
      )}
      {c.truncated && <div className="muted">Đang hiển thị bản xem trước — không phải toàn bộ danh sách.</div>}
    </details>
  );
}

function SkillMetricsStrip({ metrics, surveyPartial = false }) {
  if (!metrics) return null;
  if (metrics.available === false) {
    return <div className="banner warn small" data-fnd="skill-metrics-missing">Skill metrics chưa sẵn sàng — không hiển thị 0% giả.</div>;
  }
  const ic = metrics.industry_coverage || {};
  const exp = metrics.expansion || {};
  const ia = metrics.industry_alignment || {};
  const survey = metrics.survey || {};
  if (survey.status === 'unavailable' || !metrics.run_ref) {
    return <div className="banner warn small" data-fnd="skill-metrics-unavailable">SEO Skill Map: Unavailable — run hiện tại chưa có assessment. Không dùng Coverage lịch sử và không giả lập 0%.</div>;
  }
  const partial = surveyPartial || ic.partial === true;
  return (
    <div className="card stack small" data-fnd="skill-metrics">
      <b>SEO Skill / Alignment Metrics</b>
      <div className="muted small" data-fnd="skill-survey-coverage">
        {survey.status === 'complete' ? 'Coverage chính thức' : 'Partial Coverage'} · {survey.evaluated ?? 0}/{survey.inventory_total ?? '—'} Keyword đã đánh giá
      </div>
      <div className="row wrap gap">
        <Stat
          label="Industry Coverage"
          value={ic.available && ic.ratio != null ? `${Math.round(ic.ratio * 100)}%` : 'chưa có'}
          hint={ic.available ? `${ic.numerator}/${ic.denominator}${partial ? ' · partial' : ''}` : (ic.reason || 'unavailable')}
        />
        <Stat label="Core" value={ia.available ? (ia.counts?.core ?? '—') : '—'} />
        <Stat label="Discovery" value={ia.available ? (ia.counts?.discovery ?? '—') : '—'} />
        <Stat label="Breakout" value={ia.available ? (ia.counts?.breakout ?? '—') : '—'} hint="Breakout ≠ lỗi" />
        <Stat label="Outside" value={ia.available ? (ia.counts?.outside ?? '—') : '—'} />
        <Stat label="Unclassified" value={ia.available ? (ia.counts?.unclassified ?? '—') : '—'} hint="≠ Outside" />
      </div>
      {partial && <div className="muted small">Coverage trong survey đang partial — chưa đủ inventory evaluated.</div>}
      {exp.triggered ? (
        <div className="banner warn small">
          Coverage ≥ 90% — có thể đề xuất mở rộng Industry Knowledge. Không tự gọi Provider.
        </div>
      ) : (
        <div className="muted small">{exp.note || 'Expansion trigger chưa đủ điều kiện.'}</div>
      )}
    </div>
  );
}

export function WebsiteOverview({ overview, status, runner, loading, skillMetrics }) {
  // Classification buckets never depend on the (heavy) Overview payload: they stay visible while it loads or fails.
  if (loading) return <div className="stack"><div className="card skeleton" data-fnd="overview-loading">Đang tải Website Overview…</div><ClassificationBuckets metrics={skillMetrics} scope="website-overview" /></div>;
  if (!overview) return <div className="stack"><div className="banner warn small" data-fnd="overview-missing">Chưa tải được Website Overview.</div><ClassificationBuckets metrics={skillMetrics} scope="website-overview" /></div>;
  const sc = overview.site_context || {};
  const roles = overview.inventory_roles || overview.role_breakdown || {};
  const dist = sc.content_distribution || {};
  const typeLabel = sc.website_type_label || WEBSITE_TYPE[sc.website_type] || sc.website_type || '—';
  const cov = (status && status.coverage) || {};
  const surveyDone = !!(cov.inventory_total > 0 && (cov.evaluated || 0) >= cov.inventory_total && (cov.pending || 0) === 0);
  let phase = runner && runner.phase ? (PHASE[runner.phase] || runner.phase) : null;
  if (!phase && status) {
    if (!surveyDone && (status.state === 'surveying' || status.state === 'review')) phase = 'Đang khảo sát';
    else if (STATE[status.state]) phase = STATE[status.state][0];
  }
  if (runner && runner.phase === 'review' && !surveyDone) phase = PHASE.survey;
  const orientation = (runner && runner.analysis_orientation) || (sc.discovery_strategy ? `Chiến lược discovery: ${sc.discovery_strategy}` : 'Định hướng khảo sát theo Official Site Context + Focus/Anchor inventory');
  return (
    <div className="card stack" data-fnd="website-overview">
      <div className="row between">
        <b>Website Overview</b>
        <span className="muted small">{sc.identity && sc.identity.domain ? sc.identity.domain : (overview.site_ref || '')}</span>
      </div>
      <SkillMetricsStrip metrics={skillMetrics} surveyPartial={!surveyDone} />
      {skillMetrics && skillMetrics.run_ref && skillMetrics.node_coverage && (skillMetrics.node_coverage.nodes || []).filter((n) => n.applicable !== false && n.coverage != null).length >= 3 && (
        <div className="stack small" data-fnd="overview-radar">
          <b>SEO Skill Map (Coverage thực — Skill Node)</b>
          <RadarChart
            axes={(skillMetrics.node_coverage.nodes || [])
              .filter((n) => n.applicable !== false)
              .slice(0, 12)
              .map((n) => ({
                id: n.node_id,
                label: n.name || n.node_id,
                fullName: n.name || n.node_id,
                value: n.coverage == null ? null : Number(n.coverage),
                note: n.status === 'unavailable' ? 'Chưa đủ idea units' : (n.status || ''),
              }))}
          />
        </div>
      )}
      <ClassificationBuckets metrics={skillMetrics} scope="website-overview" />
      <div className="row wrap gap" data-fnd="overview-identity">
        <Stat label="Loại website" value={typeLabel} />
        <Stat label="Doanh nghiệp" value={sc.company} />
        <Stat label="Ngôn ngữ chính" value={sc.primary_language || 'theo Site Configuration'} />
        <Stat label="Ngành / ngữ cảnh" value={sc.industry} />
      </div>
      {sc.short_description && <div className="muted small">{sc.short_description}</div>}
      <div className="row wrap gap" data-fnd="overview-inventory">
        <Stat label="Tổng Keyword" value={n(overview.inventory_total) ?? n(roles.total)} />
        <Stat label="Focus-only" value={n(roles.focus_only)} />
        <Stat label="Anchor-only" value={n(roles.anchor_only)} />
        <Stat label="Focus + Anchor" value={n(roles.focus_and_anchor)} />
        <Stat label="Topic" value={n(overview.topics_total)} hint={overview.keywords_in_topic != null ? `${overview.keywords_in_topic} KW có Topic` : null} />
        {dist.available && <Stat label="Article / post" value={n(dist.posts)} />}
        {(sc.website_type === 'production' || sc.website_type === 'e-commerce' || dist.product_categories != null) && (
          <Stat label="product_cat (phân phối)" value={n(dist.product_categories)} hint={n(dist.products) != null ? `${dist.products} product` : null} />
        )}
      </div>
      <div className="row wrap gap" data-fnd="overview-progress">
        <Stat label="Tiến độ khảo sát" value={`${cov.percent ?? 0}%`} hint={cov.inventory_total != null ? `${cov.evaluated ?? 0}/${cov.inventory_total}` : null} />
        <Stat label="Exported" value={runner && runner.progress ? (runner.progress.exported ?? '—') : '—'} />
        <Stat label="Evaluated local" value={runner && runner.progress ? (runner.progress.evaluated_local ?? '—') : '—'} />
        <Stat label="Partial saved" value={runner && runner.progress ? (runner.progress.partial_saved ?? 0) : 0} />
        <Stat label="Synced" value={runner && runner.progress ? (runner.progress.synced ?? '—') : '—'} />
        <Stat label="Pending sync" value={runner && runner.progress ? (runner.progress.pending_sync ?? 0) : 0} />
        <Stat label="Remaining" value={runner && runner.progress && runner.progress.remaining != null ? runner.progress.remaining : (cov.pending ?? '—')} />
        <Stat label="Đề xuất chờ duyệt" value={(cov.by_state && cov.by_state.proposed) || cov.proposed || 0} />
        <Stat label="Pha hiện tại" value={phase || (status && STATE[status.state] ? STATE[status.state][0] : '—')} />
        <Stat label="Batch / model" value={runner && runner.lastBatch != null ? `#${runner.lastBatch}` : '—'} hint={runner && runner.modelPin ? (runner.modelPin.modelName || runner.modelPin.model || 'default') : null} />
      </div>
      {runner && runner.incompatible_classification && (
        <div className="banner warn small" data-fnd="classification-incompat">
          Classification không tương thích ({runner.classification_policy} → {runner.target_classification_policy}). Giữ run baseline; Owner tạo run V2 (restart) — không trộn methodology.
        </div>
      )}
      <div className="small"><b>Định hướng khảo sát:</b> {orientation}</div>
      <PreviewList title="Important Pages (root)" block={sc.important_pages} renderItem={(p) => `${p.title || p.keyword || '—'}${p.page_type ? ` · ${p.page_type}` : ''}${p.url ? ` · ${p.url}` : ''}`} />
      <PreviewList title="Verified product_cat (mọi cấp)" block={sc.verified_product_cats} renderItem={(p) => `${p.name || '—'} · parent ${p.parent_term_id ?? '—'} · depth ${p.depth ?? '—'}${p.focus_keyword && p.focus_keyword.phrase ? ` · FK ${p.focus_keyword.phrase}` : ''}`} />
      <PreviewList title="Domain Link List" block={sc.domain_link_list} renderItem={(p) => `${p.keyword || '—'}${p.link ? ` → ${p.link}` : ''}`} />
      <PreviewList title="Topics" block={sc.topics} renderItem={(p) => `${p.name || '—'} (${p.keyword_count ?? 0} KW)`} />
      <div className="muted small">UI chỉ xem trước; Agent nhận đủ domain_link_list / verified_product_cats / topics (không cắt 20 mục).</div>
    </div>
  );
}

const LIFE = {
  not_started: 'Chưa khởi tạo', awaiting_industry: 'Chờ Industry Context', industry_confirmed: 'Đã xác nhận ngành', awaiting_orientation_confirm: 'Chờ duyệt định hướng', orientation_confirmed: 'Đã xác nhận định hướng',
  keyword_audit: 'Đang Keyword Audit', keyword_review: 'Chờ duyệt Keyword/Topic', applying: 'Đang Apply', growth_ready: 'Growth Agent Ready',
};

export function FoundationView({ siteId, dataLanguage, provider, providers = [], siteLabel, onGo, onUnlocked }) {
  const [status, setStatus] = useState(null);
  const [runner, setRunner] = useState(null);
  const [overview, setOverview] = useState(null);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [skillMetrics, setSkillMetrics] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [strategy, setStrategy] = useState(null);
  const [step, setStep] = useState(0);
  const loadGen = useRef(0);
  const providerKind = useMemo(() => {
    const p = (providers || []).find((x) => x.id === provider);
    return (p && (p.kind || p.providerKind)) || 'acp';
  }, [providers, provider]);

  const load = useCallback(async ({ soft = false, keepMsg = false } = {}) => {
    const gen = ++loadGen.current;
    if (!soft && !keepMsg) setMsg(null);
    const [s, r, st, ov, mx] = await Promise.all([
      unwrap(api.foundation.status(siteId)),
      unwrap(api.foundation.runner(siteId)),
      unwrap(api.foundation.strategy(siteId)).catch(() => null),
      unwrap(api.foundation.overview(siteId)).catch(() => null),
      unwrap(api.foundation.metrics(siteId)).catch(() => null),
    ]);
    if (gen !== loadGen.current) return s;
    setStatus(s); setRunner(r); setStrategy(st); setOverview(ov); setSkillMetrics(mx); setOverviewLoading(false);
    return s;
  }, [siteId]);

  useEffect(() => {
    loadGen.current += 1;
    setStatus(null); setRunner(null); setStrategy(null); setOverview(null); setSkillMetrics(null); setOverviewLoading(true); setMsg(null);
    load().catch((e) => { setMsg(e.message); setOverviewLoading(false); });
  }, [load]);

  const reloadTimer = useRef(null);
  useEffect(() => api.onEvent((ev) => {
    if (ev.type === 'foundation.progress' && ev.siteId === siteId) {
      setRunner((cur) => ({ ...(cur || {}), ...ev.checkpoint, live: ev.checkpoint.status === 'running' }));
      clearTimeout(reloadTimer.current);
      // Soft refresh must not wipe runner.error / parse banners.
      reloadTimer.current = setTimeout(() => load({ soft: true, keepMsg: true }).catch(() => {}), 800);
    }
  }), [siteId, load]);

  const act = async (fn, okMsg) => {
    setBusy(true); setMsg(null);
    try {
      const r = await fn();
      if (okMsg) setMsg(typeof okMsg === 'function' ? okMsg(r) : okMsg);
      const s = await load({ soft: true, keepMsg: true });
      if (s && s.unlocked && onUnlocked) onUnlocked();
      return r;
    } catch (e) { setMsg(e.message); return null; } finally { setBusy(false); }
  };

  const runPayload = (extra = {}) => ({ siteId, dataLanguage, provider, providerKind, ...extra });

  const needsReinit = status && (status.legacy_execution || status.requires_reinit || (status.reasons || []).includes('methodology_outdated'));
  const canAudit = !!(status && status.strategy_init && status.strategy_init.can_start_keyword_audit);
  const runRef = status && status.run_ref; // null when legacy_execution isolated
  const step1Done = !!(status && status.strategy_init && status.strategy_init.state === 'confirmed');
  useEffect(() => {
    if (!status) return;
    const ind = status.industry_init || {};
    const industryReady = !!(ind.step0_ready || ind.can_start_strategy || (ind.ready && ind.catalog_ready));
    // Foundation UI is Step 2 only — never park the Manager on a locked Step 1 here.
    if (step1Done && (runRef || canAudit)) setStep(2);
    else if (!industryReady) setStep(0);
    else setStep(2);
  }, [status, runRef, canAudit, step1Done]);
  if (!status) {
    return <div className="stack" data-view="foundation"><h3>Keyword Foundation</h3>{msg ? <div className="banner danger small">{msg}</div> : <div className="muted">Đang tải…</div>}</div>;
  }

  // Prefer current coverage; fall back to legacy_run / runner so prep failures never paint a false 0/0.
  const cov = status.coverage
    || (status.legacy_run && status.legacy_run.coverage)
    || (runner && runner.coverage)
    || {};
  const displayRunRef = runRef || (status.legacy_run && status.legacy_run.run_ref) || (runner && runner.runRef) || null;
  const execProvider = (runner && runner.provider) || provider;
  const execProviderKind = (runner && runner.providerKind) || providerKind;
  const [stLabel, stCls] = STATE[status.state] || [status.state, ''];
  const running = runner && runner.live;
  const directions = new Map(((strategy && (strategy.draft || strategy.active) && (strategy.draft || strategy.active).body.directions) || []).map((d) => [d.id, d.name]));
  const surveyComplete = !!(cov.inventory_total > 0 && (cov.evaluated || 0) >= cov.inventory_total && (cov.pending || 0) === 0);
  const runnerReadyForReview = !!(runner && (runner.status === 'done' || runner.phase === 'review') && !runner.live && !runner.error);
  const showManagerReview = !!(runRef && surveyComplete && runnerReadyForReview);
  // retrieved-only / mid-survey must not surface as Manager Review.
  const life = (!surveyComplete && (status.state === 'surveying' || status.lifecycle === 'keyword_review'))
    ? (LIFE.keyword_audit || 'Đang Keyword Audit')
    : (LIFE[status.lifecycle] || status.lifecycle || stLabel);
  const activeVer = status.strategy && status.strategy.active_version;
  const pendingEval = Math.max(0, (cov.retrieved || 0) - (cov.evaluated || 0));
  const quota = runner && runner.status === 'error' && runner.errorKind === 'provider_quota_exhausted' ? (runner.providerQuota || {}) : null;
  const quotaResetAt = quota && quota.reset_at ? new Date(quota.reset_at) : null;
  const runBtnLabel = runner && (runner.status === 'error' || runner.status === 'interrupted')
    ? quota
      ? `Retry sau khi quota khôi phục${runner.lastBatch ? ` (lô #${runner.lastBatch})` : ''}`
      : runner.errorKind === 'deferred_unresolved'
        ? `Retry ${runner.deferredCount || ''} Keyword bị hoãn`
      : (pendingEval > 0
      ? `Retry ${pendingEval} Keyword chưa evaluate`
      : (runner.lastBatch ? `Retry từ ledger (lô gần #${runner.lastBatch})` : 'Retry khảo sát'))
    : (runRef ? 'Tiếp tục khảo sát' : 'Bắt đầu Keyword Audit');

  return (
    <div className="stack" data-view="foundation">
      <div className="row between">
        <h3>Keyword Foundation · Step 2 · {siteLabel}</h3>
        <span className={`pill ${stCls}`} data-fnd="state">{life}{status.unlocked ? ' · Growth mở' : ''}</span>
      </div>
      {msg && <div className="banner small" data-fnd="msg">{msg}</div>}
      {needsReinit && (
        <div className="banner warn stack small" data-fnd="reinit">
          <div>Checkpoint phương pháp cũ{status.legacy_run?.run_ref ? ` · ${status.legacy_run.run_ref}` : (status.methodology_version ? ` · ${status.methodology_version}` : '')} — hiện tại {status.current_methodology || 'two-stage'}. Không resume tự động. Giữ lịch sử; hoàn tất Step 1 tại Master Strategy rồi chạy Step 2 mới tại đây.</div>
        </div>
      )}
      {(status.reasons || []).includes('strategy_revision_mismatch') && (
        <div className="banner danger small">Strategy revision mismatch — Direction đã đổi sau Audit. Không trộn kết quả; chạy lại Keyword Audit theo revision đã xác nhận.</div>
      )}

      <WebsiteOverview overview={overview} status={status} runner={runner} loading={overviewLoading} skillMetrics={skillMetrics} />

      <div className="tabs" data-fnd="steps">
        <button className={step === 0 ? 'on' : ''} onClick={() => setStep(0)} data-step="0">Bước 0 · Industry</button>
        <button className={step === 2 ? 'on' : ''} onClick={() => setStep(2)} data-step="2" disabled={!canAudit && !runRef && !step1Done}>Bước 2 · Keyword Audit</button>
      </div>

      {step === 0 && (
        <div className="card stack" data-fnd="step0">
          <b>Bước 0 · Industry Context</b>
          <div className="small">Bắt buộc trước Master Strategy Step 1. Industry quản lý tại menu Industry Context.</div>
          <div>Trạng thái: {status.industry_init?.state || '—'} {(status.industry_init?.step0_ready || status.industry_init?.ready) ? <span className="pill pill-ok">Ready</span> : <span className="pill pill-partial">Blocked</span>}</div>
          {status.industry_init?.industry_context_key && <div>Key: <code>{status.industry_init.industry_context_key}</code></div>}
          {(status.industry_init?.reasons || []).length > 0 && <div className="muted small">{status.industry_init.reasons.join(', ')}</div>}
          <div className="row">
            <button className="primary" onClick={() => onGo && onGo('industry')}>Mở Industry Context</button>
            {(status.industry_init?.step0_ready || status.industry_init?.can_start_strategy) && onGo && (
              <button className="primary" onClick={() => onGo('master-strategy')}>Sang Master Strategy (Step 1) →</button>
            )}
          </div>
        </div>
      )}

      {step === 2 && !canAudit && !runRef && (
        <div className="banner warn stack small" data-fnd="need-step1">
          <div>Keyword Foundation chỉ làm Step 2. Cần xác nhận Master Strategy (5 Directions) trước — menu Master Strategy đang mở.</div>
          {onGo && <button className="primary" onClick={() => onGo('master-strategy')} data-act="go-master-strategy">Mở Master Strategy →</button>}
        </div>
      )}

      {step === 2 && (canAudit || runRef) && status.strategy_init && status.strategy_init.confirmed_version && (
        <div className="banner small" data-fnd="audit-strategy">Keyword Audit dùng Strategy revision <b>v{status.strategy_init.confirmed_version}</b>{status.strategy_init.audit_strategy_version ? ` · audit gắn v${status.strategy_init.audit_strategy_version}` : ''}.</div>
      )}

      {step === 2 && (canAudit || runRef) && (
        <>
          <div className="card stack" data-fnd="coverage">
            <b>Coverage Ledger</b>
            <div className="progress"><div className="bar" style={{ width: `${Math.min(100, cov.percent || 0)}%` }} /></div>
            <div className="row small wrap">
              <span>Tổng: <b>{cov.inventory_total ?? '—'}</b></span>
              <span>Đã lấy: <b>{cov.retrieved ?? 0}</b></span>
              <span data-fnd="cov-done">Đã có kết quả: <b>{cov.evaluated ?? 0}</b>{cov.inventory_total ? `/${cov.inventory_total}` : ''}{cov.by_state ? ` (evaluated ${cov.by_state.evaluated || 0} · proposed ${cov.by_state.proposed || 0})` : ''}</span>
              <span>Đề xuất: <b>{cov.proposed ?? 0}</b></span>
              <span>Đã duyệt: <b>{cov.approved ?? 0}</b></span>
              <span>Đã áp dụng: <b>{cov.applied ?? 0}</b></span>
              <span>Còn lại: <b>{cov.pending ?? '—'}</b></span>
              <span>{cov.percent ?? 0}%</span>
            </div>
          </div>

          <div className="card stack" data-fnd="runner">
            <div className="row between">
              <b>Bước 2 · Keyword Audit ({execProvider || 'chưa chọn provider'} · {execProviderKind})</b>
              <span className="pill" data-fnd="run-status">{RUN[(runner && runner.status) || 'idle'] || runner.status}{runner && runner.phase ? ` · ${PHASE[runner.phase] || runner.phase}` : ''}</span>
              {runner && runner.modelPin && (runner.modelPin.modelName || runner.modelPin.model) && (
                <span className="muted small" data-fnd-model> · {runner.modelPin.modelName || runner.modelPin.model}{runner.modelPin.thoughtLevelName || runner.modelPin.thoughtLevel ? ` · ${runner.modelPin.thoughtLevelName || runner.modelPin.thoughtLevel}` : ''}</span>
              )}
            </div>
            <div className="muted small">
              Provider thực thi: {execProvider || '—'}{runner && runner.reasoningBatchSize ? ` · batch ${runner.reasoningBatchSize}` : ''}
              {displayRunRef ? ` · run ${displayRunRef}` : ''}. Chọn Provider ở thanh trên; Model/Thinking + Batch Size tại Settings. Không đổi Provider của run đang chạy.
            </div>
            <div className="muted small">Agent tự khảo sát toàn bộ inventory theo batch — không cần Manager duyệt từng lô. Retrieved ≠ Evaluated. Manager Review chỉ sau full survey + synthesis.</div>
            {runner && runner.reconnecting ? <div className="banner warn small" data-fnd="reconnecting">Đang thử kết nối lại SEO-OPS…</div> : null}
            {runner && runner.message ? <div className="small" data-fnd="run-msg">{runner.message}</div> : null}
            {runner && runner.contextReused ? <div className="muted small" data-fnd="ctx-reuse">Đang dùng Survey Context đã pin (cùng run/revision).</div> : null}
            {runner && (runner.batches || runner.lastBatch) ? (
              <div className="small">
                Đã xử lý {runner.batches || 0} lô
                {runner.lastBatch ? ` · lô #${runner.lastBatch}` : ''}
                {cov.retrieved != null ? ` · retrieved ${cov.retrieved}` : ''}
                {cov.evaluated != null ? ` · evaluated ${cov.evaluated}` : ''}
                {runner.deferredCount ? ` · hoãn ${runner.deferredCount} Keyword lỗi đến cuối Survey` : ''}
                {runner.updatedAt ? ` · ${String(runner.updatedAt).slice(11, 19)}` : ''}
              </div>
            ) : null}
            {runner && Array.isArray(runner.activity) && runner.activity.length > 0 && (
              <details className="small" data-fnd="activity">
                <summary>Activity ({runner.activity.length})</summary>
                <ul className="compact-list">{runner.activity.slice(-8).map((a, i) => (
                  <li key={i}>{a.at ? String(a.at).slice(11, 19) : '—'} · {a.phase || '—'} · {a.message}</li>
                ))}</ul>
              </details>
            )}
            {quota ? (
              <div className="banner warn small stack" data-fnd="provider-quota">
                <b>Provider {quota.provider || execProvider || ''} hết quota — đã dừng ở lô #{runner.lastBatch || '—'} sau 1 request.</b>
                {quota.notice ? <div>Thông báo của Provider: {quota.notice}</div> : null}
                <div>{quotaResetAt && !Number.isNaN(quotaResetAt.getTime()) ? `Reset dự kiến: ${quotaResetAt.toLocaleString()}.` : 'Provider không báo thời gian reset.'} Run, ledger, checkpoint và Model được giữ nguyên; không tự đổi Provider/Model.</div>
              </div>
            ) : runner && runner.error && <div className="banner danger small" data-fnd="run-error">{runner.error}</div>}
            {!surveyComplete && runRef && (cov.retrieved || 0) > (cov.evaluated || 0) && (
              <div className="banner warn small" data-fnd="retrieved-gap">
                Có {((cov.retrieved || 0) - (cov.evaluated || 0))} Keyword đã lấy nhưng chưa đánh giá — chưa hoàn thành survey, chưa vào Manager Review.
              </div>
            )}
            <CanonicalTags siteId={siteId} dataLanguage={dataLanguage} provider={provider} />
            <div className="row">
              {!running && (
                <button
                  className="primary"
                  disabled={busy || !provider || status.state === 'unavailable' || (!canAudit && !runRef)}
                  onClick={() => act(() => unwrap(api.foundation.run(runPayload())), 'Đã bắt đầu / tiếp tục Keyword Audit.')}
                  data-act="fnd-run"
                >{runBtnLabel}</button>
              )}
              {running && <button disabled={busy} onClick={() => act(() => unwrap(api.foundation.pause(siteId)), 'Sẽ dừng sau lô hiện tại.')} data-act="fnd-pause">Tạm dừng</button>}
              {!running && runRef && canAudit && (
                <button
                  disabled={busy || !provider}
                  onClick={() => {
                    // B3: a new run replaces the current one for this website (one current run per website).
                    if (!window.confirm(RESTART_CONFIRM(displayRunRef))) return;
                    act(() => unwrap(api.foundation.run(runPayload({ restart: true }))), 'Đã mở lượt Keyword Audit mới theo chiến lược đã xác nhận.');
                  }}
                  data-act="fnd-restart"
                >Khảo sát lại toàn bộ</button>
              )}
              {!provider && <span className="muted small">Chọn Agent Provider ở thanh trên (cạnh Website).</span>}
            </div>
            {!running && runRef && <SurveyBenchmark siteId={siteId} lastBatch={runner && runner.lastBatch} providers={providers} />}
            <div className="banner small" data-fnd="strategy-status">
              Strategy hiệu lực: {activeVer ? `v${activeVer}` : '—'}
              <button onClick={() => onGo('master-strategy')} data-act="go-strategy">Mở Master Strategy</button>
            </div>
          </div>

          {showManagerReview && <Review siteId={siteId} runRef={runRef} directions={directions} busy={busy} act={act} refreshKey={cov.evaluated} />}
          {runRef && !showManagerReview && (
            <div className="banner small" data-fnd="review-gated">
              Manager Review sẽ mở sau khi survey đủ inventory ({cov.evaluated || 0}/{cov.inventory_total || '—'} evaluated) và synthesis xong.
            </div>
          )}

          {showManagerReview && (
            <div className="card stack" data-fnd="apply">
              <b>Áp dụng & kiểm tra</b>
              <div className="small">Đã duyệt chờ áp dụng: <b>{(cov.by_state && cov.by_state.approved) || 0}</b> · Lỗi: <b>{(cov.by_state && cov.by_state.failed) || 0}</b> · Đổi dữ liệu: <b>{(cov.by_state && cov.by_state.stale) || 0}</b></div>
              <div className="row">
                <button className="primary" disabled={busy || !((cov.by_state && cov.by_state.approved) > 0)} onClick={() => act(() => unwrap(api.foundation.apply(siteId, runRef)), (r) => `Đã áp dụng ${r.counts.applied}, đổi ${r.counts.stale}, lỗi ${r.counts.failed}.`)} data-act="fnd-apply">Áp dụng phần đã duyệt</button>
                <button disabled={busy || !(((cov.by_state && cov.by_state.failed) || 0) + ((cov.by_state && cov.by_state.stale) || 0))} onClick={() => act(() => unwrap(api.foundation.retry(siteId, runRef)), (r) => `Đưa lại ${r.failed_requeued} lỗi, ${r.stale_resurvey} đổi.`)} data-act="fnd-retry">Thử lại lỗi / khảo sát lại mục đổi</button>
                <button disabled={busy} onClick={() => act(() => unwrap(api.foundation.verify(siteId, runRef)), (r) => (r.ok ? 'Kiểm tra đạt — đã mở khóa Agent tăng trưởng.' : 'Chưa đạt — xem điều kiện.'))} data-act="fnd-verify">Kiểm tra & mở khóa</button>
              </div>
              {status.apply_report && status.apply_report.checks && (
                <ul className="checks small" data-fnd="checks">
                  {Object.entries(status.apply_report.checks).map(([k, ok]) => <li key={k} className={ok ? 'ok' : 'bad'}>{ok ? '✓' : '✗'} {CHECK[k] || k}</li>)}
                </ul>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Proposal({ p, directions }) {
  if (!p) return null;
  const sm = p.skill_mapping || null;
  const opportunity = p.opportunity || p.article_opportunity || null;
  return (
    <div className="small">
      <div><b>{p.decision === 'quarantine' ? 'Cách ly' : 'Giữ'}</b>{p.relevance ? ` · ${RELEVANCE[p.relevance] || p.relevance}` : ''}{typeof p.confidence === 'number' ? ` · tin cậy ${Math.round(p.confidence * 100)}%` : ''}</div>
      {p.topic_ref && <div>Topic → <b>{p.topic_name || 'Topic không còn'}</b>{p.topic_from_name ? <span className="muted"> (từ {p.topic_from_name})</span> : null}</div>}
      {p.new_topic && <div>Topic mới: <b>{p.new_topic}</b></div>}
      {sm && (
        <div className="muted">
          Skill Map: {sm.industry_zone || '—'}
          {sm.skill_node_id ? ` · node ${sm.skill_node_id}` : ''}
          {sm.topic_idea_ref ? ` · idea ${sm.topic_idea_ref}` : ''}
          {sm.evidence_status ? ` · evidence ${sm.evidence_status}` : ''}
          {sm.expansion_candidate ? ' · ứng viên mở rộng' : ''}
        </div>
      )}
      {opportunity && (
        <div className="stack" data-fnd="opportunity">
          <div><b>Cơ hội viết bài</b>{opportunity.direction_name || opportunity.direction_id ? ` · hướng ${opportunity.direction_name || opportunity.direction_id}` : ''}</div>
          {opportunity.skill_node_id && <div className="muted">Node: {opportunity.skill_node_id}</div>}
          {opportunity.gap && <div className="muted">Khoảng trống: {opportunity.gap}</div>}
          {opportunity.idea && <div>Idea: {opportunity.idea}</div>}
          {opportunity.evidence_note && <div className="muted">{opportunity.evidence_note}</div>}
          {opportunity.cannibalization_risk && <div className="warn">Cảnh báo cannibalization — không bắt buộc viết thêm bài.</div>}
        </div>
      )}
      {(p.semantic_tags || []).length > 0 && <div className="muted">Tags (tự áp dụng): {(p.semantic_tags || []).map((t) => <span key={t} className="tag">{t}</span>)}</div>}
      {(p.quality_tags || []).length > 0 && <div>Chất lượng: {(p.quality_tags || []).map((t) => <span key={t} className="tag warn">{QUALITY[t] || t}</span>)}</div>}
      {p.reason && <div className="muted">{p.reason}</div>}
    </div>
  );
}

function TopicProposalGroups({ siteId, runRef, busy, act, onRefresh }) {
  const [groups, setGroups] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => {
    setGroups(null); setErr(null);
    unwrap(api.foundation.topicProposals(siteId, runRef))
      .then((r) => setGroups(r.groups || r.items || r))
      .catch((e) => {
        if (e.kind === 'capability_required' || /404|not found/i.test(e.message)) setErr('Backend chưa trả nhóm Topic mới — dùng bảng chi tiết.');
        else setErr(e.message);
      });
  }, [siteId, runRef, onRefresh]);
  if (err) return <div className="banner small">{err}</div>;
  if (!groups) return <div className="muted small">Đang tải nhóm Topic mới…</div>;
  const list = Array.isArray(groups) ? groups : [];
  if (!list.length) return <div className="muted small">Không có nhóm Topic mới chờ duyệt.</div>;
  const approveGroup = (g) => act(async () => {
    const ledgerIds = Array.isArray(g.ledger_ids) ? g.ledger_ids.filter((x) => Number(x) > 0) : [];
    const selection = ledgerIds.length ? { ledgerIds } : { category: 'new_topic', group_key: g.group_key || g.name || g.new_topic };
    const r = await unwrap(api.foundation.decide(siteId, runRef, selection, true));
    await onRefresh();
    return r;
  }, (r) => `Đã duyệt nhóm “${g.name || g.new_topic}”: ${r.changed} mục.`);
  return (
    <div className="stack" data-fnd="topic-groups">
      {list.map((g, i) => (
        <div key={g.group_key || g.name || g.new_topic || i} className="card stack small" data-fnd="topic-opportunity">
          <div className="row between">
            <b>{g.name || g.new_topic}</b>
            <button className="primary" disabled={busy || !(g.pending > 0 || (g.ledger_ids || []).length)} onClick={() => approveGroup(g)} data-act="approve-topic-group">Duyệt nhóm{g.pending ? ` (${g.pending})` : ''}</button>
          </div>
          <div className="muted small">{(g.keywords || []).length} từ khóa: {(g.keywords || []).slice(0, 12).map((k) => (typeof k === 'string' ? k : (k.phrase || k.ref))).filter(Boolean).join(', ')}{(g.keywords || []).length > 12 ? '…' : ''}</div>
          {(g.skill_node_id || g.skill_node_name) && (
            <div className="small">Skill Node: <b>{g.skill_node_name || g.skill_node_id}</b></div>
          )}
          {(g.direction_name || g.direction_id) && (
            <div className="small">Direction: {g.direction_name || g.direction_id}</div>
          )}
          {g.existing_content_note && <div className="muted small">Nội dung hiện có: {g.existing_content_note}</div>}
          {g.knowledge_gap && <div className="muted small">Khoảng trống: {g.knowledge_gap}</div>}
          {(g.article_ideas || g.ideas || []).length > 0 && (
            <div className="stack small">
              <b>Idea viết bài tiềm năng</b>
              {(g.article_ideas || g.ideas).slice(0, 5).map((idea, j) => (
                <div key={j} className="muted">{typeof idea === 'string' ? idea : (idea.name || idea.title || JSON.stringify(idea))}</div>
              ))}
            </div>
          )}
          {g.evidence && <div className="muted small">Evidence: {typeof g.evidence === 'string' ? g.evidence : (g.evidence.note || 'có')}</div>}
          <div className="muted small">Duyệt Topic không tự tạo Article hàng loạt — triển khai qua Plan/Content Project.</div>
        </div>
      ))}
    </div>
  );
}

function Review({ siteId, runRef, directions, busy, act, refreshKey }) {
  const [cat, setCat] = useState('quarantine');
  const [state, setState] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [sel, setSel] = useState({});
  const [err, setErr] = useState(null);
  const load = useCallback(async () => {
    const r = await unwrap(api.foundation.review(siteId, runRef, { category: cat || undefined, state: state || undefined, search: search || undefined, page }));
    setData(r); setErr(null);
  }, [siteId, runRef, cat, state, search, page]);
  useEffect(() => { load().catch((e) => setErr(e.message)); }, [load, refreshKey]);
  useEffect(() => { setSel({}); }, [cat, state, search, page]);
  const chosen = useMemo(() => (data ? data.items.filter((i) => sel[i.ledger_id]) : []), [data, sel]);
  const decidable = (i) => ['evaluated', 'proposed', 'approved', 'rejected'].includes(i.state);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.per_page)) : 1;
  const counts = (k) => (data && data.summary && data.summary[k]) || {};
  const decide = (selection, approve, label) => act(async () => { const r = await unwrap(api.foundation.decide(siteId, runRef, selection, approve)); await load(); return r; }, (r) => `${label}: ${r.changed} mục.`);

  return (
    <div className="card stack" data-fnd="review">
      <div className="row between">
        <b>Initialization Plan</b>
        <div className="row"><input placeholder="Tìm từ khóa…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} data-fnd="search" />
          <select value={state} onChange={(e) => { setState(e.target.value); setPage(1); }} data-fnd="state-filter"><option value="">Mọi trạng thái</option>{Object.entries(LSTATE).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select></div>
      </div>
      <div className="tabs" data-fnd="cats">{CATS.map(([k, l]) => {
        const c = k ? counts(k) : null;
        const pending = c ? (c.proposed || 0) + (c.evaluated || 0) : null;
        return <button key={k || 'all'} className={cat === k ? 'on' : ''} onClick={() => { setCat(k); setPage(1); }} data-cat={k || 'all'}>{l}{c ? ` (${sum(c)}${pending ? ` · ${pending} chờ` : ''})` : ''}</button>;
      })}</div>
      {cat === 'new_topic' && <TopicProposalGroups siteId={siteId} runRef={runRef} busy={busy} act={act} onRefresh={load} />}
      {err && <div className="banner danger small">{err}</div>}
      <div className="row wrap">
        <button disabled={busy || !chosen.some(decidable)} onClick={() => decide({ ledgerIds: chosen.filter(decidable).map((i) => i.ledger_id) }, true, 'Đã duyệt')} data-act="approve-selected">Duyệt đã chọn ({chosen.filter(decidable).length})</button>
        <button disabled={busy || !chosen.some(decidable)} onClick={() => decide({ ledgerIds: chosen.filter(decidable).map((i) => i.ledger_id) }, false, 'Đã từ chối')} data-act="reject-selected">Từ chối đã chọn</button>
        {cat && <button disabled={busy} onClick={() => decide({ category: cat }, true, `Đã duyệt “${CATS.find(([k]) => k === cat)[1]}”`)} data-act="approve-category">Duyệt cả nhóm</button>}
        {cat && <button disabled={busy} onClick={() => decide({ category: cat }, false, 'Đã từ chối cả nhóm')} data-act="reject-category">Từ chối cả nhóm</button>}
        <span className="muted small">{data ? `${data.total} mục` : ''}</span>
      </div>
      <div className="table-wrap">
        <table className="rt-table" data-fnd="items">
          <thead><tr><th style={{ width: 28 }} /><th>Từ khóa</th><th>Vai trò</th><th>SEO target</th><th>Loại trang</th><th>Topic</th><th>Đề xuất</th><th>Trạng thái</th></tr></thead>
          <tbody>{(data ? data.items : []).map((i) => {
            const [l, c] = LSTATE[i.state] || [i.state, ''];
            return (
              <tr key={i.ledger_id} data-fitem={i.ref}>
                <td><input type="checkbox" checked={!!sel[i.ledger_id]} onChange={() => setSel((s) => ({ ...s, [i.ledger_id]: !s[i.ledger_id] }))} /></td>
                <td><div>{i.phrase}</div><div className="muted small">lô {i.batch_no ?? '—'}</div></td>
                <td className="small">{roleLabel(i.roles)}</td>
                <td className="small">{seoTarget(i)}</td>
                <td className="small">{pageTypeOf(i)}</td>
                <td className="small">{topicCell(i)}</td>
                <td><Proposal p={i.proposal} directions={directions} /></td>
                <td><span className={`pill ${c}`}>{l}</span>{i.error && <div className="small danger-text">{ERR[i.error] || i.error}</div>}</td>
              </tr>
            );
          })}{data && data.items.length === 0 && <tr><td colSpan={8} className="empty">Không có mục trong nhóm này.</td></tr>}</tbody>
        </table>
      </div>
      {pages > 1 && <div className="row"><button disabled={page <= 1} onClick={() => setPage(page - 1)}>‹</button><span className="small">{page}/{pages}</span><button disabled={page >= pages} onClick={() => setPage(page + 1)}>›</button></div>}
    </div>
  );
}

/**
 * persist:false benchmark of one persisted batch: re-asks it with the current survey prompt and compares with the
 * stored records. Writes no survey result, no sync, no ledger/checkpoint change — only a report file.
 */
/**
 * B1 — Canonical Tags of the website: status, Generate Tags (full the first time, then only Topics without a Tag) and
 * the Review cases that need a decision. The Generate Tags task lives in Main ('tags'): leaving the menu neither cancels
 * nor forgets it, and a second start is refused by Main.
 */
export function CanonicalTags({ siteId, dataLanguage, provider }) {
  const [st, setSt] = useState(null);
  const [review, setReview] = useState([]);
  const [pendingTopics, setPendingTopics] = useState([]);
  const [task, setTask] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    try {
      const r = await unwrap(api.foundation.tagsReview(siteId));
      setSt(r.status || null); setReview(r.tags || []);
      const s = r.status || {};
      // Topics still without a Tag, by name (read-only plan; the next Generate Tags covers exactly these).
      if ((s.untagged_catalog_topics || 0) + (s.untagged_website_topics || 0) > 0) {
        const p = await unwrap(api.foundation.tagsPlan(siteId)).catch(() => null);
        setPendingTopics(p ? [
          ...(p.catalog_topics || []).map((t) => ({ key: `catalog:${t.id}`, name: t.name || t.id, kind: 'Catalog' })),
          ...(p.website_topics || []).map((t) => ({ key: t.id, name: t.name || t.id, kind: 'Website' })),
        ] : []);
      } else setPendingTopics([]);
    } catch (e) { setSt({ error: e.message }); setReview([]); setPendingTopics([]); }
  }, [siteId]);
  useEffect(() => {
    setSt(null); setReview([]); setPendingTopics([]); setTask(null); setMsg(null);
    refresh();
    unwrap(api.foundation.taskStatus(siteId, 'tags')).then((s) => setTask(s || null)).catch(() => {});
    return api.onEvent((ev) => {
      if (ev.type !== 'foundation.task' || ev.kind !== 'tags' || ev.siteId !== siteId) return;
      setTask(ev.state);
      if (ev.state.status !== 'running') refresh();
    });
  }, [siteId, refresh]);

  const running = !!(task && task.status === 'running');
  const generate = async () => {
    setBusy(true); setMsg(null);
    try { await unwrap(api.foundation.tagsGenerate({ siteId, dataLanguage, provider })); } catch (e) {
      setMsg(e.message);
      unwrap(api.foundation.taskStatus(siteId, 'tags')).then((s) => setTask(s || null)).catch(() => {});
    } finally { setBusy(false); }
  };
  const resolve = async (tagId, action, intoTagId = null) => {
    setBusy(true); setMsg(null);
    try { await unwrap(api.foundation.tagsResolve({ siteId, tagId, action, intoTagId })); } catch (e) { setMsg(e.message); }
    await refresh(); setBusy(false);
  };

  if (!st) return <div className="muted small" data-fnd="tags-loading">Canonical Tags: đang tải…</div>;
  if (st.error) return <div className="banner warn small" data-fnd="tags-unavailable">Canonical Tags: {st.error}</div>;
  const untagged = (st.untagged_catalog_topics || 0) + (st.untagged_website_topics || 0);
  const res = task && task.status === 'done' ? task.result : null;
  const moved = res && res.saved ? res.saved.semantic_scan.reduce((n, s) => n + (s.moved || 0), 0) : 0;
  return (
    <div className="card stack" data-fnd="canonical-tags">
      <div className="row">
        <strong>Canonical Tags</strong>
        <span className={st.ready ? 'pill pill-ok' : 'pill pill-partial'} data-fnd="tags-ready">{st.ready ? 'Sẵn sàng cho Keyword Survey' : 'Chưa sẵn sàng'}</span>
        <span className="muted small">{st.active_tags || 0} Tag active · {untagged} Topic chưa có Tag · {st.review_required || 0} cần xử lý</span>
      </div>
      {!st.ready && st.next_step && <div className="banner warn small" data-fnd="tags-next-step">Bước tiếp theo: {TAG_STEP[st.next_step] || st.next_step}</div>}
      <div className="row">
        <button
          disabled={running || busy || !provider || st.next_step === 'migrate' || st.next_step === 'skill_catalog'}
          onClick={generate}
          data-act="fnd-tags-generate"
        >{running ? 'Đang Generate Tags…' : untagged ? `Generate Tags (${untagged} Topic)` : 'Generate Tags'}</button>
        {running && task.startedAt && <span className="muted small" data-fnd="tags-running">Đang chạy từ {String(task.startedAt).slice(11, 19)} · chuyển menu không hủy tác vụ</span>}
      </div>
      {pendingTopics.length > 0 && (
        <details data-fnd="tags-pending-topics">
          <summary>Topic chưa có Tag ({pendingTopics.length}) — lần Generate Tags tiếp theo chỉ xử lý các Topic này</summary>
          <ul className="compact-list">{pendingTopics.slice(0, 200).map((t) => (
            <li key={t.key}>{t.name} <span className="muted small">· {t.kind}</span></li>
          ))}</ul>
        </details>
      )}
      {task && task.status === 'failed' && <div className="banner danger small" data-fnd="tags-error">{task.error}</div>}
      {res && res.saved && (
        <div className="banner small" data-fnd="tags-result">
          Generate Tags ({res.mode === 'full' ? 'toàn bộ' : 'Topic mới'}): {res.saved.created} Tag mới · {res.saved.reused_exact + res.saved.reused} dùng lại · {res.saved.review} cần Review
          {res.generated && res.generated.uncovered_topics.length ? ` · ${res.generated.uncovered_topics.length} Topic chưa được gắn Tag (chạy lại)` : ''}
          {res.saved.semantic_scan.length ? ` · Semantic Scan: ${moved} Keyword Other chuyển vào Topic mới` : ''}
        </div>
      )}
      {res && res.skipped && <div className="muted small" data-fnd="tags-result">Không có Topic nào cần Generate Tags.</div>}
      {msg && <div className="banner danger small">{msg}</div>}
      {review.length > 0 && (
        <details open data-fnd="tags-review">
          <summary>Tag Review — {review.length} trường hợp cần quyết định</summary>
          <ul className="compact-list">{review.map((t) => (
            <li key={t.id} data-tag={t.id}>
              <strong>{t.label}</strong> <span className="muted small">gần trùng: {(t.near_duplicates || []).map((d) => d.label).join(', ') || '—'}</span>
              <div className="row">
                <button disabled={busy} onClick={() => resolve(t.id, 'keep')} data-act="tag-keep">Giữ riêng</button>
                {(t.near_duplicates || []).slice(0, 3).map((d) => (
                  <button key={d.tag_id} disabled={busy} onClick={() => resolve(t.id, 'merge', d.tag_id)} data-act="tag-merge">Gộp vào «{d.label}»</button>
                ))}
              </div>
            </li>
          ))}</ul>
        </details>
      )}
    </div>
  );
}

export function SurveyBenchmark({ siteId, lastBatch, providers = [] }) {
  const [batchNo, setBatchNo] = useState('');
  const [benchProvider, setBenchProvider] = useState('');
  const acp = (providers || []).filter((p) => p.kind === 'acp' && p.usable);
  const effLabel = (e) => (e ? [e.model_name || e.model, e.thought_level_name || e.thought_level].filter(Boolean).join(' · ') : 'Provider không báo');
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [report, setReport] = useState(null);
  const [error, setError] = useState(null);
  const detailsRef = useRef(null);
  // The benchmark state lives in Main: a remount (menu change) restores batch, Provider, running/Cancel and the
  // result of a task that finished while another menu was open. Unmounting never cancels the task.
  const applyState = useCallback((st) => {
    if (!st) return;
    setBatchNo(String(st.batchNo || ''));
    setBenchProvider(st.provider || '');
    setBusy(st.status === 'running');
    if (st.status !== 'running') setCancelling(false);
    setReport(st.status === 'done' ? st.report : null);
    setError(st.status === 'failed' || st.status === 'cancelled' ? st.error : null);
    if (st.status === 'running' && detailsRef.current) detailsRef.current.open = true;
  }, []);
  useEffect(() => {
    let live = true;
    unwrap(api.foundation.benchmarkStatus(siteId)).then((st) => { if (live) applyState(st); }).catch(() => {});
    const off = api.onEvent((ev) => { if (ev.type === 'foundation.benchmark' && ev.siteId === siteId) applyState(ev.state); });
    return () => { live = false; if (typeof off === 'function') off(); };
  }, [siteId, applyState]);
  const run = async () => {
    setBusy(true); setCancelling(false); setError(null); setReport(null);
    // Result/state also arrive via 'foundation.benchmark'; a duplicate click is rejected by Main.
    try { setReport(await unwrap(api.foundation.benchmark(siteId, Number(batchNo), benchProvider || null))); } catch (e) {
      setError(e.message);
      const st = await unwrap(api.foundation.benchmarkStatus(siteId)).catch(() => null);
      if (st && st.status === 'running') { setBusy(true); return; } // another benchmark of this site is still running
    }
    setBusy(false); setCancelling(false);
  };
  const cancel = async () => {
    setCancelling(true);
    try { await unwrap(api.foundation.benchmarkCancel(siteId)); } catch (e) { setError(e.message); setCancelling(false); }
  };
  const m = report && report.comparison && report.comparison.metrics;
  const pct = (v) => (v == null ? 'chưa có dữ liệu' : `${Math.round(v * 1000) / 10}%`);
  const sec = (ms) => (ms == null ? '—' : `${Math.round(ms / 100) / 10}s`);
  return (
    <details className="small" data-fnd="survey-benchmark" ref={detailsRef}>
      <summary>Benchmark prompt (persist:false)</summary>
      <p className="muted small">Hỏi lại một lô đã lưu trong phiên riêng và so với kết quả đã persist. Không ghi kết quả khảo sát, không sync, không đổi ledger/checkpoint. Tốn quota Provider.</p>
      <div className="row">
        <input type="number" min="1" value={batchNo} placeholder={lastBatch ? `lô ≤ ${lastBatch}` : 'số lô'} onChange={(e) => setBatchNo(e.target.value)} data-fnd="benchmark-batch" />
        <select value={benchProvider} onChange={(e) => setBenchProvider(e.target.value)} data-fnd="benchmark-provider" title="Provider chạy benchmark (Model/Thinking theo lựa chọn đã lưu của Provider đó)">
          <option value="">Provider của run (giữ pin)</option>
          {acp.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
        <button disabled={busy || !(Number(batchNo) > 0)} onClick={run} data-act="fnd-benchmark">{busy ? 'Đang chạy…' : 'Chạy benchmark'}</button>
        {busy && <button className="danger-ghost" disabled={cancelling} onClick={cancel} data-act="fnd-benchmark-cancel">{cancelling ? 'Đang hủy…' : 'Hủy'}</button>}
      </div>
      {error && <div className="banner danger small">{error}</div>}
      {report && (
        <div data-fnd="benchmark-report">
          <div>Prompt: {report.candidate_prompt} · lô #{report.batch_no} · {report.failure ? `lỗi: ${report.failure.message}` : 'hoàn tất'}</div>
          <div data-fnd="benchmark-effective">Provider: {report.provider}{report.cross_provider ? ` (run: ${report.run_provider})` : ''} · Model/Thinking thực tế: {effLabel(report.effective_model)}{report.selected_model ? ` · đã chọn: ${[report.selected_model.model, report.selected_model.thought_level].filter(Boolean).join(' · ')}` : ' · đã chọn: mặc định Provider'}</div>
          {report.model_warnings && report.model_warnings.length > 0 && <div className="banner warn small">Model: {report.model_warnings.join(', ')}</div>}
          <div>Coverage {m ? `${m.covered}/${m.expected}` : '—'} · trùng {m ? m.duplicates : '—'} · Classification {pct(m && m.classification_agreement)} · Skill Node {pct(m && m.skill_node_agreement)} (trên Matched của baseline) · {pct(m && m.skill_node_agreement_co_matched)} (cặp cùng Matched{m && m.co_matched != null ? `, ${m.co_matched}` : ''})</div>
          <div>Thời gian {sec(report.timing.total_ms)} · request {report.timing.requests} (retry {report.timing.retries}) · median {sec(report.timing.median_request_ms)} · tool {report.timing.tool_calls} · context tokens {report.timing.context_tokens ?? '—'}</div>
          <div>Khác biệt: Quarantine {report.comparison.differences.quarantine.length} · Topic mapping (hiệu lực) {(report.comparison.differences.topic_mapping || report.comparison.differences.topic).length} · New Topic {(report.comparison.differences.new_topic || []).length} · Classification {report.comparison.differences.classification.length} · Skill Node ngoài catalog {m && m.candidate_nodes_not_in_catalog != null ? m.candidate_nodes_not_in_catalog : '—'}</div>
          {report.comparison.warnings.length > 0 && <div className="banner warn small">Cảnh báo: {report.comparison.warnings.join(', ')}</div>}
          <div className="muted small">Báo cáo đầy đủ: {report.report_path}</div>
        </div>
      )}
    </details>
  );
}
