import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, unwrap, useStore } from './data';
import { Advanced, Badge, day, fmt } from './ui';
import { CLAIMS, CLAIM_BY, QUALITY_BUCKET, claimStats, filterFindings, findingsOf, numberWarnings, sessionState } from './model.mjs';
import { pageOf } from './industryModel.mjs';
import { Back, Head, Notice, setView, useKeepScroll, useView } from './industryUi';
import { Claim, Failure, FindingActions, ReviewBadge, Statement, anchorOf, useEvidenceReview, useReviewOps } from './researchUi';
import { CONFIDENCE, SECTIONS, capabilityName, evidenceOf, missingLabel, sectionLabel } from './researchModel.mjs';
import { useTools, toolActions } from '../../market-research/ToolReadiness';
import { useAudit, FindingTools, AuditQueue, useContexts } from '../../market-research/ReviewTools';

/**
 * Danh sách phát hiện: one list with search and direct filters, the open finding beside it (statement, evidence,
 * history, actions). Every number elsewhere in the module opens this screen with its filter.
 */

const VIEW = { q: '', section: '', claim: '', siteId: '', capability: null, bucket: null, numbers: false, page: 1, sel: null, scroll: 0 };
const SIZE = 20;
const FROM = { approve: 'Duyệt báo cáo', sources: 'Nguồn dữ liệu', audit: 'Tìm thêm bằng chứng' };
const seen = new WeakSet();
/** A link to one finding opens its part of the report, so the row is beside its neighbours. */
const sectionOf = (uid) => String(uid || '').split('/')[0];

/** A link names the filter or the finding; the same link is applied once, so "Quay lại" keeps what the user set. */
function useListView(id, params) {
  if (!seen.has(params)) {
    seen.add(params);
    const named = ['claim', 'section', 'capability', 'bucket', 'numbers', 'uid'].some((k) => k in params);
    if (named) setView(id, { ...VIEW, section: params.section || sectionOf(params.uid), claim: params.claim || '', capability: params.capability || null, bucket: QUALITY_BUCKET[params.bucket] ? params.bucket : null, numbers: !!params.numbers, sel: params.uid || null, page: params.uid ? null : 1 });
  }
  return useView(id, VIEW);
}

