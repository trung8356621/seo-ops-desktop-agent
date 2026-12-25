import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, unwrap } from '../api';
import { bySite, canWrite, duration, jobSummary } from './writing-job.mjs';

/**
 * V0.5 WP9 — Native Agent content execution. Lists the Content Project items of a month (all websites or one) with
 * their business state and writes the selected ones with the chosen provider through the SAME SEO-OPS article
 * services as the External Agent. One job at a time; it can be stopped and continued. Results land in the Content
 * Project for human review; nothing is approved, published or synced to WordPress here.
 */
const STATE = {
  awaiting: ['Chờ viết', 'partial'], writing: ['Đang viết', 'partial'], ready_for_review: ['Chờ duyệt', 'plan-approved'],
  awaiting_sync: ['Đã duyệt · chờ đồng bộ', 'partial'], synced: ['Đã đồng bộ', 'ok'], failed: ['Lỗi', 'error'],
  blocked: ['Không viết (bị chặn)', 'unavailable'], needs_input: ['Thiếu dữ liệu đầu vào', 'error'], not_eligible: ['Không đủ điều kiện', 'unavailable'],
};
const JOB = { running: 'Đang viết', completed: 'Đã xong lượt viết', cancelled: 'Đã dừng', paused: 'Tạm dừng', interrupted: 'Bị gián đoạn khi app đóng', completed_with_errors: 'Xong, có bài lỗi' };
const JOB_ITEM = { queued: 'Đang chờ', writing: 'Đang viết', ready_for_review: 'Đã viết · chờ nhân viên duyệt', drafted: 'Đã viết thử · chưa lưu', skipped: 'Bỏ qua', failed: 'Lỗi', cancelled: 'Chưa viết xong' };
const STEP = { outline: 'Dàn ý', vocabulary: 'Từ vựng', paid_writing: 'Viết bài', featured_snippet: 'Featured Snippet', faq: 'FAQ', meta_description: 'Meta', cta: 'CTA', submit: 'Lưu vào SEO-OPS' };
const TYPE = { create: 'mới', rewrite: 'viết lại', improve: 'cải thiện' };
const CONTENT = { article: 'Bài viết', product: 'Sản phẩm', category: 'Danh mục', unknown: 'Chưa rõ loại' };
const MAX = 500;

/** Time and tokens one finished item took. */
function timing(i) {
  const m = i.metrics;
  if (!m || !m.totalMs) return '';
  const k = (n) => `${Math.round(n / 100) / 10}k`;
  return ` · ${Math.round(m.totalMs / 1000)} giây${i.words ? ` · ${i.words} từ` : ''}${m.outputTokens ? ` · token vào ${k(m.inputTokens + m.cachedTokens)}, ra ${k(m.outputTokens)}` : ''}`;
}

