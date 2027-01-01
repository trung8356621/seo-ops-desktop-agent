import React from 'react';
import { ActionPanel, Badge, Card, KV, SiteSelect, Table, Title } from './ui';
import { CYCLE_STEPS, openState, ownerTasks, siteState, tasksLoad } from './model.mjs';
import { moduleOf } from './Overview';
import { useScreenContext } from '../../../command/screenContext.mjs';
import { siteTableScreen } from '../../../command/screens.mjs';

/**
 * 6 · Tình trạng từng website (cluster table) · 6a · Chi tiết website.
 * Same rows (buildWorkspace) and the same model functions as the Overview, for any number of websites.
 * The table shows assets in effect; the detail separates them from this cycle's progress.
 */

export function SitesModule({ ctx }) {
  if (ctx.nav.screen === 'site') return <SiteDetail ctx={ctx} />;
  return <SitesTable ctx={ctx} />;
}

function SitesTable({ ctx }) {
  const { cluster, ws, go, nav } = ctx;
  const rows = cluster ? cluster.sites : ws.rows;
  const states = rows.map((r) => siteState(r, cluster));
  const filter = nav.params.filter || null;
  const shown = filter === 'strategy' ? states.filter((s) => s.strategy.tone === 'ok') : filter === 'keywords' ? states.filter((s) => s.keywords.applied > 0) : states;
  useScreenContext('prepare:sites', siteTableScreen(shown));
  const tasks = cluster ? ownerTasks(cluster) : [];
  const first = tasks[0] || null;
  const tLoad = cluster ? tasksLoad(cluster) : ctx.sources.clusters.data == null ? (ctx.sources.clusters.status === 'error' ? 'failed' : 'loading') : null;
  return (
    <>
      <Title crumbs={[{ label: 'Tình trạng từng website' }]} sub={[cluster ? cluster.name : null, `${rows.length} website`, filter ? (filter === 'strategy' ? 'Đang lọc: có chiến lược đang dùng' : 'Đang lọc: có kho từ khóa đã áp dụng') : null]} testId="sites" />
      {first
        ? <ActionPanel title={first.title} text={first.text} secondary={filter ? { label: 'Bỏ lọc', onClick: () => go('sites') } : null} primary={{ label: first.action, onClick: () => go(moduleOf(first.go.module), first.go.screen, first.go.siteId != null ? { siteId: first.go.siteId } : {}), testId: 'sites-task' }} testId="sites-task" />
        : <ActionPanel title={tLoad === 'loading' ? 'Đang kiểm tra việc cần bạn quyết định…' : tLoad ? 'Chưa đọc đủ dữ liệu để biết việc cần bạn quyết định' : 'Không có việc cần bạn quyết định'} secondary={filter ? { label: 'Bỏ lọc', onClick: () => go('sites') } : null} testId="sites-clear" />}
      <Card title="Tài sản theo website" testId="sites-table">
        <Table testId="sites" rowKey={(s) => s.site_id} rows={shown} onRow={(s) => go('sites', 'site', { siteId: s.site_id })} columns={[
          { key: 'domain', label: 'Website', strong: true, render: (s) => <span data-p2-site-row={s.domain}>{s.domain}</span> },
          { key: 'direction', label: 'Định hướng', render: (s) => <Badge tone={s.direction.tone}>{s.direction.label}</Badge> },
          { key: 'strategy', label: 'Chiến lược', render: (s) => <Badge tone={s.strategy.tone}>{s.strategy.label}</Badge> },
          { key: 'keywords', label: 'Kho từ khóa', render: (s) => <Badge tone={s.keywords.tone}>{s.keywords.label}</Badge> },
          { key: 'missing', label: 'Còn thiếu', render: (s) => (s.error || s.load === 'failed' ? <span className="p2-inline-err">Không đọc được</span> : s.load === 'loading' ? <span className="p2-note">Đang tải…</span> : s.missing.length ? <span className="p2-note">{s.missing[0]}{s.missing.length > 1 ? ` +${s.missing.length - 1}` : ''}</span> : <span className="p2-note">—</span>) },
        ]} empty="Không có website nào." />
      </Card>
      {cluster && ws.unassigned.length > 0 && (
        <Card title="Website chưa thuộc cụm ngành" testId="sites-unassigned">
          <Table testId="sites-unassigned" rowKey={(r) => r.site_id} rows={ws.unassigned} onRow={() => go('industry', 'update', { tools: true })} columns={[
            { key: 'domain', label: 'Website', strong: true },
            { key: 'state', label: 'Tình trạng', render: (r) => r.cells.industry.detail },
          ]} />
        </Card>
      )}
    </>
  );
}

