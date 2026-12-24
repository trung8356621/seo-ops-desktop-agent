import React, { useEffect, useRef, useState } from 'react';
import { api, unwrap, useAction, useResource, useStore } from './data';
import { ActionPanel, Advanced, Badge, Card, KV, LoadState, Rows, SiteSelect, Table, Title, day } from './ui';
import { clusterDirectionsConfirmed, compareTopics, expansionGate, initialConditions, topicFlow } from './model.mjs';
import { MasterStrategyView } from '../../MasterStrategyView';
import { providerProblem } from '../../../providerChoice.mjs';

/**
 * 4 · Chiến lược chủ đề (per website): strategy and topics only.
 * 4a · So sánh phiên bản · 4b · Tạo nền ban đầu (Phase A) · 4c · Mở rộng chủ đề (Phase B, gated).
 * Keyword classification, Skill Map, business profile and always-open forms are not here (Keyword Foundation owns
 * classification and coverage; the full older screen stays under "Công cụ đầy đủ").
 */

export function StrategyModule({ ctx }) {
  const { nav, cluster, ws } = ctx;
  const rows = cluster ? cluster.sites : ws.rows;
  const siteId = nav.params.siteId ?? ctx.siteId ?? (rows[0] && rows[0].site_id);
  const row = rows.find((r) => r.site_id === Number(siteId)) || null;
  const st = useResource(siteId != null ? `fnd:status:${siteId}` : null, () => unwrap(api.foundation.status(siteId)));
  const strat = useResource(siteId != null ? `fnd:strategy:${siteId}` : null, () => unwrap(api.foundation.strategy(siteId)));
  const sites = rows.map((r) => ({ site_id: r.site_id, domain: r.domain }));
  const pick = (id) => { ctx.selectSite(id); ctx.go('master-strategy', nav.screen, { siteId: id }); };
  const right = <SiteSelect sites={sites} value={row ? row.site_id : null} onChange={pick} testId="strategy" />;
  const crumbs = [{ label: 'Chiến lược chủ đề', onClick: nav.screen !== 'main' ? () => ctx.go('master-strategy', 'main', { siteId }) : null }];
  if (!row) return <><Title crumbs={crumbs} right={right} /><Card><div className="p2-empty">Chọn website.</div></Card></>;
  if (!st.data || !strat.data) {
    const bad = st.status === 'error' ? st : strat.status === 'error' ? strat : { status: 'loading' };
    return <><Title crumbs={crumbs} right={right} testId="strategy" /><LoadState state={bad} what="chiến lược của website" onRetry={() => { st.reload(); strat.reload(); }} testId="strategy" /></>;
  }
  const p = { ctx, row, st, strat, crumbs, right, siteId: row.site_id };
  if (nav.screen === 'compare') return <Compare {...p} />;
  if (nav.screen === 'initial') return <Initial {...p} />;
  if (nav.screen === 'expand') return <Expand {...p} />;
  return <StrategyMain {...p} />;
}

const topicsOf = (rev) => ((rev && rev.body && rev.body.directions) || []);

function Legacy({ ctx, siteId, open = false }) {
  return (
    <Advanced label="Công cụ đầy đủ (bản nháp, tỷ lệ bài mới, xuất dữ liệu, lịch sử)" testId="strategy-legacy" open={open}>
      {() => <MasterStrategyView siteId={siteId} dataLanguage={ctx.dataLanguage} provider={ctx.provider} providers={ctx.providers} siteLabel={ctx.siteLabel} onGo={(t) => ctx.go(t)} onLifecycleChanged={ctx.onLifecycleChanged} />}
    </Advanced>
  );
}

/** The Agent's topic proposal of one website. It runs in Main: it goes on, and is found again, when the screen changes. */
function useTopicRun(siteId, onSettled) {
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
    unwrap(api.foundation.runner(siteId)).then((r) => { if (live) take(r); }).catch(() => {});
    const off = api.onEvent((ev) => { if (ev.type === 'foundation.progress' && ev.siteId === siteId && ev.checkpoint) take({ ...ev.checkpoint, live: ev.checkpoint.status === 'running' }); });
    return () => { live = false; if (typeof off === 'function') off(); };
  }, [siteId]);
  return run;
}