export function Findings({ ctx, session, open }) {
  const { cluster, nav, go } = ctx;
  const st = sessionState(session);
  const id = `${cluster.key}:rs-list:${st.ref || 'used'}`;
  const [v, set] = useListView(id, nav.params);
  const host = useKeepScroll(id);
  const active = ['review', 'rejected'].includes(st.status);
  const ev = useEvidenceReview(active ? st.ref : null, session);
  const ops = useReviewOps(st, ctx, ev, session);
  const findings = useMemo(() => findingsOf(session), [session]);
  const stats = claimStats(findings);
  const warnings = useMemo(() => numberWarnings(session), [session]);
  const inBucket = v.bucket && ev.quality ? new Set(ev.quality.rows.filter((r) => r.bucket === v.bucket).map((r) => r.finding)) : null;
  const filtered = filterFindings(findings, { claim: v.claim || null, capability: v.capability, siteId: v.siteId || null }, session)
    .filter((f) => (!v.section || f.section === v.section) && (!v.bucket || (inBucket && inBucket.has(f.uid))) && (!v.numbers || warnings.has(f.uid)));
  const asked = v.page == null ? Math.floor(Math.max(0, filtered.findIndex((f) => f.uid === v.sel)) / SIZE) + 1 : v.page;
  const pg = pageOf(filtered, { q: v.q, page: asked, size: SIZE, text: (f) => [f.statement, sectionLabel(f.section), f.missing && f.missing.what] });
  const sel = pg.rows.find((f) => f.uid === v.sel) || pg.rows[0] || null;
  const panel = useRef(null);
  useEffect(() => { if (panel.current) panel.current.scrollTop = 0; }, [sel && sel.uid]);
  const special = v.capability ? missingLabel(v.capability) : v.bucket ? QUALITY_BUCKET[v.bucket].label : v.numbers ? 'Có số chưa thấy trong nguồn' : null;
  const filterOn = v.q || v.section || v.claim || v.siteId || special;
  const from = FROM[nav.params.from] ? nav.params.from : null;
  const sites = cluster.sites.filter((s) => findings.some((f) => f.siteIds.includes(Number(s.site_id))));
  const pick = (uid) => set({ ...VIEW, scroll: v.scroll, section: sectionOf(uid), sel: uid, page: null });
  const gone = v.sel && !findings.some((f) => f.uid === v.sel);
  return (
    <div className="ik-sheet ik-detail" ref={host} data-rs-screen="list">
      <Back label={from ? FROM[from] : 'Tổng quan'} onClick={() => (from ? open(from) : go('market-research', 'main', nav.params.ref ? { ref: nav.params.ref } : {}))} />
      <Head title="Phát hiện nghiên cứu" testId="research-list" meta={[`${fmt(stats.total)} phát hiện`, st.researchDate ? `Báo cáo ngày ${day(st.researchDate)}` : null]} text="Mỗi phát hiện là một điều báo cáo rút ra, kèm loại căn cứ và nguồn. Chọn một dòng để xem bằng chứng." />
      <div className="ik-tools">
        <input type="search" value={v.q} placeholder="Tìm trong nội dung phát hiện" aria-label="Tìm trong nội dung phát hiện" onChange={(e) => set({ q: e.target.value, page: 1 })} data-rs-search="1" />
        <select value={v.section} aria-label="Nội dung nghiên cứu" onChange={(e) => set({ section: e.target.value, page: 1 })} data-rs-filter="section"><option value="">Tất cả nội dung</option>{SECTIONS.map((s) => { const n = findings.filter((f) => f.section === s.id).length; return n > 0 && <option key={s.id} value={s.id}>{s.label} ({n})</option>; })}</select>
        <select value={v.claim} aria-label="Loại phát hiện" onChange={(e) => set({ claim: e.target.value, page: 1 })} data-rs-filter="claim"><option value="">Tất cả loại</option>{CLAIMS.map((c) => <option key={c.key} value={c.key}>{c.label} ({stats.by[c.key]})</option>)}</select>
        {sites.length > 1 && <select value={v.siteId} aria-label="Website" onChange={(e) => set({ siteId: e.target.value, page: 1 })} data-rs-filter="site"><option value="">Mọi website</option>{sites.map((s) => <option key={s.site_id} value={s.site_id}>{s.domain}</option>)}</select>}
        <span className="ik-quiet" data-ik-total={pg.total}>{pg.total ? `${fmt(pg.from)} đến ${fmt(pg.to)} trong ${fmt(pg.total)}` : 'Không có kết quả'}</span>
        {filterOn && <button type="button" className="p2-link" onClick={() => set({ ...VIEW })} data-ik-act="clear-filter">Bỏ lọc</button>}
      </div>
      {special && <div className="rs-special" data-rs-special={v.capability || v.bucket || 'numbers'}>Đang lọc: <b>{special}</b></div>}
      {gone && <Notice testId="gone" title="Phát hiện không còn trong báo cáo này" text="Có thể đã được rút hoặc thay bằng phát hiện khác." />}
      {pg.total === 0 ? <div className="ik-empty" data-ik-empty="search"><b>Không có phát hiện phù hợp</b><span>Thử từ khác hoặc bỏ lọc.</span></div> : (
        <div className="ik-split rs-split">
          <div data-p2-rows="findings">
            <div className="ik-row ik-row-head rs-row"><span>Phát hiện</span><span>Loại</span><span>Độ tin cậy</span></div>
            {pg.rows.map((f) => {
              const row = active ? ev.byFinding.get(f.uid) : null;
              return (
                <button key={f.uid} type="button" className={`ik-row rs-row${sel === f ? ' on' : ''}`} aria-pressed={sel === f} onClick={() => set({ sel: f.uid, page: pg.page })} data-p2-row={f.uid}>
                  <span><span className="rs-text">{f.statement}</span><span className="ik-quiet rs-sub">{sectionLabel(f.section)}{row && !['untouched', 'awaiting_evidence'].includes(row.state) && <> <ReviewBadge row={row} /></>}</span></span>
                  <Claim type={f.claim} /><span className="ik-quiet">{f.claim === 'missing_evidence' ? '—' : CONFIDENCE[f.confidence] || '—'}</span>
                </button>
              );
            })}
            {pg.pages > 1 && (
              <div className="ik-pager" data-ik-pages={pg.pages}>
                <button type="button" className="p2-link" disabled={pg.page <= 1} onClick={() => set({ page: pg.page - 1, sel: null })} data-ik-page="prev">← Trang trước</button>
                <span>Trang {pg.page}/{pg.pages}</span>
                <button type="button" className="p2-link" disabled={pg.page >= pg.pages} onClick={() => set({ page: pg.page + 1, sel: null })} data-ik-page="next">Trang sau →</button>
              </div>
            )}
          </div>
          <aside className="ik-panel" ref={panel} data-rs-panel={sel.uid}>
            <Finding key={sel.uid} f={sel} ctx={ctx} st={st} session={session} row={active ? ev.byFinding.get(sel.uid) : null} ops={ops} unsourced={warnings.get(sel.uid) || []} onPick={pick} open={open} />
          </aside>
        </div>
      )}
    </div>
  );
}

