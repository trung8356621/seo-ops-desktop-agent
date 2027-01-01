import React, { useEffect, useRef, useState } from 'react';
import { stepKey } from './commandModel.mjs';
import { confirmView, proposalView, savedView, undoView } from './runText.mjs';

/**
 * Ideas the Agent proposes for the store of one website. Everything on the card was worked out by SEO-OPS. Choosing other
 * Ideas changes nothing by itself: the same button first asks SEO-OPS for the preview of that choice, then saves it.
 */
export function IdeaCard({ run, step, model, busy, siteName }) {
  const v = confirmView(run, step, siteName);
  const p = proposalView(step);
  const kept = p.items.filter((i) => i.selected).map((i) => i.key).join(',');
  const [chosen, setChosen] = useState(() => new Set(kept.split(',').filter(Boolean)));
  useEffect(() => { setChosen(new Set(kept.split(',').filter(Boolean))); }, [v.hash]); // eslint-disable-line react-hooks/exhaustive-deps
  const now = p.items.filter((i) => chosen.has(i.key)).map((i) => i.key);
  const dirty = now.join(',') !== kept;
  const why = model.cannotConfirm(run.run_id, step.id, v.hash);
  const changed = /vừa thay đổi/.test(why);
  const id = `cmd-confirm-${stepKey(run, step).replace(/\W/g, '-')}`;
  const toggle = (key) => setChosen((c) => { const n = new Set(c); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const free = p.items.filter((i) => i.free);
  const there = p.items.filter((i) => !i.free);
  const selecting = busy === 'select';
  return (
    <div className="cmd-card cmd-ideas" role="group" aria-labelledby={id} data-cmd="confirm" data-hash={v.hash}>
      <h3 id={id}>{v.title}</h3>
      {p.basis && <p className="cmd-hint" data-cmd="basis">{p.basis}</p>}
      <div className="cmd-pick">
        <span data-cmd="picked">Đang chọn {now.length}/{free.length}</span>
        <button type="button" className="link" disabled={!!busy} onClick={() => setChosen(now.length === free.length ? new Set() : new Set(free.map((i) => i.key)))} data-cmd="pick-all">{now.length === free.length ? 'Bỏ chọn hết' : 'Chọn hết'}</button>
      </div>
      <ul className="cmd-idea-list">
        {free.map((i) => (
          <li key={i.key} data-idea={i.key}>
            <label>
              <input type="checkbox" checked={chosen.has(i.key)} disabled={!!busy} onChange={() => toggle(i.key)} />
              <span><b>{i.name}</b>{i.reason && <span>{i.reason}</span>}
                {i.sources.length > 0 && <small>Dựa vào: {i.sources.join('; ')}</small>}
                {i.notes.map((n) => <small key={n} className="warn" data-cmd="idea-note">{n}</small>)}
                {!i.selected && i.why && <small className="warn">{i.why}</small>}</span>
            </label>
          </li>
        ))}
      </ul>
      {there.length > 0 && <div className="cmd-there" data-cmd="duplicates"><b>{there.length} Idea không lưu được</b><ul>{there.map((i) => <li key={i.key}>{i.name}: {i.why}</li>)}</ul></div>}
      <dl>
        <dt>Website</dt><dd>{p.site}</dd>
        {p.store && !dirty && <><dt>Kho Idea</dt><dd data-cmd="store">{p.store}</dd></>}
        <dt>Hoàn tác</dt><dd>{v.undo}</dd>
        {v.not.length > 0 && <><dt>Sẽ không làm</dt><dd>{v.not.join(', ')}</dd></>}
      </dl>
      {why && !dirty && <p className="cmd-why" role="status" data-cmd="confirm-why">{why}</p>}
      {dirty && <p className="cmd-why" role="status" data-cmd="dirty">{now.length ? 'Bạn vừa đổi lựa chọn. Xem lại bản xem trước rồi mới lưu được.' : 'Chọn ít nhất một Idea, hoặc bấm Không làm.'}</p>}
      <div className="cmd-acts">
        {changed && !dirty ? <button type="button" onClick={() => model.review(run.run_id, step.id)} data-cmd="review">Tôi đã xem nội dung mới</button> : null}
        {dirty || selecting
          ? <button type="button" className="primary" disabled={!now.length || !!busy} onClick={() => model.select(run.run_id, step.id, now)} data-cmd="select">{selecting ? 'Đang lập lại…' : `Xem lại với ${now.length} Idea`}</button>
          : <button type="button" className="primary" disabled={!!why || !!busy} onClick={() => model.confirm(run.run_id, step.id, v.hash)} data-cmd="confirm-yes">{busy === 'confirm' ? 'Đang gửi…' : `Lưu ${p.count} Idea`}</button>}
        <button type="button" disabled={!!busy} onClick={() => model.cancel(run.run_id)} data-cmd="confirm-no">Không làm</button>
      </div>
      {p.until && <p className="cmd-hint">Bản xem trước có hiệu lực đến {p.until}. Quá giờ, SEO-OPS lập lại trước khi lưu.</p>}
    </div>
  );
}

/** What was saved, and the way back. The preview of the undo comes from SEO-OPS too, with a reason for every Idea that stays. */
export function SavedIdeas({ run, step, model, busy }) {
  const s = savedView(step);
  const u = undoView(step);
  // A store that is open on the left reads its Ideas again.
  const left = useRef(null);
  useEffect(() => { window.dispatchEvent(new CustomEvent('ideas:changed', { detail: { siteId: s.siteId, removed: left.current !== null } })); left.current = s.left; }, [s.left, s.siteId]);
  return (
    <div className="cmd-note cmd-saved" data-cmd="saved">
      <b>{s.left === s.total ? `Đã lưu ${s.total} Idea vào Kho Idea của ${s.site}` : `Còn ${s.left} trên ${s.total} Idea đã lưu cho ${s.site}`}</b>
      <ul>{s.items.map((i) => <li key={i.name} data-undone={i.undone || undefined}>{i.undone ? <><del>{i.name}</del> đã hoàn tác</> : i.name}</li>)}</ul>
      {!u && s.left > 0 && <div className="cmd-acts"><button type="button" disabled={!!busy} onClick={() => model.undo(run.run_id, step.id)} data-cmd="undo">{busy === 'undo' ? 'Đang kiểm tra…' : 'Hoàn tác…'}</button></div>}
      {u && u.state === 'executing' && (
        <div className="cmd-undo" data-cmd="undo-unclear"><b>Chưa rõ đã hoàn tác hay chưa</b><span>Mất liên lạc đúng lúc đang hoàn tác. Ứng dụng không tự làm lại.</span>
          <div className="cmd-acts"><button type="button" className="primary" disabled={!!busy} onClick={() => model.undoCheck(run.run_id, step.id)} data-cmd="undo-check">Kiểm tra lại</button></div></div>
      )}
      {u && u.state !== 'executing' && (
        <div className="cmd-undo" role="group" aria-label="Hoàn tác" data-cmd="undo-card">
          <b>{u.count ? `Hoàn tác được ${u.count} trên ${u.total} Idea` : 'Không còn Idea nào hoàn tác được'}</b>
          {u.count > 0 && <span>Sẽ bỏ khỏi Kho Idea: {u.go.join('; ')}.</span>}
          {u.keep.length > 0 && <><span>Giữ lại:</span><ul data-cmd="undo-kept">{u.keep.map((k) => <li key={k.name}>{k.name}: {k.why}</li>)}</ul></>}
          <div className="cmd-acts">
            {u.count > 0 && <button type="button" className="primary" disabled={!!busy} onClick={() => model.undoConfirm(run.run_id, step.id, u.hash)} data-cmd="undo-yes">{busy === 'undo-confirm' ? 'Đang hoàn tác…' : `Hoàn tác ${u.count} Idea`}</button>}
            <button type="button" disabled={!!busy} onClick={() => model.undoDrop(run.run_id, step.id)} data-cmd="undo-no">{u.count > 0 ? 'Giữ nguyên' : 'Đóng'}</button>
          </div>
        </div>
      )}
    </div>
  );
}
