import React, { useEffect, useMemo, useState } from 'react';
import { api, unwrap } from '../api';

/**
 * Plans UI V2 (V0.4 WP5): Plan → Work Groups → Items. Group cards with problem / direction / coverage / action,
 * item rows with the system original (left) and the Agent's proposal (right), independent relevance / priority /
 * treatment chips, impact, index warning (publication year + Google site: link + stored Index Health), selection,
 * partial approval per group, 50-row pagination. Nothing runs without an explicit Manager action.
 */

const PAGE = 50;
const MODULE_NAME = { keyword: 'Keyword', topic: 'Topic', article: 'Article', quick_fix: 'Quick Fix', internal_link: 'Internal Link', system: 'System' };
const PROCESSING_NAME = { audit_required: 'Cần duyệt', direct: 'Thực thi trực tiếp', capability_gap: 'Cần phát triển' };
const PLAN_STATUS = { draft: 'Chờ duyệt', partially_decided: 'Đã quyết định một phần', decided: 'Đã quyết định', rejected: 'Từ chối' };
const GROUP_STATUS = {
  pending: 'Chờ duyệt', approved: 'Đã duyệt', rejected: 'Từ chối', applying: 'Đang áp dụng', applied: 'Đã áp dụng',
  partially_applied: 'Áp dụng một phần', failed: 'Lỗi', handed_off: 'Đã chuyển', decision_recorded: 'Đã ghi quyết định',
};
const GROUP_PILL = { pending: 'partial', approved: 'plan-approved', rejected: 'error', applying: 'partial', applied: 'ok', partially_applied: 'partial', failed: 'error', handed_off: 'plan-approved', decision_recorded: 'ok' };
const REJECT_REASON = {
  wordpress_page_not_in_rewrite_batches: 'Trang WordPress (trang hệ thống hoặc giới thiệu), không đưa vào lô viết lại',
  quarantined_or_excluded: 'Đang cách ly', reserved_by_active_content_plan: 'Đang được Content Plan khác giữ',
  not_published_in_website_or_language: 'Không còn đăng trên website hoặc khác ngôn ngữ', in_open_content_project_work: 'Đang trong Content Project',
  already_has_focus_article: 'Từ khóa đã có bài chính', hidden_from_seo: 'Từ khóa bị ẩn khỏi SEO', not_in_website_keyword_inventory: 'Không có trong kho từ khóa website',
};
const RELEVANCE = { irrelevant: ['Không liên quan', 'error'], limited: ['Hạn chế', 'partial'], adjacent: ['Lân cận', 'plan-approved'], direct: ['Trực tiếp', 'ok'], core: ['Cốt lõi', 'ok'] };
const ACTION_LABEL = {
  'keyword.keep': 'Giữ', 'keyword.limit': 'Giữ, hạn chế', 'keyword.exclude': 'Loại khỏi website', 'keyword.assign_topic': 'Chuyển chủ đề', 'keyword.assign_group': 'Chuyển nhóm từ khóa', 'keyword.new_article': 'Bài mới',
  'topic.keep': 'Giữ', 'topic.limit': 'Giữ, hạn chế', 'topic.exclude': 'Loại khỏi MCP', 'topic.merge_into': 'Gộp chủ đề (ghi quyết định)', 'topic.needs_content': 'Cần thêm nội dung',
  'article.keep': 'Giữ', 'article.limit': 'Giữ, không mở rộng', 'article.quick_fix': 'Sửa nhanh', 'article.rewrite': 'Viết lại', 'article.full_rewrite': 'Viết lại toàn bộ', 'article.quarantine': 'Cách ly',
  'internal_link.need_inbound': 'Cần inbound link', 'link_pool.replenish': 'Bổ sung Link Pool', 'content_plan.start': 'Mở Content Plan',
};
const QF_STATUS = { queued: 'Đang chờ', running: 'Đang chạy', completed: 'Hoàn tất', completed_with_errors: 'Hoàn tất (có lỗi)', cancelled: 'Đã dừng' };
const RESULT_LABEL = { applied: 'Đã áp dụng', unchanged: 'Không đổi', recorded: 'Đã ghi', rejected: 'Bị từ chối', failed: 'Lỗi', queued: 'Đang chờ', running: 'Đang chạy', succeeded: 'Thành công', noop: 'Không cần sửa', blocked: 'Bị chặn', cancelled: 'Đã dừng' };
const RESULT_STATE = { applied: 'ok', unchanged: 'ok', recorded: 'ok', rejected: 'error', failed: 'error', queued: 'partial', running: 'partial', succeeded: 'ok', noop: 'ok', blocked: 'error', cancelled: 'unavailable' };

const fmtDate = (v) => (v ? String(v).slice(0, 10) : '—');
const blank = (v) => v === null || v === undefined || v === '';

