import React, { useEffect, useRef, useState } from 'react';
import { api, unwrap } from '../../api';
import { WEBSITE_STRATEGY_CRITERIA } from '../../../shared/website-strategy.js';
import { directionRows, isRowValid, rowWeightSum } from './groupDirectionRows';
import { directionResearchBlock } from '../prepare/v2/model.mjs';

/**
 * §12 Website Strategy (Định hướng website): overview stacked bar chart + per-website 5-criteria editor.
 * Reads and mutations are numbered so a slow read never overwrites a newer Generate/Confirm/edit.
 */
const REVIEW_LABEL = {
  review_suggested: 'Có Market Research mới hơn: có thể xem lại (không bắt buộc). Định hướng hiện tại vẫn có hiệu lực.',
  kept: 'Đã giữ định hướng trên Market Research hiện hành.',
  current: 'Đã xác nhận trên Market Research hiện hành.',
};

/**
 * Impact review of one website's confirmed direction. New research never changes or invalidates it: the Owner
 * keeps it (provenance only, no new version) or edits and confirms a change (new version). History is collapsed.
 */
function DirectionReview({ row, industryKey, busy, onKept }) {
  const [hist, setHist] = useState(null);
  const [msg, setMsg] = useState(null);
  const [working, setWorking] = useState(false);
  const lc = row && row.lifecycle;
  const review = lc && lc.review ? lc.review : null;
  const state = review ? review.state : 'none';
  if (!lc || (!lc.active && state === 'none')) return null;
  const keep = async () => {
    setWorking(true); setMsg(null);
    try { await unwrap(api.industry.keepDirections(industryKey, [row.site_id])); setMsg('Đã giữ định hướng hiện tại trên Market Research mới.'); if (onKept) onKept(); } catch (e) { setMsg(e.message || String(e)); } finally { setWorking(false); }
  };
  const loadHist = async (e) => {
    if (!e.currentTarget.open || hist) return;
    try { setHist((await unwrap(api.industry.directionHistory(industryKey, row.site_id))).versions || []); } catch (x) { setMsg(x.message || String(x)); }
  };
  return (
    <div className="stack small" data-ws-direction-review={state}>
      {state !== 'none' && REVIEW_LABEL[state] && (
        <div className={`banner small ${state === 'review_suggested' ? 'warn' : 'ok'} row between wrap`}>
          <span>{REVIEW_LABEL[state]}{review.reviewed_snapshot_ref ? ` (đã xem trên ${review.reviewed_snapshot_ref}${review.current_snapshot_ref && review.current_snapshot_ref !== review.reviewed_snapshot_ref ? `, hiện hành ${review.current_snapshot_ref}` : ''})` : ''}</span>
          {state === 'review_suggested' && <button type="button" disabled={busy || working} onClick={keep} data-act={`direction-keep-${row.site_id}`}>Giữ định hướng hiện tại</button>}
        </div>
      )}
      {lc.active && lc.active.version > 1 && (
        <details onToggle={loadHist} data-ws-direction-history={row.site_id}>
          <summary className="muted">Lịch sử định hướng ({lc.active.version - 1} phiên bản trước)</summary>
          {(hist || []).filter((v) => v.status !== 'active').map((v) => <div key={v.version} className="muted" data-ws-direction-version={v.version}>v{v.version} · {String(v.confirmed_at || '').slice(0, 10)}{v.based_on_snapshot_ref ? ` · ${v.based_on_snapshot_ref}` : ''}: {v.direction}{v.change_note ? ` — ${v.change_note}` : ''}</div>)}
        </details>
      )}
      {msg && <div className="muted" data-ws-direction-review-msg="1">{msg}</div>}
    </div>
  );
}