function FlowSteps({ flow }) {
  return <ol className="p2-qa-phases p2-flow" data-p2-flow="topics">{flow.steps.map((x) => <li key={x.id} className={`p2-qa-phase ${x.state === 'todo' ? '' : x.state}`} data-p2-flow-step={x.id} data-state={x.state} aria-current={x.state === 'on' ? 'step' : undefined}>{x.state === 'done' ? '✓ ' : `${x.id + 1}. `}{x.label}</li>)}</ol>;
}

/** The running proposal: what the Agent is doing, since when, and Stop. */
function FlowRunning({ flow, siteId }) {
  const at = flow.startedAt ? new Date(flow.startedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : null;
  return <ActionPanel title="Agent đang đề xuất chủ đề" text={`${flow.phase}${at ? ` · bắt đầu ${at}` : ''}. Có thể sang màn hình khác, kết quả được giữ lại ở đây.`} secondary={{ label: 'Dừng', onClick: () => unwrap(api.foundation.orientationsCancel(siteId)).catch(() => {}), testId: 'topics-stop' }} testId="topics-running" />;
}

function ExportMenu({ rev }) {
  const [msg, setMsg] = React.useState(null);
  const copy = async (fmt) => {
    const dirs = topicsOf(rev);
    const text = fmt === 'json' ? JSON.stringify(rev, null, 2) : [`# Chiến lược v${rev.version}`, '', ...dirs.map((d) => `- **${d.name}**${d.goal ? `: ${d.goal}` : ''}`)].join('\n');
    try { await navigator.clipboard.writeText(text); setMsg('Đã chép'); } catch (e) { setMsg(e.message); }
  };
  return (
    <details className="p2-more" data-p2-export="strategy">
      <summary>Xuất dữ liệu ⌄</summary>
      <div style={{ position: 'absolute', right: 0, background: '#fff', border: '1px solid var(--p2-line)', borderRadius: 10, padding: 10, display: 'grid', gap: 6, zIndex: 5, minWidth: 160 }}>
        <button type="button" className="p2-link" onClick={() => copy('md')} data-p2-export-md="1">Chép Markdown</button>
        <button type="button" className="p2-link" onClick={() => copy('json')} data-p2-export-json="1">Chép JSON</button>
        {msg && <span className="p2-note">{msg}</span>}
      </div>
    </details>
  );
}

function StrategyMain({ ctx, row, st, strat, crumbs, right, siteId }) {
  const { go, cluster } = ctx;
  const s = strat.data;
  const active = s.active || null;
  const draft = s.draft || null;
  const gate = expansionGate(st.data);
  const si = st.data.strategy_init || {};
  const proposals = ((si.proposed_additions && si.proposed_additions.new) || []).length;
  const dirOk = cluster ? clusterDirectionsConfirmed(cluster) : null;
  const topics = topicsOf(active).filter((d) => d.status !== 'withdrawn');
  let panel;
  if (!active) panel = <ActionPanel title="Chưa có chiến lược được duyệt" text="Tạo bộ chủ đề ban đầu khi đủ điều kiện." primary={{ label: 'Tạo nền ban đầu', onClick: () => go('master-strategy', 'initial', { siteId }), testId: 'strategy-initial' }} testId="strategy-none" />;
  else if (draft && draft.version !== active.version) panel = <ActionPanel title={`Bản nháp v${draft.version} đang chờ xem xét`} text={dirOk === false ? 'Định hướng mới của cụm chưa được xác nhận.' : null} secondary={{ label: 'Lịch sử phiên bản', onClick: () => go('master-strategy', 'compare', { siteId, history: true }) }} primary={{ label: `So sánh v${active.version} và v${draft.version}`, onClick: () => go('master-strategy', 'compare', { siteId }), testId: 'strategy-compare' }} testId="strategy-draft" />;
  else if (proposals && gate.allowed) panel = <ActionPanel title={`${proposals} chủ đề mới cần bạn quyết định`} secondary={{ label: 'Lịch sử phiên bản', onClick: () => go('master-strategy', 'compare', { siteId, history: true }) }} primary={{ label: 'Xem đề xuất', onClick: () => go('master-strategy', 'expand', { siteId }), testId: 'strategy-expand' }} testId="strategy-proposals" />;
  else panel = <ActionPanel title="Chiến lược đang dùng" text={gate.allowed ? 'Có thể mở rộng chủ đề. Chủ đề đã duyệt giữ nguyên.' : `Mở rộng chủ đề cần: ${gate.missing.join('; ').toLowerCase()}.`} secondary={{ label: 'Lịch sử phiên bản', onClick: () => go('master-strategy', 'compare', { siteId, history: true }) }} primary={gate.allowed ? { label: 'Mở rộng chủ đề', onClick: () => go('master-strategy', 'expand', { siteId }), testId: 'strategy-expand' } : null} testId="strategy-active" />;
  return (
    <>
      <Title crumbs={crumbs} right={right} sub={[active ? `Phiên bản ${active.version} đang dùng` : 'Chưa có phiên bản được duyệt', active ? `${topics.length} chủ đề` : null, dirOk === false ? 'Định hướng mới chưa xác nhận' : null]} testId="strategy" />
      {panel}
      {active && (
        <Card title={`${topics.length} chủ đề đang dùng`} testId="strategy-topics" link={null}>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: -30, marginBottom: 8 }}><ExportMenu rev={active} /></div>
          <Rows items={topics.map((d) => ({ key: d.id || d.name, main: d.name, side: <>{d.goal || ''}{d.status === 'paused' && <> <Badge>Tạm dừng</Badge></>}</> }))} testId="topics" empty="Chưa có chủ đề." />
        </Card>
      )}
      <Legacy ctx={ctx} siteId={siteId} />
    </>
  );
}

