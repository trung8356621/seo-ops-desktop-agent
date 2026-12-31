import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, unwrap } from '../api';
import { SetupWizard, ManageWorkspace } from './industry/SetupWizard';
import { IndustryReport } from './industry/IndustryReport';
import { shouldShowReport } from './industry/industryReportModel';
import {
  allBranchesActive,
  deriveWizardStep,
  nextStepId,
} from './industry/wizardSteps';
import {
  beginAction,
  isStaleGeneration,
  keepWorkspace,
  nextRefreshGeneration,
  resolveStepAfterAction,
} from './industry/wizardLifecycle';
import {
  isExecutionActive,
  elapsedStartedAt,
  elapsedEndedAt,
} from './industry/executionLifecycle';

function mergeSkillCatalogIntoWorkspace(workspace, skillCatalog) {
  if (!skillCatalog || typeof skillCatalog !== 'object') return workspace || null;
  if (!workspace) {
    return { skill_catalog: skillCatalog };
  }
  return { ...workspace, skill_catalog: skillCatalog };
}

function skillCatalogFromSaveResult(saved) {
  const draft = saved && saved.draft ? saved.draft : null;
  // An unchanged result has no draft: the workspace is read again as it is.
  if (!draft || draft.unchanged) return null;
  return {
    available: true,
    active: null,
    draft,
    can_generate: true,
    can_generate_semantic: true,
    can_activate: draft.synthesis_mode === 'semantic' || saved.can_activate === true,
    confirmed: false,
    semantic_ready: false,
    status: 'semantic_draft',
    synthesis_mode_draft: draft.synthesis_mode || 'semantic',
    synthesis_mode_active: null,
  };
}

