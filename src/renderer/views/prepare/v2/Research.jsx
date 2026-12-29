import React, { useEffect, useMemo, useState } from 'react';
import { api, unwrap, useAction, useResource, useStore } from './data';
import { ActionPanel, Advanced, Badge, Bar, Card, KV, LoadState, Rows, Stat, Table, Title, day } from './ui';
import { agentRunBlock, unreadSplit, CAPABILITY_LABEL, CLAIMS, CLAIM_BY, QA_PHASES, QUALITY_BUCKET, REVIEW_STATE, VERDICT_LABEL, approvalScope, claimStats, decisionsToUpload, filterFindings, findingsOf, missingByCapability, nextSearchView, numberWarnings, qualityFlags, qualityReasons, quickAuditView, reportQuality, researchReview, reviewByFinding, sessionState, sourceRows } from './model.mjs';
import { researchRef, useSession } from './PrepareShell';
import { MarketResearchView } from '../../MarketResearchView';
import { useTools, toolActions, QuickAudit } from '../../market-research/ToolReadiness';
import { useAudit, FindingTools, AuditQueue, useContexts } from '../../market-research/ReviewTools';

/**
 * 2 · Nghiên cứu thị trường (cluster scope).
 * main (2) · list · finding (2d) · sources (2b) · audit (2c) · approve (2e) · new (2a) · history.
 * Statistics are recomputed from the findings of the version on screen; nothing is expanded by default.
 */

/** What a research decision changes: the session, the cluster's research state and the direction review hints. */
const RESEARCH_READS = ['mr:', 'ws:research', 'ind:summary:'];

const SECTION = { market_demand: 'Nhu cầu thị trường', customer_segments: 'Phân khúc khách hàng', search_intent: 'Ý định tìm kiếm', competitors: 'Đối thủ cạnh tranh', products_pricing: 'Sản phẩm & giá', opportunities: 'Cơ hội', seasonality: 'Tính mùa vụ', market_trends: 'Xu hướng thị trường', content_gaps: 'Khoảng trống nội dung', business_implications: 'Hàm ý kinh doanh' };
const CLAIM_TONE = { verified_fact: { label: 'Dữ kiện đã kiểm chứng', tone: 'mr-c-fact' }, inference: { label: 'Nhận định', tone: 'mr-c-inf' }, assumption: { label: 'Giả định', tone: 'mr-c-asm' }, missing_evidence: { label: 'Thiếu bằng chứng', tone: 'mr-c-miss' } };
const DOWN = { yes: ['Có', 'ok'], conditional: ['Có điều kiện', 'warn'], no: ['Loại khỏi đầu vào', 'err'] };

function ClaimTabs({ stats, active, onPick, testId = 'claims', right = null }) {
  return (
    <div className="p2-claims" data-p2-claims={testId}>
      {CLAIMS.map((c) => (
        <button key={c.key} type="button" className={`p2-claim ${c.tone}${active === c.key ? ' on' : ''}`} onClick={() => onPick(c.key)} data-p2-claim={c.key} data-p2-claim-count={stats.by[c.key]}>
          <b>{stats.by[c.key]}</b>{c.short}
        </button>
      ))}
      <span style={{ marginLeft: 'auto' }}>{right}</span>
    </div>
  );
}

/**
 * Quick Audit → re-audit lifecycle of the session on screen: local audit state (one cached read, refreshed by the
 * app's own audit / Quick Audit events) + the shared rule. Same rule as the main-process enforcement.
 */
function useEvidenceReview(ref, session) {
  const store = useStore();
  const key = ref ? `mr:audit:${ref}` : null;
  const res = useResource(key, () => unwrap(api.marketResearch.auditState(ref)));
  useEffect(() => api.onEvent((ev) => {
    if (!key || ev.sessionRef !== ref) return;
    if (ev.type === 'marketResearch.audit' || ev.type === 'marketResearch.serpAudit' || ev.type === 'marketResearch.tools') store.invalidate(key);
    // The self-review writes its own corrections: the report itself changed, not only the audit state.
    if (ev.type === 'marketResearch.audit' && ev.kind === 'quality') store.invalidate(...RESEARCH_READS);
  }), [key, ref, store]);
  const review = useMemo(() => researchReview(session, res.data), [session, res.data]);
  const quality = useMemo(() => reportQuality(session, res.data, review), [session, res.data, review]);
  return { ...res, state: res.data, review, quality, summaryStale: !!(quality && quality.summary && quality.summary.needed), byFinding: useMemo(() => reviewByFinding(review), [review]) };
}

function ReviewBadge({ row }) {
  const r = row && REVIEW_STATE[row.state];
  return r ? <> <Badge tone={r.tone} testId={`review-${row.state}`}>{r.label}</Badge></> : null;
}

const sideOf = (f) => (f.claim === 'missing_evidence' ? (f.capabilities.map((c) => CAPABILITY_LABEL[c] || c).join(', ') || (f.missing && f.missing.what) || 'Thiếu bằng chứng') : (SECTION[f.section] || f.section));

function findingRows(list, open, byFinding = null) {
  return list.map((f) => ({ key: f.uid, main: f.statement, side: <>{sideOf(f)}{f.revision > 1 && <> <Badge tone="info">bản {f.revision}</Badge></>}<ReviewBadge row={byFinding && byFinding.get(f.uid)} /></>, onClick: () => open(f) }));
}

export function ResearchModule({ ctx }) {
  const { cluster, nav, go } = ctx;
  const ref = nav.params.ref || researchRef(cluster);
  const sess = useSession(ref);
  const screen = nav.screen;
  const open = (screenId, params = {}) => go('market-research', screenId, { ...(nav.params.ref ? { ref: nav.params.ref } : {}), ...params });
  if (!cluster) return <Card><div className="p2-empty">Chưa có cụm ngành. Gán cụm ở Kiến thức ngành trước.</div></Card>;
  const common = { ctx, ref, sess, open };
  if (screen === 'new') return <NewResearch {...common} />;
  if (screen === 'history') return <ResearchHistory {...common} />;
  if (!ref) return <NoResearch {...common} />;
  if (!sess.data) return <><Title crumbs={[{ label: 'Nghiên cứu thị trường' }]} /><LoadState state={sess.status === 'error' ? sess : { status: 'loading' }} what="kết quả nghiên cứu" onRetry={sess.reload} testId="research-session" /></>;
  if (screen === 'list') return <FindingList {...common} />;
  if (screen === 'finding') return <FindingDetail {...common} />;
  if (screen === 'sources') return <Sources {...common} />;
  if (screen === 'audit') return <AuditScreen {...common} />;
  if (screen === 'approve') return <Approve {...common} />;
  if (screen === 'reaudit') return <ReauditScreen {...common} />;
  if (screen === 'exceptions') return <Exceptions {...common} />;
  return <ResearchMain {...common} />;
}

function NoResearch({ ctx, open }) {
  return (
    <>
      <Title crumbs={[{ label: 'Nghiên cứu thị trường' }]} sub={[`${ctx.cluster.name}`, `${ctx.cluster.sites.length} website`]} />
      <ActionPanel title="Cụm chưa có nghiên cứu thị trường" text="Định hướng website cần một báo cáo nghiên cứu đã duyệt." primary={{ label: 'Nghiên cứu mới', onClick: () => open('new'), testId: 'research-new' }} testId="research-none" />
      <LegacyResearch ctx={ctx} />
    </>
  );
}

function LegacyResearch({ ctx }) {
  return (
    <Advanced label="Công cụ nghiên cứu đầy đủ (phản biện, dữ liệu nhập, xuất file, JSON)" testId="research-legacy">
      {() => <MarketResearchView siteId={null} clusterKey={ctx.cluster.key} siteLabel={ctx.siteLabel} provider={ctx.provider} providers={ctx.providers} onGo={(t) => ctx.go(t)} />}
    </Advanced>
  );
}

/**
 * The report at a glance: how many findings, how many the Agent settled, how many real exceptions wait for the
 * Owner, how many miss evidence and which tool would bring it. Numbers only; a click opens the list.
 */
function ReportOverview({ stats, ev, open }) {
  const q = ev.quality;
  if (!q) return <LoadState state={ev.status === 'error' ? ev : { status: 'loading' }} what="thống kê báo cáo" onRetry={ev.reload} testId="report-overview" />;
  const c = q.counts;
  const list = (bucket) => (c[bucket] ? () => open('list', { claim: null, bucket }) : null);
  const max = Math.max(1, ...q.missingBy.map((r) => r.count));
  return (
    <div className="p2-grid2">
      <Card title="Tổng quan báo cáo" testId="report-overview">
        <div className="p2-stats">
          <Stat label="Tổng phát hiện" value={stats.total} onClick={() => open('list', { claim: null })} testId="rq-total" />
          <Stat label={QUALITY_BUCKET.auto.label} value={c.auto} bar={<Bar value={c.auto} total={c.total} tone="ok" />} onClick={list('auto')} testId="rq-auto" />
          {c.agent_todo > 0 && <Stat label={QUALITY_BUCKET.agent_todo.label} value={c.agent_todo} bar={<Bar value={c.agent_todo} total={c.total} />} onClick={list('agent_todo')} testId="rq-todo" />}
          {c.decided > 0 && <Stat label={QUALITY_BUCKET.decided.label} value={c.decided} bar={<Bar value={c.decided} total={c.total} tone="ok" />} onClick={list('decided')} testId="rq-decided" />}
          <Stat label={QUALITY_BUCKET.exception.label} value={c.exception} bar={<Bar value={c.exception} total={c.total} tone="warn" />} onClick={c.exception ? () => open('exceptions') : null} testId="rq-exception" />
          <Stat label={QUALITY_BUCKET.missing.label} value={c.missing} bar={<Bar value={c.missing} total={c.total} tone="err" />} onClick={list('missing')} testId="rq-missing" />
        </div>
      </Card>
      <Card title="Thiếu bằng chứng theo công cụ" testId="report-missing" link={{ label: 'Nguồn & công cụ', onClick: () => open('sources'), testId: 'report-sources' }}>
        {q.missingBy.length
          ? <div className="p2-stats">{q.missingBy.map((r) => <Stat key={r.key} label={r.label} value={r.count} bar={<Bar value={r.count} total={max} tone="err" />} onClick={() => open('list', { claim: null, capability: r.key })} testId={`rq-cap-${r.key}`} />)}</div>
          : <div className="p2-empty">Không có phát hiện nào thiếu bằng chứng.</div>}
        {q.missingBy.length > 0 && <div className="p2-note">Một phát hiện có thể cần nhiều công cụ. Thiếu công cụ không chặn duyệt báo cáo.</div>}
      </Card>
    </div>
  );
}

