import React, { useEffect, useMemo, useState } from 'react';
import { api, unwrap, useAction, useResource, useStore } from './data';
import { ActionPanel, Advanced, Badge, Card, KV, LoadState, SiteSelect, Table, Title, day } from './ui';
import { directionChange, directionConfirmGate } from './model.mjs';
import { directionRows, isRowValid, rowWeightSum } from '../../industry/groupDirectionRows';
import { WEBSITE_STRATEGY_CRITERIA } from '../../../../shared/website-strategy.js';
import { WebsiteStrategyView } from '../../WebsiteStrategyView';

/**
 * 3 · Định hướng website (cluster summary) · 3a · Chỉnh bản nháp (one website) · 3b · Xem trước xác nhận (whole cluster).
 * Confirming the cluster is its own screen: preview of every website, changes and unmet conditions, one confirmation.
 * New research only suggests a review (keep or update); nothing is invalidated by a timestamp.
 */

const CRIT = Object.fromEntries(WEBSITE_STRATEGY_CRITERIA.map((c) => [c.id, c]));
const short = (t, n = 90) => { const s = String(t || ''); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const topCriterion = (row) => {
  if (!row.has_criteria) return null;
  const c = [...row.criteria].sort((a, b) => Number(b.weight || 0) - Number(a.weight || 0))[0];
  return c && Number(c.weight) > 0 ? `${CRIT[c.id] ? CRIT[c.id].label : c.id} ${c.weight}%` : null;
};
const reviewState = (row) => { const lc = row.lifecycle; return lc ? (typeof lc.review === 'string' ? lc.review : lc.review && lc.review.state) : null; };
const statusOf = (row) => (row.confirmed ? (reviewState(row) === 'review_suggested' ? ['Nên xem lại', 'warn'] : ['Đã xác nhận', 'ok']) : row.confirmed_direction ? ['Có thay đổi', 'warn'] : row.direction ? ['Bản nháp', 'warn'] : ['Chưa có', '']);

/** Items for save / confirm: every website of the cluster (the backend requires full coverage). */
function payload(rows) {
  return rows.map((r) => ({
    site_id: r.site_id,
    direction: String(r.direction || '').trim(),
    ...(r.period_priorities && r.period_priorities.length ? { period_priorities: r.period_priorities } : {}),
    ...(r.depends_on_gaps && r.depends_on_gaps.length ? { depends_on_gaps: r.depends_on_gaps } : {}),
    ...(rowWeightSum(r) === 100 ? { criteria: r.criteria.map((c) => ({ id: c.id, direction: String(c.direction || '').trim(), weight: Number(c.weight) })) } : {}),
  }));
}

export function DirectionModule({ ctx }) {
  const { cluster, nav } = ctx;
  const key = cluster ? cluster.key : null;
  const sum = useResource(key ? `ind:summary:${key}` : null, () => unwrap(api.industry.summary(key)));
  const rows = useMemo(() => (sum.data && Array.isArray(sum.data.sites) ? directionRows(sum.data.sites) : []), [sum.data]);
  if (!cluster) return <Card><div className="p2-empty">Chưa có cụm ngành.</div></Card>;
  const crumbs = [{ label: 'Định hướng website', onClick: nav.screen !== 'main' ? () => ctx.go('website-strategy') : null }];
  if (!sum.data) return <><Title crumbs={crumbs} /><LoadState state={sum.status === 'error' ? sum : { status: 'loading' }} what="định hướng website" onRetry={sum.reload} testId="direction" /></>;
  const p = { ctx, sum, rows, crumbs };
  if (nav.screen === 'edit') return <Edit {...p} />;
  if (nav.screen === 'preview') return <Preview {...p} />;
  return <DirectionMain {...p} />;
}

function DirectionMain({ ctx, rows, crumbs }) {
  const { go, cluster } = ctx;
  const pending = rows.filter((r) => !r.confirmed);
  const drafts = pending.filter((r) => String(r.direction || '').trim());
  const review = rows.filter((r) => r.confirmed && reviewState(r) === 'review_suggested');
  const researchOk = directionConfirmGate(cluster, { gateMode: ctx.ws.gateMode, researchAvailable: ctx.ws.researchAvailable }).research === true;
  return (
    <>
      <Title crumbs={crumbs} sub={['So sánh vai trò trước khi xác nhận chung cho cả cụm', 'Chọn một website để chỉnh bản nháp']} testId="direction" />
      {pending.length && !drafts.length
        ? <ActionPanel tone="warn" title={`${pending.length} website chưa có định hướng`} text="Agent đề xuất bản nháp trong công cụ đầy đủ, hoặc bạn viết cho từng website." primary={{ label: 'Chỉnh website đầu tiên', onClick: () => go('website-strategy', 'edit', { siteId: pending[0].site_id }), testId: 'direction-first' }} testId="direction-empty" />
        : pending.length
        ? <ActionPanel title={`${drafts.length} bản nháp chưa xác nhận`} text={researchOk ? 'Xác nhận một lần cho cả cụm sau khi xem trước.' : 'Chưa thể xác nhận: cần báo cáo nghiên cứu thị trường đã duyệt. Vẫn có thể xem trước.'} tone={researchOk ? '' : 'warn'} primary={{ label: 'Xem trước cả cụm', onClick: () => go('website-strategy', 'preview'), testId: 'direction-preview' }} testId="direction-drafts" />
        : review.length
          ? <ActionPanel tone="warn" title={`Có nghiên cứu mới: ${review.length} website nên xem lại định hướng`} text="Bạn có thể giữ bản đang dùng hoặc cập nhật. Bản đang dùng vẫn có hiệu lực." primary={{ label: 'Xem website đầu tiên', onClick: () => go('website-strategy', 'edit', { siteId: review[0].site_id }) }} testId="direction-review" />
          : <ActionPanel title={`Định hướng ${rows.length} website đã được xác nhận`} text="Chỉ cần xem lại khi có nghiên cứu mới hoặc thay đổi kinh doanh." testId="direction-ok" />}
      <Card title="So sánh định vị" testId="direction-table">
        <Table testId="direction" rowKey={(r) => r.site_id} rows={rows} onRow={(r) => go('website-strategy', 'edit', { siteId: r.site_id })} columns={[
          { key: 'domain', label: 'Website', strong: true, render: (r) => <span data-p2-dir-site={r.domain}>{r.domain}</span> },
          { key: 'role', label: 'Vai trò đề xuất', render: (r) => short(r.direction) || <span className="p2-note">Chưa có</span> },
          { key: 'prio', label: 'Ưu tiên', render: (r) => (r.period_priorities[0] ? short(r.period_priorities[0], 60) : topCriterion(r)) || <span className="p2-note">—</span> },
          { key: 'status', label: 'Trạng thái', render: (r) => { const [l, t] = statusOf(r); return <Badge tone={t} testId={`dir-${r.site_id}`}>{l}</Badge>; } },
        ]} />
      </Card>
      <Advanced label="Công cụ đầy đủ (tạo đề xuất bằng agent, biểu đồ tỷ trọng)" testId="direction-legacy">
        {() => <WebsiteStrategyView dataLanguage="all" provider={ctx.provider} onGo={(t) => go(t)} focusSiteId={ctx.siteId} onSelectSite={ctx.selectSite} />}
      </Advanced>
    </>
  );
}

function Edit({ ctx, sum, rows, crumbs }) {
  const { go, cluster } = ctx;
  const siteId = ctx.nav.params.siteId ?? ctx.siteId ?? (rows[0] && rows[0].site_id);
  const base = rows.find((r) => r.site_id === Number(siteId)) || rows[0] || null;
  const [draft, setDraft] = useState(base);
  useEffect(() => { setDraft(base); }, [base && base.site_id, sum.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = useAction();
  const store = useStore();
  const hist = useResource(base ? `ind:dirhist:${cluster.key}:${base.site_id}` : null, () => unwrap(api.industry.directionHistory(cluster.key, base.site_id)));
  if (!base || !draft) return <><Title crumbs={[...crumbs, { label: 'Chỉnh bản nháp' }]} /><Card><div className="p2-empty">Cụm chưa có website.</div></Card></>;
  const sites = rows.map((r) => ({ site_id: r.site_id, domain: r.domain }));
  const changed = JSON.stringify([draft.direction, draft.criteria]) !== JSON.stringify([base.direction, base.criteria]);
  const sumW = rowWeightSum(draft);
  const save = () => act.run('save', async () => {
    const all = rows.map((r) => (r.site_id === draft.site_id ? draft : r));
    await unwrap(api.industry.saveDirectionDrafts(cluster.key, payload(all)));
    store.invalidate('ind:');
  }, 'Đã lưu bản nháp. Xác nhận nằm ở màn xem trước cả cụm.');
  const keep = () => act.run('keep', async () => { await unwrap(api.industry.keepDirections(cluster.key, [base.site_id])); store.invalidate('ind:'); }, 'Đã giữ định hướng đang dùng.');
  const setCrit = (id, field, v) => setDraft((d) => ({ ...d, criteria: d.criteria.map((c) => (c.id === id ? { ...c, [field]: v } : c)) }));
  const review = base.confirmed && reviewState(base) === 'review_suggested';
  const versions = (hist.data && hist.data.versions) || null;
  return (
    <>
      <Title crumbs={[...crumbs, { label: 'Chỉnh bản nháp' }]} sub={['Chỉ chỉnh website đang chọn', 'Xác nhận toàn cụm nằm ở màn xem trước']} right={<SiteSelect sites={sites} value={base.site_id} onChange={(id) => { ctx.selectSite(id); go('website-strategy', 'edit', { siteId: id }); }} testId="direction" />} testId="direction-edit" />
      {review && !changed
        ? <ActionPanel tone="warn" title="Có nghiên cứu mới hơn bản đang dùng" text="Giữ bản đang dùng hoặc chỉnh rồi lưu bản nháp mới." secondary={{ label: act.busy === 'keep' ? 'Đang lưu…' : 'Giữ bản đang dùng', onClick: keep, disabled: !!act.busy, testId: 'direction-keep' }} primary={{ label: 'Xem trước cả cụm', onClick: () => go('website-strategy', 'preview') }} testId="direction-review" />
        : <ActionPanel title={changed ? 'Có thay đổi chưa lưu' : base.confirmed ? 'Định hướng đang dùng' : 'Bản nháp chưa xác nhận'} text={sumW !== 100 && draft.has_criteria ? `Tổng tỷ trọng đang là ${sumW}%, cần đúng 100%.` : base.confirmed ? 'Bản đang dùng giữ hiệu lực đến khi bạn xác nhận cả cụm.' : 'Lưu bản nháp; xác nhận chung cho cả cụm ở màn xem trước.'} tone={sumW !== 100 && draft.has_criteria ? 'warn' : ''} secondary={changed ? { label: 'Hủy chỉnh sửa', onClick: () => setDraft(base), testId: 'direction-cancel' } : { label: 'Xem trước cả cụm', onClick: () => go('website-strategy', 'preview') }} primary={{ label: act.busy === 'save' ? 'Đang lưu…' : 'Lưu bản nháp', onClick: save, disabled: !changed || !!act.busy || !String(draft.direction || '').trim(), testId: 'direction-save' }} testId="direction-edit" />}
      {act.error && <div className="p2-inline-err" data-p2-error="direction">{act.error}</div>}
      {act.notice && <div className="p2-note" data-p2-notice="direction">{act.notice}</div>}
      <div className="p2-grid-wide">
        <Card title="Định vị dài hạn" testId="direction-position">
          <div className="p2-kv">
            <div className="p2-kv-item"><div className="p2-kv-label">Vai trò chính</div>
              <textarea className="p2-textarea" rows={3} value={draft.direction} onChange={(e) => setDraft((d) => ({ ...d, direction: e.target.value }))} data-p2-dir-input="direction" /></div>
            {draft.criteria.map((c) => (
              <div key={c.id} className="p2-kv-item" data-p2-crit={c.id}>
                <div className="p2-kv-label"><i className="p2-swatch" style={{ background: CRIT[c.id] ? CRIT[c.id].color : '#999' }} />{CRIT[c.id] ? CRIT[c.id].label : c.id}
                  <input type="number" min="0" max="100" value={c.weight} onChange={(e) => setCrit(c.id, 'weight', e.target.value)} style={{ width: 70, marginLeft: 'auto' }} data-p2-crit-weight={c.id} />%</div>
                <input className="p2-textarea" value={c.direction} onChange={(e) => setCrit(c.id, 'direction', e.target.value)} placeholder={CRIT[c.id] ? CRIT[c.id].description : ''} style={{ marginTop: 6 }} data-p2-crit-dir={c.id} />
              </div>
            ))}
          </div>
        </Card>
        <Card title="Ưu tiên kỳ này" testId="direction-period">
          <KV items={[
            { label: 'Mục tiêu', value: base.period_priorities.length ? <ul style={{ margin: 0, paddingLeft: 18 }}>{base.period_priorities.map((x, i) => <li key={i}>{x}</li>)}</ul> : null, plain: true, empty: 'Agent chưa đề xuất ưu tiên kỳ này' },
            { label: 'Dựa trên phát hiện thiếu bằng chứng', value: base.depends_on_gaps.length ? `${base.depends_on_gaps.length} phát hiện` : null, empty: 'Không có', onClick: base.depends_on_gaps.length ? () => go('market-research', 'list', { claim: 'missing_evidence' }) : null },
            { label: 'Bản đang dùng', value: base.confirmed_at ? `Xác nhận ${day(base.confirmed_at)}` : null, empty: 'Chưa xác nhận' },
            { label: 'Tổng tỷ trọng', value: draft.has_criteria || sumW ? `${sumW}%` : null, empty: 'Chưa có tỷ trọng' },
          ]} />
          <details className="p2-advanced" style={{ marginTop: 10 }} data-p2-history="direction">
            <summary>Lịch sử phiên bản{versions ? ` (${versions.length})` : ''}</summary>
            {hist.status === 'error' && <div className="p2-inline-err">{hist.message} <button type="button" className="p2-link" onClick={hist.reload}>Thử lại</button></div>}
            {versions && (versions.length ? <div className="p2-history">{versions.map((v) => <div key={v.version} className="p2-history-item" data-p2-dir-version={v.version}><div className="p2-note">v{v.version} · {v.status === 'active' ? 'đang dùng' : 'bản cũ'}{v.confirmed_at ? ` · ${day(v.confirmed_at)}` : ''}</div><div>{v.direction}</div>{v.change_note && <div className="p2-note">{v.change_note}</div>}</div>)}</div> : <div className="p2-note">Chưa có phiên bản đã xác nhận.</div>)}
          </details>
        </Card>
      </div>
    </>
  );
}

function Preview({ ctx, rows, crumbs }) {
  const { go, cluster } = ctx;
  const act = useAction();
  const store = useStore();
  const valid = rows.filter(isRowValid);
  const gate = directionConfirmGate(cluster, { gateMode: ctx.ws.gateMode, researchAvailable: ctx.ws.researchAvailable, total: rows.length, valid: valid.length });
  const unmet = gate.unmet;
  const confirm = () => act.run('confirm', async () => {
    const r = await unwrap(api.industry.confirmDirections(cluster.key, payload(rows)));
    if (!r || !Array.isArray(r.confirmed) || r.confirmed.length !== rows.length) throw new Error('Máy chủ chưa xác nhận đủ các website.');
    store.invalidate('ind:', 'fnd:status:');
    go('website-strategy');
  }, `Đã xác nhận định hướng ${rows.length} website.`);
  return (
    <>
      <Title crumbs={[...crumbs, { label: 'Xem trước xác nhận' }]} sub={[`Xác nhận ${rows.length} website cùng lúc; website không đổi giữ nguyên phiên bản và ngày xác nhận`]} testId="direction-preview" />
      <ActionPanel tone={gate.canConfirm ? '' : 'warn'}
        title={gate.canConfirm ? `Sẵn sàng xác nhận định hướng ${rows.length} website` : gate.research === false ? 'Chưa thể xác nhận: cần báo cáo nghiên cứu thị trường đã duyệt' : 'Chưa thể xác nhận cả cụm'}
        text={gate.canConfirm ? 'Định hướng đang dùng được giữ trong lịch sử phiên bản.' : `${valid.length}/${rows.length} bản nháp hợp lệ. Chưa đạt: ${unmet.join('; ')}.${gate.research === false ? ' Định hướng đang dùng vẫn giữ hiệu lực.' : ''}`}
        secondary={[gate.research === false ? { label: 'Mở nghiên cứu', onClick: () => go('market-research'), testId: 'direction-open-research' } : null, { label: 'Hủy', onClick: () => go('website-strategy'), testId: 'direction-preview-cancel' }]}
        primary={{ label: act.busy ? 'Đang xác nhận…' : `Xác nhận ${rows.length} website`, onClick: confirm, disabled: !gate.canConfirm || !!act.busy, title: gate.canConfirm ? null : unmet.join('; '), testId: 'direction-confirm' }} testId="direction-preview" />
      {act.error && <div className="p2-inline-err" data-p2-error="direction-confirm">{act.error}</div>}
      <Card title="Phạm vi thay đổi" testId="direction-scope">
        <Table testId="direction-preview" rowKey={(r) => r.site_id} rows={rows} onRow={(r) => go('website-strategy', 'edit', { siteId: r.site_id })} columns={[
          { key: 'domain', label: 'Website', strong: true, render: (r) => <span data-p2-preview-site={r.domain}>{r.domain}</span> },
          { key: 'role', label: 'Định vị', render: (r) => short(r.direction, 70) || <span className="p2-note">Chưa có</span> },
          { key: 'change', label: 'Thay đổi', render: (r) => <span data-p2-preview-change={r.site_id}>{directionChange(r)}</span> },
          { key: 'check', label: 'Kiểm tra', render: (r) => (isRowValid(r) ? <Badge tone="ok">Hợp lệ</Badge> : <Badge tone="err">{!String(r.direction || '').trim() ? 'Thiếu định vị' : `Tỷ trọng ${rowWeightSum(r)}%`}</Badge>) },
        ]} />
      </Card>
    </>
  );
}
