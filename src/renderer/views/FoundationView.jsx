import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, unwrap } from '../api';

/**
 * V0.6 WP1 — Keyword Foundation (Initialization). The survey runs in the main process (it keeps going when the
 * Manager switches menus and resumes after a restart from the server ledger). The Manager reviews the proposals
 * by category, approves all or part of them, applies, and verifies: only a passing verification unlocks the
 * growth Agent for the website. Nothing here deletes keywords, articles or URLs.
 */
const STATE = {
  not_started: ['Chưa khởi tạo', 'pill-partial'], surveying: ['Đang khảo sát', 'pill-partial'], review: ['Chờ duyệt', 'pill-plan-approved'],
  applying: ['Đang áp dụng', 'pill-partial'], ready: ['Đã sẵn sàng', 'pill-ok'], unavailable: ['Backend chưa hỗ trợ', 'pill-error'],
};
const RUN = { idle: 'Chưa chạy', running: 'Đang chạy', paused: 'Đã tạm dừng', interrupted: 'Bị gián đoạn (ứng dụng đã đóng)', done: 'Đã khảo sát xong', error: 'Lỗi' };
const PHASE = {
  starting: 'Khởi động', context: 'Tải ngữ cảnh website', survey: 'Khảo sát từ khóa theo lô', synthesize: 'Tổng hợp sau khảo sát',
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
const RELEVANCE = { core: 'Cốt lõi', support: 'Hỗ trợ', peripheral: 'Ngoại vi', off_strategy: 'Ngoài chiến lược' };
const CHECK = {
  survey_complete: 'Đã khảo sát toàn bộ từ khóa', decisions_made: 'Mọi đề xuất đã được duyệt hoặc từ chối', apply_complete: 'Đã áp dụng xong (không còn lỗi / dữ liệu đổi)',
  strategy_active: 'Master Strategy đang hiệu lực', quarantine_recorded: 'Cách ly đã ghi nhận đủ', clean_scope_verified: 'Phạm vi tăng trưởng sạch đã kiểm tra',
};
const ERR = { phrase_changed_since_survey: 'Từ khóa đã đổi sau khi khảo sát — cần khảo sát lại', keyword_deleted: 'Từ khóa không còn tồn tại' };

const sum = (o) => Object.values(o || {}).reduce((a, b) => a + b, 0);

function roleLabel(roles) {
  if (!roles || !roles.length) return '—';
  const set = new Set(roles.map((r) => String(r).toLowerCase()));
  const focus = set.has('focus');
  const anchor = set.has('anchor');
  if (focus && anchor) return 'Focus + Anchor';
  if (focus) return 'Focus';
  if (anchor) return 'Anchor';
  return roles.join(', ');
}

function seoTarget(i) {
  if (i.seo_target_title || i.seo_target_url) return i.seo_target_title || i.seo_target_url;
  if (i.focus_article && i.focus_article.title) return i.focus_article.title;
  if (i.target_url) return i.target_url;
  if (i.page && (i.page.title || i.page.url)) return i.page.title || i.page.url;
  return '—';
}

function pageTypeOf(i) {
  if (i.page_type) return i.page_type;
  if (i.page && i.page.type) return i.page.type;
  return '—';
}

function topicCell(i) {
  if (i.topic_name) return i.topic_name;
  if (i.topic && typeof i.topic === 'object' && i.topic.name) return i.topic.name;
  if (typeof i.topic === 'string') return i.topic;
  return '—';
}

export function FoundationView({ siteId, dataLanguage, provider, siteLabel, onGo, onUnlocked }) {
  const [status, setStatus] = useState(null);
  const [runner, setRunner] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [strategy, setStrategy] = useState(null);

  const load = useCallback(async () => {
    const [s, r, st] = await Promise.all([unwrap(api.foundation.status(siteId)), unwrap(api.foundation.runner(siteId)), unwrap(api.foundation.strategy(siteId)).catch(() => null)]);
    setStatus(s); setRunner(r); setStrategy(st);
    return s;
  }, [siteId]);
  useEffect(() => { setStatus(null); setRunner(null); setStrategy(null); load().catch((e) => setMsg(e.message)); }, [load]);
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
    try { const r = await fn(); if (okMsg) setMsg(typeof okMsg === 'function' ? okMsg(r) : okMsg); const s = await load(); if (s && s.unlocked && onUnlocked) onUnlocked(); return r; } catch (e) { setMsg(e.message); return null; } finally { setBusy(false); }
  };

  const needsReinit = status && (status.requires_reinit || (status.reasons || []).includes('methodology_outdated'));

  if (!status) return <div className="stack" data-view="foundation"><h3>Keyword Foundation</h3>{msg ? <div className="banner danger small">{msg}</div> : <div className="muted">Đang tải…</div>}</div>;
  const cov = status.coverage || {};
  const runRef = status.run_ref;
  const [stLabel, stCls] = STATE[status.state] || [status.state, ''];
  const running = runner && runner.live;
  const directions = new Map(((strategy && (strategy.draft || strategy.active) && (strategy.draft || strategy.active).body.directions) || []).map((d) => [d.id, d.name]));

  return (
    <div className="stack" data-view="foundation">
      <div className="row between">
        <h3>Keyword Foundation · {siteLabel}</h3>
        <span className={`pill ${stCls}`} data-fnd="state">{stLabel}{status.unlocked ? ' · Agent tăng trưởng đã mở' : ''}</span>
      </div>
      {msg && <div className="banner small" data-fnd="msg">{msg}</div>}
      {needsReinit && (
        <div className="banner warn stack small" data-fnd="reinit">
          <div>Phương pháp khởi tạo đã lỗi thời{status.methodology_version ? ` (hiện tại: ${status.methodology_version})` : ''}. Cần chạy lại Initialization để đồng bộ dữ liệu và quy trình mới.</div>
          <button className="primary" disabled={busy || !provider || status.state === 'unavailable'} onClick={() => act(() => unwrap(api.foundation.run({ siteId, dataLanguage, provider, restart: true })), 'Đã bắt đầu khởi tạo lại.')} data-act="fnd-reinit">Khởi động lại Initialization</button>
        </div>
      )}
      {!status.unlocked && (
        <div className="muted small">Trước khi khởi tạo xong, chỉ Overview, số liệu đọc, Settings và quản lý kết nối hoạt động trên Desktop. Quy trình Web của nhân viên không bị khóa.</div>
      )}

      <div className="card stack" data-fnd="coverage">
        <b>Coverage Ledger</b>
        <div className="progress"><div className="bar" style={{ width: `${Math.min(100, cov.percent || 0)}%` }} /></div>
        <div className="row small wrap">
          <span>Tổng từ khóa: <b>{cov.inventory_total ?? '—'}</b></span>
          <span>Đã lấy: <b>{cov.retrieved ?? 0}</b></span>
          <span>Đã đánh giá: <b>{cov.evaluated ?? 0}</b></span>
          <span>Có đề xuất: <b>{cov.proposed ?? 0}</b></span>
          <span>Đã duyệt: <b>{cov.approved ?? 0}</b></span>
          <span>Đã áp dụng: <b>{cov.applied ?? 0}</b></span>
          <span>Còn lại: <b>{cov.pending ?? '—'}</b></span>
          <span>{cov.percent ?? 0}%</span>
        </div>
      </div>

      <div className="card stack" data-fnd="runner">
        <div className="row between">
          <b>Khảo sát bằng Agent ({provider || 'chưa chọn provider'})</b>
          <span className="pill" data-fnd="run-status">{RUN[(runner && runner.status) || 'idle'] || runner.status}{runner && runner.phase && runner.status === 'running' ? ` · ${PHASE[runner.phase] || runner.phase}` : ''}</span>
        </div>
        <div className="muted small">Mỗi lô tối đa 50 từ khóa; mỗi từ khóa được đánh giá riêng với ngữ cảnh website chính thức. Có thể chuyển sang màn hình khác hoặc đóng ứng dụng — tiến độ được lưu và tiếp tục từ lô chưa đánh giá.</div>
        {runner && runner.batches ? <div className="small">Đã xử lý {runner.batches} lô{runner.lastBatch ? ` · lô gần nhất #${runner.lastBatch}` : ''}{runner.updatedAt ? ` · cập nhật ${runner.updatedAt.slice(11, 19)}` : ''}</div> : null}
        {runner && runner.error && <div className="banner danger small" data-fnd="run-error">{runner.error}</div>}
        <div className="row">
          {!running && <button className="primary" disabled={busy || !provider || status.state === 'unavailable'} onClick={() => act(() => unwrap(api.foundation.run({ siteId, dataLanguage, provider })), 'Đã bắt đầu khảo sát.')} data-act="fnd-run">{runRef ? 'Tiếp tục khảo sát' : 'Bắt đầu khởi tạo'}</button>}
          {running && <button disabled={busy} onClick={() => act(() => unwrap(api.foundation.pause(siteId)), 'Sẽ dừng sau lô hiện tại.')} data-act="fnd-pause">Tạm dừng</button>}
          {!running && runRef && !needsReinit && <button disabled={busy || !provider} onClick={() => act(() => unwrap(api.foundation.run({ siteId, dataLanguage, provider, restart: true })), 'Đã mở lượt khảo sát mới.')} data-act="fnd-restart">Khảo sát lại toàn bộ</button>}
          {!provider && <span className="muted small">Chọn provider trong Agent hoặc Settings.</span>}
        </div>
        {status.strategy && !status.strategy.active_version && (
          <div className="banner warn small" data-fnd="strategy-needed">
            Master Strategy {status.strategy.draft_version ? `bản nháp v${status.strategy.draft_version} đang chờ duyệt` : 'chưa có'} — cần duyệt để mở khóa.
            <button onClick={() => onGo('master-strategy')} data-act="go-strategy">Mở Master Strategy</button>
          </div>
        )}
      </div>

      {runRef && <Review siteId={siteId} runRef={runRef} directions={directions} busy={busy} act={act} refreshKey={cov.evaluated} />}

      {runRef && (
        <div className="card stack" data-fnd="apply">
          <b>Áp dụng & kiểm tra</b>
          <div className="small">Đã duyệt chờ áp dụng: <b>{(cov.by_state && cov.by_state.approved) || 0}</b> · Lỗi: <b>{(cov.by_state && cov.by_state.failed) || 0}</b> · Dữ liệu đã đổi: <b>{(cov.by_state && cov.by_state.stale) || 0}</b></div>
          <div className="muted small">Áp dụng chạy theo từng phần 100 mục, an toàn khi chạy lại (mục đã áp dụng được bỏ qua). Từ khóa đổi nội dung sau khảo sát được đánh dấu “dữ liệu đã đổi”, không bị áp dụng mù.</div>
          <div className="row">
            <button className="primary" disabled={busy || !((cov.by_state && cov.by_state.approved) > 0)} onClick={() => act(() => unwrap(api.foundation.apply(siteId, runRef)), (r) => `Đã áp dụng ${r.counts.applied}, dữ liệu đổi ${r.counts.stale}, lỗi ${r.counts.failed}.`)} data-act="fnd-apply">Áp dụng phần đã duyệt</button>
            <button disabled={busy || !(((cov.by_state && cov.by_state.failed) || 0) + ((cov.by_state && cov.by_state.stale) || 0))} onClick={() => act(() => unwrap(api.foundation.retry(siteId, runRef)), (r) => `Đưa lại ${r.failed_requeued} mục lỗi để áp dụng, ${r.stale_resurvey} mục để khảo sát lại.`)} data-act="fnd-retry">Thử lại lỗi / khảo sát lại mục đổi</button>
            <button disabled={busy} onClick={() => act(() => unwrap(api.foundation.verify(siteId, runRef)), (r) => (r.ok ? 'Kiểm tra đạt — Agent tăng trưởng đã được mở cho website này.' : 'Chưa đạt — xem các điều kiện bên dưới.'))} data-act="fnd-verify">Kiểm tra & mở khóa</button>
          </div>
          {status.apply_report && status.apply_report.checks && (
            <ul className="checks small" data-fnd="checks">
              {Object.entries(status.apply_report.checks).map(([k, ok]) => <li key={k} className={ok ? 'ok' : 'bad'}>{ok ? '✓' : '✗'} {CHECK[k] || k}</li>)}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function Proposal({ p, directions }) {
  if (!p || !p.decision) return <span className="muted">—</span>;
  return (
    <div className="small">
      <div><b>{p.decision === 'quarantine' ? 'Cách ly' : 'Giữ'}</b>{p.relevance ? ` · ${RELEVANCE[p.relevance] || p.relevance}` : ''}{typeof p.confidence === 'number' ? ` · tin cậy ${Math.round(p.confidence * 100)}%` : ''}</div>
      {p.topic_ref && <div>Topic → <b>{p.topic_name || 'Topic không còn'}</b>{p.topic_from_name ? <span className="muted"> (từ {p.topic_from_name})</span> : null}</div>}
      {p.new_topic && <div>Topic mới đề xuất: <b>{p.new_topic}</b> <span className="muted">(cần Manager duyệt nhóm)</span></div>}
      {(p.semantic_tags || []).length > 0 && <div className="muted">Tags (tự áp dụng): {(p.semantic_tags || []).map((t) => <span key={t} className="tag">{t}</span>)}</div>}
      {(p.quality_tags || []).length > 0 && <div>Chất lượng: {(p.quality_tags || []).map((t) => <span key={t} className="tag warn">{QUALITY[t] || t}</span>)}</div>}
      {(p.directions || []).length > 0 && <div className="muted">Directions (không cần duyệt): {(p.directions || []).map((d) => <span key={d} className="tag">{directions.get(d) || d}</span>)}</div>}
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
        if (e.kind === 'capability_required' || /404|not found/i.test(e.message)) setErr('Backend chưa trả nhóm Topic mới — dùng bảng chi tiết bên dưới.');
        else setErr(e.message);
      });
  }, [siteId, runRef, onRefresh]);
  if (err) return <div className="banner small">{err}</div>;
  if (!groups) return <div className="muted small">Đang tải nhóm Topic mới…</div>;
  const list = Array.isArray(groups) ? groups : [];
  if (!list.length) return <div className="muted small">Không có nhóm Topic mới chờ duyệt.</div>;
  const approveGroup = (g) => act(async () => {
    const ledgerIds = Array.isArray(g.ledger_ids) ? g.ledger_ids.filter((n) => Number(n) > 0) : [];
    const selection = ledgerIds.length
      ? { ledgerIds }
      : { category: 'new_topic', group_key: g.group_key || g.name || g.new_topic };
    const r = await unwrap(api.foundation.decide(siteId, runRef, selection, true));
    await onRefresh();
    return r;
  }, (r) => `Đã duyệt nhóm “${g.name || g.new_topic}”: ${r.changed} mục.`);
  return (
    <div className="stack" data-fnd="topic-groups">
      {list.map((g, i) => (
        <div key={g.group_key || g.name || g.new_topic || i} className="card stack small">
          <div className="row between">
            <b>{g.name || g.new_topic}</b>
            <button className="primary" disabled={busy || !(g.pending > 0 || (g.ledger_ids || []).length)} onClick={() => approveGroup(g)} data-act="approve-topic-group">Duyệt nhóm{g.pending ? ` (${g.pending})` : ''}</button>
          </div>
          <div className="muted small">{(g.keywords || []).length} từ khóa: {(g.keywords || []).slice(0, 12).map((k) => (typeof k === 'string' ? k : (k.phrase || k.ref))).filter(Boolean).join(', ')}{(g.keywords || []).length > 12 ? '…' : ''}</div>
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
        <b>Kế hoạch khởi tạo (Initialization Plan)</b>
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
        {cat && <button disabled={busy} onClick={() => decide({ category: cat }, true, `Đã duyệt cả nhóm “${CATS.find(([k]) => k === cat)[1]}”`)} data-act="approve-category">Duyệt cả nhóm</button>}
        {cat && <button disabled={busy} onClick={() => decide({ category: cat }, false, 'Đã từ chối cả nhóm')} data-act="reject-category">Từ chối cả nhóm</button>}
        <span className="muted small">{data ? `${data.total} mục` : ''}</span>
      </div>
      <div className="table-wrap">
        <table className="rt-table" data-fnd="items">
          <thead><tr><th style={{ width: 28 }}><input type="checkbox" checked={!!data && data.items.length > 0 && data.items.every((i) => sel[i.ledger_id])} onChange={(e) => setSel(e.target.checked && data ? Object.fromEntries(data.items.map((i) => [i.ledger_id, true])) : {})} /></th><th>Từ khóa</th><th>Vai trò</th><th>SEO target</th><th>Loại trang</th><th>Topic</th><th>Đề xuất</th><th>Trạng thái</th></tr></thead>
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