/** Actions about wording quality, in the same cluster as the approval. Nothing here blocks the approval. */
function QualityPanel({ ctx, st, ev, open }) {
  const act = useAction();
  const store = useStore();
  // How the last self-review ended when it did not finish (quota, unverified CLI, no connection): it runs in the
  // background, so without this the button would only come back.
  const [ended, setEnded] = useState(null);
  useEffect(() => api.onEvent((e) => { if (e.type === 'marketResearch.audit' && e.kind === 'quality' && e.sessionRef === st.ref) setEnded(e.status === 'completed' ? null : { status: e.status, detail: e.detail }); }), [st.ref]);
  const q = ev.quality;
  if (!q || !st.reviewable) return null;
  const c = q.counts;
  const running = ev.state && ev.state.running && ev.state.running.kind === 'quality' ? ev.state.running : null;
  const block = running ? null : agentRunBlock({ provider: ctx.provider, providers: ctx.providers, state: ev.state });
  const unread = unreadSplit(q);
  const run = () => act.run('quality', async () => { const r = await unwrap(api.marketResearch.qualityRevise(st.ref, { providerId: ctx.provider || null })); store.invalidate(`mr:audit:${st.ref}`); return r; });
  const stop = () => act.run('stop', async () => { await unwrap(api.marketResearch.stopAudit(st.ref)); ev.reload(); });
  return (
    <>
      {running && <ActionPanel title={`Agent đang đọc lại: ${running.done || 0}/${running.items} phát hiện`} text="Lưu theo từng nhóm. Chỉ dùng bằng chứng đã có, không gọi công cụ trả phí." secondary={{ label: act.busy === 'stop' ? 'Đang dừng…' : 'Dừng', onClick: stop, disabled: !!act.busy, testId: 'quality-stop' }} testId="research-quality-running" />}
      {!running && c.unread > 0 && <ActionPanel title={`${c.unread} phát hiện Agent chưa đọc lại${unread.text ? `: ${unread.text}` : ''}${c.read ? ` · đã đọc ${c.read}/${c.total}` : ''}`} text="Agent đọc từng phát hiện, tự thu hẹp hoặc hạ mức khẳng định, giữ ID và lịch sử. Bạn không phải duyệt từng mục. Có thể duyệt báo cáo mà không chạy bước này." primary={{ label: act.busy === 'quality' ? 'Đang khởi động…' : c.read ? 'Để Agent đọc tiếp' : 'Để Agent tự rà soát', onClick: run, ghost: true, disabled: !!block || !!act.busy, title: block ? block.text : null, testId: 'quality-run' }} testId="research-quality" />}
      {!running && c.unread === 0 && ev.summaryStale && <ActionPanel title="Tóm tắt chưa khớp với các phát hiện đã sửa" text="Tóm tắt cũ đã được ẩn và không chuyển sang bước sau. Agent viết lại từ phát hiện hiện tại. Không chặn duyệt báo cáo." primary={{ label: act.busy === 'quality' ? 'Đang khởi động…' : 'Cập nhật tóm tắt', onClick: run, ghost: true, disabled: !!block || !!act.busy, title: block ? block.text : null, testId: 'summary-sync' }} testId="research-summary-stale" />}
      {!running && c.exception > 0 && <ActionPanel title={`${c.exception} ngoại lệ cần bạn quyết định`} text="Quyết định theo nhóm. Không chặn duyệt báo cáo." primary={{ label: 'Xem ngoại lệ', onClick: () => open('exceptions'), ghost: true, testId: 'quality-exceptions' }} testId="research-exceptions" />}
      {block && (c.unread > 0 || ev.summaryStale) && <div className="p2-note" role="status" data-p2-blocked={block.code}><b>Nút đang khóa:</b> {block.text}</div>}
      {!running && ended && <div className={ended.status === 'cancelled' ? 'p2-note' : 'p2-inline-err'} data-p2-error="quality-run">Lượt rà soát chưa xong: {ended.detail || ended.status}</div>}
      {act.error && <div className="p2-inline-err" data-p2-error="quality">{act.error}</div>}
    </>
  );
}

/** Real exceptions only: what the Agent proposes and why it may not do it alone. One decision for the whole selection. */
function Exceptions({ ctx, sess, open }) {
  const session = sess.data;
  const st = sessionState(session);
  const ev = useEvidenceReview(st.ref, session);
  const act = useAction();
  const store = useStore();
  const [out, setOut] = useState(() => new Set());
  const crumbs = [{ label: 'Nghiên cứu thị trường', onClick: () => open('main') }, { label: 'Ngoại lệ cần quyết định' }];
  if (!ev.quality) return <><Title crumbs={crumbs} /><LoadState state={ev.status === 'error' ? ev : { status: 'loading' }} what="ngoại lệ" onRetry={ev.reload} testId="exceptions" /></>;
  const all = ev.quality.rows.filter((r) => r.bucket === 'exception');
  const evidence = all.filter((r) => r.source === 'evidence');
  const rows = all.filter((r) => r.source === 'quality');
  const chosen = rows.filter((r) => !out.has(r.finding));
  const canApply = chosen.filter((r) => ['revised', 'withdrawn'].includes(r.audit.verdict));
  const busy = !!act.busy || !!(ev.state && ev.state.running) || !st.reviewable;
  const decide = (action, list) => act.run(action, async () => {
    const r = await unwrap(api.marketResearch.qualityResolve(st.ref, list.map((x) => x.audit.id), action));
    setOut(new Set());
    store.invalidate(...RESEARCH_READS);
    if (r.failed) throw new Error(`${r.done} mục đã lưu, ${r.failed} mục không áp dụng được: ${r.results.filter((x) => !x.ok).map((x) => x.message).slice(0, 2).join('; ')}`);
    return r;
  }, action === 'apply' ? `Đã áp dụng ${list.length} đề xuất.` : `Đã giữ nguyên ${list.length} phát hiện. Hệ thống sẽ không hỏi lại phiên bản này.`);
  return (
    <>
      <Title crumbs={crumbs} sub={[`${all.length} ngoại lệ`]} testId="exceptions" />
      {act.error && <div className="p2-inline-err" data-p2-error="exceptions">{act.error}</div>}
      {act.notice && <div className="p2-note" data-p2-notice="exceptions">{act.notice}</div>}
      {!all.length && <ActionPanel title="Không có ngoại lệ nào cần bạn quyết định" primary={{ label: st.reviewable ? 'Tiếp tục duyệt báo cáo' : 'Về báo cáo', onClick: () => open(st.reviewable ? 'approve' : 'main'), testId: 'exceptions-continue' }} testId="exceptions-none" />}
      {evidence.length > 0 && <ActionPanel title={`${evidence.length} đề xuất từ bằng chứng mới`} text="Agent đã đánh giá lại với bằng chứng vừa bổ sung." primary={{ label: 'Xem đề xuất', onClick: () => open('reaudit'), ghost: rows.length > 0, testId: 'exceptions-evidence' }} testId="exceptions-evidence" />}
      {rows.length > 0 && <ActionPanel title={`${chosen.length}/${rows.length} mục đang chọn`} text={st.reviewable ? 'Giữ nguyên cũng là một quyết định và được ghi nhớ.' : 'Chỉ quyết định được khi báo cáo đang chờ duyệt.'}
        secondary={{ label: act.busy === 'keep' ? 'Đang lưu…' : `Giữ nguyên ${chosen.length} mục`, onClick: () => decide('keep', chosen), disabled: busy || !chosen.length, testId: 'exceptions-keep' }}
        primary={{ label: act.busy === 'apply' ? 'Đang áp dụng…' : `Áp dụng ${canApply.length} đề xuất`, onClick: () => decide('apply', canApply), disabled: busy || !canApply.length, testId: 'exceptions-apply' }} testId="exceptions" />}
      {rows.map((r) => (
        <Card key={r.finding} testId={`exception-${r.finding}`}>
          <label className="p2-exc-head"><input type="checkbox" checked={!out.has(r.finding)} onChange={() => setOut((cur) => { const n = new Set(cur); if (n.has(r.finding)) n.delete(r.finding); else n.add(r.finding); return n; })} data-p2-exc-pick={r.finding} /> <b>{qualityReasons(r.reasons).join(' · ')}</b></label>
          <KV items={[
            { label: 'Hiện tại', value: r.statement, plain: true, testId: 'exc-current' },
            r.audit.verdict === 'withdrawn' ? { label: 'Đề xuất', value: 'Rút khỏi báo cáo (vẫn giữ trong lịch sử)', plain: true, testId: 'exc-proposed' }
              : r.audit.revised ? { label: 'Đề xuất', value: `${r.audit.revised.statement} (${(CLAIM_BY[r.audit.revised.claim_type] || {}).label || r.audit.revised.claim_type})`, plain: true, testId: 'exc-proposed' }
                : { label: 'Đề xuất', value: null, empty: 'Agent không có đề xuất thay đổi' },
            r.audit.reasoning ? { label: 'Lý do của Agent', value: r.audit.reasoning, plain: true } : null,
            r.flags.length ? { label: 'Dấu hiệu', value: qualityFlags(r.flags).join('; '), plain: true } : null,
          ].filter(Boolean)} />
          <button type="button" className="p2-link" onClick={() => open('finding', { uid: r.finding })}>Xem bằng chứng ›</button>
        </Card>
      ))}
    </>
  );
}

