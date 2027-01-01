'use strict';

/**
 * Words shared by the three ways to give an order (screen, chat, voice), the business tool table
 * (adapters/seo-ops/contracts.js) and the Agent Run (main/agent-run). Pure data and checks: no Electron, no Node API,
 * so the renderer may import it too. SEO-OPS keeps the same names in
 * addons/content-projects/src/Services/AgentRun/ManagerActionEffects.php; test/agent-run-contract.test.js compares them.
 */

/** What a tool may do, from harmless to hardest to take back. */
const RISKS = ['read', 'control', 'draft', 'reserve', 'write', 'approve', 'assign', 'publish'];

/** What a tool changes. A tool without declared effects never runs while a constraint is in force. */
const EFFECTS = [
  'creates_draft', 'creates_session', 'reserves_keywords', 'changes_plan', 'supersedes_plan', 'changes_prepare', 'approves',
  'creates_task', 'changes_owner', 'changes_article', 'sends_wordpress', 'changes_settings', 'imports_keywords', 'spends_quota', 'deletes',
];

/** Everything that writes business data. `spends_quota` alone writes nothing. */
const WRITE_EFFECTS = EFFECTS.filter((e) => e !== 'spends_quota');

/** Prohibitions a person gave ("chưa giao cho ai"). Kept as data and checked by code, never only told to a model. */
const CONSTRAINTS = {
  simulate_only: { label: 'Chỉ lập thử, không ghi gì', forbids: WRITE_EFFECTS },
  no_assign: { label: 'Chưa giao cho ai', forbids: ['creates_task', 'changes_owner'] },
  no_approve: { label: 'Không duyệt thay', forbids: ['approves', 'supersedes_plan'] },
  no_publish: { label: 'Không gửi WordPress', forbids: ['sends_wordpress'] },
  no_settings_change: { label: 'Không đổi cài đặt', forbids: ['changes_settings'] },
  no_spend: { label: 'Không dùng thêm hạn mức', forbids: ['spends_quota'] },
};

const SCOPES = ['none', 'site', 'sites', 'cluster'];
const RUN_STATES = ['running', 'waiting_approval', 'waiting_input', 'waiting_external', 'paused', 'interrupted', 'needs_reconcile', 'completed', 'completed_with_errors', 'failed', 'cancelled'];
const FINAL_STATES = ['completed', 'completed_with_errors', 'failed', 'cancelled'];
const STEP_STATES = ['pending', 'running', 'waiting_approval', 'done', 'refused', 'failed', 'cancelled', 'unknown'];

/** How one piece of data was read. `unreadable` is never shown or counted as `missing`. */
const READ_STATES = ['ok', 'missing', 'unreadable'];

const VIEWS = ['overview', 'prepare', 'quarantine', 'agent', 'planning', 'content-projects', 'skills', 'settings', 'reports', 'operations', 'members', 'templates', 'link-pool', 'plans', 'seo-audit'];

/**
 * The addresses inside a menu: its parts, the first one, and the filters a screen understands. The screens apply them
 * (renderer/command/navigation.mjs); the Agent's "mở màn hình" is checked against the same table before anything opens.
 */
const INSIDE = {
  prepare: { key: 'module', parts: ['overview', 'industry', 'market-research', 'website-strategy', 'master-strategy', 'foundation', 'sites'], first: 'overview', params: ['siteId', 'ref', 'filter', 'group', 'topic', 'view', 'tab', 'key', 'tag', 'section', 'part', 'history', 'version', 'uid', 'bucket', 'claim', 'used', 'q', 'stage', 'reason', 'state'] },
  planning: { key: 'tab', parts: ['plan', 'items', 'handoff', 'staff', 'seo', 'history'], first: 'plan', params: ['siteId', 'site', 'stage', 'staff', 'kind', 'type', 'hold', 'q', 'open'] },
  'content-projects': { key: 'tab', parts: ['plans', 'write'], first: 'plans', params: ['siteId', 'q'] },
};

/** Constraint names among `constraints` that forbid one of `effects`. Undeclared effects are refused by every constraint. */
function violated(effects, constraints) {
  const list = normalizeConstraints(constraints);
  if (!list.length) return [];
  if (!Array.isArray(effects) || effects.some((e) => !EFFECTS.includes(e))) return list;
  return list.filter((c) => CONSTRAINTS[c].forbids.some((e) => effects.includes(e)));
}

