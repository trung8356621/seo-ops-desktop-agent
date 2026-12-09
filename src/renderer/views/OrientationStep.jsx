import React, { useEffect, useMemo, useState } from 'react';
import { api, unwrap } from '../api';
import { RadarChart } from './industry/charts/RadarChart';

function emptyOrientation() {
  return { name: '', goal: '', objective: 'Traffic', audience: '', content_scope: '', reason: '', content_ideas: ['', '', '', '', ''], selected: true };
}

/**
 * Step 1 — Generate / review / confirm 5 Directions × 5 Ideas + Skill Nodes.
 * Owned by Master Strategy. Reuses foundation.proposeOrientations / orientationSave / orientationConfirm.
 */
export function OrientationStep({
  siteId,
  dataLanguage,
  provider,
  status,
  busy,
  act,
  onRefresh,
  onGo,
  onConfirmed,
  confirmLabel = 'Xác nhận Master Strategy',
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
  const phase = confirmed ? 'confirmed' : (dirs.length ? 'review' : (busy ? 'generating' : 'idle'));

  return (
    <div className="card stack" data-ms="orientation-step" data-fnd="step1" data-orient-phase={phase}>
      <div className="row between">
        <b>Bước 1 · Master Strategy — 5 Directions × 5 Ideas</b>
        <span className="pill">{confirmed ? `Đã xác nhận · v${status.strategy_init.confirmed_version}` : (busy ? 'Đang Generate…' : (dirs.length ? 'Chờ xác nhận' : 'Chưa Generate'))}</span>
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
      {busy && (
        <div className="banner small" data-orient="progress">Đang chạy Step 1 — giữ menu / website; có thể chuyển sang website khác rồi quay lại để xem kết quả đã lưu.</div>
      )}
      <div className="row wrap">
        <button
          className="primary"
          disabled={busy || !provider || confirmed || !canStart}
          onClick={() => act(() => unwrap(api.foundation.proposeOrientations({ siteId, dataLanguage, provider })), 'Đã Generate 5 Direction.').then(onRefresh)}
          data-act="gen-orientations"
        >
          {dirs.length ? 'Generate lại 5 hướng' : 'Generate 5 hướng ban đầu'}
        </button>
        <button disabled={busy || confirmed || !dirs.length} onClick={() => act(() => unwrap(api.foundation.orientationSave(siteId, draftPayload())), 'Đã lưu bản nháp định hướng.').then(onRefresh)} data-act="save-orientations">Lưu chỉnh sửa</button>
        <button
          className="primary"
          disabled={busy || confirmed || !dirs.some((d) => d.selected !== false && d.name.trim())}
          onClick={() => act(
            () => unwrap(api.foundation.orientationConfirm(siteId, draftPayload())),
            'Đã xác nhận Master Strategy — Keyword Foundation (Step 2) đã mở khóa.',
          ).then(async (r) => {
            if (onRefresh) await onRefresh();
            if (r && onConfirmed) onConfirmed(r);
            return r;
          })}
          data-act="confirm-orientations"
        >
          {confirmLabel}
        </button>
        <button disabled={busy || confirmed} onClick={() => setDirs((list) => [...list, emptyOrientation()])}>+ Thêm hướng thủ công</button>
        <button disabled={busy || confirmed || !provider} onClick={() => act(async () => {
          const r = await unwrap(api.foundation.proposeOrientations({ siteId, dataLanguage, provider, extra: true }));
          const more = (r.directions || []).slice(0, 1).map((x) => ({ ...x, selected: true }));
          setDirs((list) => [...list, ...more]);
          return r;
        }, 'Đã thêm hướng mới.').then(onRefresh)} data-act="gen-extra-orientation">Gen hướng mới</button>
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
                <button disabled={confirmed || busy || !provider} onClick={() => act(async () => {
                  const r = await unwrap(api.foundation.proposeOrientations({ siteId, dataLanguage, provider, replaceIndex: i, current: dirs }));
                  if (r.directions && r.directions[0]) setDir(i, { ...r.directions[0], selected: d.selected !== false });
                  return r;
                }, 'Đã Gen lại hướng.').then(onRefresh)} data-act={`regen-orientation-${i}`}>Gen lại hướng</button>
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
        {!dirs.length && <div className="muted">Chưa có Direction — bấm Generate 5 hướng ban đầu.</div>}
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