function Compare({ ctx, st, strat, crumbs, right, siteId }) {
  const { go, cluster, nav } = ctx;
  const act = useAction();
  const store = useStore();
  const s = strat.data;
  const rows = compareTopics(s.active, s.draft);
  const dirOk = cluster ? clusterDirectionsConfirmed(cluster) : ctx.sources.clusters.data == null ? null : true;
  const history = (s.history || []);
  const activate = () => act.run('activate', async () => { await unwrap(api.foundation.strategyActivate(siteId, s.draft.version)); store.invalidateSite(siteId); go('master-strategy', 'main', { siteId }); }, `Đã dùng bản v${s.draft && s.draft.version}.`);
  return (
    <>
      <Title crumbs={[...crumbs, { label: nav.params.history ? 'Lịch sử phiên bản' : 'So sánh phiên bản' }]} right={right} sub={nav.params.history || !s.draft ? [`${history.length} phiên bản`] : [`Đang dùng v${s.active ? s.active.version : '—'}`, `Bản nháp v${s.draft.version}`, `${rows.filter((r) => r.change !== 'same').length} thay đổi`]} testId="strategy-compare" />
      {s.draft && !nav.params.history && (dirOk
        ? <ActionPanel title={`Bản nháp v${s.draft.version} sẵn sàng`} text="Chủ đề đã duyệt giữ nguyên ID; liên kết với kho từ khóa và kế hoạch được giữ." secondary={{ label: 'Xem lịch sử', onClick: () => go('master-strategy', 'compare', { siteId, history: true }) }} primary={{ label: act.busy ? 'Đang áp dụng…' : `Dùng bản v${s.draft.version}`, onClick: activate, disabled: !!act.busy, testId: 'strategy-activate' }} testId="compare-ready" />
        : dirOk == null ? <ActionPanel title="Chưa biết định hướng cả cụm đã xác nhận chưa" text="Có thể xem thay đổi bên dưới. Nút dùng bản nháp mở khi đọc được định hướng của cụm." secondary={{ label: 'Xem lịch sử', onClick: () => go('master-strategy', 'compare', { siteId, history: true }) }} testId="compare-direction-unknown" />
        : <ActionPanel tone="warn" title="Định hướng cả cụm chưa được xác nhận" text="Bạn cần xác nhận định hướng trước khi dùng chiến lược mới." secondary={{ label: 'Xem lịch sử', onClick: () => go('master-strategy', 'compare', { siteId, history: true }) }} primary={{ label: 'Mở định hướng', onClick: () => go('website-strategy'), testId: 'compare-direction' }} testId="compare-blocked" />)}
      {act.error && <div className="p2-inline-err">{act.error}</div>}
      {!nav.params.history && s.draft && (
        <Card title="Thay đổi trong bản nháp" testId="strategy-diff">
          <Table testId="strategy-diff" rows={rows} columns={[
            { key: 'name', label: 'Nội dung', strong: true },
            { key: 'from', label: `Đang dùng · v${s.active ? s.active.version : '—'}`, render: (r) => (r.from == null ? <span className="p2-note">—</span> : r.from) },
            { key: 'to', label: `Bản nháp · v${s.draft.version}`, render: (r) => (r.to == null ? <span className="p2-note">—</span> : r.to || (r.change === 'added' ? 'Chủ đề mới' : <span className="p2-note">—</span>)) },
            { key: 'change', label: 'Trạng thái', render: (r) => <Badge tone={r.change === 'same' ? '' : r.change === 'added' ? 'info' : r.change === 'removed' ? 'err' : 'warn'}>{{ same: 'Giữ nguyên', changed: 'Thay đổi', added: 'Thêm', removed: 'Bỏ' }[r.change]}</Badge> },
          ]} />
        </Card>
      )}
      {(nav.params.history || !s.draft) && (
        <Card title="Lịch sử phiên bản" testId="strategy-history">
          <Table testId="strategy-history" rowKey={(r) => r.version} rows={history} columns={[
            { key: 'version', label: 'Phiên bản', strong: true, render: (r) => `v${r.version}` },
            { key: 'status', label: 'Trạng thái', render: (r) => <Badge tone={r.status === 'active' ? 'ok' : r.status === 'draft' ? 'warn' : ''}>{{ active: 'Đang dùng', draft: 'Bản nháp', superseded: 'Bản cũ', withdrawn: 'Đã rút' }[r.status] || r.status}</Badge> },
            { key: 'at', label: 'Duyệt', render: (r) => day(r.approved_at) || '—' },
            { key: 'note', label: 'Ghi chú', render: (r) => r.change_note || '' },
          ]} empty="Chưa có lịch sử." />
        </Card>
      )}
    </>
  );
}