function ResearchMain({ ctx, sess, open }) {
  const session = sess.data;
  const st = sessionState(session);
  const findings = useMemo(() => findingsOf(session), [session]);
  const stats = claimStats(findings);
  const [claim, setClaim] = useState(stats.by.missing_evidence > 0 ? 'missing_evidence' : (CLAIMS.find((c) => stats.by[c.key] > 0) || CLAIMS[0]).key);
  const act = useAction();
  const store = useStore();
  const scope = approvalScope(findings);
  const snap = ctx.cluster.research && ctx.cluster.research.current_snapshot;
  const list = filterFindings(findings, { claim });
  const shown = list.slice(0, 8);
  const ev = useEvidenceReview(st.ref, session);
  const unsourced = numberWarnings(session);
  const reopen = () => act.run('reopen', async () => {
    await unwrap(api.marketResearch.reopen(st.ref, null));
    store.invalidate(...RESEARCH_READS);
  }, 'Đã mở lại báo cáo để xem xét. Phát hiện và lịch sử giữ nguyên; agent không chạy lại.');

  let panel;
  if (st.reviewable) panel = <ActionPanel title="Báo cáo đang chờ bạn duyệt" text={`${scope.downstream} phát hiện sẽ được dùng cho định hướng. ${scope.excluded} mục thiếu bằng chứng được lưu riêng.`} secondary={{ label: 'Lịch sử nghiên cứu', onClick: () => open('history') }} primary={{ label: 'Xem phạm vi duyệt', onClick: () => open('approve'), testId: 'research-approve' }} testId="research-review" />;
  else if (st.status === 'rejected') panel = <ActionPanel tone="warn" title="Bạn có muốn xem xét lại báo cáo này?" text={`Mở lại để chỉnh sửa và duyệt ${stats.total} phát hiện đã lưu. Agent sẽ không chạy lại nghiên cứu.`} secondary={{ label: 'Lịch sử nghiên cứu', onClick: () => open('history') }} primary={st.canReopen ? { label: act.busy === 'reopen' ? 'Đang mở lại…' : 'Mở lại để xem xét', onClick: reopen, disabled: !!act.busy, testId: 'research-reopen' } : null} testId="research-rejected" />;
  else if (st.status === 'approved') panel = <ActionPanel title="Báo cáo đang có hiệu lực" text="Định hướng, chiến lược và kế hoạch dùng các phát hiện đủ điều kiện của bản này." secondary={{ label: 'Lịch sử nghiên cứu', onClick: () => open('history') }} primary={{ label: 'Nghiên cứu mới', onClick: () => open('new'), testId: 'research-new' }} testId="research-approved" />;
  else if (['researching', 'queued', 'awaiting_agent'].includes(st.status)) panel = <ActionPanel title="Agent đang nghiên cứu" text="Kết quả sẽ xuất hiện ở đây khi phiên hoàn tất." secondary={{ label: 'Lịch sử nghiên cứu', onClick: () => open('history') }} testId="research-running" />;
  else panel = <ActionPanel title={`Phiên ${st.label || ''}`} text={snap ? 'Báo cáo đã duyệt trước đó vẫn có hiệu lực.' : 'Chưa có báo cáo được duyệt.'} secondary={{ label: 'Lịch sử nghiên cứu', onClick: () => open('history') }} primary={{ label: 'Nghiên cứu mới', onClick: () => open('new') }} testId="research-other" />;

  return (
    <>
      <Title crumbs={[{ label: 'Nghiên cứu thị trường' }]} sub={[st.researchDate ? `Báo cáo ngày ${day(st.researchDate)}` : null, st.label, st.status === 'approved' ? 'Đang dùng cho định hướng website' : 'Chưa dùng cho định hướng website', st.draftRevision ? `Bản nháp ${st.draftRevision}` : null]} testId="research" />
      <section className="p2-owner-cluster" data-p2-owner-actions="1">
        {panel}
        <ReauditPanel ev={ev} st={st} open={open} />
        <QualityPanel ctx={ctx} st={st} ev={ev} open={open} />
        <UploadDecisionsPanel session={session} ev={ev} st={st} />
        {unsourced.size > 0 && <ActionPanel title={`${unsourced.size} phát hiện có số chưa thấy trong nguồn`} text="Số do Agent tự tính cũng nằm trong nhóm này. Chỉ là cảnh báo, không chặn duyệt báo cáo." secondary={{ label: 'Xem', onClick: () => open('list', { numbers: true }), testId: 'number-warnings' }} testId="research-number-warnings" />}
      </section>
      {act.error && <div className="p2-inline-err" data-p2-error="research-act">{act.error}</div>}
      {act.notice && <div className="p2-note" data-p2-notice="research-act">{act.notice}</div>}
      <ReportOverview stats={stats} ev={ev} open={open} />
      <Card title={`${stats.total} phát hiện`} testId="research-findings" link={{ label: 'Nguồn & công cụ', onClick: () => open('sources'), testId: 'sources' }}>
        <ClaimTabs stats={stats} active={claim} onPick={setClaim} right={<button type="button" className="p2-link" onClick={() => open('list', { claim: null })} data-p2-go="findings-all">Xem tất cả ›</button>} />
        <Rows items={findingRows(shown, (f) => open('finding', { uid: f.uid }), ev.byFinding)} testId={`claim-${claim}`} empty="Không có phát hiện loại này." />
        {list.length > shown.length && <button type="button" className="p2-link" style={{ marginTop: 10 }} onClick={() => open('list', { claim })} data-p2-go="findings-more">Xem {list.length - shown.length} phát hiện còn lại →</button>}
      </Card>
      <LegacyResearch ctx={ctx} />
    </>
  );
}

function FindingList({ ctx, sess, open }) {
  const { nav } = ctx;
  const session = sess.data;
  const findings = useMemo(() => findingsOf(session), [session]);
  const stats = claimStats(findings);
  const [claim, setClaim] = useState(nav.params.claim || null);
  const capability = nav.params.capability || null;
  const bucket = QUALITY_BUCKET[nav.params.bucket] ? nav.params.bucket : null;
  const ev = useEvidenceReview(sessionState(session).ref, session);
  const inBucket = bucket && ev.quality ? new Set(ev.quality.rows.filter((r) => r.bucket === bucket).map((r) => r.finding)) : null;
  const unsourced = nav.params.numbers ? numberWarnings(session) : null;
  const list = filterFindings(findings, { claim, capability }, session).filter((f) => (!bucket || (inBucket && inBucket.has(f.uid))) && (!unsourced || unsourced.has(f.uid)));
  return (
    <>
      <Title crumbs={[{ label: 'Nghiên cứu thị trường', onClick: () => open('main') }, { label: capability ? `Thiếu ${CAPABILITY_LABEL[capability] || capability}` : bucket ? QUALITY_BUCKET[bucket].label : unsourced ? 'Số chưa thấy trong nguồn' : 'Phát hiện' }]} sub={[`${list.length} phát hiện`, capability ? 'Phát hiện thiếu bằng chứng cần công cụ này' : null]} testId="research-list" />
      <Card testId="research-list">
        {!capability && <ClaimTabs stats={stats} active={claim} onPick={(k) => setClaim(claim === k ? null : k)} />}
        <Rows items={findingRows(list, (f) => open('finding', { uid: f.uid }), ev.byFinding)} testId={`list-${claim || capability || 'all'}`} empty="Không có phát hiện." />
      </Card>
    </>
  );
}

function FindingDetail({ ctx, sess, open }) {
  const session = sess.data;
  const st = sessionState(session);
  const findings = useMemo(() => findingsOf(session), [session]);
  const f = findings.find((x) => x.uid === ctx.nav.params.uid) || null;
  const audit = useAudit(st.ref);
  const tools = useTools(ctx.cluster.sites[0] && ctx.cluster.sites[0].site_id, st.ref, ctx.provider);
  const contexts = useContexts(ctx.cluster.sites[0] && ctx.cluster.sites[0].site_id);
  const store = useStore();
  const [hist, setHist] = useState(null);
  const ev = useEvidenceReview(st.ref, session);
  const ops = useReviewOps(st, ctx, ev, session);
  if (!f) return <><Title crumbs={[{ label: 'Nghiên cứu thị trường', onClick: () => open('main') }, { label: 'Chi tiết phát hiện' }]} /><Card><div className="p2-empty">Phát hiện không còn trong phiên bản đang xem.</div></Card></>;
  const sources = new Map(((session.result && session.result.sources) || []).map((s) => [s.ref, s]));
  const claim = CLAIM_BY[f.claim];
  const unsourced = numberWarnings(session).get(f.uid) || [];
  const review = { ...audit, blocked: tools.blocked, sufficiency: tools.sufficiency, toolActions: toolActions({ tools, onGo: (t) => ctx.go(t), setQa: () => open('audit') }), canApply: !!(session.actions && session.actions.can_apply_audit), onApplied: () => { store.invalidate('mr:'); } };
  const loadHist = async () => { if (hist || f.id == null) return; try { const r = await unwrap(api.marketResearch.findingHistory(st.ref, f.id)); setHist(r.revisions || []); } catch (e) { setHist({ error: e.message }); } };
  const blocked = tools.blocked[f.uid];
  const red = f.claim === 'missing_evidence';
  return (
    <>
      <Title crumbs={[{ label: 'Nghiên cứu thị trường', onClick: () => open('main') }, { label: 'Chi tiết phát hiện' }]} sub={[SECTION[f.section] || f.section, st.draftRevision ? `Bản nháp ${st.draftRevision}` : null, f.revision > 1 ? 'Đã áp dụng phản biện' : null]} testId="finding" />
      <ActionPanel tone={red ? 'err' : ''} testId={`finding-${f.claim}`}
        title={red ? `Vẫn thiếu ${(f.missing && f.missing.what) || 'bằng chứng'}` : `${claim.label}`}
        text={red ? 'Phát hiện này được giữ lại để theo dõi và sẽ được loại khi chuyển sang định hướng.' : claim.downstream === 'conditional' ? 'Được chuyển xuống bước sau kèm nhãn giả định.' : 'Được chuyển xuống bước sau khi báo cáo được duyệt.'}
        secondary={{ label: 'Lịch sử phản biện', onClick: () => { const el = document.querySelector('[data-p2-finding-history]'); if (el) { el.open = true; loadHist(); el.scrollIntoView({ block: 'nearest' }); } } }}
        primary={red && f.capabilities[0] ? { label: 'Xem bằng chứng', onClick: () => open('sources', { capability: f.capabilities[0] }), testId: 'finding-evidence' } : null} />
      {ev.byFinding.get(f.uid) && (
        <div className="p2-finding-bar" data-p2-finding-bar={f.uid}>
          <span>Xử lý: <ReviewBadge row={ev.byFinding.get(f.uid)} /></span>
          <FindingActions row={ev.byFinding.get(f.uid)} ops={ops} testId="detail" />
        </div>
      )}
      {ops.act.error && <div className="p2-inline-err" data-p2-error="finding-act">{ops.act.error}</div>}
      {ops.act.notice && <div className="p2-note" data-p2-notice="finding-act">{ops.act.notice}</div>}
      <div className="p2-grid-wide">
        <Card title="Kết luận hiện tại" testId="finding-current">
          <KV items={[
            { label: 'Quan sát', value: f.statement, plain: true, testId: 'statement' },
            { label: 'Loại', value: <Badge tone={red ? 'err' : f.claim === 'assumption' ? 'warn' : f.claim === 'verified_fact' ? 'ok' : 'info'}>{claim.label}</Badge> },
            red ? { label: 'Điểm chưa xác định', value: f.missing && f.missing.what, plain: true } : null,
            red ? { label: 'Điều kiện cần bổ sung', value: f.missing && f.missing.how_to_obtain, plain: true } : null,
            f.confidence ? { label: 'Độ tin cậy', value: f.confidence, plain: true } : null,
            unsourced.length ? { label: 'Số chưa thấy trong nguồn', value: <Badge tone="warn">{unsourced.join(', ')}</Badge>, testId: 'number-warning' } : null,
          ]} />
        </Card>
        <Card title="Bằng chứng và lịch sử" testId="finding-evidence">
          <KV items={[
            ...f.refs.slice(0, 6).map((r) => { const s = sources.get(r); return { label: s ? s.source_type : 'Nguồn', value: s ? (s.title || s.url || r) : r, plain: true, testId: `ref-${r}` }; }),
            !f.refs.length ? { label: 'Nguồn', value: null, empty: 'Chưa có bằng chứng gắn với phát hiện' } : null,
            blocked && blocked.blocked !== false ? { label: 'Phản biện lại', value: <Badge tone="warn">Cần bằng chứng {CAPABILITY_LABEL[blocked.capability] || ''} trước</Badge>, testId: 'reaudit-locked' } : null,
            { label: `Bản ${f.revision}`, value: f.revision > 1 ? 'Đã áp dụng kết luận mới' : 'Kết luận ban đầu', plain: true, testId: 'revision' },
            ev.byFinding.get(f.uid) ? { label: 'Bằng chứng mới', value: <><Badge tone={REVIEW_STATE[ev.byFinding.get(f.uid).state].tone}>{REVIEW_STATE[ev.byFinding.get(f.uid).state].label}</Badge> <button type="button" className="p2-link" onClick={() => open('reaudit')} data-p2-go="finding-reaudit">{ev.byFinding.get(f.uid).state === 'updated' ? 'Xem' : 'Xem đánh giá lại'} ›</button></>, testId: 'finding-review' } : null,
          ]} />
          <details className="p2-advanced" style={{ marginTop: 10 }} data-p2-finding-history={f.uid} onToggle={(e) => { if (e.currentTarget.open) loadHist(); }}>
            <summary>Các bản trước ({Math.max(0, f.revision - 1)})</summary>
            {f.id == null && <div className="p2-note">Máy chủ chưa gửi mã phát hiện nên chưa đọc được lịch sử.</div>}
            {hist && hist.error && <div className="p2-inline-err">{hist.error}</div>}
            {Array.isArray(hist) && (hist.filter((x) => x.revision < f.revision).length === 0 ? <div className="p2-note">Chưa có bản trước.</div> : (
              <div className="p2-history">{hist.filter((x) => x.revision < f.revision).slice().reverse().map((x, i) => (
                <div key={i} className="p2-history-item" data-p2-history-rev={x.revision}><div className="p2-note">Bản {x.revision}{x.at ? ` · ${day(x.at)}` : ''} · {(CLAIM_BY[x.claim_type] || {}).label || x.claim_type}</div><div className="p2-diff-old">{x.statement}</div>{x.audit && x.audit.objection && <div className="p2-note">Phản biện: {x.audit.objection}</div>}</div>
              ))}</div>
            ))}
          </details>
        </Card>
      </div>
      <Advanced label="Phản biện phát hiện này" testId="finding-tools">
        {() => <div className="stack"><FindingTools fkey={f.uid} review={review} contexts={contexts} /><AuditQueue review={review} contexts={contexts} provider={ctx.provider} providers={ctx.providers} /></div>}
      </Advanced>
    </>
  );
}

