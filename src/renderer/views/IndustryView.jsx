import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api, unwrap } from '../api';

const CORE_GROUPS = [
  'identity', 'industry_taxonomy', 'business', 'audiences', 'offerings', 'customer_needs',
  'demand_drivers', 'purchase_behavior', 'seasonality', 'market_context', 'trend_sensitivity',
  'content_universe', 'search_behavior', 'content_boundaries',
];

const BRANCH_STATUS_LABEL = {
  not_generated: 'Chưa Generate',
  generating: 'Đang Generate',
  awaiting_review: 'Chờ Review',
  active: 'Active',
  needs_update: 'Cần cập nhật',
  error: 'Lỗi',
};

const PHASE_LABEL = {
  preparing: 'Preparing context',
  compiling_prompt: 'Compiling legacy prompt',
  connecting_provider: 'Connecting Provider',
  agent_running: 'Agent running',
  receiving_output: 'Receiving output',
  validating_schema: 'Validating schema',
  persisting: 'Persisting draft',
  init_preparing: 'Preparing / binding sites',
  init_seed: 'Preparing seed (language/market/notes)',
  init_core: 'Generating Core',
  generating: 'Generating branch',
  running: 'Agent running',
  saving: 'Saving',
  awaiting_core_review: 'Completed — awaiting Core review',
  awaiting_aux_review: 'Completed — awaiting branch review',
  aux_partial: 'Partial failure — retry remaining branches',
  branch_done: 'Branch draft saved',
  branch_skipped: 'Branch already active — skipped',
  branch_error: 'Branch error',
  interrupted: 'Interrupted — resume/retry (no auto regenerate)',
  cancelled: 'Cancelled',
  done: 'Completed',
  error: 'Failed',
};

