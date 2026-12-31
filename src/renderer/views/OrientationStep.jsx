import { expansionGate } from '../../shared/strategy-expansion.js';
import React, { useEffect, useMemo, useState } from 'react';
import { api, unwrap } from '../api';
import { RadarChart } from './industry/charts/RadarChart';
import { selectedRevisionHelpers } from './industry/branchActions';
import {
  strategicNodeIdsFromDirections,
  buildStrategicRadarAxes,
  buildMasterStrategyExport,
  masterStrategyToMarkdown,
} from '../../shared/master-strategy-presentation.js';

function emptyOrientation() {
  return { name: '', goal: '', objective: 'Traffic', audience: '', content_scope: '', reason: '', supports_product: false, content_ideas: ['', '', '', '', ''], selected: true };
}

const PHASE_LABEL = {
  preparing: 'Preparing',
  loading_context: 'Loading Context',
  connecting_provider: 'Connecting Provider',
  agent_running: 'Agent running',
  validating: 'Validating',
  persisting: 'Persisting',
  review: 'Review',
  cancelled: 'Đã dừng',
  error: 'Error',
  parse_error: 'Parse error',
};

const DIR_FIELDS = [
  ['name', 'Tên chủ đề chiến lược'],
  ['objective', 'Mục tiêu SEO (GEO/Traffic/Conversion/Other)'],
  ['audience', 'Đối tượng mục tiêu'],
  ['goal', 'Mục tiêu phát triển'],
  ['content_scope', 'Phạm vi nội dung'],
  ['reason', 'Lý do đề xuất'],
];

function FieldLabel({ children }) {
  return <span className="ms-field-label">{children}</span>;
}

/** What the server says about the Content Ideas of a topic (too few, or only there to fill a number). */
function IdeaWarnings({ warnings, name = null, withName = false }) {
  const list = (warnings || []).filter((w) => name == null || w.direction === name);
  return list.map((w, i) => <div key={`${w.direction}-${i}`} className="banner warn small" data-idea-warning={w.direction}>{withName ? <b>{w.direction}: </b> : null}{w.message}{(w.filler || []).length > 0 ? ` (${w.filler.join(' · ')})` : ''}</div>);
}

