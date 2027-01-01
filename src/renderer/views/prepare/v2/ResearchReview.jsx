import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, unwrap, useAction, useStore } from './data';
import { Advanced, Badge, LoadState, day, fmt } from './ui';
import { CLAIM_BY, REVIEW_STATE, VERDICT_LABEL, approvalScope, findingsOf, numberWarnings, qualityFlags, qualityReasons, sessionState, unreadSplit } from './model.mjs';
import { Back, Head, Notice, useKeepScroll } from './industryUi';
import { Claim, Conclusions, Failure, FindingActions, RESEARCH_READS, agentBlock, useEvidenceReview, useReviewOps } from './researchUi';
import { Readable, plainText } from '../../../RichText';
import { keyConclusions, openOpinions, reportChanges, sectionLabel } from './researchModel.mjs';

/**
 * Duyệt báo cáo: one screen. Conclusions and real changes first, then the Agent's proposals that need a decision, and
 * the approval beside them. Proposals never block the approval; every decision is stored on SEO-OPS as before.
 */

export function ReviewScreen({ ctx, sess, open, focus }) {
  const session = sess.data;
  const st = sessionState(session);
  const target = useRef(null);
  const toDecisions = () => { if (target.current) target.current.scrollIntoView({ block: 'start' }); };
  // A link that names the proposals (Nguồn dữ liệu, a finding) lands on them, not on the top of the approval.
  useEffect(() => { if (focus !== 'approve') toDecisions(); }, [focus]);
  return (
    <Approve ctx={ctx} session={session} st={st} open={open} jump={<DecisionLink st={st} session={session} onClick={toDecisions} />} side={<><OpenOpinions st={st} session={session} open={open} /><SelfReview ctx={ctx} session={session} st={st} open={open} /><Warnings session={session} open={open} /></>}>
      <div ref={target}><Decisions ctx={ctx} session={session} st={st} open={open} /></div>
    </Approve>
  );
}

