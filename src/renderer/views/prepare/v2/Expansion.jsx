import React, { useEffect, useRef, useState } from 'react';
import { api, unwrap, useAction, useStore } from './data';
import { ActionPanel, Badge, Card, KV } from './ui';
import { Readable } from '../../../RichText';
import { expansionGate, topicFlow } from './model.mjs';
import { providerProblem } from '../../../providerChoice.mjs';

/**
 * Topic proposals of the Agent: the run shared by the initial strategy and the expansion, and the whole expansion
 * (propose, review, add or dismiss). Kho từ khóa shows it next to the Skill Map, Chiến lược chủ đề as its own screen;
 * both work on the one pending proposal of the website.
 */

/** The Agent's topic proposal of one website. It runs in Main: it goes on, and is found again, when the screen changes. */
export function useTopicRun(siteId, onSettled) {
  const [run, setRun] = useState(null);
  const settled = useRef(onSettled);
  settled.current = onSettled;
  useEffect(() => {
    let live = true;
    let was = false;
    const take = (r) => {
      const now = !!(r && r.kind === 'foundation.orientations' && (r.live || r.status === 'running'));
      setRun(r || null);
      if (was && !now) settled.current();
      was = now;
    };
    setRun(null);
    unwrap(api.foundation.topicRunner(siteId)).then((r) => { if (live) take(r); }).catch(() => {});
    const off = api.onEvent((ev) => { if (ev.type === 'foundation.progress' && ev.siteId === siteId && ev.checkpoint) take({ ...ev.checkpoint, live: ev.checkpoint.status === 'running' }); });
    return () => { live = false; if (typeof off === 'function') off(); };
  }, [siteId]);
  return run;
}

export function FlowSteps({ flow }) {
  return <ol className="p2-qa-phases p2-flow" data-p2-flow="topics">{flow.steps.map((x) => <li key={x.id} className={`p2-qa-phase ${x.state === 'todo' ? '' : x.state}`} data-p2-flow-step={x.id} data-state={x.state} aria-current={x.state === 'on' ? 'step' : undefined}>{x.state === 'done' ? '✓ ' : `${x.id + 1}. `}{x.label}</li>)}</ol>;
}

