import React, { useEffect, useMemo, useState } from 'react';
import { api, unwrap, useAction, useResource, useStore } from './data';
import { Badge } from './ui';
import { CLAIM_BY, REVIEW_STATE, agentRunBlock, findingsOf, reportQuality, researchReview, reviewByFinding } from './model.mjs';
import { Notice } from './industryUi';
import { Readable, plainText } from '../../../RichText';
import { keptInDraft, opinionsShared, runView, sectionLabel, withOpinions } from './researchModel.mjs';

/** Shared pieces of Nghiên cứu thị trường: reads that follow the app's events, decisions, and small display parts. */

/** What a research decision changes: the session, the cluster's research state and the direction review hints. */
export const RESEARCH_READS = ['mr:', 'ws:research', 'ind:summary:'];

export const anchorOf = (cluster) => (cluster.sites[0] ? cluster.sites[0].site_id : null);

/**
 * Quick Audit → re-audit lifecycle of the session on screen: local audit state (one cached read, refreshed by the
 * app's own audit / Quick Audit events) + the shared rule. Same rule as the main-process enforcement.
 */
export function useEvidenceReview(ref, session) {
  const store = useStore();
  const key = ref ? `mr:audit:${ref}` : null;
  const res = useResource(key, () => unwrap(api.marketResearch.auditState(ref)));
  const shared = opinionsShared(session);
  useEffect(() => api.onEvent((ev) => {
    if (!key || ev.sessionRef !== ref) return;
    if (ev.type === 'marketResearch.audit' || ev.type === 'marketResearch.serpAudit' || ev.type === 'marketResearch.tools') store.invalidate(key);
    // The self-review writes its own corrections: the report itself changed, not only the audit state.
    // A verification of an opinion kept on SEO-OPS is stored there too.
    if (ev.type === 'marketResearch.audit' && (ev.kind === 'quality' || shared)) store.invalidate(...RESEARCH_READS);
  }), [key, ref, store, shared]);
  const state = useMemo(() => withOpinions(session, res.data), [session, res.data]);
  const review = useMemo(() => researchReview(session, res.data), [session, res.data]);
  const quality = useMemo(() => reportQuality(session, res.data, review), [session, res.data, review]);
  return { ...res, state, review, quality, summaryStale: !!(quality && quality.summary && quality.summary.needed), byFinding: useMemo(() => reviewByFinding(review), [review]) };
}

/** The research run of a session on this computer: its last state, then every step the app reports. */
export function useRun(ref) {
  const res = useResource(ref ? `mr:run:${ref}` : null, () => unwrap(api.marketResearch.runState(ref)));
  const [live, setLive] = useState(null);
  useEffect(() => api.onEvent((ev) => { if (ev.type === 'marketResearch.progress' && ev.sessionRef === ref && ev.run) setLive({ ref, run: { ...ev.run, running: ev.step !== null } }); }), [ref]);
  return useMemo(() => runView(live && live.ref === ref ? live.run : res.data), [live, ref, res.data]);
}

