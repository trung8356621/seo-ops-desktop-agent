import React, { useMemo, useState } from 'react';
import { api, unwrap, useAction, useResource, useStore } from './data';
import { Advanced, LoadState, day, fmt } from './ui';
import { CLAIMS, assetBars, approvalScope, claimStats, decisionsToUpload, findingsOf, sessionState } from './model.mjs';
import { researchRef, useSession } from './PrepareShell';
import { MarketResearchView } from '../../MarketResearchView';
import { Back, Head, Notice, useKeepScroll } from './industryUi';
import { Conclusions, EditingNotice, Failure, RESEARCH_READS, anchorOf, useEvidenceReview, useRun } from './researchUi';
import { keyConclusions, opinionsToUpload, reportRole, sectionBars, snapshotSession } from './researchModel.mjs';
import { Findings } from './ResearchFindings';
import { AuditScreen, ImportData, Sources } from './ResearchSources';
import { ReviewScreen } from './ResearchReview';
import { NewResearch, ResearchHistory } from './ResearchRuns';
import './industry.css';
import './research.css';

/**
 * Nghiên cứu thị trường (one cluster of websites).
 *   Tổng quan (báo cáo đang dùng, việc cần xử lý, biểu đồ, kết luận) → one detail screen → Quay lại. No further level.
 *   main · list (= finding: the open finding beside the list) · sources · audit · import · approve (= reaudit,
 *   exceptions: proposals sit in the approval) · new · history.
 * Counts are recomputed from the findings of the report on screen. The overview reads the approved report in use when
 * there is one; a newer report waiting for approval is a task, never the numbers websites work from.
 */

export function ResearchModule({ ctx }) {
  const { cluster, nav, go } = ctx;
  const old = nav.params.ref || null;
  const ref = old || researchRef(cluster);
  const live = useSession(ref);
  const current = (cluster && cluster.research && cluster.research.current_snapshot) || null;
  // Only when the session on screen is not itself the approved report: read that one for the overview.
  const liveRole = live.data ? reportRole(live.data, current) : null;
  const other = !old && current && (!ref || (liveRole && liveRole !== 'used')) ? current.snapshot_ref : null;
  const snap = useResource(other ? `mr:snap:${other}` : null, () => unwrap(api.marketResearch.snapshot(other)));
  const inUse = useMemo(() => (other ? snapshotSession(snap.data) : null), [other, snap.data]);
  // The server named no session (an older one, right after an approval): the approved report itself is on screen.
  const sess = !ref && other ? { ...snap, data: inUse } : live;
  const role = !ref && other ? 'used' : liveRole;
  // A finding of the report in use is read with its own session: opinions and evidence are kept there.
  const listing = ['list', 'finding'].includes(nav.screen) && other && (!ref || !!nav.params.used) ? other : null;
  const own = useResource(listing ? `mr:approved:${listing}` : null, () => unwrap(api.marketResearch.approvedSession(listing, cluster.sites[0].site_id)));
  if (!cluster) return <div className="ik-sheet"><div className="ik-empty"><b>Chưa có nhóm website nào</b><span>Thiết lập ở Kiến thức ngành trước, sau đó quay lại đây.</span></div></div>;

  const screen = nav.screen;
  const used = !!nav.params.used && !!other;
  const open = (id, params = {}) => go('market-research', id, { ...(old ? { ref: old } : {}), ...(used ? { used: 1 } : {}), ...params });
  const common = { ctx, ref, sess, open, role };
  if (screen === 'new') return <NewResearch {...common} />;
  if (screen === 'history') return <ResearchHistory {...common} legacy={<LegacyResearch ctx={ctx} />} />;
  if (screen === 'import') return <ImportData {...common} />;
  if (!ref && !other) return <NoResearch {...common} />;
  const read = used || (screen === 'main' && other) ? { ...snap, data: inUse } : sess;
  if (!sess.data || !read.data) { const bad = sess.data ? read : sess; return <LoadState state={bad.status === 'error' ? bad : { status: 'loading' }} what="báo cáo nghiên cứu" onRetry={bad.reload} testId="research-session" />; }
  if (screen === 'list' || screen === 'finding') {
    if (listing && !own.data && own.status === 'loading') return <LoadState state={{ status: 'loading' }} what="báo cáo nghiên cứu" testId="research-session" />;
    return <Findings {...common} session={(listing && own.data) || read.data} />;
  }
  if (screen === 'sources') return <Sources {...common} session={read.data} />;
  if (screen === 'audit') return <AuditScreen {...common} />;
  if (['approve', 'reaudit', 'exceptions'].includes(screen)) return <ReviewScreen {...common} focus={screen} />;
  return <Overview {...common} report={read.data} fromSnapshot={!!other} />;
}