function MissBadge({ value, onClick, testId }) {
  if (value == null) return <span className="p2-miss none" data-p2-miss={testId} data-p2-miss-value="">—</span>;
  if (value === 0) return <span className="p2-miss zero" data-p2-miss={testId} data-p2-miss-value="0">0</span>;
  return <button type="button" className="p2-miss hot" onClick={onClick} title="Xem các phát hiện thiếu bằng chứng cần nguồn này" data-p2-miss={testId} data-p2-miss-value={value}>{value}</button>;
}

const TOOL_LABEL = { serp_search: 'Kết quả Google (SerpApi)', trend_search: 'Xu hướng tìm kiếm' };
const GL = { vn: 'Việt Nam', us: 'Hoa Kỳ' };
const HL = { vi: 'tiếng Việt', en: 'tiếng Anh' };
const DEVICE = { desktop: 'máy tính', mobile: 'điện thoại' };
const CONNECTION = { verified: ['Đã xác minh', 'ok'], connected: ['Đã kết nối', 'info'], none: ['Chưa kết nối', ''], loading: ['Đang tải…', null], unknown: ['Không đọc được', null], not_needed: ['Không cần kết nối', null] };

/** What was done with the evidence of one capability; never a statement about how much evidence is missing. */
function SourceWork({ row, state, open }) {
  const w = row.work;
  if (!w) return <span className="p2-note" data-p2-work={row.key}>{state === 'error' ? 'Không đọc được' : 'Đang tải…'}</span>;
  const parts = [w.evaluated ? `${w.evaluated} đã đánh giá` : null, w.skipped ? `${w.skipped} đã bỏ qua` : null, w.waiting ? `${w.waiting} chờ bằng chứng` : null].filter(Boolean);
  return (
    <span data-p2-work={row.key} data-p2-new-ev={row.key} data-p2-new-ev-value={row.stored ? row.fresh : ''}>
      {w.pending > 0 && <button type="button" className="p2-link" onClick={() => open('reaudit')}><Badge tone="warn">{w.pending} chờ đánh giá lại</Badge></button>}
      {(parts.length > 0 || !w.pending) && <span className="p2-note">{w.pending > 0 ? ' · ' : ''}{parts.join(' · ') || '—'}</span>}
    </span>
  );
}

function Sources({ ctx, sess, open }) {
  const session = sess.data;
  const st = sessionState(session);
  const anchor = ctx.cluster.sites[0] && ctx.cluster.sites[0].site_id;
  const tools = useTools(anchor, st.ref, ctx.provider);
  const ta = toolActions({ tools, onGo: (t) => ctx.go(t), setQa: () => open('audit') });
  const map = missingByCapability(session);
  const redFindings = new Set(); if (map) for (const set of map.values()) for (const u of set) redFindings.add(u);
  const qa = tools.data && tools.data.quick_audit && tools.data.quick_audit.agent;
  const hi = ctx.nav.params.capability || null;
  const ev = useEvidenceReview(st.ref, session);
  const rv = ev.review;
  const next = nextSearchView(rv);
  const toolsState = tools.error ? 'error' : tools.loading || !tools.data ? 'loading' : 'ready';
  const rows = sourceRows(session, tools.data, { toolsState, review: rv });
  const serp = rows.find((r) => r.key === 'serp_snapshot');
  return (
    <>
      <Title crumbs={[{ label: 'Nghiên cứu thị trường', onClick: () => open('main') }, { label: 'Nguồn bằng chứng' }]} sub={[`${redFindings.size} phát hiện thiếu bằng chứng`, 'Một nguồn có thể phục vụ nhiều phát hiện']} testId="sources" />
      {rv && (rv.counts.pending + rv.counts.stale + rv.counts.failed) > 0
        ? <ActionPanel title={`${rv.new_evidence} bằng chứng mới chưa được đánh giá`} text={`${rv.counts.pending + rv.counts.stale + rv.counts.failed} phát hiện chờ agent đánh giá lại. Bước này chỉ dùng bằng chứng đã lưu, không tốn lượt tìm kiếm.`} secondary={{ label: 'Nhập báo cáo', onClick: ta.importData, testId: 'import' }} primary={{ label: 'Đánh giá lại', onClick: () => open('reaudit'), testId: 'reaudit' }} testId="sources-reaudit" />
        : rv && rv.counts.proposed > 0
        ? <ActionPanel title={`${rv.counts.proposed} đề xuất cập nhật chờ bạn xem`} text="Agent đã đánh giá lại các phát hiện có bằng chứng mới." primary={{ label: 'Xem đề xuất', onClick: () => open('reaudit'), testId: 'reaudit' }} testId="sources-proposals" />
        : next.allowed && next.mode !== 'expand' && serp && serp.connected
        ? <ActionPanel title="Agent có thể bổ sung mẫu kết quả Google" text={`Ưu tiên dữ liệu đã lưu. Tối đa ${(qa && qa.max_requests) || 3} lượt tìm kiếm mới cho các phát hiện liên quan.`} secondary={{ label: 'Nhập báo cáo', onClick: ta.importData, testId: 'import' }} primary={{ label: 'Xem phạm vi kiểm tra', onClick: () => open('audit'), testId: 'audit' }} testId="sources-qa" />
        : <ActionPanel title={redFindings.size ? 'Bổ sung nguồn cho các phát hiện còn thiếu' : 'Không có phát hiện nào thiếu bằng chứng'} text={redFindings.size ? 'Không bắt buộc. Có thể kết nối công cụ hoặc nhập báo cáo; agent chỉ dùng bằng chứng có thật.' : null} secondary={{ label: 'Nhập báo cáo', onClick: ta.importData, testId: 'import' }} testId="sources-plain" />}
      <Card title="Nguồn dữ liệu" testId="sources-table" link={{ label: 'Cài đặt kết nối', onClick: () => ta.configure(), testId: 'configure' }}>
        {(tools.error || (tools.data && tools.data.tools_error)) && <div className="p2-inline-err" data-p2-error="tools">Không đọc được trạng thái kết nối: {tools.error || tools.data.tools_error.message}. Bằng chứng đã lưu vẫn dùng được. <button type="button" className="p2-link" disabled={tools.loading} onClick={() => tools.reload({ refresh: true })} data-p2-retry="tools">Thử lại</button></div>}
        {ev.status === 'error' && !rv && <div className="p2-inline-err" data-p2-error="sources-evidence">Không đọc được bằng chứng đã lưu trên máy này. <button type="button" className="p2-link" onClick={ev.reload} data-p2-retry="sources-evidence">Thử lại</button></div>}
        {redFindings.size > 0 && <div className="p2-note" style={{ margin: '6px 0 12px' }} data-p2-tools-advisory="1">Thiếu công cụ chỉ là cảnh báo: bạn vẫn duyệt được báo cáo và hoàn tất Prepare. Kết nối công cụ hay bỏ qua phát hiện không làm giảm số phát hiện thiếu bằng chứng.</div>}
        <Table testId="sources" rowKey={(r) => r.key} rows={rows} columns={[
          { key: 'label', label: 'Khả năng', strong: true, render: (r) => <span data-p2-cap={r.key} style={hi === r.key ? { color: 'var(--p2-brand)' } : null}>{r.label}</span> },
          { key: 'conn', label: 'Kết nối', render: (r) => { const [text, tone] = CONNECTION[r.connection]; return <span data-p2-conn={r.key} data-p2-conn-state={r.connection}>{tone == null || r.connection === 'none' ? <span className="p2-note">{text}</span> : <Badge tone={tone}>{text}</Badge>}</span>; } },
          { key: 'ev', label: 'Bằng chứng đã lưu', render: (r) => <span className={r.stored ? '' : 'p2-note'} data-p2-stored={r.key} data-p2-stored-value={r.stored == null ? '' : r.stored}>{!r.tracked ? '—' : r.stored == null ? ((r.key === 'imported_research' ? toolsState : ev.status) === 'error' ? 'Không đọc được' : 'Đang tải…') : r.stored ? `${r.stored} mẫu${r.expired ? ` · ${r.expired} hết hạn` : ''}` : 'Chưa có'}</span> },
          { key: 'miss', label: 'Phát hiện thiếu bằng chứng', render: (r) => <MissBadge value={r.missing} testId={r.key} onClick={() => open('list', { capability: r.key })} /> },
          { key: 'work', label: 'Xử lý', render: (r) => <SourceWork row={r} state={ev.status} open={open} /> },
          { key: 'act', label: 'Thao tác', render: (r) => (r.key === 'serp_snapshot' || r.key === 'trend_tool') && r.connected ? <button type="button" className="p2-link" onClick={() => open('audit')} data-p2-cap-act={r.key}>Quick Audit ›</button> : r.key === 'imported_research' ? <button type="button" className="p2-link" onClick={ta.importData} data-p2-cap-act={r.key}>Nhập dữ liệu ›</button> : r.connection === 'none' && !r.stored ? <button type="button" className="p2-link" onClick={() => ta.configure()} data-p2-cap-act={r.key}>Kết nối API ›</button> : <span className="p2-note">—</span> },
        ]} />
      </Card>
    </>
  );
}