function Initial({ ctx, st, strat, crumbs, right, siteId }) {
  const { go, cluster } = ctx;
  const act = useAction();
  const store = useStore();
  const si = st.data.strategy_init || {};
  const cond = initialConditions(st.data, cluster);
  const draft = si.draft || {};
  const dirs = (draft.directions || []).filter((d) => d && d.name && d.selected !== false);
  const confirmed = si.state === 'confirmed';
  const approve = () => act.run('confirm', async () => {
    await unwrap(api.foundation.orientationConfirm(siteId, { directions: draft.directions, skill_node_ids: draft.skill_node_ids || [], skill_node_reasons: draft.skill_node_reasons || [] }));
    store.invalidateSite(siteId);
    go('master-strategy', 'main', { siteId });
  }, `Đã duyệt ${dirs.length} chủ đề ban đầu.`);
  const ok = cond.conds.filter((c) => c.ok).length;
  const issue = providerProblem({ provider: ctx.provider, providers: ctx.providers });
  const run = useTopicRun(siteId, () => store.invalidateSite(siteId));
  const flow = topicFlow({ mode: 'initial', ready: cond.canStart, proposals: dirs.length, applied: confirmed, run });
  const propose = () => act.run('propose', async () => { await unwrap(api.foundation.proposeOrientations({ siteId, dataLanguage: ctx.dataLanguage, provider: ctx.provider })); store.invalidateSite(siteId); }, 'Agent đã đề xuất chủ đề ban đầu. Chưa dùng cho đến khi bạn duyệt.');
  const openTools = () => { const el = document.querySelector('[data-p2-advanced="strategy-legacy"]'); if (el) { el.open = true; el.scrollIntoView({ block: 'start' }); } };
  return (
    <>
      <Title crumbs={[...crumbs, { label: 'Tạo nền ban đầu' }]} right={right} sub={confirmed ? ['Giai đoạn A đã hoàn tất'] : [`${ok}/${cond.conds.length} điều kiện đã đạt`, dirs.length ? `${dirs.length} chủ đề agent đề xuất` : null]} testId="strategy-initial" />
      <FlowSteps flow={flow} />
      {flow.running ? <FlowRunning flow={flow} siteId={siteId} /> : confirmed
        ? <ActionPanel title="Chiến lược ban đầu đã được duyệt" text="Bổ sung chủ đề nằm ở màn mở rộng." primary={{ label: 'Xem chiến lược', onClick: () => go('master-strategy', 'main', { siteId }) }} testId="initial-done" />
        : !cond.canStart
          ? <ActionPanel tone="warn" title="Chưa đủ điều kiện tạo chiến lược mới" text={`${ok}/${cond.conds.length} điều kiện đã đạt.`} primary={cond.conds.find((c) => c.id === 'research' && c.ok === false) ? { label: 'Mở nghiên cứu', onClick: () => go('market-research') } : { label: 'Mở định hướng', onClick: () => go('website-strategy') }} testId="initial-blocked" />
          : dirs.length
            ? <ActionPanel title={`Agent đề xuất ${dirs.length} chủ đề ban đầu`} text="Xem từng chủ đề bên dưới trước khi duyệt." secondary={{ label: 'Chỉnh sửa trước khi duyệt', onClick: openTools }} primary={{ label: act.busy ? 'Đang duyệt…' : `Duyệt ${dirs.length} chủ đề`, onClick: approve, disabled: !!act.busy, testId: 'initial-confirm' }} testId="initial-ready" />
            : <ActionPanel title={flow.failed ? 'Lượt đề xuất chưa xong' : 'Sẵn sàng tạo chủ đề ban đầu'} tone={flow.failed ? 'warn' : ''} text={<>{flow.failed ? flow.error : 'Agent đề xuất 5 chủ đề từ định hướng và kiến thức ngành. Bạn xem rồi mới duyệt.'}{issue && <span className="p2-note" data-p2-blocked={issue.code}> <b>Nút đang khóa:</b> {issue.text}</span>}</>} secondary={{ label: 'Nhập thủ công', onClick: openTools }} primary={{ label: act.busy === 'propose' ? 'Agent đang đề xuất…' : flow.failed ? 'Thử lại' : 'Để Agent đề xuất', onClick: propose, disabled: !!act.busy || !!issue, title: issue ? issue.text : undefined, testId: 'initial-propose' }} testId="initial-empty" />}
      {act.error && <div className="p2-inline-err">{act.error}</div>}
      {!confirmed && <Card title="Điều kiện" testId="initial-conditions">
        <KV items={cond.conds.map((c) => ({ label: c.label, value: <Badge tone={c.ok ? 'ok' : c.ok === false ? 'err' : ''}>{c.ok ? 'Đạt' : c.ok === false ? 'Chưa đạt' : 'Chưa rõ'}</Badge>, testId: `cond-${c.id}` }))} />
      </Card>}
      {dirs.length > 0 && (
        <Card title="Chủ đề đề xuất" testId="initial-topics">
          <Table testId="initial-topics" rowKey={(r) => r.name} rows={dirs} columns={[
            { key: 'name', label: 'Chủ đề', strong: true },
            { key: 'goal', label: 'Vai trò', render: (r) => r.goal || r.objective || '' },
            { key: 'audience', label: 'Đối tượng', render: (r) => r.audience || '' },
            { key: 'reason', label: 'Căn cứ', render: (r) => r.reason || (r.depends_on_gaps && r.depends_on_gaps.length ? `Dựa trên ${r.depends_on_gaps.length} khoảng trống` : '') },
          ]} />
        </Card>
      )}
      <Legacy ctx={ctx} siteId={siteId} />
    </>
  );
}