function LegacyResearch({ ctx }) {
  return (
    <Advanced label="Công cụ nghiên cứu đầy đủ (xuất file, so sánh phiên bản, bối cảnh ngoài)" testId="research-legacy">
      {() => <MarketResearchView siteId={null} clusterKey={ctx.cluster.key} siteLabel={ctx.siteLabel} provider={ctx.provider} providers={ctx.providers} onGo={(t) => ctx.go(t)} />}
    </Advanced>
  );
}

const PURPOSE = 'Cho biết khách hàng cần gì, đối thủ làm gì và cơ hội nằm ở đâu, để mỗi website chọn đúng hướng nội dung.';

function NoResearch({ ctx, open }) {
  return (
    <>
      <div className="ik-sheet" data-rs-screen="empty">
        <Head title="Nghiên cứu thị trường" meta={[ctx.cluster.name, `${fmt(ctx.cluster.sites.length)} website`]} text={PURPOSE} testId="research" />
        <div className="ik-empty" data-p2-action="research-none"><b>Nhóm website này chưa có báo cáo nghiên cứu</b><span>Agent đọc dữ liệu Search Console, kiến thức ngành và các trang web công khai, rồi viết báo cáo để bạn duyệt.</span>
          <div className="ik-actions rs-start"><button type="button" className="p2-btn" onClick={() => open('new')} data-p2-primary="research-new">Bắt đầu nghiên cứu</button></div></div>
      </div>
      <LegacyResearch ctx={ctx} />
    </>
  );
}

// ───────────── Tổng quan ─────────────

/** The one thing to do now. Everything else about the pending report is inside its approval screen. */
function NextNotice({ ctx, st, role, session, run, open }) {
  const act = useAction();
  const store = useStore();
  const ev = useEvidenceReview(['waiting', 'editing'].includes(role) ? st.ref : null, session);
  const reopen = () => act.run('reopen', async () => {
    await unwrap(api.marketResearch.reopen(st.ref, null));
    store.invalidate(...RESEARCH_READS);
  }, 'Đã mở lại báo cáo để xem xét. Agent không chạy lại.');
  const when = st.researchDate ? ` ngày ${day(st.researchDate)}` : '';
  let box = null;
  if (role === 'running' && run && run.running) box = <Notice testId="running" title="Agent đang nghiên cứu" text={`${run.now ? `${run.now.label}, ` : ''}bước ${Math.min(run.done + 1, run.steps.length)}/${run.steps.length}. Bạn có thể xem phần khác; giữ ứng dụng mở.`}><button type="button" className="p2-btn ghost" onClick={() => open('new')} data-p2-primary="research-progress">Xem tiến độ</button></Notice>;
  else if (role === 'running') box = <Notice tone="warn" testId="stopped" title={run && run.error ? 'Lượt nghiên cứu chưa hoàn tất' : 'Phiên nghiên cứu đang chờ Agent'} text={run && run.error ? 'Phiên vẫn được giữ. Mở để xem lý do và chạy tiếp.' : 'Phiên đã mở nhưng chưa chạy trên máy này.'}><button type="button" className="p2-btn" onClick={() => open('new')} data-p2-primary="research-continue">Xem và chạy tiếp</button></Notice>;
  else if (role === 'waiting') {
    const scope = approvalScope(findingsOf(session));
    const c = ev.quality && ev.quality.counts;
    const fresh = ev.review ? ev.review.counts.pending + ev.review.counts.stale + ev.review.counts.failed : 0;
    box = <Notice tone="warn" testId="waiting" title={st.draft.revision && st.draft.findings > 0 ? `Bản sửa có ${st.draft.findings} phát hiện thay đổi, chờ bạn duyệt` : st.draft.revision && st.draft.summary ? 'Bản sửa có tóm tắt viết lại, chờ bạn duyệt' : `Báo cáo${when} chờ bạn duyệt`} text={`${scope.downstream} phát hiện sẽ được dùng cho định hướng, ${scope.excluded} mục thiếu bằng chứng được lưu riêng.${c && c.exception ? ` ${c.exception} đề xuất của Agent cần bạn quyết định.` : ''}${fresh ? ` ${fresh} phát hiện có bằng chứng mới, chờ đánh giá lại.` : ''}`}><button type="button" className="p2-btn" onClick={() => open('approve')} data-p2-primary="research-approve">Xem và duyệt</button></Notice>;
  } else if (role === 'editing') box = <EditingNotice session={session} st={st} ev={ev} open={open} />;
  else if (role === 'closed' && st.status === 'rejected') box = <Notice testId="rejected" title={`Báo cáo${when} đã bị từ chối`} text="Mở lại để chỉnh sửa và duyệt các phát hiện đã lưu. Agent không chạy lại nghiên cứu.">{st.canReopen && <button type="button" className="p2-btn" onClick={reopen} disabled={!!act.busy} data-p2-primary="research-reopen">{act.busy ? 'Đang mở lại…' : 'Mở lại để xem xét'}</button>}</Notice>;
  return <>{box}<Failure act={act} testId="research-act" />{act.notice && <Notice tone="ok" testId="research-act" title={act.notice} />}</>;
}