function AuditScreen({ ctx, sess, open }) {
  const session = sess.data;
  const st = sessionState(session);
  const anchor = ctx.cluster.sites[0] && ctx.cluster.sites[0].site_id;
  const tools = useTools(anchor, st.ref, ctx.provider);
  const act = useAction();
  const qa = (tools.data && tools.data.quick_audit) || null;
  const ag = (qa && qa.agent) || null;
  const sb = ag && ag.server_budget;
  const sel = ctx.provider ? (ctx.providers.find((p) => p.id === ctx.provider) || { id: ctx.provider, label: ctx.provider }) : null;
  const expected = ag ? Math.min(ag.max_requests, sb && sb.remaining_today != null ? sb.remaining_today : ag.max_requests) : null;
  const ev = useEvidenceReview(st.ref, session);
  const next = nextSearchView(ev.review);
  const [expand, setExpand] = useState(false);
  // Anti-loop: the button follows the lifecycle (re-audit first, then gaps / expired evidence / Owner expansion).
  const why = !ag ? null : !sel ? 'Chưa chọn Agent Provider ở thanh trên cùng.' : !ev.review && ev.status !== 'error' ? 'Đang đọc bằng chứng đã lưu…' : !next.allowed && !(next.expand && expand) ? next.reason : next.mode !== 'gaps' && !ag.findings.length && !(ag.trend_findings || []).length ? 'Không có phát hiện nào cần dữ liệu SERP hoặc xu hướng.' : sb && sb.remaining_today === 0 && !ag.stored_evidence ? 'Đã hết giới hạn tìm kiếm trong ngày.' : null;
  // The run itself lives in the main process (toolReadiness().quick_audit.agent): leaving and reopening the screen
  // shows the same phase or outcome; the start call only says it began.
  const view = quickAuditView(ag);
  const statements = useMemo(() => new Map(findingsOf(session).map((f) => [f.uid, f.statement])), [session]);
  const run = () => act.run('run', async () => { await unwrap(api.marketResearch.serpAgentAudit(st.ref, { providerId: sel ? sel.id : null, ...(next.expand && expand ? { expand: true } : {}) })); tools.reload(); });
  const stop = () => act.run('stop', async () => { await unwrap(api.marketResearch.stopAudit(st.ref)); tools.reload(); });
  const retryLabel = next.mode === 'run' && view && view.state !== 'running' && view.canRetry ? 'Thử lại Quick Audit' : next.label;
  const pendingN = ev.review ? ev.review.counts.pending + ev.review.counts.stale + ev.review.counts.failed : 0;
  const budgetText = expected != null ? `Lượt tiếp theo: tối đa ${expected} lượt tìm kiếm mới${sb && sb.daily_cap != null ? ` · hôm nay còn ${sb.remaining_today != null ? sb.remaining_today : sb.daily_cap - sb.used_today}/${sb.daily_cap}` : ''}.` : null;
  return (
    <>
      <Title crumbs={[{ label: 'Nghiên cứu thị trường', onClick: () => open('main') }, { label: 'Quick Audit' }]} sub={['Agent tự chọn truy vấn', 'Ưu tiên bằng chứng đã lưu']} testId="audit" />
      {!tools.data && <LoadState state={tools.error ? { status: 'error', message: tools.error } : { status: 'loading' }} what="phạm vi kiểm tra" onRetry={() => tools.reload()} testId="audit-tools" />}
      {view && view.state === 'running'
        ? <ActionPanel title={`Quick Audit · ${view.label}`} text={`${view.provider ? `${view.provider.label} · ` : ''}Đã dùng ${view.used}${view.max != null ? `/${view.max}` : ''} lượt tìm kiếm · ${view.reused} lần dùng lại bằng chứng.`} secondary={{ label: act.busy === 'stop' ? 'Đang dừng…' : 'Dừng', onClick: stop, disabled: !!act.busy, testId: 'qa-stop' }} testId="audit-running" />
        : next.mode === 'reaudit_first' && pendingN > 0
        ? <ActionPanel title={`${pendingN} phát hiện có bằng chứng mới chờ đánh giá lại`} text="Đánh giá lại trước; bước này không tốn lượt tìm kiếm. Quick Audit chỉ mở lại khi đánh giá lại còn nêu phần thiếu cụ thể hoặc bằng chứng hết hạn." secondary={{ label: 'Quay lại', onClick: () => open('sources') }} primary={{ label: 'Đánh giá lại', onClick: () => open('reaudit'), testId: 'qa-reaudit' }} testId="audit-reaudit-first" />
        : ag && <ActionPanel title={next.mode === 'expand' ? 'Bằng chứng hiện có đã được đánh giá' : expected != null ? `Tối đa ${expected} lượt tìm kiếm mới` : 'Quick Audit'} text={[why || next.reason || 'Bằng chứng còn hạn được dùng lại miễn phí. Kết quả không tự thay đổi phát hiện.', budgetText].filter(Boolean).join(' ')} tone={why ? 'warn' : ''} secondary={{ label: 'Hủy', onClick: () => open('sources') }} primary={{ label: act.busy === 'run' ? 'Đang khởi động…' : retryLabel, onClick: run, disabled: !!why || !!act.busy, title: why, testId: 'qa-run' }} testId="audit-run" />}
      {next.mode === 'expand' && view && view.state !== 'running' && (
        <label className="p2-check" data-p2-qa-expand="1"><input type="checkbox" checked={expand} onChange={(e) => setExpand(e.target.checked)} /> <span>Tôi muốn mở rộng mẫu nghiên cứu (tốn thêm lượt tìm kiếm).</span></label>
      )}
      {next.mode === 'gaps' && next.gaps.length > 0 && (
        <Card title="Phần còn thiếu sau đánh giá lại" testId="qa-gaps">
          <Rows items={next.gaps.map((g) => ({ key: g.finding, main: statements.get(g.finding) || g.finding, side: g.gaps.slice(0, 2).join(' · '), onClick: () => open('finding', { uid: g.finding }) }))} testId="qa-gaps" />
        </Card>
      )}
      {act.error && <div className="p2-inline-err" data-p2-error="qa-start">{act.error}</div>}
      {view && view.state === 'running' && <QaPhases phase={view.phase} />}
      {view && view.state !== 'running' && <QaOutcome view={view} statements={statements} byFinding={ev.byFinding} onFinding={(uid) => open('finding', { uid })} onReaudit={() => open('reaudit')} />}
      {ag && (
        <div className="p2-grid-wide">
          <Card title="Phạm vi kiểm tra" testId="audit-scope">
            <KV items={[
              { label: 'Phát hiện agent sẽ kiểm tra', value: `${ag.findings.length} cần kết quả Google${(ag.trend_findings || []).length ? ` · ${ag.trend_findings.length} cần xu hướng` : ''}` },
              { label: 'Cách chọn mẫu', value: 'Agent chọn truy vấn từ phát hiện, kiến thức ngành và Search Console của cụm', plain: true },
              { label: 'Thị trường', value: [GL[(qa.defaults && qa.defaults.gl) || 'vn'] || (qa.defaults && qa.defaults.gl), HL[(qa.defaults && qa.defaults.hl) || 'vi'] || (qa.defaults && qa.defaults.hl), DEVICE[(qa.defaults && qa.defaults.device) || 'desktop'] || (qa.defaults && qa.defaults.device)].join(' · '), plain: true },
              { label: 'Giới hạn kết luận', value: 'Bằng chứng mẫu, không đại diện toàn thị trường', plain: true },
            ]} />
          </Card>
          <Card title="Ngân sách lần này" testId="audit-budget">
            <KV items={[
              { label: 'Công cụ', value: (ag.tools || ['serp_search']).map((t) => TOOL_LABEL[t] || t).join(', ') },
              { label: 'Agent', value: sel ? sel.label : '—' },
              { label: 'Mẫu còn hạn', value: `${ag.stored_evidence || 0} bằng chứng đã lưu` },
              { label: 'Giới hạn trong ngày', value: sb && sb.daily_cap != null ? `Đã dùng ${sb.used_today}/${sb.daily_cap}` : null, empty: 'Không có thông tin' },
            ]} />
          </Card>
        </div>
      )}
      {tools.data && <Advanced label="Kiểm tra thủ công (nâng cao)" testId="audit-manual">{() => <QuickAudit tools={tools} sessionRef={st.ref} onClose={() => open('sources')} provider={ctx.provider} providers={ctx.providers} />}</Advanced>}
    </>
  );
}

