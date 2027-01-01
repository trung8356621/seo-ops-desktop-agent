import React, { useEffect, useRef, useState } from 'react';
import { api, unwrap, useAction, useStore } from './data';
import { Badge, day } from './ui';
import { Readable } from '../../../RichText';
import { CLAIM_BY } from './model.mjs';
import { Claim, Failure, FindingActions, RESEARCH_READS, ReviewBadge, agentBlock, anchorOf } from './researchUi';
import { CONFIDENCE, VERDICTS, dependentsOn, historyEntry, openOpinion, opinionOf, opinionsShared, opinionsToUpload, runReason } from './researchModel.mjs';
import { useContexts } from '../../market-research/ReviewTools';

/**
 * Ý kiến của bạn: agree, object, or stop using one finding, and what the agent answered. All of it is stored on
 * SEO-OPS. On a server that does not keep objections yet, and for those written here before it did, they are on this
 * computer only and the screen says so. A verification never changes the report by itself.
 */

const MIN = 10;

/** One reason box for the three decisions; it opens in the panel, under the buttons. */
function Form({ kind, red, restorable = false, newer = null, into = null, initial = '', contexts, picked = [], busy, agentWhy, dependents, onSave, onClose }) {
  const [text, setText] = useState(initial);
  const [docs, setDocs] = useState(picked);
  const t = text.trim();
  const short = t.length < MIN;
  const COPY = {
    agree: { title: 'Đồng ý với phát hiện', label: 'Ý kiến thêm (không bắt buộc)', hint: 'Nội dung giữ nguyên. Đồng ý chỉ áp dụng cho nội dung đang xem; nếu phát hiện đổi, bạn xem lại.', max: 500 },
    object: { title: red ? 'Yêu cầu đánh giá lại' : 'Phản biện phát hiện', label: red ? 'Dữ liệu mới cho biết điều gì?' : 'Điều gì chưa đúng, và vì sao?', hint: 'Lưu ý kiến không chạy Agent. Khi bạn yêu cầu xác minh, Agent xét lại đúng phát hiện này với bằng chứng hiện có và ý kiến của bạn, và có thể giữ nguyên nhận định.', max: 12000 },
    reject: { title: 'Không dùng phát hiện này', label: 'Lý do không dùng', hint: `${into || 'Phát hiện rời khỏi báo cáo đang chờ duyệt và không đi vào định hướng.'} Nội dung gốc, bằng chứng và lịch sử vẫn được lưu${restorable ? '; bạn đưa trở lại được khi báo cáo còn chờ duyệt.' : ', nhưng hiện chưa có nút đưa trở lại báo cáo.'}`, max: 4000 },
  }[kind];
  return (
    <div className="rs-opinion-form" data-rs-form={kind}>
      {newer && <div className="rs-warn" data-rs-newer={newer.version}><b>{newer.author || 'Một người khác'} vừa ghi ý kiến cho phát hiện này</b><Readable text={newer.text} /><span>Nội dung bạn đang viết chưa được lưu. Đọc ý kiến trên rồi sửa tiếp; khi bạn lưu, nội dung trong ô dưới sẽ thay cho ý kiến đó. Bản trước vẫn nằm trong lịch sử.</span></div>}
      <label><b>{COPY.title}</b><span>{COPY.label}</span>
        <textarea className="p2-textarea" rows={kind === 'agree' ? 2 : 4} maxLength={COPY.max} value={text} autoFocus onChange={(e) => setText(e.target.value)} data-rs-form-text="1" /></label>
      {kind === 'object' && contexts.options.length > 0 && (
        <fieldset><legend>Kèm tài liệu của bạn</legend>
          {contexts.options.map((o) => <label key={o.id}><input type="checkbox" checked={docs.includes(o.id)} onChange={() => setDocs(docs.includes(o.id) ? docs.filter((x) => x !== o.id) : [...docs, o.id])} data-rs-form-doc={o.id} />{o.label}</label>)}
        </fieldset>
      )}
      {kind === 'reject' && dependents.length > 0 && <div className="rs-warn" data-rs-dependents={dependents.length}><b>{dependents.length} phát hiện khác đang dựa vào phát hiện này</b><ul>{dependents.slice(0, 4).map((d) => <li key={d.uid}>{d.title}</li>)}</ul>{dependents.length > 4 && <span>và {dependents.length - 4} phát hiện nữa.</span>}</div>}
      <p className="ik-quiet">{COPY.hint}</p>
      <div className="rs-opinion-acts">
        {kind === 'agree' && <button type="button" className="p2-btn p2-btn-sm" disabled={!!busy} onClick={() => onSave(t, docs)} data-rs-act="agree-save">Đồng ý</button>}
        {kind === 'reject' && <button type="button" className="p2-btn p2-btn-sm" disabled={!!busy || short} onClick={() => onSave(t, docs)} data-rs-act="reject-save">Không dùng phát hiện này</button>}
        {kind === 'object' && <button type="button" className="p2-btn p2-btn-sm" disabled={!!busy || short} onClick={() => onSave(t, docs)} data-rs-act="object-save">Lưu ý kiến</button>}
        {kind === 'object' && <button type="button" className="p2-btn ghost p2-btn-sm" disabled={!!busy || short || !!agentWhy} title={agentWhy} onClick={() => onSave(t, docs, true)} data-rs-act="object-run">Lưu và yêu cầu xác minh</button>}
        <button type="button" className="p2-link" onClick={onClose} data-rs-act="form-close">Đóng</button>
      </div>
      {kind === 'object' && agentWhy && <p className="ik-quiet" data-rs-agent-why="1">{agentWhy}</p>}
    </div>
  );
}

