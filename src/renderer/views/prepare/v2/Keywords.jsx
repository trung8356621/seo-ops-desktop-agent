import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, unwrap, useAction, useResource, useStore } from './data';
import { ActionPanel, Advanced, Bar, Badge, Card, KV, LoadState, Rows, SiteSelect, Stat, Table, Title, day, fmt } from './ui';
import { autoAllowPlan, coverageMissing, coverageSummary, kfCounts, kfFromStatus, ownerGroups, ownerPendingText, ownerQueueState, pct } from './model.mjs';
import { applyFoundationUntilDone, withApplyLock } from '../../../foundation-apply';
import { FoundationView, SkillMapStructure } from '../../FoundationView';
import { NodeRows, SkillMapCard } from './SkillMap';
import { CatalogGrid, HistoryScreen, KeywordSteps, KeywordTabs, KeywordsTable, TagsScreen, TopicsScreen } from './KeywordScreens';
import { providerProblem } from '../../../providerChoice.mjs';
import { Back } from './industryUi';
import { KeywordStoreModule } from './KeywordStore';

/**
 * 5 · Kho từ khóa. The pages of the Manager (cluster, website, lookup) are in KeywordStore.jsx.
 * This file: the tools of the survey per website: classification, review, apply, verify and coverage.
 * 5a · Cần bạn quyết định (grouped exceptions) · 5b · Duyệt theo nhóm · 5c · Áp dụng và xác minh · 5d · Độ phủ.
 * Tabs: the read-only screens (Topical Map, keywords, Canonical Tag, history) are in KeywordScreens.jsx.
 * Only real exceptions reach the Owner: auto-approved proposals are never counted as waiting. Coverage that was
 * not surveyed is "Chưa khảo sát", never 0%.
 */

/** The tools of the survey, opened from "Nâng cao" of a website. */
function AdvancedTools({ ctx }) {
  const { nav, cluster, ws } = ctx;
  const rows = cluster ? cluster.sites : ws.rows;
  const siteId = nav.params.siteId ?? ctx.siteId ?? (rows[0] && rows[0].site_id);
  const row = rows.find((r) => r.site_id === Number(siteId)) || null;
  const st = useResource(siteId != null ? `fnd:status:${siteId}` : null, () => unwrap(api.foundation.status(siteId)));
  const runRef = st.data && st.data.run_ref;
  // One read of the whole Owner queue (every page) feeds the counters, the groups and the apply screen.
  const queues = useOwnerQueue(siteId, runRef);
  const sites = rows.map((r) => ({ site_id: r.site_id, domain: r.domain }));
  const pick = (id) => { ctx.selectSite(id); ctx.go('foundation', nav.screen === 'group' ? 'queue' : nav.screen, { siteId: id }); };
  const right = <SiteSelect sites={sites} value={row ? row.site_id : null} onChange={pick} testId="keywords" />;
  const crumbs = [{ label: 'Khảo sát từ khóa', onClick: nav.screen !== 'survey' ? () => ctx.go('foundation', 'survey', { siteId }) : null }];
  if (!row) return <><Title crumbs={crumbs} right={right} /><Card><div className="p2-empty">Chọn website.</div></Card></>;
  if (!st.data) return <><Title crumbs={crumbs} right={right} testId="keywords" /><LoadState state={st.status === 'error' ? st : { status: 'loading' }} what="kho từ khóa" onRetry={st.reload} testId="keywords" /></>;
  const k = kfFromStatus(st.data);
  // Counters exist only once the whole queue is read (same source for the queue, the main screen and Apply).
  const oq = ownerQueueState(queues);
  const q = oq.state === 'ready' ? kfCounts(st.data, queues.data.queues, queues.data) : null;
  const p = { ctx, row, st, queues, oq, k, q, crumbs, right, siteId: row.site_id, runRef };
  const Screen = { queue: Queue, group: Group, apply: Apply, coverage: Coverage, topics: TopicsScreen, keywords: KeywordsTable, tags: TagsScreen, history: HistoryScreen }[nav.screen] || KeywordsMain;
  return <><Back label={`kho từ khóa của ${row.domain}`} onClick={() => ctx.go('foundation', 'main', { siteId: row.site_id })} /><KeywordTabs screen={nav.screen} onGo={(id) => ctx.go('foundation', id, { siteId: row.site_id })} /><Screen key={`${nav.screen}:${row.site_id}`} {...p} /></>;
}

const TOOL_SCREENS = ['survey', 'queue', 'group', 'apply', 'coverage', 'topics', 'keywords', 'tags', 'history'];
export function KeywordsModule({ ctx }) {
  return TOOL_SCREENS.includes(ctx.nav.screen) ? <AdvancedTools ctx={ctx} /> : <KeywordStoreModule ctx={ctx} />;
}