/** The approval itself: it reads only the report on screen, so a tool or Agent problem never delays it. */
function Approve({ ctx, session, st, open, jump, side, children }) {
  const host = useKeepScroll(`${ctx.cluster.key}:rs-approve`);
  const findings = useMemo(() => findingsOf(session), [session]);
  const keys = useMemo(() => keyConclusions(findings, 5), [findings]);
  const scope = approvalScope(findings);
  const act = useAction();
  const store = useStore();
  const [note, setNote] = useState('');
  const leave = (flash) => { store.invalidate(...RESEARCH_READS); open('main', { flash }); };
  const approve = () => act.run('approve', async () => {
    await unwrap(api.marketResearch.approve(st.ref, [], null, st.draftHash));
    store.invalidate('fnd:status:');
    leave(`Đã duyệt báo cáo. ${scope.downstream} phát hiện được dùng cho định hướng website.`);
  });
  const changes = () => act.run('changes', async () => { await unwrap(api.marketResearch.requestChanges(st.ref, note.trim())); leave('Đã gửi yêu cầu chỉnh sửa.'); });
  const reject = () => act.run('reject', async () => { await unwrap(api.marketResearch.reject(st.ref, note.trim())); leave('Đã từ chối báo cáo. Phát hiện vẫn được lưu và có thể mở lại.'); });
  const canApprove = st.reviewable && st.canApprove && st.singleVersion;
  const closed = st.status === 'approved' ? 'Báo cáo đã duyệt là bản cố định.' : st.status === 'rejected' ? 'Báo cáo đã bị từ chối. Mở lại báo cáo ở Tổng quan để tiếp tục.' : !st.reviewable ? 'Báo cáo chưa ở trạng thái chờ duyệt.' : st.editing ? 'Bản sửa chưa có thay đổi nào so với báo cáo đang dùng nên chưa cần duyệt.' : !st.singleVersion ? 'Máy chủ này yêu cầu xác nhận từng mục. Dùng công cụ nghiên cứu đầy đủ trong Lịch sử.' : null;
  return (
    <div className="ik-sheet" ref={host} data-rs-screen="review">
      <Back onClick={() => open('main')} />
      <Head title={st.editing ? 'Bản sửa đang mở' : 'Duyệt báo cáo'} testId="approve" meta={[<span key="s" className={`ik-state ${st.status === 'approved' ? 'ok' : ''}`}>{st.label}</span>, st.researchDate ? `Nghiên cứu ngày ${day(st.researchDate)}` : null, `${fmt(scope.total)} phát hiện`, jump]}
        text={st.editing ? null : 'Duyệt cả báo cáo một lần. Bạn không cần xác nhận từng phát hiện.'}
        actions={<><button type="button" className="p2-link" onClick={() => open('list', { claim: null, from: 'approve' })} data-p2-go="approve-findings">Xem {fmt(scope.total)} phát hiện</button>{!closed && <button type="button" className="p2-btn" onClick={approve} disabled={!canApprove || !!act.busy} data-p2-primary="approve">{act.busy === 'approve' ? 'Đang duyệt…' : 'Duyệt báo cáo'}</button>}</>} />
      {closed && <Notice testId="approve-closed" title={closed} />}
      <Failure act={act} testId="approve" />
      <div className="ik-cols">
        <div className="rs-main">
          <section><h3>Kết luận quan trọng nhất</h3><Conclusions items={keys} onOpen={(f) => open('list', { uid: f.uid, from: 'approve' })} clamp={2} /></section>
          <Changes session={session} open={open} />
          {children}
        </div>
        <aside className="ik-side rs-approve">
          <section data-p2-action="approve">
            <h3>Sau khi duyệt</h3>
            <p><b>{scope.downstream} phát hiện</b> được dùng cho định hướng website, chiến lược chủ đề và kế hoạch nội dung.</p>
            <ul className="rs-scope-rows">{scope.rows.map((r) => <li key={r.key}><Claim type={r.key} full /><b data-p2-scope-count={r.key}>{r.count}</b><span>{r.downstream === 'yes' ? 'Được dùng' : r.downstream === 'conditional' ? 'Dùng kèm nhãn giả định' : 'Chỉ lưu để theo dõi'}</span></li>)}</ul>
          </section>
          {side}
          {st.reviewable && (
            <Advanced label={st.editing ? 'Yêu cầu Agent chỉnh sửa' : 'Yêu cầu chỉnh sửa hoặc từ chối'} testId="approve-other">
              <div className="rs-reject">
                <label htmlFor="rs-reason">Lý do (bắt buộc)</label>
                <textarea id="rs-reason" className="p2-textarea" rows={3} value={note} onChange={(e) => setNote(e.target.value)} data-p2-note="approve" />
                <div>
                  <button type="button" className="p2-btn ghost" disabled={!note.trim() || !!act.busy} onClick={changes} data-p2-act="request-changes">Yêu cầu chỉnh sửa</button>
                  {!st.editing && <button type="button" className="p2-btn ghost" disabled={!note.trim() || !!act.busy} onClick={reject} data-p2-act="reject">Từ chối</button>}
                </div>
              </div>
            </Advanced>
          )}
        </aside>
      </div>
    </div>
  );
}

/** How many proposals wait further down; one click goes there. */
function DecisionLink({ st, session, onClick }) {
  const { quality } = useEvidenceReview(st.ref, session);
  const n = quality ? quality.counts.exception : 0;
  return n > 0 ? <button type="button" className="p2-link" onClick={onClick} data-p2-action="research-exceptions" data-rs-value={n}>{n} đề xuất cần bạn quyết định</button> : null;
}

