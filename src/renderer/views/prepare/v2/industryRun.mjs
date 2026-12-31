/**
 * The analysis running for an industry, kept outside React: leaving the screen (or Prepare) does not lose its state.
 * Uses only the existing industry IPC; one analysis at a time, as in the main process. Versions are saved as proposals.
 */

/** Runner phases in the Owner's words. */
export const PHASE_TEXT = {
  preparing: 'Đang chuẩn bị dữ liệu', init_preparing: 'Đang ghi nhận website', init_seed: 'Đang đọc thông tin website', init_core: 'Đang chuẩn bị phân tích', compiling_prompt: 'Đang chuẩn bị dữ liệu', generating: 'Đang chuẩn bị dữ liệu',
  connecting_provider: 'Đang kết nối AI', agent_running: 'AI đang phân tích', receiving_output: 'Đang nhận kết quả', validating_schema: 'Đang kiểm tra kết quả', persisting: 'Đang lưu kết quả',
};

/** What went wrong in plain words; the technical text stays available as a detail. */
export function errorText(message) {
  const m = String(message || '');
  if (/json|fence|schema|validat/i.test(m)) return 'AI trả kết quả chưa đúng định dạng nên không được lưu. Thử phân tích lại.';
  if (/quota|rate.?limit|429|hạn mức/i.test(m)) return 'AI đang hết hạn mức. Chờ hạn mức mở lại hoặc chọn AI khác.';
  if (/timeout|timed out|ETIMEDOUT|ECONN|network|hết thời gian/i.test(m)) return 'Kết nối bị gián đoạn. Kiểm tra mạng rồi thử lại.';
  return m;
}

export function createIndustryRuns({ api, unwrap, now = () => Date.now() }) {
  let run = null; // { key, name, parts, part, status: running|done|error|cancelled, text, error, startedAt, endedAt, form }
  const subs = new Set();
  let listening = false;
  const set = (patch) => { run = patch && { ...run, ...patch }; subs.forEach((f) => f(run)); };
  const listen = () => {
    if (listening || !api.onEvent) return;
    listening = true;
    api.onEvent((ev) => {
      if (!run || run.status !== 'running') return;
      if (ev.type === 'task.started' && String(ev.kind || '').startsWith('industry.')) set({ conversationId: ev.conversationId || null });
      if (ev.type === 'industry.progress' && PHASE_TEXT[ev.phase]) set({ text: PHASE_TEXT[ev.phase], part: ev.branch || run.part });
    });
  };
  const exec = async ({ key, name, parts, provider, providerKind, notes, siteIds, scopeNotes, form, seed = {}, fresh = false }, work) => {
    listen();
    if (run && run.status === 'running') throw new Error('Một lượt phân tích khác đang chạy. Chờ hoàn tất hoặc dừng lượt đó trước.');
    if (!provider) throw new Error('Chưa chọn AI. Chọn AI ở thanh trên cùng rồi thử lại.');
    run = null;
    set({ key, name, parts, part: parts[0], status: 'running', text: PHASE_TEXT.preparing, error: null, conversationId: null, startedAt: now(), endedAt: null, form: form || null, fresh });
    const live = await unwrap(api.industry.runner()).catch(() => null);
    if (live && live.execution_active) { set({ status: 'error', error: 'Một lượt phân tích khác đang chạy. Chờ hoàn tất rồi thử lại.', endedAt: now() }); return null; }
    try {
      const out = await work({ key, name, parts, provider, providerKind, notes, siteIds, scopeNotes, seed });
      if (run.cancelled) { set({ status: 'cancelled', text: null, endedAt: now() }); return null; }
      set({ status: 'done', text: null, endedAt: now() });
      return out;
    } catch (e) {
      set(run.cancelled ? { status: 'cancelled', text: null, endedAt: now() } : { status: 'error', text: null, error: String((e && e.message) || e), endedAt: now() });
      return null;
    }
  };

  const work = async ({ key, name, parts, provider, providerKind, notes, siteIds, scopeNotes, seed }) => {
    const base = { key, name, provider, providerKind, dataLanguage: 'all', notes: notes || undefined };
    if (siteIds) return unwrap(api.industry.initializeIndustry({ ...base, siteIds, scopeNotes: scopeNotes || undefined }));
    // The server says when a result equals the version in use: nothing was saved, so nothing waits for a decision.
    if (parts[0] === 'catalog') {
      const out = await unwrap(api.industry.generateSemanticCatalog({ key, provider, providerKind, dataLanguage: 'all', notes: notes || undefined, language: seed.language || 'vi' }));
      if (out && out.draft && out.draft.unchanged) set({ same: ['catalog'] });
      return out;
    }
    const failed = []; const same = [];
    for (const type of parts) {
      if (run.cancelled) return null;
      set({ part: type, text: PHASE_TEXT.preparing });
      try {
        const out = await unwrap(api.industry.generateBranch({ ...base, type, notes: notes || seed.notes || undefined, language: seed.language || 'vi', market: seed.market || undefined, persist: true, activate: false }));
        if (out && out.unchanged) same.push(type);
      } catch (e) {
        failed.push({ type, message: String((e && e.message) || e) });
        if (parts.length === 1) throw e;
      }
    }
    if (failed.length === parts.length) throw new Error(failed[0].message);
    if (same.length) set({ same });
    if (failed.length) set({ failed });
    return { failed };
  };

  return {
    current: () => run,
    subscribe: (f) => { subs.add(f); return () => subs.delete(f); },
    start: (req) => exec(req, work),
    clear: () => { if (run && run.status !== 'running') { run = null; subs.forEach((f) => f(null)); } },
    /** Stops the analysis: the parts already saved stay as proposals. */
    cancel: async () => {
      if (!run || run.status !== 'running') return;
      set({ cancelled: true, text: 'Đang dừng' });
      const info = await unwrap(api.industry.cancelInit()).catch(() => null);
      const id = run.conversationId || (info && info.conversationId);
      if (id) await unwrap(api.cancel(id)).catch(() => null);
    },
  };
}