function Legacy({ ctx, siteId, label = 'Công cụ ít dùng (khảo sát lại, xem từng từ khóa, xuất audit, đo tốc độ)', open = false }) {
  return (
    <Advanced label={label} testId="keywords-legacy" open={open}>
      {() => <FoundationView siteId={siteId} dataLanguage={ctx.dataLanguage} provider={ctx.provider} providers={ctx.providers} siteLabel={ctx.siteLabel} onGo={(t) => ctx.go(t)} onUnlocked={ctx.onLifecycleChanged} />}
    </Advanced>
  );
}

/** The tools used while running the site: open here, one at a time, read only when opened. The rest stays in Legacy. */
const TOOLS = [
  ['tree', 'Cây kỹ năng và từ khóa'],
];
function Tools({ ctx, siteId, runRef }) {
  const [open, setOpen] = useState(null);
  return (
    <Card title="Công cụ" testId="keywords-tools">
      <div className="p2-tools">
        {TOOLS.map(([id, label]) => <button key={id} type="button" className={`p2-btn ghost${open === id ? ' on' : ''}`} aria-expanded={open === id} disabled={id === 'tree' && !runRef} title={id === 'tree' && !runRef ? 'Cần một lượt khảo sát từ khóa' : undefined} onClick={() => setOpen(open === id ? null : id)} data-p2-tool={id}>{label}</button>)}
        <button type="button" className="p2-btn ghost" onClick={() => ctx.go('quarantine')} data-p2-tool="quarantine">Từ khóa cách ly</button>
        <button type="button" className="p2-btn ghost" onClick={() => ctx.go('master-strategy', 'main', { siteId })} data-p2-tool="strategy">Chiến lược chủ đề</button>
      </div>
      {open === 'tree' && runRef && <div className="p2-legacy"><SkillMapStructure key={`tree-${siteId}`} siteId={siteId} runRef={runRef} refreshKey={0} /></div>}
    </Card>
  );
}

/** Coverage reads of one website: metrics and the strategy in effect (same cache keys as the other screens). */
function useCoverage(siteId, status) {
  const metrics = useResource(`fnd:metrics:${siteId}`, () => unwrap(api.foundation.metrics(siteId)));
  const strat = useResource(`fnd:strategy:${siteId}`, () => unwrap(api.foundation.strategy(siteId)));
  return { metrics, strat, sum: metrics.data ? coverageSummary(status, metrics.data) : null };
}

/** Owner pending: the whole queue's count once read; null while loading or failed (no fallback counter). */
const ownerPendingOf = (oq) => (oq.state === 'ready' || oq.state === 'idle' ? oq.total : null);

function useOwnerQueue(siteId, runRef) {
  return useResource(siteId != null && runRef ? `fnd:ownerq:${siteId}:${runRef}` : null, () => unwrap(api.foundation.reviewQueue(siteId, runRef)));
}

