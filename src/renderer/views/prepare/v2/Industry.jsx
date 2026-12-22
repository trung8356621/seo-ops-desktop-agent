import React, { useMemo } from 'react';
import { api, unwrap, useAction, useResource, useStore } from './data';
import { ActionPanel, Advanced, Bar, Badge, Card, KV, LoadState, Rows, Stat, Table, Title, day } from './ui';
import { branchRevisions, industryCounts, industryDiff, productFamilies } from './model.mjs';
import { IndustryView } from '../../IndustryView';

/**
 * 1 · Kiến thức ngành (cluster scope): summary of the shared knowledge, product lines, changes to consider.
 * 1a · Hồ sơ dòng sản phẩm. 1b · So sánh thay đổi (active vs proposed revision, changes only).
 * Reads are bounded (data layer timeout) so the screen can never stay on "Đang tải" for good.
 */

const BRANCH_LABEL = { core: 'Kiến thức cốt lõi', discovery: 'Chủ đề khám phá', breakout: 'Hướng mở rộng', match: 'Đối chiếu tên gọi' };

export function IndustryModule({ ctx }) {
  const { cluster, nav } = ctx;
  const key = cluster ? cluster.key : null;
  const sum = useResource(key ? `ind:summary:${key}` : null, () => unwrap(api.industry.summary(key)));
  const ws = useResource(key ? `ind:ws:${key}` : null, () => unwrap(api.industry.workspace(key)));
  if (!cluster) return <><Title crumbs={[{ label: 'Kiến thức ngành' }]} /><IndustryLegacy ctx={ctx} open /></>;
  const p = { ctx, sum, ws };
  if (nav.screen === 'product') return <Product {...p} />;
  if (nav.screen === 'diff') return <Diff {...p} />;
  if (nav.screen === 'history') return <VersionHistory {...p} />;
  if (nav.screen === 'update') return <Update {...p} />;
  return <IndustryMain {...p} />;
}

function IndustryLegacy({ ctx, open = false }) {
  return (
    <Advanced label="Quản lý kiến thức ngành đầy đủ (tạo lại, Skill Map, gán website)" testId="industry-legacy" open={open}>
      {() => <IndustryView siteId={null} dataLanguage="all" provider={ctx.provider} providers={ctx.providers} siteLabel="Phạm vi cụm" resourceCount={ctx.resourceCount} onGo={(t) => ctx.go(t)} onLifecycleChanged={ctx.onLifecycleChanged} />}
    </Advanced>
  );
}

/** Branches with a proposed revision newer than the one in use. */
function pendingBranches(workspace) {
  if (!workspace || !workspace.branches) return [];
  return Object.keys(workspace.branches).map((t) => ({ type: t, ...branchRevisions(workspace, t) })).filter((b) => b.draft && b.draft !== b.active);
}

