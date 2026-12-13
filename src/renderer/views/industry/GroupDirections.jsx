import React, { useEffect, useState } from 'react';
import { api, unwrap } from '../../api';

export function GroupDirections({ industryKey, provider, dataLanguage, enabled, busy, runAction }) {
  const [items, setItems] = useState([]);
  const [error, setError] = useState(null);
  const load = async () => {
    if (!industryKey || !enabled) return;
    const ctx = await unwrap(api.industry.directionContext(industryKey));
    setItems((ctx.sites || []).map((s) => ({ site_id: s.site_id, domain: s.domain || `Site ${s.site_id}`,
      is_primary_domain: s.is_primary_domain === true, direction: s.direction_draft || s.direction || '', confirmed: !!s.direction_confirmed_at })));
  };
  useEffect(() => { load().catch((e) => setError(e.message)); }, [industryKey, enabled]);
  if (!enabled) return null;
  const patch = (siteId, direction) => setItems((xs) => xs.map((x) => x.site_id === siteId ? { ...x, direction, confirmed: false } : x));
  const payload = () => items.map(({ site_id, direction }) => ({ site_id, direction: String(direction || '').trim() }));
  const valid = items.length > 0 && items.every((x) => x.direction.trim());
  const act = async (key, fn) => { setError(null); try { const r = await runAction(key, fn); if (r) await load(); } catch (e) { setError(e.message || String(e)); } };
  return <div className="card stack" data-industry-group-directions="1">
    <div className="row between"><b>Định hướng phát triển theo nhóm website</b><span className="pill">{items.filter((x) => x.confirmed).length}/{items.length} đã xác nhận</span></div>
    <div className="muted small">Agent nhận toàn bộ website cùng nhóm trong một lượt; domain chính là điểm neo, website phụ phân hóa theo định vị và nhu cầu khách hàng.</div>
    {error && <div className="banner error small">{error}</div>}
    {items.map((x) => <label className="stack small" key={x.site_id}>
      <span><b>{x.domain}</b>{x.is_primary_domain ? ' · Domain chính' : ' · Website phụ'}{x.confirmed ? ' · Đã xác nhận' : ''}</span>
      <textarea rows={2} value={x.direction} disabled={busy} onChange={(e) => patch(x.site_id, e.target.value)} maxLength={1000} />
    </label>)}
    <div className="row wrap">
      <button className="primary" disabled={busy || !provider} onClick={() => act('group-directions-generate', async () => {
        const r = await unwrap(api.industry.generateGroupDirections({ key: industryKey, provider, dataLanguage }));
        setItems((xs) => xs.map((x) => ({ ...x, direction: r.items.find((i) => i.site_id === x.site_id)?.direction || x.direction, confirmed: false })));
        return r;
      })}>Generate định hướng</button>
      <button disabled={busy || !valid} onClick={() => act('group-directions-save', () => unwrap(api.industry.saveDirectionDrafts(industryKey, payload())))}>Lưu chỉnh sửa</button>
      <button className="primary" disabled={busy || !valid} onClick={() => act('group-directions-confirm', () => unwrap(api.industry.confirmDirections(industryKey, payload())))}>Xác nhận định hướng</button>
    </div>
  </div>;
}