export function GroupDirections({
  industryKey, provider, dataLanguage, enabled, hydrating = false, busy, runAction,
  initialSites = null, loadSites = null, focusSiteId = null, onSelectSite = null,
}) {
  const [items, setItems] = useState(() => (initialSites ? directionRows(initialSites) : []));
  const [selectedSiteId, setSelectedSiteId] = useState(() => {
    const rows = initialSites ? directionRows(initialSites) : [];
    return rows[0] ? rows[0].site_id : null;
  });
  const skipMountRead = useRef(!!initialSites);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  // Cluster-wide confirmation goes through a preview that lists every website it will write (backend confirms the
  // whole cluster in one call: direction-confirm requires every website of the cluster, GROUP_DIRECTION_COVERAGE_REQUIRED).
  const [preview, setPreview] = useState(false);
  const readSeq = useRef(0);
  const mutSeq = useRef(0);
  const wasBusy = useRef(busy);

  // The section's website selector (Prepare) and the row selection here are one choice.
  useEffect(() => {
    if (focusSiteId != null && items.some((r) => r.site_id === Number(focusSiteId))) setSelectedSiteId(Number(focusSiteId));
  }, [focusSiteId, items]);
  const pickSite = (id) => { setSelectedSiteId(id); if (onSelectSite) onSelectSite(id); };

  const syncRows = (sites) => {
    const next = directionRows(sites);
    setItems(next);
    setSelectedSiteId((prev) => (next.some((r) => r.site_id === prev) ? prev : (next[0] ? next[0].site_id : null)));
  };

  const load = async () => {
    if (!industryKey || !enabled || hydrating) return;
    const read = ++readSeq.current;
    const mutAtStart = mutSeq.current;
    const current = () => read === readSeq.current && mutAtStart === mutSeq.current;
    setLoading(true);
    setError(null);
    try {
      const sites = loadSites ? await loadSites() : (await unwrap(api.industry.directionContext(industryKey))).sites;
      if (current()) syncRows(sites);
    } catch (e) {
      if (current()) setError(e.message || String(e));
    } finally {
      if (read === readSeq.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (skipMountRead.current) { skipMountRead.current = false; return; }
    load();
  }, [industryKey, enabled, hydrating]);

  useEffect(() => api.onEvent((ev) => {
    if (ev && ev.type === 'industry.directions_saved' && (!ev.key || ev.key === industryKey)) load();
  }), [industryKey, enabled, hydrating, loadSites]);

  useEffect(() => {
    if (wasBusy.current && !busy) load();
    wasBusy.current = busy;
  }, [busy]);

  // Owner rule (FlaUI P1): no cluster confirmation on research that is not approved. Read once per preview.
  const [researchBlock, setResearchBlock] = useState(null);
  useEffect(() => {
    if (!preview || !industryKey) return undefined;
    let alive = true;
    unwrap(api.industry.directionContext(industryKey)).then((c) => { if (alive) setResearchBlock(directionResearchBlock(c)); }, () => {});
    return () => { alive = false; };
  }, [preview, industryKey]);

  if (!enabled) return null;

  const patchSite = (siteId, updater) => {
    mutSeq.current += 1;
    setItems((xs) => xs.map((x) => (x.site_id === siteId ? updater(x) : x)));
  };

  const patchOverall = (siteId, direction) => {
    patchSite(siteId, (x) => ({ ...x, direction, confirmed: false }));
  };

  const patchCriterion = (siteId, criterionId, field, value) => {
    patchSite(siteId, (x) => {
      const nextCriteria = x.criteria.map((c) => {
        if (c.id !== criterionId) return c;
        if (field === 'weight') {
          const clean = value === '' ? '' : Math.max(0, Math.min(100, parseInt(String(value), 10) || 0));
          return { ...c, weight: clean };
        }
        return { ...c, direction: value };
      });
      return { ...x, criteria: nextCriteria, has_criteria: true, confirmed: false };
    });
  };

  const payload = () => items.map(({ site_id, direction, criteria, period_priorities: pp, depends_on_gaps: dg }) => ({
    site_id,
    direction: String(direction || '').trim(),
    ...(Array.isArray(pp) && pp.length ? { period_priorities: pp } : {}),
    ...(Array.isArray(dg) && dg.length ? { depends_on_gaps: dg } : {}),
    criteria: criteria.map((c) => ({
      id: c.id,
      direction: String(c.direction || '').trim(),
      weight: Number(c.weight),
    })),
  }));

  const valid = items.length > 0 && items.every(isRowValid);
  const act = async (key, fn) => {
    const mine = ++mutSeq.current;
    setError(null);
    try {
      const next = await runAction(key, fn);
      if (next && mine === mutSeq.current) setItems(next);
    } catch (e) {
      if (mine === mutSeq.current) setError(e.message || String(e));
    }
  };

  const merge = (saved, extra) => {
    const byId = new Map((saved || []).map((x) => [Number(x.site_id), x]));
    return items.map((x) => {
      const s = byId.get(x.site_id);
      if (!s) return x;
      return {
        ...x,
        direction: String(s.direction || ''),
        criteria: Array.isArray(s.criteria) ? s.criteria : x.criteria,
        has_criteria: Array.isArray(s.criteria) ? true : x.has_criteria,
        ...(Array.isArray(s.period_priorities) ? { period_priorities: s.period_priorities } : {}),
        ...(Array.isArray(s.depends_on_gaps) ? { depends_on_gaps: s.depends_on_gaps } : {}),
        ...(s.version != null ? { lifecycle: { ...(x.lifecycle || {}), active: { ...((x.lifecycle && x.lifecycle.active) || {}), version: s.version } } } : {}),
        ...extra,
      };
    });
  };

  const confirmedCount = items.filter((x) => x.confirmed).length;
  const selected = items.find((x) => x.site_id === selectedSiteId) || items[0] || null;
  const selectedSum = selected ? rowWeightSum(selected) : 0;

  return (
    <div className="stack" data-industry-group-directions="1">
      {loading && items.length === 0 && <div className="muted small">Đang tải danh sách website trong nhóm…</div>}
      {error && (
        <div className="banner error small row between" data-group-directions-error="1">
          <span>{error}</span>
          <button type="button" disabled={busy || loading} onClick={() => load()}>Tải lại</button>
        </div>
      )}

      {items.length > 0 && (
        <div className="card stack mr-gap8" data-ws-cluster-scope="1">
          <div className="row between wrap">
            <div>
              <b>Xác nhận định hướng · phạm vi cả cụm</b>
              <div className="small muted">Server xác nhận định hướng cho mọi website của cụm trong một lần; không xác nhận riêng từng website.</div>
            </div>
            <span className={`pill ${confirmedCount === items.length ? 'pill-ok' : 'pill-partial'}`} data-ws-cluster-confirmed={`${confirmedCount}/${items.length}`}>{confirmedCount}/{items.length} website đã xác nhận</span>
          </div>
          {!preview && (
            <div className="row wrap">
              <button type="button" disabled={busy} onClick={() => setPreview(true)} data-act="group-directions-preview">Xem trước xác nhận cả cụm ({items.length} website)…</button>
              {!valid && <span className="prepare-restricted" data-ws-confirm-blocked="1">Chưa xác nhận được: cần câu định hướng và tỷ trọng 5 tiêu chí bằng 100% cho mọi website. Còn thiếu: {items.filter((x) => !isRowValid(x)).map((x) => x.domain).join(', ')}.</span>}
            </div>
          )}
          {preview && (
            <div className="stack mr-gap8" data-ws-confirm-preview={items.length}>
              <div className="small">Thao tác này sẽ xác nhận định hướng của <b>{items.length} website</b> sau:</div>
              <table className="dt small">
                <thead><tr><th>Website</th><th>Sau khi xác nhận</th><th>Kiểm tra</th></tr></thead>
                <tbody>
                  {items.map((x) => {
                    const ok = isRowValid(x);
                    const effect = !x.confirmed_direction ? 'Xác nhận lần đầu'
                      : (String(x.direction || '').trim() !== String(x.confirmed_direction || '').trim() ? 'Thay định hướng đang dùng (tạo phiên bản mới)' : (x.confirmed ? 'Giữ nguyên định hướng đang dùng' : 'Xác nhận lại (tỷ trọng thay đổi)'));
                    return (
                      <tr key={x.site_id} data-ws-preview-site={x.domain} data-ws-preview-valid={ok ? '1' : '0'}>
                        <td>{x.domain}{x.site_id === (selected && selected.site_id) ? <span className="muted"> · đang chỉnh</span> : null}</td>
                        <td>{effect}</td>
                        <td>{ok ? 'Đủ định hướng và tỷ trọng 100%' : <span className="prepare-restricted">Thiếu định hướng hoặc tỷ trọng chưa đủ 100%</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="row wrap">
                <button
                  className="primary"
                  disabled={busy || !valid || !!researchBlock}
                  title={researchBlock || undefined}
                  data-act="group-directions-confirm"
                  onClick={() => act('group-directions-confirm', async () => {
                    const r = await unwrap(api.industry.confirmDirections(industryKey, payload()));
                    if (!r || !Array.isArray(r.confirmed) || r.confirmed.length !== items.length) {
                      throw new Error('Server chưa xác nhận lưu định hướng.');
                    }
                    setPreview(false);
                    return merge(r.confirmed, { confirmed: true });
                  })}
                >
                  Xác nhận {items.length} website
                </button>
                <button type="button" disabled={busy} onClick={() => setPreview(false)} data-act="group-directions-preview-cancel">Hủy</button>
                {!valid && <span className="prepare-restricted" data-ws-confirm-blocked="1">Cần sửa các website được đánh dấu trước khi xác nhận.</span>}
                {researchBlock && <span className="prepare-restricted" data-ws-confirm-blocked="research">{researchBlock} Định hướng đang dùng vẫn giữ hiệu lực.</span>}
              </div>
            </div>
          )}
        </div>
      )}

      {selected && (
        <div className="card stack" data-ws-editor={selected.site_id}>
          <div className="row between wrap">
            <div>
              <b>{selected.domain}</b>
              {selected.is_primary_domain && <span className="pill" style={{ marginLeft: 6 }}>Domain chính</span>}
              <div className="small" data-ws-status={selected.confirmed ? 'confirmed' : 'draft'}>
                {selected.confirmed
                  ? <span>Đang dùng{selected.lifecycle && selected.lifecycle.active ? <span data-ws-version={selected.lifecycle.active.version}> · phiên bản {selected.lifecycle.active.version}</span> : null}{selected.confirmed_at ? ` · xác nhận ${String(selected.confirmed_at).slice(0, 10)}` : ''}</span>
                  : <span>{selected.confirmed_direction ? 'Có đề xuất thay đổi chưa xác nhận; định hướng đang dùng vẫn giữ nguyên' : 'Bản nháp, chưa xác nhận'}</span>}
              </div>
            </div>
            <span className={`pill ${selectedSum === 100 ? 'pill-ok' : 'pill-partial'}`} data-ws-weight-sum="1">
              Tổng tỷ trọng: {selectedSum}%
            </span>
          </div>

          <div className="muted small" data-ws-edit-scope={selected.site_id}>Chỉnh sửa ở đây chỉ thay đổi bản nháp của {selected.domain} trên máy này; định hướng đang dùng giữ nguyên cho đến khi xác nhận cả cụm ở phần trên.</div>

          <DirectionReview row={selected} industryKey={industryKey} busy={busy} onKept={load} />
          {selected.confirmed_direction && selected.direction !== selected.confirmed_direction && (
            <div className="stack small" data-ws-proposed-change={selected.site_id}>
              <div><b>Đang dùng</b> <span className="muted">(đã xác nhận{selected.confirmed_at ? ` ${String(selected.confirmed_at).slice(0, 10)}` : ''})</span>: {selected.confirmed_direction}</div>
              <div><b>Đề xuất thay đổi</b> <span className="muted">(chưa xác nhận, bên dưới)</span></div>
            </div>
          )}
          <div className="stack small" data-ws-durable="1">
            <b>Định vị lâu dài</b>
            <span className="muted">Vai trò bền vững của website trong cụm; chỉ đổi khi Owner xác nhận.</span>
            <label className="small"><b>Định hướng tổng thể</b></label>
            <textarea
              rows={2}
              value={selected.direction}
              disabled={busy}
              placeholder="Một câu định hướng tổng thể cho website này"
              aria-label={`Định hướng tổng thể ${selected.domain}`}
              data-ws-overall-input={selected.site_id}
              onChange={(e) => patchOverall(selected.site_id, e.target.value)}
              maxLength={1000}
            />
            <b className="small">5 tiêu chí chiến lược</b>
            {WEBSITE_STRATEGY_CRITERIA.map((meta) => {
              const row = selected.criteria.find((c) => c.id === meta.id) || { id: meta.id, direction: '', weight: '' };
              return (
                <div
                  key={meta.id}
                  data-ws-criterion={meta.id}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'minmax(160px, 24%) 1fr 90px',
                    gap: 10,
                    alignItems: 'start',
                    padding: '8px 0',
                    borderTop: '1px solid var(--border, #e2e8f0)',
                  }}
                >
                  <div>
                    <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                      <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: meta.color }} />
                      <b>{meta.label}</b>
                    </div>
                    <div className="muted small">{meta.description}</div>
                  </div>
                  <textarea
                    rows={2}
                    value={row.direction}
                    disabled={busy}
                    placeholder={`Định hướng ${meta.label.toLowerCase()} cho ${selected.domain}`}
                    aria-label={`${meta.label} ${selected.domain}`}
                    data-ws-criterion-text={meta.id}
                    onChange={(e) => patchCriterion(selected.site_id, meta.id, 'direction', e.target.value)}
                    maxLength={1000}
                  />
                  <div className="row" style={{ gap: 4, alignItems: 'center' }}>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={1}
                      value={row.weight}
                      disabled={busy}
                      aria-label={`Tỷ trọng ${meta.label} ${selected.domain}`}
                      data-ws-criterion-weight={meta.id}
                      onChange={(e) => patchCriterion(selected.site_id, meta.id, 'weight', e.target.value)}
                      style={{ width: 64 }}
                    />
                    <span className="muted small">%</span>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="stack small" data-ws-period={selected.site_id}>
            <b>Ưu tiên giai đoạn này</b>
            {(selected.period_priorities || []).length > 0
              ? <div data-ws-period-priorities={selected.period_priorities.length}>{selected.period_priorities.join(' · ')}</div>
              : <span className="muted">Chưa có ưu tiên riêng cho giai đoạn hiện tại.</span>}
            {(selected.depends_on_gaps || []).length > 0 && <div className="muted" data-ws-depends-on-gaps={selected.depends_on_gaps.length}>Dựa vào khoảng trống bằng chứng: {selected.depends_on_gaps.join(', ')}</div>}
          </div>

          {selectedSum !== 100 && (
            <div className="muted small" data-ws-sum-warning="1">
              Tổng tỷ trọng 5 tiêu chí phải bằng 100% trước khi xác nhận (hiện tại: {selectedSum}%).
            </div>
          )}
        </div>
      )}

      {items.length > 0 && (
        <div className="card stack mr-gap8" data-ws-actions="1">
          <details className="small" data-ws-generate="1">
            <summary className="muted">Tạo đề xuất mới cho cả cụm (AI)</summary>
            <div className="row wrap mr-gap8">
              <span className="muted">Agent soạn bản nháp mới cho mọi website; định hướng đang dùng giữ nguyên cho đến khi Owner xác nhận.</span>
              <button
                disabled={busy || !provider}
                data-act="group-directions-generate"
                onClick={() => act('group-directions-generate', async () => {
                  const r = await unwrap(api.industry.generateGroupDirections({ key: industryKey, provider, dataLanguage }));
                  if (!r || !r.saved || !Array.isArray(r.items) || r.items.length !== items.length) {
                    throw new Error('Server chưa xác nhận lưu kết quả Generate.');
                  }
                  return merge(r.items, { confirmed: false });
                })}
              >
                {busy ? 'Đang xử lý…' : 'Tạo đề xuất cho cả cụm'}
              </button>
              {!provider && <span className="muted small">Chọn Agent Provider trên thanh công cụ để tạo đề xuất.</span>}
            </div>
          </details>
        </div>
      )}
      <details className="card stack" data-ws-cluster-compare="1">
        <summary className="row between wrap">
          <div>
            <b>So sánh cả cụm</b>
            <div className="muted small">Tỷ trọng 5 tiêu chí của {items.length} website. Chọn một website để xem.</div>
          </div>
          {items.length > 0 && (
            <span className={`pill ${confirmedCount === items.length ? 'pill-ok' : ''}`} data-ws-confirmed-count="1">
              {confirmedCount}/{items.length} đã xác nhận
            </span>
          )}
        </summary>

        <div className="row wrap small muted" style={{ gap: 12 }} data-ws-legend="1">
          {WEBSITE_STRATEGY_CRITERIA.map((c) => (
            <span key={c.id} className="row" style={{ gap: 5, alignItems: 'center' }}>
              <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: c.color }} />
              <span>{c.label}</span>
            </span>
          ))}
        </div>

        <div className="stack small" data-ws-overview-list="1">
          {items.map((x) => {
            const isSelected = selected && selected.site_id === x.site_id;
            const sum = rowWeightSum(x);
            const hasWeights = x.has_criteria && sum > 0;
            const statusLabel = x.confirmed ? 'Đã xác nhận' : (hasWeights ? 'Chưa xác nhận' : 'Chưa thiết lập tỷ trọng');
            const statusClass = x.confirmed ? 'pill-ok' : 'pill-partial';

            return (
              <div
                key={x.site_id}
                data-direction-site={x.site_id}
                onClick={() => pickSite(x.site_id)}
                style={{
                  padding: '10px 12px',
                  borderRadius: 8,
                  border: isSelected ? '1px solid var(--brand)' : '1px solid var(--border, #e2e8f0)',
                  background: isSelected ? 'rgba(59, 130, 246, 0.04)' : 'transparent',
                  cursor: 'pointer',
                }}
              >
                <div className="row between wrap" style={{ marginBottom: 6 }}>
                  <span data-direction-domain="1">
                    <b>{x.domain}</b>
                    {x.is_primary_domain && <span className="pill" style={{ marginLeft: 6 }}>Domain chính</span>}
                  </span>
                  <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                    <span className={`pill ${statusClass}`}>{statusLabel}</span>
                    <button
                      type="button"
                      className="link"
                      data-act={`select-site-${x.site_id}`}
                      onClick={(e) => { e.stopPropagation(); pickSite(x.site_id); }}
                    >
                      {isSelected ? 'Đang chỉnh sửa' : 'Chỉnh sửa'}
                    </button>
                  </div>
                </div>

                {hasWeights ? (
                  <div
                    data-ws-stacked-bar={x.site_id}
                    style={{
                      display: 'flex',
                      height: 18,
                      borderRadius: 6,
                      overflow: 'hidden',
                      background: '#f1f5f9',
                    }}
                  >
                    {WEBSITE_STRATEGY_CRITERIA.map((meta) => {
                      const c = x.criteria.find((it) => it.id === meta.id);
                      const w = c && Number.isFinite(Number(c.weight)) ? Number(c.weight) : 0;
                      if (w <= 0) return null;
                      return (
                        <div
                          key={meta.id}
                          title={`${meta.label}: ${w}%`}
                          style={{
                            width: `${w}%`,
                            background: meta.color,
                            color: '#fff',
                            fontSize: 11,
                            fontWeight: 600,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {w >= 10 ? `${w}%` : ''}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="muted small" data-ws-no-weights={x.site_id}>
                    Chưa thiết lập tỷ trọng 5 tiêu chí.
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </details>
    </div>
  );
}