/** The running proposal: what the Agent is doing, since when, and Stop. */
export function FlowRunning({ flow, siteId }) {
  const at = flow.startedAt ? new Date(flow.startedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : null;
  return <ActionPanel title="Agent đang đề xuất chủ đề" text={`${flow.phase}${at ? ` · bắt đầu ${at}` : ''}. Có thể sang màn hình khác, kết quả được giữ lại ở đây.`} secondary={{ label: 'Dừng', onClick: () => unwrap(api.foundation.orientationsCancel(siteId)).catch(() => {}), testId: 'topics-stop' }} testId="topics-running" />;
}

/**
 * Adding never touches approved topics, applied keywords or the finished survey.
 */
export function useExpansion(ctx, status, siteId) {
  const act = useAction();
  const store = useStore();
  const [at, setAt] = useState(0);
  const [out, setOut] = useState([]);
  const issue = providerProblem({ provider: ctx.provider, providers: ctx.providers });
  const gate = expansionGate(status);
  const pa = ((status && status.strategy_init) || {}).proposed_additions || null;
  const fresh = (pa && pa.new) || [];
  const d = fresh[Math.min(at, fresh.length - 1)] || null;
  const chosen = fresh.filter((x) => !out.includes(x.name));
  const total = (status && status.strategy && status.strategy.topics_summary && status.strategy.topics_summary.total) ?? null;
  const run = useTopicRun(siteId, () => store.invalidateSite(siteId));
  const flow = topicFlow({ mode: 'expand', ready: gate.allowed, proposals: fresh.length, applied: false, run });
  const none = !flow.running && !fresh.length && run && run.kind === 'foundation.orientations' ? run.noneReason || null : null;
  const active = flow.running || fresh.length > 0 || flow.failed || !!none || !!act.error || !!act.notice;
  const propose = () => act.run('propose', async () => { setOut([]); setAt(0); await unwrap(api.foundation.proposeOrientations({ siteId, dataLanguage: ctx.dataLanguage, provider: ctx.provider, additions: true, current: [] })); store.invalidateSite(siteId); });
  const add = () => act.run('add', async () => {
    // Topics left out are not sent; without a choice the pending proposal is confirmed as it is.
    await unwrap(chosen.length === fresh.length ? api.foundation.orientationConfirm(siteId) : api.foundation.orientationConfirm(siteId, { directions: chosen, provenance: pa.provenance || null }));
    store.invalidateSite(siteId);
  }, `Đã thêm ${chosen.length} chủ đề vào chiến lược. Planning dùng được ngay; chủ đề và từ khóa đã duyệt giữ nguyên.`);
  const dismiss = () => act.run('dismiss', async () => { await unwrap(api.foundation.orientationDismissAdditions(siteId)); store.invalidateSite(siteId); }, 'Đã bỏ đề xuất. Chiến lược giữ nguyên.');
  return { ctx, siteId, act, issue, gate, pa, fresh, d, chosen, out, setOut, setAt, total, flow, none, active, propose, add, dismiss };
}

export function ExpansionFlow({ ctx, status, siteId }) {
  return <ExpansionView x={useExpansion(ctx, status, siteId)} />;
}

export function ExpansionView({ x: { ctx: { go }, siteId, act, issue, gate, pa, fresh, d, chosen, out, setOut, setAt, total, flow, none, propose, add, dismiss } }) {
  let panel;
  if (flow.running) panel = <FlowRunning flow={flow} siteId={siteId} />;
  else if (!gate.allowed) panel = <ActionPanel tone="warn" title="Chưa thể mở rộng chủ đề" text={`Cần: ${gate.missing.join('; ').toLowerCase()}.`} primary={!gate.verified ? { label: 'Mở kho từ khóa', onClick: () => go('foundation', 'main', { siteId }), testId: 'expand-keywords' } : { label: 'Tạo nền ban đầu', onClick: () => go('master-strategy', 'initial', { siteId }) }} testId="expand-locked" />;
  else if (!fresh.length) panel = <ActionPanel title={flow.failed ? 'Lượt đề xuất chưa xong' : none ? 'Agent chưa thấy cần mở rộng' : 'Chưa có đề xuất bổ sung'} tone={flow.failed ? 'warn' : ''} text={<>{flow.failed ? flow.error : none || 'Agent đọc Skill Map, Topic, Tag, số từ khóa, Topical Map, chiến lược và Google Search Console, rồi đề xuất mở rộng nhóm kiến thức hoặc đào sâu Topic.'}{issue && <span className="p2-note" data-p2-blocked={issue.code}> <b>Nút đang khóa:</b> {issue.text}</span>}</>} primary={{ label: act.busy === 'propose' ? 'Agent đang đề xuất…' : flow.failed ? 'Thử lại' : none ? 'Đề xuất lại' : 'Đề xuất mở rộng Skill Map', onClick: propose, disabled: !!act.busy || !!issue, title: issue ? issue.text : undefined, testId: 'expand-propose' }} testId="expand-empty" />;
  else panel = <ActionPanel title={fresh.length === 1 ? 'Một chủ đề mới cần bạn quyết định' : `${fresh.length} chủ đề mới cần bạn quyết định`} secondary={{ label: act.busy === 'dismiss' ? 'Đang bỏ…' : 'Bỏ đề xuất', onClick: dismiss, disabled: !!act.busy, testId: 'expand-dismiss' }} text="Chỉ thêm chủ đề mới. Chủ đề đã duyệt, từ khóa đã áp dụng và lượt khảo sát giữ nguyên." primary={{ label: act.busy === 'add' ? 'Đang thêm…' : `Thêm ${chosen.length} chủ đề`, onClick: add, disabled: !!act.busy || !chosen.length, testId: 'expand-add' }} testId="expand-ready" />;
  return (
    <>
      <FlowSteps flow={flow} />
      {panel}
      {act.error && <div className="p2-inline-err" data-p2-error="expand">{act.error}</div>}
      {act.notice && <div className="p2-note" data-p2-note="expand">{act.notice}</div>}
      {gate.allowed && d && (
        <>
          {fresh.length > 1 && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{fresh.map((x, i) => <button key={x.name} type="button" className={`p2-mod${x === d ? ' on' : ''}`} onClick={() => setAt(i)} data-p2-expand-pick={i}>{out.includes(x.name) ? <s>{x.name}</s> : x.name}</button>)}</div>}
          <div className="p2-grid-wide">
            <Card title={d.name} testId="expand-topic">
              <KV items={[
                ...(d.focus ? [{ label: 'Loại mở rộng', value: <Badge tone="info">{d.focus}</Badge>, testId: 'expand-kind' }] : []),
                { label: 'Vì sao Agent đề xuất', value: d.reason || d.goal ? <Readable text={d.reason || d.goal} /> : null, plain: true, empty: 'Không ghi lý do', testId: 'expand-reason' },
                { label: 'Truy vấn đại diện', value: (d.keywords_hint || []).length ? d.keywords_hint.slice(0, 12).join(', ') : null, plain: true, empty: '—' },
                { label: 'Phạm vi nội dung', value: d.content_scope || d.limits || null, plain: true, empty: '—' },
                { label: 'Ý tưởng nội dung', value: (d.content_ideas || []).length ? d.content_ideas.join(' · ') : null, plain: true, empty: '—' },
                ...(pa.idea_warnings || []).filter((w) => w.direction === d.name).map((w) => ({ label: 'Cảnh báo ý tưởng', value: w.message, plain: true, testId: 'expand-idea-warning' })),
              ]} />
              {fresh.length > 1 && <label className="p2-note" style={{ display: 'block', marginTop: 8 }}><input type="checkbox" checked={!out.includes(d.name)} onChange={(e) => setOut(e.target.checked ? out.filter((x) => x !== d.name) : [...out, d.name])} data-p2-act="expand-choose" /> Thêm chủ đề này vào chiến lược</label>}
            </Card>
            <Card title="Tác động dự kiến" testId="expand-impact">
              <KV items={[
                { label: 'Chủ đề đang dùng', value: total != null ? `${total} → ${total + chosen.length}` : `+${chosen.length}` },
                { label: 'Chủ đề bị thay thế', value: 'Không có' },
                { label: 'Kho từ khóa đã áp dụng', value: 'Giữ nguyên' },
                { label: 'Dựa trên khoảng trống bằng chứng', value: (d.depends_on_gaps || []).length ? `${d.depends_on_gaps.length} mục` : 'Không', plain: true },
              ]} />
              {(pa.already_in_registry || []).length > 0 && <div className="p2-note" style={{ marginTop: 8 }}>Đã có trong chiến lược (bỏ qua): {pa.already_in_registry.map((e) => e.name).join(', ')}</div>}
            </Card>
          </div>
        </>
      )}
    </>
  );
}
