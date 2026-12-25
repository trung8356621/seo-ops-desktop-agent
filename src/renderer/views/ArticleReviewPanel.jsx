import React, { useEffect, useRef, useState } from 'react';
import { api, unwrap } from '../api';
import { SLOT } from './ProductImagePanel';

/**
 * One finished article: what SEO-OPS finds, the Agent's corrections (mode 1), its proposals when asked (mode 2), and
 * the images of its sections. Pictures come from Antigravity by themselves, or the Manager makes them on Gemini web
 * and hands them in here. Nothing is approved or sent to WordPress.
 */
const FIXER = { ai: 'Agent sửa được', image: 'Cần thêm ảnh', suggest: 'Bạn quyết định', human: 'Cần người làm' };
const TYPES = ['image/jpeg', 'image/png', 'image/webp'];

export function ArticleReviewPanel({ row, provider, dataLanguage, images, onClose }) {
  const id = { siteId: row.site_id, taskId: row.task_id };
  const [check, setCheck] = useState(null);
  const [job, setJob] = useState(null);
  const [picked, setPicked] = useState(new Set());
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState(null);
  const [said, setSaid] = useState(null);
  const timer = useRef(null);
  const top = useRef(null);

  const read = () => unwrap(api.content.audit.read(id)).then(setCheck).catch((e) => setMsg(e.message));
  const poll = async () => {
    const j = await unwrap(api.content.audit.status(id)).catch(() => null);
    setJob(j);
    clearTimeout(timer.current);
    if (j && j.state === 'running') timer.current = setTimeout(poll, 2500);
    else read();
  };
  useEffect(() => { poll(); if (top.current) top.current.scrollIntoView({ block: 'nearest' }); return () => clearTimeout(timer.current); }, []);

  const run = async (kind) => {
    setMsg(null); setSaid(null); setPicked(new Set());
    try { setJob(await unwrap(api.content.audit.start({ ...id, kind, dataLanguage, provider, note: kind === 'suggest' && note.trim() ? note.trim() : null }))); timer.current = setTimeout(poll, 1500); } catch (e) { setMsg(e.message); }
  };
  const accept = async () => {
    setMsg(null);
    try {
      const r = await unwrap(api.content.audit.accept({ ...id, indexes: [...picked] }));
      setSaid(`Đã áp dụng ${picked.size} gợi ý. Điểm ${r.before} → ${r.score}. Bản trước vẫn nằm trong lịch sử phiên bản.`);
      setPicked(new Set()); poll();
    } catch (e) { setMsg(e.message); }
  };
  const busy = !!job && job.state === 'running';
  const done = job && job.state === 'done' ? job.result : null;
  const fix = done && job.kind === 'fix' ? done : null;
  const suggest = done && job.kind === 'suggest' ? done : null;
  const canFix = check && check.editable && check.problems.some((p) => p.fix === 'ai');
  const toggle = (i) => { const n = new Set(picked); n.has(i) ? n.delete(i) : n.add(i); setPicked(n); };

  return (
    <section className="card stack" data-cp="article-review" ref={top}>
      <div className="row between">
        <span><b>{row.title || row.keyword}</b> <span className="muted small">{row.domain}</span></span>
        <button onClick={onClose}>Đóng</button>
      </div>
      {msg && <div className="banner danger small">{msg}</div>}
      {said && <div className="banner ok small">{said}</div>}

      <div className="stack" data-cp="article-check">
        {!check && !msg && <div className="muted small">Đang đọc kết quả chấm từ SEO-OPS…</div>}
        {check && <>
          <div><b>{check.score}/100 điểm</b>{!check.editable && <span className="muted small"> · chỉ xem: {check.blocked_reason}</span>}</div>
          {check.problems.length > 0
            ? <ul className="small">{check.problems.map((p) => <li key={p.key}>{p.message} (−{p.points}) <span className="muted">· {FIXER[p.fix]}{p.section !== null && check.sections[p.section] ? ` · ${check.sections[p.section].heading || 'Mở bài'}` : ''}</span></li>)}</ul>
            : <div className="small">Không còn lỗi nào.</div>}
        </>}
        <div className="row">
          <button className="primary" data-act="audit-fix" disabled={busy || !provider || !canFix} title={provider ? 'Chỉ sửa các lỗi ghi “Agent sửa được”, tối đa 2 lượt.' : 'Chọn provider ở thanh trên'} onClick={() => run('fix')}>Để Agent sửa lỗi</button>
          <input aria-label="Muốn cải thiện gì" placeholder="Muốn cải thiện gì (không bắt buộc)" maxLength={1000} style={{ flex: 1, minWidth: 180 }} value={note} onChange={(e) => setNote(e.target.value)} />
          <button data-act="audit-suggest" disabled={busy || !provider || !check || !check.editable} onClick={() => run('suggest')}>Xin gợi ý nâng chất lượng</button>
        </div>
        {busy && <div className="banner info small">{job.kind === 'fix' ? 'Agent đang sửa lỗi…' : 'Agent đang đọc bài và soạn gợi ý…'}</div>}
        {job && job.state === 'failed' && <div className="banner danger small">{job.error.message}</div>}
        {fix && <div className="banner info small" data-cp="audit-report">{fix.applied.length ? `Đã sửa, điểm ${fix.before} → ${fix.after}.` : 'Không có gì được sửa.'}{fix.notes.length > 0 && <ul>{fix.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}</div>}
        {suggest && (
          <div className="stack" data-cp="audit-suggestions">
            {suggest.title && <div className="small">Tiêu đề gợi ý: <b>{suggest.title}</b> <span className="muted">(tự sửa trên Web nếu bạn thấy hợp)</span></div>}
            {suggest.items.length === 0 && <div className="small muted">Không còn gợi ý nào.</div>}
            {suggest.items.map((s) => (
              <div key={s.index} className="card" style={{ margin: 0 }}>
                <label className="row"><input type="checkbox" checked={picked.has(s.index)} onChange={() => toggle(s.index)} /> <b>{s.heading}</b>{s.why && <span className="small muted">{s.why}</span>}</label>
                {s.warning && <div className="banner warn small">{s.warning}</div>}
                <div className="small" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, whiteSpace: 'pre-wrap' }}><div><div className="muted">Hiện tại</div>{s.before}</div><div><div className="muted">Gợi ý</div>{s.after}</div></div>
              </div>
            ))}
            {suggest.items.length > 0 && <div className="row"><button className="primary" data-act="audit-accept" disabled={!picked.size || busy} onClick={accept}>Áp dụng {picked.size} gợi ý</button></div>}
          </div>
        )}
      </div>

      <ArticlePictures id={id} row={row} provider={provider} dataLanguage={dataLanguage} images={images} onChange={read} />
    </section>
  );
}