function KeywordsMain({ ctx, st, queues, oq, k, q, crumbs, right, siteId, runRef }) {
  const { go } = ctx;
  const s = st.data;
  const { metrics, strat, sum } = useCoverage(siteId, s);
  const unlocked = !!(s.strategy_init && (s.strategy_init.state === 'confirmed' || s.strategy_init.can_start_keyword_audit));
  const pending = ownerPendingOf(oq);
  const auto = q ? q.autoApproved + (q.caseStudyAuto || 0) : null;
  const settled = !!q && k.applied > 0 && !q.autoApproved && !q.ownerApproved;
  const readyToApply = k.approved > 0;
  let panel;
  if (!unlocked && !k.applied) panel = <ActionPanel tone="warn" title="Cần chiến lược đã xác nhận" text="Kho từ khóa khảo sát và phân loại theo chiến lược chủ đề của website." primary={{ label: 'Mở chiến lược', onClick: () => go('master-strategy', 'main', { siteId }) }} testId="keywords-locked" />;
  else if (pending == null) panel = null; // the review card shows Đang tải… or the error with Retry
  else if (pending > 0) panel = <ActionPanel title={`${fmt(pending)} từ khóa cần bạn quyết định`} text="Agent đã gom các trường hợp cần bạn thành nhóm." primary={{ label: 'Xem nhóm cần duyệt', onClick: () => go('foundation', 'queue', { siteId }), testId: 'keywords-queue' }} testId="keywords-pending" />;
  else if (q && q.agentPending > 0) panel = <ActionPanel title={`Agent cần phân tích thêm ${fmt(q.agentPending)} từ khóa`} text="Chưa đủ căn cứ để tự cho phép. Không cần bạn duyệt từng mục." primary={{ label: 'Mở', onClick: () => go('foundation', 'queue', { siteId }), testId: 'keywords-agent' }} testId="keywords-agent" />;
  else if (readyToApply) panel = <ActionPanel title={`Sẵn sàng áp dụng ${fmt(k.approved)} từ khóa`} text={auto ? `Agent đã tự duyệt ${fmt(auto)} đề xuất hợp lệ.` : null} primary={{ label: 'Xem trước khi áp dụng', onClick: () => go('foundation', 'apply', { siteId }), testId: 'keywords-apply' }} testId="keywords-ready" />;
  else panel = <ActionPanel title="Không có từ khóa nào cần bạn duyệt" text={auto ? `Agent đã tự duyệt ${fmt(auto)} đề xuất hợp lệ.` : k.verified ? 'Kho từ khóa đã áp dụng và xác minh.' : null} testId="keywords-clear" />;
  const byState = (s.coverage && s.coverage.by_state) || {};
  // Apply only touches the proposals that change something; the rest was surveyed and kept as it is.
  const kept = Number(byState.evaluated) || 0;
  return (
    <>
      <Title crumbs={crumbs} right={right} sub={[`Đã áp dụng ${fmt(k.applied)} thay đổi`, k.total != null ? `Khảo sát ${fmt(k.surveyed ?? 0)}/${fmt(k.total)}` : 'Chưa khảo sát', k.verified ? `Đã xác minh${k.verifiedAt ? ` ${day(k.verifiedAt)}` : ''}` : 'Chưa xác minh']} testId="keywords" />
      <KeywordSteps k={k} q={q} ownerPending={pending} byState={byState} queueFailed={oq.state === 'error'} />
      {panel}
      <div className="p2-grid2">
        <Card title="Kết quả khảo sát" testId="keywords-survey" link={{ label: 'Xem chi tiết', onClick: () => go('foundation', 'coverage', { siteId }) }}>
          <div className="p2-stats">
            <Stat label="Đã khảo sát" value={k.surveyed} display={k.total != null ? `${fmt(k.surveyed ?? 0)}/${fmt(k.total)}` : 'Chưa khảo sát'} bar={k.total ? <Bar value={k.surveyed || 0} total={k.total} /> : null} testId="kw-surveyed" />
            <Stat label="Đã áp dụng" value={k.applied} display={k.applied || kept ? `${fmt(k.applied)} thay đổi · ${fmt(kept)} giữ nguyên` : 'Chưa áp dụng'} onClick={() => go('foundation', 'apply', { siteId })} testId="kw-applied" />
            <Stat label="Độ phủ thực tế" value={sum ? sum.actual.ratio : null} display={!sum ? (metrics.status === 'error' ? 'Chưa đọc được' : 'Đang tải…') : sum.actual.ratio == null ? sum.actual.pendingLabel : `${fmt(sum.actual.numerator)}/${fmt(sum.actual.denominator)} chủ đề · ${pct(sum.actual.ratio)}%`} bar={sum && sum.actual.ratio != null ? <Bar value={sum.actual.numerator} total={sum.actual.denominator} tone="green" /> : null} onClick={() => go('foundation', 'coverage', { siteId })} testId="kw-coverage" />
          </div>
        </Card>
        <Card title="Kết quả xét duyệt" testId="keywords-review">
          {(oq.state === 'loading' || oq.state === 'error') && <LoadState state={oq.state === 'error' ? queues : { status: 'loading' }} what="hàng chờ xét duyệt" onRetry={queues.reload} testId="keywords-queues" />}
          {!s.run_ref && <div className="p2-empty">Chưa có lượt khảo sát.</div>}
          {q && (
            <div className="p2-stats">
              <Stat label="Tổng đề xuất" value={q.proposals} display={`${fmt(q.proposals)} mục`} testId="kw-proposals" />
              <Stat label="Cần bạn quyết định" value={q.ownerPending} display={<Badge tone={q.ownerPending ? 'warn' : ''}>{fmt(q.ownerPending)} mục</Badge>} onClick={q.ownerPending ? () => go('foundation', 'queue', { siteId }) : null} testId="kw-owner" />
              {q.agentPending > 0 && <Stat label="Agent cần phân tích thêm" value={q.agentPending} display={<Badge>{fmt(q.agentPending)} mục</Badge>} onClick={() => go('foundation', 'queue', { siteId })} testId="kw-agent" />}
              {q.parked > 0 && <Stat label="Tạm chưa sử dụng" value={q.parked} display={<Badge>{fmt(q.parked)} mục</Badge>} testId="kw-parked" />}
              {/* The queue counts only what still waits for Apply: once all of it is applied a "0 mục" would read as "nobody decided". */}
              {settled ? <Stat label="Đã duyệt và áp dụng" value={k.applied} display={<Badge tone="ok">{fmt(k.applied)} mục</Badge>} onClick={() => go('foundation', 'history', { siteId })} testId="kw-settled" />
                : <Stat label="Agent tự duyệt" value={q.autoApproved} display={<Badge tone="ok">{fmt(q.autoApproved)} mục</Badge>} testId="kw-auto" />}
              {(q.caseStudyAuto > 0 || q.caseStudyPending > 0) && <Stat label="Case Study tự duyệt" value={q.caseStudyAuto} display={<Badge tone="ok">{fmt(q.caseStudyAuto)} mục</Badge>} testId="kw-case" />}
              {!settled && <Stat label="Bạn đã duyệt" value={q.ownerApproved} display={`${fmt(q.ownerApproved)} mục`} testId="kw-owner-approved" />}
              <Stat label="Đề xuất cách ly" value={q.quarantine} display={`${fmt(q.quarantine)} mục`} testId="kw-quarantine" />
            </div>
          )}
        </Card>
      </div>
      {sum && sum.available
        ? <SkillMapCard key={siteId} ctx={ctx} status={s} siteId={siteId} sum={sum} strategy={strat.data} onDetail={() => go('foundation', 'coverage', { siteId })} />
        : sum ? <ActionPanel {...coverageMissing(s, metrics.data)} testId="skill-map-missing" />
        : <LoadState state={metrics.status === 'ready' ? null : metrics} what="bản đồ kỹ năng" onRetry={metrics.reload} testId="skill-map" />}
      <Tools ctx={ctx} siteId={siteId} runRef={runRef} />
      <Legacy ctx={ctx} siteId={siteId} />
    </>
  );
}