/** Real changes against the report in use: wording and claim type. Small ones are only counted. */
function Changes({ session, open }) {
  const c = useMemo(() => reportChanges(session.comparison), [session]);
  if (!c) return null;
  const parts = [c.changed.length ? `${c.changed.length} sửa` : null, c.added.length ? `${c.added.length} thêm` : null, c.removed.length ? `${c.removed.length} bỏ` : null].filter(Boolean);
  return (
    <section className="ik-part" data-rs-changes={c.total}>
      <h3>Thay đổi so với báo cáo đang dùng</h3>
      <p className="ik-quiet">{c.total ? parts.join(', ') : 'Không có kết luận nào thay đổi'}{c.minor ? `; ${c.minor} phát hiện chỉ đổi độ tin cậy hoặc số liệu kèm theo` : ''}.</p>
      <ChangeList title="Kết luận được sửa" items={c.changed} open={open} />
      <ChangeList title="Phát hiện mới" items={c.added} open={open} />
      <ChangeList title="Không còn trong báo cáo mới" items={c.removed} />
    </section>
  );
}

function ChangeList({ title, items, open = null }) {
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  return (
    <details className="ik-area" open={title === 'Kết luận được sửa' || undefined}>
      <summary><b>{title}</b><span>{items.length}</span></summary>
      {(all ? items : items.slice(0, 3)).map((x) => (
        <div key={x.uid} className="ik-change rs-change" data-rs-change={x.uid}>
          <div>
            <span className="ik-quiet">{sectionLabel(x.section)}{x.from && x.from.claim !== x.to.claim ? `, ${(CLAIM_BY[x.from.claim] || {}).label} → ${(CLAIM_BY[x.to.claim] || {}).label}` : ''}</span>
            {x.from && x.from.statement !== x.to.statement
              ? <div className="rs-compare"><div><em>Báo cáo đang dùng</em><Text all={all} long>{x.from.statement}</Text></div><div><em>Báo cáo mới</em><Text all={all} long>{x.to.statement}</Text></div></div>
              : <Text all={all}>{x.from ? x.to.statement : x.statement}</Text>}
            {open && <button type="button" className="p2-link" onClick={() => open('list', { uid: x.uid, from: 'approve' })}>Xem bằng chứng</button>}
          </div>
        </div>
      ))}
      {items.length > 3 && <button type="button" className="p2-link" onClick={() => setAll(!all)}>{all ? 'Thu gọn' : `Xem đủ ${items.length} mục`}</button>}
    </details>
  );
}

/** Opinions nobody settled yet: named before the approval, never in its way. */
function OpenOpinions({ st, session, open }) {
  const ev = useEvidenceReview(st.reviewable ? st.ref : null, session);
  const n = useMemo(() => openOpinions(findingsOf(session), session, ev.state), [session, ev.state]);
  if (!st.reviewable || !n.total) return null;
  const list = (opinion) => open('list', { opinion, from: 'approve' });
  return (
    <section data-p2-action="research-open-opinions" data-rs-value={n.total}><h3>Ý kiến chưa xử lý</h3>
      <p>{n.total} phát hiện đang có ý kiến chưa xử lý. Chỉ là cảnh báo, không chặn duyệt. Nếu duyệt ngay, báo cáo dùng nội dung hiện tại và các ý kiến vẫn được giữ.</p>
      <p className="rs-counts">{n.objected > 0 && <button type="button" className="p2-link" onClick={() => list('objected')} data-rs-act="open-objected">{n.objected} phản biện chưa xác minh</button>}{n.result > 0 && <button type="button" className="p2-link" onClick={() => list('result')} data-rs-act="open-result">{n.result} kết quả chờ bạn chọn</button>}</p>
    </section>
  );
}

function Warnings({ session, open }) {
  const n = numberWarnings(session).size;
  if (!n) return null;
  return <section data-p2-action="research-number-warnings"><h3>Số liệu cần kiểm tra</h3><p>{n} phát hiện có số chưa thấy trong nguồn đã dẫn. Chỉ là cảnh báo, không chặn duyệt.</p><button type="button" className="p2-link" onClick={() => open('list', { numbers: true, from: 'approve' })} data-p2-secondary="number-warnings">Xem {n} phát hiện</button></section>;
}

