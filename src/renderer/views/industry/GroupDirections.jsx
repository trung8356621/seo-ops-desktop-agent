import React, { useEffect, useRef, useState } from 'react';
import { api, unwrap } from '../../api';
import { directionRows } from './groupDirectionRows';

/**
 * §12 Group Directions, rendered inside the group's website card (Phân nhóm website): one row per website —
 * domain, then its direction textarea. One Generate for the whole group; edit and confirm in place.
 * Reads and mutations are numbered: only the latest read is applied, and never when a mutation (Generate,
 * Confirm or a manual edit) started after that read did — direction-context can take a minute on production, so a
 * read issued before the save must not wipe what Generate just returned.
 */
export function GroupDirections({
  industryKey, provider, dataLanguage, enabled, hydrating = false, busy, runAction,
  initialSites = null, loadSites = null,
}) {
  // Report overview passes the rows it already has (industry.summary) and a light re-read; the wizard falls back to
  // direction-context.
  const [items, setItems] = useState(() => (initialSites ? directionRows(initialSites) : []));
  const skipMountRead = useRef(!!initialSites);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const readSeq = useRef(0);
  const mutSeq = useRef(0);
  const wasBusy = useRef(busy);

  const load = async () => {
    if (!industryKey || !enabled || hydrating) return;
    const read = ++readSeq.current;
    const mutAtStart = mutSeq.current;
    const current = () => read === readSeq.current && mutAtStart === mutSeq.current;
    setLoading(true);
    setError(null);
    try {
      const sites = loadSites ? await loadSites() : (await unwrap(api.industry.directionContext(industryKey))).sites;
      if (current()) setItems(directionRows(sites));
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
  // Generate finished in the main process (maybe started from a view that was left meanwhile): re-read saved drafts.
  useEffect(() => api.onEvent((ev) => {
    if (ev && ev.type === 'industry.directions_saved' && (!ev.key || ev.key === industryKey)) load();
  }), [industryKey, enabled, hydrating, loadSites]);
  // An action that finished while this view was unmounted/remounted (e.g. Generate, then menu away and back):
  // re-read the server once the shared action lock is released.
  useEffect(() => {
    if (wasBusy.current && !busy) load();
    wasBusy.current = busy;
  }, [busy]);
  if (!enabled) return null;

  const patch = (siteId, direction) => {
    mutSeq.current += 1; // a manual edit wins over any read still in flight
    setItems((xs) => xs.map((x) => (x.site_id === siteId ? { ...x, direction, confirmed: false } : x)));
  };
  const payload = () => items.map(({ site_id, direction }) => ({ site_id, direction: String(direction || '').trim() }));
  const valid = items.length > 0 && items.every((x) => x.direction.trim());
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
    const byId = new Map((saved || []).map((x) => [Number(x.site_id), String(x.direction || '')]));
    return items.map((x) => (byId.has(x.site_id) ? { ...x, direction: byId.get(x.site_id), ...extra } : x));
  };
  const confirmedCount = items.filter((x) => x.confirmed).length;

  return (
    <div className="stack" data-industry-group-directions="1">
      <div className="row between">
        <b>Định hướng phát triển</b>
        {items.length > 0 && <span className={`pill ${confirmedCount === items.length ? 'pill-ok' : ''}`}>{confirmedCount}/{items.length} đã xác nhận</span>}
      </div>
      {loading && items.length === 0 && <div className="muted small">Đang tải website trong nhóm…</div>}
      {error && (
        <div className="banner error small row between" data-group-directions-error="1">
          <span>{error}</span>
          <button type="button" disabled={busy || loading} onClick={() => load()}>Tải lại</button>
        </div>
      )}
      {items.map((x) => (
        <div className="stack small" key={x.site_id} data-direction-site={x.site_id}>
          <span data-direction-domain="1">
            <b>{x.domain}</b>
            {x.is_primary_domain && <span className="pill" style={{ marginLeft: 6 }}>Domain chính</span>}
            {x.confirmed && <span className="pill pill-ok" style={{ marginLeft: 6 }}>Đã xác nhận</span>}
          </span>
          <textarea
            rows={2}
            value={x.direction}
            disabled={busy}
            placeholder="Một câu định hướng cho website này"
            aria-label={`Định hướng ${x.domain}`}
            onChange={(e) => patch(x.site_id, e.target.value)}
            maxLength={1000}
          />
        </div>
      ))}
      {items.length > 0 && (
        <div className="row wrap">
          <button className="primary" disabled={busy || !provider} data-act="group-directions-generate" onClick={() => act('group-directions-generate', async () => {
            const r = await unwrap(api.industry.generateGroupDirections({ key: industryKey, provider, dataLanguage }));
            if (!r || !r.saved || !Array.isArray(r.items) || r.items.length !== items.length) {
              throw new Error('Server chưa xác nhận lưu kết quả Generate.');
            }
            return merge(r.items, { confirmed: false });
          })}>{busy ? 'Đang xử lý…' : 'Generate định hướng'}</button>
          <button disabled={busy || !valid} data-act="group-directions-confirm" onClick={() => act('group-directions-confirm', async () => {
            const r = await unwrap(api.industry.confirmDirections(industryKey, payload()));
            if (!r || !Array.isArray(r.confirmed) || r.confirmed.length !== items.length) {
              throw new Error('Server chưa xác nhận lưu định hướng.');
            }
            return merge(r.confirmed, { confirmed: true });
          })}>Xác nhận định hướng</button>
          {!provider && <span className="muted small">Chọn AI Provider trên thanh công cụ để Generate.</span>}
        </div>
      )}
    </div>
  );
}