function IndustryMain({ ctx, sum, ws }) {
  const { cluster, go } = ctx;
  const s = sum.data;
  const counts = s ? industryCounts(s) : [];
  const max = Math.max(1, ...counts.map((c) => c.value || 0));
  const core = ws.data ? branchRevisions(ws.data, 'core') : null;
  const families = core && core.active ? productFamilies(core.active.context) : [];
  const pending = pendingBranches(ws.data);
  const cat = (s && s.skill_catalog) || {};
  const ver = cat.catalog_revision ?? cat.revision ?? null;
  const updated = s ? Object.values(s.branches || {}).map((b) => b && b.updated_at).filter(Boolean).sort().pop() || cat.activated_at : null;
  const n = cluster.sites.length;
  const ready = s && s.available !== false;
  return (
    <>
      <Title crumbs={[{ label: 'Kiến thức ngành' }]} sub={[s && (s.name || s.key), ver != null ? `Bản ${ver} đang dùng` : null, updated ? `Cập nhật ${day(updated)}` : null]} testId="industry" />
      {sum.status !== 'ready' && <LoadState state={sum.status === 'error' ? sum : { status: 'loading' }} what="kiến thức ngành" onRetry={sum.reload} testId="industry-summary" />}
      {sum.data && (pending.length
        ? <ActionPanel tone="warn" title={`${pending.length} đề xuất cập nhật đang chờ bạn xem`} text={`Agent đề xuất thay đổi ${pending.map((b) => BRANCH_LABEL[b.type] || b.type).join(', ').toLowerCase()}. Chỉ cần xem phần thay đổi.`} secondary={{ label: 'Lịch sử phiên bản', onClick: () => go('industry', 'history') }} primary={{ label: 'So sánh thay đổi', onClick: () => go('industry', 'diff', { type: pending[0].type }), testId: 'industry-diff' }} testId="industry-pending" />
        : <ActionPanel title={ready ? `Đang dùng chung cho ${n} website` : 'Kiến thức ngành chưa hoàn tất'} text={ready ? 'Bạn chỉ cần cập nhật khi ngành hàng, sản phẩm hoặc khách hàng mục tiêu thay đổi.' : 'Agent cần kiến thức ngành trước khi nghiên cứu và đề xuất định hướng.'} secondary={{ label: 'Lịch sử phiên bản', onClick: () => go('industry', 'history') }} primary={{ label: ready ? 'Cập nhật kiến thức' : 'Hoàn tất kiến thức ngành', onClick: () => go('industry', 'update'), testId: 'industry-update' }} testId="industry-current" />)}
      {sum.data && (
        <div className="p2-grid2">
          <Card title="Nội dung trong kho" testId="industry-counts" link={{ label: 'Xem toàn bộ', onClick: () => go('industry', 'update') }}>
            {counts.length === 0 ? <div className="p2-empty">Chưa có thống kê nội dung.</div> : (
              <div className="p2-stats">{counts.map((c) => <Stat key={c.id} label={c.label} value={c.value} bar={<Bar value={c.value} total={max} />} onClick={c.id === 'product_families' ? () => go('industry', 'main') : () => go('industry', 'update')} testId={`ind-${c.id}`} />)}</div>
            )}
          </Card>
          <Card title="Dòng sản phẩm" testId="industry-products" link={families.length ? { label: `${families.length} dòng`, onClick: () => go('industry', 'product', { all: true }) } : null}>
            {ws.status !== 'ready' && !ws.data && <LoadState state={ws.status === 'error' ? ws : { status: 'loading' }} what="dòng sản phẩm" onRetry={ws.reload} testId="industry-workspace" />}
            {ws.data && <Rows items={families.slice(0, 5).map((f) => ({ key: f.id, main: f.name, side: f.audiences.length ? `${f.audiences.length} nhóm khách hàng` : (f.importance || ''), onClick: () => go('industry', 'product', { id: f.id }) }))} empty="Chưa có dòng sản phẩm." testId="products" />}
            {families.length > 5 && <button type="button" className="p2-link" style={{ marginTop: 10 }} onClick={() => go('industry', 'product', { all: true })} data-p2-go="products-all">Xem {families.length - 5} dòng sản phẩm còn lại →</button>}
          </Card>
        </div>
      )}
      <TaxonomyCheck check={ws.data && ws.data.taxonomy_check} />
      <IndustryLegacy ctx={ctx} />
    </>
  );
}

/** Names that are not the same concept and topics both branches cover. Information for the next Agent run: nothing to approve. */
function TaxonomyCheck({ check }) {
  const names = (check && check.review) || [];
  const topics = (check && check.topic_links) || [];
  if (!names.length && !topics.length) return null;
  return (
    <Advanced label={`Quan hệ tên gọi và chủ đề (${names.length} tên cần tách, ${topics.length} chủ đề giao nhau)`} testId="industry-taxonomy">
      {() => (
        <>
          <div className="p2-note">Agent tự dùng danh sách này khi cập nhật kiến thức ngành. Bạn không cần duyệt.</div>
          {names.length > 0 && <Rows items={names.map((r, i) => ({ key: `n${i}`, main: `${r.canonical} ≠ ${r.alias}`, side: r.label }))} testId="taxonomy-names" />}
          {topics.length > 0 && <Rows items={topics.map((l, i) => ({ key: `t${i}`, main: l.relation === 'duplicate' ? l.discovery.topic : `${l.discovery.topic} ↔ ${l.breakout.topic}`, side: l.relation === 'duplicate' ? 'Trùng ở Khám phá và Mở rộng' : 'Liên quan' }))} testId="taxonomy-topics" />}
        </>
      )}
    </Advanced>
  );
}

