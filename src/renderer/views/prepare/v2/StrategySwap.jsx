import React, { useEffect, useMemo, useState } from 'react';
import { Back, Head, Notice, useKeepScroll } from './industryUi';
import { Btn, Link, count, plainText } from './StrategyParts';
import { Domain, Matrix } from './StrategyOverview';
import { groupKeys, groupLabel } from './strategyModel.mjs';
import { QUIET_NOTES, makeSwap, notesBySwap, swapBlock, swapMatrix } from './swapModel.mjs';

/**
 * Hoán đổi chủ đề: one column per website, a topic is dropped on a topic of another website and the two change places.
 * Everything on the screen is a plan until "Duyệt"; SEO-OPS then saves all websites together or none.
 */

function Card({ d, row, move, catalog, picked, drag, on }) {
  const groups = groupKeys(d, catalog).map((k) => groupLabel(k, catalog));
  const other = drag && drag.siteId !== row.siteId;
  const cls = ['st-card', move && 'moved', picked && 'picked', other && 'target', drag && drag.id === d.id && 'dragging', on.over === d.id && other && 'over'].filter(Boolean).join(' ');
  return (
    <button type="button" className={cls} draggable={!on.locked} disabled={on.locked} aria-pressed={picked} title={groups.join(', ')} data-st-card={d.id} data-st-card-site={row.siteId} data-st-moved={move ? move.from : undefined}
      onClick={() => on.pick({ siteId: row.siteId, id: d.id })}
      onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', d.name); on.start({ siteId: row.siteId, id: d.id }); }}
      onDragEnd={on.end}
      onDragOver={(e) => { if (!drag) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = other ? 'move' : 'none'; on.enter(d.id); }}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); on.drop({ siteId: row.siteId, id: d.id }); }}>
      <b>{d.name}</b>{move && <em>từ {move.fromDomain}</em>}
    </button>
  );
}

function Column({ row, plan, catalog, picked, drag, on, busy, act }) {
  const block = swapBlock(row);
  const locked = !!block || busy;
  return (
    <section className={`st-col${block ? ' locked' : ''}`} data-st-swap-site={row.siteId} data-st-locked={block ? block.id : undefined}
      onDragOver={(e) => { if (drag && !locked) { e.preventDefault(); on.enter(null); } }} onDrop={(e) => { e.preventDefault(); on.miss(); }}>
      <h4><Domain name={row.domain} /></h4>
      <p className="ik-quiet">{row.load ? '…' : count(row.topics.length, 'chủ đề')}</p>
      {row.direction && <p className="ik-quiet st-col-dir" title={plainText(row.direction)}>{plainText(row.direction)}</p>}
      {block && <p className="st-lock">{block.text} {block.act === 'retry' && <Link onClick={() => act.retry(row.siteId)} act={`swap-retry-${row.siteId}`}>Tải lại</Link>}{block.act === 'close' && <Link disabled={busy} onClick={() => act.close(row)} act={`swap-close-${row.siteId}`}>Đóng bản nháp</Link>}{block.act === 'review' && <Link onClick={() => act.review(row)} act={`swap-review-${row.siteId}`}>Xem bản nháp</Link>}</p>}
      {row.topics.map((d) => <Card key={d.id || d.name} d={d} row={row} move={plan.moved.get(d.id)} catalog={catalog} picked={!!picked && picked.id === d.id} drag={drag} on={{ ...on, locked: locked || !d.id }} />)}
    </section>
  );
}

/** Warnings each on their own line; what simply follows from the exchange is one quiet line. */
function TopicNotes({ name, notes }) {
  const quiet = notes.filter((w) => QUIET_NOTES.includes(w.code));
  return (
    <>
      {notes.filter((w) => !quiet.includes(w)).map((w) => <p key={w.code} className="st-warn" data-st-swap-note={w.code}><b>{name}:</b> {w.message}</p>)}
      {quiet.length > 0 && <p className="ik-quiet"><b>{name}:</b> {quiet.map((w) => <span key={w.code} data-st-swap-note={w.code}>{w.message} </span>)}</p>}
    </>
  );
}