/** Before and after a verification, side by side in words: what it said, what the agent proposes, why. */
function Result({ o, act, canApply, onApply, onKeep, into = null }) {
  const a = o.result;
  const v = VERDICTS[a.verdict] || { label: a.verdict, tone: '' };
  const next = a.revised;
  const gaps = [...(a.remaining_gaps || []), ...((a.untraced_numbers || []).length ? [`Số chưa thấy trong nguồn: ${a.untraced_numbers.join(', ')}`] : [])];
  const meta = (x) => <span className="rs-result-meta"><Claim type={x.claim_type} />{CONFIDENCE[x.confidence] && <span>Độ tin cậy: {CONFIDENCE[x.confidence].toLowerCase()}</span>}</span>;
  const done = a.applied ? (a.verdict === 'upheld' ? 'Bạn đã chấp nhận, kết quả lưu trong lịch sử trên SEO-OPS.' : 'Đã đưa vào báo cáo đang chờ duyệt.') : o.kept ? 'Bạn đã giữ bản gốc.' : o.stale ? 'Phát hiện đã đổi sau lần xác minh này nên kết quả không còn dùng được.' : null;
  const body = (
    <>
      <dl>
        <dt>Bạn phản biện</dt><dd><Readable text={a.objection} /></dd>
        <dt>Trước khi xác minh</dt><dd data-rs-before="1"><Readable text={a.original.statement} />{meta(a.original)}</dd>
        <dt>Sau khi xác minh</dt><dd data-rs-after="1">{next ? <Readable text={next.statement} /> : a.verdict === 'withdrawn' ? 'Không còn đủ căn cứ để dùng phát hiện này.' : 'Không đổi.'}{next && meta(next)}</dd>
        <dt>Lý do của Agent</dt><dd><Readable text={a.reasoning || 'Agent không ghi lý do.'} /></dd>
        {gaps.length > 0 && <><dt>Còn thiếu</dt><dd>{gaps.join('. ')}</dd></>}
      </dl>
      {(a.evidence || []).length > 0 && <details className="p2-advanced"><summary>Nguồn Agent đã xét ({a.evidence.length})</summary><ul className="rs-evidence">{a.evidence.map((e) => <li key={e.ref}><span>{e.title || e.ref}</span>{e.unverified && <span className="ik-quiet">Ý kiến của bạn, chưa xác minh</span>}{e.url && <code className="rs-url">{e.url}</code>}</li>)}</ul></details>}
    </>
  );
  // Decided results fold to one line; the comparison stays one click away.
  if (done) return <div className="rs-result" data-rs-result={a.verdict} data-rs-result-open="0"><details className="p2-advanced"><summary>{v.label} ({day(a.at)})</summary>{body}</details><p className="ik-quiet" data-rs-result-state={a.applied ? 'applied' : o.kept ? 'kept' : 'stale'}>{done}</p></div>;
  return (
    <div className="rs-result" data-rs-result={a.verdict} data-rs-result-open="1">
      <p><Badge tone={v.tone}>{v.label}</Badge> <span className="ik-quiet">{day(a.at)}, {a.provider_label || a.provider}</span></p>
      {body}
      {into && !APPLY_IN_DRAFT.includes(a.verdict) && <p className="ik-quiet" data-rs-result-state="unchanged">Báo cáo không đổi. Kết quả lưu trên {a.shared ? 'SEO-OPS' : 'máy này'}.</p>}
      {into && !canApply && APPLY_IN_DRAFT.includes(a.verdict) && <p className="ik-quiet">{into}</p>}
      {canApply && (!into || APPLY_IN_DRAFT.includes(a.verdict)) && (
        <div className="rs-opinion-acts" data-rs-result-state="open">
          {APPLY[a.verdict] && <button type="button" className="p2-btn p2-btn-sm" disabled={!!act.busy} onClick={onApply} data-rs-act="result-apply">{APPLY[a.verdict]}</button>}
          {onKeep && ['revised', 'withdrawn'].includes(a.verdict) && <button type="button" className="p2-btn ghost p2-btn-sm" disabled={!!act.busy} onClick={onKeep} data-rs-act="result-keep">Giữ bản gốc</button>}
          <span className="ik-quiet">{into || `Kết quả đang lưu trên ${a.shared ? 'SEO-OPS' : 'máy này'}. Báo cáo chỉ đổi khi bạn chọn.`}</span>
        </div>
      )}
      {a.apply_error && <p className="p2-inline-err">Lần trước chưa ghi được: {a.apply_error.message}</p>}
    </div>
  );
}

