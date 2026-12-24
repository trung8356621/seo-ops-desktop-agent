import React, { useEffect, useRef, useState } from 'react';
import { api, unwrap } from '../api';

/**
 * V0.5 WP9 — Native Agent content execution. Lists the Content Project items of the selected website (current
 * month) with their business state and writes the selected ones with the chosen provider through the SAME SEO-OPS
 * article services as the External Agent. Results land in the Content Project for human review; nothing is
 * published or synced to WordPress here.
 */
const STATE = {
  awaiting: ['Chờ viết', 'partial'], writing: ['Đang viết', 'partial'], ready_for_review: ['Chờ duyệt', 'plan-approved'],
  awaiting_sync: ['Đã duyệt · chờ đồng bộ', 'partial'], synced: ['Đã đồng bộ', 'ok'], failed: ['Lỗi', 'error'],
  blocked: ['Không viết (bị chặn)', 'unavailable'], needs_input: ['Thiếu dữ liệu đầu vào', 'error'], not_eligible: ['Không đủ điều kiện', 'unavailable'],
};
const JOB_ITEM = { queued: 'Đang chờ', writing: 'Đang viết', ready_for_review: 'Đã viết · chờ duyệt', drafted: 'Đã viết thử · chưa lưu', skipped: 'Bỏ qua', failed: 'Lỗi', cancelled: 'Đã dừng' };
const STEP = { outline: 'Dàn ý', vocabulary: 'Từ vựng', paid_writing: 'Viết bài', featured_snippet: 'Featured Snippet', faq: 'FAQ', meta_description: 'Meta', cta: 'CTA', submit: 'Lưu vào SEO-OPS' };
const TYPE = { create: 'Bài mới', rewrite: 'Viết lại', improve: 'Cải thiện' };

/** Time and tokens one finished item took. */
function timing(i) {
  const m = i.metrics;
  if (!m || !m.totalMs) return '';
  const k = (n) => `${Math.round(n / 100) / 10}k`;
  return ` · ${Math.round(m.totalMs / 1000)} giây${i.words ? ` · ${i.words} từ` : ''}${m.outputTokens ? ` · token vào ${k(m.inputTokens + m.cachedTokens)}, ra ${k(m.outputTokens)}` : ''}`;
}