function Swaps({ plan, notes, busy, onUndo }) {
  return (
    <ol className="st-swaps" data-st-swaps={plan.swaps.length}>
      {plan.swaps.map((s, i) => (
        <li key={s.n} data-st-swap={s.n} data-st-broken={s.broken ? '1' : undefined}>
          <div className="st-swap-line"><span><b>{s.name_a}</b> <em>{s.domain_a}</em> ⇄ <b>{s.name_b}</b> <em>{s.domain_b}</em></span>
            {s.usedBy ? <span className="ik-quiet">Hoàn tác lượt {s.usedBy} trước</span> : <Link disabled={busy} onClick={() => onUndo(i)} act={`undo-${s.n}`}>Hoàn tác</Link>}</div>
          {s.broken && <p className="st-warn">Lượt này không còn áp dụng được: {s.broken}</p>}
          {notes[i].map((x) => <div key={x.id} className="st-swap-notes" data-st-swap-topic={x.id}><TopicNotes {...x} /></div>)}
        </li>
      ))}
    </ol>
  );
}

/** Approval waits for the answer of SEO-OPS about exactly this list; the reason it is closed is always written. */
function closedReason({ plan, check, directionsOk }) {
  if (plan.broken) return 'Hoàn tác các lượt không còn áp dụng được trước khi duyệt.';
  if (!plan.moves.length) return 'Các lượt này đưa mọi chủ đề về website cũ nên không có gì để duyệt.';
  if (directionsOk === false) return 'Cần xác nhận định hướng của cả nhóm website trước khi duyệt.';
  if (directionsOk == null) return 'Đang đọc định hướng của nhóm website.';
  if (plan.rows.some((r) => r.rereading && plan.swaps.some((s) => s.site_a === r.siteId || s.site_b === r.siteId))) return 'Đang đọc lại chiến lược của các website…';
  if (check.status === 'error') return 'SEO-OPS chưa chấp nhận các lượt này.';
  return check.status === 'ready' ? null : 'Đang kiểm tra định hướng và từ khóa…';
}