/** Once per report: decisions made on this computer before SEO-OPS kept them. Uploaded only when the user says so. */
function UploadDecisions({ session, st }) {
  const act = useAction();
  const store = useStore();
  const ev = useEvidenceReview(['review', 'rejected'].includes(st.status) ? st.ref : null, session);
  const n = decisionsToUpload(session, ev.state);
  if (!n && !act.error) return null;
  const run = () => act.run('upload', async () => {
    const r = await unwrap(api.marketResearch.uploadDecisions(st.ref));
    store.invalidate(...RESEARCH_READS);
    if (r.failed.length) throw new Error(`${r.uploaded} quyết định đã đưa lên, ${r.failed.length} quyết định không ghi được: ${r.failed[0].message}`);
    return r;
  });
  return (
    <>
      {n > 0 && <div data-p2-action="research-decisions-upload"><Notice testId="upload" title={`${n} quyết định chỉ có trên máy này`} text="Đưa lên SEO-OPS để các máy khác cũng thấy. Phát hiện không thay đổi."><button type="button" className="p2-btn ghost" onClick={run} disabled={!!act.busy} data-p2-primary="decisions-upload">{act.busy ? 'Đang đưa lên…' : 'Đưa lên SEO-OPS'}</button></Notice></div>}
      <Failure act={act} testId="decisions-upload" />
    </>
  );
}

/** Opinions written here before SEO-OPS kept them. They stay on this computer until the user sends them. */
function UploadOpinions({ session, st, open }) {
  const act = useAction();
  const store = useStore();
  const ev = useEvidenceReview(['review', 'approved'].includes(st.status) ? st.ref : null, session);
  const list = useMemo(() => opinionsToUpload(session, ev.state), [session, ev.state]);
  if (!list.length && !act.error) return null;
  const answers = list.filter((x) => x.audit).length;
  const run = () => act.run('upload', async () => {
    const r = await unwrap(api.marketResearch.uploadOpinions(st.ref));
    store.invalidate(...RESEARCH_READS);
    if (r.failed.length) throw new Error(`${r.uploaded} ý kiến đã đưa lên, ${r.failed.length} ý kiến chưa đưa lên được: ${r.failed[0].message}`);
    return r;
  });
  return (
    <>
      {list.length > 0 && <div data-p2-action="research-opinions-upload"><Notice testId="upload-opinions" title={`${list.length} ý kiến phản biện chỉ có trên máy này`} text={`Đưa lên SEO-OPS thì mọi người có quyền xem báo cáo này sẽ đọc được nội dung ý kiến${answers ? `, kèm ${answers} kết quả xác minh` : ''}. Báo cáo không thay đổi.`}>
        <button type="button" className="p2-link" onClick={() => open('list', { opinion: answers === list.length ? 'result' : 'objected' })} data-rs-act="opinions-read">Xem lại</button>
        <button type="button" className="p2-btn ghost" onClick={run} disabled={!!act.busy} data-p2-primary="opinions-upload">{act.busy ? 'Đang đưa lên…' : 'Đưa lên SEO-OPS'}</button></Notice></div>}
      <Failure act={act} testId="opinions-upload" />
    </>
  );
}

