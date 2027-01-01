import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { api, unwrap } from '../api';
import { deriveLifecycle } from '../lifecycle';
import { Readable } from '../RichText';
import { createCommand, isFinal, isLive, needsPerson, stepKey, targetOf, waitingSend } from './commandModel.mjs';
import { createNavigator } from './navigation.mjs';
import { screen } from './screenContext.mjs';
import { IdeaCard, SavedIdeas } from './IdeaCard.jsx';
import { confirmView, constraintChips, hiddenText, ownLists, problemText, proposalView, refusalText, savedView, resultTable, runLine, runState, scopeText, sendsGone, stepState, stepTitle } from './runText.mjs';
import './command.css';

/** The one command bar of the app. It lives here, outside every screen, so changing the menu loses nothing. */
const providerNow = { current: null };
export const command = createCommand({ agentRun: api && api.agentRun, unwrap, onEvent: (fn) => api.onEvent(fn), snapshot: screen.snapshot, provider: () => providerNow.current, kept: {
  get: () => { try { return localStorage.getItem('cmd.reviewSend') === '1'; } catch { return false; } },
  set: (on) => { try { localStorage.setItem('cmd.reviewSend', on ? '1' : '0'); } catch { /* this window only */ } },
} });
/** Speech comes in here (see submitTranscript in commandModel.mjs): into the input, for the person to read and send. */
export const submitTranscript = command.submitTranscript;

const useCommand = (model) => useSyncExternalStore(model.subscribe, model.get);

/** app: what the App knows and can do (view, website, lock, setters); read at the moment it is needed. */
export function CommandDock({ app, provider, model = command }) {
  const state = useCommand(model);
  providerNow.current = provider || null;
  const appRef = useRef(app);
  appRef.current = app;
  const navigate = useMemo(() => createNavigator({
    screen,
    emit: (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail })),
    app: () => ({
      ...appRef.current,
      siteIds: appRef.current.sites.map((s) => Number(s.id)),
      siteName: (id) => (appRef.current.sites.find((s) => Number(s.id) === Number(id)) || {}).label || 'website khác',
      // The lock of another website is read before anything on screen changes; a failed read never invents a lock.
      lifeOf: async (id) => (id === appRef.current.siteId ? appRef.current.life : deriveLifecycle(await unwrap(api.foundation.status(id)).catch(() => null))),
    }),
  }), []);
  useEffect(() => { model.init(app.connection); }, [model, app.connection]);
  useEffect(() => model.listen(), [model]);
  return state.enabled ? <Dock model={model} state={state} navigate={navigate} siteName={(id) => (app.sites.find((s) => Number(s.id) === Number(id)) || {}).label || null} /> : null;
}