function aliasesFor(workspace, name) {
  const coreMatch = workspace && workspace.branches && branchRevisions(workspace, 'match').active;
  const ctx = coreMatch && coreMatch.context;
  const low = String(name || '').toLowerCase();
  const rows = [...((ctx && ctx.aliases) || []), ...((ctx && ctx.ambiguities) || [])];
  const hit = rows.filter((r) => String(r.canonical || r.term || r.name || '').toLowerCase() === low);
  return {
    aliases: [...new Set(hit.flatMap((r) => r.aliases || []))],
    notConfuse: [...new Set(hit.flatMap((r) => r.do_not_confuse_with || []))],
  };
}

function Product({ ctx, ws }) {
  const { nav, go, cluster } = ctx;
  const core = ws.data ? branchRevisions(ws.data, 'core') : null;
  const families = core && core.active ? productFamilies(core.active.context) : [];
  const pending = pendingBranches(ws.data);
  const crumbs = [{ label: 'Kiến thức ngành', onClick: () => go('industry') }];
  if (!ws.data) return <><Title crumbs={[...crumbs, { label: 'Dòng sản phẩm' }]} /><LoadState state={ws.status === 'error' ? ws : { status: 'loading' }} what="dòng sản phẩm" onRetry={ws.reload} testId="product" /></>;
  if (nav.params.all || !nav.params.id) {
    return (
      <>
        <Title crumbs={[...crumbs, { label: 'Dòng sản phẩm' }]} sub={[`${families.length} dòng`, `Dùng chung cho ${cluster.sites.length} website`]} testId="products" />
        <Card testId="products-all"><Rows items={families.map((f) => ({ key: f.id, main: f.name, side: f.audiences.length ? `${f.audiences.length} nhóm khách hàng` : (f.importance || ''), onClick: () => go('industry', 'product', { id: f.id }) }))} empty="Chưa có dòng sản phẩm." testId="products-all" /></Card>
      </>
    );
  }
  const f = families.find((x) => x.id === nav.params.id);
  if (!f) return <><Title crumbs={[...crumbs, { label: 'Dòng sản phẩm' }]} /><Card><div className="p2-empty">Không tìm thấy dòng sản phẩm trong bản đang dùng.</div></Card></>;
  const al = aliasesFor(ws.data, f.name);
  const raw = f.raw || {};
  const coreRevs = (core && core.all) || [];
  return (
    <>
      <Title crumbs={[...crumbs, { label: f.name }]} sub={['Dòng sản phẩm', core.active ? `Bản đang dùng · ${day(core.active.updated_at) || ''}` : null, `Dùng chung cho ${cluster.sites.length} website`]} testId="product" />
      {pending.length
        ? <ActionPanel tone="warn" title={`${pending.length} đề xuất thay đổi đang chờ bạn xem`} text="Agent đề xuất cập nhật kiến thức ngành. Bản đang dùng được giữ cho đến khi bạn lưu phiên bản mới." secondary={{ label: 'Lịch sử', onClick: () => go('industry', 'history') }} primary={{ label: 'So sánh thay đổi', onClick: () => go('industry', 'diff', { type: pending[0].type }) }} testId="product-pending" />
        : <ActionPanel title="Hồ sơ đang dùng" text="Không có đề xuất thay đổi cho kiến thức ngành." secondary={{ label: 'Lịch sử', onClick: () => go('industry', 'history') }} testId="product-current" />}
      <div className="p2-grid-wide">
        <Card title="Hồ sơ dòng sản phẩm" testId="product-profile">
          <KV items={[
            { label: 'Mô tả', value: raw.description || raw.summary || raw.definition || null, plain: true, empty: 'Chưa có mô tả' },
            { label: 'Khách hàng chính', value: f.audiences.length ? f.audiences.map((a) => (typeof a === 'string' ? a : a.name || a.id)).join(', ') : null, plain: true, empty: 'Chưa gắn nhóm khách hàng' },
            { label: 'Tên gọi tương đương', value: al.aliases.length ? al.aliases.join(', ') : null, plain: true, empty: 'Chưa có' },
            { label: 'Đặc điểm dùng để phân biệt', value: al.notConfuse.length ? `Không nhầm với: ${al.notConfuse.join(', ')}` : (raw.differentiators ? [].concat(raw.differentiators).join(', ') : null), plain: true, empty: 'Chưa có' },
          ]} />
        </Card>
        <Card title="Nội dung liên quan" testId="product-related">
          <KV items={[
            { label: 'Mức độ ưu tiên', value: f.importance, empty: 'Chưa xếp mức' },
            { label: 'Nhóm khách hàng', value: f.audiences.length ? `${f.audiences.length} nhóm` : null, empty: '—' },
            { label: 'Nguồn tham chiếu', value: Array.isArray(raw.sources) && raw.sources.length ? `${raw.sources.length} nguồn` : null, empty: 'Không ghi nguồn' },
            { label: 'Lịch sử chỉnh sửa', value: `${coreRevs.length} phiên bản`, onClick: () => go('industry', 'history') },
          ]} />
        </Card>
      </div>
    </>
  );
}

