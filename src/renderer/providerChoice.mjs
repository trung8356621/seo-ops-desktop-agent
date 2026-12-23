/**
 * Agent Provider wording and rules, one place for the header, Settings and every locked button:
 *   - "Mặc định khi mở app": saved in Settings; the app selects it when it opens. Nothing else.
 *   - "Đang sử dụng": what new Agent runs use now (header). A run that already started keeps its own provider.
 * The app never moves to another provider by itself: a default that cannot run stays unselected, with its reason.
 */

/** Provider list + the saved default and the model each kind of run uses (two stores, see modelText). */
export function decorateProviders(list, prefs) {
  const p = prefs || {};
  return (list || []).map((x) => ({ ...x, isDefault: x.id === p.defaultProvider, taskModel: (p.models || {})[x.id] || null }));
}

/** Provider in use after the list was read. `picked`: the Owner chose in the header (an empty choice counts too). */
export function nextProvider({ current = '', picked = false, providers = [] } = {}) {
  if (current) return providers.some((p) => p.id === current) ? current : '';
  if (picked) return '';
  const d = providers.find((p) => p.isDefault);
  return d && d.usable ? d.id : '';
}

const modelName = (p, id) => {
  const hit = p.models && (p.models.values || []).find((v) => v.value === id);
  return (hit && hit.name) || id;
};

/** Model for new runs. Research and Planning read the choice of the provider card; chat and other tasks the runtime one. */
export function modelText(p) {
  if (!p) return '';
  const task = p.taskModel || null;
  const chat = (p.prefs && p.prefs.model) || null;
  const name = (id) => (id ? modelName(p, id) : 'Provider tự chọn');
  return task === chat ? name(task) : `${name(task)} (Nghiên cứu, Planning) · ${name(chat)} (hội thoại, tác vụ khác)`;
}

function unusable(p) {
  if (p.optIn && !p.riskAccepted) return { why: 'chưa được bật', fix: 'Vào Settings, đọc cảnh báo rồi bật cho thử nghiệm cá nhân nếu bạn đồng ý.' };
  return { why: p.reason || p.status || 'không khả dụng', fix: 'Mở Settings → AI Providers để kiểm tra.' };
}
const until = (q) => (q && q.reset_at ? ` đến ${new Date(q.reset_at).toLocaleString('vi-VN')}` : '');

/** Why Agent buttons cannot run with the provider in use, and what to do; null = nothing wrong. Never blocks by itself. */
export function providerProblem({ provider = '', providers = [] } = {}) {
  const other = 'App không tự chuyển sang provider khác.';
  if (!provider) {
    const d = providers.find((p) => p.isDefault);
    if (d && !d.usable) { const u = unusable(d); return { code: 'default_not_usable', text: `Provider mặc định ${d.label} chưa dùng được: ${u.why}. ${u.fix} ${other}` }; }
    if (d) return { code: 'provider_required', text: `Chưa có Agent Provider đang sử dụng. Chọn ở thanh trên cùng (mặc định của bạn là ${d.label}).` };
    return { code: 'provider_required', text: 'Chưa có Agent Provider đang sử dụng. Chọn ở thanh trên cùng, hoặc đặt mặc định trong Settings để app tự chọn khi mở.' };
  }
  const p = providers.find((x) => x.id === provider);
  if (!p) return null;
  if (!p.usable) { const u = unusable(p); return { code: 'provider_not_usable', text: `${p.label} chưa dùng được: ${u.why}. ${u.fix} ${other}` }; }
  if (p.quotaBlocked) return { code: 'provider_quota', text: `${p.label} đã hết quota${until(p.quotaBlocked)}. Chờ, hoặc tự chọn provider hay model khác. ${other}` };
  return null;
}