/** The Agent's second look (tracked in Main: it goes on, and is found again, when the screen changes). */
function useSemanticReview({ siteId, runRef, dataLanguage, provider, onDone }) {
  const [task, setTask] = useState(null);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    let live = true;
    setTask(null);
    unwrap(api.foundation.taskStatus(siteId, 'semantic-review')).then((s) => { if (live && s) setTask(s); }).catch(() => {});
    const off = api.onEvent((ev) => { if (ev.type === 'foundation.task' && ev.kind === 'semantic-review' && ev.siteId === siteId) setTask(ev.state); });
    return () => { live = false; if (typeof off === 'function') off(); };
  }, [siteId]);
  const run = useCallback(async () => {
    try { await unwrap(api.foundation.semanticReview({ siteId, runRef, dataLanguage, provider })); } catch (e) {
      setTask((t) => (t && t.status !== 'running' ? t : { status: 'failed', error: e.message })); // refused before it started
    }
    done.current(); // finished or interrupted: every part already saved counts
  }, [siteId, runRef, dataLanguage, provider]);
  const stop = useCallback(() => unwrap(api.foundation.taskCancel(siteId, 'semantic-review')).catch(() => {}), [siteId]);
  return { task: task && (!task.runRef || task.runRef === runRef) ? task : null, run, stop };
}

function AgentReview({ plan, review, issue, blocked }) {
  const t = review.task;
  const running = !!t && t.status === 'running';
  const p = (t && t.progress) || {};
  if (running) {
    return <ActionPanel testId="agent-review-running" title="Agent đang phân tích tiếp" text={p.total ? `Đã xong ${fmt(p.answered || 0)}/${fmt(p.total)}. Kết quả được lưu theo từng phần.` : 'Đang chuẩn bị dữ liệu.'} secondary={{ label: 'Dừng', onClick: review.stop }} />;
  }
  if (!plan || !plan.agent) return null;
  return (
    <ActionPanel testId="agent-review" title={`Agent cần phân tích thêm ${fmt(plan.agent)} từ khóa`}
      text={<>{plan.agentReasons.slice(0, 3).map((r) => `${r.label} (${fmt(r.count)})`).join(' · ')}. Không cần bạn duyệt; mục nào Agent đối chiếu xong vẫn chưa rõ sẽ tạm chưa sử dụng, kèm lý do.{t && t.status === 'failed' && t.error ? <span className="p2-inline-err" data-p2-error="agent-review"> {t.error}</span> : null}{issue || blocked ? <span className="p2-note" data-p2-blocked={issue ? issue.code : 'busy'}> <b>Nút đang khóa:</b> {issue ? issue.text : 'Một thao tác khác trên kho từ khóa đang chạy, chờ xong.'}</span> : null}</>}
      primary={{ label: 'Để Agent phân tích tiếp', onClick: review.run, disabled: !!issue || blocked, title: issue ? issue.text : undefined, testId: 'agent-review' }} />
  );
}

