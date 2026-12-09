import React, { useEffect, useMemo, useState } from 'react';
import { api, unwrap } from '../api';
import { RadarChart } from './industry/charts/RadarChart';

function emptyOrientation() {
  return { name: '', goal: '', objective: 'Traffic', audience: '', content_scope: '', reason: '', content_ideas: ['', '', '', '', ''], selected: true };
}

const PHASE_LABEL = {
  preparing: 'Preparing',
  loading_context: 'Loading Context',
  connecting_provider: 'Connecting Provider',
  agent_running: 'Agent running',
  validating: 'Validating',
  persisting: 'Persisting',
  review: 'Review',
  error: 'Error',
  parse_error: 'Parse error',
};

/**
 * Step 1 — Generate / review / confirm 5 Directions × 5 Ideas + Skill Nodes.
 * Owned by Master Strategy. Reuses foundation.proposeOrientations / orientationSave / orientationConfirm.
 */
export function OrientationStep({
  siteId,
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
  const [scopeIds, setScopeIds] = useState(() => draft.skill_node_ids || []);
  const [scopeReasons, setScopeReasons] = useState(() => draft.skill_node_reasons || []);
  const [open, setOpen] = useState({});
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
    const sids = status.strategy_init && status.strategy_init.draft && status.strategy_init.draft.skill_node_ids;
    if (Array.isArray(sids)) setScopeIds(sids);
    const reasons = status.strategy_init && status.strategy_init.draft && status.strategy_init.draft.skill_node_reasons;
    if (Array.isArray(reasons)) setScopeReasons(reasons);
  }, [status.strategy_init, siteId]);
  const setDir = (i, patch) => setDirs((list) => list.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  const setIdea = (i, k, v) => setDirs((list) => list.map((d, j) => {
    if (j !== i) return d;
    const ideas = [...(d.content_ideas || ['', '', '', '', ''])];
    ideas[k] = v;
    return { ...d, content_ideas: ideas };
  }));
  const draftPayload = () => ({ directions: dirs, skill_node_ids: scopeIds, skill_node_reasons: scopeReasons });
  const radarAxes = useMemo(() => {
    const selected = new Set([
      ...scopeIds,
      ...dirs.flatMap((d) => d.skill_node_ids || []),
    ]);
    const nodes = catalogNodes.length
      ? catalogNodes.filter((n) => selected.size === 0 || selected.has(n.id)).slice(0, 12)
      : [];
    return nodes.map((n) => ({
      id: n.id,
      label: n.name,
      fullName: n.name || n.id,
      value: null,
      note: selected.has(n.id)
        ? 'Trong phạm vi chiến lược — chưa có Coverage thực'
        : 'Ngoài phạm vi đang chọn — chưa có Coverage thực',
    }));
  }, [catalogNodes, scopeIds, dirs]);
  const canStart = !!(status.strategy_init && status.strategy_init.can_start_orientations);
  const orientRunner = runner && runner.kind === 'foundation.orientations' ? runner : null;
  const orientLive = !!(orientRunner && (orientRunner.live || orientRunner.status === 'running'));
  const phase = confirmed ? 'confirmed' : (dirs.length ? 'review' : (busy || orientLive ? 'generating' : 'idle'));
  const phaseKey = orientRunner && orientRunner.phase ? orientRunner.phase : (busy || orientLive ? 'agent_running' : null);
  const phaseMsg = (orientRunner && orientRunner.message)
    || (phaseKey ? PHASE_LABEL[phaseKey] : null);
  const errText = localError
    || (orientRunner && (orientRunner.error || orientRunner.parseError))
    || null;
  const activity = (orientRunner && Array.isArray(orientRunner.activity) ? orientRunner.activity : []).slice(-8);

  const runGenerate = (req, okMsg) => act(
    () => unwrap(api.foundation.proposeOrientations({
      siteId, dataLanguage, provider, providerKind, ...req,
    })),
    okMsg,
  ).then((r) => {
    if (!r && onLocalError) {
      /* act already set parent msg; keep local mirror if parent cleared */
    }
    if (r && onRefresh) return onRefresh({ keepMsg: true });
    return r;
  }).catch((e) => {
    if (onLocalError) onLocalError(e.message || String(e));
    throw e;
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

  return (
    <div className="card stack" data-ms="orientation-step" data-fnd="step1" data-orient-phase={phase}>
      <div className="row between">
        <b>Bước 1 · Master Strategy — 5 Directions × 5 Ideas</b>
        <span className="pill">{confirmed ? `Đã xác nhận · v${status.strategy_init.confirmed_version}` : (busy || orientLive ? 'Đang Generate…' : (dirs.length ? 'Chờ xác nhận' : 'Chưa Generate'))}</span>
      </div>
      <div className="muted small">
        Agent đề xuất 5 hướng × 5 Content Ideas + Skill Nodes từ Official Site Context, Industry Context và Skill Catalog.
        Xác nhận tại đây để mở khóa Keyword Foundation (Step 2). Không tạo Article/Keyword/Topic từ Idea mẫu.
      </div>
      {!canStart && !confirmed && (
        <div className="banner warn small">
          Chưa đủ điều kiện Generate Directions — cần Industry Context + Skill Map ngành đã xác nhận (Step 0).
          {onGo && <button className="primary" style={{ marginLeft: 8 }} onClick={() => onGo('industry')}>Mở Industry Context</button>}
        </div>
      )}
      {(busy || orientLive || phaseMsg) && (
        <div className="banner small" data-orient="progress">
          <div><b>{PHASE_LABEL[phaseKey] || phaseMsg || 'Đang chạy Step 1'}</b>{phaseMsg && phaseMsg !== PHASE_LABEL[phaseKey] ? ` — ${phaseMsg}` : ''}</div>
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
          onClick={() => { if (onLocalError) onLocalError(null); return runGenerate({}, 'Đã Generate 5 Direction.'); }}
          data-act="gen-orientations"
        >
          {dirs.length ? 'Generate lại 5 hướng' : 'Generate 5 hướng ban đầu'}
        </button>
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
            'Đã xác nhận Master Strategy — Keyword Foundation (Step 2) đã mở khóa.',
          ).then(async (r) => {
            if (r && onRefresh) await onRefresh({ keepMsg: true });
            if (r && onConfirmed) onConfirmed(r);
            return r;
          })}
          data-act="confirm-orientations"
        >
          {confirmLabel}
        </button>
        <button disabled={busy || orientLive || confirmed} onClick={() => setDirs((list) => [...list, emptyOrientation()])}>+ Thêm hướng thủ công</button>
        <button
          disabled={busy || orientLive || confirmed || !provider}
          onClick={() => runGenerate({ extra: true }, 'Đã thêm hướng mới.').then(async (r) => {
            if (r && r.directions) {
              const more = (r.directions || []).slice(0, 1).map((x) => ({ ...x, selected: true }));
              setDirs((list) => [...list, ...more]);
            }
            return r;
          })}
          data-act="gen-extra-orientation"
        >
          Gen hướng mới
        </button>
      </div>
      {confirmed && (
        <div className="banner ok small stack">
          <div>Step 1 đã xác nhận. Keyword Foundation (Step 2) đã mở khóa cho Keyword Audit / Coverage / Alignment.</div>
          {onGo && (
            <button className="primary" onClick={() => onGo('foundation')} data-act="next-foundation">Tiếp theo · Keyword Foundation →</button>
          )}
        </div>
      )}
      {(status.strategy_init && status.strategy_init.draft && status.strategy_init.draft.legacy_run_ref) && (
        <div className="banner warn small">Run Keyword cũ ({status.strategy_init.draft.legacy_run_ref}) được giữ để đối chiếu — không dùng làm kết quả phương pháp mới.</div>
      )}
      <div className="stack" data-ms="orientation-cards">
        {dirs.map((d, i) => (
          <div key={i} className="card stack small" data-orientation={i} style={{ opacity: d.selected === false ? 0.55 : 1 }}>
            <div className="row between">
              <label className="row small"><input type="checkbox" checked={d.selected !== false} disabled={confirmed} onChange={(e) => setDir(i, { selected: e.target.checked })} /> Chọn hướng</label>
              <div className="row">
                <button
                  disabled={confirmed || busy || orientLive || !provider}
                  onClick={() => runGenerate({ replaceIndex: i, current: dirs }, 'Đã Gen lại hướng.').then((r) => {
                    if (r && r.directions && r.directions[0]) setDir(i, { ...r.directions[0], selected: d.selected !== false });
                    return r;
                  })}
                  data-act={`regen-orientation-${i}`}
                >
                  Gen lại hướng
                </button>
                <button disabled={confirmed} onClick={() => setOpen((o) => ({ ...o, [i]: !o[i] }))}>{open[i] ? 'Thu gọn Ideas' : 'Xem 5 Ideas'}</button>
              </div>
            </div>
            <input disabled={confirmed} value={d.name} placeholder="Tên hướng" onChange={(e) => setDir(i, { name: e.target.value })} />
            <div className="row wrap gap">
              <input disabled={confirmed} value={d.objective || ''} placeholder="Mục tiêu (GEO/Traffic/Conversion…)" onChange={(e) => setDir(i, { objective: e.target.value })} style={{ flex: 1 }} />
              <input disabled={confirmed} value={d.audience || ''} placeholder="Đối tượng nội dung" onChange={(e) => setDir(i, { audience: e.target.value })} style={{ flex: 1 }} />
            </div>
            <textarea disabled={confirmed} rows={2} value={d.goal || ''} placeholder="Mục tiêu / mô tả hướng" onChange={(e) => setDir(i, { goal: e.target.value })} />
            <textarea disabled={confirmed} rows={2} value={d.content_scope || ''} placeholder="Phạm vi chủ đề" onChange={(e) => setDir(i, { content_scope: e.target.value })} />
            <textarea disabled={confirmed} rows={2} value={d.reason || ''} placeholder="Lý do phù hợp website" onChange={(e) => setDir(i, { reason: e.target.value })} />
            {(d.skill_node_ids || []).length > 0 && (
              <div className="small">Skill Nodes: {(d.skill_node_ids || []).map((id) => (
                <span key={id} className="tag">{nodeName(id)}</span>
              ))}</div>
            )}
            {(open[i] || !confirmed) && (
              <div className="stack small">
                <b>5 Content Ideas mẫu</b>
                {(d.content_ideas || ['', '', '', '', '']).slice(0, 5).map((idea, k) => (
                  <input key={k} disabled={confirmed} value={idea} placeholder={`Idea ${k + 1}`} onChange={(e) => setIdea(i, k, e.target.value)} />
                ))}
              </div>
            )}
          </div>
        ))}
        {!dirs.length && !errText && <div className="muted">Chưa có Direction — bấm Generate 5 hướng ban đầu.</div>}
      </div>
      {radarAxes.length >= 3 && (
        <div className="card stack small" data-ms="strategy-scope-radar">
          <b>Phạm vi chiến lược trên Radar</b>
          <div className="muted small">Trước Step 2 chỉ hiện phạm vi đã chọn — không bịa Coverage %.</div>
          <RadarChart axes={radarAxes} />
          {scopeReasons.length > 0 && (
            <div className="stack small">
              {scopeReasons.slice(0, 12).map((r) => (
                <div key={r.node_id} className="muted small"><b>{nodeName(r.node_id)}:</b> {r.reason}</div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
