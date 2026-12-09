import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api, unwrap } from '../api';
import { SetupWizard, ManageWorkspace } from './industry/SetupWizard';
import {
  allBranchesActive,
  deriveWizardStep,
  nextStepId,
} from './industry/wizardSteps';

const PHASE_LABEL = {
  preparing: 'Đang chuẩn bị…',
  compiling_prompt: 'Đang biên dịch prompt…',
  connecting_provider: 'Đang kết nối Provider…',
  agent_running: 'Agent đang chạy…',
  receiving_output: 'Đang nhận kết quả…',
  validating_schema: 'Đang kiểm tra…',
  persisting: 'Đang lưu nháp…',
  init_preparing: 'Đang chuẩn bị nhóm…',
  init_seed: 'Đang chuẩn bị ngữ cảnh…',
  init_core: 'Đang tạo Core…',
  generating: 'Đang tạo kiến thức…',
  running: 'Agent đang chạy…',
  saving: 'Đang lưu…',
  awaiting_core_review: 'Xong — chờ xác nhận Core',
  awaiting_aux_review: 'Xong — chờ xác nhận các bước tiếp',
  aux_partial: 'Một phần lỗi — có thể thử lại bước còn thiếu',
  branch_done: 'Đã lưu nháp',
  branch_skipped: 'Đã có sẵn — bỏ qua',
  branch_error: 'Lỗi bước',
  interrupted: 'Bị gián đoạn — có thể tiếp tục',
  cancelled: 'Đã hủy',
  done: 'Hoàn tất',
  error: 'Thất bại',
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

export function IndustryView({ siteId, dataLanguage, provider, providers = [], siteLabel, resourceCount = 0, onGo, onLifecycleChanged }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [overview, setOverview] = useState(null);
  const [proposal, setProposal] = useState(null);
  const [workspaceKey, setWorkspaceKey] = useState('');
  const [workspace, setWorkspace] = useState(null);
  const [workspaceTab, setWorkspaceTab] = useState('core');
  const [wizardStep, setWizardStep] = useState(null);
  const [modeManage, setModeManage] = useState(false);
  const [siteStep0, setSiteStep0] = useState(null);
  const [pendingInit, setPendingInit] = useState(null);
  const [managerNotes, setManagerNotes] = useState('');
  const [phase, setPhase] = useState(null);
  const [phaseMsg, setPhaseMsg] = useState('');
  const [copyMsg, setCopyMsg] = useState(null);
  const [taskConvId, setTaskConvId] = useState(null);
  const [activeBranch, setActiveBranch] = useState(null);
  const [runner, setRunner] = useState(null);
  const [activity, setActivity] = useState([]);
  const [tick, setTick] = useState(0);
  const [auxKickKey, setAuxKickKey] = useState(null);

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
    if (!key) { setWorkspace(null); return null; }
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
      let ws = null;
      if (hydrated && hydrated.recovered && hydrated.recovered.key) {
        setWorkspaceKey(hydrated.recovered.key);
        ws = await refreshWorkspace(hydrated.recovered.key);
      } else if (keyForHydrate) {
        ws = await refreshWorkspace(keyForHydrate).catch(() => null);
      }
      if (hydrated && hydrated.recoverError) setErr(`Recover: ${hydrated.recoverError}`);

      const derived = deriveWizardStep({
        proposal: latest,
        pendingInit: firstPending,
        workspace: ws,
        workspaceKey: keyForHydrate,
      });
      setWizardStep((prev) => prev || derived);
      if (allBranchesActive(ws)) setModeManage((m) => m || true);
    } catch (e) {
      setErr(e.message || String(e));
    } finally {
      setBusy(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: reload on site/provider/lang
  }, [siteId, provider, dataLanguage, applyRunner, refreshWorkspace]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!runnerLive) return undefined;
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [runnerLive]);

  useEffect(() => api.onEvent((ev) => {
    if (ev.type === 'task.started' && String(ev.kind || '').startsWith('industry.')) {
      setTaskConvId(ev.conversationId || null);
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
      setErr('Chưa chọn AI Provider. Chọn Provider trên thanh công cụ trước.');
      return;
    }
    setPhase('preparing');
    setPhaseMsg(PHASE_LABEL.preparing);
    setErr(null);
    try {
      await act(() => unwrap(api.industry.proposeAutoGroup({ dataLanguage: dataLanguage || 'all', provider })));
      setPhase('done');
      setPhaseMsg('Đã có đề xuất nhóm.');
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
      setWizardStep('core');
      setPhaseMsg('Nhóm đã xác nhận — tiếp tục hiểu ngành nghề.');
    } else if (firstBoundKey) {
      setPendingInit(null);
      setWorkspaceKey(firstBoundKey);
      setWizardStep('core');
    }
    if (onLifecycleChanged) onLifecycleChanged();
  };

  const runInitialize = async (target = pendingInit) => {
    if (runnerLive || busy) {
      setErr('Đang có tác vụ Industry chạy — không tạo trùng.');
      return;
    }
    if (!provider) {
      setErr('Chưa chọn AI Provider.');
      return;
    }
    const key = (target && target.key) || workspaceKey || (runner && runner.key);
    const name = (target && target.name) || workspace?.name || (runner && runner.name) || key;
    const siteIds = (target && target.site_ids) || workspace?.membership_site_ids || (runner && runner.siteIds) || [];
    if (!key) {
      setErr('Thiếu nhóm ngành để khởi tạo.');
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
      setWizardStep('core');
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
      setErr('Đang có tác vụ Industry chạy — không tạo trùng.');
      return;
    }
    if (!provider || !workspaceKey) return;
    setPhase('generating');
    setPhaseMsg('Đang tạo Discovery / Breakout / Match…');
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

  const activateLatestDraft = async (type) => {
    const branch = workspace?.branches?.[type];
    if (!branch) return false;
    const draft = (branch.revisions || []).find((r) => !r.is_active) || null;
    const target = draft || (branch.revisions || []).find((r) => r.id !== branch.active_id);
    if (!target || target.is_active) {
      setErr(`Không có bản nháp ${type} để xác nhận.`);
      return false;
    }
    await act(() => unwrap(api.industry.activate(target.id)));
    const ws = await refreshWorkspace(workspaceKey);
    await load();
    if (onLifecycleChanged) onLifecycleChanged();
    return ws;
  };

  const activateAndNext = async (type) => {
    const ws = await activateLatestDraft(type);
    if (ws === false) return;
    if (type === 'core') {
      const missing = ['discovery', 'breakout', 'match'].filter((t) => !ws?.branches?.[t]?.active_id && !(ws?.branches?.[t]?.revisions || []).length);
      if (missing.length && auxKickKey !== workspaceKey) {
        setAuxKickKey(workspaceKey);
        // Fire-and-forget pipeline — wizard stays on next step for review
        runAuxiliaries().catch(() => {});
      }
    }
    setWizardStep(nextStepId(type));
    if (type === 'match' || allBranchesActive(ws)) {
      // stay on done; manage unlock available from done step
    }
  };

  const regenerateBranch = async (type) => {
    if (!provider || !workspaceKey) return;
    if (runnerLive || busy) {
      setErr('Đang có tác vụ chạy — không tạo trùng.');
      return;
    }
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

  const onGenerateStep = async (type) => {
    if (type === 'core') {
      await runInitialize(pendingInit || {
        key: workspaceKey,
        name: displayName !== '—' ? displayName : workspace?.name,
        site_ids: workspace?.membership_site_ids || [],
      });
      return;
    }
    // Prefer full aux pipeline once; single-branch only if others already exist
    const othersMissing = ['discovery', 'breakout', 'match'].filter((t) => !(workspace?.branches?.[t]?.revisions || []).length);
    if (othersMissing.length > 1) {
      await runAuxiliaries();
    } else {
      await regenerateBranch(type);
    }
  };

  const cancelRunning = () => {
    unwrap(api.industry.cancelInit()).then((info) => {
      const id = (info && info.conversationId) || taskConvId || (runner && runner.conversationId);
      if (id) return unwrap(api.cancel(id));
      return null;
    }).catch((e) => setErr(e.message || String(e)));
  };

  const confirmSite = () => act(() => unwrap(api.industry.confirmSite(siteId))).then(() => {
    load();
    if (onLifecycleChanged) onLifecycleChanged();
  });

  const completeness = workspace?.completeness || siteStep0?.completeness;
  const coreActive = !!(workspace?.branches?.core?.active_id);
  const displayName = (pendingInit && pendingInit.name)
    || (workspace && workspace.name)
    || (runner && runner.name)
    || (workspace && workspace.generation_seed && workspace.generation_seed.name)
    || '—';
  const elapsed = elapsedLabel((runner && runner.startedAt) || null);
  void tick;
  void resourceCount;

  const stepId = wizardStep || 'group';
  const showManage = modeManage && !!workspace && allBranchesActive(workspace);

  const onCopyFeedback = (kind, text) => {
    setCopyMsg({ kind, text });
    if (kind === 'error') setErr(text);
  };

  return (
    <div className="stack" data-view="industry" data-global="1">
      {err && <div className="banner error">{err}</div>}

      {showManage ? (
        <ManageWorkspace
          workspace={workspace}
          tab={workspaceTab}
          setTab={setWorkspaceTab}
          busy={busy}
          runnerLive={runnerLive}
          provider={provider}
          coreActive={coreActive}
          siteId={siteId}
          siteLabel={siteLabel}
          siteStep0={siteStep0}
          displayName={displayName}
          overview={overview}
          pendingInit={pendingInit}
          onActivate={activateLatestDraft}
          onRegenerate={regenerateBranch}
          onConfirmSite={confirmSite}
          onGo={onGo}
          onCopyFeedback={onCopyFeedback}
          onBackWizard={() => { setModeManage(false); setWizardStep('done'); }}
          copyMsg={copyMsg}
        />
      ) : (
        <SetupWizard
          stepId={stepId}
          setStepId={setWizardStep}
          setModeManage={setModeManage}
          overview={overview}
          proposal={proposal}
          pendingInit={pendingInit}
          workspace={workspace}
          workspaceMeta={{ key: workspace?.key || workspaceKey, name: displayName }}
          displayName={displayName}
          siteId={siteId}
          siteLabel={siteLabel}
          siteStep0={siteStep0}
          completeness={completeness}
          busy={busy}
          runnerLive={runnerLive}
          provider={provider}
          coreActive={coreActive}
          activeBranch={activeBranch}
          phase={phase}
          phaseMsg={phaseMsg}
          activity={activity}
          elapsed={elapsed}
          managerNotes={managerNotes}
          setManagerNotes={setManagerNotes}
          copyMsg={copyMsg}
          onAutoGroup={runAutoGroup}
          onConfirmProposal={confirmProposal}
          onGenerate={onGenerateStep}
          onActivateNext={activateAndNext}
          onRegenerate={regenerateBranch}
          onCancel={cancelRunning}
          onConfirmSite={confirmSite}
          onGo={onGo}
          onCopyFeedback={onCopyFeedback}
          onRefresh={load}
        />
      )}
    </div>
  );
}