/** Findings per part of the report, split by claim type. A segment or a name opens that list. */
function SectionChart({ findings, onOpen }) {
  const { rows, max } = useMemo(() => sectionBars(findings), [findings]);
  const [tip, setTip] = useState(null);
  const show = (r) => (e) => { const box = e.currentTarget.closest('.ik-chart').getBoundingClientRect(); const b = e.currentTarget.closest('.ik-chart-row').getBoundingClientRect(); setTip({ r, top: b.bottom - box.top + 2 }); };
  return (
    <div className="ik-chart rs-chart" data-rs-chart={rows.length} onMouseLeave={() => setTip(null)}>
      <div className="rs-legend">{CLAIMS.map((c) => <span key={c.key}><i style={{ background: c.color }} />{c.short}</span>)}</div>
      {rows.map((r) => (
        <div key={r.id} className="ik-chart-row" onMouseEnter={show(r)}>
          <button type="button" className="ik-chart-name" onClick={() => onOpen({ section: r.id })} onFocus={show(r)} onBlur={() => setTip(null)} data-rs-section={r.id}>{r.label}</button>
          <div className="rs-bar">
            {CLAIMS.filter((c) => r.by[c.key] > 0).map((c) => <button key={c.key} type="button" style={{ width: `calc(${(r.by[c.key] / max) * 100}% - ${(r.by[c.key] / max) * 34}px)` }} onClick={() => onOpen({ section: r.id, claim: c.key })} onFocus={show(r)} onBlur={() => setTip(null)} aria-label={`${r.label}: ${r.by[c.key]} ${c.label.toLowerCase()}`} data-rs-bar={`${r.id}:${c.key}`} data-rs-value={r.by[c.key]}><i style={{ background: c.color }} /></button>)}
            <b>{r.total}</b>
          </div>
        </div>
      ))}
      {tip && <div className="ik-tip" role="tooltip" style={{ top: tip.top }}><b>{tip.r.label}: {tip.r.total} phát hiện</b>{CLAIMS.filter((c) => tip.r.by[c.key] > 0).map((c) => <span key={c.key}><i className="rs-mark" style={{ background: c.color }} />{tip.r.by[c.key]} {c.label.toLowerCase()}</span>)}</div>}
    </div>
  );
}

/** Where the approved report is used, with the state each step already has. */
function UsedIn({ ctx, inUse }) {
  const bars = assetBars(ctx.cluster);
  const of = (k) => { const u = bars.unread[k]; return u.loading ? 'Đang tải' : u.failed ? 'Chưa đọc đủ trạng thái' : `${bars[k]}/${bars.total} website`; };
  const rows = [
    ['website-strategy', 'Định hướng website', 'Phân vai từng website theo khách hàng và cơ hội', of('direction')],
    ['master-strategy', 'Chiến lược chủ đề', 'Chọn chủ đề ưu tiên, tránh hướng thiếu căn cứ', of('strategy')],
    ['planning', 'Kế hoạch nội dung', 'Agent đọc báo cáo khi đề xuất bài hằng tháng', 'Mở Planning'],
  ];
  return (
    <section className="rs-used">
      <h3>Kết quả được dùng ở đâu</h3>
      <div>{rows.map(([id, label, why, state]) => <button key={id} type="button" onClick={() => ctx.go(id)} data-rs-used={id}><b>{label}</b><em>{state}</em><span>{why}</span></button>)}</div>
      {!inUse && <p className="ik-quiet">Các bước này chỉ nhận báo cáo sau khi bạn duyệt.</p>}
    </section>
  );
}

const ROLE = { used: ['Đang dùng', 'ok'], waiting: ['Chờ duyệt, chưa dùng', 'warn'], editing: ['Đang chỉnh sửa, chưa có thay đổi', ''], old: ['Đã có báo cáo mới hơn', ''], closed: ['Không dùng', ''], running: ['Đang nghiên cứu', 'warn'] };