/** Lifecycle mutations shared by the approval screen and the finding panel (one IPC per action, then one re-read). */
export function useReviewOps(st, ctx, ev, session) {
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

export const agentBlock = (ctx, state = null) => agentRunBlock({ provider: ctx.provider, providers: ctx.providers, state });

/** Claim type: a coloured mark and its name, never the colour alone. */
export function Claim({ type, full = false }) {
  const c = CLAIM_BY[type];
  return <span className="rs-claim" data-rs-type={type}><i style={{ background: c ? c.color : 'var(--p2-line)' }} />{c ? (full ? c.label : c.short) : type}</span>;
}

/** Changes a badge of the review only where the Owner can still act on it. */
export function ReviewBadge({ row }) {
  const r = row && REVIEW_STATE[row.state];
  return r ? <Badge tone={r.tone} testId={`review-${row.state}`}>{r.label}</Badge> : null;
}

/** Per-finding actions, side by side: Audit / Audit lại / Thử lại / Mở lại (label from history) and Bỏ qua. */
export function FindingActions({ row, ops, testId, skipOnly = false }) {
  if (!row) return null;
  const a = row.action;
  const busy = !!ops.busy;
  return (
    <span className="p2-finding-acts" data-p2-finding-acts={testId || row.finding}>
      {!skipOnly && <button type="button" className="p2-btn ghost p2-btn-sm" disabled={!a.allowed || busy} title={a.allowed ? null : a.reason} onClick={() => (a.kind === 'reopen' ? ops.reopen(row.finding) : ops.reaudit([row.finding]))} data-p2-finding-act={a.kind} data-p2-finding-act-label={a.label} data-p2-finding-act-allowed={a.allowed ? '1' : '0'}>{{ Audit: 'Đánh giá', 'Audit lại': 'Đánh giá lại' }[a.label] || a.label}</button>}
      {row.can_skip && <button type="button" className="p2-btn ghost p2-btn-sm" disabled={busy} onClick={() => ops.skip([row.finding])} data-p2-finding-skip={row.finding}>Bỏ qua</button>}
      {testId === 'detail' && !skipOnly && !a.allowed && a.reason && <span className="p2-note" data-p2-finding-act-reason="1">{a.reason}</span>}
    </span>
  );
}

/** The conclusions to read first; each opens its finding. */
export function Conclusions({ items, onOpen, clamp = 3 }) {
  if (!items.length) return <div className="ik-quiet">Báo cáo chưa có kết luận nào có căn cứ.</div>;
  return (
    <ol className="rs-keys" data-rs-keys={items.length}>
      {items.map((f) => (
        <li key={f.uid}><button type="button" onClick={() => onOpen(f)} data-rs-key={f.uid}>
          <span className="rs-text" style={{ WebkitLineClamp: clamp }}>{plainText(f.statement)}</span>
          <span className="rs-key-meta"><Claim type={f.claim} /><em>{sectionLabel(f.section)}</em></span>
        </button></li>
      ))}
    </ol>
  );
}

const span = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s} giây` : `${Math.floor(s / 60)} phút ${s % 60} giây`; };
export function Elapsed({ since }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  const t = Date.parse(since || '');
  return Number.isNaN(t) ? null : <span data-rs-elapsed="1">{span(Date.now() - t)}</span>;
}

/**
 * A revision that is open but does not change the report yet: nothing to approve. It stays open until the user closes
 * it here; what was written in it is named first.
 */
export function EditingNotice({ session, st, ev, open }) {
  const act = useAction();
  const store = useStore();
  const [ask, setAsk] = useState(false);
  const kept = keptInDraft(st.draft, findingsOf(session), session, ev.state);
  const proposals = ev.quality ? ev.quality.counts.exception : 0;
  const close = () => act.run('close', async () => { await unwrap(api.marketResearch.cancel(st.ref, null)); store.invalidate(...RESEARCH_READS); });
  return (
    <>
      <Notice testId="editing" title={ask ? 'Đóng bản sửa này?' : 'Bạn đang có một bản sửa, chưa có gì cần duyệt'}
        text={ask ? `Báo cáo đang dùng giữ nguyên.${kept ? ` Bản sửa đang có ${kept}. Các mục này được lưu cùng bản đã đóng, không chuyển sang bản sửa sau.` : ' Bản sửa chưa có nội dung nào được ghi.'}`
          : `Chưa có phát hiện nào khác báo cáo đang dùng.${kept ? ` Đã lưu trong bản sửa: ${kept}.` : ''}`}>
        {ask
          ? <><button type="button" className="p2-btn" onClick={close} disabled={!!act.busy} data-rs-act="draft-close-yes">{act.busy ? 'Đang đóng…' : 'Đóng bản sửa'}</button><button type="button" className="p2-link" onClick={() => setAsk(false)} disabled={!!act.busy}>Giữ lại</button></>
          : <>
            {proposals > 0 && <button type="button" className="p2-link" onClick={() => open('exceptions')} data-rs-act="draft-proposals">{proposals} đề xuất của Agent</button>}
            <button type="button" className="p2-link" onClick={() => setAsk(true)} data-rs-act="draft-close">Đóng bản sửa</button>
            <button type="button" className="p2-btn ghost" onClick={() => open('list', { claim: null })} data-p2-primary="research-edit">Tiếp tục chỉnh sửa</button>
          </>}
      </Notice>
      <Failure act={act} testId="draft-close" />
    </>
  );
}

export const Failure = ({ act, testId }) => (act.error ? <Notice tone="err" testId={testId} title="Chưa thực hiện được" text={act.error} /> : null);