const USE = {
  verified_fact: 'Có nguồn xác nhận. Được dùng cho định hướng và chiến lược.',
  inference: 'Agent rút ra từ các nguồn bên dưới. Được dùng kèm căn cứ.',
  assumption: 'Chưa có nguồn xác nhận. Được chuyển sang bước sau với nhãn giả định.',
  missing_evidence: 'Chưa đủ căn cứ để kết luận. Không dùng cho bước sau, chỉ lưu để theo dõi.',
};

function Evidence({ items, onPick }) {
  const [all, setAll] = useState(false);
  if (!items.length) return <p className="ik-quiet">Chưa có bằng chứng gắn với phát hiện này.</p>;
  return (
    <>
      <ul className="rs-evidence" data-rs-evidence={items.length}>
        {(all ? items : items.slice(0, 5)).map((e) => (
          <li key={e.ref} data-rs-ref={e.ref}>
            <span className="ik-quiet">{e.kind}{e.at ? `, ${day(e.at)}` : ''}</span>
            {e.uid ? <button type="button" className="p2-link rs-text" onClick={() => onPick(e.uid)} data-rs-ref-open={e.uid}>{e.title}</button> : <span>{e.title || '—'}</span>}
            {e.url && <code className="rs-url">{e.url}</code>}
          </li>
        ))}
      </ul>
      {items.length > 5 && <button type="button" className="p2-link" onClick={() => setAll(!all)}>{all ? 'Thu gọn' : `Xem thêm ${items.length - 5} nguồn`}</button>}
    </>
  );
}