// V0.5 WP6 — business wording only: no raw field names, no JSON, destination names instead of refs.
const URGENCY = { 1: 'Rất gấp', 2: 'Gấp', 3: 'Bình thường', 4: 'Có thể chờ', 5: 'Không gấp' };
const FIX_LABEL = { faq: 'FAQ', featured_snippet: 'Featured Snippet', cta: 'CTA', meta: 'Meta (tiêu đề/mô tả)' };
const CONFIDENCE = { high: 'Độ tin cậy cao', medium: 'Độ tin cậy trung bình', low: 'Độ tin cậy thấp' };
const INTENT = { informational: 'Thông tin', commercial: 'Thương mại', transactional: 'Giao dịch', navigational: 'Điều hướng' };
const ENRICH_LABEL = { search_intent: 'Ý định tìm kiếm', audience: 'Đối tượng', industry: 'Ngành', product_category: 'Nhóm sản phẩm', semantic_tags: 'Thẻ ngữ nghĩa' };
const PROCESSING_NOTE = {
  audit_required: 'Cần duyệt: Điều tra → Đánh giá tác động → Xem xét → Duyệt → Thực thi → Kiểm tra',
  direct: 'Thực thi trực tiếp: Kiểm tra → Chọn → Thực thi → Theo dõi (không cần bước duyệt riêng)',
  capability_gap: 'Chưa có chức năng hệ thống cho việc này',
};
const DEP_COUNTS = [
  ['keywords', 'từ khóa thành viên'], ['articles', 'bài viết'], ['internal_links_anchor', 'link nội bộ dùng anchor'], ['internal_links_to_articles', 'link nội bộ trỏ tới bài'],
  ['content_project_tasks', 'việc trong Content Project'], ['reservations', 'đang được Content Plan giữ'], ['locked_memberships', 'thành viên bị khóa'], ['manual_memberships', 'thành viên thủ công'],
];
const UNKNOWN_FAMILY = {
  member_keywords: 'từ khóa thành viên', keywords: 'từ khóa', keyword_membership: 'thành viên khóa/thủ công', focus_articles: 'bài trọng tâm', focus_keyword_articles: 'bài theo từ khóa chính',
  internal_links_anchor: 'link nội bộ dùng anchor', articles: 'bài viết', internal_links_to_articles: 'link nội bộ trỏ tới bài', content_project_tasks: 'Content Project', reservations: 'Content Plan',
};
/** Count families each unknown family makes unknown (shown as "chưa xác định", never 0). */
const UNKNOWN_AFFECTS = {
  member_keywords: ['keywords', 'articles', 'internal_links_anchor', 'locked_memberships', 'manual_memberships', 'content_project_tasks', 'reservations'], keywords: ['keywords'],
  keyword_membership: ['locked_memberships', 'manual_memberships'], focus_articles: ['articles'], focus_keyword_articles: ['articles'], internal_links_anchor: ['internal_links_anchor'],
  articles: ['articles'], internal_links_to_articles: ['internal_links_to_articles'], content_project_tasks: ['content_project_tasks'], reservations: ['reservations'],
};
const EFFECT_LABEL = {
  topic_membership: 'thành viên chủ đề', keyword_group_membership: 'thành viên nhóm từ khóa', website_candidate_pool: 'ứng viên của website', topic_mcp_visibility: 'hiển thị chủ đề trong MCP',
  member_keywords_to_move: 'từ khóa cần chuyển', candidate_pools: 'nhóm ứng viên', content: 'nội dung bài', articles_needing_content_review: 'bài cần rà nội dung', anchor_links_to_review: 'anchor link cần rà',
  articles: 'bài viết', internal_links: 'link nội bộ', keyword_identity: 'định danh từ khóa', focus_article: 'bài trọng tâm', member_keywords: 'từ khóa thành viên', wordpress_post: 'bài WordPress',
  inbound_links: 'link trỏ về', article_id: 'ID bài', url: 'URL',
};
const membershipText = (m) => (!m ? '' : [m.locked ? '🔒 khóa' : null, m.source === 'manual' ? 'thủ công' : null].filter(Boolean).join(', '));
const effectList = (obj) => Object.entries(obj || {}).map(([k, v]) => `${EFFECT_LABEL[k] || k.replace(/_/g, ' ')}${typeof v === 'number' ? ` (${v})` : ''}`).join(', ');

/** Agent free text (summary, notes, open questions): known record refs are shown by name, unknown ones as "#id". */
const KIND_WORD = { article: 'bài', keyword: 'từ khóa', topic: 'chủ đề', keyword_group: 'nhóm', group: 'nhóm' };
function humanize(text, names) {
  return String(text || '').replace(/\b(article|keyword|topic|keyword_group|group):(\d+)\b/g, (m, k, id) => (names && names[m] ? `“${names[m]}”` : `${KIND_WORD[k] || k} #${id}`));
}

/** Name of a referenced record (topic/keyword/group/article), never the bare ref. */
function NameOf({ refv, names }) {
  if (!refv) return <span className="muted">—</span>;
  const n = names && names[refv];
  return n ? <span title={refv}>{n}</span> : <span className="muted" title={refv}>Bản ghi #{String(refv).split(':')[1]} (chưa đọc được tên)</span>;
}

/** Aligned comparison rows: label | existing | proposed. Article: keyword / title / description; Keyword/Topic: source vs target. */
function compareRows(item, action, names) {
  const o = item.original || {};
  const p = item.proposed || {};
  const t = item.ref.split(':')[0];
  const rows = [];
  if (t === 'article') {
    rows.push(['Từ khóa chính', o.focus_keyword, p.primary_keyword || (p.meta && p.meta.focus_keyword)]);
    rows.push(['Tiêu đề', o.title, p.title || (p.meta && p.meta.title)]);
    rows.push(['Mô tả', o.meta_description, p.description || (p.meta && p.meta.meta_description)]);
    if (p.writing_direction) rows.push(['Hướng viết', null, p.writing_direction]);
    if (p.fixes) rows.push(['Hạng mục sửa', null, p.fixes.map((f) => FIX_LABEL[f] || f).join(', ')]);
    if (p.anchor_hint) rows.push(['Gợi ý anchor', null, p.anchor_hint]);
  }
  if (t === 'keyword') {
    rows.push(['Từ khóa', o.phrase, null]);
    if (action === 'keyword.assign_topic') rows.push(['Chủ đề', o.topic ? `${o.topic.name}${o.topic.membership_locked ? ' 🔒' : ''}` : 'Chưa có chủ đề', <NameOf refv={p.topic_ref} names={names} />]);
    else if (action === 'keyword.assign_group') rows.push(['Nhóm từ khóa', o.keyword_group ? o.keyword_group.name : 'Chưa có nhóm', <NameOf refv={p.group_ref} names={names} />]);
    else rows.push(['Chủ đề', o.topic ? o.topic.name : 'Chưa có chủ đề', null]);
    if (p.duplicate_of) rows.push(['Trùng với', null, <NameOf refv={p.duplicate_of} names={names} />]);
    if (action === 'keyword.new_article') { rows.push(['Tiêu đề bài mới', null, p.title]); rows.push(['Mô tả', null, p.description]); }
  }
  if (t === 'topic') {
    rows.push(['Chủ đề', o.name, action === 'topic.merge_into' ? <>Gộp vào: <NameOf refv={p.into_ref} names={names} /></> : null]);
    if (p.note) rows.push(['Ghi chú', null, p.note]);
  }
  if (t === 'keyword_group') rows.push(['Nhóm', o.name, null]);
  if (p.urgency) rows.push(['Mức gấp', null, URGENCY[p.urgency] || p.urgency]);
  return rows;
}

