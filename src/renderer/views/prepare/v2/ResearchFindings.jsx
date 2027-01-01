import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, day, fmt } from './ui';
import { CLAIMS, QUALITY_BUCKET, claimStats, filterFindings, findingsOf, numberWarnings, sessionState } from './model.mjs';
import { pageOf } from './industryModel.mjs';
import { Back, Head, Notice, setView, useKeepScroll, useView } from './industryUi';
import { Readable, plainText } from '../../../RichText';
import { Claim, ReviewBadge, anchorOf, useEvidenceReview, useReviewOps } from './researchUi';
import { CONFIDENCE, OPINIONS, SECTIONS, evidenceOf, approvedWay, missingLabel, opinionGroups, sectionLabel, withdrawnOf } from './researchModel.mjs';
import { FindingHistory, Opinion, Restore } from './ResearchOpinion';
import { GuideDialog, MissingEvidence } from './ResearchTools';
import { useTools, toolActions } from '../../market-research/ToolReadiness';

/**
 * Danh sách phát hiện: one list of titles with search and direct filters, the open finding beside it (title, what it
 * says, evidence, websites, the user's opinion). Every number elsewhere in the module opens this screen with its filter.
 */

const VIEW = { q: '', section: '', claim: '', siteId: '', opinion: '', capability: null, bucket: null, numbers: false, page: 1, sel: null, acted: null, moved: null, scroll: 0 };
const SIZE = 20;
const FROM = { approve: 'Duyệt báo cáo', sources: 'Nguồn dữ liệu', audit: 'Tìm thêm bằng chứng' };
const seen = new WeakSet();
/** A link to one finding opens its part of the report, so the row is beside its neighbours. */
const sectionOf = (uid) => String(uid || '').split('/')[0];

