import contract from '../../shared/agent-run-contract.js';
import { hashOf, waitingSend } from './commandModel.mjs';

/** A Run in the words of the person who gave the order. No tool names, ids or technical states reach the screen. */
const { CONSTRAINTS, HIDDEN_LABEL, violated } = contract;

export const RUN_STATE = {
  running: ['Đang làm', 'info'], waiting_approval: ['Cần bạn xác nhận', 'warn'], waiting_input: ['Cần bạn trả lời', 'warn'], waiting_external: ['Đang chờ kết quả', 'info'], paused: ['Tạm dừng', 'warn'],
  interrupted: ['Bị ngắt giữa chừng', 'warn'], needs_reconcile: ['Cần kiểm tra lại', 'err'], completed: ['Đã xong', 'ok'], completed_with_errors: ['Xong, có phần chưa làm được', 'warn'], failed: ['Không làm được', 'err'], cancelled: ['Đã dừng', ''],
};
export const STEP_STATE = {
  pending: ['Chưa làm', '○'], running: ['Đang làm', '…'], waiting_approval: ['Chờ bạn xác nhận', '!'], done: ['Xong', '✓'], refused: ['Không được làm', '⊘'], failed: ['Lỗi', '✕'], cancelled: ['Đã dừng', '–'], unknown: ['Chưa rõ đã ghi hay chưa', '?'],
};
const KIND_TEXT = {
  run_constraint: 'Việc này trái với điều bạn đã dặn.', offline: 'Chưa kết nối được SEO-OPS.', timeout: 'Hết thời gian chờ.', permission_denied: 'Bạn không có quyền làm việc này.', rate_limited: 'SEO-OPS đang giới hạn lượt gọi. Chờ một phút rồi thử lại.',
  conflict: 'Dữ liệu vừa thay đổi. Xem lại rồi làm lại.', quota_exhausted: 'Hết hạn mức của Agent.', out_of_scope: 'Website này nằm ngoài phạm vi của lệnh.', foundation_required: 'Prepare chưa hoàn tất nên chưa làm được.',
};

export const runState = (run) => (waitingSend(run) ? ['Chờ bạn cho gửi', 'warn'] : null) || RUN_STATE[run.state] || ['Chưa rõ trạng thái', 'warn'];
export const stepState = (step) => STEP_STATE[step.state] || ['Chưa rõ trạng thái', '?'];
export const toolOf = (tools, step) => tools.find((t) => t.id === step.tool) || null;
export const stepTitle = (tools, step) => (toolOf(tools, step) || {}).title || 'Một bước của lệnh';
export const constraintChips = (run) => (run.constraints || []).map((c) => (CONSTRAINTS[c] ? CONSTRAINTS[c].label : 'Có một điều cấm app chưa hiểu'));

/** What was taken out of one message: "Đã che 3 nhân sự, 1 email". Fields and rows left out are told apart: they are not hidden values. */
export function hiddenText(send) {
  const h = send.hidden || {};
  const list = (keys) => keys.filter((k) => h[k] > 0).map((k) => `${h[k].toLocaleString('vi-VN')} ${HIDDEN_LABEL[k]}`).join(', ');
  const masked = list(Object.keys(HIDDEN_LABEL).filter((k) => !['field', 'row'].includes(k)));
  const left = list(['field', 'row']);
  return [masked ? `Đã che ${masked}` : 'Không có thông tin riêng cần che', left && `không gửi ${left}`].filter(Boolean).join('; ');
}
export const sendsGone = (run) => (run.sends || []).filter((s) => s.state === 'sent');

/** A sentence for a person; a bare code is replaced by what it means. */
export function problemText(error, fallback = 'Có lỗi khi làm bước này.') {
  if (!error) return '';
  const message = typeof error === 'string' ? error : error.message;
  if (message && /\s/.test(message.trim())) return message.trim();
  return KIND_TEXT[error.kind || error.code || message] || fallback;
}