/** Known names, each once, in a fixed order. An unknown name is an error: a prohibition must never be dropped silently. */
function normalizeConstraints(list) {
  const given = Array.isArray(list) ? list : [];
  const bad = given.filter((c) => !Object.hasOwn(CONSTRAINTS, c));
  if (bad.length) throw Object.assign(new Error(`Lệnh cấm không hợp lệ: ${bad.map(String).join(', ').slice(0, 200)}`), { kind: 'invalid_constraint' });
  return Object.keys(CONSTRAINTS).filter((c) => given.includes(c));
}

const text = (v, max) => (typeof v === 'string' && v ? v.slice(0, max) : null);
const id = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const flat = (v, max = 20) => Object.fromEntries(Object.entries(v && typeof v === 'object' && !Array.isArray(v) ? v : {})
  .filter(([k, x]) => /^[a-zA-Z][\w-]{0,40}$/.test(k) && ['string', 'number', 'boolean'].includes(typeof x)).slice(0, max).map(([k, x]) => [k, typeof x === 'string' ? x.slice(0, 200) : x]));

/**
 * ScreenContext v1: what the person was looking at when the order was given. Ids, labels, order and filters only, never
 * business numbers: the Agent reads those from the source again. `siteIds`: websites of this connection.
 */
function screenContext(raw, { siteIds = null } = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const allowed = (v) => { const n = id(v); return n && (!siteIds || siteIds.includes(n)) ? n : null; };
  const list = r.visible_list && typeof r.visible_list === 'object' ? r.visible_list : null;
  return {
    v: 1,
    captured_at: text(r.captured_at, 40),
    view: VIEWS.includes(r.view) ? r.view : null,
    module: text(r.module, 60), tab: text(r.tab, 60), screen: text(r.screen, 60), title: text(r.title, 200),
    params: flat(r.params), filters: flat(r.filters),
    site_ids: (Array.isArray(r.site_ids) ? r.site_ids : []).map(allowed).filter(Boolean).slice(0, 100),
    selected_site_id: allowed(r.selected_site_id),
    data_language: text(r.data_language, 16), session_ref: text(r.session_ref, 80), month: /^\d{4}-(0[1-9]|1[0-2])$/.test(r.month || '') ? r.month : null,
    visible_list: list ? {
      list_id: text(list.list_id, 80), kind: text(list.kind, 40), total: Number.isInteger(list.total) && list.total >= 0 ? list.total : null, page: id(list.page) || 1,
      items: (Array.isArray(list.items) ? list.items : []).slice(0, 100).map((x, i) => ({ ordinal: id(x && x.ordinal) || i + 1, id: text(String((x && x.id) ?? ''), 120), label: text(x && x.label, 200), site_id: allowed(x && x.site_id) })).filter((x) => x.id),
    } : null,
    selected_ids: (Array.isArray(r.selected_ids) ? r.selected_ids : []).map((x) => text(String(x), 120)).filter(Boolean).slice(0, 200),
    open_item: text(r.open_item, 120),
    unsaved_edit: r.unsaved_edit === true,
  };
}

/** NavigationTarget v1: the place to open. The App still applies its own locks before it goes there. */
function navigationTarget(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  if (!VIEWS.includes(r.view)) throw Object.assign(new Error('Màn hình cần mở không hợp lệ.'), { kind: 'invalid_target' });
  return {
    v: 1, view: r.view, module: text(r.module, 60), tab: text(r.tab, 60), screen: text(r.screen, 60) || 'main', params: flat(r.params),
    site_ids: (Array.isArray(r.site_ids) ? r.site_ids : []).map(id).filter(Boolean).slice(0, 100),
    highlight_ids: (Array.isArray(r.highlight_ids) ? r.highlight_ids : []).map((x) => text(String(x), 120)).filter(Boolean).slice(0, 200),
    reason: text(r.reason, 300),
  };
}

/** Kinds of things kept back from a model (main/agent-run/privacy.js), in the words the person reads. */
const HIDDEN_LABEL = Object.freeze({ email: 'email', phone: 'số điện thoại', secret: 'mật khẩu hoặc khóa', number: 'số giấy tờ hoặc tài khoản', address: 'địa chỉ', staff: 'nhân sự', person: 'người khác', field: 'trường dữ liệu', row: 'dòng ngoài phạm vi' });

module.exports = { HIDDEN_LABEL, RISKS, EFFECTS, WRITE_EFFECTS, CONSTRAINTS, SCOPES, RUN_STATES, FINAL_STATES, STEP_STATES, READ_STATES, VIEWS, INSIDE, violated, normalizeConstraints, screenContext, navigationTarget };