function SiteDetail({ ctx }) {
  const { cluster, ws, go, nav } = ctx;
  const rows = cluster ? cluster.sites : ws.rows;
  const siteId = nav.params.siteId ?? ctx.siteId ?? (rows[0] && rows[0].site_id);
  const row = rows.find((r) => r.site_id === Number(siteId)) || rows[0];
  if (!row) return <Card><div className="p2-empty">Không có website.</div></Card>;
  const s = siteState(row, cluster);
  const cyc = s.cycle;
  const task = cluster ? ownerTasks(cluster).find((t) => t.go.siteId == null || t.go.siteId === row.site_id) : null;
  const ind = cluster && cluster.assets.industry;
  const r = cluster && cluster.research;
  const tLoad = s.load || tasksLoad(cluster);
  const unread = { loading: 'Đang tải…', failed: 'Không đọc được' };
  const stepValue = (id) => {
    if (!cyc) return null;
    const step = cyc.steps.find((x) => x.id === id);
    if (id === 'research' && cluster.researchLoad) return <span className="p2-note">{unread[cluster.researchLoad]}</span>;
    if (id === 'research') return r && r.current_snapshot ? <Badge tone="ok">Đã duyệt</Badge> : r && openState(r.open_session) === 'waiting' ? <Badge tone="warn">Chờ duyệt</Badge> : <Badge tone="warn">Chưa có bản được duyệt</Badge>;
    if (id === 'direction') return <Badge tone={s.direction.tone}>{s.direction.label}</Badge>;
    const reached = CYCLE_STEPS.findIndex((x) => x.id === id) <= CYCLE_STEPS.findIndex((x) => x.id === (cyc.open || 'keywords'));
    if (!reached) return <span className="p2-note">Chờ bước trước</span>;
    if (step && !step.done && s[id] && s[id].load) return <Badge tone={s[id].tone}>{s[id].label}</Badge>;
    return step && step.done ? <Badge tone="ok">Hoàn tất</Badge> : <Badge tone="warn">Đang thực hiện</Badge>;
  };
  return (
    <>
      <Title crumbs={[{ label: 'Tình trạng từng website', onClick: () => go('sites') }, { label: 'Chi tiết website' }]} right={<SiteSelect sites={rows.map((x) => ({ site_id: x.site_id, domain: x.domain }))} value={row.site_id} onChange={(id) => { ctx.selectSite(id); go('sites', 'site', { siteId: id }); }} testId="site" />} sub={[row.domain, cluster ? cluster.name : ctx.sources.clusters.data == null ? null : 'Chưa thuộc cụm']} testId="site" />
      {task
        ? <ActionPanel title={task.title} text={task.text} secondary={{ label: 'Xem toàn cụm', onClick: () => go('sites') }} primary={{ label: task.action, onClick: () => go(moduleOf(task.go.module), task.go.screen, task.go.siteId != null ? { siteId: task.go.siteId } : {}), testId: 'site-task' }} testId="site-task" />
        : <ActionPanel title={tLoad === 'loading' ? 'Đang kiểm tra việc cần bạn quyết định…' : tLoad ? 'Chưa đọc đủ dữ liệu của website này' : 'Không có việc cần bạn quyết định cho website này'} secondary={{ label: 'Xem toàn cụm', onClick: () => go('sites') }} testId="site-clear" />}
      <div className="p2-grid2">
        <Card title="Tài sản đang dùng" testId="site-assets">
          <KV items={[
            { label: 'Kiến thức ngành', value: ind && ind.load ? unread[ind.load] : ind && ind.effective ? 'Dùng chung cho cụm' : 'Chưa hoàn tất', onClick: () => go('industry') },
            { label: 'Định hướng', value: s.direction.load ? s.direction.label : s.inEffect.direction, empty: 'Chưa có', onClick: () => go('website-strategy', 'edit', { siteId: row.site_id }) },
            { label: 'Chiến lược chủ đề', value: s.strategy.load ? s.strategy.label : s.inEffect.strategy, empty: 'Chưa có', onClick: () => go('master-strategy', 'main', { siteId: row.site_id }), testId: 'site-strategy' },
            { label: 'Kho từ khóa', value: s.keywords.load ? s.keywords.label : s.inEffect.keywords, empty: 'Chưa có', onClick: () => go('foundation', 'main', { siteId: row.site_id }), testId: 'site-keywords' },
          ]} />
          {s.drafts.length > 0 && <>
            <div className="p2-subhead">Bản nháp và đề xuất chưa có hiệu lực</div>
            <KV items={s.drafts.map((d) => ({ label: d.label, value: d.value, onClick: () => go(d.module, 'main', { siteId: row.site_id }), testId: `site-draft-${d.module}` }))} />
          </>}
        </Card>
        <Card title="Tiến độ kỳ này" testId="site-cycle">
          <KV items={CYCLE_STEPS.map((x) => ({ label: x.label, value: stepValue(x.id), testId: `cycle-${x.id}` }))} />
        </Card>
      </div>
    </>
  );
}