/** Why a step was not done. A prohibition of the person is named in the same words as its chip. */
export function refusalText(run, step, tools) {
  const e = step.error || {};
  let names = Array.isArray(e.constraints) ? e.constraints.filter((c) => CONSTRAINTS[c]) : [];
  const forbidden = names.length > 0 || [e.kind, e.code].includes('run_constraint');
  if (forbidden && !names.length) { const tool = toolOf(tools, step); try { names = violated(tool && tool.effects, run.constraints); } catch { names = []; } }
  if (forbidden) return `Không làm vì bạn đã dặn: ${names.length ? names.map((c) => `“${CONSTRAINTS[c].label}”`).join(' và ') : 'có điều cấm đang áp dụng'}. Muốn làm việc này, bấm Lệnh mới rồi ra lệnh lại mà không kèm điều cấm.`;
  return problemText(step.error, 'Bước này không được phép làm.');
}

const monthText = (m) => (/^\d{4}-\d{2}$/.test(m || '') ? `${m.slice(5)}/${m.slice(0, 4)}` : '');
/** What the Agent understood of the scope. */
export function scopeText(run) {
  const s = run.scope || {};
  const sites = s.sites || [];
  const per = s.params && Number(s.params.articles_per_writer);
  return [sites.length === 1 ? sites[0].domain : sites.length ? `${sites.length} website` : '', s.month ? `tháng ${monthText(s.month)}` : '', per ? `${per} bài mỗi người` : ''].filter(Boolean).join(' · ');
}

/** The confirmation card, only from the preview kept in the Run. */
export function confirmView(run, step, siteName) {
  const c = step.confirm || {};
  const scope = (run.scope && run.scope.sites) || [];
  const input = step.input || {};
  const ids = (c.site_ids || input.site_ids || (input.site_id ? [input.site_id] : null) || scope.map((s) => s.site_id)).map(Number);
  const names = ids.map((id) => (scope.find((s) => Number(s.site_id) === id) || {}).domain || siteName(id) || 'website chưa rõ tên');
  const undo = c.undo === true ? 'Có, hoàn tác được.' : c.undo === false ? 'Không hoàn tác được.' : typeof c.undo === 'string' && c.undo.trim() ? c.undo.trim() : 'Chưa rõ. Coi như không hoàn tác được.';
  return { hash: hashOf(step), title: c.title || 'Việc chưa có tên', lines: (c.lines || []).map(String), count: Number.isFinite(c.count) ? c.count : null, sites: names, undo, not: constraintChips(run) };
}

const BASIS = {
  not_given: 'Agent không nêu căn cứ Prepare cho đề xuất này.', changed: 'Prepare đã thay đổi sau khi Agent đọc. Nguồn bên dưới là của bản đang dùng.', unreadable: 'SEO-OPS chưa đọc được Prepare nên chưa đối chiếu được nguồn.',
};
const time = (v) => (v ? new Date(v).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : '');
/** Ideas as SEO-OPS previewed them. `free`: may be chosen; one that is there already may not. */
export function proposalView(step) {
  const p = (step.proposal && step.proposal.preview) || null;
  if (!p || p.kind !== 'ideas_add') return null;
  const items = (p.items || []).map((i) => ({ key: i.key, name: i.name, reason: i.reason || '', dna: i.dna || [], notes: i.notes || [], sources: [...new Set((i.sources || []).map((s) => s.label))], selected: !!i.selected && !!i.writes, free: ['new', 'repeated'].includes(i.verdict), why: i.why || '' }));
  const c = p.context || {};
  return { items, count: p.count, site: p.site.domain, basis: BASIS[(p.basis || {}).state] || '', store: Number.isFinite(c.store_before) ? `${c.store_before} → ${c.store_after} Idea` : '', until: time(step.proposal.expires_at) };
}
/** What was saved and what may still be taken back. */
export function savedView(step) {
  const a = step.proposal;
  if (step.state !== 'done' || !a || a.status !== 'done' || !a.result) return null;
  const undone = (step.undone || []).flatMap((u) => (u.result.removed || []).map((r) => r.ref));
  const items = (a.result.written || []).map((w) => ({ name: w.name, undone: undone.includes(w.ref) }));
  return { site: a.result.domain, siteId: a.result.site_id, items, left: items.filter((i) => !i.undone).length, total: items.length };
}
export function undoView(step) {
  const u = step.undo;
  if (!u || !u.preview) return null;
  const items = u.preview.items || [];
  return { hash: u.action_hash || null, state: u.status, count: u.preview.count, total: u.preview.written, go: items.filter((i) => i.verdict === 'removable').map((i) => i.name), keep: items.filter((i) => i.verdict !== 'removable').map((i) => ({ name: i.name, why: i.why })), until: time(u.expires_at) };
}

