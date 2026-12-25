import React, { useEffect, useRef, useState } from 'react';
import { api, unwrap } from '../api';
import { imageJobSummary } from './writing-job.mjs';

/**
 * Images of product pages made with the Owner's Antigravity plan: one featured image and one 9-angle sheet that
 * SEO-OPS cuts. A queue of its own: it can wait for quota while articles go on being written.
 */
const JOB = { running: 'Đang tạo ảnh', completed: 'Đã xong ảnh', stopped: 'Đã dừng tạo ảnh', paused: 'Tạm dừng tạo ảnh', interrupted: 'Tạo ảnh bị gián đoạn khi app đóng', completed_with_errors: 'Xong, có ảnh lỗi' };
const ITEM = { queued: 'Đang chờ', working: 'Đang tạo', done: 'Đủ ảnh', failed: 'Lỗi' };
export const KIND = { featured: 'Ảnh đại diện', sheet: 'Bộ 9 góc' };
const ONE = { ready: 'xong', rejected: 'chưa cắt được' };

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

export function ProductImagePanel({ images, name }) {
  const { job, usage, error, act } = images;
  const s = imageJobSummary(job);
  if (!job && !error) return null;
  const retry = (i, kind) => act(() => api.content.images.add({ items: [{ siteId: i.siteId, taskId: i.taskId, existing: i.existing, redo: [kind] }] }));
  return (
    <section className={`banner ${job && ['paused', 'interrupted'].includes(job.state) ? 'warn' : 'info'} small stack`} data-cp="image-job" data-state={job ? job.state : ''}>
      {error && <div className="err">{error}</div>}
      {job && <>
        <div className="row between">
          <span><b>{JOB[job.state] || job.state}</b> · {s.done}/{s.total} sản phẩm đủ ảnh{s.failed ? ` · ${s.failed} lỗi` : ''}{usage ? ` · hạn mức chung của Antigravity còn ${usage.remaining}%` : ''}</span>
          <span className="row">
            {s.running && <button className="danger-ghost" data-act="image-stop" disabled={job.stopRequested} onClick={() => act(() => api.content.images.stop())}>{job.stopRequested ? 'Đang dừng…' : 'Dừng tạo ảnh'}</button>}
            {s.canResume && <button className="primary" data-act="image-resume" title="Ảnh đã xong không bị tạo lại." onClick={() => act(() => api.content.images.resume())}>Tiếp tục ({s.left} sản phẩm)</button>}
          </span>
        </div>
        {s.current && <div>Đang tạo: {name(s.current)}{s.current.step ? ` · ${KIND[s.current.step]}` : ''}</div>}
        {job.pause && <div>{job.pause.message} Bài viết không bị ảnh hưởng. Xử lý xong thì bấm Tiếp tục.</div>}
        <details open={s.total <= 10}>
          <summary>Từng sản phẩm</summary>
          <ul>{job.items.map((i) => (
            <li key={i.taskId}>
              {name(i)} — {ITEM[i.state] || i.state}
              {Object.entries(i.images || {}).map(([k, v]) => ` · ${KIND[k]}: ${ONE[v.state] || v.state}`).join('')}
              {i.error ? ` · ${i.error.message}` : ''}
              {i.state !== 'working' && Object.keys(KIND).filter((k) => (i.images || {})[k]).map((k) => <button key={k} className="link small" title={k === 'featured' ? 'Tạo ảnh đại diện khác, rồi tạo lại bộ 9 góc theo ảnh đó.' : 'Tạo lại bộ 9 góc từ ảnh đại diện hiện tại.'} onClick={() => retry(i, k)}>Tạo lại {KIND[k].toLowerCase()}</button>)}
            </li>
          ))}</ul>
        </details>
      </>}
    </section>
  );
}