function Queue({ ctx, queues: items, oq, crumbs, right, siteId, runRef }) {
  const { go } = ctx;
  const act = useAction();
  const store = useStore();
  const agentPending = oq.state === 'ready' ? kfCounts(null, items.data.queues, items.data).agentPending : 0;
  const review = useSemanticReview({ siteId, runRef, dataLanguage: ctx.dataLanguage, provider: ctx.provider, onDone: () => store.invalidateSite(siteId) });
  // Read once per run, only while something waits. An older backend without the route simply shows no offer.
  const preview = useResource(oq.state === 'ready' && (oq.total > 0 || agentPending > 0) && runRef ? `fnd:autoallow:${siteId}:${runRef}` : null, () => unwrap(api.foundation.autoAllowPreview(siteId, runRef)));
  const plan = preview.status === 'error' ? null : autoAllowPlan(preview.data);
  const runAuto = () => act.run('auto', async () => { const r = await unwrap(api.foundation.autoAllow(siteId, runRef)); store.invalidateSite(siteId); return r; }, 'Đã xử lý các đề xuất thông thường. Chưa áp dụng vào kho từ khóa.');
  const ready = oq.state === 'ready';
  const groups = useMemo(() => ownerGroups(ready ? items.data.items : null), [ready, items.data]);
  const total = ready ? oq.total : null;
  const partial = ready && !oq.complete;
  const max = Math.max(1, ...groups.byReason.map((r) => r.count));
  return (
    <>
      <Title crumbs={[...crumbs, { label: 'Cần bạn quyết định' }]} right={right} testId="keywords-queue" />
      <LoadState state={oq.state === 'loading' ? { status: 'loading' } : oq.state === 'error' ? items : null} what="hàng chờ" onRetry={items.reload} testId="keywords-pending" />
      {items.status === 'idle' && <Card><div className="p2-empty">Chưa có lượt khảo sát.</div></Card>}
      {act.error && <div className="p2-inline-err" data-p2-error="auto-allow">{act.error}</div>}
      {act.notice && <div className="p2-note" data-p2-notice="auto-allow">{act.notice}</div>}
      {ready && plan && plan.handled > 0 && (
        <ActionPanel title={`${fmt(plan.handled)} đề xuất đã đủ căn cứ, không cần bạn duyệt từng mục`} testId="auto-allow"
          text={[`Tự cho phép ${fmt(plan.auto)}`, plan.corrected ? `tự sửa ${fmt(plan.corrected)}` : null, plan.kept ? `giữ duyệt cũ ${fmt(plan.kept)}` : null, plan.refused ? `giữ từ chối cũ ${fmt(plan.refused)}` : null, plan.parked ? `tạm chưa sử dụng ${fmt(plan.parked)}` : null, plan.agent ? `Agent cần phân tích thêm ${fmt(plan.agent)}` : null, `còn ${fmt(plan.exceptions)} ngoại lệ cần bạn`].filter(Boolean).join(' · ') + '. Chưa áp dụng vào kho từ khóa.'}
          primary={{ label: act.busy === 'auto' ? 'Đang xử lý…' : 'Để hệ thống tự xử lý', onClick: runAuto, disabled: !!act.busy || !oq.usable, testId: 'auto-allow' }} />
      )}
      {ready && <AgentReview plan={plan} review={review} issue={providerProblem({ provider: ctx.provider, providers: ctx.providers })} blocked={!!act.busy} />}
      {ready && (groups.groups.length === 0
        ? <ActionPanel title="Không có từ khóa nào cần bạn duyệt" text={plan && plan.agent ? 'Phần còn lại đang chờ Agent, không phải việc của bạn.' : 'Các đề xuất hợp lệ đã được agent tự duyệt.'} secondary={{ label: 'Quay lại', onClick: () => go('foundation', 'survey', { siteId }) }} testId="queue-empty" />
        : <ActionPanel title={`${fmt(total)} từ khóa được gom thành ${groups.groups.length} nhóm`} tone={partial ? 'warn' : ''} text={partial ? `Mới đọc được ${fmt(groups.total)}/${fmt(total)} từ khóa; các nhóm chưa đủ.` : 'Các đề xuất hợp lệ khác đã được agent tự duyệt.'} secondary={{ label: 'Lịch sử', onClick: () => go('foundation', 'history', { siteId }), testId: 'queue-history' }} primary={{ label: 'Xem nhóm đầu tiên', ghost: !!(plan && plan.handled), onClick: () => go('foundation', 'group', { siteId, group: groups.groups[0].key }), testId: 'queue-first' }} testId="queue" />)}
      {ready && groups.groups.length > 0 && (
        <div className="p2-grid2">
          <Card title={`Lý do cần bạn quyết định · ${fmt(groups.total)} từ khóa`} testId="queue-reasons">
            <div className="p2-stats">{groups.byReason.map((r) => <Stat key={r.label} label={r.label} value={r.count} bar={<Bar value={r.count} total={max} />} testId={`reason-${r.label}`} />)}</div>
          </Card>
          <Card title="Agent cần bạn quyết định gì?" testId="queue-groups">
            <Rows items={groups.groups.map((g) => ({ key: g.key, main: `${g.label}${g.topic ? ` · ${g.topic}` : ''}`, side: `${g.items.length} từ khóa`, onClick: () => go('foundation', 'group', { siteId, group: g.key }) }))} testId="groups" />
          </Card>
        </div>
      )}
      <Legacy ctx={ctx} siteId={siteId} label="Duyệt từng từ khóa (giao diện đầy đủ)" />
    </>
  );
}