/** The open finding: what it says, how far to trust it, what it stands on, what the Owner can do. */
function Finding({ f, ctx, st, session, row, ops, unsourced, onPick, open }) {
  const [hist, setHist] = useState(null);
  const loadHist = async () => { if (hist || f.id == null) return; try { const r = await unwrap(api.marketResearch.findingHistory(st.ref, f.id)); setHist(r.revisions || []); } catch (e) { setHist({ error: e.message }); } };
  const items = useMemo(() => evidenceOf(f, session), [f, session]);
  const red = f.claim === 'missing_evidence';
  const sites = ctx.cluster.sites.filter((s) => f.siteIds.includes(Number(s.site_id))).map((s) => s.domain);
  const older = Array.isArray(hist) ? hist.filter((x) => x.revision < f.revision).slice().reverse() : [];
  return (
    <>
      <div className="rs-panel-top"><Claim type={f.claim} full />{!red && CONFIDENCE[f.confidence] && <span>Độ tin cậy: {CONFIDENCE[f.confidence].toLowerCase()}</span>}</div>
      <div className="rs-statement" data-p2-card="finding-current"><Statement text={f.statement} /></div>
      <p className="ik-quiet">{USE[f.claim]}</p>
      {unsourced.length > 0 && <p data-p2-kv="number-warning"><Badge tone="warn">Cần kiểm tra số</Badge> Chưa thấy trong nguồn đã dẫn: {unsourced.join(', ')}.</p>}
      {red && f.missing && <section><h4>Cần bổ sung</h4>{f.missing.what && f.missing.what.trim() !== f.statement.trim() && <p>{f.missing.what}</p>}{f.missing.how_to_obtain && <p className="ik-quiet">Cách bổ sung: {f.missing.how_to_obtain}</p>}{f.capabilities.length > 0 && <p>{f.capabilities.map(capabilityName).join(', ')}. <button type="button" className="p2-link" onClick={() => open('sources', { capability: f.capabilities[0] })} data-p2-primary="finding-evidence">Xem cách bổ sung nguồn</button></p>}</section>}
      {row && (
        <section data-p2-finding-bar={f.uid}><h4>Xử lý</h4>
          <p data-p2-kv="finding-review"><ReviewBadge row={row} />{['proposed', 'pending', 'stale', 'failed'].includes(row.state) && <> <button type="button" className="p2-link" onClick={() => open('reaudit')} data-p2-go="finding-reaudit">Xem trong phần duyệt</button></>}</p>
          <FindingActions row={row} ops={ops} testId="detail" />
          <Failure act={ops.act} testId="finding-act" />
          {ops.act.notice && <p className="ik-quiet" data-p2-notice="finding-act">{ops.act.notice}</p>}
        </section>
      )}
      <section><h4>Bằng chứng{items.length ? ` (${items.length})` : ''}</h4><Evidence items={items} onPick={onPick} /></section>
      <section><h4>Áp dụng cho</h4><p>{sites.length ? sites.join(', ') : 'Toàn nhóm website'}</p></section>
      {st.ref && f.revision > 1 && (
        <details className="p2-advanced" data-p2-finding-history={f.uid} onToggle={(e) => { if (e.currentTarget.open) loadHist(); }}>
          <summary>Các bản trước ({f.revision - 1})</summary>
          {f.id == null && <div className="p2-note">Máy chủ chưa gửi mã phát hiện nên chưa đọc được lịch sử.</div>}
          {hist && hist.error && <div className="p2-inline-err">{hist.error}</div>}
          <div className="p2-history">{older.map((x) => <div key={x.revision} className="p2-history-item" data-p2-history-rev={x.revision}><div className="p2-note">Bản {x.revision}{x.at ? `, ${day(x.at)}` : ''}, {(CLAIM_BY[x.claim_type] || {}).label || x.claim_type}</div><div className="p2-diff-old">{x.statement}</div>{x.audit && x.audit.objection && <div className="p2-note">Phản biện: {x.audit.objection}</div>}</div>)}</div>
        </details>
      )}
      {st.reviewable && <Advanced label="Phản biện phát hiện này" testId="finding-tools">{() => <Objection f={f} ctx={ctx} st={st} session={session} open={open} />}</Advanced>}
      <details className="p2-advanced"><summary>Chi tiết kỹ thuật</summary><p className="ik-quiet rs-tech">Mã: {f.uid}{f.revision > 1 ? `, bản ${f.revision}` : ''}<br />Nguồn: {f.refs.join(', ') || '—'}</p></details>
    </>
  );
}

/** The existing objection tools (own evidence, prompt copy, queue); their reads start only when opened. */
function Objection({ f, ctx, st, session, open }) {
  const anchor = anchorOf(ctx.cluster);
  const audit = useAudit(st.ref);
  const tools = useTools(anchor, st.ref, ctx.provider);
  const contexts = useContexts(anchor);
  const store = useStore();
  const actions = { ...toolActions({ tools, onGo: (t) => ctx.go(t), setQa: () => open('audit') }), importData: () => open('import') };
  const review = { ...audit, blocked: tools.blocked, sufficiency: tools.sufficiency, toolActions: actions, canApply: !!(session.actions && session.actions.can_apply_audit), onApplied: () => { store.invalidate('mr:'); } };
  return <div className="stack"><FindingTools fkey={f.uid} review={review} contexts={contexts} /><AuditQueue review={review} contexts={contexts} provider={ctx.provider} providers={ctx.providers} /></div>;
}
