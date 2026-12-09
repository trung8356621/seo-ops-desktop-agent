import React from 'react';
import {
  CoreKnowledgeExplorer,
  DiscoveryBreakoutExplorer,
  MatchExplorer,
} from './KnowledgeExplorer';
import {
  WIZARD_STEPS,
  BRANCH_STEP_IDS,
  branchActionMode,
  branchHasAny,
  memberSitesFromWorkspace,
  resolveSiteLabel,
  stepIndex,
} from './wizardSteps';
import { selectedRevisionHelpers } from './branchActions';

const { selectedRevision, fullJson, copyText, exportJsonFile, coreToMarkdown, discoveryBreakoutToMarkdown, matchToMarkdown } = selectedRevisionHelpers;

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
  return (
    <div className={`banner ${phase === 'error' ? 'error' : runnerLive ? 'warn' : 'ok'} small`} data-wiz-exec="1">
      <div className="row">
        <b>{runnerLive ? 'Agent đang chạy…' : (phaseMsg || phase || '—')}</b>
        {elapsed && <span className="muted">{elapsed}</span>}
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
  type, workspace, matchResearch, workspaceMeta, busy, runnerLive, provider, coreActive,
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
        runnerLive={runnerLive && (mode === 'running' || activeBranch === type)}
        phase={phase}
        phaseMsg={phaseMsg}
        activity={activity}
        elapsed={elapsed}
        onCancel={onCancel}
        busy={busy}
      />

      {mode === 'missing' && (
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
          {type !== 'core' && coreActive && runnerLive && (
            <div className="banner warn small">Agent đang tạo Discovery / Breakout / Match — vui lòng đợi.</div>
          )}
          <div className="row">
            <button
              className="primary"
              disabled={busy || runnerLive || !canGen}
              onClick={() => onGenerate(type)}
              data-act={`generate-${type}`}
            >
              {type === 'core' ? 'Bắt đầu hiểu ngành nghề' : `Tạo ${stepMeta?.title?.split('—')[0]?.trim() || type}`}
            </button>
          </div>
        </div>
      )}

      {mode === 'running' && (
        <div className="card stack">
          <div className="muted">Đang chờ Agent hoàn tất… Có thể chuyển menu — tiến trình được giữ.</div>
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
                Xác nhận & Tiếp theo
              </button>
            )}
            {mode === 'active' && (
              <button className="primary" type="button" onClick={onNextOnly} data-act={`next-${type}`}>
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
                Generate lại {type}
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
    </div>
  );
}

function GroupStep({
  overview, proposal, pendingInit, workspace, displayName,
  busy, runnerLive, provider, phase, phaseMsg, activity, elapsed,
  onAutoGroup, onConfirmProposal, onContinue, onCancel,
}) {
  const step = WIZARD_STEPS[0];
  const confirmed = proposal?.status === 'confirmed' || !!workspace?.key || !!pendingInit?.key;
  const draft = proposal?.status === 'draft';
  const members = memberSitesFromWorkspace(workspace, overview, pendingInit);

  return (
    <div className="stack" data-wiz-branch="group">
      <div className="wiz-blurb">
        <h3>{step.title}</h3>
        <p className="muted">{step.blurb}</p>
      </div>

      <ExecutionStrip
        runnerLive={runnerLive && (phase === 'preparing' || phase === 'running' || phase === 'saving')}
        phase={phase}
        phaseMsg={phaseMsg}
        activity={activity}
        elapsed={elapsed}
        onCancel={onCancel}
        busy={busy}
      />

      {!confirmed && !draft && (
        <div className="card stack">
          <div className="muted">Agent sẽ đề xuất cách gom website cùng ngành.</div>
          {!provider && <div className="banner warn small">Chọn AI Provider trên thanh công cụ trước.</div>}
          <div className="row">
            <button className="primary" disabled={busy || runnerLive || !provider} onClick={onAutoGroup} data-act="auto-group">
              Phân nhóm website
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
            <button className="primary" disabled={busy} onClick={onConfirmProposal}>Xác nhận nhóm & Tiếp theo</button>
          </div>
        </div>
      )}

      {confirmed && (
        <div className="card stack">
          <div className="row">
            <b>{displayName !== '—' ? displayName : (workspace?.name || pendingInit?.name || 'Nhóm ngành')}</b>
            <span className="pill pill-ok">Đã xác nhận</span>
          </div>
          <div className="stack small">
            {members.length === 0 ? (
              <div className="muted">Chưa có danh sách website thành viên.</div>
            ) : members.map((s) => (
              <div key={s.site_id} className="muted">
                {s.domain}{s.main ? ' — domain chính' : ''}
              </div>
            ))}
          </div>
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
  busy, completeness, onConfirmSite, onGo, onManage,
}) {
  const step = WIZARD_STEPS[5];
  const members = memberSitesFromWorkspace(workspace, overview, pendingInit);
  const fourOk = BRANCH_STEP_IDS.every((t) => workspace?.branches?.[t]?.active_id);
  const siteReady = !!siteStep0?.ready;
  const canConfirmSite = !!(siteId && siteStep0 && !siteStep0.ready && siteStep0.industry_context_key && siteStep0.completeness?.complete);

  return (
    <div className="stack" data-wiz-branch="done">
      <div className="wiz-blurb">
        <h3>{step.title}</h3>
        <p className="muted">{step.blurb}</p>
      </div>
      <div className={`banner ${fourOk ? 'ok' : 'warn'} small`}>
        {fourOk
          ? 'Đã có đủ Core, Discovery, Breakout và Match.'
          : 'Chưa đủ 4 phần kiến thức — quay lại các bước còn thiếu.'}
      </div>
      <div className="card stack">
        <div><b>{displayName}</b></div>
        <div className="stack small">
          {members.map((s) => (
            <div key={s.site_id} className="muted">{s.domain}{s.main ? ' — domain chính' : ''}</div>
          ))}
        </div>
        {siteId && (
          <div className="stack small">
            <div>
              Website đang chọn: <b>{siteLabel || `site:${siteId}`}</b>
              {' '}
              {siteReady
                ? <span className="pill pill-ok">Sẵn sàng Master Strategy</span>
                : <span className="pill pill-partial">Chưa xác nhận cho website này</span>}
            </div>
            {canConfirmSite && (
              <button className="primary" disabled={busy} onClick={onConfirmSite}>
                Xác nhận Industry cho website này
              </button>
            )}
            {!fourOk && (
              <div className="muted small">Cần đủ 4 phần active trước khi xác nhận website.</div>
            )}
          </div>
        )}
        <div className="row">
          {onGo && (
            <button
              className="primary"
              disabled={siteId ? !siteReady : !fourOk}
              onClick={() => onGo('foundation')}
            >
              Sang Master Strategy →
            </button>
          )}
          <button type="button" onClick={onManage}>Quản lý kiến thức ngành</button>
        </div>
        <div className="muted small">
          Industry Context dùng chung cho cả nhóm — không lặp lại quy trình cho từng website đã thuộc nhóm.
          {completeness ? ` · Trạng thái: C${completeness.core ? '✓' : '·'} D${completeness.discovery ? '✓' : '·'} B${completeness.breakout ? '✓' : '·'} M${completeness.match ? '✓' : '·'}` : ''}
        </div>
      </div>
    </div>
  );
}

export function SetupWizard({
  stepId, setStepId, setModeManage,
  overview, proposal, pendingInit, workspace, workspaceMeta,
  displayName, siteId, siteLabel, siteStep0, completeness,
  busy, runnerLive, provider, coreActive, activeBranch,
  phase, phaseMsg, activity, elapsed, managerNotes, setManagerNotes, copyMsg,
  onAutoGroup, onConfirmProposal, onGenerate, onActivateNext, onRegenerate,
  onCancel, onConfirmSite, onGo, onCopyFeedback, onRefresh,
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
        <button disabled={busy} onClick={onRefresh}>Làm mới</button>
      </div>

      <WizardStepper
        stepId={stepId}
        onSelect={setStepId}
        lockedAfter={maxUnlocked}
      />

      {copyMsg && (
        <div className={`banner ${copyMsg.kind === 'error' ? 'error' : 'ok'} small`}>{copyMsg.text}</div>
      )}

      {stepId === 'group' && (
        <GroupStep
          overview={overview}
          proposal={proposal}
          pendingInit={pendingInit}
          workspace={workspace}
          displayName={displayName}
          busy={busy}
          runnerLive={runnerLive}
          provider={provider}
          phase={phase}
          phaseMsg={phaseMsg}
          activity={activity}
          elapsed={elapsed}
          onAutoGroup={onAutoGroup}
          onConfirmProposal={onConfirmProposal}
          onContinue={() => setStepId('core')}
          onCancel={onCancel}
        />
      )}

      {BRANCH_STEP_IDS.includes(stepId) && (
        <BranchStepBody
          type={stepId}
          workspace={workspace}
          matchResearch={workspace?.match_research}
          workspaceMeta={workspaceMeta}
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
          completeness={completeness}
          onConfirmSite={onConfirmSite}
          onGo={onGo}
          onManage={() => setModeManage(true)}
        />
      )}
    </div>
  );
}

export function ManageWorkspace({
  workspace, tab, setTab, busy, runnerLive, provider, coreActive,
  siteId, siteLabel, siteStep0, displayName, overview, pendingInit,
  onActivate, onRegenerate, onConfirmSite, onGo, onCopyFeedback, onBackWizard, copyMsg,
}) {
  const members = memberSitesFromWorkspace(workspace, overview, pendingInit);
  const siteReady = !!siteStep0?.ready;
  const canConfirmSite = !!(siteId && siteStep0 && !siteStep0.ready && siteStep0.industry_context_key && siteStep0.completeness?.complete);
  const branch = workspace?.branches?.[tab];
  const rev = selectedRevision(branch);
  const ctx = rev?.context || null;
  const hasDraft = (branch?.revisions || []).some((r) => !r.is_active);
  const canActivate = !!rev && !rev.is_active;
  const canRegen = !!provider && (tab === 'core' || coreActive);

  const meta = { key: workspace.key, name: workspace.name, revisionId: rev?.id, isActive: !!rev?.is_active };
  const markdown = !ctx ? ''
    : tab === 'core' ? coreToMarkdown(ctx, meta)
      : tab === 'match' ? matchToMarkdown(ctx, workspace.match_research, meta)
        : discoveryBreakoutToMarkdown(tab, ctx, meta);

  return (
    <div className="stack" data-fnd="industry-manage">
      <div className="row">
        <h2>{displayName || workspace.name}</h2>
        <span className="pill pill-ok">Industry Context đã thiết lập</span>
        {onGo && (
          <button className="primary" disabled={siteId ? !siteReady : false} onClick={() => onGo('foundation')}>
            Sang Master Strategy →
          </button>
        )}
        <button type="button" onClick={onBackWizard}>Xem lại wizard</button>
      </div>
      <div className="card stack small">
        <b>Website trong nhóm</b>
        {members.map((s) => (
          <div key={s.site_id} className="muted">{s.domain}{s.main ? ' — domain chính' : ''}</div>
        ))}
        {siteId && canConfirmSite && (
          <button className="primary" disabled={busy} onClick={onConfirmSite}>
            Xác nhận Industry cho {siteLabel || 'website đang chọn'}
          </button>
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
              Xác nhận bản nháp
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