function Group({ ctx, queues: items, oq, crumbs, right, siteId, runRef }) {
  const { go, nav } = ctx;
  const ready = oq.state === 'ready';
  const groups = useMemo(() => ownerGroups(ready ? items.data.items : null), [ready, items.data]);
  const g = groups.groups.find((x) => x.key === nav.params.group) || null;
  const [excluded, setExcluded] = useState(() => new Set());
  const act = useAction();
  const store = useStore();
  const done = () => { store.invalidateSite(siteId); };
  const ids = g ? g.items.filter((it) => !excluded.has(it.ledger_id)).map((it) => it.ledger_id) : [];
  const decide = (approve, list = ids) => act.run(approve ? 'approve' : 'reject', async () => {
    // The IPC accepts up to 1000 ids per call; a group of any size is decided in chunks.
    for (let i = 0; i < list.length; i += 500) {
      const part = list.slice(i, i + 500);
      await unwrap(api.foundation.decide(siteId, runRef, part.length === 1 ? { ledgerId: part[0] } : { ledgerIds: part }, approve));
    }
    done();
  }, approve ? `Đã duyệt ${list.length} từ khóa.` : `Đã từ chối ${list.length} từ khóa.`);
  const title = [...crumbs, { label: 'Duyệt theo nhóm', onClick: () => go('foundation', 'queue', { siteId }) }];
  if (!ready) return <><Title crumbs={title} right={right} /><LoadState state={oq.state === 'error' ? items : { status: 'loading' }} what="nhóm từ khóa" onRetry={items.reload} testId="group" /></>;
  if (!g) return <><Title crumbs={title} right={right} /><ActionPanel title="Nhóm này đã được xử lý" secondary={{ label: 'Quay lại hàng chờ', onClick: () => go('foundation', 'queue', { siteId }) }} testId="group-gone" />{act.notice && <div className="p2-note">{act.notice}</div>}</>;
  return (
    <>
      <Title crumbs={[...crumbs, { label: g.label }]} right={right} sub={[`${g.items.length} từ khóa`, g.topic ? `Chủ đề agent đề xuất: ${g.topic}` : null]} testId="keywords-group" />
      {g.quarantine
        ? <ActionPanel tone="warn" title="Đề xuất cách ly: duyệt từng từ khóa" text="Cách ly loại từ khóa khỏi kho; mỗi từ khóa cần quyết định riêng." secondary={{ label: 'Quay lại', onClick: () => go('foundation', 'queue', { siteId }) }} testId="group-quarantine" />
        : <ActionPanel title={g.topic ? `Agent đề xuất giữ nhóm này tại ${g.topic}` : `Agent đề xuất duyệt nhóm ${g.label.toLowerCase()}`} secondary={{ label: act.busy === 'reject' ? 'Đang từ chối…' : 'Từ chối nhóm', onClick: () => decide(false), disabled: !ids.length || !!act.busy || !oq.usable, testId: 'group-reject' }} text="Có thể tách từ khóa khỏi nhóm trước khi duyệt." primary={{ label: act.busy === 'approve' ? 'Đang duyệt…' : `Duyệt ${ids.length} từ khóa`, onClick: () => decide(true), disabled: !ids.length || !!act.busy || !oq.usable, testId: 'group-approve' }} testId="group" />}
      {act.error && <div className="p2-inline-err" data-p2-error="group">{act.error}</div>}
      {act.notice && <div className="p2-note" data-p2-notice="group">{act.notice}</div>}
      <Card title="Từ khóa trong nhóm" testId="group-items">
        <Table testId="group-items" rowKey={(r) => r.ledger_id} rows={g.items} columns={[
          { key: 'phrase', label: 'Từ khóa', strong: true, render: (r) => <span className={excluded.has(r.ledger_id) ? 'p2-diff-old' : ''}>{r.phrase}</span> },
          { key: 'topic', label: 'Chủ đề', render: (r) => (r.agent_proposal && r.agent_proposal.topic_name) || (r.topic && r.topic.name) || '—' },
          { key: 'intent', label: 'Ý định', render: (r) => r.article_type || r.page_type || '—' },
          { key: 'act', label: 'Thao tác', render: (r) => (g.quarantine
            ? <span style={{ display: 'flex', gap: 12 }}><button type="button" className="p2-link" disabled={!!act.busy || !oq.usable} onClick={() => decide(true, [r.ledger_id])} data-p2-q-approve={r.ledger_id}>Cách ly</button><button type="button" className="p2-link" disabled={!!act.busy || !oq.usable} onClick={() => decide(false, [r.ledger_id])} data-p2-q-reject={r.ledger_id}>Giữ lại</button></span>
            : <button type="button" className="p2-link" onClick={() => setExcluded((cur) => { const n = new Set(cur); if (n.has(r.ledger_id)) n.delete(r.ledger_id); else n.add(r.ledger_id); return n; })} data-p2-split={r.ledger_id}>{excluded.has(r.ledger_id) ? 'Đưa lại vào nhóm' : 'Tách khỏi nhóm ›'}</button>) },
        ]} />
      </Card>
    </>
  );
}