export function ContentExecutionPanel({ sites, language, provider, initialSite = null, target = null }) {
  const [queues, setQueues] = useState({}); // website id -> what SEO-OPS returned
  const [site, setSite] = useState(target ? null : initialSite);
  const [projects, setProjects] = useState(target && target.projectIds && target.projectIds.length ? target.projectIds : null);
  const [sel, setSel] = useState(new Set());
  const [job, setJob] = useState(null);
  const [msg, setMsg] = useState(null);
  const [filter, setFilter] = useState('awaiting');
  const [month, setMonth] = useState((target && target.month) || ''); // '' = the current month
  const [again, setAgain] = useState(null); // the written article the Manager asks to write again: { item, note }
  const timer = useRef(null);
  const seen = useRef(null);
  const period = useRef(month);

  const load = async (ids = sites.map((s) => s.id)) => {
    const asked = month;
    const got = await Promise.all(ids.map((id) => unwrap(api.content.queue({ siteId: id, ...(asked ? { month: asked } : {}) })).then((q) => [id, q], (e) => [id, { error: e.message, items: [] }])));
    if (period.current === asked) setQueues((q) => ({ ...q, ...Object.fromEntries(got) }));
  };
  const poll = async () => {
    const j = await unwrap(api.content.status()).catch(() => null);
    setJob(j);
    // The list follows the job: only the websites whose articles changed are read again.
    const done = new Map(((j && j.items) || []).map((i) => [i.taskId, i.state]));
    if (seen.current) {
      const changed = [...new Set(((j && j.items) || []).filter((i) => seen.current.get(i.taskId) !== i.state && i.state === 'ready_for_review').map((i) => i.siteId))].filter(Boolean);
      if (changed.length) load(changed).catch(() => {});
    }
    seen.current = done;
    clearTimeout(timer.current);
    if (j && j.state === 'running') timer.current = setTimeout(poll, 3000);
  };
  useEffect(() => { period.current = month; setSel(new Set()); setQueues({}); load().catch((e) => setMsg(e.message)); poll(); return () => clearTimeout(timer.current); }, [month]);

  const act = async (request) => {
    setMsg(null);
    try { setJob(await unwrap(request())); setSel(new Set()); setAgain(null); clearTimeout(timer.current); timer.current = setTimeout(poll, 1500); } catch (e) { setMsg(e.message); }
  };

  const all = useMemo(() => sites.flatMap((s) => ((queues[s.id] && queues[s.id].items) || []).map((i) => ({ ...i, site_id: s.id, domain: s.domain }))), [queues, sites]);
  const items = all.filter((i) => (site === null || i.site_id === site) && (!projects || projects.includes(i.project_id)));
  const titles = useMemo(() => new Map(all.map((i) => [i.task_id, i])), [all]);
  const rows = filter === 'all' ? items : items.filter((i) => i.state === filter);
  const open = rows.filter(canWrite);
  const failedSites = sites.filter((s) => queues[s.id] && queues[s.id].error);
  const loading = sites.some((s) => !queues[s.id]);
  const shownMonth = month || Object.values(queues).map((q) => q.month).find(Boolean) || '';
  const s = jobSummary(job);
  const running = s.running;
  const toggle = (id) => { const n = new Set(sel); n.has(id) ? n.delete(id) : n.add(id); setSel(n); };
  const start = (save) => act(() => api.content.start({ sites: bySite(all, sel, language), provider, save }));
  const name = (i) => i.title || (titles.get(i.taskId) || {}).title || (titles.get(i.taskId) || {}).keyword || `Việc #${i.taskId}`;

  return (
    <div className="card stack" data-cp="content-exec">
      <div><b>Viết nội dung bằng Agent</b> <span className="muted small">Bài viết xong nằm trong Content Project trên Web, chờ nhân viên duyệt. Không tự đăng WordPress.</span></div>
      <div className="row" data-cp="write-filters">
          <select aria-label="Website" data-field="write-site" style={{ width: 'auto' }} value={site === null ? '' : site} onChange={(e) => { setSite(e.target.value ? Number(e.target.value) : null); setSel(new Set()); }}>
            <option value="">Tất cả website</option>
            {sites.map((x) => <option key={x.id} value={x.id}>{x.domain}</option>)}
          </select>
          <input type="month" aria-label="Tháng" style={{ width: 'auto' }} value={shownMonth} onChange={(e) => setMonth(e.target.value)} />
          <button aria-label="Tải lại" onClick={() => load().catch((e) => setMsg(e.message))}>↻</button>
      </div>
      {msg && <div className="banner danger small">{msg}</div>}
      {failedSites.length > 0 && <div className="banner danger small">Chưa đọc được bài của {failedSites.map((x) => x.domain).join(', ')}: {queues[failedSites[0].id].error}</div>}

      {job && (
        <section className={`banner ${job.state === 'paused' || job.state === 'interrupted' ? 'warn' : 'info'} small stack`} data-cp="write-job" data-state={job.state}>
          <div className="row between">
            <span><b>{JOB[job.state] || job.state}</b> · {s.saved}/{s.total} bài {job.save === false ? 'đã viết thử' : 'đã lưu vào Content Project'}{s.failed ? ` · ${s.failed} lỗi` : ''}{s.skipped ? ` · ${s.skipped} bỏ qua` : ''}{!running && s.left ? ` · còn ${s.left} bài` : ''}{s.minutesLeft ? ` · còn khoảng ${duration(s.minutesLeft)}` : ''}</span>
            <span className="row">
              {running && <button className="danger-ghost" data-act="write-stop" disabled={job.cancelRequested} onClick={() => act(() => api.content.cancel())}>{job.cancelRequested ? 'Đang dừng…' : 'Dừng'}</button>}
              {s.canResume && <button className="primary" data-act="write-resume" disabled={!provider} title={provider ? 'Viết tiếp các bài chưa xong. Bài đã lưu không bị viết lại.' : 'Chọn provider ở thanh trên'} onClick={() => act(() => api.content.resume({ provider }))}>Tiếp tục ({s.left} bài)</button>}
            </span>
          </div>
          <div className="progress" role="progressbar" aria-label="Tiến độ viết bài" aria-valuemin={0} aria-valuemax={100} aria-valuenow={s.percent}><div className="bar" style={{ width: `${s.percent}%` }} /></div>
          {s.current && <div>Đang viết: {name(s.current)}{s.current.step ? ` · ${STEP[s.current.step] || s.current.step}` : ''}</div>}
          {job.pause && <div>{job.pause.message} Xử lý xong thì bấm Tiếp tục.</div>}
          <details open={s.total <= 10}>
            <summary>Từng bài</summary>
            <ul>{job.items.map((i) => <li key={i.taskId}>{name(i)} — {JOB_ITEM[i.state] || i.state}{i.step ? ` · ${STEP[i.step] || i.step}` : ''}{timing(i)}{i.source ? ' · đã đọc bài cũ' : ''}{i.error ? ` · ${i.error.message}` : ''}</li>)}</ul>
          </details>
        </section>
      )}

      {projects && <div className="row small" data-cp="write-target"><span>Đang xem các bài vừa bàn giao.</span><button className="link" onClick={() => { setProjects(null); setSel(new Set()); }}>Xem mọi bài trong tháng</button></div>}
      <div className="wc-tabs">
        {['awaiting', 'writing', 'ready_for_review', 'awaiting_sync', 'synced', 'failed', 'needs_input', 'all'].map((k) => {
          const n = k === 'all' ? items.length : items.filter((i) => i.state === k).length;
          return k === 'needs_input' && !n ? null : <button key={k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>{k === 'all' ? 'Tất cả' : STATE[k][0]} <span className="muted">{n}</span></button>;
        })}
      </div>
      <div className="row">
        <button className="primary" data-act="write-start" disabled={!sel.size || running || !provider} onClick={() => start(true)}>Viết {sel.size} bài bằng Agent</button>
        <button disabled={!sel.size || running || !provider} onClick={() => start(false)} title="Viết đủ các bước nhưng không lưu vào SEO-OPS. Bấm Viết sau đó sẽ dùng lại phần đã viết.">Viết thử, chưa lưu</button>
        {!provider && <span className="muted small">Chọn provider ở thanh trên.</span>}
        {s.canResume && sel.size > 0 && <span className="muted small">Lượt trước còn {s.left} bài chưa xong; bắt đầu lượt mới sẽ thay lượt đó.</span>}
      </div>
      <div className="table-wrap">
        <table className="rt-table" style={{ width: '100%' }}>
          <thead><tr>
            <th>{open.length > 0 && !running && <input type="checkbox" aria-label="Chọn tất cả bài viết được" data-act="write-all" checked={open.slice(0, MAX).every((i) => sel.has(i.task_id))} onChange={(e) => setSel(e.target.checked ? new Set(open.slice(0, MAX).map((i) => i.task_id)) : new Set())} />}</th>
            <th>Bài</th><th>Loại</th><th>Website</th><th>Nhân viên</th><th>Trạng thái</th>
          </tr></thead>
          <tbody>{rows.map((i) => {
            const st = STATE[i.state] || [i.state, 'partial'];
            const plan = [i.topic && `Topic: ${i.topic}`, (i.tags || []).length && `Tag: ${i.tags.join(', ')}`, i.skill && `Skill: ${i.skill}`, i.links && `${i.links} liên kết nội bộ`].filter(Boolean).join(' · ');
            return (
              <tr key={i.task_id} data-task={i.task_id}>
                <td>{canWrite(i) && !running ? <input type="checkbox" aria-label={`Chọn ${i.title || i.keyword}`} checked={sel.has(i.task_id)} onChange={() => toggle(i.task_id)} /> : null}</td>
                <td><b>{i.title || i.keyword || `Việc #${i.task_id}`}</b>{i.keyword && i.title ? <div className="muted small">{i.keyword}</div> : null}{plan && <div className="muted small">{plan}</div>}</td>
                <td>{CONTENT[i.content_type] || 'Bài viết'} · {TYPE[i.type] || i.type}</td>
                <td className="small">{i.domain}</td>
                <td className="small">{i.staff ? i.staff.name : '—'}</td>
                <td><span className={`pill pill-${st[1]}`}>{st[0]}</span>{i.state === 'ready_for_review' && ['', 'draft', null].includes(i.review_status) && !running && <button className="link small" aria-label={`Viết lại: ${i.title || i.keyword}`} onClick={() => setAgain({ item: i, note: '' })}>Viết lại</button>}</td>
              </tr>
            );
          })}{rows.length === 0 && <tr><td colSpan={6} className="muted small">{loading ? 'Đang đọc bài từ SEO-OPS…' : 'Không có bài trong trạng thái này.'}</td></tr>}</tbody>
        </table>
      </div>
      {again && (
        <div className="banner warn small" data-cp="content-again">
          <b>Viết lại “{again.item.title || again.item.keyword}”</b> · bản hiện tại được giữ trong lịch sử phiên bản của bài.
          <div className="row">
            <input aria-label="Lý do viết lại" placeholder="Bản cũ sai ở đâu, bản mới cần gì" maxLength={1000} style={{ flex: 1 }} value={again.note} onChange={(e) => setAgain({ ...again, note: e.target.value })} />
            <button className="primary" disabled={!provider || !again.note.trim()} onClick={() => act(() => api.content.start({ sites: bySite([again.item], new Set([again.item.task_id]), language), provider, regenerate: true, note: again.note }))}>Viết lại bài này</button>
            <button onClick={() => setAgain(null)}>Hủy</button>
          </div>
        </div>
      )}
    </div>
  );
}
