import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, unwrap } from '../api';
import { RadarChart } from './industry/charts/RadarChart';

/**
 * Keyword Foundation — Initialization workspace.
 * Website Overview (Official Site Context) leads; survey/review/apply follow without forcing manual strategy entry.
 */
const STATE = {
  not_started: ['Chưa khởi tạo', 'pill-partial'], surveying: ['Đang khảo sát', 'pill-partial'], review: ['Chờ duyệt', 'pill-plan-approved'],
  applying: ['Đang áp dụng', 'pill-partial'], ready: ['Đã sẵn sàng', 'pill-ok'], unavailable: ['Backend chưa hỗ trợ', 'pill-error'],
};
const RUN = { idle: 'Chưa chạy', running: 'Đang chạy', paused: 'Đã tạm dừng', interrupted: 'Bị gián đoạn', done: 'Đã khảo sát xong', error: 'Lỗi' };
const PHASE = {
  starting: 'Khởi động', context: 'Tải ngữ cảnh website', survey: 'Khảo sát từ khóa', synthesize: 'Tổng hợp Topic / bằng chứng',
  strategy: 'Soạn Master Strategy nháp', review: 'Chờ Manager duyệt', error: 'Dừng do lỗi',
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

function SkillMetricsStrip({ metrics }) {
  if (!metrics) return null;
  if (metrics.available === false) {
    return <div className="banner warn small" data-fnd="skill-metrics-missing">Skill metrics chưa sẵn sàng — không hiển thị 0% giả.</div>;
  }
  const ic = metrics.industry_coverage || {};
  const exp = metrics.expansion || {};
  const ia = metrics.industry_alignment || {};
  return (
    <div className="card stack small" data-fnd="skill-metrics">
      <b>SEO Skill / Alignment Metrics</b>
      <div className="row wrap gap">
        <Stat
          label="Industry Coverage"
          value={ic.available && ic.ratio != null ? `${Math.round(ic.ratio * 100)}%` : 'chưa có'}
          hint={ic.available ? `${ic.numerator}/${ic.denominator}` : (ic.reason || 'unavailable')}
        />
        <Stat label="Core" value={ia.available ? (ia.counts?.core ?? '—') : '—'} />
        <Stat label="Discovery" value={ia.available ? (ia.counts?.discovery ?? '—') : '—'} />
        <Stat label="Breakout" value={ia.available ? (ia.counts?.breakout ?? '—') : '—'} hint="Breakout ≠ lỗi" />
        <Stat label="Outside" value={ia.available ? (ia.counts?.outside ?? '—') : '—'} />
        <Stat label="Unclassified" value={ia.available ? (ia.counts?.unclassified ?? '—') : '—'} hint="≠ Outside" />
      </div>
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

function WebsiteOverview({ overview, status, runner, loading, skillMetrics }) {
  if (loading) return <div className="card skeleton" data-fnd="overview-loading">Đang tải Website Overview…</div>;
  if (!overview) return <div className="banner warn small" data-fnd="overview-missing">Chưa tải được Website Overview.</div>;
  const sc = overview.site_context || {};
  const roles = overview.inventory_roles || overview.role_breakdown || {};
  const dist = sc.content_distribution || {};
  const typeLabel = sc.website_type_label || WEBSITE_TYPE[sc.website_type] || sc.website_type || '—';
  const cov = (status && status.coverage) || {};
  const phase = runner && runner.phase ? (PHASE[runner.phase] || runner.phase) : null;
  const orientation = (runner && runner.analysis_orientation) || (sc.discovery_strategy ? `Chiến lược discovery: ${sc.discovery_strategy}` : 'Định hướng khảo sát theo Official Site Context + Focus/Anchor inventory');
  return (
    <div className="card stack" data-fnd="website-overview">
      <div className="row between">
        <b>Website Overview</b>
        <span className="muted small">{sc.identity && sc.identity.domain ? sc.identity.domain : (overview.site_ref || '')}</span>
      </div>
      <SkillMetricsStrip metrics={skillMetrics} />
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
        <Stat label="Đề xuất chờ duyệt" value={(cov.by_state && cov.by_state.proposed) || cov.proposed || 0} />
        <Stat label="Pha hiện tại" value={phase || (status && STATE[status.state] ? STATE[status.state][0] : '—')} />
      </div>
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

function emptyOrientation() {
  return { name: '', goal: '', objective: 'Traffic', audience: '', content_scope: '', reason: '', content_ideas: ['', '', '', '', ''], selected: true };
}

function OrientationStep({ siteId, dataLanguage, provider, status, busy, act, onRefresh }) {
  const draft = (status.strategy_init && status.strategy_init.draft) || { directions: [] };
  const [dirs, setDirs] = useState(() => (draft.directions && draft.directions.length ? draft.directions : []));
  const [scopeIds, setScopeIds] = useState(() => draft.skill_node_ids || []);
  const [scopeReasons, setScopeReasons] = useState(() => draft.skill_node_reasons || []);
  const [open, setOpen] = useState({});
  const confirmed = status.strategy_init && status.strategy_init.state === 'confirmed';
  const catalog = (status.strategy_init && status.strategy_init.skill_catalog)
    || (status.industry_init && status.industry_init.skill_catalog)
    || null;
  const catalogNodes = (catalog && catalog.active && catalog.active.nodes) || [];
  const nodeName = (id) => {
    const n = catalogNodes.find((x) => x.id === id);
    return n ? n.name : id;
  };
  useEffect(() => {
    const d = status.strategy_init && status.strategy_init.draft && status.strategy_init.draft.directions;
    if (d && d.length) setDirs(d);
    const sids = status.strategy_init && status.strategy_init.draft && status.strategy_init.draft.skill_node_ids;
    if (Array.isArray(sids)) setScopeIds(sids);
    const reasons = status.strategy_init && status.strategy_init.draft && status.strategy_init.draft.skill_node_reasons;
    if (Array.isArray(reasons)) setScopeReasons(reasons);
  }, [status.strategy_init]);
  const setDir = (i, patch) => setDirs((list) => list.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  const setIdea = (i, k, v) => setDirs((list) => list.map((d, j) => {
    if (j !== i) return d;
    const ideas = [...(d.content_ideas || ['', '', '', '', ''])];
    ideas[k] = v;
    return { ...d, content_ideas: ideas };
  }));
  const draftPayload = () => ({ directions: dirs, skill_node_ids: scopeIds, skill_node_reasons: scopeReasons });
  const radarAxes = useMemo(() => {
    const selected = new Set([
      ...scopeIds,
      ...dirs.flatMap((d) => d.skill_node_ids || []),
    ]);
    const nodes = catalogNodes.length
      ? catalogNodes.filter((n) => selected.size === 0 || selected.has(n.id)).slice(0, 12)
      : [];
    return nodes.map((n) => ({
      id: n.id,
      label: n.name,
      value: null,
      scopeValue: selected.has(n.id) ? 1 : null,
      note: 'Phạm vi chiến lược — chưa có Coverage thực',
    }));
  }, [catalogNodes, scopeIds, dirs]);
  const canStart = !!(status.strategy_init && status.strategy_init.can_start_orientations);
  return (
    <div className="card stack" data-fnd="step1">
      <div className="row between">
        <b>Bước 1 · Định hướng phát triển</b>
        <span className="pill">{confirmed ? `Đã xác nhận · v${status.strategy_init.confirmed_version}` : (dirs.length ? 'Chờ xác nhận' : 'Chưa Generate')}</span>
      </div>
      <div className="muted small">Agent đề xuất 5 hướng × 5 Content Ideas + Skill Nodes từ Skill Map ngành. Xác nhận trước khi Keyword Audit. Không tạo Article/Keyword/Topic từ Idea mẫu. Không nhập tỷ trọng.</div>
      {!canStart && !confirmed && (
        <div className="banner warn small">Chưa đủ điều kiện Generate Directions — cần Industry Context + Skill Map ngành đã xác nhận.</div>
      )}
      <div className="row wrap">
        <button className="primary" disabled={busy || !provider || confirmed || !canStart} onClick={() => act(() => unwrap(api.foundation.proposeOrientations({ siteId, dataLanguage, provider })), 'Đã Generate 5 Direction.').then(onRefresh)} data-act="gen-orientations">{dirs.length ? 'Generate lại 5 hướng' : 'Generate 5 hướng ban đầu'}</button>
        <button disabled={busy || confirmed || !dirs.length} onClick={() => act(() => unwrap(api.foundation.orientationSave(siteId, draftPayload())), 'Đã lưu bản nháp định hướng.').then(onRefresh)} data-act="save-orientations">Lưu chỉnh sửa</button>
        <button className="primary" disabled={busy || confirmed || !dirs.some((d) => d.selected !== false && d.name.trim())} onClick={() => act(() => unwrap(api.foundation.orientationConfirm(siteId, draftPayload())), 'Đã xác nhận định hướng — có thể chạy Keyword Audit.').then(onRefresh)} data-act="confirm-orientations">Xác nhận định hướng & Tiếp tục Keyword Audit</button>
        <button disabled={busy || confirmed} onClick={() => setDirs((list) => [...list, emptyOrientation()])}>+ Thêm hướng thủ công</button>
        <button disabled={busy || confirmed || !provider} onClick={() => act(async () => {
          const r = await unwrap(api.foundation.proposeOrientations({ siteId, dataLanguage, provider, extra: true }));
          const more = (r.directions || []).slice(0, 1).map((x) => ({ ...x, selected: true }));
          setDirs((list) => [...list, ...more]);
          return r;
        }, 'Đã thêm hướng mới.').then(onRefresh)} data-act="gen-extra-orientation">Gen hướng mới</button>
      </div>
      {confirmed && <div className="banner small">Step 1 đã khóa cho Audit. Muốn đổi Direction: chỉnh Master Strategy rồi xác nhận lại / xử lý revision mismatch trước khi Audit mới.</div>}
      {(status.strategy_init && status.strategy_init.draft && status.strategy_init.draft.legacy_run_ref) && (
        <div className="banner warn small">Run Keyword cũ ({status.strategy_init.draft.legacy_run_ref}) được giữ để đối chiếu — không dùng làm kết quả phương pháp mới. Owner chạy Step 2 mới sau khi xác nhận.</div>
      )}
      <div className="stack" data-fnd="orientation-cards">
        {dirs.map((d, i) => (
          <div key={i} className="card stack small" data-orientation={i} style={{ opacity: d.selected === false ? 0.55 : 1 }}>
            <div className="row between">
              <label className="row small"><input type="checkbox" checked={d.selected !== false} disabled={confirmed} onChange={(e) => setDir(i, { selected: e.target.checked })} /> Chọn hướng</label>
              <div className="row">
                <button disabled={confirmed || busy || !provider} onClick={() => act(async () => {
                  const r = await unwrap(api.foundation.proposeOrientations({ siteId, dataLanguage, provider, replaceIndex: i, current: dirs }));
                  if (r.directions && r.directions[0]) setDir(i, { ...r.directions[0], selected: d.selected !== false });
                  return r;
                }, 'Đã Gen lại hướng.').then(onRefresh)} data-act={`regen-orientation-${i}`}>Gen lại hướng</button>
                <button disabled={confirmed} onClick={() => setOpen((o) => ({ ...o, [i]: !o[i] }))}>{open[i] ? 'Thu gọn Ideas' : 'Xem 5 Ideas'}</button>
              </div>
            </div>
            <input disabled={confirmed} value={d.name} placeholder="Tên hướng" onChange={(e) => setDir(i, { name: e.target.value })} />
            <div className="row wrap gap">
              <input disabled={confirmed} value={d.objective || ''} placeholder="Mục tiêu (GEO/Traffic/Conversion…)" onChange={(e) => setDir(i, { objective: e.target.value })} style={{ flex: 1 }} />
              <input disabled={confirmed} value={d.audience || ''} placeholder="Đối tượng nội dung" onChange={(e) => setDir(i, { audience: e.target.value })} style={{ flex: 1 }} />
            </div>
            <textarea disabled={confirmed} rows={2} value={d.goal || ''} placeholder="Mục tiêu / mô tả hướng" onChange={(e) => setDir(i, { goal: e.target.value })} />
            <textarea disabled={confirmed} rows={2} value={d.content_scope || ''} placeholder="Phạm vi chủ đề" onChange={(e) => setDir(i, { content_scope: e.target.value })} />
            <textarea disabled={confirmed} rows={2} value={d.reason || ''} placeholder="Lý do phù hợp website" onChange={(e) => setDir(i, { reason: e.target.value })} />
            {(d.skill_node_ids || []).length > 0 && (
              <div className="small">Skill Nodes: {(d.skill_node_ids || []).map((id) => (
                <span key={id} className="tag">{nodeName(id)}</span>
              ))}</div>
            )}
            {(open[i] || !confirmed) && (
              <div className="stack small">
                <b>5 Content Ideas mẫu</b>
                {(d.content_ideas || ['', '', '', '', '']).slice(0, 5).map((idea, k) => (
                  <input key={k} disabled={confirmed} value={idea} placeholder={`Idea ${k + 1}`} onChange={(e) => setIdea(i, k, e.target.value)} />
                ))}
              </div>
            )}
          </div>
        ))}
        {!dirs.length && <div className="muted">Chưa có Direction — bấm Generate.</div>}
      </div>
      {radarAxes.length >= 3 && (
        <div className="card stack small" data-fnd="strategy-scope-radar">
          <b>Phạm vi chiến lược trên Radar</b>
          <div className="muted small">Trước Step 2 chỉ hiện phạm vi đã chọn — không bịa Coverage 75%/80%/100%.</div>
          <RadarChart axes={radarAxes} />
          {scopeReasons.length > 0 && (
            <div className="stack small">
              {scopeReasons.slice(0, 12).map((r) => (
                <div key={r.node_id} className="muted small"><b>{nodeName(r.node_id)}:</b> {r.reason}</div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function FoundationView({ siteId, dataLanguage, provider, siteLabel, onGo, onUnlocked }) {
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

  const load = useCallback(async () => {
    const gen = ++loadGen.current;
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
      reloadTimer.current = setTimeout(() => load().catch(() => {}), 800);
    }
  }), [siteId, load]);

  const act = async (fn, okMsg) => {
    setBusy(true); setMsg(null);
    try {
      const r = await fn();
      if (okMsg) setMsg(typeof okMsg === 'function' ? okMsg(r) : okMsg);
      const s = await load();
      if (s && s.unlocked && onUnlocked) onUnlocked();
      return r;
    } catch (e) { setMsg(e.message); return null; } finally { setBusy(false); }
  };

  const needsReinit = status && (status.requires_reinit || (status.reasons || []).includes('methodology_outdated'));
  const canAudit = !!(status && status.strategy_init && status.strategy_init.can_start_keyword_audit);
  const runRef = status && status.run_ref;
  useEffect(() => {
    if (!status) return;
    const industryReady = !!(status.industry_init && status.industry_init.ready);
    if (status.strategy_init && status.strategy_init.state === 'confirmed' && (runRef || canAudit)) setStep(2);
    else if (industryReady && !(runRef && status.strategy_init && status.strategy_init.state === 'confirmed')) setStep(1);
    else if (!industryReady) setStep(0);
  }, [status, runRef, canAudit]);
  if (!status) {
    return <div className="stack" data-view="foundation"><h3>Keyword Foundation</h3>{msg ? <div className="banner danger small">{msg}</div> : <div className="muted">Đang tải…</div>}</div>;
  }

  const cov = status.coverage || {};
  const [stLabel, stCls] = STATE[status.state] || [status.state, ''];
  const running = runner && runner.live;
  const directions = new Map(((strategy && (strategy.draft || strategy.active) && (strategy.draft || strategy.active).body.directions) || []).map((d) => [d.id, d.name]));
  const life = LIFE[status.lifecycle] || status.lifecycle || stLabel;
  const activeVer = status.strategy && status.strategy.active_version;

  return (
    <div className="stack" data-view="foundation">
      <div className="row between">
        <h3>Initialization · {siteLabel}</h3>
        <span className={`pill ${stCls}`} data-fnd="state">{life}{status.unlocked ? ' · Growth mở' : ''}</span>
      </div>
      {msg && <div className="banner small" data-fnd="msg">{msg}</div>}
      {needsReinit && (
        <div className="banner warn stack small" data-fnd="reinit">
          <div>Methodology cũ{status.methodology_version ? ` (run: ${status.methodology_version})` : ''} — hiện tại {status.current_methodology || 'two-stage'}. Kết quả Keyword trước khi có chiến lược xác nhận không được coi là hợp lệ theo phương pháp mới. Giữ lịch sử; Owner chủ động chạy Step 1 rồi Step 2.</div>
        </div>
      )}
      {(status.reasons || []).includes('strategy_revision_mismatch') && (
        <div className="banner danger small">Strategy revision mismatch — Direction đã đổi sau Audit. Không trộn kết quả; chạy lại Keyword Audit theo revision đã xác nhận.</div>
      )}

      <WebsiteOverview overview={overview} status={status} runner={runner} loading={overviewLoading} skillMetrics={skillMetrics} />

      <div className="tabs" data-fnd="steps">
        <button className={step === 0 ? 'on' : ''} onClick={() => setStep(0)} data-step="0">Bước 0 · Industry</button>
        <button className={step === 1 ? 'on' : ''} onClick={() => setStep(1)} data-step="1" disabled={!(status.industry_init && status.industry_init.ready) && !(status.strategy_init && status.strategy_init.state === 'confirmed')}>Bước 1 · Định hướng</button>
        <button className={step === 2 ? 'on' : ''} onClick={() => setStep(2)} data-step="2" disabled={!canAudit && !runRef}>Bước 2 · Keyword Foundation</button>
      </div>

      {step === 0 && (
        <div className="card stack" data-fnd="step0">
          <b>Bước 0 · Industry Context</b>
          <div className="small">Bắt buộc trước Generate 5 Directions. Industry là kiến thức ngành dùng chung — quản lý tại menu Industry Context.</div>
          <div>Trạng thái: {status.industry_init?.state || '—'} {status.industry_init?.ready ? <span className="pill pill-ok">Ready</span> : <span className="pill pill-partial">Blocked</span>}</div>
          {status.industry_init?.industry_context_key && <div>Key: <code>{status.industry_init.industry_context_key}</code></div>}
          {(status.industry_init?.reasons || []).length > 0 && <div className="muted small">{status.industry_init.reasons.join(', ')}</div>}
          <div className="row">
            <button className="primary" onClick={() => onGo && onGo('industry')}>Mở Industry Context</button>
            <button disabled={busy || !(status.industry_init && status.industry_init.industry_context_key) || status.industry_init.ready} onClick={() => act(() => unwrap(api.industry.confirmSite(siteId)), 'Đã xác nhận Step 0').then(load)}>Xác nhận Industry cho website này</button>
          </div>
        </div>
      )}
      {step === 1 && !(status.industry_init && status.industry_init.ready) && !(status.strategy_init && status.strategy_init.state === 'confirmed') && (
        <div className="banner warn small">Chưa xác nhận Step 0 — Generate định hướng bị khóa (backend gate).</div>
      )}
      {step === 1 && <OrientationStep siteId={siteId} dataLanguage={dataLanguage} provider={provider} status={status} busy={busy} act={act} onRefresh={load} />}

      {step === 2 && !canAudit && !runRef && (
        <div className="banner warn small">Chưa xác nhận Step 1 — Keyword Audit bị khóa (backend gate).</div>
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
              <span>Đã đánh giá: <b>{cov.evaluated ?? 0}</b></span>
              <span>Đề xuất: <b>{cov.proposed ?? 0}</b></span>
              <span>Đã duyệt: <b>{cov.approved ?? 0}</b></span>
              <span>Đã áp dụng: <b>{cov.applied ?? 0}</b></span>
              <span>Còn lại: <b>{cov.pending ?? '—'}</b></span>
              <span>{cov.percent ?? 0}%</span>
            </div>
          </div>

          <div className="card stack" data-fnd="runner">
            <div className="row between">
              <b>Bước 2 · Keyword Audit ({provider || 'chưa chọn provider'})</b>
              <span className="pill" data-fnd="run-status">{RUN[(runner && runner.status) || 'idle'] || runner.status}{runner && runner.phase && (runner.status === 'running' || runner.status === 'paused') ? ` · ${PHASE[runner.phase] || runner.phase}` : ''}</span>
            </div>
            <div className="muted small">Đánh giá Keyword theo toàn bộ Direction đã xác nhận (Traffic/GEO/B2B…), không chỉ ngành sản xuất cốt lõi. Ngoại vi có giá trị ≠ cách ly.</div>
            {runner && runner.batches ? <div className="small">Đã xử lý {runner.batches} lô{runner.lastBatch ? ` · lô #${runner.lastBatch}` : ''}{runner.updatedAt ? ` · ${runner.updatedAt.slice(11, 19)}` : ''}</div> : null}
            {runner && runner.error && <div className="banner danger small" data-fnd="run-error">{runner.error}</div>}
            <div className="row">
              {!running && <button className="primary" disabled={busy || !provider || status.state === 'unavailable' || (!canAudit && !runRef)} onClick={() => act(() => unwrap(api.foundation.run({ siteId, dataLanguage, provider })), 'Đã bắt đầu / tiếp tục Keyword Audit.')} data-act="fnd-run">{runRef ? 'Tiếp tục khảo sát' : 'Bắt đầu Keyword Audit'}</button>}
              {running && <button disabled={busy} onClick={() => act(() => unwrap(api.foundation.pause(siteId)), 'Sẽ dừng sau lô hiện tại.')} data-act="fnd-pause">Tạm dừng</button>}
              {!running && runRef && canAudit && <button disabled={busy || !provider} onClick={() => act(() => unwrap(api.foundation.run({ siteId, dataLanguage, provider, restart: true })), 'Đã mở lượt Keyword Audit mới theo chiến lược đã xác nhận.')} data-act="fnd-restart">Khảo sát lại toàn bộ</button>}
              {!provider && <span className="muted small">Chọn provider trong Agent hoặc Settings.</span>}
            </div>
            <div className="banner small" data-fnd="strategy-status">
              Strategy hiệu lực: {activeVer ? `v${activeVer}` : '—'}
              <button onClick={() => onGo('master-strategy')} data-act="go-strategy">Mở Master Strategy</button>
            </div>
          </div>

          {runRef && <Review siteId={siteId} runRef={runRef} directions={directions} busy={busy} act={act} refreshKey={cov.evaluated} />}

          {runRef && (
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
SkillMetricsStrip useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, unwrap } from '../api';
import { RadarChart } from './industry/charts/RadarChart';

/**
 * Keyword Foundation — Initialization workspace.
 * Website Overview (Official Site Context) leads; survey/review/apply follow without forcing manual strategy entry.
 */
const STATE = {
  not_started: ['Chưa khởi tạo', 'pill-partial'], surveying: ['Đang khảo sát', 'pill-partial'], review: ['Chờ duyệt', 'pill-plan-approved'],
  applying: ['Đang áp dụng', 'pill-partial'], ready: ['Đã sẵn sàng', 'pill-ok'], unavailable: ['Backend chưa hỗ trợ', 'pill-error'],
};
const RUN = { idle: 'Chưa chạy', running: 'Đang chạy', paused: 'Đã tạm dừng', interrupted: 'Bị gián đoạn', done: 'Đã khảo sát xong', error: 'Lỗi' };
const PHASE = {
  starting: 'Khởi động', context: 'Tải ngữ cảnh website', survey: 'Khảo sát từ khóa', synthesize: 'Tổng hợp Topic / bằng chứng',
  strategy: 'Soạn Master Strategy nháp', review: 'Chờ Manager duyệt', error: 'Dừng do lỗi',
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

function SkillMetricsStrip({ metrics }) {
  if (!metrics) return null;
  if (metrics.available === false) {
    return <div className="banner warn small" data-fnd="skill-metrics-missing">Skill metrics chưa sẵn sàng — không hiển thị 0% giả.</div>;
  }
  const ic = metrics.industry_coverage || {};
  const exp = metrics.expansion || {};
  const ia = metrics.industry_alignment || {};
  return (
    <div className="card stack small" data-fnd="skill-metrics">
      <b>SEO Skill / Alignment Metrics</b>
      <div className="row wrap gap">
        <Stat
          label="Industry Coverage"
          value={ic.available && ic.ratio != null ? `${Math.round(ic.ratio * 100)}%` : 'chưa có'}
          hint={ic.available ? `${ic.numerator}/${ic.denominator}` : (ic.reason || 'unavailable')}
        />
        <Stat label="Core" value={ia.available ? (ia.counts?.core ?? '—') : '—'} />
        <Stat label="Discovery" value={ia.available ? (ia.counts?.discovery ?? '—') : '—'} />
        <Stat label="Breakout" value={ia.available ? (ia.counts?.breakout ?? '—') : '—'} hint="Breakout ≠ lỗi" />
        <Stat label="Outside" value={ia.available ? (ia.counts?.outside ?? '—') : '—'} />
        <Stat label="Unclassified" value={ia.available ? (ia.counts?.unclassified ?? '—') : '—'} hint="≠ Outside" />
      </div>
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

function WebsiteOverview({ overview, status, runner, loading, skillMetrics }) {
  if (loading) return <div className="card skeleton" data-fnd="overview-loading">Đang tải Website Overview…</div>;
  if (!overview) return <div className="banner warn small" data-fnd="overview-missing">Chưa tải được Website Overview.</div>;
  const sc = overview.site_context || {};
  const roles = overview.inventory_roles || overview.role_breakdown || {};
  const dist = sc.content_distribution || {};
  const typeLabel = sc.website_type_label || WEBSITE_TYPE[sc.website_type] || sc.website_type || '—';
  const cov = (status && status.coverage) || {};
  const phase = runner && runner.phase ? (PHASE[runner.phase] || runner.phase) : null;
  const orientation = (runner && runner.analysis_orientation) || (sc.discovery_strategy ? `Chiến lược discovery: ${sc.discovery_strategy}` : 'Định hướng khảo sát theo Official Site Context + Focus/Anchor inventory');
  return (
    <div className="card stack" data-fnd="website-overview">
      <div className="row between">
        <b>Website Overview</b>
        <span className="muted small">{sc.identity && sc.identity.domain ? sc.identity.domain : (overview.site_ref || '')}</span>
      </div>
      <SkillMetricsStrip metrics={skillMetrics} />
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
        <Stat label="Đề xuất chờ duyệt" value={(cov.by_state && cov.by_state.proposed) || cov.proposed || 0} />
        <Stat label="Pha hiện tại" value={phase || (status && STATE[status.state] ? STATE[status.state][0] : '—')} />
      </div>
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

function emptyOrientation() {
  return { name: '', goal: '', objective: 'Traffic', audience: '', content_scope: '', reason: '', content_ideas: ['', '', '', '', ''], selected: true };
}

function OrientationStep({ siteId, dataLanguage, provider, status, busy, act, onRefresh }) {
  const draft = (status.strategy_init && status.strategy_init.draft) || { directions: [] };
  const [dirs, setDirs] = useState(() => (draft.directions && draft.directions.length ? draft.directions : []));
  const [scopeIds, setScopeIds] = useState(() => draft.skill_node_ids || []);
  const [scopeReasons, setScopeReasons] = useState(() => draft.skill_node_reasons || []);
  const [open, setOpen] = useState({});
  const confirmed = status.strategy_init && status.strategy_init.state === 'confirmed';
  const catalog = (status.strategy_init && status.strategy_init.skill_catalog)
    || (status.industry_init && status.industry_init.skill_catalog)
    || null;
  const catalogNodes = (catalog && catalog.active && catalog.active.nodes) || [];
  const nodeName = (id) => {
    const n = catalogNodes.find((x) => x.id === id);
    return n ? n.name : id;
  };
  useEffect(() => {
    const d = status.strategy_init && status.strategy_init.draft && status.strategy_init.draft.directions;
    if (d && d.length) setDirs(d);
    const sids = status.strategy_init && status.strategy_init.draft && status.strategy_init.draft.skill_node_ids;
    if (Array.isArray(sids)) setScopeIds(sids);
    const reasons = status.strategy_init && status.strategy_init.draft && status.strategy_init.draft.skill_node_reasons;
    if (Array.isArray(reasons)) setScopeReasons(reasons);
  }, [status.strategy_init]);
  const setDir = (i, patch) => setDirs((list) => list.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  const setIdea = (i, k, v) => setDirs((list) => list.map((d, j) => {
    if (j !== i) return d;
    const ideas = [...(d.content_ideas || ['', '', '', '', ''])];
    ideas[k] = v;
    return { ...d, content_ideas: ideas };
  }));
  const draftPayload = () => ({ directions: dirs, skill_node_ids: scopeIds, skill_node_reasons: scopeReasons });
  const radarAxes = useMemo(() => {
    const selected = new Set([
      ...scopeIds,
      ...dirs.flatMap((d) => d.skill_node_ids || []),
    ]);
    const nodes = catalogNodes.length
      ? catalogNodes.filter((n) => selected.size === 0 || selected.has(n.id)).slice(0, 12)
      : [];
    return nodes.map((n) => ({
      id: n.id,
      label: n.name,
      value: null,
      scopeValue: selected.has(n.id) ? 1 : null,
      note: 'Phạm vi chiến lược — chưa có Coverage thực',
    }));
  }, [catalogNodes, scopeIds, dirs]);
  const canStart = !!(status.strategy_init && status.strategy_init.can_start_orientations);
  return (
    <div className="card stack" data-fnd="step1">
      <div className="row between">
        <b>Bước 1 · Định hướng phát triển</b>
        <span className="pill">{confirmed ? `Đã xác nhận · v${status.strategy_init.confirmed_version}` : (dirs.length ? 'Chờ xác nhận' : 'Chưa Generate')}</span>
      </div>
      <div className="muted small">Agent đề xuất 5 hướng × 5 Content Ideas + Skill Nodes từ Skill Map ngành. Xác nhận trước khi Keyword Audit. Không tạo Article/Keyword/Topic từ Idea mẫu. Không nhập tỷ trọng.</div>
      {!canStart && !confirmed && (
        <div className="banner warn small">Chưa đủ điều kiện Generate Directions — cần Industry Context + Skill Map ngành đã xác nhận.</div>
      )}
      <div className="row wrap">
        <button className="primary" disabled={busy || !provider || confirmed || !canStart} onClick={() => act(() => unwrap(api.foundation.proposeOrientations({ siteId, dataLanguage, provider })), 'Đã Generate 5 Direction.').then(onRefresh)} data-act="gen-orientations">{dirs.length ? 'Generate lại 5 hướng' : 'Generate 5 hướng ban đầu'}</button>
        <button disabled={busy || confirmed || !dirs.length} onClick={() => act(() => unwrap(api.foundation.orientationSave(siteId, draftPayload())), 'Đã lưu bản nháp định hướng.').then(onRefresh)} data-act="save-orientations">Lưu chỉnh sửa</button>
        <button className="primary" disabled={busy || confirmed || !dirs.some((d) => d.selected !== false && d.name.trim())} onClick={() => act(() => unwrap(api.foundation.orientationConfirm(siteId, draftPayload())), 'Đã xác nhận định hướng — có thể chạy Keyword Audit.').then(onRefresh)} data-act="confirm-orientations">Xác nhận định hướng & Tiếp tục Keyword Audit</button>
        <button disabled={busy || confirmed} onClick={() => setDirs((list) => [...list, emptyOrientation()])}>+ Thêm hướng thủ công</button>
        <button disabled={busy || confirmed || !provider} onClick={() => act(async () => {
          const r = await unwrap(api.foundation.proposeOrientations({ siteId, dataLanguage, provider, extra: true }));
          const more = (r.directions || []).slice(0, 1).map((x) => ({ ...x, selected: true }));
          setDirs((list) => [...list, ...more]);
          return r;
        }, 'Đã thêm hướng mới.').then(onRefresh)} data-act="gen-extra-orientation">Gen hướng mới</button>
      </div>
      {confirmed && <div className="banner small">Step 1 đã khóa cho Audit. Muốn đổi Direction: chỉnh Master Strategy rồi xác nhận lại / xử lý revision mismatch trước khi Audit mới.</div>}
      {(status.strategy_init && status.strategy_init.draft && status.strategy_init.draft.legacy_run_ref) && (
        <div className="banner warn small">Run Keyword cũ ({status.strategy_init.draft.legacy_run_ref}) được giữ để đối chiếu — không dùng làm kết quả phương pháp mới. Owner chạy Step 2 mới sau khi xác nhận.</div>
      )}
      <div className="stack" data-fnd="orientation-cards">
        {dirs.map((d, i) => (
          <div key={i} className="card stack small" data-orientation={i} style={{ opacity: d.selected === false ? 0.55 : 1 }}>
            <div className="row between">
              <label className="row small"><input type="checkbox" checked={d.selected !== false} disabled={confirmed} onChange={(e) => setDir(i, { selected: e.target.checked })} /> Chọn hướng</label>
              <div className="row">
                <button disabled={confirmed || busy || !provider} onClick={() => act(async () => {
                  const r = await unwrap(api.foundation.proposeOrientations({ siteId, dataLanguage, provider, replaceIndex: i, current: dirs }));
                  if (r.directions && r.directions[0]) setDir(i, { ...r.directions[0], selected: d.selected !== false });
                  return r;
                }, 'Đã Gen lại hướng.').then(onRefresh)} data-act={`regen-orientation-${i}`}>Gen lại hướng</button>
                <button disabled={confirmed} onClick={() => setOpen((o) => ({ ...o, [i]: !o[i] }))}>{open[i] ? 'Thu gọn Ideas' : 'Xem 5 Ideas'}</button>
              </div>
            </div>
            <input disabled={confirmed} value={d.name} placeholder="Tên hướng" onChange={(e) => setDir(i, { name: e.target.value })} />
            <div className="row wrap gap">
              <input disabled={confirmed} value={d.objective || ''} placeholder="Mục tiêu (GEO/Traffic/Conversion…)" onChange={(e) => setDir(i, { objective: e.target.value })} style={{ flex: 1 }} />
              <input disabled={confirmed} value={d.audience || ''} placeholder="Đối tượng nội dung" onChange={(e) => setDir(i, { audience: e.target.value })} style={{ flex: 1 }} />
            </div>
            <textarea disabled={confirmed} rows={2} value={d.goal || ''} placeholder="Mục tiêu / mô tả hướng" onChange={(e) => setDir(i, { goal: e.target.value })} />
            <textarea disabled={confirmed} rows={2} value={d.content_scope || ''} placeholder="Phạm vi chủ đề" onChange={(e) => setDir(i, { content_scope: e.target.value })} />
            <textarea disabled={confirmed} rows={2} value={d.reason || ''} placeholder="Lý do phù hợp website" onChange={(e) => setDir(i, { reason: e.target.value })} />
            {(d.skill_node_ids || []).length > 0 && (
              <div className="small">Skill Nodes: {(d.skill_node_ids || []).map((id) => (
                <span key={id} className="tag">{nodeName(id)}</span>
              ))}</div>
            )}
            {(open[i] || !confirmed) && (
              <div className="stack small">
                <b>5 Content Ideas mẫu</b>
                {(d.content_ideas || ['', '', '', '', '']).slice(0, 5).map((idea, k) => (
                  <input key={k} disabled={confirmed} value={idea} placeholder={`Idea ${k + 1}`} onChange={(e) => setIdea(i, k, e.target.value)} />
                ))}
              </div>
            )}
          </div>
        ))}
        {!dirs.length && <div className="muted">Chưa có Direction — bấm Generate.</div>}
      </div>
      {radarAxes.length >= 3 && (
        <div className="card stack small" data-fnd="strategy-scope-radar">
          <b>Phạm vi chiến lược trên Radar</b>
          <div className="muted small">Trước Step 2 chỉ hiện phạm vi đã chọn — không bịa Coverage 75%/80%/100%.</div>
          <RadarChart axes={radarAxes} />
          {scopeReasons.length > 0 && (
            <div className="stack small">
              {scopeReasons.slice(0, 12).map((r) => (
                <div key={r.node_id} className="muted small"><b>{nodeName(r.node_id)}:</b> {r.reason}</div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function FoundationView({ siteId, dataLanguage, provider, siteLabel, onGo, onUnlocked }) {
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

  const load = useCallback(async () => {
    const gen = ++loadGen.current;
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
      reloadTimer.current = setTimeout(() => load().catch(() => {}), 800);
    }
  }), [siteId, load]);

  const act = async (fn, okMsg) => {
    setBusy(true); setMsg(null);
    try {
      const r = await fn();
      if (okMsg) setMsg(typeof okMsg === 'function' ? okMsg(r) : okMsg);
      const s = await load();
      if (s && s.unlocked && onUnlocked) onUnlocked();
      return r;
    } catch (e) { setMsg(e.message); return null; } finally { setBusy(false); }
  };

  const needsReinit = status && (status.requires_reinit || (status.reasons || []).includes('methodology_outdated'));
  const canAudit = !!(status && status.strategy_init && status.strategy_init.can_start_keyword_audit);
  const runRef = status && status.run_ref;
  useEffect(() => {
    if (!status) return;
    const industryReady = !!(status.industry_init && status.industry_init.ready);
    if (status.strategy_init && status.strategy_init.state === 'confirmed' && (runRef || canAudit)) setStep(2);
    else if (industryReady && !(runRef && status.strategy_init && status.strategy_init.state === 'confirmed')) setStep(1);
    else if (!industryReady) setStep(0);
  }, [status, runRef, canAudit]);
  if (!status) {
    return <div className="stack" data-view="foundation"><h3>Keyword Foundation</h3>{msg ? <div className="banner danger small">{msg}</div> : <div className="muted">Đang tải…</div>}</div>;
  }

  const cov = status.coverage || {};
  const [stLabel, stCls] = STATE[status.state] || [status.state, ''];
  const running = runner && runner.live;
  const directions = new Map(((strategy && (strategy.draft || strategy.active) && (strategy.draft || strategy.active).body.directions) || []).map((d) => [d.id, d.name]));
  const life = LIFE[status.lifecycle] || status.lifecycle || stLabel;
  const activeVer = status.strategy && status.strategy.active_version;

  return (
    <div className="stack" data-view="foundation">
      <div className="row between">
        <h3>Initialization · {siteLabel}</h3>
        <span className={`pill ${stCls}`} data-fnd="state">{life}{status.unlocked ? ' · Growth mở' : ''}</span>
      </div>
      {msg && <div className="banner small" data-fnd="msg">{msg}</div>}
      {needsReinit && (
        <div className="banner warn stack small" data-fnd="reinit">
          <div>Methodology cũ{status.methodology_version ? ` (run: ${status.methodology_version})` : ''} — hiện tại {status.current_methodology || 'two-stage'}. Kết quả Keyword trước khi có chiến lược xác nhận không được coi là hợp lệ theo phương pháp mới. Giữ lịch sử; Owner chủ động chạy Step 1 rồi Step 2.</div>
        </div>
      )}
      {(status.reasons || []).includes('strategy_revision_mismatch') && (
        <div className="banner danger small">Strategy revision mismatch — Direction đã đổi sau Audit. Không trộn kết quả; chạy lại Keyword Audit theo revision đã xác nhận.</div>
      )}

      <WebsiteOverview overview={overview} status={status} runner={runner} loading={overviewLoading} skillMetrics={skillMetrics} />

      <div className="tabs" data-fnd="steps">
        <button className={step === 0 ? 'on' : ''} onClick={() => setStep(0)} data-step="0">Bước 0 · Industry</button>
        <button className={step === 1 ? 'on' : ''} onClick={() => setStep(1)} data-step="1" disabled={!(status.industry_init && status.industry_init.ready) && !(status.strategy_init && status.strategy_init.state === 'confirmed')}>Bước 1 · Định hướng</button>
        <button className={step === 2 ? 'on' : ''} onClick={() => setStep(2)} data-step="2" disabled={!canAudit && !runRef}>Bước 2 · Keyword Foundation</button>
      </div>

      {step === 0 && (
        <div className="card stack" data-fnd="step0">
          <b>Bước 0 · Industry Context</b>
          <div className="small">Bắt buộc trước Generate 5 Directions. Industry là kiến thức ngành dùng chung — quản lý tại menu Industry Context.</div>
          <div>Trạng thái: {status.industry_init?.state || '—'} {status.industry_init?.ready ? <span className="pill pill-ok">Ready</span> : <span className="pill pill-partial">Blocked</span>}</div>
          {status.industry_init?.industry_context_key && <div>Key: <code>{status.industry_init.industry_context_key}</code></div>}
          {(status.industry_init?.reasons || []).length > 0 && <div className="muted small">{status.industry_init.reasons.join(', ')}</div>}
          <div className="row">
            <button className="primary" onClick={() => onGo && onGo('industry')}>Mở Industry Context</button>
            <button disabled={busy || !(status.industry_init && status.industry_init.industry_context_key) || status.industry_init.ready} onClick={() => act(() => unwrap(api.industry.confirmSite(siteId)), 'Đã xác nhận Step 0').then(load)}>Xác nhận Industry cho website này</button>
          </div>
        </div>
      )}
      {step === 1 && !(status.industry_init && status.industry_init.ready) && !(status.strategy_init && status.strategy_init.state === 'confirmed') && (
        <div className="banner warn small">Chưa xác nhận Step 0 — Generate định hướng bị khóa (backend gate).</div>
      )}
      {step === 1 && <OrientationStep siteId={siteId} dataLanguage={dataLanguage} provider={provider} status={status} busy={busy} act={act} onRefresh={load} />}

      {step === 2 && !canAudit && !runRef && (
        <div className="banner warn small">Chưa xác nhận Step 1 — Keyword Audit bị khóa (backend gate).</div>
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
              <span>Đã đánh giá: <b>{cov.evaluated ?? 0}</b></span>
              <span>Đề xuất: <b>{cov.proposed ?? 0}</b></span>
              <span>Đã duyệt: <b>{cov.approved ?? 0}</b></span>
              <span>Đã áp dụng: <b>{cov.applied ?? 0}</b></span>
              <span>Còn lại: <b>{cov.pending ?? '—'}</b></span>
              <span>{cov.percent ?? 0}%</span>
            </div>
          </div>

          <div className="card stack" data-fnd="runner">
            <div className="row between">
              <b>Bước 2 · Keyword Audit ({provider || 'chưa chọn provider'})</b>
              <span className="pill" data-fnd="run-status">{RUN[(runner && runner.status) || 'idle'] || runner.status}{runner && runner.phase && (runner.status === 'running' || runner.status === 'paused') ? ` · ${PHASE[runner.phase] || runner.phase}` : ''}</span>
            </div>
            <div className="muted small">Đánh giá Keyword theo toàn bộ Direction đã xác nhận (Traffic/GEO/B2B…), không chỉ ngành sản xuất cốt lõi. Ngoại vi có giá trị ≠ cách ly.</div>
            {runner && runner.batches ? <div className="small">Đã xử lý {runner.batches} lô{runner.lastBatch ? ` · lô #${runner.lastBatch}` : ''}{runner.updatedAt ? ` · ${runner.updatedAt.slice(11, 19)}` : ''}</div> : null}
            {runner && runner.error && <div className="banner danger small" data-fnd="run-error">{runner.error}</div>}
            <div className="row">
              {!running && <button className="primary" disabled={busy || !provider || status.state === 'unavailable' || (!canAudit && !runRef)} onClick={() => act(() => unwrap(api.foundation.run({ siteId, dataLanguage, provider })), 'Đã bắt đầu / tiếp tục Keyword Audit.')} data-act="fnd-run">{runRef ? 'Tiếp tục khảo sát' : 'Bắt đầu Keyword Audit'}</button>}
              {running && <button disabled={busy} onClick={() => act(() => unwrap(api.foundation.pause(siteId)), 'Sẽ dừng sau lô hiện tại.')} data-act="fnd-pause">Tạm dừng</button>}
              {!running && runRef && canAudit && <button disabled={busy || !provider} onClick={() => act(() => unwrap(api.foundation.run({ siteId, dataLanguage, provider, restart: true })), 'Đã mở lượt Keyword Audit mới theo chiến lược đã xác nhận.')} data-act="fnd-restart">Khảo sát lại toàn bộ</button>}
              {!provider && <span className="muted small">Chọn provider trong Agent hoặc Settings.</span>}
            </div>
            <div className="banner small" data-fnd="strategy-status">
              Strategy hiệu lực: {activeVer ? `v${activeVer}` : '—'}
              <button onClick={() => onGo('master-strategy')} data-act="go-strategy">Mở Master Strategy</button>
            </div>
          </div>

          {runRef && <Review siteId={siteId} runRef={runRef} directions={directions} busy={busy} act={act} refreshKey={cov.evaluated} />}

          {runRef && (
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