const APPLY_IN_DRAFT = ['revised', 'withdrawn'];
const APPLY = { revised: 'Dùng kết luận mới', withdrawn: 'Không dùng phát hiện', upheld: 'Chấp nhận kết quả' };

const READ_ONLY = {
  old: 'Đây là báo cáo cũ, chỉ để xem lại.', rejected: 'Báo cáo này đã bị từ chối. Mở lại báo cáo để tiếp tục phản biện.',
  unread: 'Chưa đọc được dữ liệu của báo cáo này từ SEO-OPS nên chưa ghi được ý kiến. Tải lại trang rồi thử lại.',
};

/** Where a decision taken on the approved report is written, said before the user takes it. */
const INTO = {
  revise: 'Thay đổi được ghi vào một bản nháp trên SEO-OPS để bạn duyệt sau. Báo cáo đang dùng chưa đổi.',
  draft: 'Thay đổi được ghi vào bản nháp đang mở trên SEO-OPS để bạn duyệt sau. Báo cáo đang dùng chưa đổi.',
  busy: 'Agent đang làm một báo cáo mới. Chờ báo cáo đó xong rồi chọn.',
};

export function Opinion(props) {
  const { st, way } = props;
  if (st.reviewable || (way && INTO[way.kind] && st.ref)) return <Decide {...props} />;
  const kind = way && INTO[way.kind] ? 'unread' : way ? way.kind : 'old';
  return <section data-rs-opinion="locked" data-rs-locked={kind}><h4>Ý kiến của bạn</h4><p className="ik-quiet">{READ_ONLY[kind]}</p></section>;
}