function Apply({ ctx, st, queues, oq, k, q, crumbs, right, siteId, runRef }) {
  const { go } = ctx;
  const s = st.data;
  const act = useAction();
  const store = useStore();
  const lock = useRef(false);
  const [progress, setProgress] = useState(null);
  const report = s.apply_report || null;
  const checks = (report && report.checks) || null;
  const pending = ownerPendingOf(oq);
  const activeV = s.strategy && s.strategy.active_version;
  const apply = () => withApplyLock(lock, () => act.run('apply', async () => {
    const r = await applyFoundationUntilDone({ apply: () => unwrap(api.foundation.apply(siteId, runRef)), refresh: () => unwrap(api.foundation.status(siteId)), initialStatus: s, onProgress: setProgress });
    store.invalidateSite(siteId);
    return r;
  }, 'Đã áp dụng. Xác minh chạy tự động khi áp dụng xong.'));
  const verify = () => act.run('verify', async () => { await unwrap(api.foundation.verify(siteId, runRef)); store.invalidateSite(siteId); }, 'Đã chạy xác minh.');
  const n = k.approved;
  return (
    <>
      <Title crumbs={[...crumbs, { label: 'Áp dụng và xác minh' }]} right={right} testId="keywords-apply" />
      {n > 0
        ? <ActionPanel title={`Sẵn sàng áp dụng ${fmt(n)} từ khóa`} text={pending ? 'Vẫn còn từ khóa chờ bạn quyết định; chúng không được áp dụng lần này.' : null} tone={pending ? 'warn' : ''} secondary={{ label: 'Quay lại', onClick: () => go('foundation', 'survey', { siteId }) }} primary={{ label: act.busy === 'apply' ? `Đang áp dụng ${progress ? `${progress.processed}/${progress.total}` : ''}…` : `Áp dụng ${fmt(n)} từ khóa`, onClick: apply, disabled: !!act.busy || !runRef || !oq.usable, title: oq.usable ? null : 'Chờ tải xong hàng chờ', arrow: false, testId: 'apply' }} testId="apply-ready" />
        : <ActionPanel title={k.verified ? 'Kho từ khóa đã áp dụng và xác minh' : k.applied ? 'Đã áp dụng, chưa xác minh' : 'Chưa có từ khóa để áp dụng'} secondary={{ label: 'Quay lại', onClick: () => go('foundation', 'survey', { siteId }) }} primary={k.applied && runRef ? { label: act.busy === 'verify' ? 'Đang xác minh…' : 'Chạy xác minh', onClick: verify, disabled: !!act.busy || !oq.usable, testId: 'verify' } : null} testId="apply-none" />}
      {(oq.state === 'loading' || oq.state === 'error') && <LoadState state={oq.state === 'error' ? queues : { status: 'loading' }} what="hàng chờ xét duyệt" onRetry={queues.reload} testId="apply-queue" />}
      {act.error && <div className="p2-inline-err" data-p2-error="apply">{act.error}</div>}
      {act.notice && <div className="p2-note">{act.notice}</div>}
      <div className="p2-grid-wide">
        <Card title="Kết quả phân loại" testId="apply-classification">
          <KV items={[
            { label: 'Tổng số khảo sát', value: k.total != null ? `${fmt(k.surveyed ?? 0)}/${fmt(k.total)}` : null, empty: 'Chưa khảo sát' },
            { label: 'Tổng đề xuất', value: q ? fmt(q.proposals) : null, empty: '—', testId: 'apply-proposals' },
            { label: 'Đủ điều kiện áp dụng', value: fmt(k.approved), testId: 'apply-ready-count' },
            { label: 'Agent tự duyệt', value: q ? `${fmt(q.autoApproved)}${q.inherited ? ` · ${fmt(q.inherited)} theo quyết định cũ` : ''}` : null, empty: '—' },
            { label: 'Đề xuất cách ly', value: q ? fmt(q.quarantine) : null, empty: '—' },
            { label: 'Chờ Owner quyết định', value: ownerPendingText(oq, fmt), testId: 'apply-pending' },
            { label: 'Đã áp dụng', value: fmt(k.applied) },
            { label: 'Đã xác minh', value: k.verified ? `${fmt(k.applied)} · ${day(k.verifiedAt)}` : null, empty: 'Chưa xác minh', testId: 'apply-verified' },
          ]} />
        </Card>
        <Card title="Kiểm tra trước khi áp dụng" testId="apply-checks">
          <KV items={[
            { label: 'Chiến lược tham chiếu', value: activeV != null ? `Bản đã duyệt v${activeV}` : null, empty: 'Chưa có chiến lược đã duyệt' },
            { label: 'Chiến lược khớp lượt khảo sát', value: (k.reasons || []).includes('strategy_revision_mismatch') ? <Badge tone="warn">Không khớp</Badge> : <Badge tone="ok">Khớp</Badge> },
            { label: 'Ánh xạ chủ đề', value: checks ? <Badge tone={checks.skill_mapping_recorded ? 'ok' : 'warn'}>{checks.skill_mapping_recorded ? 'Đã ghi nhận' : 'Chưa đủ'}</Badge> : null, empty: 'Chưa chạy' },
            { label: 'Xác minh sau khi áp dụng', value: report && report.checked_at ? `${Object.values(checks || {}).every(Boolean) ? 'Đạt' : 'Chưa đạt'} · ${day(report.checked_at)}` : null, empty: 'Chưa chạy', testId: 'apply-verify' },
          ]} />
        </Card>
      </div>
    </>
  );
}