function Overview({ ctx, sess, report, fromSnapshot, role, open }) {
  const { cluster, nav, go } = ctx;
  const host = useKeepScroll(`${cluster.key}:rs-main`);
  const st = sessionState(sess.data);
  const run = useRun(role === 'running' ? st.ref : null);
  const findings = useMemo(() => findingsOf(report), [report]);
  const stats = claimStats(findings);
  const keys = useMemo(() => keyConclusions(findings, 5), [findings]);
  const old = !!nav.params.ref;
  // Opened from the history, a report that still waits or was rejected keeps its own action (approve, reopen).
  const todo = ['waiting', 'editing', 'running'].includes(role) || st.status === 'rejected';
  const shown = fromSnapshot ? 'used' : role;
  const [label, tone] = ROLE[shown];
  const result = report.result;
  const date = result && result.research_date;
  const approved = report.snapshot && report.snapshot.approved_at;
  const sources = ((result && result.sources) || []).length;
  // Numbers of the report on screen open that same report, also while a newer one waits for approval.
  const list = (params) => open('list', { ...(fromSnapshot ? { used: 1 } : {}), claim: null, ...params });
  const waits = ['waiting', 'running'].includes(role) || (role === 'closed' && !fromSnapshot);
  return (
    <div className="ik-sheet" ref={host} data-rs-screen="overview" data-rs-role={shown}>
      {old && <Back label="Lịch sử nghiên cứu" onClick={() => go('market-research', 'history')} />}
      <Head title="Nghiên cứu thị trường" testId="research" text={PURPOSE}
        meta={[<span key="s" className={`ik-state ${tone}`} data-rs-status={shown}>{label}</span>, `${cluster.name}, ${fmt(cluster.sites.length)} website`, date ? `Nghiên cứu ngày ${day(date)}` : null, approved ? `Duyệt ngày ${day(approved)}` : null]}
        actions={old ? null : <>
          <button type="button" className="p2-link" onClick={() => go('market-research', 'history')} data-p2-go="research-history">Lịch sử</button>
          <button type="button" className="p2-link" onClick={() => open('sources', fromSnapshot ? { used: 1 } : {})} data-p2-go="sources">Nguồn dữ liệu</button>
          <button type="button" className="p2-btn ghost" onClick={() => open('new')} data-p2-primary="research-new">Nghiên cứu mới</button>
        </>} />
      {nav.params.flash && <Notice tone="ok" testId="flash" title={nav.params.flash} />}
      {old && !todo ? shown !== 'used' && <Notice testId="old" title={shown === 'old' ? 'Bạn đang xem một báo cáo cũ' : 'Bạn đang xem một bản không được dùng'} text="Chỉ để tham khảo; không ảnh hưởng báo cáo đang dùng." /> : <><NextNotice ctx={ctx} st={st} role={role} session={sess.data} run={run} open={open} /><UploadDecisions session={sess.data} st={st} /><UploadOpinions session={sess.data} st={st} open={open} /></>}
      {result ? (
        <>
          <div className="ik-strip" data-p2-claims="overview">
            {CLAIMS.map((c) => <button key={c.key} type="button" onClick={() => list({ claim: c.key })} disabled={!stats.by[c.key]} data-p2-claim={c.key} data-p2-claim-count={stats.by[c.key]}><strong>{fmt(stats.by[c.key])}</strong><span><i className="rs-mark" style={{ background: c.color }} />{c.label}</span></button>)}
            <button type="button" onClick={() => open('sources', fromSnapshot ? { used: 1 } : {})} disabled={!sources} data-rs-metric="sources" data-rs-value={sources}><strong>{fmt(sources)}</strong><span>Nguồn dữ liệu</span></button>
          </div>
          <div className="ik-cols rs-cols">
            <section>
              <div className="rs-title"><h3>{fmt(stats.total)} phát hiện theo nội dung nghiên cứu</h3><button type="button" className="p2-link" onClick={() => list({})} data-p2-go="findings-all">Xem tất cả</button></div>
              <SectionChart findings={findings} onOpen={list} />
            </section>
            <section className="rs-side">
              <h3 title="Lấy từ phần Hàm ý kinh doanh và Cơ hội của báo cáo, độ tin cậy cao trước">Kết luận quan trọng nhất</h3>
              <Conclusions items={keys} onOpen={(f) => list({ uid: f.uid })} clamp={2} />
            </section>
          </div>
        </>
      ) : <div className="ik-empty" data-ik-empty="report"><b>{role === 'closed' ? 'Phiên gần nhất đã dừng, chưa có báo cáo' : 'Chưa có báo cáo để xem'}</b><span>{role === 'closed' ? 'Bắt đầu nghiên cứu mới khi bạn sẵn sàng.' : 'Số liệu, biểu đồ và kết luận hiện ở đây khi Agent gửi kết quả.'}</span></div>}
      {!old && (
        <div className="rs-foot">
          <UsedIn ctx={ctx} inUse={shown === 'used'} />
          <div className="ik-next"><b>Bước tiếp theo</b><span>{waits ? 'Xử lý việc đang chờ ở trên, sau đó xem định hướng từng website.' : shown === 'used' ? 'Dùng báo cáo này để xem lại định hướng từng website.' : 'Bắt đầu nghiên cứu mới để có báo cáo dùng cho định hướng.'}</span>
            <button type="button" className={`p2-btn${waits || shown !== 'used' ? ' ghost' : ''}`} onClick={() => go('website-strategy')} data-rs-act="direction">Tiếp tục định hướng website</button></div>
        </div>
      )}
    </div>
  );
}