function Decide({ f, ctx, st, session, state, row, ops, findings, blocked, open, onActed, onDraft, way }) {
  const store = useStore();
  const act = useAction();
  const [form, openForm] = useState(null);
  const [read, setRead] = useState(null);
  const contexts = useContexts(anchorOf(ctx.cluster));
  const red = f.claim === 'missing_evidence';
  const o = opinionOf(f, session, state);
  const shared = opinionsShared(session);
  // The version on SEO-OPS the user's text replaces. One that changed while the form was open is shown in the form first.
  const there = openOpinion(session, f.uid);
  const mark = there ? `${there.opinion_ref}:${there.version}` : '';
  const setForm = (kind) => { setRead(mark); openForm(kind); };
  const here = opinionsToUpload(session, state).find((x) => x.finding === f.uid) || null;
  const canKeep = !!(session.actions && session.actions.can_record_decisions) && Array.isArray(session.review_decisions);
  const into = way ? INTO[way.kind] : null;
  const canApply = way ? way.kind !== 'busy' : !!(session.actions && session.actions.can_apply_audit);
  const busyElsewhere = !!(state && (state.running || state.serp_running)) && !o.running;
  const why = agentBlock(ctx, state);
  const agentWhy = why ? why.text : null;
  const mr = api.marketResearch;
  const local = () => store.invalidate(`mr:audit:${st.ref}`);
  const report = () => store.invalidate(...RESEARCH_READS);
  const seen = f.revision;
  const verify = () => act.run('verify', async () => { await unwrap(mr.auditAgain(st.ref, { providerId: ctx.provider, findings: [f.uid] })); local(); });
  const save = {
    agree: (reason) => act.run('agree', async () => { await unwrap(mr.agreeFinding(st.ref, f.uid, { reason: reason || null, seen })); setForm(null); report(); }, 'Đã ghi nhận trên SEO-OPS.'),
    reject: (reason) => act.run('reject', async () => { const r = await unwrap(mr.rejectFinding(st.ref, f.uid, { reason, seen, draft: !!way })); setForm(null); report(); if (r.draft_ref) onDraft(r.draft_ref, f.uid); }),
    object: async (text, docs, run) => {
      const ok = await act.run('object', async () => { await unwrap(mr.queueObjection(st.ref, { finding: f.uid, objection: text, contextIds: docs, ...(there ? { opinionRef: there.opinion_ref, version: there.version } : {}) })); openForm(null); if (shared) report(); else local(); return true; }, shared ? 'Đã lưu ý kiến trên SEO-OPS.' : 'Đã lưu ý kiến trên máy này.');
      // Refused: what SEO-OPS has now is read again and shown above the text, which stays in the form.
      if (!ok && shared) report();
      if (ok && run) await verify();
    },
  };
  const apply = () => act.run('apply', async () => { const r = await unwrap(mr.applyAudit(st.ref, o.result.id, { draft: !!way })); report(); if (r.draft_ref) onDraft(r.draft_ref, f.uid); });
  const keep = () => act.run('keep', async () => { await unwrap(mr.agreeFinding(st.ref, f.uid, { seen, auditId: o.result.id })); report(); });
  const remove = () => act.run('remove', async () => { await unwrap(mr.removeQueued(st.ref, o.objection.id, o.objection.opinion_ref ? { version: o.objection.opinion_version } : {})); if (shared) report(); else local(); }, o.objection && o.objection.opinion_ref ? 'Đã rút lại ý kiến. Nội dung còn trong lịch sử.' : 'Đã xóa ý kiến.');
  const removeOwn = () => act.run('remove', async () => { await unwrap(mr.removeQueued(st.ref, o.own.id)); local(); }, 'Đã xóa ý kiến trên máy này.');
  const upload = () => act.run('upload', async () => { const r = await unwrap(mr.uploadOpinions(st.ref, { findings: [f.uid] })); report(); if (r.failed.length) throw new Error(r.failed[0].message); }, 'Đã đưa lên SEO-OPS.');
  const stop = () => act.run('stop', async () => { await unwrap(mr.stopAudit(st.ref)); local(); });
  const canObject = !red || !blocked;
  return (
    <section data-rs-opinion={o.running ? 'running' : o.objection ? 'objected' : o.open ? 'result' : o.agreed ? 'agreed' : 'none'} data-p2-finding-bar={f.uid} onClickCapture={onActed}>
      <h4>Ý kiến của bạn</h4>
      {o.agreed && !o.kept && <p data-rs-agreed="1"><Badge tone="ok">Đã đồng ý</Badge> <span className="ik-quiet">{day(o.agreed.at)}.</span>{o.agreed.reason ? ` ${o.agreed.reason}` : ''}</p>}
      {o.objection && form !== 'object' && (
        <div className="rs-objection" data-rs-objection={o.running ? 'running' : 'saved'}>
          <Readable text={o.objection.objection} />
          <p className="ik-quiet">{o.running ? 'Agent đang xác minh phát hiện này. Bạn có thể xem phần khác trong lúc chờ.' : o.objection.opinion_ref ? `${o.objection.author ? `${o.objection.author} ghi` : 'Ghi'} ngày ${day(o.objection.updated_at || o.objection.created_at)}, lưu trên SEO-OPS nên các máy khác cũng thấy.` : `Phản biện lưu trên máy này ngày ${day(o.objection.updated_at || o.objection.created_at)}, chưa gửi lên SEO-OPS nên máy khác chưa thấy.`}</p>
          {!o.running && o.objection.last_error && <p className="p2-inline-err" data-rs-verify-error="1">Lần xác minh trước chưa xong. {runReason(o.objection.last_error) || o.objection.last_error}</p>}
          <div className="rs-opinion-acts">
            {o.running ? <button type="button" className="p2-btn ghost p2-btn-sm" disabled={!!act.busy} onClick={stop} data-rs-act="verify-stop">Dừng</button> : <>
              <button type="button" className="p2-btn p2-btn-sm" disabled={!!act.busy || !!agentWhy} title={agentWhy} onClick={verify} data-rs-act="verify">Yêu cầu Agent xác minh</button>
              <button type="button" className="p2-link" disabled={!!act.busy || busyElsewhere} onClick={() => setForm('object')} data-rs-act="object-edit">Sửa</button>
              <button type="button" className="p2-link" disabled={!!act.busy || busyElsewhere} onClick={remove} data-rs-act="object-remove">{o.objection.opinion_ref ? 'Rút lại ý kiến' : 'Xóa ý kiến'}</button></>}
          </div>
          {!o.running && agentWhy && <p className="ik-quiet" data-rs-agent-why="1">{agentWhy}</p>}
        </div>
      )}
      {o.result && !o.objection && <Result o={o} act={act} canApply={canApply} onApply={apply} onKeep={canKeep ? keep : null} into={into} />}
      {here && !o.running && !form && <p className="ik-quiet" data-rs-here={here.audit ? 'result' : 'opinion'}>{here.opinion_ref ? 'Kết quả xác minh này chưa gửi được lên SEO-OPS.' : `${here.audit ? 'Ý kiến và kết quả xác minh này' : 'Ý kiến này'} chỉ có trên máy này.`} <button type="button" className="p2-link" disabled={!!act.busy} onClick={upload} data-rs-act="opinion-upload">{act.busy === 'upload' ? 'Đang đưa lên…' : 'Đưa lên SEO-OPS'}</button></p>}
      {o.own && !form && <div className="rs-objection" data-rs-own="1"><p className="ik-quiet">Máy này còn một ý kiến cũ của bạn chưa gửi. Trên SEO-OPS đã có ý kiến khác nên ý kiến cũ không được tự gửi đè.</p><Readable text={o.own.objection} /><div className="rs-opinion-acts"><button type="button" className="p2-link" disabled={!!act.busy || busyElsewhere || o.running} onClick={removeOwn} data-rs-act="own-remove">Xóa ý kiến cũ trên máy này</button></div></div>}
      {!form && !o.running && (
        <div className="rs-opinion-acts" data-rs-choices="1">
          {!red && canKeep && !o.agreed && !o.open && !o.objection && <button type="button" className="p2-btn ghost p2-btn-sm" disabled={!!act.busy || busyElsewhere} onClick={() => setForm('agree')} data-rs-act="agree">Đồng ý</button>}
          {canObject && !o.objection && <button type="button" className="p2-btn ghost p2-btn-sm" disabled={!!act.busy || busyElsewhere} onClick={() => setForm('object')} data-rs-act="object">{red ? 'Yêu cầu đánh giá lại' : o.result ? 'Phản biện lại' : 'Phản biện'}</button>}
          {!red && canApply && !o.open && <button type="button" className="p2-btn ghost p2-btn-sm" disabled={!!act.busy || busyElsewhere} onClick={() => setForm('reject')} data-rs-act="reject">Không dùng phát hiện</button>}
          {red && blocked && !row && <span className="ik-quiet">Bổ sung dữ liệu trước, sau đó bạn có thể yêu cầu Agent đánh giá lại.</span>}
          {busyElsewhere && <span className="ik-quiet">Agent đang chạy một việc khác cho báo cáo này. Chờ xong rồi ghi ý kiến.</span>}
        </div>
      )}
      {form && <Form key={form} kind={form} red={red} restorable={!!(session.actions && session.actions.can_restore_findings !== undefined)} newer={form === 'object' && there && mark !== read ? there : null} into={into} initial={form === 'object' && o.objection ? o.objection.objection : ''} picked={form === 'object' && o.objection ? o.objection.context_ids || [] : ((state && state.evidence_links) || {})[f.uid] || []} contexts={contexts} busy={act.busy} agentWhy={agentWhy} dependents={form === 'reject' ? dependentsOn(f, findings) : []} onSave={save[form]} onClose={() => setForm(null)} />}
      <Failure act={act} testId="opinion" />
      {act.notice && <p className="ik-quiet" role="status" data-rs-notice="opinion">{act.notice}</p>}
      {row && (
        <div className="rs-rowacts">
          <p data-p2-kv="finding-review"><ReviewBadge row={row} />{['proposed', 'pending', 'stale', 'failed'].includes(row.state) && <> <button type="button" className="p2-link" onClick={() => open('reaudit')} data-p2-go="finding-reaudit">Xem trong phần duyệt</button></>}</p>
          <FindingActions row={row} ops={ops} testId="detail" skipOnly={red && !blocked && !row.action.allowed} />
          <Failure act={ops.act} testId="finding-act" />
          {ops.act.notice && <p className="ik-quiet" data-p2-notice="finding-act">{ops.act.notice}</p>}
        </div>
      )}
    </section>
  );
}

