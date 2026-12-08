import React, { useEffect, useRef, useState } from 'react';
import { api, unwrap } from '../api';

const STATE_TEXT = {
  ready: 'Sẵn sàng',
  preparing: 'Đang chuẩn bị…',
  not_prepared: 'Chưa chuẩn bị',
  failed: 'Lần chuẩn bị trước bị lỗi',
  no_keywords: 'Chưa có từ khóa',
};
const RUN_ERROR = {
  'dataset changed before finalize': 'từ khóa của website thay đổi trong lúc phân nhóm (có từ khóa mới được thêm), nên kết quả không được ghi để tránh lệch dữ liệu. Thử lại khi website ít thay đổi từ khóa.',
  'semantic service unreachable': 'không kết nối được dịch vụ ngữ nghĩa nội bộ.',
  'no eligible keywords': 'không có từ khóa đủ điều kiện để phân nhóm.',
};
const fmt = (n) => (n == null ? '—' : Number(n).toLocaleString('vi-VN'));

/**
 * Topic Group readiness of the selected website + data language. "Chuẩn bị" uses the existing keyword-group
 * analysis (local semantic service, no paid route); the backend refuses a duplicate run, so repeated clicks or a
 * concurrent automatic preparation report "đang chạy" instead of queueing twice. Polls while preparing.
 */
export function TopicGroupReadiness({ scope }) {
  const [st, setSt] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef(null);
  const siteId = scope && scope.siteId;

  const load = async () => {
    if (!siteId || !api.topicGroups) return;
    try { setSt(await unwrap(api.topicGroups.status(scope))); } catch (e) { setMsg(e.message); }
  };
  useEffect(() => { setSt(null); setMsg(null); load(); }, [siteId, scope && scope.dataLanguage]);
  useEffect(() => {
    clearTimeout(timer.current);
    if (st && st.state === 'preparing') timer.current = setTimeout(load, 5000);
    return () => clearTimeout(timer.current);
  }, [st]);

  if (!siteId || !api.topicGroups) return null;
  const prepare = async (refresh) => {
    setBusy(true); setMsg(null);
    try {
      const r = await unwrap(api.topicGroups.prepare(scope, refresh));
      setSt(r.readiness || st);
      setMsg(r.result === 'queued' ? 'Đã bắt đầu chuẩn bị Topic Group (chạy nền).' : r.result === 'already_running' ? 'Đang có một lượt chuẩn bị chạy — không tạo lượt trùng.' : r.result === 'already_ready' ? 'Topic Group đã sẵn sàng.' : null);
    } catch (e) { setMsg(e.message); } finally { setBusy(false); }
  };
  const run = st && st.run;
  return (
    <div className="topic-readiness" data-topic-readiness={st ? st.state : 'loading'}>
      <div className="row between"><b>Topic Groups</b><span className={`pill pill-tg-${st ? st.state : 'loading'}`}>{st ? STATE_TEXT[st.state] || st.state : 'Đang kiểm tra…'}</span></div>
      {st && (
        <div className="muted small">
          {fmt(st.groups)} nhóm{st.manual_or_locked_groups ? ` (${fmt(st.manual_or_locked_groups)} thủ công/khóa — được giữ nguyên)` : ''} · {fmt(st.keywords)} từ khóa · ngôn ngữ {st.data_language}
          {st.state === 'preparing' && run && <div>Tiến trình: {run.phase}{run.member_count ? ` · ${fmt(run.member_count)} từ khóa đã xếp nhóm` : ''}{run.worker_late ? ' · worker đang chậm' : ''}</div>}
          {st.state === 'failed' && run && run.error && <div>Lỗi: {RUN_ERROR[run.error] || run.error}</div>}
        </div>
      )}
      {st && ['not_prepared', 'failed'].includes(st.state) && (
        <button disabled={busy} onClick={() => prepare(false)} data-act="prepare-topic-groups">{st.state === 'failed' ? 'Chuẩn bị lại' : 'Chuẩn bị Topic Groups'}</button>
      )}
      {msg && <div className="small" data-topic-readiness-msg>{msg}</div>}
    </div>
  );
}
