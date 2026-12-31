import React, { useState } from 'react';
import { api, unwrap, useAction, useStore } from './data';
import { Badge, day } from './ui';
import { CLAIM_BY } from './model.mjs';
import { Claim, Failure, FindingActions, RESEARCH_READS, ReviewBadge, agentBlock, anchorOf } from './researchUi';
import { CONFIDENCE, VERDICTS, dependentsOn, historyEntry, lockedWay, opinionOf, runReason } from './researchModel.mjs';
import { useContexts } from '../../market-research/ReviewTools';

/**
 * Ý kiến của bạn: agree, object, or stop using one finding, and what the agent answered. Agreeing and refusing are
 * stored on SEO-OPS. An objection waits on this computer until the agent has verified it (no server place for it yet)
 * and the screen says so. A verification never changes the report by itself.
 */

const MIN = 10;

/** One reason box for the three decisions; it opens in the panel, under the buttons. */
function Form({ kind, red, initial = '', contexts, picked = [], busy, agentWhy, dependents, onSave, onClose }) {
  const [text, setText] = useState(initial);
  const [docs, setDocs] = useState(picked);
  const t = text.trim();
  const short = t.length < MIN;
  const COPY = {
    agree: { title: 'Đồng ý với phát hiện', label: 'Ý kiến thêm (không bắt buộc)', hint: 'Nội dung giữ nguyên. Đồng ý chỉ áp dụng cho nội dung đang xem; nếu phát hiện đổi, bạn xem lại.', max: 500 },
    object: { title: red ? 'Yêu cầu đánh giá lại' : 'Phản biện phát hiện', label: red ? 'Dữ liệu mới cho biết điều gì?' : 'Điều gì chưa đúng, và vì sao?', hint: 'Lưu ý kiến không chạy Agent. Khi bạn yêu cầu xác minh, Agent xét lại đúng phát hiện này với bằng chứng hiện có và ý kiến của bạn, và có thể giữ nguyên nhận định.', max: 12000 },
    reject: { title: 'Không dùng phát hiện này', label: 'Lý do không dùng', hint: 'Phát hiện rời khỏi báo cáo đang chờ duyệt và không đi vào định hướng. Nội dung gốc, bằng chứng và lịch sử vẫn được lưu, nhưng hiện chưa có nút đưa trở lại báo cáo.', max: 4000 },
  }[kind];
  return (
    <div className="rs-opinion-form" data-rs-form={kind}>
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
function Result({ o, act, canApply, onApply, onKeep }) {
  const a = o.result;
  const v = VERDICTS[a.verdict] || { label: a.verdict, tone: '' };
  const next = a.revised;
  const gaps = [...(a.remaining_gaps || []), ...((a.untraced_numbers || []).length ? [`Số chưa thấy trong nguồn: ${a.untraced_numbers.join(', ')}`] : [])];
  const meta = (x) => <span className="rs-result-meta"><Claim type={x.claim_type} />{CONFIDENCE[x.confidence] && <span>Độ tin cậy: {CONFIDENCE[x.confidence].toLowerCase()}</span>}</span>;
  const done = a.applied ? (a.verdict === 'upheld' ? 'Bạn đã chấp nhận, kết quả lưu trong lịch sử trên SEO-OPS.' : 'Đã đưa vào báo cáo đang chờ duyệt.') : o.kept ? 'Bạn đã giữ bản gốc.' : o.stale ? 'Phát hiện đã đổi sau lần xác minh này nên kết quả không còn dùng được.' : null;
  const body = (
    <>
      <dl>
        <dt>Bạn phản biện</dt><dd className="rs-pre">{a.objection}</dd>
        <dt>Trước khi xác minh</dt><dd data-rs-before="1">{a.original.statement}{meta(a.original)}</dd>
        <dt>Sau khi xác minh</dt><dd data-rs-after="1">{next ? next.statement : a.verdict === 'withdrawn' ? 'Không còn đủ căn cứ để dùng phát hiện này.' : 'Không đổi.'}{next && meta(next)}</dd>
        <dt>Lý do của Agent</dt><dd className="rs-pre">{a.reasoning || 'Agent không ghi lý do.'}</dd>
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
      {canApply && (
        <div className="rs-opinion-acts" data-rs-result-state="open">
          {APPLY[a.verdict] && <button type="button" className="p2-btn p2-btn-sm" disabled={!!act.busy} onClick={onApply} data-rs-act="result-apply">{APPLY[a.verdict]}</button>}
          {onKeep && ['revised', 'withdrawn'].includes(a.verdict) && <button type="button" className="p2-btn ghost p2-btn-sm" disabled={!!act.busy} onClick={onKeep} data-rs-act="result-keep">Giữ bản gốc</button>}
          <span className="ik-quiet">Kết quả đang lưu trên máy này. Báo cáo chỉ đổi khi bạn chọn.</span>
        </div>
      )}
      {a.apply_error && <p className="p2-inline-err">Lần trước chưa ghi được: {a.apply_error.message}</p>}
    </div>
  );
}

const APPLY = { revised: 'Dùng kết luận mới', withdrawn: 'Không dùng phát hiện', upheld: 'Chấp nhận kết quả' };

const LOCKED = {
  revise: 'Báo cáo này đã duyệt nên nội dung được giữ cố định. Để phản biện, mở một bản nháp từ báo cáo. Bản đã duyệt vẫn được dùng cho đến khi bạn duyệt bản nháp.',
  draft: 'Báo cáo này đã duyệt nên nội dung được giữ cố định. Đang có một bản khác chờ duyệt, bạn phản biện trong bản đó.',
  busy: 'Báo cáo này đã duyệt nên nội dung được giữ cố định. Agent đang làm một báo cáo mới; bạn phản biện được khi báo cáo đó xong.',
  old: 'Đây là báo cáo cũ, chỉ để xem lại.',
  rejected: 'Báo cáo này đã bị từ chối. Mở lại báo cáo để tiếp tục phản biện.',
};

/** A report that is not waiting for approval: what was decided, and the way to object that really exists. */
function Locked({ f, ctx, session, onDraft }) {
  const store = useStore();
  const act = useAction();
  const way = lockedWay(session, ctx.cluster);
  const agreed = opinionOf(f, session, null).agreed;
  const revise = () => act.run('revise', async () => {
    const r = await unwrap(api.marketResearch.openRevision(way.snapshot));
    store.invalidate(...RESEARCH_READS);
    onDraft(r.session.session_ref, f.uid);
  });
  return (
    <section data-rs-opinion="locked" data-rs-locked={way.kind}><h4>Ý kiến của bạn</h4>
      {agreed && <p>Bạn đã đồng ý ngày {day(agreed.at)}.{agreed.reason ? ` ${agreed.reason}` : ''}</p>}
      <p className="ik-quiet">{LOCKED[way.kind]}</p>
      {way.kind === 'revise' && <button type="button" className="p2-btn ghost p2-btn-sm" disabled={!!act.busy} onClick={revise} data-rs-act="open-draft">{act.busy ? 'Đang mở…' : 'Mở bản nháp để phản biện'}</button>}
      {way.kind === 'draft' && <button type="button" className="p2-btn ghost p2-btn-sm" onClick={() => onDraft(way.ref, f.uid)} data-rs-act="to-draft">Xem trong bản chờ duyệt</button>}
      <Failure act={act} testId="open-draft" />
    </section>
  );
}

export function Opinion(props) {
  return props.st.reviewable ? <Decide {...props} /> : <Locked {...props} />;
}

function Decide({ f, ctx, st, session, state, row, ops, findings, blocked, open, onActed }) {
  const store = useStore();
  const act = useAction();
  const [form, setForm] = useState(null);
  const contexts = useContexts(anchorOf(ctx.cluster));
  const red = f.claim === 'missing_evidence';
  const o = opinionOf(f, session, state);
  const canKeep = !!(session.actions && session.actions.can_record_decisions) && Array.isArray(session.review_decisions);
  const canApply = !!(session.actions && session.actions.can_apply_audit);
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
    reject: (reason) => act.run('reject', async () => { await unwrap(mr.rejectFinding(st.ref, f.uid, { reason, seen })); setForm(null); report(); }),
    object: async (text, docs, run) => {
      const ok = await act.run('object', async () => { await unwrap(mr.queueObjection(st.ref, { finding: f.uid, objection: text, contextIds: docs })); setForm(null); local(); return true; }, 'Đã lưu ý kiến trên máy này.');
      if (ok && run) await verify();
    },
  };
  const apply = () => act.run('apply', async () => { await unwrap(mr.applyAudit(st.ref, o.result.id)); report(); });
  const keep = () => act.run('keep', async () => { await unwrap(mr.agreeFinding(st.ref, f.uid, { seen, auditId: o.result.id })); report(); });
  const remove = () => act.run('remove', async () => { await unwrap(mr.removeQueued(st.ref, o.objection.id)); local(); }, 'Đã xóa ý kiến.');
  const stop = () => act.run('stop', async () => { await unwrap(mr.stopAudit(st.ref)); local(); });
  const canObject = !red || !blocked;
  return (
    <section data-rs-opinion={o.running ? 'running' : o.objection ? 'objected' : o.open ? 'result' : o.agreed ? 'agreed' : 'none'} data-p2-finding-bar={f.uid} onClickCapture={onActed}>
      <h4>Ý kiến của bạn</h4>
      {o.agreed && !o.kept && <p data-rs-agreed="1"><Badge tone="ok">Đã đồng ý</Badge> <span className="ik-quiet">{day(o.agreed.at)}.</span>{o.agreed.reason ? ` ${o.agreed.reason}` : ''}</p>}
      {o.objection && form !== 'object' && (
        <div className="rs-objection" data-rs-objection={o.running ? 'running' : 'saved'}>
          <p className="rs-pre">{o.objection.objection}</p>
          <p className="ik-quiet">{o.running ? 'Agent đang xác minh phát hiện này. Bạn có thể xem phần khác trong lúc chờ.' : `Phản biện lưu trên máy này ngày ${day(o.objection.updated_at || o.objection.created_at)}, chưa gửi lên SEO-OPS nên máy khác chưa thấy.`}</p>
          {!o.running && o.objection.last_error && <p className="p2-inline-err" data-rs-verify-error="1">Lần xác minh trước chưa xong. {runReason(o.objection.last_error) || o.objection.last_error}</p>}
          <div className="rs-opinion-acts">
            {o.running ? <button type="button" className="p2-btn ghost p2-btn-sm" disabled={!!act.busy} onClick={stop} data-rs-act="verify-stop">Dừng</button> : <>
              <button type="button" className="p2-btn p2-btn-sm" disabled={!!act.busy || !!agentWhy} title={agentWhy} onClick={verify} data-rs-act="verify">Yêu cầu Agent xác minh</button>
              <button type="button" className="p2-link" disabled={!!act.busy || busyElsewhere} onClick={() => setForm('object')} data-rs-act="object-edit">Sửa</button>
              <button type="button" className="p2-link" disabled={!!act.busy || busyElsewhere} onClick={remove} data-rs-act="object-remove">Xóa ý kiến</button></>}
          </div>
          {!o.running && agentWhy && <p className="ik-quiet" data-rs-agent-why="1">{agentWhy}</p>}
        </div>
      )}
      {o.result && !o.objection && <Result o={o} act={act} canApply={canApply} onApply={apply} onKeep={canKeep ? keep : null} />}
      {!form && !o.running && (
        <div className="rs-opinion-acts" data-rs-choices="1">
          {!red && canKeep && !o.agreed && !o.open && !o.objection && <button type="button" className="p2-btn ghost p2-btn-sm" disabled={!!act.busy || busyElsewhere} onClick={() => setForm('agree')} data-rs-act="agree">Đồng ý</button>}
          {canObject && !o.objection && <button type="button" className="p2-btn ghost p2-btn-sm" disabled={!!act.busy || busyElsewhere} onClick={() => setForm('object')} data-rs-act="object">{red ? 'Yêu cầu đánh giá lại' : o.result ? 'Phản biện lại' : 'Phản biện'}</button>}
          {!red && canApply && !o.open && <button type="button" className="p2-btn ghost p2-btn-sm" disabled={!!act.busy || busyElsewhere} onClick={() => setForm('reject')} data-rs-act="reject">Không dùng phát hiện</button>}
          {red && blocked && !row && <span className="ik-quiet">Bổ sung dữ liệu trước, sau đó bạn có thể yêu cầu Agent đánh giá lại.</span>}
          {busyElsewhere && <span className="ik-quiet">Agent đang chạy một việc khác cho báo cáo này. Chờ xong rồi ghi ý kiến.</span>}
        </div>
      )}
      {form && <Form key={form} kind={form} red={red} initial={form === 'object' && o.objection ? o.objection.objection : ''} picked={form === 'object' && o.objection ? o.objection.context_ids || [] : ((state && state.evidence_links) || {})[f.uid] || []} contexts={contexts} busy={act.busy} agentWhy={agentWhy} dependents={form === 'reject' ? dependentsOn(f, findings) : []} onSave={save[form]} onClose={() => setForm(null)} />}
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

/** Every version and decision SEO-OPS kept for the finding, newest first, plus earlier results on this computer. */
export function FindingHistory({ f, st, session, state, defaultOpen = false }) {
  const [hist, setHist] = useState(null);
  const load = async () => { if (hist || f.id == null) return; try { const r = await unwrap(api.marketResearch.findingHistory(st.ref, f.id)); setHist(r.revisions || []); } catch (e) { setHist({ error: e.message }); } };
  if (!st.ref) return null;
  const list = Array.isArray(hist) ? hist.map((x, i) => ({ ...historyEntry(x), i })).sort((a, b) => b.revision - a.revision || String(b.at).localeCompare(String(a.at)) || b.i - a.i) : [];
  const earlier = opinionOf(f, session, state).earlier;
  return (
    <details className="p2-advanced" open={defaultOpen || undefined} data-p2-finding-history={f.uid} onToggle={(e) => { if (e.currentTarget.open) load(); }}>
      <summary>Lịch sử nội dung và quyết định</summary>
      {f.id == null && <div className="p2-note">Máy chủ chưa gửi mã phát hiện nên chưa đọc được lịch sử.</div>}
      {hist && hist.error && <div className="p2-inline-err">{hist.error}</div>}
      <div className="p2-history">
        {list.map((x) => (
          <div key={x.i} className="p2-history-item" data-p2-history-rev={x.revision}>
            <div><b>{x.label}</b> <span className="p2-note">{x.at ? day(x.at) : ''}, bản {x.revision}{x.claim ? `, ${((CLAIM_BY[x.claim] || {}).label || x.claim).toLowerCase()}` : ''}</span></div>
            {x.objection && <div className="p2-note rs-pre">Phản biện: {x.objection}</div>}
            {x.reason && <div className="p2-note rs-pre">Lý do: {x.reason}</div>}
            {x.statement && x.statement !== f.statement && <div className="p2-diff-old">{x.statement}</div>}
          </div>
        ))}
        {earlier.map((a) => <div key={a.id} className="p2-history-item"><div><b>Lần xác minh trước</b> <span className="p2-note">{day(a.at)}, {(VERDICTS[a.verdict] || {}).label || a.verdict}. {a.applied ? 'Đã dùng.' : 'Chỉ lưu trên máy này.'}</span></div><div className="p2-note rs-pre">Phản biện: {a.objection}</div>{a.reasoning && <div className="p2-note rs-pre">Lý do: {a.reasoning}</div>}</div>)}
      </div>
    </details>
  );
}