export function ContentExecutionPanel({ siteId, dataLanguage, provider }) {
  const [q, setQ] = useState(null);
  const [sel, setSel] = useState(new Set());
  const [job, setJob] = useState(null);
  const [msg, setMsg] = useState(null);
  const [filter, setFilter] = useState('awaiting');
  const [month, setMonth] = useState(''); // '' = the current month
  const [again, setAgain] = useState(null); // the written article the Manager asks to write again: { item, note }
  const timer = useRef(null);

  const load = async () => { setQ(await unwrap(api.content.queue({ siteId, ...(month ? { month } : {}) }))); };
  const poll = async () => {
    const j = await unwrap(api.content.status()).catch(() => null);
    setJob(j);
    if (j && j.state === 'running') timer.current = setTimeout(poll, 3000);
    else if (j && j.finishedAt) load().catch(() => {});
  };
  useEffect(() => { setSel(new Set()); load().catch((e) => setMsg(e.message)); poll(); return () => clearTimeout(timer.current); }, [siteId, month]);

  const start = async (save = true, extra = {}) => {
    setMsg(null);
    try {
      const j = await unwrap(api.content.start({ siteId, dataLanguage, provider, taskIds: [...sel], save, ...extra }));
      setJob(j); setSel(new Set()); setAgain(null);
      clearTimeout(timer.current); timer.current = setTimeout(poll, 1500);
    } catch (e) { setMsg(e.message); }
  };
  const cancel = async () => { setJob(await unwrap(api.content.cancel())); };
  const toggle = (id) => { const n = new Set(sel); n.has(id) ? n.delete(id) : n.add(id); setSel(n); };

  const items = (q && q.items) || [];
  const rows = filter === 'all' ? items : items.filter((i) => i.state === filter);
  const running = job && job.state === 'running';
  return (
    <div className="card" data-cp="content-exec">
      <div className="row between">
        <div><b>Viết nội dung bằng Agent</b> <span className="muted small">Content Project {q ? q.month : ''} · kết quả vào Content Project để duyệt, không tự đăng WordPress</span></div>
        <span className="row">
          <input type="month" aria-label="Tháng" value={month || (q && q.month) || ''} onChange={(e) => setMonth(e.target.value)} disabled={running} />
          <button onClick={() => load().catch((e) => setMsg(e.message))}>↻</button>
        </span>
      </div>
      {msg && <div className="banner danger small">{msg}</div>}
      <div className="wc-tabs">
        {['awaiting', 'writing', 'ready_for_review', 'awaiting_sync', 'synced', 'failed', 'all'].map((k) => (
          <button key={k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>{k === 'all' ? 'Tất cả' : STATE[k][0]} <span className="muted">{k === 'all' ? items.length : (q && q.counts && q.counts[k]) || 0}</span></button>
        ))}
      </div>
      {job && (
        <div className="banner info small">
          <b>{running ? 'Đang viết' : job.state === 'completed' ? 'Đã xong lượt viết' : job.state === 'cancelled' ? 'Đã dừng' : job.state === 'interrupted' ? 'Bị gián đoạn khi app đóng' : 'Xong (có lỗi)'}</b> · {job.items.filter((i) => i.state === 'ready_for_review').length}/{job.items.length} bài đã lưu vào Content Project
          {running && <button className="danger-ghost" onClick={cancel}>Dừng sau bài hiện tại</button>}
          <ul>{job.items.map((i) => <li key={i.taskId}>{i.title || `Việc #${i.taskId}`} — {JOB_ITEM[i.state] || i.state}{i.step ? ` · ${STEP[i.step] || i.step}` : ''}{timing(i)}{i.source ? ' · đã đọc bài cũ' : ''}{i.error ? ` · ${i.error.message}` : ''}</li>)}</ul>
        </div>
      )}
      <table className="rt-table">
        <thead><tr><th /><th>Bài</th><th>Loại</th><th>Dự án</th><th>Điểm</th><th>Trạng thái</th></tr></thead>
        <tbody>{rows.slice(0, 200).map((i) => {
          const st = STATE[i.state] || [i.state, 'partial'];
          const can = (i.state === 'awaiting' || (i.state === 'failed' && i.eligibility === 'eligible')) && !running;
          return (
            <tr key={i.task_id}>
              <td>{can ? <input type="checkbox" checked={sel.has(i.task_id)} onChange={() => toggle(i.task_id)} disabled={!sel.has(i.task_id) && sel.size >= 50} /> : null}</td>
              <td><b>{i.title || i.keyword || `Việc #${i.task_id}`}</b>{i.keyword && i.title ? <div className="muted small">{i.keyword}</div> : null}</td>
              <td>{TYPE[i.type] || i.type}</td>
              <td className="small">{i.project}</td>
              <td>{i.seo_score != null ? i.seo_score : <span className="muted small">chưa có</span>}</td>
              <td><span className={`pill pill-${st[1]}`}>{st[0]}</span>{i.state === 'ready_for_review' && ['', 'draft', null].includes(i.review_status) && !running && <button className="link small" aria-label={`Viết lại: ${i.title || i.keyword}`} onClick={() => setAgain({ item: i, note: '' })}>Viết lại</button>}</td>
            </tr>
          );
        })}{rows.length === 0 && <tr><td colSpan={6} className="muted small">Không có bài trong trạng thái này.</td></tr>}</tbody>
      </table>
      {again && (
        <div className="banner warn small" data-cp="content-again">
          <b>Viết lại “{again.item.title || again.item.keyword}”</b> · bản hiện tại được giữ trong lịch sử phiên bản của bài.
          <div className="row">
            <input aria-label="Lý do viết lại" placeholder="Bản cũ sai ở đâu, bản mới cần gì" maxLength={1000} style={{ flex: 1 }} value={again.note} onChange={(e) => setAgain({ ...again, note: e.target.value })} />
            <button className="primary" disabled={!provider || !again.note.trim()} onClick={() => start(true, { taskIds: [again.item.task_id], regenerate: true, note: again.note })}>Viết lại bài này</button>
            <button onClick={() => setAgain(null)}>Hủy</button>
          </div>
        </div>
      )}
      <div className="row">
        <button className="primary" disabled={!sel.size || running || !provider} onClick={() => start(true)}>Viết {sel.size} bài bằng Agent</button>
        <button disabled={!sel.size || running || !provider} onClick={() => start(false)} title="Viết đủ các bước nhưng không lưu vào SEO-OPS. Bấm Viết sau đó sẽ dùng lại phần đã viết.">Viết thử, chưa lưu</button>
        {!provider && <span className="muted small">Chọn provider ở thanh trên.</span>}
        <span className="muted small">Mỗi lượt tối đa 50 bài, viết lần lượt từng bài; bài đã viết chỉ được viết lại khi bạn bấm Viết lại.</span>
      </div>
    </div>
  );
}
