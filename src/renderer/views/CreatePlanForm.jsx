import React, { useEffect, useState } from 'react';
import { api, unwrap } from '../api';

const SCOPES = [['outside_projects', 'Bài chưa có trong Content Project'], ['inside_projects', 'Bài đang trong Content Project'], ['entire_site', 'Toàn website']];

/** Rewrite/New split of a request — identical to ContentPlanCandidateService::allocation (round half up). */
export function splitCount(count, percent) {
  const rewrite = Math.round((count * percent) / 100);
  return { rewrite, new: count - rewrite };
}

/** The new-article share the Owner set in Planning settings. */
const planningRatio = async () => {
  const s = await unwrap(api.planning.settings(new Date().toISOString().slice(0, 7))).catch(() => null);
  return s && s.new_percent != null ? Number(s.new_percent) : null;
};

/**
 * New-article ratio: the active Master Strategy's own, else the one in Planning settings.
 * undefined = loading, 'legacy' = backend without it, null = not configured anywhere.
 */
function useNewArticleRatio(siteId) {
  const [state, setState] = useState({ siteId: null, ratio: undefined, from: '' });
  useEffect(() => {
    let alive = true;
    const put = (ratio, from = 'Master Strategy') => { if (alive) setState({ siteId, ratio, from }); };
    unwrap(api.foundation.strategy(siteId)).then(async (d) => (d && d.active && d.active.new_article_ratio != null ? put(d.active.new_article_ratio) : put(await planningRatio(), 'cài đặt Planning'))).catch((e) => put(e.kind === 'capability_required' ? 'legacy' : null));
    return () => { alive = false; };
  }, [siteId]);
  return state.siteId === siteId ? state : { ratio: undefined, from: '' };
}

/** New single plan: website, amount and scope. The backend picks the articles and keywords; nothing is ticked by hand. */
export function CreatePlanForm({ sites, language, initialSite, onCreated, onGo }) {
  const [siteId, setSite] = useState(initialSite);
  return (
    <div className="stack pl-child" data-form="create-plan">
      <label className="field">Website
        <select value={siteId} onChange={(e) => setSite(Number(e.target.value))} data-cp="site">{sites.map((s) => <option key={s.id} value={s.id}>{s.domain}</option>)}</select>
      </label>
      <CreatePlanFields key={siteId} siteId={siteId} dataLanguage={language(siteId)} onCreated={onCreated} onGo={onGo} />
    </div>
  );
}