const ROW_STATE = {
  ready: ['Đã đủ', 'ok'], ok: ['Đủ bài', 'ok'], incomplete: ['Còn thiếu', 'warn'], short: ['Thiếu bài', 'warn'], no_share: ['Chưa có tỷ trọng', 'warn'], missing: ['Chưa có', 'warn'], unreadable: ['Chưa đọc được', 'err'],
};
/** "ok" says something else for each result: articles of a plan, keywords left in the store, or only that it was read. */
function okState(x) {
  if (Number.isFinite(x.target)) return ROW_STATE.ok;
  if (x.lack === 'none_left') return ['Hết từ khóa chọn được', 'warn'];
  if (x.lack === 'no_priority') return ['Hết từ ưu tiên', 'warn'];
  return 'selectable' in x ? ['Còn từ khóa', 'ok'] : ['Đã có', 'ok'];
}
const shown = (n) => (n == null ? '—' : n.toLocaleString('vi-VN'));
/** Lists of this Run only: a Run also carries the lists of the sentences before it, already on screen above. */
export const ownLists = (run) => (run.lists || []).filter((l) => (l.items || []).length && (!String(l.list_id).includes('/') || String(l.list_id).startsWith(`${run.run_id}/`)));

const NUMBERS = [
  { id: 'planned', label: 'Dự\u00a0kiến\u00a0/ Mục\u00a0tiêu', keys: ['planned', 'target'], text: (r) => (r.unreadable ? '—' : `${shown(r.numbers.planned)}/${shown(r.numbers.target)}`) },
  { id: 'shortage', label: 'Thiếu', keys: ['shortage'], text: (r) => shown(r.numbers.shortage) },
];

/**
 * The numbered list shown to the person ("website thứ ba" is its row 3), with what the full result says about each row.
 * What could not be read stays "Chưa đọc được": no number, never zero and never "missing".
 */
export function resultTable(list, data, siteName) {
  const bySite = /^(web)?sites?$/.test(list.kind || 'site');
  const more = (bySite && data && (data.sites || (data.data && data.data.sites))) || [];
  const rows = (list.items || []).map((it, i) => {
    const x = more.find((m) => it.site_id != null && Number(m.site_id) === Number(it.site_id)) || {};
    const status = x.status || x.state || it.status || it.state || null;
    const unreadable = status === 'unreadable';
    const issue = (x.issues || [])[0];
    const note = unreadable ? 'SEO-OPS chưa trả lời phần này. Đây không phải là thiếu dữ liệu.' : issue ? issue.message + (x.issues.length > 1 ? ` (và ${x.issues.length - 1} điểm khác)` : '') : (x.reasons || []).map((r) => (typeof r === 'string' ? r : r.message)).filter(Boolean)[0] || '';
    return { ordinal: it.ordinal || i + 1, label: it.label || siteName(it.site_id) || 'Chưa có tên', site: bySite || !it.site_id ? null : siteName(it.site_id), state: status === 'ok' ? okState(x) : status ? ROW_STATE[status] || null : null, unreadable, numbers: Object.fromEntries(NUMBERS.flatMap((n) => n.keys).map((k) => [k, unreadable || !Number.isFinite(x[k]) ? null : x[k]])), note };
  });
  return { rows, hasSite: rows.some((r) => r.site), numbers: NUMBERS.filter((n) => rows.some((r) => n.keys.some((k) => r.numbers[k] != null))), hasState: rows.some((r) => r.state), unread: rows.filter((r) => r.unreadable).length };
}

/** One line for the compact bar and for screen readers. */
export function runLine(run, tools) {
  if (!run) return '';
  const [label] = runState(run);
  const steps = run.steps || [];
  const at = steps.findIndex((s) => ['running', 'waiting_approval'].includes(s.state));
  return at >= 0 ? `${label}: ${stepTitle(tools, steps[at])} (bước ${at + 1})` : label;
}