function Diff({ ctx, ws }) {
  const { nav, go, cluster } = ctx;
  const act = useAction();
  const store = useStore();
  const pending = pendingBranches(ws.data);
  const type = nav.params.type || (pending[0] && pending[0].type) || 'core';
  const br = ws.data ? branchRevisions(ws.data, type) : null;
  const diff = useMemo(() => (br && br.draft ? industryDiff(br.active && br.active.context, br.draft.context) : null), [br && br.draft, br && br.active]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = () => act.run('activate', async () => {
    await unwrap(api.industry.activate(br.draft.id));
    store.invalidate('ind:', 'ws:', 'fnd:status:');
    go('industry');
  }, 'Đã lưu phiên bản mới. Bản trước vẫn nằm trong lịch sử.');
  const crumbs = [{ label: 'Kiến thức ngành', onClick: () => go('industry') }, { label: 'So sánh thay đổi' }];
  if (!ws.data) return <><Title crumbs={crumbs} /><LoadState state={ws.status === 'error' ? ws : { status: 'loading' }} what="các phiên bản" onRetry={ws.reload} testId="diff" /></>;
  if (!br || !br.draft) return <><Title crumbs={crumbs} /><ActionPanel title="Không có đề xuất thay đổi" text="Kiến thức ngành đang dùng là bản mới nhất." secondary={{ label: 'Quay lại', onClick: () => go('industry') }} testId="diff-none" /></>;
  const changes = diff ? diff.changes : [];
  const noCtx = !br.draft.context;
  return (
    <>
      <Title crumbs={crumbs} sub={[BRANCH_LABEL[type] || type, pending.length > 1 ? `${pending.length} nhánh có đề xuất` : null]} testId="diff" />
      <ActionPanel title={noCtx ? 'Chưa đọc được nội dung bản đề xuất' : `${changes.length} thay đổi được đề xuất`} text={`Bản mới chỉ cập nhật phần thay đổi. Bản đang dùng vẫn được giữ trong lịch sử.`} secondary={{ label: 'Hủy', onClick: () => go('industry') }} primary={{ label: act.busy ? 'Đang lưu…' : 'Lưu phiên bản mới', onClick: save, disabled: !!act.busy || noCtx, testId: 'industry-activate' }} testId="diff" />
      {act.error && <div className="p2-inline-err">{act.error}</div>}
      {pending.length > 1 && <div style={{ display: 'flex', gap: 8 }}>{pending.map((b) => <button key={b.type} type="button" className={`p2-mod${b.type === type ? ' on' : ''}`} onClick={() => go('industry', 'diff', { type: b.type })} data-p2-diff-branch={b.type}>{BRANCH_LABEL[b.type] || b.type}</button>)}</div>}
      <div className="p2-grid-wide">
        <Card title="Thay đổi dự kiến" testId="diff-changes">
          {changes.length === 0 ? <div className="p2-empty">Không có khác biệt về nội dung.</div> : (
            <div className="p2-kv">{changes.slice(0, 40).map((c, i) => (
              <div key={i} className="p2-kv-item" data-p2-change={c.kind}>
                <div className="p2-kv-label">{c.kind === 'added' ? <Badge tone="ok">Thêm</Badge> : c.kind === 'removed' ? <Badge tone="err">Bỏ</Badge> : <Badge tone="warn">Đổi</Badge>}{c.area}</div>
                <div className={`p2-kv-value plain${c.kind === 'removed' ? ' p2-diff-old' : ''}`}>{c.text}</div>
              </div>
            ))}</div>
          )}
          {diff && diff.same > 0 && <div className="p2-note" style={{ marginTop: 8 }}>Giữ nguyên {diff.same} mục.</div>}
        </Card>
        <Card title="Phạm vi áp dụng" testId="diff-scope">
          <KV items={[
            { label: 'Phiên bản', value: `${br.active ? day(br.active.updated_at) || 'đang dùng' : 'chưa có'} → ${day(br.draft.updated_at) || 'đề xuất'}` },
            { label: 'Phạm vi', value: `${cluster.sites.length} website trong cụm` },
            { label: 'Nguồn đề xuất', value: br.draft.source_core_id ? 'Agent, theo kiến thức cốt lõi mới' : 'Agent', plain: true },
          ]} />
        </Card>
      </div>
    </>
  );
}

function VersionHistory({ ctx, ws }) {
  const { go } = ctx;
  const crumbs = [{ label: 'Kiến thức ngành', onClick: () => go('industry') }, { label: 'Lịch sử phiên bản' }];
  if (!ws.data) return <><Title crumbs={crumbs} /><LoadState state={ws.status === 'error' ? ws : { status: 'loading' }} what="lịch sử phiên bản" onRetry={ws.reload} testId="ind-history" /></>;
  const rows = Object.entries(ws.data.branches || {}).flatMap(([t, b]) => (b.revisions || []).map((r) => ({ key: `${t}:${r.id}`, branch: BRANCH_LABEL[t] || t, updated: r.updated_at, active: !!r.is_active, stale: !!r.stale })));
  rows.sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')));
  return (
    <>
      <Title crumbs={crumbs} sub={['Mọi phiên bản được giữ lại']} testId="ind-history" />
      <Card testId="ind-history">
        <Table testId="ind-history" rows={rows} columns={[
          { key: 'branch', label: 'Phần', strong: true },
          { key: 'updated', label: 'Cập nhật', render: (r) => day(r.updated) || '—' },
          { key: 'state', label: 'Trạng thái', render: (r) => <Badge tone={r.active ? 'ok' : 'warn'}>{r.active ? 'Đang dùng' : 'Bản đề xuất / cũ'}</Badge> },
        ]} empty="Chưa có phiên bản." />
      </Card>
    </>
  );
}

function Update({ ctx }) {
  const { go } = ctx;
  return (
    <>
      <Title crumbs={[{ label: 'Kiến thức ngành', onClick: () => go('industry') }, { label: 'Cập nhật kiến thức' }]} sub={['Agent tạo bản đề xuất; bản đang dùng chỉ thay đổi khi bạn lưu phiên bản mới']} testId="ind-update" />
      <IndustryLegacy ctx={ctx} open />
    </>
  );
}