function QaPhases({ phase }) {
  const at = QA_PHASES.findIndex((p) => p.id === phase);
  return (
    <div className="p2-qa-phases" data-p2-qa-phase={phase}>
      {QA_PHASES.map((p, i) => <span key={p.id} className={`p2-qa-phase${i < at ? ' done' : i === at ? ' on' : ''}`}>{p.label}</span>)}
    </div>
  );
}

/** Outcome of the last agent Quick Audit: numbers, the agent's synthesis, what got evidence, what still lacks it. */
function QaOutcome({ view: v, statements, byFinding = new Map(), onFinding, onReaudit }) {
  const name = (uid) => statements.get(uid) || uid;
  return (
    <>
      <Card title={<>Lần chạy gần nhất <Badge tone={v.tone}>{v.label}</Badge></>} testId="qa-outcome">
        <div data-p2-qa-status={v.state} />
        {v.error && (
          <div className="p2-inline-err" data-p2-qa-error={v.error.kind}>
            <b>{v.error.cause}</b>{v.evidenceKept ? ` Đã giữ ${v.evidenceKept} bằng chứng thu thập được.` : ''}
          </div>
        )}
        <KV items={[
          { label: 'Agent', value: v.provider ? `${v.provider.label}${v.provider.model ? ` / ${v.provider.model}` : ''}` : null, empty: '—' },
          { label: 'Thời điểm', value: v.endedAt || v.startedAt ? day(v.endedAt || v.startedAt) : null, empty: '—' },
          { label: 'Truy vấn đã thực hiện', value: String(v.queries), testId: 'qa-queries' },
          { label: 'Bằng chứng mới', value: String(v.newEvidence), testId: 'qa-new' },
          { label: 'Bằng chứng dùng lại', value: String(v.reused), testId: 'qa-reused' },
          { label: 'Lượt API đã tiêu', value: `${v.used}${v.max != null ? `/${v.max}` : ''}`, testId: 'qa-used' },
          ...(v.refused ? [{ label: 'Bị từ chối (ngân sách hoặc giới hạn)', value: String(v.refused) }] : []),
          ...(v.quotaStop ? [{ label: 'Dừng vì giới hạn', value: v.quotaStop, plain: true }] : []),
        ]} />
      </Card>
      {(v.summary || v.improved.length > 0) && (
        <Card title="Kết quả agent tổng hợp" testId="qa-summary">
          {v.summary && <div className="p2-note" data-p2-qa-notes="1">{v.summary}</div>}
          <Rows items={v.improved.map((f) => ({ key: f.finding, main: name(f.finding), side: <>{f.observations.length} nhận xét<ReviewBadge row={byFinding.get(f.finding)} /></>, onClick: () => onFinding(f.finding) }))} testId="qa-improved" empty="Chưa phát hiện nào có thêm bằng chứng." />
          {v.improved.length > 0 && <div className="p2-note">Kết quả Quick Audit chỉ là tư vấn, không tự sửa hay duyệt phát hiện. <button type="button" className="p2-link" onClick={onReaudit} data-p2-go="qa-reaudit">Đánh giá lại các phát hiện này ›</button></div>}
        </Card>
      )}
      {v.stillMissing.length > 0 && (
        <Card title={`Vẫn thiếu bằng chứng · ${v.stillMissing.length}`} testId="qa-missing">
          <Rows items={v.stillMissing.map((f) => ({ key: f, main: name(f), side: 'Xem ›', onClick: () => onFinding(f) }))} testId="qa-still-missing" />
        </Card>
      )}
      {(v.error || v.calls.length > 0) && (
        <Advanced label="Chi tiết lần chạy" testId="qa-details">
          {() => (
            <div className="p2-qa-details" data-p2-qa-details="1">
              {v.error && <div><b>Lỗi:</b> <code>{v.error.kind}</code> {v.error.message}</div>}
              {v.issues.length > 0 && <div><b>Lỗi định dạng:</b> {v.issues.slice(0, 5).map((i) => i.message).join('; ')}</div>}
              {v.calls.length > 0 && <ul>{v.calls.map((c, i) => <li key={i}>{c.tool === 'trend_search' ? 'Xu hướng' : 'Google'} “{c.query}” · {c.result}{c.error ? ` · ${c.error}` : ''}</li>)}</ul>}
              <div className="p2-note">Mã lượt chạy: {v.id}</div>
            </div>
          )}
        </Advanced>
      )}
    </>
  );
}

/** Once per report: decisions made on this computer before SEO-OPS kept them. Uploaded only when the user says so. */
function UploadDecisionsPanel({ session, ev, st }) {
  const act = useAction();
  const store = useStore();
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
      {n > 0 && <ActionPanel title={`${n} quyết định chỉ có trên máy này`} text="Các mục bạn đã bỏ qua hoặc giữ nguyên trước đây. Đưa lên SEO-OPS để các máy khác cũng thấy. Phát hiện không thay đổi." primary={{ label: act.busy ? 'Đang đưa lên…' : 'Đưa lên SEO-OPS', onClick: run, ghost: true, disabled: !!act.busy, testId: 'decisions-upload' }} testId="research-decisions-upload" />}
      {act.error && <div className="p2-inline-err" data-p2-error="decisions-upload">{act.error}</div>}
    </>
  );
}

/** Main screen: the next step of the Quick Audit → re-audit lifecycle, only when there is one. */
function ReauditPanel({ ev, st, open }) {
  const rv = ev.review;
  if (!rv) return null;
  const running = ev.state && ev.state.running && ev.state.running.kind === 'evidence';
  const c = rv.counts;
  const pending = c.pending + c.stale + c.failed;
  if (running) return <ActionPanel title={`Agent đang đánh giá lại ${ev.state.running.items} phát hiện`} text="Chỉ dùng bằng chứng đã lưu." secondary={{ label: 'Xem', onClick: () => open('reaudit') }} testId="research-reaudit-running" />;
  if (pending) return <ActionPanel title={`${pending} phát hiện có bằng chứng mới, chờ đánh giá lại`} text="Agent đánh giá lại trong một lượt, không tốn lượt tìm kiếm." primary={{ label: 'Đánh giá lại', onClick: () => open('reaudit'), testId: 'research-reaudit' }} testId="research-reaudit-pending" />;
  if (c.proposed) return <ActionPanel title={`${c.proposed} đề xuất thay đổi chờ bạn quyết định`} text={st.reviewable ? 'Áp dụng hoặc bỏ qua theo nhóm.' : st.status === 'rejected' ? 'Báo cáo đã bị từ chối: mở lại báo cáo trước khi áp dụng.' : 'Chỉ áp dụng được khi báo cáo đang chờ duyệt.'} primary={{ label: 'Xem đề xuất', onClick: () => open('reaudit'), testId: 'research-reaudit-proposals' }} testId="research-reaudit-proposed" />;
  if (c.unchanged) return <ActionPanel title={`${c.unchanged} phát hiện đã đánh giá, giữ nguyên kết luận`} text={st.reviewable ? 'Không có thay đổi để áp dụng. Có thể duyệt báo cáo ngay, không cần bỏ qua trước.' : 'Không có thay đổi để áp dụng.'} secondary={{ label: 'Xem kết quả', onClick: () => open('reaudit'), testId: 'research-reaudit-unchanged' }} testId="research-reaudit-unchanged" />;
  return null;
}

/** Per-finding actions, side by side: Audit / Audit lại / Thử lại / Mở lại (label from history) and Bỏ qua. */
function FindingActions({ row, ops, testId }) {
  if (!row) return null;
  const a = row.action;
  const busy = !!ops.busy;
  return (
    <span className="p2-finding-acts" data-p2-finding-acts={testId || row.finding}>
      <button type="button" className="p2-btn ghost p2-btn-sm" disabled={!a.allowed || busy} title={a.allowed ? null : a.reason} onClick={() => (a.kind === 'reopen' ? ops.reopen(row.finding) : ops.reaudit([row.finding]))} data-p2-finding-act={a.kind} data-p2-finding-act-label={a.label} data-p2-finding-act-allowed={a.allowed ? '1' : '0'}>{a.label}</button>
      {row.can_skip && <button type="button" className="p2-btn ghost p2-btn-sm" disabled={busy} onClick={() => ops.skip([row.finding])} data-p2-finding-skip={row.finding}>Bỏ qua</button>}
      {!a.allowed && a.reason && <span className="p2-note" data-p2-finding-act-reason="1">{a.reason}</span>}
    </span>
  );
}

/** Lifecycle mutations shared by the re-audit screen and the finding detail (one IPC per action, then one re-read). */
function useReviewOps(st, ctx, ev, session) {
  const act = useAction();
  const store = useStore();
  const sel = ctx.provider ? (ctx.providers.find((p) => p.id === ctx.provider) || { id: ctx.provider, label: ctx.provider }) : null;
  const key = `mr:audit:${st.ref}`;
  return {
    act, sel, busy: act.busy,
    reaudit: (findings = null) => (sel ? act.run('reaudit', async () => { await unwrap(api.marketResearch.evidenceReaudit(st.ref, { providerId: sel.id, ...(findings ? { findings } : {}) })); store.invalidate(key); }) : act.setError('Chưa chọn Agent Provider ở thanh trên cùng.')),
    skip: (uids) => act.run('skip', async () => { const seen = Object.fromEntries(findingsOf(session).filter((f) => uids.includes(f.uid)).map((f) => [f.uid, f.revision])); let r; try { r = await unwrap(api.marketResearch.skipFindings(st.ref, uids, { seen })); } finally { store.invalidate(...RESEARCH_READS); } if (r.refused.length) throw new Error(`Đã bỏ qua ${r.skipped} phát hiện, ${r.refused.length} phát hiện không ghi được: ${r.refused[0].message}`); return r; }, `Đã bỏ qua ${uids.length} phát hiện trong chu kỳ này. Phát hiện được giữ nguyên.`),
    reopen: (finding) => act.run('reopen', async () => { await unwrap(api.marketResearch.reopenFinding(st.ref, finding)); store.invalidate(...RESEARCH_READS); }, 'Đã mở lại phát hiện.'),
    applied: () => store.invalidate(...RESEARCH_READS),
    reload: ev.reload,
  };
}

