import React, { useEffect, useRef, useState } from 'react';
import { api, unwrap } from '../api';
import { imageJobSummary } from './writing-job.mjs';

/**
 * Images made with the Owner's Antigravity plan: a featured image and a 9-angle sheet per product, a thumbnail and
 * section pictures per article. A queue of its own: it can wait for quota while articles go on being written.
 */
const JOB = { running: 'Đang tạo ảnh', completed: 'Đã xong ảnh', stopped: 'Đã dừng tạo ảnh', paused: 'Tạm dừng tạo ảnh', interrupted: 'Tạo ảnh bị gián đoạn khi app đóng', completed_with_errors: 'Xong, có ảnh lỗi' };
const ITEM = { queued: 'Đang chờ', working: 'Đang tạo', done: 'Đủ ảnh', failed: 'Lỗi', manual: 'Chờ bạn dán ảnh' };
export const KIND = { featured: 'Ảnh đại diện', sheet: 'Bộ 9 góc' };
export const SLOT = { plan: 'Lập kế hoạch ảnh', thumbnail: 'Ảnh đại diện', s1: 'Ảnh 1', s2: 'Ảnh 2', s3: 'Ảnh 3' };
const label = (k) => KIND[k] || SLOT[k] || k;
const ONE = { ready: 'xong', rejected: 'chưa cắt được', planned: 'chưa có' };

export function useProductImages(onChange) {
  const [job, setJob] = useState(null);
  const [usage, setUsage] = useState(null);
  const [error, setError] = useState(null);
  const timer = useRef(null);
  const last = useRef(null);
  const take = (j) => {
    // An image that was just stored changes the row of its product.
    const mark = JSON.stringify(((j && j.items) || []).map((i) => [i.taskId, i.images]));
    if (last.current !== null && last.current !== mark) onChange([...new Set(j.items.map((i) => i.siteId))]);
    last.current = mark;
    setJob(j);
    if (j && j.usage) setUsage(j.usage);
    clearTimeout(timer.current);
    if (j && j.state === 'running') timer.current = setTimeout(poll, 3000);
  };
  const poll = () => unwrap(api.content.images.status()).then(take).catch(() => {});
  useEffect(() => {
    poll();
    unwrap(api.content.images.usage()).then((u) => u && setUsage(u)).catch(() => {});
    return () => clearTimeout(timer.current);
  }, []);
  const act = async (request) => { setError(null); try { take(await unwrap(request())); } catch (e) { setError(e.message); } };
  return { job, usage, error, act, poll };
}

/** SEO-OPS has no description of the design of this product: the Manager writes it for this job. Nothing is saved to the article. */
function DescribeProduct({ item, act }) {
  const [text, setText] = useState('');
  const send = () => act(() => api.content.images.add({ items: [{ siteId: item.siteId, taskId: item.taskId, existing: item.existing, redo: item.redo, description: text.trim() }] }));
  return (
    <div className="stack" data-cp="image-describe">
      <textarea rows={3} maxLength={500} value={text} aria-label="Mô tả thiết kế sản phẩm" placeholder="Kiểu dáng, chất liệu, màu, chi tiết của sản phẩm" onChange={(e) => setText(e.target.value)} />
      <button className="primary" data-act="image-describe" disabled={!text.trim()} title="Mô tả chỉ dùng cho lượt tạo ảnh này, không lưu vào bài." onClick={send}>Tạo ảnh theo mô tả</button>
    </div>
  );
}

export function ProductImagePanel({ images, name }) {
  const { job, usage, error, act } = images;
  const s = imageJobSummary(job);
  if (!job && !error) return null;
  const retry = (i, kind) => act(() => api.content.images.add({ items: [{ siteId: i.siteId, taskId: i.taskId, existing: i.existing, redo: [kind], description: i.description }] }));
  return (
    <section className={`banner ${job && ['paused', 'interrupted'].includes(job.state) ? 'warn' : 'info'} small stack`} data-cp="image-job" data-state={job ? job.state : ''}>
      {error && <div className="err">{error}</div>}
      {job && <>
        <div className="row between">
          <span><b>{JOB[job.state] || job.state}</b> · {s.done}/{s.total} trang đủ ảnh{s.manual ? ` · ${s.manual} chờ bạn dán ảnh` : ''}{s.failed ? ` · ${s.failed} lỗi` : ''}{usage ? ` · hạn mức chung của Antigravity còn ${usage.remaining}%` : ''}</span>
          <span className="row">
            {s.running && <button className="danger-ghost" data-act="image-stop" disabled={job.stopRequested} onClick={() => act(() => api.content.images.stop())}>{job.stopRequested ? 'Đang dừng…' : 'Dừng tạo ảnh'}</button>}
            {s.canResume && <button className="primary" data-act="image-resume" title="Ảnh đã xong không bị tạo lại." onClick={() => act(() => api.content.images.resume())}>Tiếp tục ({s.left} trang)</button>}
          </span>
        </div>
        {s.current && <div>Đang tạo: {name(s.current)}{s.current.step ? ` · ${label(s.current.step)}` : ''}</div>}
        {job.pause && <div>{job.pause.message} Bài viết không bị ảnh hưởng. Xử lý xong thì bấm Tiếp tục.</div>}
        <details open={s.total <= 10}>
          <summary>Từng trang</summary>
          <ul>{job.items.map((i) => (
            <li key={i.taskId}>
              {name(i)} — {ITEM[i.state] || i.state}
              {Object.entries(i.images || {}).map(([k, v]) => ` · ${label(k)}: ${ONE[v.state] || v.state}`).join('')}
              {i.error ? ` · ${i.error.message}` : ''}
              {i.state === 'failed' && i.error && i.error.message.includes('IMAGE_DESCRIPTION_REQUIRED') && <DescribeProduct item={i} act={act} />}
              {i.state !== 'working' && i.kind !== 'article' && Object.keys(KIND).filter((k) => (i.images || {})[k]).map((k) => <button key={k} className="link small" title={k === 'featured' ? 'Tạo ảnh đại diện khác, rồi tạo lại bộ 9 góc theo ảnh đó.' : 'Tạo lại bộ 9 góc từ ảnh đại diện hiện tại.'} onClick={() => retry(i, k)}>Tạo lại {KIND[k].toLowerCase()}</button>)}
            </li>
          ))}</ul>
        </details>
      </>}
    </section>
  );
}
