import React, { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api, unwrap } from './data';
import { createIndustryRuns, errorText } from './industryRun.mjs';
import { STEPS } from './industryModel.mjs';

/** Shared pieces of Kiến thức ngành: the running analysis, what each screen remembers, and small display parts. */

export const industryRuns = createIndustryRuns({ api, unwrap });
export const useIndustryRun = () => useSyncExternalStore(industryRuns.subscribe, industryRuns.current);

// What a screen remembers (filters, page, open item, scroll) while the app is open, per industry.
const views = new Map();
export const setView = (id, v) => { views.set(id, { ...v }); };
/** Opened anew (not by Quay lại): it starts at the top, what was typed or filtered stays. */
export const toTop = (id) => { if (views.has(id)) views.get(id).scroll = 0; };
export function useView(id, defaults) {
  const [, tick] = useState(0);
  if (!views.has(id)) views.set(id, { ...defaults });
  const patch = useCallback((p) => { views.set(id, { ...views.get(id), ...p }); tick((n) => n + 1); }, [id]);
  return [views.get(id), patch];
}

/** Opens at the scroll position the screen had when it was left (top the first time). ready: its content is drawn. */
export function useKeepScroll(id, ready = true) {
  const host = useRef(null);
  useLayoutEffect(() => {
    const box = host.current && host.current.closest('.content');
    if (!box || !ready) return undefined;
    box.scrollTop = (views.get(id) || {}).scroll || 0;
    const save = () => { views.set(id, { ...(views.get(id) || {}), scroll: box.scrollTop }); };
    box.addEventListener('scroll', save, { passive: true });
    return () => box.removeEventListener('scroll', save);
  }, [id, ready]);
  return host;
}

// Proposals the Owner set aside, on this computer (the server has no "reject"); they stay in the history.
const keptKey = (key) => `seo-ops.industry.kept:${key}`;
export function useKept(key) {
  const read = () => { try { return JSON.parse(window.localStorage.getItem(keptKey(key)) || '{}') || {}; } catch { return {}; } };
  const [state, setState] = useState(() => ({ key, value: read() }));
  const value = state.key === key ? state.value : read();
  const keep = (ids) => { const next = { ...value, ...ids }; try { window.localStorage.setItem(keptKey(key), JSON.stringify(next)); } catch { /* this session only */ } setState({ key, value: next }); };
  return [value, keep];
}

export function Back({ label = 'Tổng quan', onClick }) {
  return <button type="button" className="ik-back" onClick={onClick} data-ik-back="1">← Quay lại {label}</button>;
}

/** Title row: name, one line of facts, one line of purpose, actions on the right. */
export function Head({ title, meta = [], text = null, actions = null, testId = null }) {
  return (
    <header className="ik-head" data-p2-title={testId || ''}>
      <div className="ik-head-main">
        <h2>{title}</h2>
        {meta.filter(Boolean).length > 0 && <div className="ik-meta">{meta.filter(Boolean).map((m, i) => <span key={i}>{m}</span>)}</div>}
        {text && <p>{text}</p>}
      </div>
      {actions && <div className="ik-actions">{actions}</div>}
    </header>
  );
}

/** The last read failed: say so instead of deciding from an older copy. */
export function StaleNotice({ state, title = 'Chưa đọc được trạng thái mới nhất' }) {
  return <Notice tone="err" testId="workspace-error" title={title} text={state.kind === 'rate_limited' || /429|too many|giới hạn/i.test(state.message || '') ? 'Máy chủ đang giới hạn lượt gọi. Chờ khoảng một phút rồi thử lại.' : `Dữ liệu trên màn hình có thể chưa phải bản mới nhất. ${state.message || ''}`}><button type="button" className="p2-btn ghost" onClick={state.reload} data-p2-retry="industry-workspace">Thử lại</button></Notice>;
}

/** One line: what waits and the button for it. */
export function Notice({ tone = '', title, text = null, detail = null, children = null, testId = null }) {
  return (
    <div className={`ik-notice ${tone}`} data-ik-notice={testId || ''} role={tone === 'err' ? 'alert' : 'status'}>
      <div><b>{title}</b>{text && <span>{text}</span>}{detail && <details><summary>Chi tiết kỹ thuật</summary>{detail}</details>}</div>
      {children && <div className="ik-actions">{children}</div>}
    </div>
  );
}

const elapsed = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s} giây` : `${Math.floor(s / 60)} phút ${s % 60} giây`; };

/** Progress of the running analysis: what is being done, for how long, and the way to stop it. */
export function RunNotice({ run }) {
  const [, tick] = useState(0);
  const live = run && run.status === 'running';
  useEffect(() => { if (!live) return undefined; const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, [live]);
  if (!run) return null;
  if (live) {
    const label = { core: 'khách hàng và sản phẩm', discovery: 'chủ đề khám phá', breakout: 'hướng mở rộng', match: 'tên gọi', catalog: 'nhóm chuyên môn, chủ đề và ý tưởng' }[run.part];
    const at = run.parts.indexOf(run.part);
    return (
      <Notice testId="run" title={`Đang phân tích ${label || 'ngành hàng'}${run.parts.length > 1 && at >= 0 ? ` (${at + 1}/${run.parts.length})` : ''}`} text={`${run.text || ''} · ${elapsed(Date.now() - run.startedAt)}. Bạn có thể xem phần khác; giữ ứng dụng mở cho đến khi xong.`}>
        <button type="button" className="p2-link" onClick={() => industryRuns.cancel()} disabled={!!run.cancelled} data-ik-act="stop">{run.cancelled ? 'Đang dừng…' : 'Dừng phân tích'}</button>
      </Notice>
    );
  }
  const close = <button type="button" className="p2-link" onClick={() => industryRuns.clear()} data-ik-act="run-close">Đóng</button>;
  if (run.status === 'error') return <Notice tone="err" testId="run-error" title="Phân tích chưa hoàn tất" text={`${errorText(run.error)} Dữ liệu đang dùng không thay đổi.`} detail={errorText(run.error) === run.error ? null : run.error}>{close}</Notice>;
  if (run.status === 'cancelled') return <Notice testId="run-cancelled" title="Đã dừng phân tích" text="Dữ liệu đang dùng không thay đổi.">{close}</Notice>;
  if (run.failed) return <Notice tone="warn" testId="run-partial" title={`${run.failed.length} phần chưa phân tích được`} text={`${errorText(run.failed[0].message)} Các phần còn lại đã lưu thành đề xuất.`} detail={run.failed.map((f) => f.message).join('\n')}>{close}</Notice>;
  if (run.same) {
    return <Notice tone="ok" testId="run-same" title={run.same.length === run.parts.length ? 'Phân tích xong, không có gì thay đổi' : `${run.same.length}/${run.parts.length} phần không thay đổi`} text={run.same.length === run.parts.length ? 'Kết quả mới giống bản đang dùng nên không có đề xuất cần duyệt.' : 'Các phần này giống bản đang dùng. Phần còn lại đã lưu thành đề xuất.'}>{close}</Notice>;
  }
  return null;
}

/** The five things that happen from a new industry to a usable one. */
export function StepList({ steps = STEPS }) {
  return (
    <ol className="ik-steps" data-ik-steps="1">
      {steps.map((s, i) => <li key={s.id} className={s.state || 'todo'} data-ik-step={s.id} data-ik-step-state={s.state || 'todo'}><i>{s.state === 'done' ? '✓' : i + 1}</i><span>{s.label}</span></li>)}
    </ol>
  );
}