export function StrategySwap({ rows, catalog, plan, check, view, set, viewId, directionsOk, act, error, notice, busy, onBack, backLabel, onApprove, onDirection }) {
  const host = useKeepScroll(viewId);
  const [picked, setPicked] = useState(null);
  const [drag, setDrag] = useState(null);
  const [over, setOver] = useState(null);
  const [hint, setHint] = useState(null);
  const m = useMemo(() => swapMatrix(rows, plan.rows, catalog), [rows, plan, catalog]);
  const notes = useMemo(() => notesBySwap(plan, m, catalog, check.status === 'ready' ? check.data.moves : []), [plan, m, catalog, check]);
  const n = plan.swaps.length;
  useEffect(() => { const esc = (e) => { if (e.key === 'Escape') setPicked(null); }; window.addEventListener('keydown', esc); return () => window.removeEventListener('keydown', esc); }, []);
  const stop = () => { setDrag(null); setOver(null); };
  const swap = (a, b) => {
    stop(); setPicked(null);
    const r = makeSwap(plan, a, b);
    setHint(r.error || null);
    if (r.swap) set({ swaps: [...view.swaps, r.swap] });
  };
  const on = {
    over,
    start: (x) => { setPicked(null); setHint(null); setDrag(x); },
    // The browser drops nothing on a topic of the same website, so the reason is said when the drag ends there.
    end: () => { const r = drag && over && over !== drag.id && makeSwap(plan, drag, { siteId: (plan.rows.find((x) => x.topics.some((d) => d.id === over)) || {}).siteId, id: over }); if (r && r.error) setHint(r.error); stop(); },
    enter: (id) => { if (over !== id) setOver(id); },
    drop: (x) => { if (drag && drag.id !== x.id) swap(drag, x); else stop(); },
    miss: () => { if (drag) setHint('Thả trực tiếp lên một chủ đề của website khác để hai chủ đề đổi chỗ.'); stop(); },
    pick: (x) => { setHint(null); if (!picked || picked.siteId === x.siteId) setPicked(picked && picked.id === x.id ? null : x); else swap(picked, x); },
  };
  const undo = (i) => { setHint(null); set({ swaps: view.swaps.filter((_, k) => k !== i) }); };
  const chosen = picked && plan.rows.flatMap((r) => r.topics).find((d) => d.id === picked.id);
  const closed = n ? closedReason({ plan, check, directionsOk }) : null;
  const sites = new Set(plan.moves.map((x) => x.to)).size;
  return (
    <div className="ik-sheet" ref={host} data-st-screen="swap">
      <Back label={backLabel} onClick={onBack} />
      <Head title="Hoán đổi chủ đề giữa các website" testId="strategy-swap" text="Kéo một chủ đề và thả lên chủ đề của website khác để hai chủ đề đổi chỗ. Cũng có thể bấm chọn từng chủ đề. Chưa có gì được lưu cho tới khi bạn duyệt." />
      {error && <Notice tone="err" testId="swap-error" title="Chưa hoàn tất" text={error} />}
      {notice && <Notice tone="ok" testId="swap-notice" title={notice} />}
      {check.status === 'error' && <Notice tone="err" testId="swap-check" title="SEO-OPS chưa chấp nhận các lượt này" text={check.message}><Btn ghost small onClick={check.retry} act="swap-check-again">Kiểm tra lại</Btn></Notice>}
      {directionsOk === false && <Notice tone="warn" testId="direction" title="Định hướng của nhóm website chưa được xác nhận hết" text="Bạn vẫn xem thử được. Chỉ duyệt được sau khi định hướng được xác nhận."><Link onClick={onDirection} act="open-direction">Mở định hướng website</Link></Notice>}
      <p className={`st-swap-hint${hint ? ' st-warn' : ' ik-quiet'}`} role="status" data-st-hint={hint ? 'error' : chosen ? 'picked' : ''}>{hint || (chosen ? `Đã chọn “${chosen.name}”. Bấm một chủ đề của website khác để hoán đổi, hoặc nhấn Esc để bỏ chọn.` : 'Chỉ hiện chủ đề đang dùng. Chủ đề tạm dừng ở lại website cũ.')}</p>
      <div className={`st-board${drag ? ' dragging' : ''}`} style={{ '--st-cols': plan.rows.length }} data-st-board={plan.rows.length}>
        {plan.rows.map((r) => <Column key={r.siteId} row={r} plan={plan} catalog={catalog} picked={picked} drag={drag} on={on} busy={busy} act={act} />)}
      </div>
      {n > 0 && <section className="ik-part" data-st-part="swaps"><div className="ik-part-head"><h3>{n} lượt hoán đổi chưa duyệt</h3><Link disabled={busy} onClick={() => { setHint(null); set({ swaps: [] }); }} act="undo-all">Bỏ tất cả</Link></div>
        <Swaps plan={plan} notes={notes} busy={busy} onUndo={undo} />
        {notes.flat().some((x) => x.notes.some((w) => w.code === 'keywords_stay')) && <p className="ik-quiet st-note">Từ khóa không đổi website. Kế hoạch sau sẽ ghép chúng với các chủ đề còn lại của website cũ theo từ ngữ.</p>}</section>}
      <section className="ik-part" data-st-part="matrix"><h3>{plan.moves.length ? 'Phân bổ chủ đề theo nhóm kiến thức sau khi duyệt' : 'Phân bổ chủ đề đang dùng theo nhóm kiến thức'}</h3>
        {m.usable ? <><Matrix m={m} rows={plan.rows} view={{ more: view.more, shared: false }} set={set} />
          <div className="st-legend">{plan.moves.length > 0 && <span><b>+1</b> hoặc <b>−1</b>: khác với bản đang dùng.</span>}<span>Một chủ đề có thể thuộc nhiều nhóm và được đếm ở từng nhóm.</span></div></>
          : <p className="ik-quiet">Chưa vẽ được bảng: các chủ đề chưa gắn nhóm kiến thức, hoặc danh mục nhóm chưa đọc được.</p>}</section>
      {n > 0 && <div className="st-foot st-swap-foot" data-st-swap-foot={n}>
        <p>{closed ? <b data-st-closed="1">{closed}</b> : <b>{plan.moves.length} chủ đề đổi website, {sites} website có phiên bản mới cùng lúc. Số chủ đề của mỗi website không đổi.</b>}
          <span>Bài viết, Content Project đã giao và các phiên bản cũ giữ nguyên. Kế hoạch đang soạn mà chưa giao sẽ cần phân tích lại.</span></p>
        <Link disabled={busy} onClick={() => undo(n - 1)} act="undo-last">Hoàn tác lượt vừa rồi</Link>
        <Btn disabled={!!closed || busy} onClick={onApprove} act="swap-approve">{busy ? 'Đang lưu…' : `Duyệt ${n} lượt hoán đổi`}</Btn></div>}
    </div>
  );
}
