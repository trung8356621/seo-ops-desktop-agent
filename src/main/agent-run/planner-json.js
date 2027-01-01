'use strict';

/**
 * Calls a text-only model step by step (main provider: Claude): each turn answers one JSON object naming the next step.
 * The model has no tools of its own; the step is checked and run by service.js. A provider with threads keeps the
 * conversation, so a later step sends only what is new; when the thread is gone, the whole state is sent again.
 */

const { providerQuotaNotice } = require('../provider-quota');
const { block, orderText, results, rulesText, toolText } = require('./prompt');

const ATTEMPTS = 3; // answers read for one step before giving up
const THREADS_KEPT = 10;

const FORM = `Mỗi lượt chỉ trả lời đúng một đối tượng JSON, không có chữ nào khác, theo một trong ba dạng:
{"type":"call","tool":"<tên công cụ>","input":{...}} để làm một bước. Kết quả sẽ được gửi lại cho bạn.
{"type":"ask","text":"<một câu hỏi>"} khi buộc phải hỏi người dùng.
{"type":"final","text":"<câu trả lời Markdown>"} khi đã đủ dữ liệu để trả lời.`;

const plain = (kind, text) => Object.assign(new Error(text), { kind, plain: text });

/** The first whole JSON object of an answer that has a known type; text around it is ignored. */
function readAnswer(text) {
  const s = String(text || '');
  for (let from = s.indexOf('{'); from >= 0; from = s.indexOf('{', from + 1)) {
    let depth = 0; let quoted = false;
    for (let i = from; i < s.length; i += 1) {
      const c = s[i];
      if (quoted) { if (c === '\\') i += 1; else if (c === '"') quoted = false; continue; }
      if (c === '"') quoted = true; else if (c === '{') depth += 1; else if (c === '}') depth -= 1;
      if (depth) continue;
      let v = null;
      try { v = JSON.parse(s.slice(from, i + 1)); } catch { break; }
      if (v && v.type === 'call' && typeof v.tool === 'string') return { type: 'call', tool: v.tool, input: v.input && typeof v.input === 'object' && !Array.isArray(v.input) ? v.input : {} };
      if (v && ['ask', 'final'].includes(v.type) && typeof v.text === 'string' && v.text.trim()) return { type: v.type, text: v.text.trim() };
      return null;
    }
  }
  return null;
}

/** What a provider failure means for the person. Messages of the app's own checks are written for people already. */
function providerError(err, label) {
  const kind = (err && err.kind) || 'provider_error';
  if (kind === 'cancelled') return err;
  if (['provider_quota_exhausted', 'unsupported', 'security_blocked'].includes(kind)) return plain(kind, String(err.message).slice(0, 500));
  if (kind === 'auth_required') return plain(kind, `${label} chưa đăng nhập hoặc phiên đăng nhập đã hết. Đăng nhập lại trong Cài đặt rồi ra lệnh lại.`);
  if (kind === 'unavailable') return plain(kind, `${label} chưa sẵn sàng trên máy này. Kiểm tra trong Cài đặt rồi ra lệnh lại.`);
  if (kind === 'timeout') return plain(kind, `${label} không trả lời kịp nên yêu cầu này dừng lại. Các bước đã đọc vẫn còn, bạn thử lại được.`);
  return plain(kind, `${label} gặp lỗi nên yêu cầu này dừng lại. Các bước đã đọc vẫn còn, bạn thử lại được.`);
}

/** Tokens of one turn added to `usage`; `limits` keeps the last share the provider reported for each of its windows. */
function spent(usage, u) {
  if (!u) return;
  usage.input += (u.inputTokens || 0) + (u.cachedWriteTokens || 0); usage.output += u.outputTokens || 0; usage.cached += u.cachedReadTokens || 0;
  if (u.limit && u.limit.type) usage.limits[u.limit.type] = { used: u.limit.utilization ?? null, resets_at: u.limit.resetsAt || null };
}