function Expand({ ctx, st, crumbs, right, siteId }) {
  const { go } = ctx;
  const act = useAction();
  const store = useStore();
  const issue = providerProblem({ provider: ctx.provider, providers: ctx.providers });
  const gate = expansionGate(st.data);
  const si = st.data.strategy_init || {};
  const pa = si.proposed_additions || null;
  const fresh = (pa && pa.new) || [];
  const idx = Math.min(Number(ctx.nav.params.idx || 0), Math.max(0, fresh.length - 1));
  const d = fresh[idx] || null;
  const total = (st.data.strategy && st.data.strategy.topics_summary && st.data.strategy.topics_summary.total) ?? null;
  const add = () => act.run('add', async () => { await unwrap(api.foundation.orientationConfirm(siteId)); store.invalidateSite(siteId); go('master-strategy', 'main', { siteId }); }, `Đã thêm ${fresh.length} chủ đề mới. Chủ đề đã duyệt giữ nguyên.`);
  const dismiss = () => act.run('dismiss', async () => { await unwrap(api.foundation.orientationDismissAdditions(siteId)); store.invalidateSite(siteId); }, 'Đã bỏ đề xuất. Chiến lược giữ nguyên.');
  const propose = () => act.run('propose', async () => { await unwrap(api.foundation.proposeOrientations({ siteId, dataLanguage: ctx.dataLanguage, provider: ctx.provider, additions: true, current: [] })); store.invalidateSite(siteId); }, 'Agent đã đề xuất chủ đề bổ sung (chưa thêm vào chiến lược).');
  const run = useTopicRun(siteId, () => store.invalidateSite(siteId));
  const flow = topicFlow({ mode: 'expand', ready: gate.allowed, proposals: fresh.length, applied: false, run });
  let panel;
  if (flow.running) panel = <FlowRunning flow={flow} siteId={siteId} />;
  else if (!gate.allowed) panel = <ActionPanel tone="warn" title="Chưa thể mở rộng chủ đề" text={`Cần: ${gate.missing.join('; ').toLowerCase()}.`} primary={!gate.verified ? { label: 'Mở kho từ khóa', onClick: () => go('foundation', 'main', { siteId }), testId: 'expand-keywords' } : { label: 'Tạo nền ban đầu', onClick: () => go('master-strategy', 'initial', { siteId }) }} testId="expand-locked" />;
  else if (!fresh.length) panel = <ActionPanel title={flow.failed ? 'Lượt đề xuất chưa xong' : 'Chưa có đề xuất bổ sung'} tone={flow.failed ? 'warn' : ''} text={<>{flow.failed ? flow.error : 'Agent đề xuất chủ đề mới từ nghiên cứu và kho từ khóa; chủ đề đã duyệt giữ nguyên.'}{issue && <span className="p2-note" data-p2-blocked={issue.code}> <b>Nút đang khóa:</b> {issue.text}</span>}</>} primary={{ label: act.busy === 'propose' ? 'Agent đang đề xuất…' : flow.failed ? 'Thử lại' : 'Đề xuất bổ sung', onClick: propose, disabled: !!act.busy || !!issue, title: issue ? issue.text : undefined, testId: 'expand-propose' }} testId="expand-empty" />;
  else panel = <ActionPanel title={fresh.length === 1 ? 'Một chủ đề mới cần bạn quyết định' : `${fresh.length} chủ đề mới cần bạn quyết định`} secondary={{ label: act.busy === 'dismiss' ? 'Đang bỏ…' : 'Bỏ đề xuất', onClick: dismiss, disabled: !!act.busy, testId: 'expand-dismiss' }} text="Chủ đề đã duyệt giữ nguyên ID và nội dung; chỉ thêm chủ đề mới." primary={{ label: act.busy === 'add' ? 'Đang thêm…' : `Thêm ${fresh.length} chủ đề`, onClick: add, disabled: !!act.busy, testId: 'expand-add' }} testId="expand-ready" />;
  return (
    <>
      <Title crumbs={[...crumbs, { label: 'Mở rộng chủ đề' }]} right={right} sub={[gate.confirmed ? 'Chiến lược nền đã duyệt' : 'Chiến lược nền chưa duyệt', gate.verified ? 'Kho từ khóa đã áp dụng và xác minh' : 'Kho từ khóa chưa xác minh']} testId="strategy-expand" />
      <FlowSteps flow={flow} />
      {panel}
      {act.error && <div className="p2-inline-err" data-p2-error="expand">{act.error}</div>}
      {act.notice && <div className="p2-note">{act.notice}</div>}
      {gate.allowed && d && (
        <>
          {fresh.length > 1 && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{fresh.map((x, i) => <button key={i} type="button" className={`p2-mod${i === idx ? ' on' : ''}`} onClick={() => go('master-strategy', 'expand', { siteId, idx: i })}>{x.name}</button>)}</div>}
          <div className="p2-grid-wide">
            <Card title={d.name} testId="expand-topic">
              <KV items={[
                { label: 'Vì sao agent đề xuất', value: d.reason || d.goal || null, plain: true, empty: 'Không ghi lý do' },
                { label: 'Truy vấn đại diện', value: (d.keywords_hint || []).length ? d.keywords_hint.slice(0, 8).join(', ') : null, plain: true, empty: '—' },
                { label: 'Ranh giới với chủ đề hiện có', value: d.content_scope || d.limits || null, plain: true, empty: '—' },
              ]} />
            </Card>
            <Card title="Tác động dự kiến" testId="expand-impact">
              <KV items={[
                { label: 'Chủ đề đang dùng', value: total != null ? `${total} → ${total + fresh.length}` : `+${fresh.length}` },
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
