import contract from '../../shared/agent-run-contract.js';
import voice from '../../shared/voice-text.js';

/**
 * State of the command bar, outside React and outside the screens: typed text, the conversation (Runs of one thread),
 * waiting confirmations. SEO-OPS and the main process own every Run; this only shows them and sends what a person decides.
 */
const LIVE = ['running', 'waiting_external'];
const WAITING = ['waiting_approval', 'waiting_input'];
export const isLive = (run) => !!run && LIVE.includes(run.state);
/** The message to the model that waits until the person has read it, or null. */
export const waitingSend = (run) => (isLive(run) && (run.sends || []).find((s) => s.state === 'waiting')) || null;
export const isFinal = (run) => !!run && contract.FINAL_STATES.includes(run.state);
export const stepKey = (run, step) => `${run.run_id}/${step.id}`;
export const hashOf = (step) => (step.confirm && step.confirm.action_hash) || null;
const byAge = (a, b) => String(a.created_at).localeCompare(String(b.created_at)) || (a.depth || 0) - (b.depth || 0);
const threadOf = (run) => run.thread_id || run.root_run_id || run.run_id;

const EMPTY = { ready: false, enabled: false, tools: [], runs: {}, thread: null, text: '', voice: null, partial: '', pending: null, error: null, busy: null, seen: {}, results: {}, sent: {}, review: false, opened: null };