/** Who took a finding out and why, and the way back while the report still waits for approval. */
export function Restore({ f, st, session, onActed }) {
  const act = useAction();
  const store = useStore();
  const [text, setText] = useState(null);
  const who = f.withdrawnByName || 'Người duyệt';
  const by = { person: `${who} quyết định không dùng.`, verification: `Rút theo kết quả xác minh của Agent, đã được ${f.withdrawnByName || 'người duyệt'} chấp nhận.`, agent_resubmit: 'Agent bỏ phát hiện này khi viết lại báo cáo, nên không đưa trở lại được.' }[f.withdrawnBy] || null;
  const can = f.restorable && !!(session.actions && session.actions.can_restore_findings);
  const t = (text || '').trim();
  const save = () => act.run('restore', async () => { onActed(); await unwrap(api.marketResearch.restoreFinding(st.ref, f.uid, { reason: t, seen: f.revision })); store.invalidate(...RESEARCH_READS); });
  if (!by && !can) return null;
  return (
    <section data-rs-restore={can ? '1' : '0'}>
      {by && <p data-rs-withdrawn-by={f.withdrawnBy}>{by}</p>}
      {f.withdrawnWhy && <div><b>Lý do</b><Readable text={f.withdrawnWhy} /></div>}
      {can && text === null && <div className="rs-opinion-acts"><button type="button" className="p2-btn ghost p2-btn-sm" onClick={() => setText('')} data-rs-act="restore">Đưa trở lại báo cáo</button></div>}
      {can && text !== null && (
        <div className="rs-opinion-form" data-rs-form="restore">
          <label><b>Đưa phát hiện trở lại</b><span>Lý do đưa trở lại</span><textarea className="p2-textarea" rows={3} maxLength={4000} value={text} autoFocus onChange={(e) => setText(e.target.value)} data-rs-form-text="1" /></label>
          <p className="ik-quiet">Phát hiện trở lại báo cáo đang chờ duyệt với đúng nội dung trước khi rút, thành một bản mới trong lịch sử. SEO-OPS từ chối nếu căn cứ của phát hiện không còn trong báo cáo.</p>
          <div className="rs-opinion-acts"><button type="button" className="p2-btn p2-btn-sm" disabled={!!act.busy || t.length < MIN} onClick={save} data-rs-act="restore-save">{act.busy ? 'Đang đưa trở lại…' : 'Đưa trở lại báo cáo'}</button><button type="button" className="p2-link" disabled={!!act.busy} onClick={() => setText(null)}>Đóng</button></div>
        </div>
      )}
      <Failure act={act} testId="restore" />
    </section>
  );
}