/** Optional: the Agent re-reads the wording of the report. Never required for the approval. */
function SelfReview({ ctx, session, st, open }) {
  const act = useAction();
  const store = useStore();
  const ev = useEvidenceReview(st.ref, session);
  // How the last self-review ended when it did not finish (quota, unverified CLI, no connection): it runs in the
  // background, so without this the button would only come back.
  const [ended, setEnded] = useState(null);
  useEffect(() => api.onEvent((e) => { if (e.type === 'marketResearch.audit' && e.kind === 'quality' && e.sessionRef === st.ref) setEnded(e.status === 'completed' ? null : { status: e.status, detail: e.detail }); }), [st.ref]);
  const q = ev.quality;
  if (!q || !st.reviewable) return null;
  const c = q.counts;
  const running = ev.state && ev.state.running && ev.state.running.kind === 'quality' ? ev.state.running : null;
  if (!running && !c.unread && !c.read && !ev.summaryStale && !ended && !act.error) return null;
  const block = running ? null : agentBlock(ctx, ev.state);
  const unread = unreadSplit(q);
  const run = () => act.run('quality', async () => { const r = await unwrap(api.marketResearch.qualityRevise(st.ref, { providerId: ctx.provider || null })); store.invalidate(`mr:audit:${st.ref}`); return r; });
  const stop = () => act.run('stop', async () => { await unwrap(api.marketResearch.stopAudit(st.ref)); ev.reload(); });
  const stale = !c.unread && ev.summaryStale;
  const counts = c.read > 0 ? [['auto', 'Agent đã xử lý'], ['decided', 'bạn đã quyết định'], ['exception', 'cần bạn quyết định'], ['missing', 'thiếu bằng chứng'], ['agent_todo', 'chưa đọc lại']].filter(([k]) => c[k] > 0) : [];
  return (
    <section data-p2-action={running ? 'research-quality-running' : stale ? 'research-summary-stale' : c.unread ? 'research-quality' : 'research-quality-done'}>
      <h3>{running ? `Agent đang đọc lại ${running.done || 0}/${running.items} phát hiện` : stale ? 'Tóm tắt cần viết lại' : c.unread ? 'Agent tự rà soát (tùy chọn)' : 'Agent đã rà soát'}</h3>
      <p>{running ? 'Chỉ dùng bằng chứng đã có, lưu theo từng nhóm.' : stale ? 'Tóm tắt cũ đã ẩn vì phát hiện đã sửa. Không chặn duyệt.' : !c.unread ? `Đã đọc ${c.read}/${c.total} phát hiện.` : `${c.unread} phát hiện chưa được đọc lại${unread.text ? `: ${unread.text}` : ''}. Agent tự thu hẹp câu chữ quá mức. Có thể duyệt mà không cần chạy.`}</p>
      {counts.length > 0 && <p className="rs-counts">{counts.map(([k, label]) => <button key={k} type="button" className="p2-link" onClick={() => open('list', { bucket: k, claim: null, from: 'approve' })} data-rs-quality={k} data-rs-value={c[k]}>{c[k]} {label}</button>)}</p>}
      {running ? <button type="button" className="p2-btn ghost" onClick={stop} disabled={!!act.busy} data-p2-secondary="quality-stop">{act.busy === 'stop' ? 'Đang dừng…' : 'Dừng'}</button>
        : (c.unread > 0 || stale) && <button type="button" className="p2-btn ghost" onClick={run} disabled={!!block || !!act.busy} title={block ? block.text : null} data-p2-primary={stale ? 'summary-sync' : 'quality-run'}>{act.busy === 'quality' ? 'Đang khởi động…' : stale ? 'Cập nhật tóm tắt' : c.read ? 'Để Agent đọc tiếp' : 'Để Agent rà soát'}</button>}
      {block && (c.unread > 0 || stale) && <p className="ik-quiet" role="status" data-p2-blocked={block.code}>{block.text}</p>}
      {!running && ended && <p className={ended.status === 'cancelled' ? 'ik-quiet' : 'p2-inline-err'} data-p2-error="quality-run">Lượt rà soát chưa xong: {ended.detail || ended.status}</p>}
      {act.error && <p className="p2-inline-err" data-p2-error="quality">{act.error}</p>}
    </section>
  );
}