const PHASE_LABEL = {
  preparing: 'Đang chuẩn bị…',
  compiling_prompt: 'Đang biên dịch prompt…',
  connecting_provider: 'Đang kết nối Provider…',
  agent_running: 'Agent đang chạy…',
  receiving_output: 'Đang nhận kết quả…',
  validating_schema: 'Đang kiểm tra…',
  persisting: 'Đang lưu nháp…',
  catalog_draft_ready: 'Đã lưu bản nháp Skill Map',
  branches_ready: 'Đủ 4 nhánh Active — sẵn sàng Skill Map',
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

function elapsedLabel(startedAt, endedAt = null) {
  if (!startedAt) return null;
  const endMs = endedAt ? new Date(endedAt).getTime() : Date.now();
  const ms = endMs - new Date(startedAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return m > 0 ? `${m}m ${rem}s` : `${rem}s`;
}

const READ_TIMEOUT_MS = 300000;

function withReadTimeout(promise, label, ms = READ_TIMEOUT_MS) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} quá ${Math.round(ms / 1000)}s — bấm Làm mới / Thử lại.`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

export function IndustryView({ siteId, dataLanguage, provider, providers = [], siteLabel, resourceCount = 0, onGo, onLifecycleChanged }) {
  const [hydrating, setHydrating] = useState(true);
  const [pendingAction, setPendingAction] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [actionErrorScope, setActionErrorScope] = useState(null);
  const [workspaceLoadError, setWorkspaceLoadError] = useState(null);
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
  // Report-first (Owner P1/P2): a finished group opens on industry.summary only; the wizard/workspace (all research
  // revisions, Official Site Context) is fetched only after the Manager opens a detail.
  const [report, setReport] = useState(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const detailRef = useRef(false);
  const refreshGen = useRef(0);
  const hydrateGen = useRef(0);
  const workspaceRef = useRef(null);
  const pendingRef = useRef(null);
  workspaceRef.current = workspace;

  const providerKind = useMemo(() => {
    const p = (providers || []).find((x) => x.id === provider);
    return (p && p.kind) || 'acp';
  }, [providers, provider]);

  // Review/awaiting Manager ≠ live execution — do not lock Skill Catalog generate.
  // Hydration/read must never share the mutation lock (Refresh stays usable).
  const runnerLive = isExecutionActive(runner);
  const actionLocked = !!pendingAction;

  const displayName = (pendingInit && pendingInit.name)
    || (workspace && workspace.name)
    || (runner && runner.name)
    || (workspace && workspace.generation_seed && workspace.generation_seed.name)
    || '—';

  const runAction = useCallback(async (key, fn) => {
    const gate = beginAction(pendingRef.current, key);
    if (!gate.ok) {
      setActionError('Đang xử lý thao tác trước — không bấm trùng.');
      setActionErrorScope(String(key || 'action'));
      return null;
    }
    pendingRef.current = gate.key;
    setPendingAction(gate.key);
    setActionError(null);
    setActionErrorScope(null);
    setErr(null);
    try {
      const out = await fn();
      setActionError(null);
      setActionErrorScope(null);
      return out;
    } catch (e) {
      const msg = e.message || String(e);
      setActionError(msg);
      setActionErrorScope(String(key || 'action'));
      // Keep mutation errors scoped — Skill Catalog stays on Done; do not mirror into global banner.
      if (!/skill\s*catalog|skill\s*map|recover/i.test(String(key || ''))) {
        setErr(msg);
      }
      throw e;
    } finally {
      pendingRef.current = null;
      setPendingAction(null);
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

  const refreshWorkspace = useCallback(async (key, { soft = true } = {}) => {
    if (!key) {
      if (!soft) setWorkspace(null);
      return null;
    }
    const gen = nextRefreshGeneration(refreshGen.current);
    refreshGen.current = gen;
    try {
      const ws = await unwrap(api.industry.workspace(key));
      if (isStaleGeneration(gen, refreshGen.current)) return workspaceRef.current;
      setWorkspace((prev) => keepWorkspace(prev, ws));
      if (ws && ws.name) {
        setPendingInit((prev) => (prev && prev.key === key ? { ...prev, name: ws.name, site_ids: ws.membership_site_ids || prev.site_ids } : prev));
      }
      return ws;
    } catch (e) {
      if (isStaleGeneration(gen, refreshGen.current)) return workspaceRef.current;
      if (!soft) throw e;
      return workspaceRef.current;
    }
  }, []);

  /** Prefer dedicated skill-catalog read-model when workspace soft-refresh misses draft. */
  const refreshSkillCatalog = useCallback(async (key) => {
    if (!key || !api.industry.skillCatalog) return null;
    try {
      const cat = await unwrap(api.industry.skillCatalog(key));
      if (!cat || cat.available === false) return null;
      setWorkspace((prev) => mergeSkillCatalogIntoWorkspace(prev, cat));
      return cat;
    } catch (_) {
      return null;
    }
  }, []);

  const softReloadMeta = useCallback(async () => {
    const gen = nextRefreshGeneration(refreshGen.current);
    refreshGen.current = gen;
    try {
      const [ov, gp, run] = await Promise.all([
        unwrap(api.industry.overview()),
        unwrap(api.industry.groupProposal()).catch(() => ({ latest: null })),
        unwrap(api.industry.runner()).catch(() => null),
      ]);
      if (isStaleGeneration(gen, refreshGen.current)) return;
      setOverview(ov);
      setProposal(gp && gp.latest ? gp.latest : null);
      if (run) applyRunner(run);
      if (siteId) {
        const st = await unwrap(api.industry.siteStatus(siteId)).catch(() => null);
        if (isStaleGeneration(gen, refreshGen.current)) return;
        if (st) setSiteStep0(st);
      }
    } catch (_) {
      /* keep prior overview during soft refresh */
    }
  }, [applyRunner, siteId]);

  const load = useCallback(async ({ initial = false } = {}) => {
    const token = nextRefreshGeneration(hydrateGen.current);
    hydrateGen.current = token;
    if (initial || !workspaceRef.current) setHydrating(true);
    setWorkspaceLoadError(null);
    try {
      if (!detailRef.current) {
        // Bounded like every other read here: a call that never settles must not keep "Đang tải…" forever.
        const [sum, run] = await Promise.all([
          withReadTimeout(unwrap(api.industry.summary()), 'Tải Industry Context').catch(() => null),
          withReadTimeout(unwrap(api.industry.runner()), 'Tải trạng thái runner').catch(() => null),
        ]);
        if (token !== hydrateGen.current) return;
        if (run) applyRunner(run);
        if (shouldShowReport(sum, { runnerLive: isExecutionActive(run) })) {
          setReport(sum);
          setWorkspaceKey(sum.key);
          return;
        }
        setReport(null);
      }
      const [ov, gp, run] = await withReadTimeout(Promise.all([
        unwrap(api.industry.overview()),
        unwrap(api.industry.groupProposal()).catch(() => ({ latest: null })),
        unwrap(api.industry.runner()).catch(() => null),
      ]), 'Tải Industry overview');
      if (token !== hydrateGen.current) return;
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
      // Global Industry: prefer runner/pending, else first industry in overview (tenant-scoped).
      if (!keyForHydrate && Array.isArray(ov?.industries) && ov.industries[0]?.key) {
        keyForHydrate = ov.industries[0].key;
        nameForHydrate = nameForHydrate || ov.industries[0].name || null;
        setWorkspaceKey(keyForHydrate);
      }
      if (siteId) {
        const st = await withReadTimeout(unwrap(api.industry.siteStatus(siteId)), 'Tải site status');
        if (token !== hydrateGen.current) return;
        setSiteStep0(st);
        if (st.industry_context_key) {
          setWorkspaceKey(st.industry_context_key);
          keyForHydrate = keyForHydrate || st.industry_context_key;
        }
      } else {
        // Aggregate Step 0 from overview for global Done UX (no Domain Selector).
        const members = [
          ...(ov?.step0_ready_sites || []),
          ...(ov?.bound_unconfirmed_sites || []),
          ...(ov?.bound_missing_core_sites || []),
        ];
        const forKey = keyForHydrate
          ? members.filter((s) => (s.industry_context_key || s.key) === keyForHydrate)
          : members;
        const anyReady = forKey.find((s) => s.step0?.step0_ready || s.step0_ready);
        const sample = anyReady || forKey[0] || null;
        const step0 = sample?.step0 || sample || null;
        setSiteStep0(step0 ? {
          ...step0,
          knowledge_complete: !!(step0.knowledge_complete || step0.completeness?.complete),
          catalog_ready: !!step0.catalog_ready,
          site_confirmed: !!step0.site_confirmed,
          step0_ready: !!step0.step0_ready,
          industry_context_key: keyForHydrate || step0.industry_context_key || null,
          can_confirm_site: !!step0.can_confirm_site,
          can_generate_catalog: !!step0.can_generate_catalog,
          skill_catalog: step0.skill_catalog || null,
          completeness: step0.completeness || null,
        } : null);
      }

      const hydrated = await withReadTimeout(
        unwrap(api.industry.hydrate({
          provider,
          dataLanguage: dataLanguage || 'all',
          key: keyForHydrate || undefined,
          name: nameForHydrate || undefined,
        })).catch(() => null),
        'Hydrate Industry runner',
      );
      if (token !== hydrateGen.current) return;
      if (hydrated && hydrated.runner) applyRunner(hydrated.runner);
      let ws = workspaceRef.current;
      if (hydrated && hydrated.recovered && hydrated.recovered.key) {
        setWorkspaceKey(hydrated.recovered.key);
        ws = await refreshWorkspace(hydrated.recovered.key, { soft: true });
      } else if (keyForHydrate) {
        ws = await withReadTimeout(
          refreshWorkspace(keyForHydrate, { soft: true }).catch(() => workspaceRef.current),
          'Tải Industry workspace',
        );
      }
      if (token !== hydrateGen.current) return;
      if (keyForHydrate && api.industry.reconcileRunner) {
        const reconciled = await unwrap(api.industry.reconcileRunner(keyForHydrate)).catch(() => null);
        if (reconciled) applyRunner(reconciled);
      }
      // Always re-read Skill Catalog summary — draft may exist even when soft workspace was stale.
      if (keyForHydrate) {
        const cat = await refreshSkillCatalog(keyForHydrate);
        if (cat) {
          ws = mergeSkillCatalogIntoWorkspace(ws || workspaceRef.current, cat);
        }
      }
      // recoverError stays on runner.parseError for Done/Skill Catalog — never global banner / other steps.

      const derived = deriveWizardStep({
        proposal: latest,
        pendingInit: firstPending,
        workspace: ws,
        workspaceKey: keyForHydrate,
      });
      // Initial open: PostgreSQL/workspace SSOT resumes the unfinished business step.
      // Later reloads keep user back-navigation. Prefer Done when semantic draft awaits review.
      const catalogDraftReady = !!(ws?.skill_catalog?.draft && (
        ws.skill_catalog.synthesis_mode_draft === 'semantic'
        || ws.skill_catalog.can_activate
        || ws.skill_catalog.status === 'semantic_draft'
      ));
      const resumeStep = (catalogDraftReady && derived === 'done') ? 'done' : derived;
      if (initial) setWizardStep(resumeStep);
      else setWizardStep((prev) => prev || resumeStep);
    } catch (e) {
      if (token === hydrateGen.current) {
        const msg = e.message || String(e);
        setWorkspaceLoadError(msg);
        setErr(msg);
      }
    } finally {
      if (token === hydrateGen.current) setHydrating(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: reload on site/lang only (changing Provider must not reload/hydrate)
  }, [siteId, dataLanguage, applyRunner, refreshWorkspace, refreshSkillCatalog]);

  useEffect(() => { load({ initial: true }); }, [load]);

  useEffect(() => {
    // Tick while live; also once when completed so remount can show final elapsed without interval.
    if (!runnerLive && !elapsedStartedAt(runner)) return undefined;
    if (!runnerLive) {
      setTick((n) => n + 1);
      return undefined;
    }
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [runnerLive, runner]);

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
    if (ev.phase === 'awaiting_core_review' || ev.phase === 'awaiting_aux_review' || ev.phase === 'aux_partial'
      || ev.phase === 'done' || ev.phase === 'catalog_draft_ready' || ev.phase === 'branch_done' || ev.phase === 'error') {
      if (ev.key) setWorkspaceKey(ev.key);
      // Soft refresh only — keep Wizard mounted and retain viewed branch data.
      const key = ev.key || workspaceKey;
      if (key && ev.phase !== 'error') refreshWorkspace(key, { soft: true });
      softReloadMeta().then(() => {
        if (onLifecycleChanged) onLifecycleChanged();
      });
    }
  }), [applyRunner, onLifecycleChanged, refreshWorkspace, softReloadMeta, workspaceKey]);

  const runAutoGroup = async () => {
    if (actionLocked || runnerLive) return;
    if (!provider) {
      setErr('Chưa chọn AI Provider. Chọn Provider trên thanh công cụ trước.');
      return;
    }
    setPhase('preparing');
    setPhaseMsg(PHASE_LABEL.preparing);
    try {
      await runAction('auto-group', () => unwrap(api.industry.proposeAutoGroup({ dataLanguage: dataLanguage || 'all', provider })));
      setPhase('done');
      setPhaseMsg('Đã có đề xuất nhóm.');
      await softReloadMeta();
      await load();
      if (onLifecycleChanged) onLifecycleChanged();
    } catch (e) {
      setPhase('error');
      setPhaseMsg(e.message || String(e));
    }
  };

  const confirmProposal = async () => {
    if (!proposal || proposal.status !== 'draft') return;
    try {
      const result = await runAction('confirm-group', () => unwrap(api.industry.confirmGroupProposal(proposal.proposal_id)));
      if (!result) return;
      await softReloadMeta();
      const pending = (result && result.pending_create) || [];
      const bound = (result && result.bound) || [];
      const firstPending = pending[0];
      const firstBoundKey = bound[0] && bound[0].key;
      const outcome = resolveStepAfterAction({
        ok: true,
        currentStep: wizardStep || 'group',
        nextStep: 'core',
      });
      if (firstPending) {
        setPendingInit(firstPending);
        setWorkspaceKey(firstPending.key || '');
        setWizardStep(outcome.stepId);
        setPhaseMsg('Nhóm đã xác nhận — tiếp tục hiểu ngành nghề.');
      } else if (firstBoundKey) {
        setPendingInit(null);
        setWorkspaceKey(firstBoundKey);
        setWizardStep(outcome.stepId);
        await refreshWorkspace(firstBoundKey, { soft: true });
      }
      if (onLifecycleChanged) onLifecycleChanged();
    } catch (_) {
      /* actionError already set; stay on group */
    }
  };

  const runInitialize = async (target = pendingInit) => {
    if (runnerLive || actionLocked) {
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
      const out = await runAction('generate-core', () => unwrap(api.industry.initializeIndustry({
        key,
        name,
        siteIds,
        provider,
        providerKind,
        dataLanguage: dataLanguage || 'all',
        notes: managerNotes.trim() || undefined,
        scopeNotes: target && target.scope_notes ? target.scope_notes : undefined,
      })));
      if (!out) return;
      if (out.key) setWorkspaceKey(out.key);
      setPhase('awaiting_core_review');
      setPhaseMsg(PHASE_LABEL.awaiting_core_review);
      setWizardStep('core');
      await refreshWorkspace(out.key || key, { soft: true });
      await softReloadMeta();
    } catch (e) {
      setPhase('error');
      setPhaseMsg(e.message || String(e));
      const run = await unwrap(api.industry.runner()).catch(() => null);
      if (run) applyRunner(run);
    }
  };

  const runAuxiliaries = async (types = null) => {
    if (runnerLive || actionLocked) {
      setErr('Đang có tác vụ Industry chạy — không tạo trùng.');
      return;
    }
    if (!provider || !workspaceKey) return;
    setPhase('generating');
    setPhaseMsg('Đang tạo Discovery / Breakout / Match…');
    try {
      await runAction('generate-aux', () => unwrap(api.industry.generateAuxiliaries({
        key: workspaceKey,
        name: workspace?.name || pendingInit?.name || workspaceKey,
        provider,
        providerKind,
        dataLanguage: dataLanguage || 'all',
        notes: managerNotes.trim() || undefined,
        types: types || undefined,
      })));
      await refreshWorkspace(workspaceKey, { soft: true });
      await softReloadMeta();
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
      setActionError(`Không có bản nháp ${type} để xác nhận.`);
      setErr(`Không có bản nháp ${type} để xác nhận.`);
      return false;
    }
    await unwrap(api.industry.activate(target.id));
    const ws = await refreshWorkspace(workspaceKey, { soft: true });
    await softReloadMeta();
    if (onLifecycleChanged) onLifecycleChanged();
    return ws;
  };

  const activateAndNext = async (type) => {
    const current = wizardStep || type;
    try {
      const ws = await runAction(`activate-${type}`, () => activateLatestDraft(type));
      if (ws === false || ws == null) {
        const fail = resolveStepAfterAction({
          ok: false,
          currentStep: current,
          errorMessage: actionError || `Xác nhận ${type} thất bại.`,
        });
        setActionError(fail.error);
        return;
      }
      if (type === 'core') {
        const missing = ['discovery', 'breakout', 'match'].filter((t) => !ws?.branches?.[t]?.active_id && !(ws?.branches?.[t]?.revisions || []).length);
        if (missing.length && auxKickKey !== workspaceKey) {
          setAuxKickKey(workspaceKey);
          runAuxiliaries().catch(() => {});
        }
      }
      const outcome = resolveStepAfterAction({
        ok: true,
        currentStep: current,
        nextStep: nextStepId(type),
      });
      setWizardStep(outcome.stepId);
      // Stay in Setup Wizard — do not auto-unmount into ManageWorkspace.
    } catch (_) {
      resolveStepAfterAction({ ok: false, currentStep: current });
    }
  };

  const regenerateBranch = async (type) => {
    if (!provider || !workspaceKey) return;
    if (runnerLive || actionLocked) {
      setErr('Đang có tác vụ chạy — không tạo trùng.');
      return;
    }
    const seed = workspace?.generation_seed || {};
    await runAction(`regen-${type}`, () => unwrap(api.industry.generateBranch({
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
    await refreshWorkspace(workspaceKey, { soft: true });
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

  const confirmSite = () => {
    if (!siteId) {
      setActionError('Xác nhận từng website chỉ dùng khi đã chọn website — dùng “Hoàn tất Industry Setup cho nhóm” ở chế độ Global.');
      setErr('Thiếu website để confirm-site đơn lẻ.');
      return;
    }
    return runAction('confirm-site', () => unwrap(api.industry.confirmSite(siteId))).then((r) => {
      if (!r) return;
      softReloadMeta();
      if (onLifecycleChanged) onLifecycleChanged();
    });
  };

  const confirmIndustrySetup = async () => {
    const key = workspaceKey || workspace?.key;
    if (!key) {
      setActionError('Thiếu Industry key — chọn nhóm ngành trong workspace.');
      setErr('Thiếu Industry key để hoàn tất Setup.');
      setPhase('error');
      setPhaseMsg('Thiếu Industry key.');
      return;
    }
    if (runnerLive || actionLocked) {
      setErr('Đang có tác vụ chạy — không hoàn tất Setup trùng.');
      return;
    }
    setPhase('persisting');
    setPhaseMsg('Đang xác nhận Industry Setup cho nhóm website…');
    let result = null;
    try {
      result = await runAction('confirm-setup', () => unwrap(api.industry.confirmIndustrySetup(key)));
      if (!result) return;
      const failed = Number(result.failed_count || 0);
      const ready = Number(result.step0_ready_count || 0);
      const members = Number(result.membership_count || 0);
      const failRows = Array.isArray(result.failed) ? result.failed : [];
      const failHint = failRows.slice(0, 4).map((f) => `${f.domain || `site:${f.site_id}`}: ${f.reason || f.error || 'failed'}`).join(' · ');
      if (result.group_complete || (failed === 0 && members > 0 && ready >= members)) {
        setPhase('done');
        setPhaseMsg(`Đã hoàn tất Industry Setup · ${ready}/${members || ready} website sẵn sàng Master Strategy.`);
        setSiteStep0((prev) => ({
          ...(prev || {}),
          site_confirmed: true,
          step0_ready: true,
          catalog_ready: true,
          knowledge_complete: true,
          can_start_strategy: true,
        }));
      } else if (failed > 0) {
        setPhase('error');
        setPhaseMsg(`Hoàn tất một phần — ${result.confirmed_count || 0} xác nhận, ${failed} lỗi${failHint ? ` · ${failHint}` : ''}.`);
      } else {
        setPhase('error');
        setPhaseMsg(`Chưa đủ Step 0 Ready — ${ready}/${members || '?'} website. Kiểm tra membership/binding rồi thử lại.`);
      }
    } catch (e) {
      setPhase('error');
      setPhaseMsg(e.message || String(e));
      return;
    }
    // Refresh must not rewrite a successful confirm into an error state.
    try {
      await softReloadMeta();
      await refreshWorkspace(key, { soft: true });
      if (onLifecycleChanged) onLifecycleChanged();
    } catch (e) {
      setPhaseMsg((prev) => `${prev || 'Đã xác nhận'} · Làm mới workspace chậm: ${e.message || e}`);
    }
  };

  const generateSemanticCatalog = async () => {
    const key = workspaceKey || workspace?.key
      || (overview?.industries && overview.industries[0] && overview.industries[0].key)
      || null;
    if (!key) {
      setActionError('Thiếu Industry key — mở lại workspace hoặc chọn nhóm ngành.');
      setErr('Thiếu Industry key — không gọi Generate Skill Map.');
      setPhase('error');
      setPhaseMsg('Thiếu Industry key.');
      return;
    }
    if (!provider) {
      setActionError('Chưa chọn AI Provider trên thanh công cụ.');
      setErr('Chưa chọn AI Provider.');
      setPhase('error');
      setPhaseMsg('Chưa chọn AI Provider.');
      return;
    }
    if (actionLocked && pendingAction) {
      setActionError('Đang xử lý thao tác trước — không bấm trùng.');
      setErr('Đang xử lý thao tác trước — không bấm trùng.');
      return;
    }
    if (runnerLive) {
      setActionError('Đang có Industry execution thật sự chạy — chờ xong hoặc Hủy trước.');
      setErr('Đang có Industry execution thật sự chạy — chờ xong hoặc Hủy trước.');
      return;
    }
    setWorkspaceKey(key);
    setPhase('preparing');
    setPhaseMsg(PHASE_LABEL.preparing);
    setActivity((prev) => [...prev.slice(-39), { at: new Date().toISOString(), message: 'Preparing Skill Map…', phase: 'preparing' }]);
    try {
      // Drop stale review timer before starting a new lifecycle kind.
      setRunner((cur) => (cur ? { ...cur, live: false, status: 'idle', startedAt: null } : cur));
      await runAction('semantic-catalog', async () => {
        if (api.industry.reconcileRunner) {
          await unwrap(api.industry.reconcileRunner(key)).catch(() => null);
        }
        const saved = await unwrap(api.industry.generateSemanticCatalog({
          key,
          provider,
          providerKind,
          dataLanguage: dataLanguage || 'all',
          notes: managerNotes.trim() || undefined,
          language: (workspace?.generation_seed || {}).language || 'vi',
        }));
        const fromSave = skillCatalogFromSaveResult(saved);
        if (fromSave) {
          setWorkspace((prev) => mergeSkillCatalogIntoWorkspace(prev, fromSave));
        }
        await refreshWorkspace(key, { soft: true });
        await refreshSkillCatalog(key);
        await softReloadMeta();
        setWizardStep('done');
        setModeManage(false);
      });
      setPhase((p) => (p === 'error' ? p : 'catalog_draft_ready'));
      setPhaseMsg((m) => m || 'Đã lưu bản nháp Skill Map — chờ xác nhận.');
    } catch (e) {
      setPhase('error');
      setPhaseMsg(e.message || String(e));
    }
  };

  const activateCatalog = async (revision) => {
    const key = workspaceKey || workspace?.key;
    if (!key || !revision) {
      setActionError('Thiếu Industry key hoặc catalog revision để xác nhận Skill Map.');
      setErr('Thiếu key/revision — không Activate Catalog.');
      return;
    }
    setPhase('persisting');
    setPhaseMsg('Đang xác nhận Skill Map ngành…');
    try {
      await runAction('activate-catalog', async () => {
        await unwrap(api.industry.skillCatalogActivate(key, revision));
        await refreshWorkspace(key, { soft: true });
        softReloadMeta();
      });
      setPhase('done');
      setPhaseMsg('Đã xác nhận Skill Map ngành.');
    } catch (e) {
      setPhase('error');
      setPhaseMsg(e.message || String(e));
    }
  };

  const recoverPersistCatalog = async () => {
    const key = workspaceKey || workspace?.key || (runner && runner.key) || null;
    if (!key) {
      setActionError('Thiếu Industry key để Recover Persist.');
      setErr('Thiếu Industry key — không Recover.');
      return;
    }
    if (!provider && !(runner && runner.provider)) {
      setActionError('Thiếu Provider id để đọc conversation Global Task.');
      return;
    }
    if (runnerLive || actionLocked) {
      setErr('Đang có Industry task — không Recover trùng.');
      return;
    }
    setPhase('receiving_output');
    setPhaseMsg('Đang Recover Persist Skill Catalog từ conversation (không gọi Provider)…');
    try {
      await runAction('recover-catalog', async () => {
        const out = await unwrap(api.industry.recoverPersist({
          conversationId: (runner && (runner.lastConversationId || runner.conversationId)) || null,
          type: 'skill_catalog',
          key,
          name: displayName || (runner && runner.name) || key,
          provider: provider || (runner && runner.provider),
          dataLanguage: dataLanguage || 'all',
        }));
        await refreshWorkspace(key, { soft: true });
        await softReloadMeta();
        const run = await unwrap(api.industry.runner()).catch(() => null);
        if (run) applyRunner(run);
        return out;
      });
      setPhase('catalog_draft_ready');
      setPhaseMsg('Recover OK — đã lưu bản nháp Skill Map (chưa Activate).');
      setActionError(null);
      setErr(null);
    } catch (e) {
      setPhase('parse_error');
      setPhaseMsg(e.message || String(e));
      setActionError(e.message || String(e));
      const run = await unwrap(api.industry.runner()).catch(() => null);
      if (run) applyRunner(run);
    }
  };

  const selectIndustryKey = async (key) => {
    if (!key || key === workspaceKey) return;
    setWorkspaceKey(key);
    setModeManage(false);
    setWizardStep('done');
    await refreshWorkspace(key, { soft: false });
    await softReloadMeta();
  };

  const completeness = workspace?.completeness || siteStep0?.completeness;
  const coreActive = !!(workspace?.branches?.core?.active_id);
  const elapsed = elapsedLabel(elapsedStartedAt(runner), elapsedEndedAt(runner));
  void tick;
  void resourceCount;

  const stepId = wizardStep || 'group';
  // Manage mode only when user explicitly chooses it — never auto-unmount Wizard on activate.
  const showManage = modeManage && !!workspace && allBranchesActive(workspace);

  const onCopyFeedback = (kind, text) => {
    setCopyMsg({ kind, text });
    if (kind === 'error') setErr(text);
  };

  const openDetail = useCallback(async (step, { manage = false } = {}) => {
    detailRef.current = true;
    setDetailOpen(true);
    setModeManage(false);
    await load({ initial: true });
    setWizardStep(step);
    if (manage) setModeManage(true);
  }, [load]);
  const backToReport = useCallback(() => {
    detailRef.current = false;
    setDetailOpen(false);
    setModeManage(false);
    load({ initial: true });
  }, [load]);
  const reloadReportSites = useCallback(async () => {
    const sum = await unwrap(api.industry.summary(report?.key || undefined));
    if (sum && sum.available) setReport(sum);
    return (sum && sum.sites) || [];
  }, [report?.key]);

  const setStepSafe = useCallback((id) => {
    // Back-navigation keeps runner/workspace state; only changes visible step.
    setWizardStep(id);
    setActionError(null);
  }, []);

  return (
    <div className="stack" data-view="industry" data-global="1">
      {workspaceLoadError && (
        <div className="banner error" data-industry-load-error="1">
          <div>{workspaceLoadError}</div>
          <button type="button" disabled={!!pendingAction} onClick={() => load({ initial: false })}>
            Thử lại
          </button>
        </div>
      )}
      {err && !workspaceLoadError && !/Skill Catalog|Skill Map|assistant text rỗng|Recover/i.test(String(err)) && (
        <div className="banner error">{err}</div>
      )}
      {detailOpen && (
        <div className="row">
          <button type="button" onClick={backToReport} disabled={!!pendingAction} data-act="back-to-report">← Tổng quan Industry</button>
        </div>
      )}

      {report && !detailOpen ? (
        <IndustryReport
          summary={report}
          provider={provider}
          dataLanguage={dataLanguage}
          busy={actionLocked || runnerLive}
          runAction={runAction}
          reloadSites={reloadReportSites}
          onOpenDetail={(step) => openDetail(step)}
          onOpenManage={() => openDetail('done', { manage: true })}
          onGo={onGo}
        />
      ) : hydrating && (detailOpen ? !workspace : !workspace && !overview) ? (
        <div className="card skeleton" data-industry-loading="1">{detailOpen ? 'Đang tải chi tiết Industry Context…' : 'Đang tải Industry Context…'}</div>
      ) : showManage ? (
        <ManageWorkspace
          workspace={workspace}
          tab={workspaceTab}
          setTab={setWorkspaceTab}
          busy={actionLocked}
          pendingAction={pendingAction}
          runnerLive={runnerLive}
          provider={provider}
          coreActive={coreActive}
          siteId={siteId}
          siteLabel={siteLabel}
          siteStep0={siteStep0}
          displayName={displayName}
          overview={overview}
          pendingInit={pendingInit}
          onActivate={(type) => runAction(`activate-${type}`, () => activateLatestDraft(type))}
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
          setStepId={setStepSafe}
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
          busy={actionLocked}
          hydrating={hydrating}
          pendingAction={pendingAction}
          actionError={actionError}
          actionErrorScope={actionErrorScope}
          runnerLive={runnerLive}
          provider={provider}
          dataLanguage={dataLanguage}
          coreActive={coreActive}
          activeBranch={activeBranch}
          phase={phase}
          phaseMsg={phaseMsg}
          activity={activity}
          elapsed={elapsed}
          managerNotes={managerNotes}
          setManagerNotes={setManagerNotes}
          copyMsg={copyMsg}
          industries={overview?.industries || []}
          workspaceKey={workspaceKey || workspace?.key || ''}
          onSelectIndustry={selectIndustryKey}
          onAutoGroup={runAutoGroup}
          onConfirmProposal={confirmProposal}
          onGenerate={onGenerateStep}
          onActivateNext={activateAndNext}
          onRegenerate={regenerateBranch}
          onCancel={cancelRunning}
          onConfirmSite={confirmSite}
          onConfirmIndustrySetup={confirmIndustrySetup}
          onGo={onGo}
          onCopyFeedback={onCopyFeedback}
          onRefresh={() => load({ initial: false })}
          onGenerateSemanticCatalog={generateSemanticCatalog}
          onActivateCatalog={activateCatalog}
          onRecoverPersist={recoverPersistCatalog}
          runAction={runAction}
          runner={runner}
        />
      )}
    </div>
  );
}