/** Re-audit results: statistics, selection, Skip / Apply in a sticky bar; one card per finding with its actions. */
function ReauditScreen({ ctx, sess, open }) {
  const session = sess.data;
  const st = sessionState(session);
  const ev = useEvidenceReview(st.ref, session);
  const ops = useReviewOps(st, ctx, ev, session);
  const { act } = ops;
  const findings = useMemo(() => new Map(findingsOf(session).map((f) => [f.uid, f])), [session]);
  const [picked, setPicked] = useState(null);
  const [result, setResult] = useState(null);
  const rv = ev.review;
  if (!rv) return <><Title crumbs={[{ label: 'Nghiên cứu thị trường', onClick: () => open('main') }, { label: 'Đánh giá lại' }]} /><LoadState state={ev.status === 'error' ? ev : { status: 'loading' }} what="bằng chứng đã lưu" onRetry={ev.reload} testId="reaudit-state" /></>;
  const rows = rv.rows;
  const by = (...states) => rows.filter((r) => states.includes(r.state));
  const pending = by('pending', 'stale', 'failed');
  const proposed = by('proposed');
  const unchanged = by('unchanged');
  const skipped = by('skipped');
  const updated = by('updated');
  const decidable = [...proposed, ...unchanged];
  const running = ev.state && ev.state.running && ev.state.running.kind === 'evidence' ? ev.state.running : null;
  const chosen = picked || new Set(decidable.map((r) => r.finding));
  const chosenRows = decidable.filter((r) => chosen.has(r.finding));
  const applyIds = chosenRows.filter((r) => r.state === 'proposed').map((r) => r.audit.id);
  const canApply = st.reviewable && !!(session.actions && session.actions.can_apply_audit);
  const name = (uid) => (findings.get(uid) || {}).statement || uid;
  const toggle = (k) => { const n = new Set(chosen); if (n.has(k)) n.delete(k); else n.add(k); setPicked(n); };
  const apply = () => act.run('apply', async () => {
    const r = await unwrap(api.marketResearch.applyAudits(st.ref, applyIds));
    setResult(r); setPicked(null);
    // Finding text, revision and the missing-evidence counters come from the session: re-read it.
    ops.applied();
    return r;
  });
  const skipChosen = async () => { await ops.skip(chosenRows.map((r) => r.finding)); setPicked(null); };
  const notApplicable = !canApply ? (st.status === 'rejected' ? 'Báo cáo đã bị từ chối. Mở lại báo cáo trước khi áp dụng.' : st.status === 'approved' ? 'Báo cáo đã duyệt là bản cố định.' : 'Chỉ áp dụng khi báo cáo đang chờ duyệt.') : null;
  const R = rv.results;
  // Nothing for the Owner to apply: the next step is the report itself. Skipping is offered, never required.
  const noChange = !proposed.length && !pending.length;
  const skipAll = noChange && unchanged.length > 0 && chosenRows.length === unchanged.length;

  let primary = null;
  if (running) primary = { label: act.busy === 'stop' ? 'Đang dừng…' : 'Dừng', onClick: () => act.run('stop', async () => { await unwrap(api.marketResearch.stopAudit(st.ref)); ev.reload(); }), disabled: !!act.busy, testId: 'reaudit-stop' };
  else if (pending.length) primary = { label: act.busy === 'reaudit' ? 'Đang khởi động…' : `${pending.some((r) => r.state === 'failed') ? 'Thử lại' : 'Đánh giá lại'} (${pending.length})`, onClick: () => ops.reaudit(pending.map((r) => r.finding)), disabled: !ops.sel || !!act.busy, title: ops.sel ? null : 'Chưa chọn Agent Provider ở thanh trên cùng.', testId: 'reaudit-run' };
  else if (applyIds.length) primary = { label: act.busy === 'apply' ? 'Đang áp dụng…' : `Áp dụng ${applyIds.length} thay đổi`, onClick: apply, disabled: !canApply || !!act.busy, title: notApplicable, testId: 'reaudit-apply' };
  else if (noChange) primary = { label: st.reviewable ? 'Tiếp tục duyệt báo cáo' : 'Về báo cáo', onClick: () => open(st.reviewable ? 'approve' : 'main'), disabled: false, testId: 'reaudit-continue' };

  const Item = ({ r }) => {
    const a = r.audit || {};
    const cur = a.current || { statement: name(r.finding), claim_type: r.claim_type };
    const change = r.state === 'proposed' && a.proposed;
    const selectable = r.state === 'proposed' || r.state === 'unchanged';
    return (
      <div className="p2-proposal" data-p2-proposal={r.finding} data-p2-proposal-state={r.state} data-p2-proposal-verdict={a.verdict || ''}>
        <div className="p2-proposal-head">
          {selectable && <input type="checkbox" checked={chosen.has(r.finding)} onChange={() => toggle(r.finding)} data-p2-proposal-pick={r.finding} aria-label="Chọn" />}
          <b>{a.verdict ? (VERDICT_LABEL[a.verdict] || a.verdict) : REVIEW_STATE[r.state].label}</b>
          <Badge tone={REVIEW_STATE[r.state].tone} testId={`review-${r.state}`}>{REVIEW_STATE[r.state].label}</Badge>
          {change && a.promotion && <Badge tone="warn" testId="promotion">Nâng loại khẳng định · xem kỹ</Badge>}
          <FindingActions row={r} ops={ops} />
        </div>
        <KV items={[
          { label: 'Kết luận hiện tại', value: cur.statement, plain: true, testId: 'current' },
          change ? { label: 'Kết luận đề xuất', value: a.proposed.statement, plain: true, testId: 'proposed' } : null,
          { label: 'Loại khẳng định', value: <><Badge>{(CLAIM_BY[cur.claim_type] || {}).label || cur.claim_type}</Badge>{change && a.proposed.claim_type !== cur.claim_type ? <> → <Badge tone={a.promotion ? 'warn' : 'info'}>{(CLAIM_BY[a.proposed.claim_type] || {}).label || a.proposed.claim_type}</Badge></> : ' · không đổi'}</>, testId: 'claim' },
          a.reasoning ? { label: 'Agent nhận xét', value: a.reasoning, plain: true, testId: 'reasoning' } : null,
          { label: 'Bằng chứng', value: r.refs.join(', ') || null, plain: true, empty: '—', testId: 'refs' },
          (a.remaining_gaps || []).length ? { label: 'Vẫn thiếu dữ liệu', value: <ul className="p2-gaps">{a.remaining_gaps.map((g, i) => <li key={i}>{g}</li>)}</ul>, testId: 'gaps' } : null,
          r.failed_run ? { label: 'Lần chạy lỗi', value: (r.failed_run.error && r.failed_run.error.message) || r.failed_run.status, plain: true, testId: 'failed' } : null,
          r.skip ? { label: 'Đã bỏ qua', value: `${day(r.skip.at)}${r.skip.reason ? ` · ${r.skip.reason}` : ''}`, plain: true, testId: 'skip' } : null,
          a.apply_error ? { label: 'Lần áp dụng trước', value: a.apply_error.message, plain: true } : null,
        ]} />
      </div>
    );
  };
  const Section = ({ title, list, testId }) => (list.length ? <Card title={`${title} · ${list.length}`} testId={testId}><div className="p2-proposals">{list.map((r) => <Item key={r.finding} r={r} />)}</div></Card> : null);

  return (
    <>
      <Title crumbs={[{ label: 'Nghiên cứu thị trường', onClick: () => open('main') }, { label: 'Kết quả đánh giá lại' }]} sub={[`${rv.new_evidence} bằng chứng mới`, `${skipped.length} đã bỏ qua`, `${updated.length} đã cập nhật`]} testId="reaudit" />
      <div className="p2-stickybar" data-p2-stickybar="reaudit">
        <div className="p2-stickybar-stats">
          <span data-p2-rstat="evaluated"><b>{R.evaluated}</b> đã đánh giá</span>
          <span data-p2-rstat="changes" className={R.changes ? 'on' : ''}><b>{R.changes}</b> có đề xuất thay đổi</span>
          <span data-p2-rstat="kept"><b>{R.kept}</b> giữ nguyên</span>
          <span data-p2-rstat="failed" className={R.failed ? 'bad' : ''}><b>{R.failed}</b> thất bại</span>
          {running && <span className="p2-note">Agent đang đánh giá lại {running.items} phát hiện…</span>}
        </div>
        <div className="p2-stickybar-acts">
          <span className="p2-note" data-p2-picked={chosenRows.length}>Đã chọn {chosenRows.length}</span>
          <button type="button" className="p2-btn ghost" disabled={!chosenRows.length || !!act.busy || !!running} onClick={skipChosen} data-p2-sticky-skip={skipAll ? 'all' : '1'}>{act.busy === 'skip' ? 'Đang lưu…' : skipAll ? 'Bỏ qua tất cả' : `Bỏ qua${chosenRows.length ? ` (${chosenRows.length})` : ''}`}</button>
          {applyIds.length > 0 && primary && primary.testId !== 'reaudit-apply' && <button type="button" className="p2-btn ghost" disabled={!canApply || !!act.busy} title={notApplicable} onClick={apply} data-p2-sticky-apply="1">Áp dụng {applyIds.length} thay đổi</button>}
          {primary && <button type="button" className="p2-btn" disabled={primary.disabled} title={primary.title || null} onClick={primary.onClick} data-p2-primary={primary.testId}>{primary.label} →</button>}
        </div>
      </div>
      {noChange && !running && unchanged.length > 0 && <div className="p2-note" data-p2-note="reaudit-skip-optional">Agent không đề xuất thay đổi nào. Bỏ qua là tùy chọn và không làm giảm số phát hiện thiếu bằng chứng.</div>}
      {notApplicable && proposed.length > 0 && <div className="p2-inline-err" data-p2-error="reaudit-apply">{notApplicable}{st.status === 'rejected' && <> <button type="button" className="p2-link" onClick={() => open('main')} data-p2-go="reaudit-reopen">Mở lại báo cáo ›</button></>}</div>}
      {act.error && <div className="p2-inline-err" data-p2-error="reaudit">{act.error}</div>}
      {act.notice && <div className="p2-note" data-p2-notice="reaudit-act">{act.notice}</div>}
      {result && <div className="p2-note" data-p2-notice="reaudit-applied" data-p2-applied={result.applied}>Đã áp dụng {result.applied} thay đổi{result.failed ? ` · ${result.failed} bị máy chủ từ chối` : ''}{result.skipped ? ` · ${result.skipped} không còn hợp lệ` : ''}.{result.results.filter((x) => !x.ok && !x.skipped).map((x) => ` ${name(x.finding)}: ${x.message}`).join('')}</div>}
      {!rows.some((r) => r.audit && r.audit.evidence_run) && !pending.length && <Card><div className="p2-empty" data-p2-reaudit-empty="1">Chưa có kết quả đánh giá lại. Đánh giá lại chỉ chạy khi có bằng chứng mới.</div></Card>}
      <Section title="Có đề xuất thay đổi" list={proposed} testId="reaudit-proposals" />
      <Section title="Chờ đánh giá lại" list={pending} testId="reaudit-pending" />
      <Section title="Giữ nguyên kết luận" list={unchanged} testId="reaudit-unchanged" />
      <Section title="Đã bỏ qua trong chu kỳ này" list={skipped} testId="reaudit-skipped" />
      <Section title="Đã cập nhật kết luận" list={updated} testId="reaudit-updated" />
    </>
  );
}