function Dock({ model, state, navigate, siteName }) {
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState(false);
  const [went, setWent] = useState(null); // answer of the last navigation: { status, text, target }
  const input = useRef(null);
  const back = useRef(null); // where the cursor was before the bar was opened
  const run = model.current();
  useSyncExternalStore(screen.subscribe, screen.version);
  const at = screen.snapshot();

  const go = useCallback(async (target, options) => {
    setWent(null);
    const r = await navigate(target, options);
    if (r.status !== 'replaced') setWent({ ...r, target });
  }, [navigate]);
  useEffect(() => { const target = model.takeNavigation(); if (target) go(target); });

  const focusInput = () => { if (input.current) { input.current.focus(); const n = input.current.value.length; input.current.setSelectionRange(n, n); } };
  const show = useCallback(() => { if (!document.querySelector('.cmd').contains(document.activeElement)) back.current = document.activeElement; setOpen(true); }, []);
  const hide = useCallback(() => { setOpen(false); const el = back.current; back.current = null; if (el && el.isConnected && el !== document.body) el.focus(); }, []);
  // The bar and the panel are two places of the same input: the cursor follows it.
  const wantFocus = useRef(false);
  useLayoutEffect(() => { if (wantFocus.current) { wantFocus.current = false; focusInput(); } }, [open]);
  useEffect(() => {
    const onKey = (e) => {
      if (!e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return;
      if (String(e.key).toLowerCase() === 'k') {
        if (document.querySelector('[aria-modal="true"]')) return; // a dialog of the screen is being decided
        e.preventDefault();
        wantFocus.current = true;
        show();
        focusInput();
      } else if (e.key === '.' && isLive(model.current())) { e.preventDefault(); model.stop(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [model, show]);
  const onEsc = (e) => {
    if (e.key !== 'Escape' || !open) return;
    e.stopPropagation();
    if (state.partial) model.submitTranscript({ text: '', final: true }); else hide(); // work in progress goes on
  };
  const send = async () => { setWent(null); setHistory(false); if (model.cannotSend()) return; if (!open) wantFocus.current = true; show(); await model.send(); };

  const line = state.pending ? 'Đang gửi lệnh' : runLine(run, state.tools);
  const site = at.selected_site_id ? siteName(at.selected_site_id) : null;
  const where = [at.title, site].filter(Boolean).join(' · ');
  const composer = <Composer inputRef={input} model={model} state={state} where={where} compact={!open} onSend={send} />;
  const live = <div className="cmd-sr" role="status" aria-live="polite" data-cmd="live">{[line, state.error, went && went.text].filter(Boolean).join('. ')}</div>;

  if (!open) {
    return (
      <section className="cmd cmd-bar" aria-label="Ra lệnh cho Agent" data-cmd="bar">
        {live}
        {composer}
        <button type="button" className={`cmd-status${needsPerson(run) ? ' warn' : ''}`} aria-expanded="false" onClick={() => { wantFocus.current = true; show(); }} data-cmd="open">
          {(isLive(run) && !waitingSend(run)) || state.pending ? <i className="spinner" /> : null}<span>{went && went.status !== 'done' ? 'Chưa mở được màn hình' : line || 'Mở khung lệnh'}</span>
        </button>
        {isLive(run) && <button type="button" onClick={() => model.stop()} disabled={!!state.busy} data-cmd="stop">Dừng</button>}
      </section>
    );
  }
  const runs = model.thread();
  return (
    <aside className="cmd cmd-panel" aria-label="Ra lệnh cho Agent" onKeyDown={onEsc} data-cmd="panel">
      {live}
      <header className="cmd-head">
        <h2>{history ? 'Lệnh trước' : 'Ra lệnh'}</h2>
        <button type="button" className="link" onClick={() => setHistory(!history)} aria-pressed={history} disabled={isLive(run)} data-cmd="history">{history ? 'Quay lại' : 'Lệnh trước'}</button>
        {!history && runs.length > 0 && <button type="button" className="link" onClick={() => { model.newThread(); setWent(null); focusInput(); }} disabled={isLive(run)} data-cmd="new">Lệnh mới</button>}
        <button type="button" className="cmd-close" onClick={hide} aria-label="Thu gọn khung lệnh" title="Thu gọn (Esc)" data-cmd="close">✕</button>
      </header>
      {history ? <History model={model} onOpen={(id) => { model.openThread(id); setHistory(false); setWent(null); }} /> : (
        <Talk runs={runs} state={state}>
          {runs.length === 0 && !state.pending && <div className="cmd-empty"><b>Gõ việc bạn cần, ở bất kỳ màn nào.</b><p>Agent biết bạn đang mở màn nào, đang lọc gì và chọn gì. Việc có ghi dữ liệu luôn dừng lại để bạn xác nhận.</p></div>}
          {runs.map((r, i) => <RunView key={r.run_id} run={r} last={i === runs.length - 1} model={model} state={state} siteName={siteName} onOpen={go} />)}
          {state.pending && <><p className="cmd-said">{state.pending.text}</p><p className="cmd-wait"><i className="spinner" /> Đang gửi lệnh</p></>}
          {went && <Went went={went} onAnyway={() => go(went.target, { discard: true })} onStay={() => setWent(null)} onRetry={() => go(went.target)} />}
        </Talk>
      )}
      {state.error && <div className="cmd-note err" role="alert" data-cmd="error"><span>{state.error}</span></div>}
      {composer}
    </aside>
  );
}

/** Stays at the newest line unless the person scrolled up to read. */
function Talk({ runs, state, children }) {
  const box = useRef(null);
  const stick = useRef(true);
  const top = useRef(0);
  const orders = runs.length + (state.pending ? 1 : 0);
  useLayoutEffect(() => { stick.current = true; }, [orders]); // a new order is always shown
  const read = useRef(null);
  useLayoutEffect(() => {
    const b = box.current;
    if (!stick.current || !b) return;
    b.scrollTop = b.scrollHeight;
    // A card longer than the window is read from its first line, once; after that the person scrolls.
    const card = b.querySelector('.cmd-ideas');
    if (card && read.current !== card.dataset.hash) {
      const first = !read.current;
      read.current = card.dataset.hash;
      const over = b.getBoundingClientRect().top - card.getBoundingClientRect().top;
      if (over > 0) { stick.current = false; if (first) b.scrollTop -= over + 8; }
    }
    if (!card) read.current = null;
    top.current = b.scrollTop;
  });
  // Only going up is the person's choice; text that grew below is not.
  const onScroll = (e) => { const b = e.currentTarget; if (b.scrollHeight - b.scrollTop - b.clientHeight < 40) stick.current = true; else if (b.scrollTop < top.current - 2) stick.current = false; top.current = b.scrollTop; };
  return <div className="cmd-talk" ref={box} tabIndex={0} role="region" aria-label="Hội thoại" onScroll={onScroll}>{children}</div>;
}

function Composer({ inputRef, model, state, where, compact, onSend }) {
  const why = model.cannotSend();
  const unsure = (state.voice && state.voice.unsure) || [];
  return (
    <form className="cmd-form" onSubmit={(e) => { e.preventDefault(); onSend(); }}>
      {!compact && where && <div className="cmd-where" data-cmd="where">Đang mở: {where}</div>}
      {state.partial && <div className="cmd-partial" data-cmd="partial"><b>Đang nghe, chưa chốt</b> {state.partial}</div>}
      {state.voice && !state.partial && <div className="cmd-where" data-cmd="voice">Chép từ giọng nói. Đọc lại rồi bấm Gửi.{unsure.length > 0 && <> Nghe chưa chắc: <b>{unsure.join(', ')}</b>.</>}</div>}
      <div className="cmd-line">
        <textarea ref={inputRef} rows={compact ? 1 : 3} value={state.text} aria-label="Lệnh cho Agent" aria-keyshortcuts="Control+K" placeholder={compact ? `Ra lệnh cho Agent${where ? ` tại ${where}` : ''} (Ctrl+K)` : 'Nhập lệnh. Enter để gửi, Shift+Enter để xuống dòng'}
          onChange={(e) => model.setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); onSend(); } }} data-cmd="input" />
        <button type="submit" className="primary" disabled={!!why} title={why || 'Gửi lệnh (Enter)'} data-cmd="send">Gửi</button>
      </div>
      {!compact && <label className="cmd-look"><input type="checkbox" checked={state.review} onChange={(e) => model.setReview(e.target.checked)} data-cmd="review-send" /> Cho tôi xem trước dữ liệu gửi AI</label>}
    </form>
  );
}

function RunView({ run, last, model, state, siteName, onOpen }) {
  const [label, tone] = runState(run);
  const steps = run.steps || [];
  const chips = constraintChips(run);
  const scope = scopeText(run);
  const refused = steps.filter((s) => s.state === 'refused');
  const failed = steps.filter((s) => s.state === 'failed');
  const unknown = steps.filter((s) => s.state === 'unknown');
  const lists = ownLists(run);
  const busy = !!state.busy;
  return (
    <article className="cmd-run" data-run-state={run.state}>
      <p className="cmd-said">{run.goal}</p>
      <div className="cmd-facts"><span className={`cmd-state ${tone}`} data-cmd="state">{isLive(run) && !waitingSend(run) && <i className="spinner" />}{label}</span>{scope && <span data-cmd="scope">{scope}</span>}</div>
      {chips.length > 0 && <ul className="cmd-chips" aria-label="Điều cấm đang áp dụng" data-cmd="constraints">{chips.map((c) => <li key={c}>{c}</li>)}</ul>}
      {steps.length > 0 && (
        <ol className="cmd-steps" data-cmd="steps">
          {steps.map((s) => {
            const [text, mark] = stepState(s);
            return <li key={s.id} data-step-state={s.state}><i aria-hidden="true">{mark}</i><div><span>{stepTitle(state.tools, s)}</span> <em>{text}</em>{s.summary && s.state === 'done' && !run.answer && <Readable text={s.summary} />}</div></li>;
          })}
        </ol>
      )}
      {refused.map((s) => <div key={s.id} className="cmd-note warn" data-cmd="refused"><b>Chưa làm: {stepTitle(state.tools, s)}</b><span>{refusalText(run, s, state.tools)}</span></div>)}
      {failed.map((s) => <div key={s.id} className="cmd-note err" data-cmd="failed"><b>{stepTitle(state.tools, s)} bị lỗi</b><span>{problemText(s.error)}</span></div>)}
      {lists.map((l) => <ResultList key={l.list_id} run={run} list={l} model={model} state={state} siteName={siteName} />)}
      {run.answer && <div className="cmd-answer" data-cmd="answer"><Readable text={typeof run.answer === 'string' ? run.answer : run.answer.text} /></div>}
      {steps.filter((s) => s.state === 'done' && targetOf(s)).map((s) => <button key={s.id} type="button" className="cmd-open" onClick={() => onOpen(targetOf(s))} data-cmd="go">{targetOf(s).reason ? `Mở: ${targetOf(s).reason}` : 'Mở màn hình này'}</button>)}
      {run.state === 'waiting_input' && <div className="cmd-note warn" data-cmd="question"><b>Agent hỏi bạn</b><Readable text={(run.question && run.question.text) || run.question || 'Agent cần thêm thông tin.'} />{last && <span>Trả lời ở ô bên dưới.</span>}</div>}
      {steps.filter((s) => savedView(s)).map((s) => <SavedIdeas key={s.id} run={run} step={s} model={model} busy={state.busy} />)}
      {steps.filter((s) => s.state === 'waiting_approval').map((s) => { const Card = proposalView(s) ? IdeaCard : ConfirmCard; return <Card key={s.id} run={run} step={s} model={model} busy={state.busy} siteName={siteName} />; })}
      {run.state === 'interrupted' && (
        <div className="cmd-note warn" data-cmd="interrupted"><b>Ứng dụng đã đóng khi lệnh đang chạy</b><span>Phần đã xong vẫn còn. Làm tiếp sẽ chỉ chạy các bước chưa xong; việc có ghi dữ liệu phải được xác nhận lại.</span>
          {last && <div className="cmd-acts"><button type="button" className="primary" disabled={busy} onClick={() => model.resume(run.run_id)} data-cmd="resume">Làm tiếp</button><button type="button" disabled={busy} onClick={() => model.cancel(run.run_id)}>Bỏ lệnh này</button></div>}</div>
      )}
      {run.state === 'needs_reconcile' && (
        <div className="cmd-note err" data-cmd="reconcile"><b>Chưa rõ đã ghi hay chưa: {unknown.map((s) => stepTitle(state.tools, s)).join(', ') || 'một bước của lệnh'}</b><span>Lệnh bị ngắt đúng lúc đang ghi. Ứng dụng không tự ghi lại để tránh ghi hai lần. Kiểm tra lại chỉ hỏi SEO-OPS xem việc đó đã xong chưa; nếu phải làm lại, bạn sẽ được hỏi trước.</span>
          {last && <div className="cmd-acts"><button type="button" className="primary" disabled={busy} onClick={() => model.resume(run.run_id)} data-cmd="recheck">Kiểm tra lại</button><button type="button" disabled={busy} onClick={() => model.cancel(run.run_id)}>Bỏ lệnh này</button></div>}</div>
      )}
      {run.state === 'failed' && !failed.length && <div className="cmd-note err" data-cmd="failed"><b>Chưa làm được lệnh này</b><span>{problemText(run.error, 'Không rõ nguyên nhân. Thử ra lệnh lại.')}</span>
          {last && run.error && <div className="cmd-acts"><button type="button" disabled={busy} onClick={() => model.resume(run.run_id)} data-cmd="retry">Thử tiếp</button></div>}</div>}
      {waitingSend(run) ? <SendCard run={run} send={waitingSend(run)} model={model} state={state} /> : null}
      {sendsGone(run).length > 0 && <Sent run={run} model={model} state={state} />}
      {last && !isFinal(run) && isLive(run) && !waitingSend(run) && <button type="button" onClick={() => model.stop()} disabled={busy} title="Dừng (Ctrl+.)" data-cmd="stop">{state.busy === 'cancel' ? 'Đang dừng…' : 'Dừng'}</button>}
    </article>
  );
}

/** The exact text of one message to the model, as kept on this computer. */
function SentText({ run, n, model, state }) {
  const key = `${run.run_id}/${n}`;
  const t = state.sent[key];
  useEffect(() => { model.loadSent(run.run_id, n); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!t || t.status === 'loading') return <p className="cmd-wait"><i className="spinner" /> Đang đọc nội dung</p>;
  if (t.status !== 'ready') return <div className="cmd-note err" data-cmd="sent-unreadable"><span>Chưa đọc được nội dung của lần gửi này.</span><button type="button" onClick={() => model.loadSent(run.run_id, n)}>Đọc lại</button></div>;
  return (
    <div className="cmd-sent" data-cmd="sent-text">
      <pre tabIndex={0} aria-label="Nội dung gửi AI">{t.data.text}</pre>
      {t.data.context && <details><summary>Hướng dẫn kèm theo cho AI</summary><pre tabIndex={0} aria-label="Hướng dẫn kèm theo">{t.data.context}</pre></details>}
      {(t.data.dropped || []).length > 0 && <p className="cmd-hint">Trường không gửi: {t.data.dropped.join(', ')}</p>}
    </div>
  );
}

/** Nothing leaves this computer until its button is pressed; the text is the one that will be sent, letter for letter. */
function SendCard({ run, send, model, state }) {
  const t = state.sent[`${run.run_id}/${send.n}`];
  const id = `cmd-send-${run.run_id}-${send.n}`.replace(/\W/g, '-');
  return (
    <div className="cmd-card" role="group" aria-labelledby={id} data-cmd="send-review" data-send={send.n}>
      <h3 id={id}>Gửi nội dung này cho AI?</h3>
      <p className="cmd-hint">{hiddenText(send)}. Tổng {send.chars.toLocaleString('vi-VN')} ký tự.</p>
      <SentText run={run} n={send.n} model={model} state={state} />
      <div className="cmd-acts">
        <button type="button" className="primary" disabled={!!state.busy || !t || t.status !== 'ready'} onClick={() => model.allowSend(run.run_id, send.n)} data-cmd="send-yes">{state.busy === 'allow' ? 'Đang gửi…' : 'Gửi cho AI'}</button>
        <button type="button" disabled={!!state.busy} onClick={() => model.cancel(run.run_id)} data-cmd="send-no">Không gửi, dừng lệnh</button>
      </div>
    </div>
  );
}

/** What went to the model for this order, message by message. */
function Sent({ run, model, state }) {
  const [open, setOpen] = useState(null);
  const gone = sendsGone(run);
  return (
    <details className="cmd-sends" data-cmd="sends">
      <summary>Dữ liệu đã gửi AI ({gone.length} lần)</summary>
      <ul>
        {gone.map((s) => (
          <li key={s.n}>
            <button type="button" className="link" aria-expanded={open === s.n} onClick={() => setOpen(open === s.n ? null : s.n)} data-sent={s.n}>Lần {s.n}, {s.chars.toLocaleString('vi-VN')} ký tự</button>
            <span>{hiddenText(s)}</span>
            {open === s.n && <SentText run={run} n={s.n} model={model} state={state} />}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Decided only with its own button: Enter in the input, speech or a chat answer never confirms. */
function ConfirmCard({ run, step, model, busy, siteName }) {
  const v = confirmView(run, step, siteName);
  const why = model.cannotConfirm(run.run_id, step.id, v.hash);
  const changed = /vừa thay đổi/.test(why);
  const id = `cmd-confirm-${stepKey(run, step).replace(/\W/g, '-')}`;
  return (
    <div className="cmd-card" role="group" aria-labelledby={id} data-cmd="confirm">
      <h3 id={id}>Xác nhận: {v.title}</h3>
      {v.lines.length > 0 && <ul>{v.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>}
      <dl>
        {v.count != null && <><dt>Số lượng</dt><dd>{v.count.toLocaleString('vi-VN')}</dd></>}
        <dt>Website</dt><dd>{v.sites.length ? v.sites.join(', ') : 'Không gắn với website nào'}</dd>
        <dt>Hoàn tác</dt><dd>{v.undo}</dd>
        {v.not.length > 0 && <><dt>Sẽ không làm</dt><dd>{v.not.join(', ')}</dd></>}
      </dl>
      {why && <p className="cmd-why" role="status" data-cmd="confirm-why">{why}</p>}
      <div className="cmd-acts">
        {changed ? <button type="button" onClick={() => model.review(run.run_id, step.id)} data-cmd="review">Tôi đã xem nội dung mới</button> : null}
        <button type="button" className="primary" disabled={!!why || !!busy} onClick={() => model.confirm(run.run_id, step.id, v.hash)} data-cmd="confirm-yes">{busy === 'confirm' ? 'Đang gửi…' : 'Đồng ý thực hiện'}</button>
        <button type="button" disabled={!!busy} onClick={() => model.cancel(run.run_id)} data-cmd="confirm-no">Không làm</button>
      </div>
    </div>
  );
}

function ResultList({ run, list, model, state, siteName }) {
  const step = (run.steps || []).find((s) => s.id === list.step) || null;
  const ref = step && step.result_ref ? stepKey(run, step) : null;
  const res = ref ? state.results[ref] : null;
  useEffect(() => { if (ref && !res) model.loadResult(run.run_id, step.id); }, [ref]); // eslint-disable-line react-hooks/exhaustive-deps
  const t = resultTable(list, res && res.data, siteName);
  return (
    <div className="cmd-result" data-cmd="result">
      <table className="dt">
        {step && <caption>{stepTitle(state.tools, step)}</caption>}
        <thead><tr><th className="num">STT</th><th>Tên</th>{t.hasSite && <th>Website</th>}{t.hasState && <th>Tình trạng</th>}{t.numbers.map((n) => <th key={n.id} className="num">{n.label}</th>)}</tr></thead>
        <tbody>{t.rows.map((r) => <React.Fragment key={r.ordinal}>
          <tr data-row={r.ordinal}><td className="num">{r.ordinal}</td><td>{r.label}</td>{t.hasSite && <td>{r.site || '—'}</td>}{t.hasState && <td>{r.state ? <span className={`cmd-state ${r.state[1]}`}>{r.state[0]}</span> : '—'}</td>}{t.numbers.map((n) => <td key={n.id} className="num">{n.text(r)}</td>)}</tr>
          {r.note && <tr className="cmd-row-note"><td /><td colSpan={1 + (t.hasSite ? 1 : 0) + (t.hasState ? 1 : 0) + t.numbers.length}>{r.note}</td></tr>}
        </React.Fragment>)}</tbody>
      </table>
      {res && res.status === 'unreadable' && <div className="cmd-note err" data-cmd="unreadable"><span>Chưa đọc được phần chi tiết của kết quả này nên bảng chỉ có tên.</span><button type="button" onClick={() => model.loadResult(run.run_id, step.id, true)}>Đọc lại</button></div>}
    </div>
  );
}

function Went({ went, onAnyway, onStay, onRetry }) {
  if (went.status === 'done') return <p className="cmd-wait" data-cmd="went">{went.text}</p>;
  return (
    <div className="cmd-note warn" data-cmd="went" data-went={went.status}>
      <span>{went.text}</span>
      {went.status === 'ask' && <div className="cmd-acts"><button type="button" onClick={onStay} data-cmd="stay">Ở lại màn này</button><button type="button" onClick={onAnyway} data-cmd="anyway">Vẫn mở, bỏ phần chưa lưu</button></div>}
      {went.status === 'timeout' && <div className="cmd-acts"><button type="button" onClick={onRetry}>Mở lại</button></div>}
    </div>
  );
}

function History({ model, onOpen }) {
  const threads = model.threads();
  if (!threads.length) return <div className="cmd-talk"><div className="cmd-empty"><p>Chưa có lệnh nào.</p></div></div>;
  return (
    <ul className="cmd-talk cmd-history" data-cmd="threads">
      {threads.map((t) => {
        const run = t.runs.at(-1);
        return <li key={t.id}><button type="button" onClick={() => onOpen(t.id)}><b>{t.runs[0].goal}</b><span>{runState(run)[0]} · {new Date(run.created_at).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })}{t.runs.length > 1 ? ` · ${t.runs.length} câu` : ''}</span></button></li>;
      })}
    </ul>
  );
}