function ArticlePictures({ id, row, provider, dataLanguage, images, onChange }) {
  const [plan, setPlan] = useState(null);
  const [shots, setShots] = useState({}); // slot -> { of: media id, src }
  const [source, setSource] = useState('antigravity');
  const [msg, setMsg] = useState(null);
  const [work, setWork] = useState(null); // slot at work
  const [redo, setRedo] = useState(null); // { slot, comment }
  const mine = ((images.job && images.job.items) || []).find((i) => i.taskId === id.taskId);
  const mark = mine ? JSON.stringify([mine.state, mine.images]) : '';

  const read = () => unwrap(api.content.images.article(id)).then(setPlan).catch((e) => setMsg(e.message));
  useEffect(() => { read(); if (mark) onChange(); }, [mark]);
  useEffect(() => {
    for (const i of (plan && plan.images) || []) {
      if (i.state !== 'placed' || (shots[i.slot] && shots[i.slot].of === i.media_id)) continue;
      unwrap(api.content.images.preview({ ...id, slot: i.slot })).then((p) => setShots((s) => ({ ...s, [i.slot]: { of: i.media_id, src: `data:${p.mime};base64,${p.base64}` } }))).catch(() => {});
    }
  }, [plan]);

  const act = async (slot, request) => {
    setMsg(null); setWork(slot);
    try { const r = await unwrap(request()); setPlan((p) => ({ ...p, ...r })); onChange(); return true; } catch (e) { setMsg(e.message); return false; } finally { setWork(null); }
  };
  const queue = (more = {}) => images.act(() => api.content.images.add({ items: [{ siteId: id.siteId, taskId: id.taskId, title: row.title || row.keyword, kind: 'article', source, provider, dataLanguage, ...more }] }));
  const decide = (slot, decision, comment = null) => act(slot, () => api.content.images.decide({ ...id, slot, decision, comment }));
  const again = async () => { const { slot, comment } = redo; if (await decide(slot, 'redo', comment)) { setRedo(null); if (source === 'antigravity') queue({ redo: [slot] }); else read(); } };
  const hand = (slot, file) => {
    if (!file) return;
    if (!TYPES.includes(file.type)) { setMsg('Chỉ nhận ảnh JPG, PNG hoặc WebP.'); return; }
    if (file.size > 8 * 1024 * 1024) { setMsg('Ảnh tối đa 8 MB.'); return; }
    const r = new FileReader();
    r.onerror = () => setMsg('Không đọc được file ảnh.');
    r.onload = () => act(slot, () => api.content.images.manual({ ...id, slot, mime: file.type, base64: String(r.result).split(',')[1] }));
    r.readAsDataURL(file);
  };
  const copy = async (text) => { try { await unwrap(api.clipboard.writeText(text)); } catch (e) { setMsg(e.message); } };
  if (!plan) return msg ? <div className="banner danger small">{msg}</div> : <div className="muted small">Đang đọc ảnh của bài…</div>;
  const items = plan.images.filter((i) => i.state !== 'dropped');
  const missing = items.filter((i) => i.state === 'planned' || i.comment);
  const running = !!mine && ['queued', 'working'].includes(mine.state) && images.job.state === 'running';

  return (
    <div className="stack" data-cp="article-pictures">
      <div><b>Ảnh của bài</b> <span className="muted small">Tối đa 1 ảnh đại diện và 3 ảnh trong bài. Ảnh AI chưa được đẩy lên WordPress.</span></div>
      {msg && <div className="banner danger small">{msg}</div>}
      {plan.editable && (
        <div className="row small">
          <label className="row"><input type="radio" name="image-source" checked={source === 'antigravity'} onChange={() => setSource('antigravity')} /> Antigravity tự tạo</label>
          <label className="row"><input type="radio" name="image-source" checked={source === 'manual'} onChange={() => setSource('manual')} /> Tôi tạo trên Gemini web rồi dán vào</label>
          {(source === 'antigravity' ? missing.length > 0 || !items.length : !items.length) && <button className="primary" data-act="pictures-start" disabled={running || (!provider && !items.length)} onClick={() => queue()}>{!items.length ? (source === 'manual' ? 'Lập kế hoạch ảnh' : 'Lập kế hoạch và tạo ảnh') : `Tạo ${missing.length} ảnh còn thiếu`}</button>}
          {items.length > 0 && items.every((i) => i.state === 'planned') && <button className="link" data-act="pictures-replan" disabled={running || !provider} onClick={() => queue({ replan: true })}>Lập lại kế hoạch</button>}
        </div>
      )}
      {mine && mine.error && <div className="banner danger small">{mine.error.message}</div>}
      {running && <div className="banner info small">{mine.state === 'queued' ? 'Đang chờ tới lượt.' : `Đang làm: ${SLOT[mine.step] || 'ảnh'}`}</div>}
      {items.map((i) => (
        <div key={i.slot} className="card stack" style={{ margin: 0, gap: 8 }} data-slot={i.slot} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (plan.editable) hand(i.slot, e.dataTransfer.files[0]); }}>
          <div className="row between">
            <span><b>{SLOT[i.slot]}</b>{i.heading ? ` · ${i.heading}` : ''}</span>
            <span className={`pill pill-${i.state === 'placed' ? (i.accepted_at ? 'ok' : 'plan-approved') : 'partial'}`}>{i.state === 'placed' ? (i.accepted_at ? 'Đã duyệt' : 'Chờ duyệt') : 'Chưa có ảnh'}</span>
          </div>
          {i.state === 'placed' && (shots[i.slot] ? <img src={shots[i.slot].src} alt={i.alt} style={{ maxWidth: 480, width: '100%', borderRadius: 8 }} /> : <div className="muted small">Đang tải ảnh…</div>)}
          {i.state === 'placed' && <div className="small">{i.check_ok === true ? 'Agent đã xem ảnh, không thấy lỗi.' : i.check_ok === false ? <span className="err">Agent thấy lỗi: {i.check || 'ảnh không đúng yêu cầu'}</span> : <span className="muted">Agent chưa kiểm tra được ảnh này, bạn xem kỹ giúp.</span>}</div>}
          {i.comment && <div className="small">Cần làm lại: {i.comment}</div>}
          {(source === 'manual' || i.state === 'planned') && <details className="small"><summary>Prompt</summary><pre style={{ whiteSpace: 'pre-wrap', margin: '6px 0' }}>{i.prompt}</pre></details>}
          {plan.editable && (
            <div className="row small">
              {source === 'manual' && <button data-act="picture-copy" onClick={() => copy(i.comment ? `${i.prompt}\n\nẢnh trước chưa đạt. Lần này phải sửa: ${i.comment}` : i.prompt)}>Copy prompt</button>}
              {source === 'manual' && <label className="link" style={{ cursor: 'pointer' }}>{work === i.slot ? 'Đang kiểm tra và lưu ảnh…' : i.state === 'placed' ? 'Chọn ảnh khác, hoặc kéo ảnh vào khung này' : 'Chọn ảnh, hoặc kéo ảnh vào khung này'}<input type="file" accept={TYPES.join(',')} disabled={!!work} hidden onChange={(e) => { hand(i.slot, e.target.files[0]); e.target.value = ''; }} /></label>}
              {i.state === 'placed' && !i.accepted_at && <button className="primary" data-act="picture-accept" disabled={!!work} onClick={() => decide(i.slot, 'accept')}>Nhận ảnh</button>}
              {i.state === 'placed' && <button data-act="picture-redo" disabled={!!work || running} onClick={() => setRedo({ slot: i.slot, comment: '' })}>Làm lại</button>}
              <button className="danger-ghost" data-act="picture-drop" disabled={!!work || running} onClick={() => decide(i.slot, 'drop')}>{i.state === 'placed' ? 'Bỏ ảnh' : 'Không cần ảnh này'}</button>
            </div>
          )}
          {redo && redo.slot === i.slot && (
            <div className="row">
              <input aria-label="Ảnh cần sửa gì" placeholder="Ảnh cần sửa gì" maxLength={600} style={{ flex: 1 }} value={redo.comment} onChange={(e) => setRedo({ ...redo, comment: e.target.value })} />
              <button className="primary" disabled={!redo.comment.trim()} onClick={again}>Làm lại ảnh này</button>
              <button onClick={() => setRedo(null)}>Hủy</button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