function CompareCell({ item, action, names }) {
  if (!item.original) return <div className="muted small">Không tìm thấy trong website (giữ nguyên, đánh dấu chưa xác định)</div>;
  const rows = compareRows(item, action, names);
  const sub = [];
  const o = item.original;
  if (o.search_volume != null) sub.push(`SV ${o.search_volume}`);
  if (o.seo_score != null) sub.push(`Điểm SEO ${o.seo_score}`); else if (item.ref.startsWith('article:')) sub.push('Điểm SEO: chưa có');
  if (o.keyword_count != null) sub.push(`${o.keyword_count} từ khóa · ${o.article_count} bài`);
  if (o.quarantined) sub.push('Đang cách ly');
  if (o.excluded_in_website) sub.push('Đang bị loại khỏi website');
  return (
    <div className="pv2-cmp">
      <div className="pv2-cmp-grid">
        {rows.map(([label, cur, next], i) => (
          <React.Fragment key={i}>
            <div className="pv2-cmp-l">{label}</div>
            <div className="pv2-cmp-a">{blank(cur) ? <span className="muted">—</span> : cur}</div>
            <div className={`pv2-cmp-b${blank(next) ? '' : ' changed'}`}>{blank(next) ? <span className="muted">Giữ nguyên</span> : next}</div>
          </React.Fragment>
        ))}
      </div>
      {(sub.length > 0 || o.url) && <div className="muted small">{sub.join(' · ')}{o.url ? <span className="pv2-url" title={o.url}> · {o.url}</span> : null}</div>}
    </div>
  );
}

function IndexChip({ index }) {
  if (!index) return null;
  const h = index.index_health;
  return (
    <span className="pv2-index">
      {index.warn && <span className="pill pill-partial" title="Bài xuất bản gần đây — kiểm tra index trước khi viết lại/cách ly. Đây là gợi ý, không phải trạng thái index đã xác minh.">⚠ {index.label}</span>}
      {!index.warn && index.label && <span className="pill pill-unavailable">{index.label}</span>}
      {!index.label && <span className="muted small">chưa có ngày xuất bản</span>}
      {h && <span className={`pill pill-${h.status === 'indexed' ? 'ok' : 'partial'}`} title={`GSC Index Health đã lưu · quan sát ${fmtDate(h.observed_at)}`}>GSC: {h.status} · {fmtDate(h.observed_at)}</span>}
      {index.google_url && <button className="link small" onClick={() => api.plansV2.openGoogleSite(index.google_url)}>site: ↗</button>}
      {index.url_missing && <span className="muted small" title="Bài chưa có URL WordPress chính thức trong dữ liệu; không tạo link site:.">chưa có URL chính thức</span>}
    </span>
  );
}

/** Compact authoritative impact (WP7). Unknown families are shown as unknown, never as 0. */
function ImpactSummary({ deps, impact }) {
  if (deps && deps.counts) {
    const unknown = new Set(deps.unknown || []);
    const parts = DEP_COUNTS.filter(([k]) => deps.counts[k] > 0 && ![...unknown].some((u) => (UNKNOWN_AFFECTS[u] || []).includes(k))).map(([k, l]) => `${deps.counts[k]} ${l}`);
    return (
      <div className="small">
        {parts.length ? parts.slice(0, 3).join(' · ') : (unknown.size ? null : <span className="muted">Không có quan hệ</span>)}{parts.length > 3 ? ' …' : ''}
        {unknown.size > 0 && <div><span className="pill pill-partial" title="Chưa đọc được — không coi là 0">Chưa xác định: {[...unknown].map((u) => UNKNOWN_FAMILY[u] || u).join(', ')}</span></div>}
      </div>
    );
  }
  if (deps && deps.status === 'unavailable') return <span className="pill pill-partial">Chưa đọc được tác động</span>;
  if (!impact) return <span className="muted small">Chưa đánh giá</span>;
  const total = (impact.direct_count || 0) + (impact.indirect_count || 0);
  return <span className="small">{total === 0 ? 'Không có quan hệ' : `Trực tiếp ${impact.direct_count} · Gián tiếp ${impact.indirect_count}`}</span>;
}