function Approve({ ctx, sess, open }) {
  const session = sess.data;
  const st = sessionState(session);
  const findings = useMemo(() => findingsOf(session), [session]);
  const scope = approvalScope(findings);
  const act = useAction();
  const store = useStore();
  const [note, setNote] = useState('');
  const approve = () => act.run('approve', async () => {
    await unwrap(api.marketResearch.approve(st.ref, [], null, st.draftHash));
    store.invalidate(...RESEARCH_READS, 'fnd:status:');
    open('main');
  }, 'Đã duyệt báo cáo.');
  const changes = () => act.run('changes', async () => { await unwrap(api.marketResearch.requestChanges(st.ref, note.trim())); store.invalidate(...RESEARCH_READS); open('main'); }, 'Đã gửi yêu cầu chỉnh sửa.');
  const reject = () => act.run('reject', async () => { await unwrap(api.marketResearch.reject(st.ref, note.trim())); store.invalidate(...RESEARCH_READS); open('main'); }, 'Đã từ chối. Phát hiện vẫn được lưu và có thể mở lại.');
  const canApprove = st.reviewable && st.canApprove && st.singleVersion;
  return (
    <>
      <Title crumbs={[{ label: 'Nghiên cứu thị trường', onClick: () => open('main') }, { label: 'Duyệt báo cáo' }]} sub={[st.researchDate ? `Báo cáo ngày ${day(st.researchDate)}` : null, st.draftRevision ? `Bản nháp ${st.draftRevision}` : null, st.label]} testId="approve" />
      <ActionPanel title={`${scope.downstream} phát hiện sẽ được dùng cho định hướng`} text={`${scope.excluded} mục thiếu bằng chứng được lưu riêng. Bạn không cần xác nhận lần lượt từng mục.${!st.reviewable ? ' Báo cáo chưa ở trạng thái chờ duyệt.' : !st.singleVersion ? ' Máy chủ cũ yêu cầu xác nhận từng mục: dùng công cụ đầy đủ.' : ''}`}
        secondary={{ label: 'Quay lại', onClick: () => open('main') }} primary={{ label: act.busy === 'approve' ? 'Đang duyệt…' : 'Duyệt báo cáo', onClick: approve, disabled: !canApprove || !!act.busy, testId: 'approve' }} testId="approve" />
      {act.error && <div className="p2-inline-err" data-p2-error="approve">{act.error}</div>}
      <Card title="Phạm vi sau khi duyệt" testId="approve-scope" link={{ label: `Xem ${scope.total} phát hiện`, onClick: () => open('list', { claim: null }) }}>
        <Table testId="approve-scope" rows={scope.rows} columns={[
          { key: 'label', label: 'Loại', strong: true },
          { key: 'count', label: 'Số lượng', render: (r) => <span data-p2-scope-count={r.key}>{r.count}</span> },
          { key: 'down', label: 'Chuyển sang bước sau', render: (r) => <Badge tone={DOWN[r.downstream][1]}>{DOWN[r.downstream][0]}</Badge> },
          { key: 'use', label: 'Cách sử dụng', render: (r) => <span className="p2-note">{r.use}</span> },
        ]} />
      </Card>
      {st.reviewable && (
        <Advanced label="Yêu cầu chỉnh sửa hoặc từ chối" testId="approve-other">
          <div style={{ display: 'grid', gap: 10 }}>
            <textarea className="p2-textarea" rows={2} placeholder="Lý do (bắt buộc)" value={note} onChange={(e) => setNote(e.target.value)} data-p2-note="approve" />
            <div style={{ display: 'flex', gap: 12 }}>
              <button type="button" className="p2-btn ghost" disabled={!note.trim() || !!act.busy} onClick={changes} data-p2-act="request-changes">Yêu cầu chỉnh sửa</button>
              <button type="button" className="p2-btn ghost" disabled={!note.trim() || !!act.busy} onClick={reject} data-p2-act="reject">Từ chối</button>
            </div>
          </div>
        </Advanced>
      )}
    </>
  );
}

function ResearchHistory({ ctx, open }) {
  const anchor = ctx.cluster.sites[0] && ctx.cluster.sites[0].site_id;
  const h = useResource(anchor != null ? `mr:history:${ctx.cluster.key}` : null, () => unwrap(api.marketResearch.history(anchor)));
  const list = (h.data && (h.data.sessions || h.data.items || (Array.isArray(h.data) ? h.data : []))) || [];
  const snaps = (h.data && h.data.snapshots) || [];
  const rows = list.map((r) => ({ key: r.session_ref, date: r.research_date || r.created_at, status: r.status, findings: r.findings ?? r.finding_count ?? null, attempt: r.attempt }));
  return (
    <>
      <Title crumbs={[{ label: 'Nghiên cứu thị trường', onClick: () => open('main', { ref: null }) }, { label: 'Lịch sử nghiên cứu' }]} sub={[ctx.cluster.name]} testId="history" />
      <LoadState state={h.status === 'ready' ? null : h} what="lịch sử nghiên cứu" onRetry={h.reload} testId="history" />
      {h.data && (
        <Card title="Các phiên nghiên cứu" testId="history">
          <Table testId="history" rows={rows} onRow={(r) => open('main', { ref: r.key })} columns={[
            { key: 'date', label: 'Ngày', strong: true, render: (r) => day(r.date) || '—' },
            { key: 'status', label: 'Trạng thái', render: (r) => <Badge tone={r.status === 'approved' ? 'ok' : r.status === 'rejected' ? 'err' : r.status === 'review' ? 'warn' : ''}>{sessionState({ session: { status: r.status } }).label}</Badge> },
            { key: 'findings', label: 'Phát hiện', render: (r) => (r.findings == null ? '—' : r.findings) },
          ]} empty="Chưa có phiên nào." />
          {snaps.length > 0 && <div className="p2-note" style={{ marginTop: 10 }}>Báo cáo đã duyệt: {snaps.map((s) => `v${s.version}${s.approved_at ? ` (${day(s.approved_at)})` : ''}`).join(' · ')}</div>}
        </Card>
      )}
    </>
  );
}

function NewResearch({ ctx, open }) {
  const { cluster } = ctx;
  const ov = useResource(`mr:ov:${cluster.key}:${ctx.provider || ''}`, () => unwrap(api.marketResearch.overview(null, { providerId: ctx.provider || null, clusterKey: cluster.key })));
  const act = useAction();
  const store = useStore();
  const [notes, setNotes] = useState('');
  const o = ov.data;
  const disc = (o && o.discovery) || {};
  const datasets = (disc.datasets || []).filter((d) => d.selected);
  const snap = o && o.cluster && o.cluster.current_snapshot;
  const openSession = o && o.cluster && o.cluster.open_session;
  const dp = disc.provider;
  const issue = agentRunBlock({ provider: ctx.provider, providers: ctx.providers });
  const why = issue ? issue.text : dp && dp.id === ctx.provider && dp.supported === false ? dp.message : openSession ? 'Cụm đang có một phiên nghiên cứu mở.' : null;
  const start = () => act.run('start', async () => {
    const anchor = o.anchor_site_id ?? (cluster.sites[0] && cluster.sites[0].site_id);
    await unwrap(api.marketResearch.start(anchor, { web: true, skill: true, skillId: (disc.skills && disc.skills.selected && disc.skills.selected.id) || null, market: 'VN', notes, datasetIds: datasets.map((d) => d.id), refresh: !!snap, providerId: ctx.provider || null, industryName: cluster.name }));
    store.invalidate(...RESEARCH_READS);
    open('main');
  }, 'Agent bắt đầu nghiên cứu.');
  const sel = ctx.provider ? (ctx.providers.find((p) => p.id === ctx.provider) || { label: ctx.provider }) : null;
  return (
    <>
      <Title crumbs={[{ label: 'Nghiên cứu thị trường', onClick: () => open('main') }, { label: 'Nghiên cứu mới' }]} sub={[cluster.name, `${cluster.sites.length} website`]} testId="new" />
      <LoadState state={ov.status === 'ready' ? null : ov} what="phạm vi nghiên cứu" onRetry={ov.reload} testId="new" />
      {o && <ActionPanel title="Kiểm tra phạm vi trước khi chạy" text={why || 'Agent nghiên cứu cho cả cụm. Phát hiện thiếu nguồn sẽ được ghi là thiếu bằng chứng, không bịa số.'} tone={why ? 'warn' : ''} secondary={{ label: 'Hủy', onClick: () => open('main') }} primary={{ label: act.busy ? 'Đang bắt đầu…' : snap ? 'Làm mới nghiên cứu' : 'Bắt đầu nghiên cứu', onClick: start, disabled: !!why || !!act.busy, testId: 'research-start' }} testId="new" />}
      {act.error && <div className="p2-inline-err">{act.error}</div>}
      {o && (
        <div className="p2-grid-wide">
          <Card title="Nội dung nghiên cứu" testId="new-scope">
            <KV items={[
              { label: 'Phạm vi', value: `Việt Nam · Tiếng Việt · ${cluster.sites.length} website` },
              { label: 'Ngành', value: cluster.name },
              { label: 'So với', value: snap ? `Báo cáo đã duyệt v${snap.version}` : 'Lần nghiên cứu đầu tiên', plain: true },
              { label: 'Ghi chú cho agent', value: <textarea className="p2-textarea" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Câu hỏi hoặc trọng tâm (không bắt buộc)" data-p2-note="research" />, plain: true },
            ]} />
          </Card>
          <Card title="Nguồn và giới hạn" testId="new-limits">
            <KV items={[
              { label: 'Agent thực hiện', value: sel ? sel.label : null, empty: 'Chưa chọn' },
              { label: 'Nguồn được chọn', value: `Tìm kiếm web${datasets.length ? ` · ${datasets.length} bộ dữ liệu nhập` : ''}` },
              { label: 'Tìm kiếm trả phí', value: 'Không dùng trong lúc nghiên cứu', plain: true },
              { label: 'Chi phí AI', value: 'Theo Agent Provider đang chọn', plain: true },
            ]} />
          </Card>
        </div>
      )}
    </>
  );
}