/** A link names the filter or the finding; the same link is applied once, so "Quay lại" keeps what the user set. */
function useListView(id, params) {
  if (!seen.has(params)) {
    seen.add(params);
    const named = ['claim', 'section', 'capability', 'bucket', 'numbers', 'opinion', 'uid'].some((k) => k in params);
    if (named) setView(id, { ...VIEW, section: params.section || sectionOf(params.uid), claim: params.claim || '', capability: params.capability || null, bucket: QUALITY_BUCKET[params.bucket] ? params.bucket : null, numbers: !!params.numbers, opinion: OPINIONS.some((x) => x.key === params.opinion) ? params.opinion : '', sel: params.uid || null, page: params.uid ? null : 1 });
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
  // The report in use takes opinions right here; only what changes it goes to a draft.
  const way = active ? null : approvedWay(session, cluster);
  const live = active || (!!st.ref && !['old', 'rejected'].includes(way.kind));
  const ev = useEvidenceReview(live ? st.ref : null, session);
  const ops = useReviewOps(st, ctx, ev, session);
  const findings = useMemo(() => findingsOf(session), [session]);
  const stats = claimStats(findings);
  const warnings = useMemo(() => numberWarnings(session), [session]);
  const withdrawn = useMemo(() => withdrawnOf(session), [session]);
  const groups = useMemo(() => opinionGroups(findings, session, ev.state), [findings, session, ev.state]);
  const opinionCount = (k) => (k === 'withdrawn' ? withdrawn.length : groups[k].size);
  const out = v.opinion === 'withdrawn';
  const inBucket = v.bucket && ev.quality ? new Set(ev.quality.rows.filter((r) => r.bucket === v.bucket).map((r) => r.finding)) : null;
  const filtered = filterFindings(out ? withdrawn : findings, { claim: v.claim || null, capability: v.capability, siteId: v.siteId || null }, session)
    .filter((f) => (!v.section || f.section === v.section) && (!v.bucket || (inBucket && inBucket.has(f.uid))) && (!v.numbers || warnings.has(f.uid)) && (!v.opinion || out || groups[v.opinion].has(f.uid)));
  const asked = v.page == null ? Math.floor(Math.max(0, filtered.findIndex((f) => f.uid === v.sel)) / SIZE) + 1 : v.page;
  const pg = pageOf(filtered, { q: v.q, page: asked, size: SIZE, text: (f) => [f.title, f.statement, sectionLabel(f.section), f.missing && f.missing.what] });
  // A decision can change the type of a finding or take it out: the panel stays on it even when the filter no longer does.
  const acted = v.acted && v.acted === v.sel ? findings.find((f) => f.uid === v.sel) || withdrawn.find((f) => f.uid === v.sel) : null;
  const sel = pg.rows.find((f) => f.uid === v.sel) || acted || pg.rows[0] || null;
  const outside = !!sel && sel === acted && !pg.rows.includes(sel);
  const filter = (next) => set({ page: 1, acted: null, moved: null, ...next });
  // Read once for the screen, only when a finding that lacks evidence is open.
  const red = !!sel && sel.claim === 'missing_evidence';
  const tools = useTools(red ? anchorOf(cluster) : null, st.ref, ctx.provider);
  const [guide, setGuide] = useState(null);
  const panel = useRef(null);
  useEffect(() => { if (panel.current) panel.current.scrollTop = 0; }, [sel && sel.uid]);
  const special = v.capability ? missingLabel(v.capability) : v.bucket ? QUALITY_BUCKET[v.bucket].label : v.numbers ? 'Có số chưa thấy trong nguồn' : null;
  const filterOn = v.q || v.section || v.claim || v.siteId || v.opinion || special;
  const from = FROM[nav.params.from] ? nav.params.from : null;
  const sites = cluster.sites.filter((s) => findings.some((f) => f.siteIds.includes(Number(s.site_id))));
  const pick = (uid) => set({ ...VIEW, scroll: v.scroll, section: sectionOf(uid), sel: uid, page: null });
  const gone = v.sel && !out && !acted && !findings.some((f) => f.uid === v.sel);
  const left = gone && withdrawn.some((w) => w.uid === v.sel);
  const ta = toolActions({ tools, onGo: (t) => ctx.go(t), setQa: () => open('audit') });
  // After a decision on the approved report the same list goes on with the draft that holds it.
  const toDraft = (ref, uid) => { setView(`${cluster.key}:rs-list:${ref}`, { ...v, sel: uid, acted: uid, moved: uid, page: pg.page }); go('market-research', 'list', {}); };
  const actions = { search: () => open('audit'), configure: ta.configure, importFile: (vendor) => open('import', { vendor, from: 'list' }) };
  return (
    <div className="ik-sheet ik-detail" ref={host} data-rs-screen="list">
      <Back label={from ? FROM[from] : 'Tổng quan'} onClick={() => (from ? open(from) : go('market-research', 'main', nav.params.ref ? { ref: nav.params.ref } : {}))} />
      <Head title="Phát hiện nghiên cứu" testId="research-list" meta={[`${fmt(stats.total)} phát hiện`, st.researchDate ? `Báo cáo ngày ${day(st.researchDate)}` : null]} text="Mỗi phát hiện là một điều báo cáo rút ra, kèm loại căn cứ và nguồn. Chọn một dòng để xem bằng chứng." />
      <div className="ik-tools">
        <input type="search" value={v.q} placeholder="Tìm theo tiêu đề hoặc nội dung" aria-label="Tìm trong nội dung phát hiện" onChange={(e) => filter({ q: e.target.value })} data-rs-search="1" />
        <select value={v.section} aria-label="Nội dung nghiên cứu" onChange={(e) => filter({ section: e.target.value })} data-rs-filter="section"><option value="">Tất cả nội dung</option>{SECTIONS.map((s) => { const n = findings.filter((f) => f.section === s.id).length; return n > 0 && <option key={s.id} value={s.id}>{s.label} ({n})</option>; })}</select>
        <select value={v.claim} aria-label="Loại phát hiện" onChange={(e) => filter({ claim: e.target.value })} data-rs-filter="claim"><option value="">Tất cả loại</option>{CLAIMS.map((c) => <option key={c.key} value={c.key}>{c.label} ({stats.by[c.key]})</option>)}</select>
        {sites.length > 1 && <select value={v.siteId} aria-label="Website" onChange={(e) => filter({ siteId: e.target.value })} data-rs-filter="site"><option value="">Mọi website</option>{sites.map((s) => <option key={s.site_id} value={s.site_id}>{s.domain}</option>)}</select>}
        {OPINIONS.some((x) => opinionCount(x.key) > 0) && <select value={v.opinion} aria-label="Ý kiến và quyết định" onChange={(e) => set({ ...VIEW, opinion: e.target.value })} data-rs-filter="opinion"><option value="">Mọi ý kiến</option>{OPINIONS.map((x) => (opinionCount(x.key) > 0 || v.opinion === x.key) && <option key={x.key} value={x.key}>{x.label} ({opinionCount(x.key)})</option>)}</select>}
        <span className="ik-quiet" data-ik-total={pg.total}>{pg.total ? `${fmt(pg.from)} đến ${fmt(pg.to)} trong ${fmt(pg.total)}` : 'Không có kết quả'}</span>
        {filterOn && <button type="button" className="p2-link" onClick={() => set({ ...VIEW })} data-ik-act="clear-filter">Bỏ lọc</button>}
      </div>
      {special && <div className="rs-special" data-rs-special={v.capability || v.bucket || 'numbers'}>Đang lọc: <b>{special}</b></div>}
      {gone && <Notice testId="gone" title="Phát hiện không còn trong báo cáo này" text={left ? 'Nội dung gốc, bằng chứng và lịch sử vẫn được lưu.' : 'Có thể đã được rút hoặc thay bằng phát hiện khác.'}>{left && <button type="button" className="p2-link" onClick={() => set({ ...VIEW, opinion: 'withdrawn', sel: v.sel, page: null })} data-rs-act="show-withdrawn">Xem phát hiện này</button>}</Notice>}
      {!sel ? <div className="ik-empty" data-ik-empty="search"><b>Không có phát hiện phù hợp</b><span>Thử từ khác hoặc bỏ lọc.</span></div> : (
        <div className="ik-split rs-split">
          <div data-p2-rows="findings">
            <div className="ik-row ik-row-head rs-row"><span>Phát hiện</span><span>Loại</span><span>Độ tin cậy</span></div>
            {pg.total === 0 && <p className="ik-quiet">Không còn phát hiện nào khớp bộ lọc.</p>}
            {pg.rows.map((f) => {
              const row = active ? ev.byFinding.get(f.uid) : null;
              return (
                <button key={f.uid} type="button" className={`ik-row rs-row${sel === f ? ' on' : ''}`} aria-pressed={sel === f} onClick={() => set({ sel: f.uid, acted: null, moved: null, page: pg.page })} data-p2-row={f.uid}>
                  <span><span className="rs-text rs-name" title={plainText(f.statement)}>{f.title}</span><span className="ik-quiet rs-sub">{sectionLabel(f.section)}{groups.objected.has(f.uid) && <> <Badge tone="info">Có phản biện</Badge></>}{groups.result.has(f.uid) && <> <Badge tone="warn">Có kết quả xác minh</Badge></>}{groups.agreed.has(f.uid) && <> <Badge tone="ok">Đã đồng ý</Badge></>}{row && !['untouched', 'awaiting_evidence'].includes(row.state) && <> <ReviewBadge row={row} /></>}</span></span>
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
            {v.moved === sel.uid && st.reviewable && <p className="rs-moved" role="status" data-rs-moved="1">Đã ghi vào báo cáo chờ duyệt. Báo cáo đang dùng chưa đổi. <button type="button" className="p2-link" onClick={() => open('approve')} data-rs-act="to-approve">Xem và duyệt</button></p>}
            {outside && <p className="ik-quiet rs-outside" data-rs-outside="1">Phát hiện bạn vừa xử lý không còn khớp bộ lọc của danh sách.</p>}
            <Finding key={sel.uid} f={sel} ctx={ctx} st={st} session={session} row={active ? ev.byFinding.get(sel.uid) : null} ops={ops} unsourced={warnings.get(sel.uid) || []} onPick={pick} open={open} way={way} state={live ? ev.state : null} findings={findings} tools={tools} onGuide={setGuide} onActed={() => { if (v.acted !== sel.uid) set({ sel: sel.uid, acted: sel.uid, page: pg.page }); }} onDraft={toDraft} />
          </aside>
        </div>
      )}
      {guide && sel && <GuideDialog id={guide} f={sel} ctx={ctx} st={st} live={live} state={live ? ev.state : null} tools={tools} findings={findings} actions={actions} onGuide={setGuide} />}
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

/** The open finding: title, what it says, what it stands on, where it applies, then the user's opinion. */
function Finding({ f, ctx, st, session, state, row, ops, unsourced, findings, tools, onPick, onGuide, onActed, onDraft, open, way }) {
  const items = useMemo(() => evidenceOf(f, session), [f, session]);
  const red = f.claim === 'missing_evidence';
  const sites = ctx.cluster.sites.filter((s) => f.siteIds.includes(Number(s.site_id))).map((s) => s.domain);
  return (
    <>
      <div className="rs-panel-top"><Claim type={f.claim} full />{!red && CONFIDENCE[f.confidence] && <span>Độ tin cậy: {CONFIDENCE[f.confidence].toLowerCase()}</span>}</div>
      <h3 className="rs-heading" data-rs-title="1">{f.title}</h3>
      <p className="ik-quiet rs-sub">{sectionLabel(f.section)}</p>
      {red && !f.withdrawn && <h4>Vấn đề cần xác minh</h4>}
      <div className="rs-statement" data-p2-card="finding-current"><Readable text={f.statement} /></div>
      {f.withdrawn
        ? <p data-rs-withdrawn="1"><Badge>Không dùng nữa</Badge> Đã rút khỏi báo cáo{f.withdrawnAt ? ` ngày ${day(f.withdrawnAt)}` : ''}. Không đi vào định hướng. Nguồn của báo cáo không bị xóa.</p>
        : <p className="ik-quiet">{USE[f.claim]}</p>}
      {unsourced.length > 0 && <p data-p2-kv="number-warning"><Badge tone="warn">Cần kiểm tra số</Badge> Chưa thấy trong nguồn đã dẫn: {unsourced.join(', ')}.</p>}
      {red && !f.withdrawn && <MissingEvidence f={f} tools={tools} state={state} onGuide={onGuide} />}
      {!f.withdrawn && <section><h4>Căn cứ và bằng chứng{items.length ? ` (${items.length})` : ''}</h4><Evidence items={items} onPick={onPick} /></section>}
      {f.withdrawn && <Restore f={f} st={st} session={session} onActed={onActed} />}
      {!f.withdrawn && <section><h4>Website áp dụng</h4><p>{sites.length ? sites.join(', ') : 'Toàn nhóm website'}</p></section>}
      {!f.withdrawn && <Opinion f={f} ctx={ctx} st={st} session={session} state={state} row={row} ops={ops} findings={findings} blocked={!(tools.sufficiency || {})[f.uid]} open={open} onActed={onActed} onDraft={onDraft} way={way} />}
      <FindingHistory f={f} st={st} session={session} state={state} defaultOpen={!!f.withdrawn} />
      <details className="p2-advanced"><summary>Chi tiết kỹ thuật</summary><p className="ik-quiet rs-tech">Mã: {f.uid}{f.revision > 1 ? `, bản ${f.revision}` : ''}<br />Nguồn: {f.refs.join(', ') || '—'}</p></details>
    </>
  );
}