// ───────────── Cần bạn quyết định ─────────────

const claimName = (k) => (CLAIM_BY[k] || {}).label || k;

/** One proposal: what the report says now, what the Agent proposes, why. Evidence ids and gaps only on demand. */
/** A finding's text: whole and formatted, or its first lines. */
const Text = ({ all, long = false, children }) => (all ? <Readable text={children} /> : <p className={`rs-text${long ? ' rs-long' : ''}`}>{plainText(children)}</p>);

function Proposal({ head, now, next, nowClaim, nextClaim, why, more = [], pick = null, attrs = {}, children }) {
  const details = more.filter((x) => x && x[1]);
  return (
    <div className="rs-proposal" {...attrs}>
      <div className="rs-proposal-head">{pick}<b>{head}</b>{children}</div>
      <div className="rs-compare">
        <div data-p2-kv="current"><em>Hiện tại{nowClaim ? `, ${claimName(nowClaim).toLowerCase()}` : ''}</em><Readable text={now} /></div>
        {next && <div data-p2-kv="proposed"><em>Đề xuất{nextClaim ? `, ${claimName(nextClaim).toLowerCase()}` : ''}</em><Readable text={next} /></div>}
      </div>
      {why && <div className="ik-quiet" data-p2-kv="reasoning"><Readable text={`Lý do: ${why}`} /></div>}
      {details.length > 0 && <details className="p2-advanced"><summary>Xem thêm</summary><ul className="rs-more">{details.map(([k, v]) => <li key={k}>{k}: {v}</li>)}</ul></details>}
    </div>
  );
}

function Decisions({ ctx, session, st, open }) {
  const ev = useEvidenceReview(st.ref, session);
  const ops = useReviewOps(st, ctx, ev, session);
  const rv = ev.review;
  const running = ev.state && ev.state.running && ev.state.running.kind === 'evidence' ? ev.state.running : null;
  if (!rv || !ev.quality) return <section className="ik-part"><h3>Cần bạn quyết định</h3><LoadState state={ev.status === 'error' ? ev : { status: 'loading' }} what="đề xuất của Agent" onRetry={ev.reload} testId="reaudit-state" /></section>;
  const by = (...states) => rv.rows.filter((r) => states.includes(r.state));
  const pending = by('pending', 'stale', 'failed');
  const proposed = by('proposed');
  const quality = ev.quality.rows.filter((r) => r.bucket === 'exception' && r.source === 'quality');
  const n = proposed.length + quality.length;
  const { act } = ops;
  const failed = pending.some((r) => r.state === 'failed');
  return (
    <section className="ik-part" data-rs-decisions={n}>
      <h3>Cần bạn quyết định{n ? ` (${n})` : ''}</h3>
      <p className="ik-quiet">{n ? 'Agent không tự làm các thay đổi này. Chưa quyết định vẫn duyệt được báo cáo; phát hiện giữ như hiện tại.' : 'Không có đề xuất nào đang chờ. Bạn có thể duyệt báo cáo.'}</p>
      {running && <Notice testId="reaudit-running" title={`Agent đang đánh giá lại ${running.items} phát hiện`} text="Chỉ dùng bằng chứng đã lưu."><button type="button" className="p2-btn ghost" disabled={!!act.busy} onClick={() => act.run('stop', async () => { await unwrap(api.marketResearch.stopAudit(st.ref)); ev.reload(); })} data-p2-primary="reaudit-stop">{act.busy === 'stop' ? 'Đang dừng…' : 'Dừng'}</button></Notice>}
      {!running && pending.length > 0 && <Notice tone="warn" testId="reaudit-pending" title={`${pending.length} phát hiện có bằng chứng mới`} text={`${failed ? 'Lần đánh giá trước chưa xong. ' : ''}Agent đánh giá lại trong một lượt, không tốn lượt tìm kiếm.`}><button type="button" className="p2-btn ghost" onClick={() => ops.reaudit(pending.map((r) => r.finding))} disabled={!ops.sel || !!act.busy} title={ops.sel ? null : 'Chưa chọn Agent Provider ở thanh trên cùng.'} data-p2-primary="reaudit-run">{act.busy === 'reaudit' ? 'Đang khởi động…' : `${failed ? 'Thử lại' : 'Đánh giá lại'} (${pending.length})`}</button></Notice>}
      <Failure act={act} testId="reaudit" />
      {act.notice && <p className="ik-quiet" data-p2-notice="reaudit-act">{act.notice}</p>}
      <EvidenceProposals rows={proposed} st={st} session={session} ops={ops} running={!!running} open={open} />
      <QualityProposals rows={quality} st={st} busy={!!(ev.state && ev.state.running)} open={open} />
      <Settled title="Chờ đánh giá lại" rows={pending} ops={ops} session={session} testId="reaudit-waiting" />
      <Settled title="Agent giữ nguyên kết luận" rows={by('unchanged')} ops={ops} session={session} testId="reaudit-unchanged" skipAll />
      <Settled title="Đã bỏ qua" rows={by('skipped')} ops={ops} session={session} testId="reaudit-skipped" />
      <Settled title="Đã cập nhật" rows={by('updated')} ops={ops} session={session} testId="reaudit-updated" />
    </section>
  );
}