function DirectionCard({
  d, index, ideaWarnings, confirmed, busy, orientLive, provider, editing, ideasOpen,
  nodeName, onToggleSelect, onPatch, onIdea, onToggleEdit, onToggleIdeas, onRegen,
}) {
  const written = (d.content_ideas || []).slice(0, 5);
  const count = written.filter((x) => x && String(x).trim()).length;
  const nodes = d.skill_node_ids || [];
  const canEdit = editing && !confirmed;
  // Empty rows only while editing, for the person to fill in.
  const ideas = canEdit ? Array.from({ length: 5 }, (_, k) => written[k] || '') : written;

  return (
    <div className={`card stack small ms-dir-card${d.selected === false ? ' is-deselected' : ''}`} data-orientation={index}>
      <div className="row between">
        <label className="row small">
          <input type="checkbox" checked={d.selected !== false} disabled={confirmed} onChange={(e) => onToggleSelect(e.target.checked)} />
          Chọn chủ đề chiến lược vào Strategic Skill Map
        </label>
        <div className="row wrap">
          {!confirmed && (
            <button disabled={busy || orientLive} onClick={onToggleEdit} data-act={`edit-orientation-${index}`}>
              {canEdit ? 'Xong chỉnh sửa' : 'Chỉnh sửa'}
            </button>
          )}
          <button
            disabled={confirmed || busy || orientLive || !provider}
            onClick={onRegen}
            data-act={`regen-orientation-${index}`}
          >
            Generate lại chủ đề
          </button>
          <button onClick={onToggleIdeas} data-act={`toggle-ideas-${index}`}>
            {ideasOpen ? 'Thu gọn ví dụ' : `Xem ${count}/5 ví dụ`}
          </button>
        </div>
      </div>

      {DIR_FIELDS.map(([key, label]) => (
        <div key={key} className="stack" style={{ gap: 2 }}>
          <FieldLabel>{label}</FieldLabel>
          {canEdit ? (
            key === 'name' || key === 'objective' || key === 'audience' ? (
              <input value={d[key] || ''} onChange={(e) => onPatch({ [key]: e.target.value })} />
            ) : (
              <textarea rows={2} value={d[key] || ''} onChange={(e) => onPatch({ [key]: e.target.value })} />
            )
          ) : (
            <div className="ms-field-value">{(d[key] && String(d[key]).trim()) || <span className="muted">—</span>}</div>
          )}
        </div>
      ))}

      <div className="stack" style={{ gap: 2 }}>
        <FieldLabel>Hỗ trợ phát triển sản phẩm</FieldLabel>
        {canEdit ? (
          <label className="row small" style={{ gap: 6 }}>
            <input
              type="checkbox"
              checked={d.supports_product === true}
              onChange={(e) => onPatch({ supports_product: e.target.checked })}
              data-orient-supports-product={index}
            />
            Hỗ trợ phát triển sản phẩm
          </label>
        ) : (
          <div className="ms-field-value">
            {d.supports_product === true
              ? <span className="pill pill-ok">Có</span>
              : (d.supports_product === false ? <span className="pill">Không</span> : <span className="muted">Chưa thiết lập</span>)}
          </div>
        )}
      </div>

      <div className="stack" style={{ gap: 4 }}>
        <FieldLabel>Skill Nodes liên quan</FieldLabel>
        {nodes.length ? (
          <div className="row wrap gap">{nodes.map((id) => <span key={id} className="tag">{nodeName(id)}</span>)}</div>
        ) : (
          <div className="muted small">—</div>
        )}
        {(d.skill_node_reasons || []).length > 0 && (
          <div className="stack small">
            {(d.skill_node_reasons || []).slice(0, 8).map((r) => (
              <div key={r.node_id} className="muted small"><b>{nodeName(r.node_id)}:</b> {r.reason}</div>
            ))}
          </div>
        )}
      </div>

      {ideasOpen && (
        <div className="stack small" data-orient="ideas">
          <FieldLabel>Ví dụ bài viết · {count}/5</FieldLabel>
          <IdeaWarnings warnings={ideaWarnings} name={d.name} />
          {ideas.map((idea, k) => (
            <div key={k} className="stack" style={{ gap: 2 }}>
              <FieldLabel>Idea {k + 1}</FieldLabel>
              {canEdit ? (
                <input value={idea} onChange={(e) => onIdea(k, e.target.value)} />
              ) : (
                <div className="ms-field-value">{(idea && String(idea).trim()) || <span className="muted">—</span>}</div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Step 1 — Generate / review / confirm 5 Directions × 5 Ideas + Skill Nodes.
 * Owned by Master Strategy. Reuses foundation.proposeOrientations / orientationSave / orientationConfirm.
 */
/**
 * Accumulated topic registry: once confirmed, research and Generate only PROPOSE additions. Approved topics keep
 * their ids, content and status; nothing is replaced or paused. The Owner adds the new ones explicitly.
 */
function ProposedAdditions({ proposal, topics, busy, canPropose, onPropose, onAdd, onDismiss, locked = null }) {
  const fresh = (proposal && proposal.new) || [];
  const rejectedRefs = (proposal && proposal.gap_refs_rejected) || [];
  const existing = (proposal && proposal.already_in_registry) || [];
  return (
    <div className="card stack small" data-ms="proposed-additions" data-ms-proposed={fresh.length}>
      <div className="row between wrap">
        <b>Chủ đề đã duyệt: {topics ? topics.total : '—'}{topics && topics.paused ? ` (${topics.paused} tạm dừng)` : ''}</b>
        <button type="button" disabled={busy || !canPropose || !!locked} title={locked || undefined} onClick={onPropose} data-act="propose-additions">Đề xuất chủ đề bổ sung</button>
      </div>
      {locked && <div className="muted" data-ms="expansion-locked">{locked}</div>}
      <div className="muted">Đề xuất mới không thay thế hay tạm dừng chủ đề đã duyệt; Keyword Foundation và Planning giữ nguyên liên kết.</div>
      {proposal && (
        <div className="stack">
          {fresh.length === 0 && <div className="muted" data-ms-proposed-empty="1">Đề xuất gần nhất không có chủ đề mới.</div>}
          {fresh.map((d, i) => <div key={`${d.name}-${i}`} className="row wrap" data-ms-proposed-new={d.name}><span className="pill pill-partial">Mới</span><b>{d.name}</b>{d.goal ? <span className="muted">· {d.goal}</span> : null}</div>)}
          <IdeaWarnings warnings={proposal.idea_warnings} withName />
          {existing.length > 0 && <div className="muted" data-ms-proposed-existing={existing.length}>Đã có trong Master Strategy (bỏ qua): {existing.map((e) => e.name).join(', ')}</div>}
          {fresh.map((d, i) => (d.depends_on_gaps || []).length > 0 && <div key={`g-${i}`} className="banner warn small" data-ms-proposed-gaps={d.name}>{d.name} dựa trên khoảng trống bằng chứng: {d.depends_on_gaps.join(', ')}</div>)}
          {rejectedRefs.length > 0 && <div className="muted" data-ms-gap-refs-rejected={rejectedRefs.length}>Bỏ tham chiếu không hợp lệ: {rejectedRefs.map((r) => `${r.topic} → ${r.ref} (${r.reason === 'no_approved_research' ? 'chưa có nghiên cứu được duyệt' : 'không phải khoảng trống của snapshot hiện hành'})`).join('; ')}</div>}
          <div className="row">
            {fresh.length > 0 && <button type="button" className="primary" disabled={busy || !!locked} title={locked || undefined} onClick={onAdd} data-act="add-proposed">Thêm {fresh.length} chủ đề mới vào Master Strategy</button>}
            {onDismiss && <button type="button" disabled={busy} onClick={onDismiss} data-act="dismiss-proposed">Bỏ đề xuất này</button>}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Proposed Master Strategy additions for an already confirmed strategy (shown outside the orientation step, which
 * only renders while orientation is pending). Approved topics keep their IDs; a proposal is only added on Owner action.
 */
export function StrategyAdditions({ siteId, status, dataLanguage, provider, providerKind, busy, runner, act, onRefresh, onLocalError }) {
  if (!(status && status.strategy_init && status.strategy_init.state === 'confirmed')) return null;
  const orientRunner = runner && runner.kind === 'foundation.orientations' ? runner : null;
  const orientLive = !!(orientRunner && (orientRunner.live || orientRunner.status === 'running'));
  const refresh = (r) => { if (r && onRefresh) onRefresh({ keepMsg: true }); return r; };
  const current = ((status.strategy_init.draft && status.strategy_init.draft.directions) || []).filter((d) => d && d.name && d.selected !== false);
  const gate = expansionGate(status);
  return (
    <div data-ms="strategy-additions">
      <ProposedAdditions
        locked={gate.allowed ? null : `Chưa thể mở rộng chủ đề: ${gate.missing.join('; ')}.`}
        proposal={status.strategy_init.proposed_additions}
        topics={status.strategy && status.strategy.topics_summary}
        busy={busy || orientLive}
        canPropose={!!provider && !!status.strategy_init.can_start_orientations}
        onPropose={() => act(
          () => unwrap(api.foundation.proposeOrientations({ siteId, dataLanguage, provider, providerKind, additions: true, current })),
          'Đã đề xuất chủ đề bổ sung (chưa thêm vào Master Strategy).',
        ).then(refresh).catch((e) => { if (onLocalError) onLocalError(e.message || String(e)); })}
        onAdd={() => act(() => unwrap(api.foundation.orientationConfirm(siteId)), 'Đã thêm chủ đề mới. Chủ đề đã duyệt giữ nguyên ID và nội dung.').then(refresh)}
        onDismiss={() => act(() => unwrap(api.foundation.orientationDismissAdditions(siteId)), 'Đã bỏ đề xuất. Master Strategy giữ nguyên.').then(refresh)}
      />
    </div>
  );
}

export function OrientationStep({
  siteId,
  siteLabel = null,
  siteContext = null,
  dataLanguage,
  provider,
  providerKind = null,
  status,
  busy,
  act,
  runner = null,
  onRefresh,
  onGo,
  onConfirmed,
  confirmLabel = 'Xác nhận Master Strategy',
  localError = null,
  onLocalError = null,
}) {
  const draft = (status.strategy_init && status.strategy_init.draft) || { directions: [] };
  const [dirs, setDirs] = useState(() => (draft.directions && draft.directions.length ? draft.directions : []));
  const [scopeReasons, setScopeReasons] = useState(() => draft.skill_node_reasons || []);
  const [ideasOpen, setIdeasOpen] = useState({});
  const [editing, setEditing] = useState({});
  const [exportMsg, setExportMsg] = useState(null);
  const confirmed = status.strategy_init && status.strategy_init.state === 'confirmed';
  const catalog = (status.strategy_init && status.strategy_init.skill_catalog)
    || (status.industry_init && status.industry_init.skill_catalog)
    || null;
  const catalogNodes = (catalog && catalog.active && catalog.active.nodes) || [];
  const nodeName = (id) => {
    const n = catalogNodes.find((x) => x.id === id);
    return n ? n.name : id;
  };
  useEffect(() => {
    const d = status.strategy_init && status.strategy_init.draft && status.strategy_init.draft.directions;
    if (d && d.length) setDirs(d);
    const reasons = status.strategy_init && status.strategy_init.draft && status.strategy_init.draft.skill_node_reasons;
    if (Array.isArray(reasons)) setScopeReasons(reasons);
  }, [status.strategy_init, siteId]);

  const strategicIds = useMemo(() => strategicNodeIdsFromDirections(dirs), [dirs]);
  const setDir = (i, patch) => setDirs((list) => list.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  const setIdea = (i, k, v) => setDirs((list) => list.map((d, j) => {
    if (j !== i) return d;
    const ideas = Array.from({ length: 5 }, (_, n) => (d.content_ideas || [])[n] || '');
    ideas[k] = v;
    return { ...d, content_ideas: ideas };
  }));
  const draftPayload = () => ({
    directions: dirs,
    skill_node_ids: strategicIds,
    skill_node_reasons: scopeReasons,
  });

  const radarAxes = useMemo(() => buildStrategicRadarAxes({
    catalogNodes,
    strategicIds,
    coverageNodes: null, // Actual Skill Map only after Keyword Foundation
  }), [catalogNodes, strategicIds]);

  const canStart = !!(status.strategy_init && status.strategy_init.can_start_orientations);
  const orientRunner = runner && runner.kind === 'foundation.orientations' ? runner : null;
  const orientLive = !!(orientRunner && (orientRunner.live || orientRunner.status === 'running'));
  const phase = confirmed ? 'confirmed' : (dirs.length ? 'review' : (busy || orientLive ? 'generating' : 'idle'));
  const phaseKey = orientRunner && orientRunner.phase ? orientRunner.phase : (busy || orientLive ? 'agent_running' : null);
  const phaseMsg = (orientRunner && orientRunner.message)
    || (phaseKey ? PHASE_LABEL[phaseKey] : null);
  const errText = orientLive
    ? null
    : (localError || (orientRunner && (orientRunner.error || orientRunner.parseError)) || null);
  const activity = (orientRunner && Array.isArray(orientRunner.activity) ? orientRunner.activity : []).slice(-8);

  const exportPayload = useMemo(() => buildMasterStrategyExport({
    siteId,
    siteLabel,
    siteContext,
    status,
    draft: { ...draft, directions: dirs, skill_node_ids: strategicIds, skill_node_reasons: scopeReasons },
    directions: dirs,
    catalog,
    strategicScopeIds: strategicIds,
  }), [siteId, siteLabel, siteContext, status, draft, dirs, strategicIds, scopeReasons, catalog]);

  const runGenerate = (req, okMsg) => act(
    () => unwrap(api.foundation.proposeOrientations({
      siteId, dataLanguage, provider, providerKind, ...req,
    })),
    okMsg,
  ).then((r) => {
    if (r && onRefresh) return onRefresh({ keepMsg: true });
    return r;
  }).catch((e) => {
    if (onLocalError) onLocalError(e.message || String(e));
    throw e;
  });

  const runCancel = () => unwrap(api.foundation.orientationsCancel(siteId)).catch((e) => {
    if (onLocalError) onLocalError(e.message || String(e));
  });

  const runRecover = () => act(
    () => unwrap(api.foundation.recoverOrientations({
      siteId,
      dataLanguage,
      provider,
      conversationId: (orientRunner && (orientRunner.lastConversationId || orientRunner.conversationId)) || null,
    })),
    'Đã recover bản nháp Directions từ conversation (chưa xác nhận).',
  ).then((r) => (r && onRefresh ? onRefresh({ keepMsg: true }) : r));

  const copyMd = () => {
    setExportMsg(null);
    selectedRevisionHelpers.copyText(
      masterStrategyToMarkdown(exportPayload),
      () => setExportMsg('Đã copy Markdown Master Strategy'),
      (m) => setExportMsg(m || 'Copy Markdown thất bại'),
    );
  };
  const copyJson = () => {
    setExportMsg(null);
    selectedRevisionHelpers.copyText(
      selectedRevisionHelpers.fullJson(exportPayload),
      () => setExportMsg('Đã copy JSON Master Strategy'),
      (m) => setExportMsg(m || 'Copy JSON thất bại'),
    );
  };
  const exportJson = () => {
    setExportMsg(null);
    const file = `master-strategy-site-${siteId || 'x'}.json`;
    selectedRevisionHelpers.exportJsonFile(file, exportPayload);
    setExportMsg(`Đã export ${file}`);
  };

  return (
    <div className="card stack" data-ms="orientation-step" data-fnd="step1" data-orient-phase={phase}>
      <div className="row between">
        <b>Master Strategy — 5 chủ đề chiến lược × 5 ví dụ bài viết</b>
        <span className="pill">{confirmed ? `Đã xác nhận · v${status.strategy_init.confirmed_version}` : (busy || orientLive ? 'Đang Generate…' : (dirs.length ? 'Chờ xác nhận' : 'Chưa Generate'))}</span>
      </div>
      <div className="muted small">
        Agent đề xuất 5 chủ đề chiến lược × 5 ví dụ bài viết + Skill Nodes từ Official Site Context, Industry Context, Website Direction và Skill Catalog.
        Xác nhận tại đây để mở Keyword Foundation. Không tạo bài viết, keyword hay chủ đề từ các ví dụ này.
      </div>
      {!canStart && !confirmed && (
        <div className="banner warn small">
          Chưa đủ điều kiện Generate chủ đề chiến lược — cần Industry Context và bản đồ kỹ năng ngành đã xác nhận.
          {onGo && <button className="primary" style={{ marginLeft: 8 }} onClick={() => onGo('industry')}>Mở Industry Context</button>}
        </div>
      )}
      {(busy || orientLive || phaseMsg) && (
        <div className="banner small" data-orient="progress">
          <div><b>{PHASE_LABEL[phaseKey] || phaseMsg || 'Đang tạo chủ đề'}</b>{phaseMsg && phaseMsg !== PHASE_LABEL[phaseKey] ? ` — ${phaseMsg}` : ''}</div>
          <div className="muted small">Giữ website này; chuyển menu rồi quay lại vẫn giữ tiến trình / lỗi đã lưu.</div>
          {activity.length > 0 && (
            <details className="small">
              <summary>Tiến trình ({activity.length})</summary>
              <ul>{activity.map((a, i) => <li key={`${a.at}-${i}`}>{a.message || a.phase}</li>)}</ul>
            </details>
          )}
        </div>
      )}
      {errText && (
        <div className="banner warn small stack" data-orient="error">
          <div><b>Generate thất bại</b> — {errText}</div>
          <div className="row wrap">
            <button
              className="primary"
              disabled={busy || orientLive || !provider || confirmed || !canStart}
              onClick={() => { if (onLocalError) onLocalError(null); return runGenerate({}, 'Đã Generate 5 Direction.'); }}
              data-act="retry-orientations"
            >
              Retry Generate
            </button>
            {(orientRunner && (orientRunner.pendingPersist || orientRunner.lastConversationId || orientRunner.conversationId)) && (
              <button disabled={busy || orientLive || !provider} onClick={() => { if (onLocalError) onLocalError(null); return runRecover(); }} data-act="recover-orientations">
                Recover từ conversation
              </button>
            )}
          </div>
        </div>
      )}
      <div className="row wrap">
        <button
          className="primary"
          disabled={busy || orientLive || !provider || confirmed || !canStart}
          onClick={() => { if (onLocalError) onLocalError(null); return runGenerate({}, 'Đã Generate 5 chủ đề chiến lược.'); }}
          data-act="gen-orientations"
        >
          {dirs.length ? 'Generate lại 5 chủ đề' : 'Generate 5 chủ đề'}
        </button>
        {(busy || orientLive) && (
          <button type="button" onClick={runCancel} data-act="cancel-orientations">
            Dừng
          </button>
        )}
        <button
          disabled={busy || orientLive || confirmed || !dirs.length}
          onClick={() => act(() => unwrap(api.foundation.orientationSave(siteId, draftPayload())), 'Đã lưu bản nháp định hướng.').then((r) => r && onRefresh && onRefresh({ keepMsg: true }))}
          data-act="save-orientations"
        >
          Lưu chỉnh sửa
        </button>
        <button
          className="primary"
          disabled={busy || orientLive || confirmed || !dirs.some((d) => d.selected !== false && d.name.trim())}
          onClick={() => act(
            () => unwrap(api.foundation.orientationConfirm(siteId, draftPayload())),
            'Đã xác nhận Master Strategy — Keyword Foundation đã mở.',
          ).then(async (r) => {
            if (r && onRefresh) await onRefresh({ keepMsg: true });
            if (r && onConfirmed) onConfirmed(r);
            return r;
          })}
          data-act="confirm-orientations"
        >
          {confirmLabel}
        </button>
        <button disabled={busy || orientLive || confirmed} onClick={() => setDirs((list) => [...list, emptyOrientation()])}>+ Thêm chủ đề</button>
        <button
          disabled={busy || orientLive || confirmed || !provider}
          onClick={() => runGenerate({ extra: true }, 'Đã thêm chủ đề chiến lược mới.').then(async (r) => {
            if (r && r.directions) {
              const more = (r.directions || []).slice(0, 1).map((x) => ({ ...x, selected: true }));
              setDirs((list) => [...list, ...more]);
            }
            return r;
          })}
          data-act="gen-extra-orientation"
        >
          Generate chủ đề mới
        </button>
        <button disabled={!dirs.length} onClick={copyMd} data-act="copy-ms-md">Copy Markdown</button>
        <button disabled={!dirs.length} onClick={copyJson} data-act="copy-ms-json">Copy JSON</button>
        <button disabled={!dirs.length} onClick={exportJson} data-act="export-ms-json">Export JSON</button>
      </div>
      {exportMsg && <div className="banner small" data-ms="export-msg">{exportMsg}</div>}
      {confirmed && (
        <div className="banner ok small stack">
          <div>Master Strategy đã xác nhận. Keyword Foundation đã mở để khảo sát và duyệt keyword.</div>
          {onGo && (
            <button className="primary" onClick={() => onGo('foundation')} data-act="next-foundation">Tiếp theo · Keyword Foundation →</button>
          )}
        </div>
      )}
      {confirmed && (
        <ProposedAdditions
          locked={(() => { const g = expansionGate(status); return g.allowed ? null : `Chưa thể mở rộng chủ đề: ${g.missing.join('; ')}.`; })()}
          proposal={status.strategy_init && status.strategy_init.proposed_additions}
          topics={status.strategy && status.strategy.topics_summary}
          busy={busy || orientLive}
          canPropose={!!provider && canStart}
          onPropose={() => runGenerate({ additions: true, current: dirs.filter((d) => d.selected !== false && d.name) }, 'Đã đề xuất chủ đề bổ sung (chưa thêm vào Master Strategy).')}
          onAdd={() => act(() => unwrap(api.foundation.orientationConfirm(siteId)), 'Đã thêm chủ đề mới. Chủ đề đã duyệt giữ nguyên ID và nội dung.').then((r) => r && onRefresh && onRefresh({ keepMsg: true }))}
          onDismiss={() => act(() => unwrap(api.foundation.orientationDismissAdditions(siteId)), 'Đã bỏ đề xuất. Master Strategy giữ nguyên.').then((r) => r && onRefresh && onRefresh({ keepMsg: true }))}
        />
      )}
      {(status.strategy_init && status.strategy_init.draft && status.strategy_init.draft.legacy_run_ref) && (
        <div className="banner warn small">Run Keyword cũ ({status.strategy_init.draft.legacy_run_ref}) được giữ để đối chiếu — không dùng làm kết quả phương pháp mới.</div>
      )}
      <div className="stack" data-ms="orientation-cards">
        {dirs.map((d, i) => (
          <DirectionCard
            key={i}
            d={d}
            ideaWarnings={status.strategy_init && status.strategy_init.idea_warnings}
            index={i}
            confirmed={confirmed}
            busy={busy}
            orientLive={orientLive}
            provider={provider}
            editing={!!editing[i]}
            ideasOpen={ideasOpen[i] !== false}
            nodeName={nodeName}
            onToggleSelect={(checked) => setDir(i, { selected: checked })}
            onPatch={(patch) => setDir(i, patch)}
            onIdea={(k, v) => setIdea(i, k, v)}
            onToggleEdit={() => setEditing((o) => ({ ...o, [i]: !o[i] }))}
            onToggleIdeas={() => setIdeasOpen((o) => ({ ...o, [i]: o[i] === false }))}
            onRegen={() => runGenerate({ replaceIndex: i, current: dirs }, 'Đã Gen lại hướng.').then((r) => {
              if (r && r.directions && r.directions[0]) setDir(i, { ...r.directions[0], selected: d.selected !== false });
              return r;
            })}
          />
        ))}
        {!dirs.length && !errText && <div className="muted">Chưa có chủ đề chiến lược — bấm Generate 5 chủ đề.</div>}
      </div>
      {dirs.length > 0 && strategicIds.length > 0 && catalogNodes.length >= 3 && (
        <div className="card stack small" data-ms="strategy-scope-radar">
          <div className="row between wrap">
            <b>Strategic Skill Map</b>
            <span className="pill skill-map-totals" data-ms="strategic-count">
              {strategicIds.length} / {catalogNodes.length} lãnh địa chiến lược
            </span>
          </div>
          <div className="muted small">
            Ba lớp: <b>Industry</b> (toàn ngành) · <b>{confirmed ? 'Strategic chính thức' : 'Strategic Preview (chưa xác nhận)'}</b> (Directions đang chọn, dedupe node) · <b>Actual</b> (Coverage sau Keyword Foundation — hiện chưa khảo sát, không phải 0%).
          </div>
          <RadarChart axes={radarAxes} mode="knowledge" />
          {scopeReasons.length > 0 && (
            <div className="stack small">
              {scopeReasons.filter((r) => strategicIds.includes(String(r.node_id))).slice(0, 12).map((r) => (
                <div key={r.node_id} className="muted small"><b>{nodeName(r.node_id)}:</b> {r.reason}</div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