function elapsedLabel(startedAt) {
  if (!startedAt) return null;
  const ms = Date.now() - new Date(startedAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return m > 0 ? `${m}m ${rem}s` : `${rem}s`;
}

function renderValue(v, depth = 0) {
  if (v == null || v === '') return <span className="muted">—</span>;
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return <span>{String(v)}</span>;
  if (Array.isArray(v)) {
    if (v.length === 0) return <span className="muted">[]</span>;
    if (v.every((x) => typeof x !== 'object' || x == null)) {
      return <ul className="small">{v.map((x, i) => <li key={i}>{String(x)}</li>)}</ul>;
    }
    return (
      <div className="stack small">
        {v.map((item, i) => (
          <div key={i} className="card small">{renderValue(item, depth + 1)}</div>
        ))}
      </div>
    );
  }
  if (typeof v === 'object') {
    const entries = Object.entries(v);
    if (entries.length === 0) return <span className="muted">{'{}'}</span>;
    return (
      <div className="stack small">
        {entries.map(([k, val]) => (
          <div key={k}>
            <b className="small">{k}</b>
            <div className="muted" style={{ marginLeft: depth > 0 ? 8 : 0 }}>{renderValue(val, depth + 1)}</div>
          </div>
        ))}
      </div>
    );
  }
  return <span>{String(v)}</span>;
}

function StatusPill({ status }) {
  const s = status || 'not_generated';
  const cls = s === 'active' ? 'pill-ok'
    : s === 'awaiting_review' ? 'pill-partial'
      : s === 'needs_update' || s === 'error' ? 'pill-error'
        : 'pill';
  return <span className={`pill ${cls}`}>{BRANCH_STATUS_LABEL[s] || s}</span>;
}

function CoreBranchView({ branch }) {
  const activeId = branch && branch.active_id;
  const revs = (branch && branch.revisions) || [];
  const active = revs.find((r) => r.id === activeId) || revs[0];
  if (!active) return <div className="banner small">Chưa Generate Core.</div>;
  const ctx = active.context || {};
  const groups = (branch && branch.core_groups) || CORE_GROUPS;
  return (
    <div className="card stack" data-branch="core">
      <div className="row">
        <b>Core</b>
        <StatusPill status={branch.status} />
        <span className="muted">rev #{active.id}{active.is_active ? '' : ' (draft)'}</span>
        {active.expiry_status && <span className="muted">{active.expiry_status}</span>}
        <span className="muted">{revs.length} revision(s)</span>
      </div>
      {groups.filter((g) => g !== 'schema_version').map((g) => (
        <details key={g} open>
          <summary><b>{g}</b></summary>
          <div className="stack small" style={{ marginTop: 6 }}>{renderValue(ctx[g])}</div>
        </details>
      ))}
      <details>
        <summary className="muted small">Revision list</summary>
        <ul className="small">
          {revs.map((r) => (
            <li key={r.id}>#{r.id} {r.is_active ? '(active)' : '(draft)'} · {r.updated_at || '—'} · {r.expiry_status || ''}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}

function DiscoveryBreakoutView({ title, type, branch }) {
  const activeId = branch && branch.active_id;
  const revs = (branch && branch.revisions) || [];
  const active = revs.find((r) => r.id === activeId) || revs[0];
  if (!active) return <div className="banner small">Chưa Generate {title}.</div>;
  const items = Array.isArray(active.context?.items) ? active.context.items : [];
  return (
    <div className="card stack" data-branch={type}>
      <div className="row">
        <b>{title}</b>
        <StatusPill status={branch.status} />
        <span className="muted">rev #{active.id}{active.is_active ? '' : ' (draft)'}</span>
        {branch.source_core_id && <span className="muted">source Core #{branch.source_core_id}</span>}
        {active.stale && <span className="pill pill-error">Core đã đổi — cần xem xét</span>}
      </div>
      {items.length === 0 ? <div className="muted">Không có item.</div> : items.map((item, i) => (
        <div key={item.id || i} className="card small stack">
          <div><b>{item.topic || '—'}</b> <span className="muted">{item.id || ''}</span></div>
          {type === 'discovery' ? (
            <>
              <div className="small"><b>Attention</b>: {item.attention_reason || '—'}</div>
              <div className="small"><b>Keywords</b>: {(item.keywords || []).join(' · ') || '—'}</div>
              <div className="small"><b>Query examples</b>: {renderValue(item.query_examples || item.example_queries || [])}</div>
              <div className="small"><b>Bridge → Core</b>: {renderValue(item.bridge)}</div>
            </>
          ) : (
            <>
              <div className="small"><b>Attention angle</b>: {item.attention_angle || '—'}</div>
              <div className="small"><b>Keywords</b>: {(item.keywords || []).join(' · ') || '—'}</div>
              <div className="small"><b>Possible bridges</b>: {renderValue(item.possible_bridges)}</div>
              <div className="muted small">Breakout = góc mở rộng có cầu nối về Core — không phải danh sách bài ngoài ngành cần loại.</div>
            </>
          )}
        </div>
      ))}
    </div>
  );
}

function MatchBranchView({ branch, matchResearch }) {
  const activeId = branch && branch.active_id;
  const revs = (branch && branch.revisions) || [];
  const active = revs.find((r) => r.id === activeId) || revs[0];
  if (!active) return <div className="banner small">Chưa Generate Match.</div>;
  const groups = (matchResearch && matchResearch.groups) || {};
  const secondary = (matchResearch && matchResearch.secondary) || {};
  const groupKeys = Object.keys(groups);
  const secondaryKeys = Object.keys(secondary);
  return (
    <div className="card stack" data-branch="match">
      <div className="row">
        <b>Match & Research</b>
        <StatusPill status={branch.status} />
        <span className="muted">rev #{active.id}{active.is_active ? '' : ' (draft)'}</span>
        {branch.source_core_id && <span className="muted">source Core #{branch.source_core_id}</span>}
        {active.stale && <span className="pill pill-error">Core đã đổi — cần xem xét</span>}
      </div>
      {groupKeys.length === 0 && secondaryKeys.length === 0 ? (
        <div className="muted">Chưa có presentation Match Research.</div>
      ) : (
        <>
          {groupKeys.map((g) => (
            <details key={g} open>
              <summary><b>{g}</b> · {(groups[g] || []).length}</summary>
              <ul className="small">
                {(groups[g] || []).map((row, i) => (
                  <li key={i}>
                    <b>{row.canonical}</b>
                    {(row.aliases || []).length > 0 && <span className="muted"> · alias: {row.aliases.join(', ')}</span>}
                    {row.match_mode && <span className="muted"> · {row.match_mode}</span>}
                  </li>
                ))}
              </ul>
            </details>
          ))}
          {secondaryKeys.map((g) => (
            <details key={g} open={g === 'ambiguities'}>
              <summary><b>{g}</b> · {(secondary[g] || []).length}</summary>
              <ul className="small">
                {(secondary[g] || []).map((row, i) => (
                  <li key={i}>
                    <b>{row.canonical}</b>
                    {(row.aliases || []).length > 0 && <span className="muted"> · alias: {row.aliases.join(', ')}</span>}
                    {(row.do_not_confuse_with || []).length > 0 && (
                      <span className="muted"> · không nhầm với: {row.do_not_confuse_with.join(', ')}</span>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </>
      )}
    </div>
  );
}

export function IndustryView({ siteId, dataLanguage, provider, providers = [], siteLabel, resourceCount = 0, onGo, onLifecycleChanged }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [overview, setOverview] = useState(null);
  const [proposal, setProposal] = useState(null);
  const [workspaceKey, setWorkspaceKey] = useState('');
  const [workspace, setWorkspace] = useState(null);
  const [siteStep0, setSiteStep0] = useState(null);
  const [pendingInit, setPendingInit] = useState(null);
  const [genType, setGenType] = useState('core');
  const [managerNotes, setManagerNotes] = useState('');
  const [phase, setPhase] = useState(null);
  const [phaseMsg, setPhaseMsg] = useState('');
  const [taskConvId, setTaskConvId] = useState(null);
  const [activeBranch, setActiveBranch] = useState(null);
  const [runner, setRunner] = useState(null);
  const [activity, setActivity] = useState([]);
  const [tick, setTick] = useState(0);

  const providerKind = useMemo(() => {
    const p = (providers || []).find((x) => x.id === provider);
    return (p && p.kind) || 'acp';
  }, [providers, provider]);

  const runnerLive = !!(runner && (runner.live || runner.status === 'running'));

  const act = useCallback(async (fn) => {
    setBusy(true); setErr(null);
    try {
      return await fn();
    } catch (e) {
      setErr(e.message || String(e));
      throw e;
    } finally {
      setBusy(false);
    }
  }, []);

  const applyRunner = useCallback((r) => {
    if (!r) return;
    setRunner(r);
    setPhase(r.phase || null);
    setPhaseMsg(r.message || PHASE_LABEL[r.phase] || '');
    if (r.branch) setActiveBranch(r.branch);
    if (r.conversationId) setTaskConvId(r.conversationId);
    if (Array.isArray(r.activity)) setActivity(r.activity);
    if (r.key) setWorkspaceKey(r.key);
    if (r.notes && !managerNotes) setManagerNotes(r.notes);
  }, [managerNotes]);

  const refreshWorkspace = useCallback(async (key) => {
    if (!key) { setWorkspace(null); return; }
    const ws = await unwrap(api.industry.workspace(key));
    setWorkspace(ws);
    if (ws && ws.name) {
      setPendingInit((prev) => (prev && prev.key === key ? { ...prev, name: ws.name, site_ids: ws.membership_site_ids || prev.site_ids } : prev));
    }
    return ws;
  }, []);

  const load = useCallback(async () => {
    setBusy(true); setErr(null);
    try {
      const [ov, gp, run] = await Promise.all([
        unwrap(api.industry.overview()),
        unwrap(api.industry.groupProposal()).catch(() => ({ latest: null })),
        unwrap(api.industry.runner()).catch(() => null),
      ]);
      setOverview(ov);
      const latest = gp && gp.latest ? gp.latest : null;
      setProposal(latest);
      if (run) applyRunner(run);

      // Hydrate pending create from confirmed Auto Group (name/key/sites) — survives menu switch.
      const pendingList = (latest && latest.status === 'confirmed' && latest.proposal && latest.proposal.apply && latest.proposal.apply.pending_create)
        || [];
      const firstPending = Array.isArray(pendingList) && pendingList[0] ? pendingList[0] : null;
      if (firstPending && firstPending.key) {
        setPendingInit(firstPending);
        if (!(run && run.key)) setWorkspaceKey(firstPending.key);
      }

      let keyForHydrate = (run && run.key) || (firstPending && firstPending.key) || workspaceKey || null;
      let nameForHydrate = (run && run.name) || (firstPending && firstPending.name) || null;
      if (siteId) {
        const st = await unwrap(api.industry.siteStatus(siteId));
        setSiteStep0(st);
        if (st.industry_context_key) {
          setWorkspaceKey(st.industry_context_key);
          keyForHydrate = keyForHydrate || st.industry_context_key;
        }
      } else {
        setSiteStep0(null);
      }

      const hydrated = await unwrap(api.industry.hydrate({
        provider,
        dataLanguage: dataLanguage || 'all',
        key: keyForHydrate || undefined,
        name: nameForHydrate || undefined,
      })).catch(() => null);
      if (hydrated && hydrated.runner) applyRunner(hydrated.runner);
      if (hydrated && hydrated.recovered && hydrated.recovered.key) {
        setWorkspaceKey(hydrated.recovered.key);
        await refreshWorkspace(hydrated.recovered.key);
      } else if (keyForHydrate) {
        await refreshWorkspace(keyForHydrate).catch(() => null);
      }
      if (hydrated && hydrated.recoverError) setErr(`Recover: ${hydrated.recoverError}`);
    } catch (e) {
      setErr(e.message || String(e));
    } finally {
      setBusy(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: reload on site/provider/lang, not workspaceKey
  }, [siteId, provider, dataLanguage, applyRunner, refreshWorkspace]);

  useEffect(() => { load(); }, [load]);

  // Keep elapsed clock updating while runner is live (no fake %).
  useEffect(() => {
    if (!runnerLive) return undefined;
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [runnerLive]);

  useEffect(() => api.onEvent((ev) => {
    if (ev.type === 'task.started' && String(ev.kind || '').startsWith('industry.')) {
      setTaskConvId(ev.conversationId || null);
    }
    if (ev.type === 'task.finished' && String(ev.kind || '').startsWith('industry.')) {
      // Keep conversation id for log/recover; clear only when progress says terminal.
    }
    if (ev.type === 'turn.phase' || ev.type === 'message.delta' || ev.type === 'turn.notice') {
      const msg = ev.phase || (ev.notice && ev.notice.text) || (ev.text ? `Agent output +${String(ev.text).length} chars` : null);
      if (msg) setActivity((prev) => [...prev.slice(-39), { at: new Date().toISOString(), message: String(msg).slice(0, 200), phase: ev.phase || ev.type }]);
    }
    if (ev.type !== 'industry.progress') return;
    setPhase(ev.phase || null);
    setPhaseMsg(ev.message || PHASE_LABEL[ev.phase] || '');
    if (ev.branch) setActiveBranch(ev.branch);
    if (ev.checkpoint) applyRunner(ev.checkpoint);
    if (Array.isArray(ev.activity)) setActivity(ev.activity);
    if (ev.conversationId) setTaskConvId(ev.conversationId);
    if (ev.phase === 'awaiting_core_review' || ev.phase === 'awaiting_aux_review' || ev.phase === 'aux_partial' || ev.phase === 'done') {
      if (ev.key) setWorkspaceKey(ev.key);
      load().then(() => {
        if (ev.key) refreshWorkspace(ev.key);
        if (onLifecycleChanged) onLifecycleChanged();
      });
    }
  }), [load, onLifecycleChanged, refreshWorkspace, applyRunner]);

  const runAutoGroup = async () => {
    if (busy) return;
    if (!provider) {
      setErr('Chưa chọn AI Provider khả dụng. Chọn Provider trên thanh công cụ / Settings trước.');
      return;
    }
    setPhase('preparing');
    setPhaseMsg(PHASE_LABEL.preparing);
    setErr(null);
    try {
      await act(() => unwrap(api.industry.proposeAutoGroup({ dataLanguage: dataLanguage || 'all', provider })));
      setPhase('done');
      setPhaseMsg('Đã lưu đề xuất nhóm.');
      await load();
      if (onLifecycleChanged) onLifecycleChanged();
    } catch (e) {
      setPhase('error');
      setPhaseMsg(e.message || String(e));
    }
  };

  const confirmProposal = async () => {
    if (!proposal || proposal.status !== 'draft') return;
    const result = await act(() => unwrap(api.industry.confirmGroupProposal(proposal.proposal_id)));
    await load();
    const pending = (result && result.pending_create) || [];
    const bound = (result && result.bound) || [];
    const firstPending = pending[0];
    const firstBoundKey = bound[0] && bound[0].key;
    if (firstPending) {
      setPendingInit(firstPending);
      setWorkspaceKey(firstPending.key || '');
      setPhase('awaiting_core_review');
      setPhaseMsg(`Nhóm đã xác nhận. Mở Industry Workspace [${firstPending.name || firstPending.key}] — Khởi tạo Industry Context.`);
    } else if (firstBoundKey) {
      setPendingInit(null);
      setWorkspaceKey(firstBoundKey);
      setPhaseMsg(`Đã bind vào Industry [${firstBoundKey}]. Review / bổ sung Context nếu cần.`);
    }
    if (onLifecycleChanged) onLifecycleChanged();
  };

  const runInitialize = async (target = pendingInit) => {
    if (runnerLive || busy) {
      setErr('Industry task đang chạy — không tạo duplicate.');
      return;
    }
    if (!provider) {
      setErr('Chưa chọn AI Provider khả dụng.');
      return;
    }
    const key = (target && target.key) || workspaceKey || (runner && runner.key);
    const name = (target && target.name) || workspace?.name || (runner && runner.name) || key;
    const siteIds = (target && target.site_ids) || workspace?.membership_site_ids || (runner && runner.siteIds) || [];
    if (!key) {
      setErr('Thiếu industry key để khởi tạo.');
      return;
    }
    setPhase('init_preparing');
    setPhaseMsg(PHASE_LABEL.init_preparing);
    try {
      const out = await act(() => unwrap(api.industry.initializeIndustry({
        key,
        name,
        siteIds,
        provider,
        providerKind,
        dataLanguage: dataLanguage || 'all',
        notes: managerNotes.trim() || undefined,
        scopeNotes: target && target.scope_notes ? target.scope_notes : undefined,
      })));
      if (out && out.key) setWorkspaceKey(out.key);
      setPhase('awaiting_core_review');
      setPhaseMsg(PHASE_LABEL.awaiting_core_review);
      await load();
      await refreshWorkspace(out.key || key);
    } catch (e) {
      setPhase('error');
      setPhaseMsg(e.message || String(e));
      const run = await unwrap(api.industry.runner()).catch(() => null);
      if (run) applyRunner(run);
    }
  };

  const runAuxiliaries = async (types = null) => {
    if (runnerLive || busy) {
      setErr('Industry task đang chạy — không tạo duplicate.');
      return;
    }
    if (!provider || !workspaceKey) return;
    setPhase('generating');
    setPhaseMsg('Đang Generate Discovery / Breakout / Match…');
    try {
      await act(() => unwrap(api.industry.generateAuxiliaries({
        key: workspaceKey,
        name: workspace?.name || pendingInit?.name || workspaceKey,
        provider,
        providerKind,
        dataLanguage: dataLanguage || 'all',
        notes: managerNotes.trim() || undefined,
        types: types || undefined,
      })));
      await refreshWorkspace(workspaceKey);
      await load();
    } catch (e) {
      setPhase('error');
      setPhaseMsg(e.message || String(e));
    }
  };

  const recoverDraft = async () => {
    const key = workspaceKey || pendingInit?.key || runner?.key;
    const name = (displayName !== '—' ? displayName : null) || workspace?.name || pendingInit?.name || runner?.name || key;
    if (!key) {
      setErr('Recover: thiếu industry key (pending Auto Group / workspace).');
      setPhase('error');
      setPhaseMsg('Thiếu industry key');
      return;
    }
    if (!provider) {
      setErr('Recover: chưa chọn Provider (cần để đọc Global Task conversation).');
      setPhase('error');
      setPhaseMsg('Thiếu Provider');
      return;
    }
    if (runnerLive) {
      setErr('Recover: Industry task đang chạy — đợi xong hoặc Hủy trước.');
      return;
    }
    setPhase('receiving_output');
    setPhaseMsg('Đang Recover persist từ conversation…');
    setErr(null);
    try {
      const out = await act(() => unwrap(api.industry.recoverPersist({
        key,
        name,
        provider,
        dataLanguage: dataLanguage || 'all',
        type: 'core',
        conversationId: taskConvId || runner?.lastConversationId || runner?.conversationId || undefined,
      })));
      setPhase('awaiting_core_review');
      setPhaseMsg(`Recover OK — Core draft #${out?.revision_id || '?'} (chưa Activate)`);
      if (out && out.key) setWorkspaceKey(out.key);
      const run = await unwrap(api.industry.runner()).catch(() => null);
      if (run) applyRunner(run);
      await load();
      await refreshWorkspace(out?.key || key);
    } catch (e) {
      setPhase('error');
      setPhaseMsg(e.message || String(e));
      setErr(`Recover thất bại: ${e.message || String(e)}`);
      const run = await unwrap(api.industry.runner()).catch(() => null);
      if (run) applyRunner(run);
    }
  };

  const activateLatestDraft = async (type) => {
    const branch = workspace?.branches?.[type];
    if (!branch) return;
    const draft = (branch.revisions || []).find((r) => !r.is_active) || null;
    // Prefer newest inactive; revisions usually newest-first.
    const target = draft || (branch.revisions || []).find((r) => r.id !== branch.active_id);
    if (!target || target.is_active) {
      setErr(`Không có draft ${type} để Activate.`);
      return;
    }
    await act(() => unwrap(api.industry.activate(target.id)));
    await refreshWorkspace(workspaceKey);
    await load();
    if (onLifecycleChanged) onLifecycleChanged();
  };

  const regenerateBranch = async (type) => {
    if (!provider || !workspaceKey) return;
    const seed = workspace?.generation_seed || {};
    await act(() => unwrap(api.industry.generateBranch({
      type,
      name: workspace?.name || workspaceKey,
      key: workspaceKey,
      language: seed.language || 'vi',
      market: seed.market || undefined,
      notes: managerNotes.trim() || seed.notes || undefined,
      provider,
      providerKind,
      dataLanguage: dataLanguage || 'all',
      persist: true,
      activate: false,
    })));
    await refreshWorkspace(workspaceKey);
  };

  const siteTotal = overview?.site_count ?? resourceCount;
  const unbound = overview?.unbound_count ?? 0;
  const bound = overview?.bound_count ?? Math.max(0, siteTotal - unbound);
  const ready = overview?.step0_ready_count ?? 0;
  const boundUnconfirmed = overview?.bound_unconfirmed_count ?? 0;
  const missingCore = overview?.bound_missing_core_count ?? 0;
  const completeness = workspace?.completeness || siteStep0?.completeness;
  const coreActive = !!(workspace?.branches?.core?.active_id);
  const displayName = (pendingInit && pendingInit.name)
    || (workspace && workspace.name)
    || (runner && runner.name)
    || (workspace && workspace.generation_seed && workspace.generation_seed.name)
    || '—';
  const displayKey = workspaceKey || (pendingInit && pendingInit.key) || (runner && runner.key) || '—';
  const elapsed = elapsedLabel((runner && runner.startedAt) || null);
  void tick;

  return (
    <div className="stack" data-view="industry" data-global="1">
      <div className="row">
        <h2>Industry Context</h2>
        <span className="muted">Bước 0 · Global · {siteTotal} website trong phạm vi</span>
        <button disabled={busy} onClick={load}>Làm mới</button>
        {onGo && <button onClick={() => onGo('foundation')} disabled={!siteStep0?.ready}>Keyword Foundation →</button>}
      </div>
      {err && <div className="banner error">{err}</div>}

      <div className="card stack" data-fnd="industry-overview">
        <b>Overview</b>
        <div className="row small">
          <span className="pill">Effective scope {siteTotal}</span>
          <span className="pill pill-partial">Unbound {unbound}</span>
          <span className="pill">Bound {bound}</span>
          <span className={`pill ${ready ? 'pill-ok' : 'pill-partial'}`}>Step 0 ready {ready}</span>
          {boundUnconfirmed > 0 && <span className="pill pill-partial">Bound chưa confirm {boundUnconfirmed}</span>}
          {missingCore > 0 && <span className="pill pill-error">Key thiếu Core {missingCore}</span>}
        </div>
        <div className="muted small">
          Step 0 Ready = Manager confirm + Core + Discovery + Breakout + Match active.
          Industry Context dùng chung cho mọi website trong nhóm đã xác nhận — không Generate lại từng site.
        </div>
        {overview?.primary_domain && (
          <div className="muted small" data-fnd="primary-domain">
            Main Domain:{' '}
            {overview.primary_domain.status === 'configured' && overview.primary_domain.primary_domain
              ? <><b>{overview.primary_domain.primary_domain}</b> · site:{overview.primary_domain.primary_site_id}</>
              : overview.primary_domain.status === 'not_configured'
                ? <span className="pill pill-partial">Chưa cấu hình trên Domain List</span>
                : overview.primary_domain.status === 'out_of_scope'
                  ? <span className="pill pill-partial">Ngoài phạm vi Agent hiện tại</span>
                  : <span className="pill pill-partial">Không khả dụng</span>}
          </div>
        )}
        <div className="stack">
          {(overview?.industries || []).map((ind) => (
            <button key={ind.key} className="card small left" disabled={busy} onClick={() => { setWorkspaceKey(ind.key); setPendingInit(null); }} data-industry={ind.key}>
              <div><b>{ind.name}</b> · <code>{ind.key}</code></div>
              <div className="muted">
                {(ind.sites || []).length} website ·
                Core {ind.types?.core?.has_active ? '✓' : '—'} ·
                Discovery {ind.types?.discovery?.has_active ? '✓' : '—'} ·
                Breakout {ind.types?.breakout?.has_active ? '✓' : '—'} ·
                Match {ind.types?.match?.has_active ? '✓' : '—'}
              </div>
              <div className="stack small">
                {(ind.sites || []).map((s) => (
                  <div key={s.site_id} className="muted small">
                    {s.domain || `site:${s.site_id}`}
                    {s.is_primary_domain ? ' — Main Domain' : ' — Website hỗ trợ'}
                    {' · Step0 '}
                    {s.step0?.ready ? 'ready' : (s.step0?.state || '—')}
                  </div>
                ))}
              </div>
            </button>
          ))}
          {(overview?.unbound_sites || []).map((s) => (
            <div key={`u-${s.site_id}`} className="muted small">Chưa bind: {s.domain || `site:${s.site_id}`}{s.is_primary_domain ? ' — Main Domain' : ''} · site:{s.site_id}</div>
          ))}
          {(overview?.bound_unconfirmed_sites || []).map((s) => (
            <div key={`b-${s.site_id}`} className="muted small">Đã bind, chưa Step 0: {s.domain || `site:${s.site_id}`} · <code>{s.industry_context_key}</code></div>
          ))}
          {(overview?.bound_missing_core_sites || []).map((s) => (
            <div key={`m-${s.site_id}`} className="banner warn small">Key cũ / thiếu Core active: {s.domain || `site:${s.site_id}`} · <code>{s.industry_context_key}</code></div>
          ))}
        </div>
      </div>

      <div className="card stack" data-fnd="auto-group">
        <b>Auto Group</b>
        <div className="muted small">Đã nghiệm thu PASS — chỉ chạy lại khi Owner yêu cầu. Không phụ thuộc Growth Ready.</div>
        <div className="row">
          <button className="primary" disabled={busy || phase === 'running' || phase === 'preparing' || phase === 'saving'} onClick={runAutoGroup} data-act="auto-group">
            {busy && (phase === 'preparing' || phase === 'running' || phase === 'saving') ? 'Đang chạy…' : 'Agent phân nhóm website'}
          </button>
          <button disabled={!taskConvId || !(phase === 'running' || phase === 'preparing')} onClick={() => taskConvId && unwrap(api.cancel(taskConvId)).catch((e) => setErr(e.message || String(e)))} data-act="auto-group-cancel">Hủy</button>
          <button disabled={busy || !(proposal && proposal.status === 'draft')} onClick={confirmProposal}>Xác nhận nhóm đề xuất</button>
        </div>
        {phase && (
          <div className={`banner ${phase === 'error' ? 'error' : phase === 'done' || phase === 'awaiting_core_review' || phase === 'awaiting_aux_review' ? 'ok' : 'warn'} small`} data-phase={phase}>
            <b>{PHASE_LABEL[phase] || phase}</b> {phaseMsg}
            {provider && phase !== 'done' && phase !== 'error' && <span className="muted"> · Provider: {provider} ({providerKind})</span>}
            {activeBranch && <span className="muted"> · branch: {activeBranch}</span>}
          </div>
        )}
        {!provider && <div className="banner warn small">Chưa có Provider khả dụng — chọn Native/API Provider trước.</div>}
        {proposal && (
          <div className="stack small">
            <div>Proposal #{proposal.proposal_id} · <span className={`pill ${proposal.status === 'confirmed' ? 'pill-ok' : 'pill-partial'}`}>{proposal.status}</span></div>
            {(proposal.proposal?.groups || []).map((g, i) => (
              <div key={i} className="card small">
                <div><b>{g.name}</b> · key <code>{g.key}</code> · {g.key_action}</div>
                <div className="stack small">
                  {(g.site_ids || []).map((sid) => {
                    const meta = (overview?.primary_domain?.sites || []).find((s) => s.site_id === sid)
                      || (overview?.industries || []).flatMap((ind) => ind.sites || []).find((s) => s.site_id === sid)
                      || (overview?.unbound_sites || []).find((s) => s.site_id === sid)
                      || (overview?.bound_unconfirmed_sites || []).find((s) => s.site_id === sid)
                      || (overview?.bound_missing_core_sites || []).find((s) => s.site_id === sid)
                      || (overview?.step0_ready_sites || []).find((s) => s.site_id === sid);
                    const domain = meta?.domain || `site:${sid}`;
                    const main = !!(meta?.is_primary_domain || meta?.role === 'main');
                    return <div key={sid} className="muted">{domain}{main ? ' — Main Domain' : ' — Website hỗ trợ'}</div>;
                  })}
                </div>
                <div className="muted">{(g.reasons || []).join(' · ')}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      {(pendingInit || workspaceKey || runner) && (
        <div className="card stack" data-fnd="industry-init">
          <b>Khởi tạo Industry Context</b>
          <div className="muted small">
            Agent chuẩn bị seed từ Official Site Context → Generate Core (Prompt System cũ) → Manager review/activate →
            Generate Discovery / Breakout / Match. Không tự activate. Không nhập lại key/name nếu đã có từ Auto Group.
            Chuyển menu không làm mất task — trạng thái lấy từ runner/SQLite.
          </div>
          <div className="row small">
            <span>Key: <code>{displayKey}</code></span>
            <span>Name: <b>{displayName}</b></span>
            {completeness && (
              <span className="muted">
                Completeness: C{completeness.core ? '✓' : '·'} D{completeness.discovery ? '✓' : '·'} B{completeness.breakout ? '✓' : '·'} M{completeness.match ? '✓' : '·'}
              </span>
            )}
          </div>
          {(workspace?.generation_seed || runner?.seed) && (
            <div className="muted small">
              Seed · language: {(workspace?.generation_seed || runner?.seed)?.language || '—'} · market: {(workspace?.generation_seed || runner?.seed)?.market || 'chưa có (không bịa)'} ·
              notes: {String((workspace?.generation_seed || runner?.seed)?.notes || runner?.notes || '').slice(0, 180)}…
            </div>
          )}

          <div className={`banner ${phase === 'error' ? 'error' : runnerLive ? 'warn' : phase === 'awaiting_core_review' || phase === 'done' ? 'ok' : 'warn'} small`} data-fnd="industry-exec">
            <div className="row">
              <b>{PHASE_LABEL[phase] || phase || (runnerLive ? 'Running' : 'Idle')}</b>
              {phaseMsg && <span>{phaseMsg}</span>}
            </div>
            <div className="muted small">
              Provider: {(runner && runner.provider) || provider || '—'} ({providerKind})
              {elapsed ? ` · elapsed ${elapsed}` : ''}
              {activeBranch ? ` · branch ${activeBranch}` : ''}
              {(taskConvId || (runner && runner.conversationId)) ? ` · conv ${(taskConvId || runner.conversationId).slice(0, 8)}…` : ''}
              {runner && runner.status ? ` · status ${runner.status}` : ''}
            </div>
            {activity.length > 0 && (
              <details open={runnerLive}>
                <summary className="small">Execution activity ({activity.length})</summary>
                <ul className="small">
                  {activity.slice(-12).map((a, i) => (
                    <li key={i}>{a.at ? new Date(a.at).toLocaleTimeString() : '—'} · {a.phase || ''} · {a.message}</li>
                  ))}
                </ul>
              </details>
            )}
          </div>

          <textarea
            value={managerNotes}
            onChange={(e) => setManagerNotes(e.target.value)}
            placeholder="Góp ý / notes cho Agent (ngôn ngữ tự nhiên) — cập nhật seed khi Generate lại"
            disabled={busy || runnerLive}
            rows={2}
            style={{ width: '100%' }}
          />
          <div className="row">
            <button className="primary" disabled={busy || runnerLive || !provider || !(pendingInit || workspaceKey)} onClick={() => runInitialize(pendingInit || { key: workspaceKey, name: displayName !== '—' ? displayName : workspace?.name, site_ids: workspace?.membership_site_ids || [] })}>
              {runnerLive ? 'Đang chạy…' : 'Khởi tạo Industry Context (Core draft)'}
            </button>
            <button disabled={busy || runnerLive || !provider || !coreActive} onClick={() => runAuxiliaries()}>
              Generate Discovery + Breakout + Match
            </button>
            <button disabled={busy || !(runnerLive || taskConvId || (runner && runner.conversationId))} onClick={() => {
              unwrap(api.industry.cancelInit()).then((info) => {
                const id = (info && info.conversationId) || taskConvId || (runner && runner.conversationId);
                if (id) return unwrap(api.cancel(id));
                return null;
              }).catch((e) => setErr(e.message || String(e)));
            }}>Hủy task đang chạy</button>
            <button disabled={busy || runnerLive || !provider || !(workspaceKey || pendingInit?.key)} onClick={recoverDraft}>
              Recover persist từ conversation
            </button>
          </div>
        </div>
      )}

      {siteId && (
        <div className="card stack small" data-fnd="step0-site">
          <b>Step 0 theo website: {siteLabel || `site:${siteId}`}</b>
          <div>Trạng thái: {siteStep0?.state || '…'} {siteStep0?.ready ? <span className="pill pill-ok">Sẵn sàng Step 1</span> : <span className="pill pill-partial">Chưa đủ</span>}</div>
          {siteStep0?.industry_context_key && <div>Key: <code>{siteStep0.industry_context_key}</code> · Core rev #{siteStep0.core_revision_id || '—'}</div>}
          {(siteStep0?.reasons || []).length > 0 && <div className="muted small">{siteStep0.reasons.join(', ')}</div>}
          <div className="row">
            <button
              className="primary"
              disabled={busy || !siteStep0 || siteStep0.ready || !siteStep0.industry_context_key || !siteStep0.completeness?.complete}
              onClick={() => act(() => unwrap(api.industry.confirmSite(siteId))).then(() => { load(); if (onLifecycleChanged) onLifecycleChanged(); })}
            >
              Xác nhận Industry cho website
            </button>
          </div>
        </div>
      )}

      {workspace && (
        <div className="stack" data-fnd="industry-workspace">
          <div className="row">
            <h3>{workspace.name} · <code>{workspace.key}</code></h3>
            <span className={`pill ${workspace.ready_for_step0_confirm ? 'pill-ok' : 'pill-partial'}`}>
              {workspace.ready_for_step0_confirm ? 'Đủ 4 nhánh active' : 'Chưa đủ nhánh'}
            </span>
          </div>

          <div className="card stack small">
            <b>Manager Review / Activate</b>
            <div className="row">
              <button disabled={busy || !(workspace.branches?.core?.revisions || []).some((r) => !r.is_active)} onClick={() => activateLatestDraft('core')}>Activate Core draft</button>
              <button disabled={busy || !coreActive || !(workspace.branches?.discovery?.revisions || []).some((r) => !r.is_active)} onClick={() => activateLatestDraft('discovery')}>Activate Discovery</button>
              <button disabled={busy || !coreActive || !(workspace.branches?.breakout?.revisions || []).some((r) => !r.is_active)} onClick={() => activateLatestDraft('breakout')}>Activate Breakout</button>
              <button disabled={busy || !coreActive || !(workspace.branches?.match?.revisions || []).some((r) => !r.is_active)} onClick={() => activateLatestDraft('match')}>Activate Match</button>
            </div>
            <div className="row">
              <select value={genType} onChange={(e) => setGenType(e.target.value)} disabled={busy}>
                <option value="core">Core</option>
                <option value="discovery">Discovery</option>
                <option value="breakout">Breakout</option>
                <option value="match">Match</option>
              </select>
              <button disabled={busy || !provider || (genType !== 'core' && !coreActive)} onClick={() => regenerateBranch(genType)}>
                Agent Generate lại {genType}
              </button>
            </div>
          </div>

          <CoreBranchView branch={{ ...workspace.branches?.core, core_groups: workspace.core_groups || CORE_GROUPS }} />
          <DiscoveryBreakoutView title="Discovery" type="discovery" branch={workspace.branches?.discovery} />
          <DiscoveryBreakoutView title="Breakout" type="breakout" branch={workspace.branches?.breakout} />
          <MatchBranchView branch={workspace.branches?.match} matchResearch={workspace.match_research} />
        </div>
      )}
    </div>
  );
}