/** Full affected-resource list, loaded on demand from the authoritative analysis (site/language scoped). */
function ImpactDetail({ planId, item, action, names = {}, onChanged }) {
  const [full, setFull] = useState(null);
  const [err, setErr] = useState(null);
  const d = full || item.dependencies;
  const load = async () => { setErr(null); try { setFull(await unwrap(api.plansV2.dependencies(planId, item.ref))); } catch (e) { setErr(e.message); } };
  const impact = item.impact;
  const titles = new Map(((full && full.articles) || []).map((a) => [a.ref, a.title]));
  const artTitle = (ref) => titles.get(ref) || `bài #${String(ref).split(':')[1]}`;
  return (
    <div className="pv2-impact-full">
      {d && d.counts ? (
        <>
          <div className="small"><b>Tác động</b> {d.status === 'complete' ? <span className="pill pill-ok">đầy đủ</span> : <span className="pill pill-partial">chưa đầy đủ</span>} <span className="muted">· {d.scope ? `website ${d.scope.site_id} · ${d.scope.data_language}` : ''} · {fmtDate(d.computed_at)}</span></div>
          <ul className="small">{DEP_COUNTS.map(([k, l]) => <li key={k}>{(d.unknown || []).some((u) => (UNKNOWN_AFFECTS[u] || []).includes(k)) ? <span className="muted">chưa xác định</span> : d.counts[k]} {l}</li>)}</ul>
          {d.operation_effects && d.operation_effects[action] && <div className="small muted">Thao tác này thay đổi: {effectList(d.operation_effects[action].changes) || '—'} · giữ nguyên: {effectList(d.operation_effects[action].preserves) || '—'}{d.operation_effects[action].content_change ? ' · có thay đổi nội dung' : ''}</div>}
          {full ? (
            <>
              {(full.keywords || []).length > 0 && <details><summary className="small">{full.keywords.length} từ khóa</summary><ul className="small">{full.keywords.map((k) => <li key={k.ref}>{k.phrase || `#${k.ref.split(':')[1]}`}{membershipText(k.membership) ? ` · ${membershipText(k.membership)}` : ''}{k.focus_article_ref ? ` · bài chính: ${artTitle(k.focus_article_ref)}` : ''}</li>)}</ul></details>}
              {(full.articles || []).length > 0 && <details><summary className="small">{full.articles.length} bài viết</summary><ul className="small">{full.articles.map((a) => <li key={a.ref}>{a.title}{a.seo_score != null ? ` · điểm ${a.seo_score}` : ' · điểm: chưa có'}{a.inbound_links ? ` · ${a.inbound_links} inbound` : ''}{a.open_tasks ? ' · đang trong Content Project' : ''}{a.reserved ? ' · đang được giữ' : ''}</li>)}</ul></details>}
              {(full.internal_links || []).length > 0 && <details><summary className="small">{full.internal_links.length} link nội bộ</summary><ul className="small">{full.internal_links.map((l, i) => <li key={i}>“{l.anchor || '—'}” · {artTitle(l.source_ref)} → {l.target_ref ? artTitle(l.target_ref) : 'chưa xác định đích'}</li>)}</ul></details>}
              {(full.content_project_tasks || []).length > 0 && <details><summary className="small">{full.content_project_tasks.length} việc Content Project</summary><ul className="small">{full.content_project_tasks.map((t, i) => <li key={i}>{t.project} · {t.keyword || (t.article_ref ? artTitle(t.article_ref) : '')} · {t.status}</li>)}</ul></details>}
              {(full.reservations || []).length > 0 && <details><summary className="small">{full.reservations.length} giữ chỗ Content Plan</summary><ul className="small">{full.reservations.map((r, i) => <li key={i}>{r.plan_ref} · {r.plan_status} · {r.state}{r.ref ? ` · ${r.ref.startsWith('article:') ? artTitle(r.ref) : 'từ khóa #' + r.ref.split(':')[1]}` : ''}</li>)}</ul></details>}
              {full.truncated && <div className="muted small">Danh sách đã rút gọn; tổng số ở trên là đầy đủ.</div>}
              {/^(keyword|topic):/.test(item.ref) && (full.articles || []).length > 0 && <RemediationForm planId={planId} item={item} articles={full.articles} names={names} onCreated={onChanged} />}
            </>
          ) : <button className="link small" onClick={load}>Xem toàn bộ tài nguyên bị ảnh hưởng</button>}
        </>
      ) : impact ? (
        <div className="small">{['direct', 'indirect'].map((lvl) => (impact[lvl] || []).map((r, i) => <div key={`${lvl}${i}`}>{lvl === 'direct' ? 'Trực tiếp' : 'Gián tiếp'} · {r.label}: {r.count}</div>))}
          {item.ref.match(/^(keyword|topic|article):/) && <button className="link small" onClick={load}>Phân tích tác động đầy đủ</button>}</div>
      ) : <span className="muted small">Chưa có dữ liệu tác động.</span>}
      {err && <div className="banner warn small">{err}</div>}
    </div>
  );
}

/** WP10: knowledge feedback → draft Skill revision (website-specific), approved in the Skills screen. */
function KnowledgeFeedback({ busy, onSubmit }) {
  const [text, setText] = useState('');
  return (
    <details className="card">
      <summary><b>Góp ý kiến thức cho Agent</b> <span className="muted small">riêng website này · qua duyệt Skill</span></summary>
      <textarea className="kf-text" value={text} onChange={(e) => setText(e.target.value)} placeholder="Ví dụ: Website này dùng 'balo' (không dùng 'ba lô') cho mọi sản phẩm may gia công." />
      <div className="row"><button disabled={busy || text.trim().length < 5} onClick={() => { onSubmit(text.trim()); setText(''); }}>Tạo bản nháp Skill</button><span className="muted small">Không áp dụng cho website khác và không tự kích hoạt.</span></div>
    </details>
  );
}

const TREATMENTS = [['keep', 'Giữ nguyên'], ['minor', 'Sửa nhẹ'], ['rewrite', 'Viết lại'], ['full_rewrite', 'Viết lại toàn bộ (giữ ID, URL)']];

/**
 * WP8 — remediation of the articles affected by a keyword/topic change. The Manager chooses the treatment per
 * article (scores shown as stored; "chưa có" when missing, never invented). Creates a linked Article Plan whose
 * content goes to the current month's Content Project; the parent waits until it is approved and synced.
 */
function RemediationForm({ planId, item, articles, names, onCreated }) {
  const o = item.original || {};
  const p = item.proposed || {};
  const target = names[p.duplicate_of || p.topic_ref || p.into_ref] || '';
  const [from, setFrom] = useState(o.phrase || o.name || '');
  const [to, setTo] = useState(target);
  const [t, setT] = useState(() => Object.fromEntries(articles.map((a) => [a.ref, 'keep'])));
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const counts = Object.values(t).reduce((m, v) => { m[v] = (m[v] || 0) + 1; return m; }, {});
  const submit = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await unwrap(api.plansV2.remediation(planId, { sourceRef: item.ref, from, to, treatments: articles.map((a) => ({ ref: a.ref, treatment: t[a.ref], title: a.title || '', score: a.seo_score ?? null })) }));
      setMsg(`Đã tạo Plan "${r.plan.title}" (${articles.length} bài). Plan này phải được duyệt, viết và đồng bộ xong thì Plan gốc mới hoàn tất.`);
      if (onCreated) onCreated(r);
    } catch (e) { setMsg(e.message); }
    setBusy(false);
  };
  return (
    <div className="pv2-remediation">
      <div className="small"><b>Xử lý nội dung liên quan</b> <span className="muted">— không gộp từ khóa, không đổi URL</span></div>
      <div className="row small"><label>Cụm hiện tại <input value={from} onChange={(e) => setFrom(e.target.value)} /></label><label>Cụm chuẩn <input value={to} onChange={(e) => setTo(e.target.value)} /></label></div>
      <table className="rt-table small"><thead><tr><th>Bài</th><th>Điểm SEO</th><th>Cách xử lý</th></tr></thead>
        <tbody>{articles.map((a) => (
          <tr key={a.ref}><td>{a.title || `Bài #${a.ref.split(':')[1]}`}{a.open_tasks ? <span className="muted"> · đang trong Content Project</span> : null}</td>
            <td>{a.seo_score != null ? a.seo_score : <span className="muted">chưa có</span>}</td>
            <td><select value={t[a.ref]} onChange={(e) => setT({ ...t, [a.ref]: e.target.value })}>{TREATMENTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td></tr>
        ))}</tbody></table>
      <div className="row"><button className="primary" disabled={busy || !from.trim() || !to.trim() || from.trim() === to.trim() || !articles.length} onClick={submit}>Tạo Plan xử lý nội dung ({TREATMENTS.filter(([k]) => counts[k]).map(([k, l]) => `${counts[k]} ${l.toLowerCase()}`).join(', ')})</button></div>
      {msg && <div className="banner info small">{msg}</div>}
    </div>
  );
}