/** Every version and decision SEO-OPS kept for the finding, newest first, plus earlier results on this computer. */
export function FindingHistory({ f, st, session, state, defaultOpen = false }) {
  const [hist, setHist] = useState(null);
  const box = useRef(null);
  const load = async () => { if (f.id == null) return; try { const r = await unwrap(api.marketResearch.findingHistory(st.ref, f.id)); setHist(r.revisions || []); } catch (e) { setHist({ error: e.message }); } };
  const op = ((session && session.opinions) || []).find((x) => x.finding === f.uid) || {};
  const { agreed, earlier } = opinionOf(f, session, state);
  // Read again once something new was written about the finding; a closed history reads when it is opened.
  const mark = [f.id, f.revision, op.opinion_ref, op.version, op.state, !!op.result, agreed && agreed.at].join('|');
  const was = useRef(mark);
  useEffect(() => { if (was.current === mark) return; was.current = mark; if (box.current && box.current.open) load(); else setHist(null); }, [mark]);
  if (!st.ref) return null;
  const list = Array.isArray(hist) ? hist.map((x, i) => ({ ...historyEntry(x), i })).sort((a, b) => b.revision - a.revision || String(b.at).localeCompare(String(a.at)) || b.i - a.i) : [];
  return (
    <details className="p2-advanced" open={defaultOpen || undefined} data-p2-finding-history={f.uid} ref={box} onToggle={(e) => { if (e.currentTarget.open && !hist) load(); }}>
      <summary>Lịch sử nội dung và quyết định</summary>
      {f.id == null && <div className="p2-note">Máy chủ chưa gửi mã phát hiện nên chưa đọc được lịch sử.</div>}
      {f.id != null && !hist && <p className="ik-quiet" role="status" data-p2-history-state="loading">Đang đọc lịch sử…</p>}
      {hist && hist.error && <div className="p2-inline-err">{hist.error}</div>}
      <div className="p2-history">
        {list.map((x) => (
          <div key={x.i} className="p2-history-item" data-p2-history-rev={x.revision}>
            <div><b>{x.label}</b> <span className="p2-note">{x.who ? `${x.who}, ` : ''}{x.at ? day(x.at) : ''}, bản {x.revision}{x.claim ? `, ${((CLAIM_BY[x.claim] || {}).label || x.claim).toLowerCase()}` : ''}</span></div>
            {x.objection && <div className="p2-note"><Readable text={`Phản biện: ${x.objection}`} /></div>}
            {x.reason && <div className="p2-note"><Readable text={`Lý do: ${x.reason}`} /></div>}
            {x.statement && x.statement !== f.statement && <div className="p2-diff-old"><Readable text={x.statement} /></div>}
          </div>
        ))}
        {earlier.map((a) => <div key={a.id} className="p2-history-item"><div><b>Lần xác minh trước</b> <span className="p2-note">{day(a.at)}, {(VERDICTS[a.verdict] || {}).label || a.verdict}. {a.applied ? 'Đã dùng.' : 'Chỉ lưu trên máy này.'}</span></div><div className="p2-note"><Readable text={`Phản biện: ${a.objection}`} /></div>{a.reasoning && <div className="p2-note"><Readable text={`Lý do: ${a.reasoning}`} /></div>}</div>)}
      </div>
    </details>
  );
}