/** @param {{ provider: string, label: string, runTask: Function, today: () => string }} deps runTask: SessionService.runTask */
function jsonPlanner({ provider, label, runTask, today }) {
  const threads = new Map(); // conversation → { id, run, sent } of the provider's own thread

  return {
    id: provider,
    async next(turn) {
      const { run, tools, observations, signal, send } = turn;
      const began = Date.now();
      const context = [rulesText(), toolText(tools), FORM].join('\n\n');
      const kept = threads.get(run.thread_id);
      // The provider's own memory counts only while it has seen everything: the last step of this Run, or the Run before it.
      const sameRun = kept && kept.run === run.run_id && kept.sent < observations.length;
      // What the person chose, saved or took back on a card happened after the provider spoke, so then it is told again.
      const nextRun = kept && kept.run === run.parent_run_id && turn.history.length > 0 && !turn.history.some((h) => h.steps.some((s) => s.card)) && ['completed', 'completed_with_errors', 'waiting_input'].includes(turn.history.at(-1).state) && !observations.length;
      const whole = orderText(turn, { today: today() });
      const more = sameRun ? ['Kết quả bước vừa làm:', block('ket_qua', results(observations.slice(kept.sent)))].join('\n') : nextRun ? orderText(turn, { today: today(), withHistory: false }) : whole;
      let id = sameRun || nextRun ? kept.id : null;
      let bad = '';
      let model = null;
      const usage = { input: 0, output: 0, cached: 0, limits: {} };
      for (let n = 1; n <= ATTEMPTS; n += 1) {
        const again = bad && `Câu trả lời trước chưa đọc được: ${bad} Trả lời lại bằng đúng một đối tượng JSON theo quy định.`;
        let stop = null;
        const onAbort = () => { if (stop) stop(); };
        signal.addEventListener('abort', onAbort, { once: true });
        let out;
        try {
          if (signal.aborted) throw Object.assign(new Error('cancelled'), { kind: 'cancelled' });
          out = await runTask({ // eslint-disable-line no-await-in-loop -- one answer at a time
            siteId: null, provider, kind: 'agent.run', title: run.goal.slice(0, 60), workspaceScope: 'agent-run', prompt: [context, whole, again].filter(Boolean).join('\n\n'),
            beforeSend: send, thread: { id, context, first: [whole, again].filter(Boolean).join('\n\n'), followUp: again || more },
            onStart: ({ cancel }) => { stop = cancel; if (signal.aborted) cancel(); },
          });
        } catch (err) { threads.delete(run.thread_id); throw providerError(err, label); } finally { signal.removeEventListener('abort', onAbort); }
        spent(usage, out.metrics && out.metrics.promptUsage);
        const used = out.metrics && out.metrics.thread;
        id = used ? used.id : null;
        model = (out.model && (out.model.modelUsed || out.model.model)) || model;
        const answer = readAnswer(out.text);
        if (answer) {
          if (id) { threads.delete(run.thread_id); threads.set(run.thread_id, { id, run: run.run_id, sent: observations.length }); if (threads.size > THREADS_KEPT) threads.delete(threads.keys().next().value); }
          return { ...answer, by: { transport: 'json', provider, model, turns: n, repairs: n - 1, ms: Date.now() - began, usage } };
        }
        if (providerQuotaNotice(out.text)) throw plain('provider_quota_exhausted', `${label} đã hết hạn mức sử dụng nên yêu cầu này dừng lại. Chờ hạn mức mở lại hoặc chọn provider khác, tôi không tự đổi.`);
        bad = String(out.text || '').includes('{') ? 'JSON sai dạng, hoặc thiếu "type", "tool", "text".' : 'không có đối tượng JSON.';
      }
      threads.delete(run.thread_id);
      throw plain('invalid_plan', `${label} trả lời sai dạng ${ATTEMPTS} lần liền nên tôi dừng lại. Các bước đã đọc vẫn còn, bạn thử lại được.`);
    },
  };
}

module.exports = { jsonPlanner, providerError, readAnswer };