function SupportingDetails({ planId, item, action, names, onChanged }) {
  const e = item.enrichment || {};
  const ek = Object.keys(e);
  return (
    <div className="pv2-support">
      <div>
        {item.reason && <p className="small"><b>Lý do:</b> {item.reason}</p>}
        {item.confidence && <div className="muted small">{CONFIDENCE[item.confidence] || item.confidence}</div>}
        {ek.length > 0 && <div className="small">{ek.map((k) => <span key={k} className="tag">{ENRICH_LABEL[k] || k}: {k === 'search_intent' ? INTENT[e[k]] || e[k] : Array.isArray(e[k]) ? e[k].join(', ') : e[k]}</span>)}</div>}
        {(item.evidence || []).length > 0 && <div className="muted small">Dựa trên {item.evidence.length} bản ghi đã đọc</div>}
        {item.index && <div className="small"><IndexChip index={item.index} /></div>}
      </div>
      <ImpactDetail planId={planId} item={item} action={action} names={names} onChanged={onChanged} />
    </div>
  );
}

function GroupCard({ plan, g, st, names, onAct, busy }) {
  const [open, setOpen] = useState(g.items.length <= 10);
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState(new Set());
  const [sel, setSel] = useState(new Set(st.selected || []));
  useEffect(() => setSel(new Set(st.selected || [])), [st.selected && st.selected.join('|')]);
  const pages = Math.max(1, Math.ceil(g.items.length / PAGE));
  const rows = g.items.slice(page * PAGE, page * PAGE + PAGE);
  const pending = st.status === 'pending' || st.status === 'failed';
  const toggle = (ref) => { const n = new Set(sel); n.has(ref) ? n.delete(ref) : n.add(ref); setSel(n); };
  const toggleOpen = (ref) => { const n = new Set(expanded); n.has(ref) ? n.delete(ref) : n.add(ref); setExpanded(n); };
  const all = (on) => setSel(new Set(on ? g.items.map((i) => i.ref) : []));
  const result = st.result || {};
  const resultBy = new Map(((result.apply && result.apply.results) || []).map((r) => [r.ref, r]));
  const outcome = result.outcome || null;
  const isCP = result.route === 'content_plan_explicit' || result.route === 'content_plan_parameters';
  const isQF = result.route === 'quick_fix';
  const modular = !!plan.module;
  const processing = g.processing || (g.action ? 'direct' : 'capability_gap');
  const direct = modular && processing === 'direct';
  const nSel = g.item_type !== 'none' ? `${sel.size}/${g.items.length}` : 'nhóm';
  const gap = !g.action || g.capability_required;

  return (
    <div className="card pv2-group">
      <div className="row between">
        <div>
          <h3 className="pv2-title">{g.title} <span className={`pill pill-${GROUP_PILL[st.status] || 'partial'}`}>{gap && st.status === 'decision_recorded' ? 'Đã ghi nhu cầu · chưa hoàn tất' : (st.status === 'approved' && result.pendingExecution ? 'Đã duyệt · chờ thực thi' : (st.status === 'pending' && g.processing === 'direct' ? 'Sẵn sàng thực thi' : GROUP_STATUS[st.status] || st.status))}</span></h3>
          <div className="small"><b>Vấn đề:</b> {humanize(g.problem, names)}</div>
          <div className="small"><b>Hướng xử lý:</b> {humanize(g.direction, names)}</div>
          <div className="muted small">
            <span className="tag">{ACTION_LABEL[g.action] || 'Cần năng lực hệ thống'}</span> {g.items.length} bản ghi{g.coverage ? ` · ${g.coverage.text}` : ''}{g.priority ? ` · Ưu tiên P${g.priority}` : ''}
            {modular && <> · <span title={PROCESSING_NOTE[processing]}>{processing === 'audit_required' ? 'Cần duyệt' : processing === 'direct' ? 'Thực thi trực tiếp' : 'Cần phát triển'}</span></>}
            {g.high_impact && <> · <span className="pill pill-partial" title="Duyệt bị chặn nếu dữ liệu tác động chưa đầy đủ">Tác động cao</span></>}
          </div>
          {gap && <div className="banner warn small">Chưa có chức năng hệ thống: {g.capability_required ? `${g.capability_required.title} — ${g.capability_required.reason}` : 'không có thao tác tương ứng'}. Ghi nhận nhu cầu không làm nhóm này hoàn tất; có thể hỏi Agent hoặc gửi yêu cầu phát triển.</div>}
          {g.coverage && g.coverage.status === 'incomplete' && <div className="banner neutral small">Phạm vi chưa đầy đủ: mới đánh giá {g.coverage.evaluated}/{g.coverage.total}. {g.coverage.next ? 'Có thể tiếp tục từ trang kế tiếp.' : ''}</div>}
        </div>
        <div className="pv2-actions">
          {g.coverage && g.coverage.next && plan.origin && plan.origin.conversationId && <button disabled={busy} onClick={() => onAct('continue', g)}>Tiếp tục 100 bản ghi</button>}
          {pending && direct && !gap && <button className="primary" disabled={busy || (g.item_type !== 'none' && sel.size === 0)} onClick={() => onAct('executeDirect', g, [...sel])}>Thực thi {nSel}</button>}
          {pending && !direct && !gap && <button className="primary" disabled={busy || (g.item_type !== 'none' && sel.size === 0)} onClick={() => onAct('approve', g, [...sel])}>Duyệt {nSel}</button>}
          {st.status === 'pending' && gap && <button disabled={busy} onClick={() => onAct('approve', g, [])}>Ghi nhận nhu cầu phát triển</button>}
          <button disabled={busy} onClick={() => onAct('ask', g)} data-act="ask-group">Hỏi Agent</button>
          {st.status === 'pending' && <button className="danger-ghost" disabled={busy} onClick={() => onAct('reject', g)}>Từ chối</button>}
          {st.status === 'approved' && result.pendingExecution && <button className="primary" disabled={busy} onClick={() => onAct('execute', g)}>Thực thi {st.selected.length} bản ghi đã duyệt</button>}
          {st.status === 'approved' && isCP && <button className="primary" disabled={busy} onClick={() => onAct('handoff', g)}>Tạo Content Plan ({st.selected.length})</button>}
          {st.status === 'approved' && isQF && <button className="primary" disabled={busy} onClick={() => onAct('quickfix', g)}>Bắt đầu Sửa nhanh ({st.selected.length})</button>}
          {outcome && outcome.quickFixRun && <button disabled={busy} onClick={() => onAct('qfstatus', g, outcome.quickFixRun.run_ref)}>Tiến độ Sửa nhanh</button>}
        </div>
      </div>
      {outcome && (
        <div className="banner info small">
          {outcome.ref ? <>Đã chuyển: <code>{outcome.ref}</code> · </> : null}nhận {(outcome.accepted || []).length} · từ chối {(outcome.rejected || []).length}
          {(outcome.rejected || []).length > 0 && <ul>{outcome.rejected.slice(0, 20).map((r, i) => <li key={i}>{(names && names[r.ref]) || r.ref} — {REJECT_REASON[r.reason] || r.reason}</li>)}</ul>}
          {outcome.error && <div>Lỗi: {outcome.error.message || outcome.error.code}</div>}
          {outcome.tracking && <div>{outcome.tracking.complete ? 'Đã duyệt và đồng bộ đủ — nhóm hoàn tất.' : `Chờ duyệt/đồng bộ: ${Object.values(outcome.tracking.states || {}).filter((x) => x !== 'synced').length} bài chưa xong.`}</div>}
        </div>
      )}
      {result.apply && <div className="muted small">Kết quả thực thi: {result.apply.applied} thành công · {result.apply.failed} lỗi/từ chối</div>}
      {g.items.length > 0 && (
        <>
          <div className="row between">
            <button className="link small" onClick={() => setOpen(!open)}>{open ? 'Thu gọn' : `Xem ${g.items.length} bản ghi`}</button>
            {open && pending && <span className="small"><button className="link" onClick={() => all(true)}>Chọn tất cả</button> · <button className="link" onClick={() => all(false)}>Bỏ chọn</button></span>}
          </div>
          {open && (
            <>
              <table className="rt-table pv2-table pv2-v5">
                <thead><tr><th />{/* select */}<th><div className="pv2-cmp-head"><span /><span>Hiện tại</span><span>Đề xuất</span></div></th><th>Đánh giá</th><th>Ảnh hưởng</th><th /></tr></thead>
                <tbody>{rows.map((it) => {
                  const r = resultBy.get(it.ref);
                  const rel = RELEVANCE[it.relevance];
                  const isOpen = expanded.has(it.ref);
                  return (
                    <React.Fragment key={it.ref}>
                      <tr className={it.resolved ? '' : 'pv2-unresolved'}>
                        <td>{pending ? <input type="checkbox" checked={sel.has(it.ref)} onChange={() => toggle(it.ref)} /> : (r ? <span className={`pill pill-${RESULT_STATE[r.state] || 'partial'}`} title={r.reason || ''}>{RESULT_LABEL[r.state] || r.state}</span> : null)}<div className="pv2-id">#{it.ref.split(':')[1]}</div></td>
                        <td><CompareCell item={it} action={g.action} names={names} /></td>
                        <td>{rel ? <span className={`pill pill-${rel[1]}`}>{rel[0]}</span> : null}{it.priority ? <div><span className="tag">P{it.priority}</span></div> : null}{it.index && it.index.warn ? <div><span className="pill pill-partial" title="Bài xuất bản gần đây — kiểm tra index">⚠ {it.index.label}</span></div> : null}</td>
                        <td><ImpactSummary deps={it.dependencies} impact={it.impact} /></td>
                        <td><button className="link small" onClick={() => toggleOpen(it.ref)}>{isOpen ? 'Ẩn' : 'Chi tiết'}</button><br /><button className="link small" onClick={() => onAct('ask', g, it.ref)} data-act="ask-item">Hỏi Agent</button></td>
                      </tr>
                      {isOpen && <tr className="pv2-detail-row"><td /><td colSpan={4}><SupportingDetails planId={plan.id} item={it} action={g.action} names={names} onChanged={() => onAct('reload', g)} /></td></tr>}
                    </React.Fragment>
                  );
                })}</tbody>
              </table>
              {pages > 1 && (
                <div className="audit-pager"><span className="muted small">Trang {page + 1}/{pages} · {g.items.length} bản ghi (50/trang)</span>
                  <span>{Array.from({ length: pages }, (_, i) => <button key={i} className={i === page ? 'on' : ''} onClick={() => setPage(i)}>{i + 1}</button>)}</span></div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

export function PlanV2Detail({ id, scope, provider, onChanged, onAskAgent }) {
  const [rec, setRec] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [qf, setQf] = useState(null);
  const load = async (refresh = false) => setRec(await unwrap(api.plansV2.get(id, refresh)));
  useEffect(() => { setRec(null); setQf(null); load().catch((e) => setMsg(e.message)); }, [id]);

  const view = rec && rec.view;
  const counts = useMemo(() => (view ? { groups: view.groups.length, items: view.groups.reduce((n, g) => n + g.items.length, 0) } : null), [view]);

  const onAct = async (kind, g, arg) => {
    setBusy(true); setMsg(null);
    try {
      if (kind === 'approve') {
        const r = await unwrap(api.plansV2.approve(id, g.id, arg, rec.hash)); setRec(r);
        const rej = (r.rejected || []).length;
        setMsg(r.contentPlan
          ? `Đã duyệt nhóm "${g.title}" và đưa ${(r.contentPlan.items || []).length} bản ghi vào Content Plan ${r.contentPlan.plan_ref} (Bước 2 · Content Ideas)${rej ? ` — ${rej} bản ghi không còn đủ điều kiện, không thay thế` : ''}. Mở Content Plans để tiếp tục.`
          : r.handoffError ? `Đã duyệt nhóm "${g.title}" nhưng chưa tạo được Content Plan: ${r.handoffError}. Bấm "Tạo Content Plan" để thử lại.`
          : r.lastGroup && r.lastGroup.result && r.lastGroup.result.pendingExecution ? `Đã duyệt nhóm "${g.title}". Chưa có thay đổi dữ liệu — bấm "Thực thi" để chạy (hệ thống kiểm tra lại trước khi thực thi).` : `Đã duyệt nhóm "${g.title}".`);
      }
      if (kind === 'executeDirect') {
        const r = await unwrap(api.plansV2.executeDirect(id, g.id, arg)); setRec(r);
        if (r.quickFixRun) setQf(r.quickFixRun);
        const lg = r.lastGroup || {};
        setMsg(r.quickFixRun ? `Đã bắt đầu Sửa nhanh cho ${(lg.selected || []).length} bài (chạy nền, từng bài).` : `Đã thực thi nhóm "${g.title}": ${lg.result && lg.result.apply ? `${lg.result.apply.applied} thành công · ${lg.result.apply.failed} lỗi/từ chối` : GROUP_STATUS[lg.status] || lg.status}.`);
      }
      if (kind === 'execute') {
        const r = await unwrap(api.plansV2.execute(id, g.id)); setRec(r);
        const lg = r.lastGroup || {};
        setMsg(`Đã thực thi nhóm "${g.title}" sau khi kiểm tra lại: ${lg.result && lg.result.apply ? `${lg.result.apply.applied} thành công · ${lg.result.apply.failed} lỗi/từ chối` : GROUP_STATUS[lg.status] || lg.status}.`);
      }
      if (kind === 'reload') { await load(false); }
      if (kind === 'ask') {
        // WP10: Ask Agent at Plan / Group / Item level → originating conversation, with § references prefilled.
        const tags = [`§Plan:${rec.number}${g ? `#${g.id}` : ''}`];
        const ent = arg && /^(article|keyword|topic):\d+$/.test(arg) ? `§${{ article: 'Article', keyword: 'Keyword', topic: 'Topic' }[arg.split(':')[0]]}:${arg.split(':')[1]}` : null;
        if (ent) tags.push(ent);
        if (onAskAgent) onAskAgent({ siteId: Number(String(rec.ctx.site).split(':')[1]), dataLanguage: rec.ctx.dataLanguage, provider: rec.origin.provider || null, conversationId: rec.origin.conversationId || null, draft: `${tags.join(' ')} ` });
        setBusy(false);
        return;
      }
      if (kind === 'knowledge') {
        const r = await unwrap(api.plansV2.knowledge(id, arg));
        setMsg(`Đã tạo bản nháp Skill "${r.skill.title || r.skill.id}" v${r.version} với kiến thức riêng website này. Duyệt trong màn Skills trước khi Agent dùng.`);
      }
      if (kind === 'tracking') { setRec(await unwrap(api.plansV2.tracking(id))); setMsg('Đã kiểm tra lại trạng thái duyệt và đồng bộ trong Content Project.'); }
      if (kind === 'reject') { setRec(await unwrap(api.plansV2.reject(id, g.id, 'Manager từ chối'))); }
      if (kind === 'handoff') { const r = await unwrap(api.plansV2.handoff(id, g.id)); setRec(r); setMsg(r.contentPlan ? `Đã tạo Content Plan ${r.contentPlan.plan_ref} — mở màn hình Content Plan để tiếp tục Bước 2–4.` : 'Không tạo được Content Plan (xem lý do từ chối).'); }
      if (kind === 'quickfix') { const r = await unwrap(api.plansV2.quickFixStart(id, g.id)); setRec(r); setQf(r.quickFixRun); setMsg('Đã bắt đầu Sửa nhanh (chạy nền, từng bài).'); }
      if (kind === 'qfstatus') setQf(await unwrap(api.plansV2.quickFixStatus(arg)));
      if (kind === 'continue') {
        const origin = rec.origin || {};
        setMsg('Đang yêu cầu Agent tiếp tục nhóm trong hội thoại gốc…');
        await unwrap(api.plansV2.continueGroup({ siteId: Number(String(rec.ctx.site).split(':')[1]), dataLanguage: rec.ctx.dataLanguage, provider: origin.provider || provider, conversationId: origin.conversationId, planId: id, groupId: g.id }));
        await load(true);
        setMsg('Đã gộp lô tiếp theo vào Plan.');
      }
      if (onChanged) onChanged();
    } catch (e) { setMsg(e.message); }
    setBusy(false);
  };

  if (!rec) return <div className="empty">{msg || 'Đang tải Plan…'}</div>;
  return (
    <>
      <div className="tv-head">
        <div>
          <h2>{rec.plan.title}</h2>
          <div className="muted small">{rec.module ? <span className="tag">{MODULE_NAME[rec.module] || rec.module}</span> : <span className="pill pill-unavailable" title="Plan V0.4 nhiều module — vẫn xem và xử lý như trước">Plan V2 cũ</span>} {rec.processing ? `· ${PROCESSING_NAME[rec.processing] || ''} ` : ''}· {rec.status === 'draft' && rec.processing === 'direct' ? 'Sẵn sàng thực thi' : PLAN_STATUS[rec.status] || rec.status} · {counts.groups} nhóm · {counts.items} bản ghi · website {String(rec.ctx.site).split(':')[1]} · ngôn ngữ {rec.ctx.dataLanguage}{rec.batches > 1 ? ` · ${rec.batches} lô` : ''}{rec.origin.skill ? ` · Skill ${rec.origin.skill.id} v${rec.origin.skill.version}` : ''}</div>
          {rec.investigation && rec.investigation.plans && rec.investigation.plans.length > 1 && <div className="muted small">Cùng một lần điều tra với {rec.investigation.plans.length - 1} Plan khác.</div>}
        </div>
        <div className="row">{onAskAgent && <button disabled={busy} onClick={() => onAct('ask', null)} data-act="ask-plan">Hỏi Agent về Plan</button>}<button disabled={busy} onClick={() => load(true).catch((e) => setMsg(e.message))}>Làm mới dữ liệu hệ thống</button></div>
      </div>
      {msg && <div className="banner info">{msg}</div>}
      {rec.hydrationError && <div className="banner warn small">Chưa đọc được dữ liệu gốc từ SEO-OPS: {rec.hydrationError}</div>}
      <div className="card">
        <p><b>Mục tiêu:</b> {rec.plan.objective}</p>
        {rec.summary && <p className="small">{humanize(rec.summary, rec.names)}</p>}
        {(rec.notes || []).length > 0 && <ul className="small muted">{rec.notes.map((n, i) => <li key={i}>{humanize(n, rec.names)}</li>)}</ul>}
        {(rec.validation.warnings || []).length > 0 && <details><summary className="small">{rec.validation.warnings.length} cảnh báo kiểm tra</summary>{rec.validation.warnings.map((w, i) => <div key={i} className="banner warn small">⚠ {w.message}</div>)}</details>}
        {rec.validation.attempts && rec.validation.attempts.length > 1 && <div className="muted small">Agent đã sửa định dạng {rec.validation.attempts.length - 1} lần trước khi Plan hợp lệ.</div>}
      </div>
      {qf && (
        <div className="card">
          <b>Sửa nhanh</b> <span className="muted small">{qf.run.run_ref}</span> <span className={`pill pill-${qf.run.status === 'completed' ? 'ok' : 'partial'}`}>{QF_STATUS[qf.run.status] || qf.run.status}</span>
          <span className="muted small"> {Object.entries(qf.counts || {}).map(([k, v]) => `${k} ${v}`).join(' · ')}</span>
          <div className="row"><button onClick={() => onAct('qfstatus', null, qf.run.run_ref)}>↻</button>
            {(qf.counts || {}).failed > 0 && <button onClick={async () => setQf(await unwrap(api.plansV2.quickFixRetry(qf.run.run_ref)))}>Chạy lại mục lỗi</button>}
            {['queued', 'running'].includes(qf.run.status) && <button className="danger-ghost" onClick={async () => setQf(await unwrap(api.plansV2.quickFixCancel(qf.run.run_ref)))}>Dừng</button>}</div>
          <table className="rt-table"><thead><tr><th>Bài</th><th>Thao tác</th><th>Trạng thái</th><th>Chi tiết</th></tr></thead>
            <tbody>{qf.items.map((i, k) => <tr key={k}><td>{(rec.names || {})[i.ref] || `Bài #${String(i.ref).split(':')[1]}`}</td><td>{FIX_LABEL[i.operation] || i.operation}</td><td><span className={`pill pill-${RESULT_STATE[i.state] || 'partial'}`}>{RESULT_LABEL[i.state] || i.state}</span></td><td className="small">{i.error_code || (i.result && i.result.reason) || ''}</td></tr>)}</tbody></table>
        </div>
      )}
      {rec.processing && <div className="banner neutral small">{PROCESSING_NOTE[rec.processing]}</div>}
      {rec.remediation && <div className="banner info small">Plan xử lý nội dung cho <b>"{rec.remediation.from}" → "{rec.remediation.to}"</b>. Bài viết lại đi vào Content Project tháng này; Plan chỉ hoàn tất khi các bài đã được duyệt và đồng bộ. <button className="link" disabled={busy} onClick={() => onAct('tracking', null)}>Kiểm tra tiến độ</button></div>}
      {(rec.dependencies || []).length > 0 && <div className="card small"><b>Phụ thuộc</b><ul>{rec.dependencies.map((d, i) => <li key={i}>{d.title || 'Plan đã xoá'} — {d.reason || 'phải hoàn tất trước'} · {d.complete ? <span className="pill pill-ok">đã xong</span> : <span className="pill pill-partial">chưa xong</span>}</li>)}</ul></div>}
      {view.groups.map((g) => <GroupCard key={g.id} plan={rec} g={g} names={rec.names || {}} st={rec.groups[g.id] || { status: 'pending', selected: [] }} onAct={onAct} busy={busy} />)}
      {(rec.plan.open_questions || []).length > 0 && <div className="card"><b>Câu hỏi mở</b><ul>{rec.plan.open_questions.map((a, i) => <li key={i}>{humanize(a, rec.names)}</li>)}</ul></div>}
      <KnowledgeFeedback busy={busy} onSubmit={(text) => onAct('knowledge', null, text)} />
      {(rec.revisions || []).length > 1 && <details className="card"><summary><b>Các revision</b> <span className="muted small">{rec.revisions.length}</span></summary><ul className="small">{rec.revisions.map((r) => <li key={r.revision}>r{r.revision} · {String(r.at).replace('T', ' ').slice(0, 16)} · {r.event === 'reassessed' ? `đánh giá lại: ${(r.changed || []).length} nhóm sửa, ${(r.added || []).length} nhóm mới, ${(r.kept || []).length} nhóm giữ nguyên` : r.event === 'created' ? 'tạo' : r.event}</li>)}</ul></details>}
      <details className="card"><summary><b>Lịch sử Plan</b></summary><ul className="small">{rec.history.map((h, i) => <li key={i}>{String(h.at).replace('T', ' ').slice(0, 19)} · {h.event}{h.group ? ` · ${h.group}` : ''}{h.status ? ` · ${h.status}` : ''}{h.items !== undefined ? ` · ${h.items} bản ghi` : ''}</li>)}</ul></details>
    </>
  );
}