const useNames = (session) => useMemo(() => new Map(findingsOf(session).map((f) => [f.uid, f.statement])), [session]);
const flip = (set, k) => { const n = new Set(set); if (n.has(k)) n.delete(k); else n.add(k); return n; };
const Pick = ({ on, onChange, ...rest }) => <input type="checkbox" checked={on} onChange={onChange} aria-label="Chọn đề xuất này" {...rest} />;

/** Proposals from new evidence: apply or skip, together or one by one. */
function EvidenceProposals({ rows, st, session, ops, running, open }) {
  const names = useNames(session);
  const [out, setOut] = useState(() => new Set());
  const [result, setResult] = useState(null);
  const { act } = ops;
  const chosen = rows.filter((r) => !out.has(r.finding));
  const canApply = st.reviewable && !!(session.actions && session.actions.can_apply_audit);
  const notApplicable = canApply ? null : st.status === 'rejected' ? 'Báo cáo đã bị từ chối. Mở lại báo cáo trước khi áp dụng.' : st.status === 'approved' ? 'Báo cáo đã duyệt là bản cố định.' : 'Chỉ áp dụng khi báo cáo đang chờ duyệt.';
  const apply = () => act.run('apply', async () => {
    const r = await unwrap(api.marketResearch.applyAudits(st.ref, chosen.map((x) => x.audit.id)));
    setResult(r); setOut(new Set());
    // Finding text, revision and the missing-evidence counters come from the session: re-read it.
    ops.applied();
    return r;
  });
  const skip = async () => { await ops.skip(chosen.map((r) => r.finding)); setOut(new Set()); };
  return (
    <>
      {result && <p className="ik-quiet" data-p2-notice="reaudit-applied" data-p2-applied={result.applied}>Đã áp dụng {result.applied} thay đổi{result.failed ? `, ${result.failed} bị máy chủ từ chối` : ''}{result.skipped ? `, ${result.skipped} không còn hợp lệ` : ''}.{result.results.filter((x) => !x.ok && !x.skipped).map((x) => ` ${names.get(x.finding) || x.finding}: ${x.message}`).join('')}</p>}
      {rows.length > 0 && (
        <div data-p2-card="reaudit-proposals">
          <div className="rs-bulk" data-p2-stickybar="reaudit"><b>Từ bằng chứng mới</b><span data-p2-picked={chosen.length}>Đang chọn {chosen.length}/{rows.length}</span>
            <button type="button" className="p2-btn ghost" disabled={!chosen.length || !!act.busy || running} onClick={skip} data-p2-sticky-skip="1">{act.busy === 'skip' ? 'Đang lưu…' : `Bỏ qua ${chosen.length} đề xuất`}</button>
            <button type="button" className="p2-btn" disabled={!canApply || !chosen.length || !!act.busy || running} title={notApplicable} onClick={apply} data-p2-primary="reaudit-apply">{act.busy === 'apply' ? 'Đang áp dụng…' : `Áp dụng ${chosen.length} thay đổi`}</button></div>
          {notApplicable && <p className="p2-inline-err" data-p2-error="reaudit-apply">{notApplicable}</p>}
          {rows.map((r) => {
            const a = r.audit; const cur = a.current || { statement: names.get(r.finding), claim_type: r.claim_type };
            return (
              <Proposal key={r.finding} attrs={{ 'data-p2-proposal': r.finding, 'data-p2-proposal-state': r.state, 'data-p2-proposal-verdict': a.verdict || '' }}
                pick={<Pick on={!out.has(r.finding)} onChange={() => setOut(flip(out, r.finding))} data-p2-proposal-pick={r.finding} />} head={VERDICT_LABEL[a.verdict] || a.verdict}
                now={cur.statement} nowClaim={cur.claim_type} next={a.proposed ? a.proposed.statement : a.verdict === 'withdrawn' ? 'Rút khỏi báo cáo, vẫn giữ trong lịch sử' : null} nextClaim={a.proposed && a.proposed.claim_type} why={a.reasoning}
                more={[['Vẫn thiếu', (a.remaining_gaps || []).join('; ')], ['Bằng chứng', r.refs.join(', ')], ['Lần áp dụng trước', a.apply_error && a.apply_error.message]]}>
                {a.promotion && <Badge tone="warn" testId="promotion">Nâng mức khẳng định, xem kỹ</Badge>}
                <button type="button" className="p2-link" onClick={() => open('list', { uid: r.finding, from: 'approve' })}>Xem bằng chứng</button>
                <FindingActions row={r} ops={ops} />
              </Proposal>
            );
          })}
        </div>
      )}
    </>
  );
}