function Coverage({ ctx, st, k, crumbs, right, siteId, runRef }) {
  const { go } = ctx;
  const { metrics, strat, sum } = useCoverage(siteId, st.data);
  const lowest = sum ? sum.nodes.find((r) => r.state === 'actual') || null : null;
  const show = (m) => (m.ratio == null ? m.pendingLabel : `${fmt(m.numerator)}/${fmt(m.denominator)} ${m.unit} · ${pct(m.ratio)}%`);
  const back = { label: 'Quay lại', onClick: () => go('foundation', 'survey', { siteId }) };
  const ql = sum ? sum.quality : {};
  return (
    <>
      <Title crumbs={[...crumbs, { label: 'Skill Map và độ phủ' }]} right={right} testId="keywords-coverage" />
      <LoadState state={metrics.status === 'ready' ? null : metrics} what="độ phủ" onRetry={metrics.reload} testId="coverage" />
      {sum && (!sum.available
        ? <ActionPanel {...coverageMissing(st.data, metrics.data)} secondary={back} testId="coverage-unavailable" />
        : sum.actual.ratio == null
          ? <ActionPanel title={sum.actual.pendingLabel} text="Độ phủ thực tế có số sau khi áp dụng từ khóa." secondary={back} testId="coverage-none" />
          : lowest.numerator < lowest.denominator
            ? <ActionPanel title={`${lowest.name} có độ phủ thấp nhất`} text={`${fmt(lowest.numerator)}/${fmt(lowest.denominator)} chủ đề catalog của nhóm đã có từ khóa áp dụng (${pct(lowest.ratio)}%).`} secondary={back} testId="coverage-lowest" />
            : <ActionPanel title="Mọi chủ đề trong chiến lược đã có từ khóa" text={sum.actual.note} secondary={back} testId="coverage-full" />)}
      {sum && sum.available && <SkillMapCard key={siteId} ctx={ctx} status={st.data} siteId={siteId} sum={sum} strategy={strat.data} />}
      <CatalogGrid ctx={ctx} k={k} siteId={siteId} runRef={runRef} />
      {sum && sum.available && (
        <div className="p2-grid-wide">
          <Card title="Độ phủ thực tế theo nhóm kỹ năng" testId="coverage-rows"><NodeRows sum={sum} /></Card>
          <Card title="Căn cứ của con số" testId="coverage-detail">
            <KV items={[
              { label: 'Cách tính', value: 'Chủ đề catalog có ít nhất 1 từ khóa hợp lệ đã áp dụng / chủ đề catalog đang dùng của nhóm', plain: true },
              { label: 'Chủ đề chưa có từ khóa', value: ql.topicsWithoutKeyword != null ? fmt(ql.topicsWithoutKeyword) : sum.actual.ratio != null ? fmt(sum.actual.denominator - sum.actual.numerator) : null, empty: sum.actual.pendingLabel },
              ...(ql.considered != null ? [{ label: 'Từ khóa gắn được vào chủ đề', value: `${fmt(ql.reaching ?? 0)}/${fmt(ql.considered)}` }] : []),
              { label: 'Nhóm ngoài chiến lược', value: `${sum.nodes.filter((r) => r.state === 'out_of_scope').length} nhóm, không tính là 0%` },
            ]} />
          </Card>
        </div>
      )}
      {sum && (
        <Card title="Tiến độ xử lý từ khóa (không phải độ phủ)" testId="coverage-progress">
          <div className="p2-stats">{sum.progress.map((m) => (
            <Stat key={m.id} label={m.label} value={m.ratio} display={show(m)} muted={m.ratio == null} bar={m.ratio != null ? <Bar value={m.numerator} total={m.denominator} /> : null} testId={`covm-${m.id}`} />
          ))}</div>
        </Card>
      )}
    </>
  );
}