/** agentRun: the preload API of the contract. `unwrap` turns { ok, data } into data or throws. */
export function createCommand({ agentRun, unwrap, onEvent = () => () => {}, snapshot, provider = () => null, kept = null }) {
  let state = { ...EMPTY, review: !!kept && kept.get() === true };
  let profile = null; // the SEO-OPS connection whose Runs are shown
  const mine = new Set(); // Runs ordered in this window since it opened: only these may open a screen by themselves
  const listeners = new Set();
  const set = (p) => { state = { ...state, ...p }; [...listeners].forEach((fn) => fn()); };
  const call = (name, ...args) => unwrap(agentRun[name](...args));

  /** An older copy of a Run never replaces a newer one, whatever order the answers arrive in. */
  const ingest = (run) => {
    if (!run || !run.run_id) return;
    const known = state.runs[run.run_id];
    if (known && Number(known.row_version) > Number(run.row_version)) return;
    const seen = { ...state.seen };
    for (const s of run.steps || []) { const h = hashOf(s); const k = stepKey(run, s); if (s.state === 'waiting_approval' && h && !seen[k]) seen[k] = h; }
    const p = { runs: { ...state.runs, [run.run_id]: run }, seen };
    // The first news of a Run just ordered can arrive before the answer to the order itself.
    if (state.pending && !known && run.goal === state.pending.text && !mine.has(run.run_id)) { mine.add(run.run_id); p.thread = threadOf(run); p.pending = null; }
    set(p);
  };
  const thread = (id = state.thread) => (id ? Object.values(state.runs).filter((r) => threadOf(r) === id).sort(byAge) : []);
  const current = () => thread().at(-1) || null;
  const act = async (name, fn) => {
    if (state.busy) return null;
    set({ busy: name, error: null });
    try { const run = await fn(); ingest(run); return run || true; } catch (e) { set({ error: e.message || 'Chưa làm được. Thử lại.' }); return null; } finally { set({ busy: null }); }
  };

  /** Why an order cannot be sent now; '' when it can. */
  const cannotSend = () => {
    if (state.partial) return 'Đang nghe. Chờ chép xong rồi gửi.';
    if (state.pending) return 'Đang gửi lệnh.';
    if (isLive(current()) && !voice.isStop(state.text)) return 'Agent đang làm lệnh trước. Bấm Dừng nếu muốn ra lệnh khác.';
    return state.text.trim() ? '' : 'Nhập lệnh trước.';
  };

  /** Why this exact action cannot be confirmed now; '' when it can. hash: what the card on screen shows. */
  const cannotConfirm = (runId, stepId, hash) => {
    const run = state.runs[runId];
    const step = run && (run.steps || []).find((s) => s.id === stepId);
    if (!step || step.state !== 'waiting_approval' || run.state !== 'waiting_approval') return 'Việc này không còn chờ xác nhận.';
    if (thread(threadOf(run)).at(-1) !== run) return 'Bạn đã ra lệnh mới sau thẻ này nên thẻ không dùng được nữa.';
    if (!hashOf(step) || !step.confirm.title) return 'Bản xem trước thiếu thông tin nên chưa xác nhận được.';
    if (hash !== hashOf(step) || state.seen[stepKey(run, step)] !== hash) return 'Nội dung vừa thay đổi. Xem lại trước khi đồng ý.';
    return '';
  };

  const model = {
    get: () => state,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    thread, current, cannotSend, cannotConfirm, ingest,
    isMine: (run) => mine.has(run.run_id),
    threads: () => [...new Set(Object.values(state.runs).map(threadOf))].map((id) => ({ id, runs: thread(id) })).sort((a, b) => byAge(b.runs.at(-1), a.runs.at(-1))),

    /**
     * Off unless the main process says it is on; an app without this part of the preload stays as it was. The Runs belong
     * to a SEO-OPS connection: they are read once it is there, and another connection starts empty. Typed text stays.
     */
    async init(connection = null) {
      if (!agentRun || typeof agentRun.tools !== 'function') { set({ ready: true }); return; }
      if (connection && profile && connection !== profile) set({ runs: {}, thread: null, results: {}, sent: {}, seen: {}, pending: null, error: null });
      if (connection) profile = connection;
      let on = null;
      try { on = await call('tools'); } catch { on = null; }
      if (!on || on.enabled !== true) { set({ ready: true }); return; }
      set({ ready: true, enabled: true, tools: on.tools || [] });
      if (!connection) return;
      try {
        const out = await call('list');
        (Array.isArray(out) ? out : (out && out.runs) || []).forEach(ingest);
        const last = model.threads()[0];
        // What still needs the person is on screen again after a restart; finished work stays in the list.
        if (last && !state.thread && !isFinal(last.runs.at(-1))) set({ thread: last.id });
      } catch (e) { set({ error: `Chưa đọc được các lệnh trước. ${e.message || ''}`.trim() }); }
    },
    listen: () => onEvent((ev) => { if (ev && ev.type === 'agentRun.updated') ingest(ev.run); }),

    setText(text) { set({ text, ...(text.trim() ? {} : { voice: null }) }); },
    /**
     * Words from speech. Unfinished words are only shown; finished words go to the input for the person to read and send.
     * This never sends and never confirms, whatever was said.
     */
    submitTranscript({ text = '', final = false, source = 'voice', confidence = null, words = null } = {}) {
      const said = String(text).trim();
      if (!final) { set({ partial: said }); return; }
      if (!said) { set({ partial: '' }); return; }
      const unsure = (words || []).filter((w) => Number(w.confidence) < 0.6).map((w) => String(w.text ?? w.word ?? '')).filter(Boolean);
      set({ partial: '', text: state.text.trim() ? `${state.text.trimEnd()} ${said}` : said, voice: { source, confidence, unsure: [...((state.voice && state.voice.unsure) || []), ...unsure] } });
    },

    async send() {
      if (cannotSend()) return null;
      const text = state.text.trim();
      const last = current();
      const voice = state.voice;
      const look = state.review ? { review_send: true } : {};
      const screen_context = snapshot(); // what was on screen now; moving to another screen later does not change it
      set({ pending: { text }, text: '', voice: null, error: null });
      try {
        const run = last ? await call('reply', last.run_id, { text, screen_context, ...look, ...(voice ? { input_mode: 'voice' } : {}), ...(provider() ? { provider: provider() } : {}) })
          : await call('start', { text, input_mode: voice ? 'voice' : 'text', screen_context, ...look, ...(provider() ? { provider: provider() } : {}) });
        mine.add(run.run_id);
        set({ pending: null, thread: threadOf(run) });
        ingest(run);
        return run;
      } catch (e) {
        // The order is not lost: it is back in the input, before anything typed meanwhile.
        set({ pending: null, text: state.text.trim() ? `${text}\n${state.text}` : text, voice: state.voice || voice, error: e.message || 'Chưa gửi được lệnh. Thử lại.' });
        return null;
      }
    },
    stop() { const run = current(); return run && !isFinal(run) ? act('cancel', () => call('cancel', run.run_id)) : null; },
    /** Read what goes to the model before it goes. It holds for orders given from now on. */
    setReview(on) { set({ review: on === true }); if (kept) kept.set(on === true); },
    /** The person read message `n`, as it is on screen, and lets it go. */
    allowSend(runId, n) {
      const w = waitingSend(state.runs[runId]);
      const text = state.sent[`${runId}/${n}`];
      if (!w || w.n !== n || !text || text.status !== 'ready') { set({ error: 'Chưa đọc được nội dung sắp gửi nên chưa gửi được.' }); return null; }
      return act('allow', () => call('allowSend', runId, n));
    },
    /** The exact text of message `n`, from this computer. */
    async loadSent(runId, n) {
      const key = `${runId}/${n}`;
      if (state.sent[key] && state.sent[key].status !== 'unreadable') return;
      set({ sent: { ...state.sent, [key]: { status: 'loading', data: null } } });
      let entry;
      try { entry = { status: 'ready', data: await call('sent', runId, n) }; } catch { entry = { status: 'unreadable', data: null }; }
      set({ sent: { ...state.sent, [key]: entry } });
    },
    cancel: (runId) => act('cancel', () => call('cancel', runId)),
    resume: (runId) => act('resume', () => call('resume', runId)),
    /** hash: the one on the card the person pressed. */
    confirm(runId, stepId, hash) {
      const why = cannotConfirm(runId, stepId, hash);
      if (why) { set({ error: why }); return null; }
      return act('confirm', () => call('confirm', runId, stepId, hash));
    },
    /**
     * Another choice of the items. SEO-OPS answers with a new preview; the button for it is pressed after that, so the new
     * content counts as read. Nothing is confirmed here.
     */
    async select(runId, stepId, keys) {
      const run = await act('select', () => call('select', runId, stepId, keys));
      const step = run && run.steps && run.steps.find((s) => s.id === stepId);
      if (step && hashOf(step)) set({ seen: { ...state.seen, [stepKey(run, step)]: hashOf(step) } });
      return run;
    },
    undo: (runId, stepId) => act('undo', () => call('undo', runId, stepId)),
    undoConfirm: (runId, stepId, hash) => act('undo-confirm', () => call('undoConfirm', runId, stepId, hash)),
    undoCheck: (runId, stepId) => act('undo', () => call('undoCheck', runId, stepId)),
    undoDrop: (runId, stepId) => act('undo', () => call('undoDrop', runId, stepId)),
    /** The person has read the new content of a card that changed. */
    review(runId, stepId) {
      const run = state.runs[runId];
      const step = run && (run.steps || []).find((s) => s.id === stepId);
      if (step && hashOf(step)) set({ seen: { ...state.seen, [stepKey(run, step)]: hashOf(step) }, error: null });
    },
    newThread() { if (!isLive(current()) && !state.pending) set({ thread: null, error: null }); },
    openThread(id) { if (!isLive(current()) && !state.pending) set({ thread: id, error: null }); },
    /** Full result of a step, read when it is shown. A failed read is said as such, never shown as an empty result. */
    async loadResult(runId, stepId, again = false) {
      const key = `${runId}/${stepId}`;
      if (state.results[key] && !again) return;
      set({ results: { ...state.results, [key]: { status: 'loading', data: null } } });
      let entry;
      try { const r = await call('result', runId, stepId); entry = r == null ? { status: 'unreadable', data: null } : { status: 'ready', data: r }; } catch { entry = { status: 'unreadable', data: null }; }
      set({ results: { ...state.results, [key]: entry } });
    },
    /** The place a step wants to open, once, and only for an order given in this window whose very purpose is to open it. */
    takeNavigation() {
      const run = current();
      if (!run || !mine.has(run.run_id)) return null;
      const step = (run.steps || []).filter((s) => s.state === 'done' && targetOf(s)).at(-1);
      if (!step || state.opened === stepKey(run, step)) return null;
      const tool = state.tools.find((t) => t.id === step.tool);
      if (!tool || tool.risk !== 'control') return null;
      set({ opened: stepKey(run, step) });
      return targetOf(step);
    },
  };
  return model;
}

export const targetOf = (step) => step.navigate || (step.result && step.result.navigate) || null;
export const needsPerson = (run) => !!run && (!!waitingSend(run) || WAITING.includes(run.state) || ['interrupted', 'needs_reconcile'].includes(run.state));