function CreatePlanFields({ siteId, dataLanguage, onCreated, onGo }) {
  const { ratio: strategyRatio, from: ratioFrom } = useNewArticleRatio(siteId);
  const [title, setTitle] = useState('');
  const [count, setCount] = useState(20);
  const [legacyPercent, setPercent] = useState(50);
  const legacy = strategyRatio === 'legacy';
  // Rewrite share = 100 − new-article ratio.
  const percent = legacy ? legacyPercent : typeof strategyRatio === 'number' ? 100 - strategyRatio : null;
  const [scope, setScope] = useState('outside_projects');
  const [stats, setStats] = useState(null);
  const [busy, setBusy] = useState(false);
  const [shortage, setShortage] = useState(null);
  const [err, setErr] = useState(null);
  const [savedNote, setSavedNote] = useState(null);
  // V0.5 WP11: website defaults (settings) prefill the manual fallback; the 20 at 80% = 16/4 split is unchanged.
  useEffect(() => {
    let alive = true;
    unwrap(api.contentPlans.defaults(siteId)).then((d) => { if (alive && d) { setCount(d.count); if (legacy) setPercent(d.rewritePercent); setScope(d.scope); } }).catch(() => {});
    return () => { alive = false; };
  }, [siteId, legacy]);
  const saveDefaults = async () => {
    const cur = await unwrap(api.contentPlans.defaults(siteId)).catch(() => null);
    await unwrap(api.contentPlans.saveDefaults(siteId, { count, rewritePercent: percent ?? (cur && cur.rewritePercent) ?? 0, scope, writerIds: (cur && cur.writerIds) || [] }));
    setSavedNote(`Đã lưu mặc định cho website: ${count} bài${percent !== null ? `, viết lại ${percent}% (${splitCount(count, percent).rewrite}/${splitCount(count, percent).new})` : ''}.`);
  };
  useEffect(() => {
    let alive = true;
    if (percent === null) { setStats(null); return () => {}; }
    const t = setTimeout(() => {
      unwrap(api.contentPlans.stats({ siteId, dataLanguage, scope, count, rewritePercent: percent })).then((s) => { if (alive) { setStats(s); setErr(null); } }).catch((e) => alive && setErr(e.message));
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [siteId, dataLanguage, scope, count, percent]);
  const a = stats && stats.allocation;
  // Counts follow the slider immediately (same rounding as the backend allocation); the backend preview is only
  // used once it describes exactly this count + ratio, and Create is refused while it is stale (item 10).
  const want = percent === null ? { rewrite: 0, new: 0 } : splitCount(count, percent);
  const fresh = !!(a && a.requested === count && a.rewrite_percent === percent && stats.stats && stats.stats.article_scope === scope);
  const ord = stats && stats.stats && stats.stats.ordering;
  const create = async (acceptShortage = false) => {
    setBusy(true); setErr(null);
    try {
      const res = await unwrap(api.contentPlans.create({ siteId, dataLanguage, title: title.trim(), scope, count, rewritePercent: percent, acceptShortage, expectedRewrite: want.rewrite, expectedNew: want.new }));
      if (res.shortage) { setShortage(res.allocation); return; }
      setShortage(null);
      onCreated(res.plan.plan_ref);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="stack" data-step="candidates">
      {err && <div className="banner danger small" data-error="cp">{err}</div>}
      <div className="stack">
        <label className="field">Tên kế hoạch <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Không bắt buộc" data-cp="title" /></label>
        <label className="field">Số lượng bài <input type="number" min={1} max={200} value={count} onChange={(e) => setCount(Math.max(1, Math.min(200, Number(e.target.value) || 1)))} data-cp="count" /></label>
        <div className="field">
          {percent === null ? (
            <div className="banner warn small" data-cp="ratio-missing">
              {strategyRatio === undefined ? 'Đang đọc tỷ lệ bài mới / bài cũ…' : 'Tỷ lệ bài mới / bài cũ chưa được cấu hình trong Master Strategy hay cài đặt Planning.'}
              {strategyRatio === null && onGo && <button onClick={() => onGo('master-strategy')} data-act="go-ratio">Cấu hình trong Master Strategy</button>}
            </div>
          ) : <>
          <div className="row between small"><span>Viết lại {percent}%</span><span>Viết mới {100 - percent}%</span>{!legacy && <span className="muted" data-cp="ratio-from">theo {ratioFrom}</span>}</div>
          {legacy && <input type="range" min={0} max={100} step={5} value={percent} onChange={(e) => setPercent(Number(e.target.value))} data-cp="ratio" style={{ width: '100%' }} />}
          <div className="row between small muted"><span data-cp="rewrite-wanted">{want.rewrite} bài viết lại</span><span data-cp="new-wanted">{want.new} bài viết mới</span></div>
          </>}
          {percent !== null && !fresh && <div className="muted small" data-cp="preview-stale">Đang tính lại cho {count} mục · {percent}% viết lại…</div>}
          {ord && <div className="muted small" data-cp="ordering">Thứ tự chọn: viết lại {ord.rewrite_with_seo_score > 0 ? `SEO Score thấp trước (${ord.rewrite_with_seo_score} bài có điểm), rồi bài lâu chưa cập nhật` : 'bài lâu chưa cập nhật trước — chưa có SEO Score nào trong phạm vi này'} · bài mới {ord.new_with_search_volume > 0 ? 'search volume cao trước' : 'theo thứ tự từ khóa — chưa có search volume'}.</div>}
        </div>
        <div className="field">Phạm vi bài viết
          <div className="tabs" data-cp="scope">{SCOPES.map(([k, l]) => <button key={k} className={scope === k ? 'on' : ''} onClick={() => setScope(k)} data-scope-mode={k}>{l}</button>)}</div>
        </div>
      </div>
      {stats && (
        <div className="metrics" data-cp="stats">
          <Metric label="Bài đủ điều kiện" value={stats.stats.rewrite.eligible} note={`${stats.stats.rewrite.in_scope} trong phạm vi`} id="rewrite-eligible" />
          <Metric label="Đang cách ly" value={stats.stats.rewrite.quarantined} id="rewrite-quarantined" />
          <Metric label="Đang được kế hoạch khác giữ" value={stats.stats.rewrite.reserved} id="rewrite-reserved" />
          <Metric label="Đang trong công việc" value={stats.stats.rewrite.in_planning_work} id="rewrite-open" />
          {stats.stats.rewrite.wordpress_pages_excluded != null && <Metric label="Trang WordPress (không viết lại)" value={stats.stats.rewrite.wordpress_pages_excluded} note="Trang hệ thống WooCommerce, giới thiệu, chính sách — xem riêng" id="rewrite-pages" />}
          <Metric label="Từ khóa đủ điều kiện (bài mới)" value={stats.stats.new.eligible} id="new-eligible" />
        </div>
      )}
      {a && !a.satisfiable && !shortage && <div className="banner warn small" data-cp="shortage-hint">Chưa đủ bài: viết lại thiếu {a.shortage.rewrite}, viết mới thiếu {a.shortage.new}. Tỷ lệ không tự đổi.</div>}
      {shortage && (
        <div className="banner warn" data-cp="shortage">Không đủ bài cho tỷ lệ đã chọn: viết lại có {shortage.rewrite_available}/{shortage.rewrite_wanted}, viết mới có {shortage.new_available}/{shortage.new_wanted}. Tỷ lệ yêu cầu được giữ nguyên.
          <div className="row"><button onClick={() => create(true)} disabled={busy} data-act="accept-shortage">Tạo với số hiện có</button><button onClick={() => setShortage(null)}>Đổi lựa chọn</button></div>
        </div>
      )}
      <div className="row"><button className="primary" onClick={() => create(false)} disabled={busy || percent === null} data-act="create-plan">{busy ? 'Đang giữ chỗ…' : 'Tạo kế hoạch'}</button><button onClick={saveDefaults} disabled={busy} data-act="save-defaults">Lưu làm mặc định cho website</button></div>
      {savedNote && <div className="banner info small">{savedNote}</div>}
    </div>
  );
}

function Metric({ label, value, note, id }) {
  return <div className="metric" data-metric={id}><div className="metric-label">{label}</div><div className="metric-value">{value ?? '—'}</div>{note && <div className="metric-note">{note}</div>}</div>;
}