/** Proposals from the self-review the Agent may not apply alone: apply or keep, remembered for this revision. */
function QualityProposals({ rows, st, busy: running, open }) {
  const act = useAction();
  const store = useStore();
  const [out, setOut] = useState(() => new Set());
  const chosen = rows.filter((r) => !out.has(r.finding));
  const changes = chosen.filter((r) => ['revised', 'withdrawn'].includes(r.audit.verdict));
  const busy = !!act.busy || running || !st.reviewable;
  const decide = (action, list) => act.run(action, async () => {
    const r = await unwrap(api.marketResearch.qualityResolve(st.ref, list.map((x) => x.audit.id), action));
    setOut(new Set());
    store.invalidate(...RESEARCH_READS);
    if (r.failed) throw new Error(`${r.done} mục đã lưu, ${r.failed} mục không áp dụng được: ${r.results.filter((x) => !x.ok).map((x) => x.message).slice(0, 2).join('; ')}`);
    return r;
  }, action === 'apply' ? `Đã áp dụng ${list.length} đề xuất.` : `Đã giữ nguyên ${list.length} phát hiện. Hệ thống sẽ không hỏi lại phiên bản này.`);
  return (
    <>
      <Failure act={act} testId="exceptions" />
      {act.notice && <p className="ik-quiet" data-p2-notice="exceptions">{act.notice}</p>}
      {rows.length > 0 && (
        <div data-p2-action="exceptions">
          <div className="rs-bulk"><b>Từ lượt tự rà soát</b><span>Đang chọn {chosen.length}/{rows.length}</span>
            <button type="button" className="p2-btn ghost" disabled={busy || !chosen.length} onClick={() => decide('keep', chosen)} data-p2-secondary="exceptions-keep">{act.busy === 'keep' ? 'Đang lưu…' : `Giữ nguyên ${chosen.length} mục`}</button>
            <button type="button" className="p2-btn" disabled={busy || !changes.length} onClick={() => decide('apply', changes)} data-p2-primary="exceptions-apply">{act.busy === 'apply' ? 'Đang áp dụng…' : `Áp dụng ${changes.length} đề xuất`}</button></div>
          {rows.map((r) => {
            const a = r.audit; const gone = a.verdict === 'withdrawn';
            return (
              <Proposal key={r.finding} attrs={{ 'data-p2-card': `exception-${r.finding}` }} pick={<Pick on={!out.has(r.finding)} onChange={() => setOut(flip(out, r.finding))} data-p2-exc-pick={r.finding} />} head={qualityReasons(r.reasons).join(', ')}
                now={r.statement} next={gone ? 'Rút khỏi báo cáo, vẫn giữ trong lịch sử' : a.revised ? a.revised.statement : 'Agent không có đề xuất thay đổi'} nextClaim={!gone && a.revised ? a.revised.claim_type : null} why={a.reasoning} more={[['Dấu hiệu', qualityFlags(r.flags).join('; ')]]}>
                <button type="button" className="p2-link" onClick={() => open('list', { uid: r.finding, from: 'approve' })}>Xem bằng chứng</button>
                <span className="p2-finding-acts"><button type="button" className="p2-btn ghost p2-btn-sm" disabled={busy} onClick={() => decide('keep', [r])}>Giữ nguyên</button>{['revised', 'withdrawn'].includes(a.verdict) && <button type="button" className="p2-btn ghost p2-btn-sm" disabled={busy} onClick={() => decide('apply', [r])}>Áp dụng</button>}</span>
              </Proposal>
            );
          })}
        </div>
      )}
    </>
  );
}

