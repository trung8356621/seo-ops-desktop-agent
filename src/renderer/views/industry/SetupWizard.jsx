import React from 'react';
import {
  CoreKnowledgeExplorer,
  DiscoveryBreakoutExplorer,
  MatchExplorer,
} from './KnowledgeExplorer';
import { GroupDirections } from './GroupDirections';
import {
  WIZARD_STEPS,
  BRANCH_STEP_IDS,
  branchActionMode,
  branchHasAny,
  groupStep0Summary,
  memberSitesFromWorkspace,
  resolveSiteLabel,
  stepIndex,
} from './wizardSteps';
import { selectedRevisionHelpers } from './branchActions';
import { buttonBusyLabel, showStepSkeleton } from './wizardLifecycle';
import { AlignmentMap } from './charts/AlignmentMap';
import { SkillTree } from './charts/SkillTree';
import { catalogTreeCounts } from './charts/chartUtils';

const {
  selectedRevision, fullJson, copyText, exportJsonFile,
  coreToMarkdown, discoveryBreakoutToMarkdown, matchToMarkdown, skillCatalogToMarkdown,
} = selectedRevisionHelpers;

function WizardStepper({ stepId, onSelect, lockedAfter }) {
  const current = stepIndex(stepId);
  return (
    <ol className="wiz-steps" data-wizard-steps="1">
      {WIZARD_STEPS.map((s, i) => {
        const done = i < current;
        const active = s.id === stepId;
        const locked = lockedAfter != null && i > lockedAfter;
        return (
          <li key={s.id} className={`wiz-step ${active ? 'active' : ''} ${done ? 'done' : ''} ${locked ? 'locked' : ''}`}>
            <button
              type="button"
              disabled={locked}
              onClick={() => onSelect(s.id)}
              data-wiz-step={s.id}
            >
              <span className="wiz-num">{i + 1}</span>
              <span className="wiz-label">{s.title}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function ExecutionStrip({
  runnerLive, phase, phaseMsg, activity, elapsed, onCancel, busy,
}) {
  if (!runnerLive && !phase) return null;
  const reviewIdle = !runnerLive && [
    'awaiting_core_review', 'awaiting_aux_review', 'aux_partial',
    'catalog_draft_ready', 'branches_ready', 'done', 'branch_done',
  ].includes(phase);
  return (
    <div className={`banner ${phase === 'error' ? 'error' : runnerLive ? 'warn' : 'ok'} small`} data-wiz-exec="1">
      <div className="row">
        <b>{runnerLive ? 'Agent đang chạy…' : (phaseMsg || phase || '—')}</b>
        {runnerLive && elapsed && <span className="muted">{elapsed}</span>}
        {reviewIdle && <span className="muted small">Chờ Manager — không khóa workflow tiếp theo</span>}
        {runnerLive && (
          <button type="button" disabled={busy} onClick={onCancel}>Hủy</button>
        )}
      </div>
      {activity?.length > 0 && (
        <details open={runnerLive}>
          <summary className="small">Tiến trình ({activity.length})</summary>
          <ul className="small">
            {activity.slice(-8).map((a, i) => (
              <li key={i}>{a.at ? new Date(a.at).toLocaleTimeString() : '—'} · {a.message}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function BranchExplorer({ type, ctx, matchResearch }) {
  if (!ctx) return null;
  if (type === 'core') return <CoreKnowledgeExplorer ctx={ctx} />;
  if (type === 'discovery' || type === 'breakout') {
    return <DiscoveryBreakoutExplorer type={type} ctx={ctx} />;
  }
  return <MatchExplorer ctx={ctx} matchResearch={matchResearch} />;
}

function BranchStepBody({
  type, workspace, matchResearch, workspaceMeta, busy, hydrating, pendingAction, actionError, actionErrorScope,
  runnerLive, provider, coreActive,
  activeBranch, phase, phaseMsg, activity, elapsed,
  managerNotes, setManagerNotes,
  onGenerate, onActivateNext, onRegenerate, onCancel, onCopyFeedback, onNextOnly,
}) {
  const branch = workspace?.branches?.[type];
  const rev = selectedRevision(branch);
  const ctx = rev?.context || null;
  const mode = branchActionMode(workspace, type, { runnerLive, activeBranch });
  const canGen = !!provider && (type === 'core' || coreActive);
  const stepMeta = WIZARD_STEPS.find((s) => s.id === type);
  const skeleton = showStepSkeleton({
    mode,
    hydrating: hydrating && !workspace,
    pendingAction,
    runnerLive: runnerLive && (mode === 'running' || activeBranch === type),
    hasWorkspace: !!workspace,
  });
  const activateKey = `activate-${type}`;
  const generateKey = type === 'core' ? 'generate-core' : 'generate-aux';
  const branchExec = runnerLive && (mode === 'running' || activeBranch === type);
  const showBranchError = actionError && isScopedActionError(actionErrorScope || pendingAction, [
    activateKey, generateKey, `regen-${type}`, `generate-${type}`,
  ]);

  const meta = {
    key: workspaceMeta?.key,
    name: workspaceMeta?.name,
    revisionId: rev?.id,
    isActive: !!rev?.is_active,
    sourceCoreId: branch?.source_core_id || rev?.source_core_id,
  };

  const markdown = !ctx ? ''
    : type === 'core' ? coreToMarkdown(ctx, meta)
      : type === 'match' ? matchToMarkdown(ctx, matchResearch, meta)
        : discoveryBreakoutToMarkdown(type, ctx, meta);

  const copyMd = () => {
    if (!ctx) return onCopyFeedback('error', 'Chưa có nội dung để copy.');
    copyText(markdown, () => onCopyFeedback('ok', 'Đã copy Markdown đầy đủ'), (m) => onCopyFeedback('error', m));
  };
  const copyJson = () => {
    if (!ctx) return onCopyFeedback('error', 'Chưa có JSON để copy.');
    copyText(fullJson(ctx), () => onCopyFeedback('ok', 'Đã copy JSON đầy đủ'), (m) => onCopyFeedback('error', m));
  };
  const exportJson = () => {
    if (!ctx) return onCopyFeedback('error', 'Chưa có JSON để export.');
    const file = `industry-${workspaceMeta?.key || 'context'}-${type}-rev${rev.id}.json`;
    exportJsonFile(file, ctx);
    onCopyFeedback('ok', `Đã export ${file}`);
  };

  return (
    <div className="stack" data-wiz-branch={type}>
      <div className="wiz-blurb">
        <h3>{stepMeta?.title}</h3>
        <p className="muted">{stepMeta?.blurb}</p>
      </div>

      <ExecutionStrip
        runnerLive={branchExec}
        phase={branchExec ? phase : null}
        phaseMsg={branchExec ? phaseMsg : null}
        activity={branchExec ? activity : []}
        elapsed={branchExec ? elapsed : null}
        onCancel={onCancel}
        busy={busy}
      />

      {showBranchError && (
        <div className="banner error small" data-wiz-action-error={type}>{actionError}</div>
      )}

      {skeleton && mode !== 'review' && mode !== 'active' && (
        <div className="card skeleton" data-wiz-skeleton={type}>
          Đang tải Industry Context… Giữ dữ liệu đã có — không khóa các bước khác.
        </div>
      )}

      {mode === 'missing' && !skeleton && (
        <div className="card stack">
          <div className="muted">Chưa có kết quả cho bước này.</div>
          {type === 'core' && (
            <textarea
              value={managerNotes}
              onChange={(e) => setManagerNotes(e.target.value)}
              placeholder="Góp ý thêm cho Agent (tuỳ chọn)"
              disabled={busy || runnerLive}
              rows={2}
              style={{ width: '100%' }}
            />
          )}
          {type !== 'core' && !coreActive && (
            <div className="banner warn small">Cần xác nhận Core trước khi tạo bước này.</div>
          )}
          <div className="row">
            <button
              className="primary"
              disabled={busy || runnerLive || !canGen}
              onClick={() => onGenerate(type)}
              data-act={`generate-${type}`}
            >
              {buttonBusyLabel(
                pendingAction,
                generateKey,
                type === 'core' ? 'Bắt đầu hiểu ngành nghề' : `Tạo ${stepMeta?.title?.split('—')[0]?.trim() || type}`,
                'Đang tạo…',
              )}
            </button>
          </div>
        </div>
      )}

      {(mode === 'review' || mode === 'active') && ctx && (
        <>
          <div className="row">
            {mode === 'review' && (
              <button
                className="primary"
                disabled={busy || runnerLive || (type !== 'core' && !coreActive)}
                onClick={() => onActivateNext(type)}
                data-act={`confirm-${type}`}
              >
                {buttonBusyLabel(pendingAction, activateKey, 'Xác nhận & Tiếp theo', 'Đang xác nhận…')}
              </button>
            )}
            {mode === 'active' && (
              <button className="primary" type="button" disabled={busy} onClick={onNextOnly} data-act={`next-${type}`}>
                Tiếp theo →
              </button>
            )}
            <button disabled={!ctx || busy} onClick={copyMd}>Copy Markdown</button>
            <button disabled={!ctx || busy} onClick={copyJson}>Copy JSON</button>
            <button disabled={!ctx || busy} onClick={exportJson}>Export JSON</button>
          </div>
          <div className="muted small">
            {mode === 'review' ? 'Xem kết quả bên dưới, rồi xác nhận để sang bước tiếp theo.' : 'Đã xác nhận — có thể xem lại hoặc sang bước tiếp.'}
          </div>
          <BranchExplorer type={type} ctx={ctx} matchResearch={matchResearch} />
          <details>
            <summary className="muted small">Tuỳ chọn nâng cao</summary>
            <div className="stack small" style={{ marginTop: 8 }}>
              <button
                disabled={busy || runnerLive || !canGen}
                onClick={() => onRegenerate(type)}
              >
                {buttonBusyLabel(pendingAction, `regen-${type}`, `Generate lại ${type}`, 'Đang tạo lại…')}
              </button>
              <details>
                <summary className="muted small">Raw JSON</summary>
                <pre className="small" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 360, overflow: 'auto' }}>{fullJson(ctx)}</pre>
              </details>
              <details>
                <summary className="muted small">Lịch sử phiên bản</summary>
                <ul className="small">
                  {(branch?.revisions || []).map((r) => (
                    <li key={r.id}>#{r.id} {r.is_active ? '(đang dùng)' : '(nháp)'} · {r.updated_at || '—'}</li>
                  ))}
                </ul>
              </details>
            </div>
          </details>
        </>
      )}

      {(mode === 'review' || mode === 'active') && !ctx && (
        <div className="card skeleton" data-wiz-skeleton={`${type}-hydrate`}>
          Đang đồng bộ nội dung bước này…
        </div>
      )}
    </div>
  );
}

function isScopedActionError(scope, prefixes) {
  if (!scope) return false;
  const s = String(scope);
  return prefixes.some((p) => s === p || s.startsWith(p));
}

function GroupStep({
  overview, proposal, pendingInit, workspace, workspaceKey, displayName, siteStep0, completeness,
  busy, hydrating, pendingAction, actionError, actionErrorScope, runnerLive, provider, dataLanguage, phase, phaseMsg, activity, elapsed,
  onAutoGroup, onConfirmProposal, onContinue, onCancel, runAction, runner = null,
}) {
  const step = WIZARD_STEPS[0];
  const confirmed = proposal?.status === 'confirmed' || !!workspace?.key || !!pendingInit?.key;
  const draft = proposal?.status === 'draft';
  const members = memberSitesFromWorkspace(workspace, overview, pendingInit);
  const groupExec = runnerLive && /auto_group|auto-group/i.test(String(runner?.kind || pendingAction || ''));
  const showGroupError = actionError && isScopedActionError(actionErrorScope || pendingAction, ['auto-group', 'confirm-group']);
  const catalog = workspace?.skill_catalog || siteStep0?.skill_catalog || null;
  const knowledgeComplete = BRANCH_STEP_IDS.every((t) => workspace?.branches?.[t]?.active_id)
    || !!(completeness?.complete)
    || !!(siteStep0?.knowledge_complete)
    || !!(siteStep0?.completeness?.complete);
  const catalogReady = !!(catalog?.semantic_ready || catalog?.confirmed || siteStep0?.catalog_ready);
  const industryKey = workspace?.key || workspaceKey || pendingInit?.key || '';
  const directionsEnabled = !!(confirmed && industryKey && knowledgeComplete && catalogReady);

  return (
    <div className="stack" data-wiz-branch="group">
      <div className="wiz-blurb">
        <h3>{step.title}</h3>
        <p className="muted">{step.blurb}</p>
      </div>

      <ExecutionStrip
        runnerLive={groupExec}
        phase={groupExec ? phase : null}
        phaseMsg={groupExec ? phaseMsg : null}
        activity={groupExec ? activity : []}
        elapsed={groupExec ? elapsed : null}
        onCancel={onCancel}
        busy={busy}
      />

      {showGroupError && <div className="banner error small" data-wiz-action-error="group">{actionError}</div>}

      {!confirmed && !draft && (
        <div className="card stack">
          <div className="muted">Agent sẽ đề xuất cách gom website cùng ngành.</div>
          {!provider && <div className="banner warn small">Chọn AI Provider trên thanh công cụ trước.</div>}
          <div className="row">
            <button className="primary" disabled={busy || runnerLive || !provider} onClick={onAutoGroup} data-act="auto-group">
              {buttonBusyLabel(pendingAction, 'auto-group', 'Phân nhóm website', 'Đang phân nhóm…')}
            </button>
          </div>
        </div>
      )}

      {draft && (
        <div className="card stack">
          <b>Đề xuất nhóm — vui lòng xác nhận</b>
          {(proposal.proposal?.groups || []).map((g, i) => (
            <div key={i} className="card small stack">
              <div><b>{g.name}</b></div>
              <div className="stack small">
                {(g.site_ids || []).map((sid) => {
                  const info = resolveSiteLabel(overview, sid);
                  return (
                    <div key={sid} className="muted">
                      {info.domain}{info.main ? ' — domain chính' : ''}
                    </div>
                  );
                })}
              </div>
              {(g.reasons || []).length > 0 && (
                <div className="muted small">{(g.reasons || []).join(' · ')}</div>
              )}
            </div>
          ))}
          <div className="row">
            <button className="primary" disabled={busy} onClick={onConfirmProposal}>
              {buttonBusyLabel(pendingAction, 'confirm-group', 'Xác nhận nhóm & Tiếp theo', 'Đang xác nhận…')}
            </button>
          </div>
        </div>
      )}

      {confirmed && (
        <div className="card stack">
          <div className="row">
            <b>{displayName !== '—' ? displayName : (workspace?.name || pendingInit?.name || 'Nhóm ngành')}</b>
            <span className="pill pill-ok">Đã xác nhận</span>
          </div>
          <div className="stack small" data-wiz-group-members="1">
            {directionsEnabled && runAction ? (
              <GroupDirections
                industryKey={industryKey}
                provider={provider}
                dataLanguage={dataLanguage}
                enabled={directionsEnabled}
                hydrating={hydrating}
                busy={busy || runnerLive}
                runAction={runAction}
              />
            ) : members.length === 0 ? (
              <div className="muted">Chưa có danh sách website thành viên.</div>
            ) : [...members].sort((a, b) => Number(!!b.main) - Number(!!a.main)).map((s) => (
              <div key={s.site_id} className="muted" data-member-line="1">
                {s.domain}{s.main ? ' — domain chính' : ''}
              </div>
            ))}
          </div>
          {!directionsEnabled && (
            <div className="muted small">
              Định hướng phát triển cho từng website mở tại đây sau khi có đủ 4 nhánh Industry Context và Skill Map đã xác nhận.
            </div>
          )}
          <div className="row">
            <button className="primary" type="button" onClick={onContinue}>Tiếp theo — Hiểu ngành nghề →</button>
          </div>
          <details>
            <summary className="muted small">Chi tiết kỹ thuật</summary>
            <div className="muted small" style={{ marginTop: 6 }}>
              Nhóm đã gắn với Industry Context. Không cần nhập lại mã ngành.
            </div>
          </details>
        </div>
      )}
    </div>
  );
}

function DoneStep({
  workspace, overview, pendingInit, displayName, siteId, siteLabel, siteStep0,
  busy, pendingAction, actionError, actionErrorScope, runnerLive, completeness, provider,
  phase, phaseMsg, activity, elapsed, onCancel,
  onConfirmSite, onConfirmIndustrySetup, onGo, onManage, onCopyFeedback,
  onGenerateSemanticCatalog, onActivateCatalog, onRecoverPersist,
  runner = null,
  industries = [], workspaceKey = '', onSelectIndustry,
}) {
  const step = WIZARD_STEPS[5];
  const members = memberSitesFromWorkspace(workspace, overview, pendingInit);
  const fourOk = BRANCH_STEP_IDS.every((t) => workspace?.branches?.[t]?.active_id);
  const catalog = workspace?.skill_catalog || siteStep0?.skill_catalog || null;
  // 1) Industry knowledge complete — NEVER requires Catalog or site confirm.
  const knowledgeComplete = fourOk
    || !!(completeness?.complete)
    || !!(siteStep0?.knowledge_complete)
    || !!(siteStep0?.completeness?.complete)
    || !!(catalog?.can_generate)
    || !!(catalog?.can_generate_semantic);
  // 3) Catalog ready = semantic active (Manager confirmed).
  const catalogReady = !!(catalog?.semantic_ready || catalog?.confirmed || siteStep0?.catalog_ready);
  const status = catalog?.status || (catalogReady ? 'semantic_active' : 'missing');
  const catalogDraft = catalog?.draft || null;
  const draftSemantic = catalog?.status === 'semantic_draft'
    || catalog?.synthesis_mode_draft === 'semantic'
    || !!(catalogDraft && (catalogDraft.synthesis_mode === 'semantic' || catalog?.can_activate));
  const draftScaffold = !!catalogDraft && !draftSemantic;
  const reviewCatalog = (draftSemantic && catalogDraft)
    || (catalogReady && catalog?.active)
    || null;
  const reviewNodes = Array.isArray(reviewCatalog?.nodes) ? reviewCatalog.nodes : [];
  const [selectedNodeId, setSelectedNodeId] = React.useState(null);
  const treeCounts = catalogTreeCounts(reviewNodes);
  const selectedNode = reviewNodes.find((n) => String(n.id) === String(selectedNodeId))
    || reviewNodes[0]
    || null;
  const catalogMeta = {
    key: workspace?.key || workspaceKey || catalogDraft?.industry_context_key,
    name: displayName,
    revisionId: reviewCatalog?.catalog_revision,
  };
  const siteConfirmed = !!(siteStep0?.site_confirmed)
    || (!!siteStep0?.confirmed_at && !!(siteStep0?.completeness?.complete || siteStep0?.knowledge_complete || knowledgeComplete));
  // 2) Catalog can generate — knowledge only (+ provider / auth / no duplicate task). Not Step 0 Ready.
  const catalogServiceOk = catalog?.available !== false;
  const catalogBusy = runnerLive || pendingAction === 'semantic-catalog';
  const generateBlockers = [];
  if (!knowledgeComplete) generateBlockers.push('Cần đủ Core, Discovery, Breakout và Match đang Active.');
  if (!provider) generateBlockers.push('Chọn AI Provider trước khi Generate.');
  if (!catalogServiceOk) generateBlockers.push('Server chưa sẵn sàng bảng/API Skill Catalog (migration/runtime).');
  if (!onGenerateSemanticCatalog) generateBlockers.push('Desktop chưa gắn Generate Skill Map.');
  if (catalogBusy) generateBlockers.push('Đang có Industry task — chờ xong hoặc Hủy trước.');
  const canGenerate = generateBlockers.length === 0 && !catalogReady && !draftSemantic;
  const canRegenerateCatalog = generateBlockers.length === 0 && !catalogReady;
  // Confirm website after Catalog ready — does not require step0_ready (confirm is part of Step 0).
  const confirmBlockers = [];
  if (!siteId) confirmBlockers.push('Chọn website trong phạm vi Manager.');
  if (!knowledgeComplete) confirmBlockers.push('Cần đủ 4 nhánh Active.');
  if (!catalogReady) confirmBlockers.push('Cần Generate và xác nhận Skill Map ngành trước.');
  if (siteConfirmed) confirmBlockers.push('Website này đã xác nhận Industry.');
  if (!siteStep0?.industry_context_key) confirmBlockers.push('Website chưa bind vào Industry Context.');
  if (busy && pendingAction === 'confirm-site') confirmBlockers.push('Đang xác nhận…');
  const canConfirmSite = confirmBlockers.length === 0;
  const groupSummary = groupStep0Summary(
    members,
    overview,
    workspace?.key || workspaceKey || siteStep0?.industry_context_key,
    siteStep0,
    siteId,
  );
  // Step 0 Ready = backend membership confirm (not Catalog-only inference).
  const step0Ready = !!(siteStep0?.step0_ready) || groupSummary.selectedReady || groupSummary.groupComplete;
  const strategyBlockers = [];
  if (!knowledgeComplete) strategyBlockers.push('Thiếu 4 nhánh Industry Active.');
  if (!catalogReady) strategyBlockers.push('Thiếu Skill Map ngành đã xác nhận.');
  if (siteId) {
    if (!siteConfirmed && !groupSummary.selectedReady) strategyBlockers.push('Chưa xác nhận Industry cho website đang chọn.');
    if (!step0Ready) strategyBlockers.push('Website chưa Step 0 Ready — hoàn tất Industry Setup trước.');
  } else if (!groupSummary.groupComplete) {
    strategyBlockers.push(`Chưa hoàn tất Setup nhóm (${groupSummary.readyCount}/${groupSummary.memberCount || members.length} website sẵn sàng).`);
  }
  const canGoStrategy = strategyBlockers.length === 0;
  // Group complete: catalog ready + membership sites can be confirmed in one action (global).
  const setupBlockers = [];
  if (!knowledgeComplete) setupBlockers.push('Cần đủ 4 nhánh Active.');
  if (!catalogReady) setupBlockers.push('Cần Generate và xác nhận Skill Map ngành trước.');
  if (!onConfirmIndustrySetup) setupBlockers.push('Desktop chưa gắn hoàn tất Industry Setup nhóm.');
  if (busy && pendingAction === 'confirm-setup') setupBlockers.push('Đang xác nhận nhóm…');
  if (groupSummary.groupComplete) setupBlockers.push('Nhóm đã Step 0 Ready — không cần xác nhận lại.');
  const canCompleteSetup = setupBlockers.length === 0;
  const industryOptions = Array.isArray(industries) ? industries : [];
  const showDoneActionError = actionError && isScopedActionError(actionErrorScope || pendingAction, [
    'semantic-catalog', 'activate-catalog', 'recover-catalog', 'confirm-site', 'confirm-setup',
  ]);
  const pendingCatalogPersist = !!(runner?.pendingPersist && (
    runner?.pendingPersistType === 'skill_catalog'
    || runner?.parseErrorCode
    || phase === 'parse_error'
  ));
  const parseDetail = runner?.parseError || (phase === 'parse_error' ? phaseMsg : null);

  let catalogCta = null;
  if (catalogReady) {
    catalogCta = (
      <div className="banner ok small">
        Đã xác nhận Skill Map ngành · {catalog?.active?.node_count ?? reviewNodes.length ?? '—'} lãnh địa
        {catalog?.active?.catalog_revision != null ? ` · rev #${catalog.active.catalog_revision}` : ''}
      </div>
    );
  } else if (draftSemantic) {
    const activateDisabled = busy || runnerLive || !catalog?.can_activate;
    catalogCta = (
      <div className="stack small">
        <div className="banner warn small">
          Bản nháp Skill Map chờ xác nhận · {catalogDraft?.node_count ?? reviewNodes.length ?? '—'} lãnh địa
          {catalogDraft?.catalog_revision != null ? ` · rev #${catalogDraft.catalog_revision}` : ''}
          {catalogDraft?.synthesis_mode ? ` · ${catalogDraft.synthesis_mode}` : ''}
        </div>
        <button
          className="primary"
          disabled={activateDisabled}
          onClick={() => onActivateCatalog && onActivateCatalog(catalogDraft.catalog_revision)}
        >
          {buttonBusyLabel(pendingAction, 'activate-catalog', 'Xác nhận Skill Map ngành', 'Đang xác nhận…')}
        </button>
        <button
          type="button"
          disabled={!canRegenerateCatalog || busy || runnerLive}
          onClick={onGenerateSemanticCatalog}
        >
          {buttonBusyLabel(pendingAction, 'semantic-catalog', 'Generate lại (secondary)', 'Đang tổng hợp…')}
        </button>
        {activateDisabled && (
          <div className="muted small">
            {!catalog?.can_activate
              ? 'Bản nháp chưa phải semantic hoàn chỉnh (scaffold không kích hoạt được).'
              : 'Đang có tác vụ khác — chờ xong rồi xác nhận.'}
          </div>
        )}
      </div>
    );
  } else {
    catalogCta = (
      <div className="stack small">
        <div className="banner warn small">
          {draftScaffold
            ? 'Đã có khung dữ liệu tạm — cần Agent tổng hợp ngữ nghĩa trước khi xác nhận.'
            : 'Skill Map ngành giúp Agent định hướng nội dung và đánh giá website. Generate một lần cho cả ngành — không cần xác nhận website trước.'}
        </div>
        {pendingCatalogPersist && (
          <div className="banner error small" data-wiz-catalog-parse="1">
            <div><b>Skill Map chưa persist</b> — {parseDetail || 'Agent chưa trả Skill Catalog JSON hợp lệ (output đã lưu để recover).'}</div>
            {runner?.parseErrorCode && <div className="muted small">Mã: {runner.parseErrorCode}</div>}
            {runner?.lastConversationId && (
              <div className="muted small">Conversation: {String(runner.lastConversationId).slice(0, 8)}…</div>
            )}
            <div className="row wrap gap" style={{ marginTop: 8 }}>
              <button
                type="button"
                disabled={busy || runnerLive || !onRecoverPersist}
                onClick={onRecoverPersist}
                data-act="recover-skill-catalog"
              >
                {buttonBusyLabel(pendingAction, 'recover-catalog', 'Recover Persist', 'Đang recover…')}
              </button>
              <button
                className="primary"
                type="button"
                disabled={!canGenerate}
                onClick={onGenerateSemanticCatalog}
              >
                {buttonBusyLabel(pendingAction, 'semantic-catalog', 'Generate lại', 'Đang tổng hợp…')}
              </button>
            </div>
            <div className="muted small">Recover chỉ đọc conversation đã lưu — không gọi lại Provider. Nếu assistant text rỗng thì bắt buộc Generate lại.</div>
          </div>
        )}
        {!pendingCatalogPersist && (
          <button
            className="primary"
            disabled={!canGenerate}
            onClick={onGenerateSemanticCatalog}
          >
            {buttonBusyLabel(
              pendingAction,
              'semantic-catalog',
              draftScaffold ? 'Tổng hợp Skill Map ngành' : 'Generate Skill Map ngành',
              'Đang tổng hợp…',
            )}
          </button>
        )}
        {generateBlockers.map((r) => (
          <div key={r} className="muted small">Không Generate được: {r}</div>
        ))}
      </div>
    );
  }

  return (
    <div className="stack" data-wiz-branch="done">
      <div className="wiz-blurb">
        <h3>{step.title}</h3>
        <p className="muted">{step.blurb}</p>
      </div>
      {industryOptions.length > 1 && (
        <div className="card stack small" data-wiz-industry-pick="1">
          <b>Nhóm ngành (Industry Workspace)</b>
          <div className="muted small">Chọn Industry trong phạm vi tài khoản — không dùng Domain Selector.</div>
          <div className="row wrap gap">
            {industryOptions.map((ind) => (
              <button
                key={ind.key}
                type="button"
                className={(workspaceKey || workspace?.key) === ind.key ? 'primary' : ''}
                disabled={busy}
                onClick={() => onSelectIndustry && onSelectIndustry(ind.key)}
              >
                {ind.name || ind.key}
              </button>
            ))}
          </div>
        </div>
      )}
      {(runnerLive || pendingAction === 'semantic-catalog' || pendingAction === 'recover-catalog' || phase === 'error' || (draftSemantic && !catalogReady)) && (
        <ExecutionStrip
          runnerLive={runnerLive || pendingAction === 'semantic-catalog' || pendingAction === 'recover-catalog'}
          phase={phase || (pendingAction === 'semantic-catalog' ? 'preparing' : (draftSemantic ? 'catalog_draft_ready' : null))}
          phaseMsg={phaseMsg || (draftSemantic ? 'Đã lưu bản nháp Skill Map — chờ Manager xác nhận.' : null)}
          activity={activity}
          elapsed={elapsed}
          onCancel={onCancel}
          busy={busy}
        />
      )}
      {showDoneActionError && (
        <div className="banner error small" data-wiz-action-error="done">{actionError}</div>
      )}
      {!knowledgeComplete && (
        <div className="banner warn small">
          Chưa đủ 4 phần kiến thức — quay lại các bước còn thiếu.
        </div>
      )}
      <div className="card stack" data-wiz-catalog="1">
        <b>Skill Map ngành (định hướng kiến thức)</b>
        {!catalogReady && (
          <div className="muted small">
            Agent tổng hợp lãnh địa nội dung từ Industry Context — dùng chung cho mọi website cùng ngành.
          </div>
        )}
        {catalogCta}
        {reviewNodes.length > 0 && (
          <div className="stack small" data-wiz-catalog-review="1">
            <b>Cây kiến thức Skill Map{draftSemantic ? ' (bản nháp)' : ''}</b>
            <div className="row wrap gap skill-map-totals" data-wiz-catalog-totals="1">
              <span className="pill">{treeCounts.nodes} nodes</span>
              <span className="pill">{treeCounts.topics} topics</span>
              <span className="pill">{treeCounts.ideas} ideas</span>
            </div>
            <div className="row wrap gap">
              {reviewNodes.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  className={String(selectedNode?.id) === String(n.id) ? 'primary' : ''}
                  onClick={() => setSelectedNodeId(n.id)}
                >
                  {n.name}
                </button>
              ))}
            </div>
            <SkillTree node={selectedNode} />
            <div className="row wrap gap">
              <button
                type="button"
                disabled={busy}
                onClick={() => copyText(
                  skillCatalogToMarkdown(reviewCatalog, catalogMeta),
                  () => onCopyFeedback && onCopyFeedback('ok', 'Đã copy Markdown Skill Map'),
                  (m) => onCopyFeedback && onCopyFeedback('error', m),
                )}
              >
                Copy Markdown
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => copyText(
                  fullJson(reviewCatalog),
                  () => onCopyFeedback && onCopyFeedback('ok', 'Đã copy JSON Skill Map'),
                  (m) => onCopyFeedback && onCopyFeedback('error', m),
                )}
              >
                Copy JSON
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  exportJsonFile(
                    `skill-catalog-${catalogMeta.key || 'industry'}-rev${catalogMeta.revisionId || 'draft'}.json`,
                    reviewCatalog,
                  );
                  if (onCopyFeedback) onCopyFeedback('ok', 'Đã export JSON Skill Map đầy đủ');
                }}
              >
                Export JSON
              </button>
            </div>
            <details>
              <summary className="muted small">Chi tiết kỹ thuật (tuỳ chọn)</summary>
              <div className="muted small">
                status={status}
                {catalog?.synthesis_mode_draft ? ` · draft=${catalog.synthesis_mode_draft}` : ''}
                {catalog?.synthesis_mode_active ? ` · active=${catalog.synthesis_mode_active}` : ''}
                {reviewCatalog?.catalog_revision != null ? ` · rev=#${reviewCatalog.catalog_revision}` : ''}
              </div>
              <pre className="small" style={{ whiteSpace: 'pre-wrap', maxHeight: 280, overflow: 'auto' }}>
                {fullJson(reviewCatalog)}
              </pre>
            </details>
          </div>
        )}
      </div>
      <div className="card stack">
        <div><b>{displayName}</b></div>
        <div className="stack small">
          {members.map((s) => (
            <div key={s.site_id} className="muted">{s.domain}{s.main ? ' — domain chính' : ''}</div>
          ))}
        </div>
        <div className="stack small">
          {groupSummary.groupComplete ? (
            <div className="banner ok small">
              Đã sẵn sàng Master Strategy cho {groupSummary.readyCount} website trong nhóm.
            </div>
          ) : (
            <button className="primary" disabled={!canCompleteSetup} onClick={onConfirmIndustrySetup}>
              {buttonBusyLabel(pendingAction, 'confirm-setup', 'Xác nhận sẵn sàng cho nhóm website', 'Đang xác nhận nhóm…')}
            </button>
          )}
          {!groupSummary.groupComplete && setupBlockers.map((r) => (
            <div key={r} className="muted small">Cần xử lý trước khi tiếp tục: {r}</div>
          ))}
          {siteId && (
            <details>
              <summary className="muted small">Tuỳ chọn: xác nhận từng website</summary>
              <button disabled={!canConfirmSite || busy} onClick={onConfirmSite}>
                {buttonBusyLabel(pendingAction, 'confirm-site', 'Xác nhận Industry cho website này', 'Đang xác nhận…')}
              </button>
              {confirmBlockers.map((r) => (
                <div key={r} className="muted small">Chưa xác nhận website: {r}</div>
              ))}
            </details>
          )}
        </div>
        <div className="row wrap">
          {onGo && (
            <button
              className="primary"
              disabled={!canGoStrategy}
              onClick={() => onGo('master-strategy')}
            >
              Sang Master Strategy →
            </button>
          )}
          <button type="button" onClick={onManage}>Quản lý kiến thức ngành</button>
        </div>
        {strategyBlockers.map((r) => (
          <div key={r} className="muted small">Cần xử lý trước khi sang Strategy: {r}</div>
        ))}
      </div>
    </div>
  );
}

export function SetupWizard({
  stepId, setStepId, setModeManage,
  overview, proposal, pendingInit, workspace, workspaceMeta,
  displayName, siteId, siteLabel, siteStep0, completeness,
  busy, hydrating, pendingAction, actionError, actionErrorScope, runnerLive, provider, dataLanguage, coreActive, activeBranch,
  phase, phaseMsg, activity, elapsed, managerNotes, setManagerNotes, copyMsg,
  industries = [], workspaceKey = '', onSelectIndustry,
  onAutoGroup, onConfirmProposal, onGenerate, onActivateNext, onRegenerate,
  onCancel, onConfirmSite, onConfirmIndustrySetup, onGo, onCopyFeedback, onRefresh,
  onGenerateSemanticCatalog, onActivateCatalog, onRecoverPersist, runAction,
  runner = null,
}) {
  const progressId = workspace?.branches?.match?.active_id ? 'done'
    : workspace?.branches?.breakout?.active_id ? 'match'
      : workspace?.branches?.discovery?.active_id ? 'breakout'
        : workspace?.branches?.core?.active_id ? 'discovery'
          : (branchHasAny(workspace, 'core') || pendingInit || proposal?.status === 'confirmed' || workspace?.key) ? 'core'
            : 'group';
  // Unlock current view + progress so user can revisit completed steps; lock only far-future empty steps.
  const maxUnlocked = Math.max(stepIndex(stepId), stepIndex(progressId));

  return (
    <div className="stack wiz-shell" data-fnd="industry-wizard">
      <div className="row">
        <h2>Thiết lập Industry Context</h2>
        <span className="muted">Bước khởi tạo ngành — trước Master Strategy</span>
        <button type="button" disabled={!!pendingAction} onClick={onRefresh}>
          {hydrating ? 'Đang tải…' : 'Làm mới'}
        </button>
      </div>

      <WizardStepper
        stepId={stepId}
        onSelect={setStepId}
        lockedAfter={maxUnlocked}
      />

      {copyMsg && (
        <div className={`banner ${copyMsg.kind === 'error' ? 'error' : 'ok'} small`}>{copyMsg.text}</div>
      )}

      {hydrating && !workspace && stepId !== 'group' && (
        <div className="card skeleton" data-wiz-hydrate="1">Đang tải Industry Context…</div>
      )}

      {stepId === 'group' && (
        <GroupStep
          overview={overview}
          proposal={proposal}
          pendingInit={pendingInit}
          workspace={workspace}
          workspaceKey={workspaceKey}
          displayName={displayName}
          siteStep0={siteStep0}
          completeness={completeness}
          busy={busy}
          hydrating={hydrating}
          pendingAction={pendingAction}
          actionError={actionError}
          actionErrorScope={actionErrorScope}
          runnerLive={runnerLive}
          runner={runner}
          provider={provider}
          dataLanguage={dataLanguage}
          phase={phase}
          phaseMsg={phaseMsg}
          activity={activity}
          elapsed={elapsed}
          onAutoGroup={onAutoGroup}
          onConfirmProposal={onConfirmProposal}
          onContinue={() => setStepId('core')}
          onCancel={onCancel}
          runAction={runAction}
        />
      )}

      {BRANCH_STEP_IDS.includes(stepId) && (
        <BranchStepBody
          type={stepId}
          workspace={workspace}
          matchResearch={workspace?.match_research}
          workspaceMeta={workspaceMeta}
          busy={busy}
          hydrating={hydrating}
          pendingAction={pendingAction}
          actionError={actionError}
          actionErrorScope={actionErrorScope}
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
          onGenerate={onGenerate}
          onActivateNext={onActivateNext}
          onRegenerate={onRegenerate}
          onCancel={onCancel}
          onCopyFeedback={onCopyFeedback}
          onNextOnly={() => setStepId(stepId === 'match' ? 'done' : (
            stepId === 'core' ? 'discovery' : stepId === 'discovery' ? 'breakout' : 'match'
          ))}
        />
      )}

      {stepId === 'done' && (
        <DoneStep
          workspace={workspace}
          overview={overview}
          pendingInit={pendingInit}
          displayName={displayName}
          siteId={siteId}
          siteLabel={siteLabel}
          siteStep0={siteStep0}
          busy={busy}
          pendingAction={pendingAction}
          actionError={actionError}
          actionErrorScope={actionErrorScope}
          runnerLive={runnerLive}
          completeness={completeness}
          provider={provider}
          phase={phase}
          phaseMsg={phaseMsg}
          activity={activity}
          elapsed={elapsed}
          onCancel={onCancel}
          onConfirmSite={onConfirmSite}
          onConfirmIndustrySetup={onConfirmIndustrySetup}
          onGo={onGo}
          onManage={() => setModeManage(true)}
          onCopyFeedback={onCopyFeedback}
          onGenerateSemanticCatalog={onGenerateSemanticCatalog}
          onActivateCatalog={onActivateCatalog}
          onRecoverPersist={onRecoverPersist}
          runner={runner}
          industries={industries}
          workspaceKey={workspaceKey}
          onSelectIndustry={onSelectIndustry}
        />
      )}
    </div>
  );
}

export function ManageWorkspace({
  workspace, tab, setTab, busy, pendingAction, runnerLive, provider, coreActive,
  siteId, siteLabel, siteStep0, displayName, overview, pendingInit,
  onActivate, onRegenerate, onConfirmSite, onGo, onCopyFeedback, onBackWizard, copyMsg,
}) {
  const members = memberSitesFromWorkspace(workspace, overview, pendingInit);
  const knowledgeComplete = !!(siteStep0?.knowledge_complete || siteStep0?.completeness?.complete || workspace?.completeness?.complete);
  const catalogReady = !!(workspace?.skill_catalog?.semantic_ready || workspace?.skill_catalog?.confirmed || siteStep0?.catalog_ready);
  const catalogDraft = workspace?.skill_catalog?.draft || null;
  const draftSemantic = workspace?.skill_catalog?.status === 'semantic_draft'
    || workspace?.skill_catalog?.synthesis_mode_draft === 'semantic'
    || !!(catalogDraft && (catalogDraft.synthesis_mode === 'semantic' || workspace?.skill_catalog?.can_activate));
  const siteConfirmed = !!(siteStep0?.site_confirmed) || !!siteStep0?.confirmed_at;
  const groupSummary = groupStep0Summary(members, overview, workspace?.key, siteStep0, siteId);
  const step0Ready = !!(siteStep0?.step0_ready) || groupSummary.selectedReady || groupSummary.groupComplete;
  const confirmBlockers = [];
  if (!siteId) confirmBlockers.push('Chọn website trong phạm vi Manager.');
  if (!knowledgeComplete) confirmBlockers.push('Cần đủ 4 nhánh Active.');
  if (!catalogReady) confirmBlockers.push('Cần Generate và xác nhận Skill Map ngành trước.');
  if (siteConfirmed) confirmBlockers.push('Website này đã xác nhận Industry.');
  if (!siteStep0?.industry_context_key) confirmBlockers.push('Website chưa bind vào Industry Context.');
  const canConfirmSite = confirmBlockers.length === 0;
  const strategyBlockers = [];
  if (!knowledgeComplete) strategyBlockers.push('Thiếu 4 nhánh Industry Active.');
  if (!catalogReady) strategyBlockers.push(draftSemantic
    ? 'Skill Map còn bản nháp — cần xác nhận trước khi sang Master Strategy.'
    : 'Thiếu Skill Map ngành đã xác nhận.');
  if (siteId && !siteConfirmed && !groupSummary.selectedReady) strategyBlockers.push('Chưa xác nhận Industry cho website đang chọn.');
  if (!step0Ready) strategyBlockers.push('Chưa hoàn tất Industry Setup (Step 0) — không mở Master Strategy.');
  const canGoStrategy = strategyBlockers.length === 0;
  const branch = workspace?.branches?.[tab];
  const rev = selectedRevision(branch);
  const ctx = rev?.context || null;
  const hasDraft = (branch?.revisions || []).some((r) => !r.is_active);
  const canActivate = !!rev && !rev.is_active;
  const canRegen = !!provider && (tab === 'core' || coreActive);
  const [selectedNodeId, setSelectedNodeId] = React.useState(null);

  const meta = { key: workspace.key, name: workspace.name, revisionId: rev?.id, isActive: !!rev?.is_active };
  const markdown = !ctx ? ''
    : tab === 'core' ? coreToMarkdown(ctx, meta)
      : tab === 'match' ? matchToMarkdown(ctx, workspace.match_research, meta)
        : discoveryBreakoutToMarkdown(tab, ctx, meta);

  const catalogNodes = (catalogReady && workspace?.skill_catalog?.active?.nodes)
    || (draftSemantic && catalogDraft?.nodes)
    || [];
  const treeCounts = catalogTreeCounts(catalogNodes);
  const selectedNode = catalogNodes.find((n) => String(n.id) === String(selectedNodeId))
    || catalogNodes[0]
    || null;
  const overviewSites = [
    ...((overview?.industries || []).flatMap((ind) => ind.sites || [])),
    ...(overview?.step0_ready_sites || []),
    ...(overview?.bound_unconfirmed_sites || []),
    ...(overview?.items || []),
  ];
  const summaryById = Object.fromEntries(overviewSites.map((s) => [s.site_id, s]));
  const alignmentSites = members.map((s) => {
    const sum = summaryById[s.site_id] || {};
    const band = (sum.alignment && sum.alignment.band) || 'unsurveyed';
    const available = !!(sum.alignment && sum.alignment.available);
    return {
      site_id: s.site_id,
      domain: s.domain,
      label: s.domain,
      main: !!s.main,
      available,
      band,
      note: available
        ? `Phân bố zone: ${band}`
        : 'Chưa hoàn tất Keyword Foundation — chưa đặt lên bản đồ.',
    };
  });

  return (
    <div className="stack" data-fnd="industry-manage">
      <div className="row">
        <h2>{displayName || workspace.name}</h2>
        <span className={`pill ${catalogReady ? 'pill-ok' : draftSemantic ? 'pill-partial' : 'pill-warn'}`}>
          {catalogReady
            ? 'Industry Context đã thiết lập'
            : draftSemantic
              ? 'Skill Map bản nháp — chờ xác nhận'
              : 'Industry Context — chưa đủ Catalog'}
        </span>
        {onGo && (
          <button className="primary" disabled={!canGoStrategy} onClick={() => onGo('foundation')}>
            Sang Master Strategy →
          </button>
        )}
        <button type="button" onClick={onBackWizard}>Xem lại wizard</button>
      </div>
      {strategyBlockers.map((r) => (
        <div key={r} className="banner warn small">Chưa sang Master Strategy: {r}</div>
      ))}
      {alignmentSites.some((s) => s.available) && (
        <div className="card stack small">
          <b>Industry Alignment Map</b>
          <AlignmentMap sites={alignmentSites} />
        </div>
      )}
      {catalogNodes.length > 0 && (
        <div className="card stack">
          <b>Skill Map ngành ({draftSemantic && !catalogReady ? 'bản nháp' : 'định hướng kiến thức'})</b>
          <div className="row wrap gap skill-map-totals">
            <span className="pill">{treeCounts.nodes} nodes</span>
            <span className="pill">{treeCounts.topics} topics</span>
            <span className="pill">{treeCounts.ideas} ideas</span>
          </div>
          <div className="row wrap gap">
            {catalogNodes.map((n) => (
              <button
                key={n.id}
                type="button"
                className={String(selectedNode?.id) === String(n.id) ? 'primary' : ''}
                onClick={() => setSelectedNodeId(n.id)}
              >
                {n.name}
              </button>
            ))}
          </div>
          <SkillTree node={selectedNode} />
          {draftSemantic && !catalogReady && (
            <div className="muted small">Quay lại bước Sẵn sàng Master Strategy để Export JSON / Xác nhận Skill Map.</div>
          )}
        </div>
      )}
      <div className="card stack small">
        <b>Website trong nhóm</b>
        {members.map((s) => (
          <div key={s.site_id} className="muted">{s.domain}{s.main ? ' — domain chính' : ''}</div>
        ))}
        {siteId && (
          <div className="stack small">
            <button className="primary" disabled={!canConfirmSite || busy} onClick={onConfirmSite}>
              {buttonBusyLabel(pendingAction, 'confirm-site', `Xác nhận Industry cho ${siteLabel || 'website đang chọn'}`, 'Đang xác nhận…')}
            </button>
            {confirmBlockers.map((r) => (
              <div key={r} className="muted small">Chưa xác nhận website: {r}</div>
            ))}
          </div>
        )}
      </div>
      {copyMsg && (
        <div className={`banner ${copyMsg.kind === 'error' ? 'error' : 'ok'} small`}>{copyMsg.text}</div>
      )}
      <div className="row" role="tablist">
        {BRANCH_STEP_IDS.map((id) => (
          <button
            key={id}
            type="button"
            className={tab === id ? 'primary' : ''}
            onClick={() => setTab(id)}
          >
            {id.charAt(0).toUpperCase() + id.slice(1)}
          </button>
        ))}
      </div>
      <div className="card stack">
        <div className="row">
          <button disabled={!ctx || busy} onClick={() => copyText(markdown, () => onCopyFeedback('ok', 'Đã copy Markdown'), (m) => onCopyFeedback('error', m))}>Copy Markdown</button>
          <button disabled={!ctx || busy} onClick={() => copyText(fullJson(ctx), () => onCopyFeedback('ok', 'Đã copy JSON'), (m) => onCopyFeedback('error', m))}>Copy JSON</button>
          <button disabled={!ctx || busy} onClick={() => { exportJsonFile(`industry-${workspace.key}-${tab}-rev${rev.id}.json`, ctx); onCopyFeedback('ok', 'Đã export'); }}>Export JSON</button>
          {hasDraft && (
            <button className="primary" disabled={busy || !canActivate || (tab !== 'core' && !coreActive)} onClick={() => onActivate(tab)}>
              {buttonBusyLabel(pendingAction, `activate-${tab}`, 'Xác nhận bản nháp', 'Đang xác nhận…')}
            </button>
          )}
        </div>
        {ctx ? <BranchExplorer type={tab} ctx={ctx} matchResearch={workspace.match_research} /> : <div className="muted">Chưa có dữ liệu.</div>}
        <details>
          <summary className="muted small">Tuỳ chọn nâng cao</summary>
          <div className="row" style={{ marginTop: 8 }}>
            <button disabled={busy || runnerLive || !canRegen} onClick={() => onRegenerate(tab)}>Generate lại {tab}</button>
          </div>
          <details>
            <summary className="muted small">Raw JSON</summary>
            <pre className="small" style={{ whiteSpace: 'pre-wrap', maxHeight: 360, overflow: 'auto' }}>{fullJson(ctx)}</pre>
          </details>
        </details>
      </div>
    </div>
  );
}