/** Findings that need no decision now, closed by default; the actions they allow stay (Bỏ qua, Mở lại, Đánh giá lại). */
function Settled({ title, rows, ops, session, testId, skipAll = false }) {
  const names = useNames(session);
  if (!rows.length) return null;
  const able = rows.filter((r) => r.can_skip);
  return (
    <details className="ik-area" data-p2-card={testId}>
      <summary><b>{title}</b><span>{rows.length}</span></summary>
      {skipAll && able.length > 0 && <p className="ik-quiet rs-optional" data-p2-note="reaudit-skip-optional">Không có gì để áp dụng. Bỏ qua là tùy chọn. <button type="button" className="p2-link" disabled={!!ops.busy} onClick={() => ops.skip(able.map((r) => r.finding))} data-p2-sticky-skip="all">Bỏ qua tất cả</button></p>}
      {rows.map((r) => {
        const a = r.audit || {};
        return (
          <div key={r.finding} className="ik-change rs-change" data-p2-proposal={r.finding} data-p2-proposal-state={r.state} data-p2-proposal-verdict={a.verdict || ''}>
            <div>
              <Badge tone={REVIEW_STATE[r.state].tone} testId={`review-${r.state}`}>{REVIEW_STATE[r.state].label}</Badge>
              <p>{names.get(r.finding) || r.finding}</p>
              {a.reasoning && <div className="ik-quiet" data-p2-kv="reasoning"><Readable text={`Agent nhận xét: ${a.reasoning}`} /></div>}
              {(a.remaining_gaps || []).length > 0 && <p className="ik-quiet" data-p2-kv="gaps">Vẫn thiếu: {a.remaining_gaps.join('; ')}</p>}
              {r.failed_run && <p className="p2-inline-err" data-p2-kv="failed">{(r.failed_run.error && r.failed_run.error.message) || r.failed_run.status}</p>}
              {r.skip && <p className="ik-quiet" data-p2-kv="skip">Bỏ qua ngày {day(r.skip.at)}{r.skip.reason ? `. ${r.skip.reason}` : ''}</p>}
              <FindingActions row={r} ops={ops} />
            </div>
          </div>
        );
      })}
    </details>
  );
}
