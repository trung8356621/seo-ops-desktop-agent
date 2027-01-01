import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fmt } from './ui';
import { pageOf } from './industryModel.mjs';
import { Back, Head, Notice, useKeepScroll, useView } from './industryUi';
import { Btn, Link, Original, TopicBody, TopicForm, TopicState } from './StrategyParts';
import { useScreenContext } from '../../../command/screenContext.mjs';
import { topicsScreen } from '../../../command/screens.mjs';
import { OBJECTIVES, TOPIC_STATES, alsoIn, filterTopics, objectiveLabel } from './strategyModel.mjs';

/**
 * Chủ đề của cả cụm: one list with search and filters, the open topic beside it. Choosing a topic reads nothing. Topics
 * in use, paused ones and the Agent's proposals are separate lists; a draft is only shown in its approval screen.
 */

export const LIST_VIEW = { q: '', kind: 'active', siteId: '', group: '', objective: '', page: 1, sel: null, mode: null, scroll: 0 };
const SIZE = 20;

export function StrategyTopics({ ctx, model, viewId, act, onSave, onAdd, onToggle, openSite, backLabel, onBack }) {
  const { rows, catalog, topics } = model;
  const [v, set] = useView(viewId, LIST_VIEW);
  const host = useKeepScroll(viewId);
  const panel = useRef(null);
  const filter = (p) => set({ page: 1, sel: null, mode: null, ...p });
  const found = useMemo(() => filterTopics(topics, v), [topics, v.q, v.kind, v.siteId, v.group, v.objective]);
  const asked = v.page == null ? Math.floor(Math.max(0, found.findIndex((t) => t.uid === v.sel)) / SIZE) + 1 : v.page;
  const pg = pageOf(found, { q: '', page: asked, size: SIZE, text: () => [] });
  // A topic that was just paused or renamed stays open although it left this list.
  const sel = topics.find((t) => t.uid === v.sel) || pg.rows[0] || null;
  useScreenContext('prepare:topics', topicsScreen({ rows: pg.rows, at: (pg.page - 1) * SIZE, total: found.length, page: pg.page, sel: v.mode === 'add' ? null : sel }));
  const outside = !!sel && v.sel === sel.uid && !found.includes(sel);
  const row = sel && rows.find((r) => r.siteId === sel.siteId);
  useEffect(() => { if (panel.current) panel.current.scrollTop = 0; }, [sel && sel.uid, v.mode]);
  const near = useMemo(() => (sel ? alsoIn(sel, topics) : []), [sel, topics]);
  const groups = useMemo(() => { const m = new Map(); for (const t of topics) for (const g of t.groups) m.set(g.key, g.label); return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], 'vi')); }, [topics]);
  const n = (kind) => topics.filter((t) => t.kind === kind).length;
  const failed = rows.filter((r) => r.load === 'error');
  const loading = rows.filter((r) => r.load === 'loading').length;
  const can = rows.filter((r) => r.gate && r.gate.allowed && r.active);
  const why = can.length ? null : 'Thêm chủ đề được sau khi website có chiến lược đã duyệt và kho từ khóa đã áp dụng, xác minh.';
  const filterOn = v.q || v.siteId || v.group || v.objective || v.kind !== 'active';
  const [notice, setNotice] = useState(null);
  const done = (text, p) => { setNotice(text); set({ mode: null, ...p }); };
  const save = async (d) => { if (await onSave(sel, d)) done(`Đã lưu “${d.name.trim()}”.`, { sel: sel.uid, page: pg.page }); };
  const add = async (d, siteId) => { const r = await onAdd(siteId, d); if (r) done(`Đã thêm “${d.name.trim()}”.`, { ...LIST_VIEW, siteId: v.siteId ? siteId : '', sel: r.uid, page: null, scroll: v.scroll }); };
  const toggle = async () => { const to = sel.kind === 'active' ? 'paused' : 'active'; if (await onToggle(sel)) done(to === 'paused' ? `Đã tạm dừng “${sel.d.name}”. Bài và từ khóa đã có không bị xóa.` : `“${sel.d.name}” được dùng lại.`, { sel: `${sel.siteId}/${to}/${sel.uid.split('/').slice(2).join('/')}`, page: pg.page }); };
  const goGroup = (key) => filter({ group: key, kind: 'active', siteId: '', q: '', objective: '' });
  return (
    <div className="ik-sheet ik-detail" ref={host} data-st-screen="list">
      <Back label={backLabel} onClick={onBack} />
      <Head title="Chủ đề của các website" testId="strategy-topics" meta={[`${fmt(n('active'))} đang dùng`, n('paused') ? `${fmt(n('paused'))} tạm dừng` : null, n('proposal') ? `${fmt(n('proposal'))} đề xuất` : null]} text="Chọn một dòng để xem mục tiêu, khách hàng, phạm vi và căn cứ của chủ đề."
        actions={<Btn ghost onClick={() => { setNotice(null); set({ mode: 'add' }); }} disabled={!!why} title={why || undefined} act="topic-add">Thêm chủ đề</Btn>} />
      {failed.length > 0 && <Notice tone="err" testId="partial" title={`${failed.length} website chưa đọc được`} text={`Danh sách chưa có chủ đề của ${failed.map((r) => r.domain).join(', ')}. Các website khác vẫn đầy đủ.`} />}
      <div className="ik-tools st-tools">
        <input type="search" value={v.q} placeholder="Tìm chủ đề, mục tiêu, khách hàng" aria-label="Tìm chủ đề" onChange={(e) => filter({ q: e.target.value })} data-st-search="1" />
        <select value={v.kind} aria-label="Trạng thái" onChange={(e) => filter({ kind: e.target.value })} data-st-filter="kind">{Object.entries(TOPIC_STATES).map(([k, [l]]) => <option key={k} value={k}>{l} ({n(k)})</option>)}</select>
        {rows.length > 1 && <select value={v.siteId} aria-label="Website" onChange={(e) => filter({ siteId: e.target.value })} data-st-filter="site"><option value="">Mọi website</option>{rows.map((r) => <option key={r.siteId} value={r.siteId}>{r.domain}</option>)}</select>}
        {groups.length > 0 && <select value={v.group} aria-label="Nhóm kiến thức" onChange={(e) => filter({ group: e.target.value })} data-st-filter="group"><option value="">Mọi nhóm kiến thức</option>{groups.map(([k, l]) => <option key={k} value={k}>{l}</option>)}<option value="none">Chưa gắn nhóm</option></select>}
        {topics.some((t) => t.d.objective) && <select value={v.objective} aria-label="Loại mục tiêu" onChange={(e) => filter({ objective: e.target.value })} data-st-filter="objective"><option value="">Mọi mục tiêu</option>{OBJECTIVES.map((o) => <option key={o} value={o}>{objectiveLabel(o)}</option>)}</select>}
        <span className="ik-quiet" data-ik-total={found.length}>{loading ? `Đang tải ${loading} website…` : found.length ? `${fmt(found.length)} chủ đề` : 'Không có kết quả'}</span>
        {filterOn && <Link onClick={() => set({ ...LIST_VIEW })} act="clear-filter">Bỏ lọc</Link>}
      </div>
      {!sel && v.mode !== 'add' ? <div className="ik-empty" data-st-empty="list"><b>{topics.length ? 'Không có chủ đề phù hợp' : loading ? 'Đang tải chủ đề…' : 'Chưa có chủ đề nào'}</b><span>{topics.length ? 'Thử từ khác hoặc bỏ lọc.' : 'Chủ đề hiện ở đây sau khi chiến lược của website được duyệt.'}</span></div> : (
        <div className="ik-split rs-split">
          <div data-p2-rows="topics">
            <div className="ik-row ik-row-head st-row"><span>Chủ đề</span><span>Website</span><span>Mục tiêu</span></div>
            {!found.length && <p className="ik-quiet">Không còn chủ đề nào khớp bộ lọc.</p>}
            {pg.rows.map((t) => (
              <button key={t.uid} type="button" className={`ik-row st-row${v.mode !== 'add' && sel === t ? ' on' : ''}`} aria-pressed={sel === t} onClick={() => { setNotice(null); act.setError(null); set({ sel: t.uid, mode: null, page: pg.page }); }} data-p2-row={t.uid}>
                <span><span className="rs-text rs-name">{t.d.name}</span><span className="ik-quiet rs-sub">{t.groups.length ? t.groups.map((g) => g.label).join(', ') : 'Chưa gắn nhóm kiến thức'}</span></span>
                <span className="st-dom">{t.domain}</span><span className="ik-quiet">{objectiveLabel(t.d.objective) || '–'}</span>
              </button>
            ))}
            {pg.pages > 1 && <div className="ik-pager" data-ik-pages={pg.pages}><Link disabled={pg.page <= 1} onClick={() => set({ page: pg.page - 1, sel: null })} act="prev">← Trang trước</Link><span>Trang {pg.page}/{pg.pages}</span><Link disabled={pg.page >= pg.pages} onClick={() => set({ page: pg.page + 1, sel: null })} act="next">Trang sau →</Link></div>}
          </div>
          <aside className="ik-panel" ref={panel} data-st-panel={v.mode === 'add' ? 'add' : sel.uid}>
            {v.mode === 'add' ? <TopicForm catalog={model.catalog} key="add" sites={v.siteId && can.some((r) => r.siteId === Number(v.siteId)) ? can.filter((r) => r.siteId === Number(v.siteId)) : can} busy={act.busy} error={act.error} onSave={add} onClose={() => { act.setError(null); set({ mode: null }); }} />
              : v.mode === 'edit' && sel.kind !== 'proposal' ? <TopicForm catalog={model.catalog} key={sel.uid} d={sel.d} busy={act.busy} error={act.error} onSave={save} onClose={() => { act.setError(null); set({ mode: null }); }} />
                : (
                  <>
                    {notice && <p className="rs-moved" role="status" data-st-done="1">{notice}</p>}
                    {outside && <p className="ik-quiet rs-outside">Chủ đề này không còn thuộc danh sách đang lọc.</p>}
                    <div className="rs-panel-top"><span>{sel.domain}</span><TopicState kind={sel.kind} /></div>
                    <h3 className="rs-heading" data-st-title="1">{sel.d.name}</h3>
                    {sel.kind === 'proposal'
                      ? <div className="st-acts"><Btn small onClick={() => openSite({ siteId: sel.siteId }, 'expand')} act="topic-decide">Xem và quyết định</Btn></div>
                      : <div className="st-acts"><Btn small ghost onClick={() => { setNotice(null); set({ mode: 'edit', sel: sel.uid, page: pg.page }); }} disabled={!!act.busy || !!row.stale} act="topic-edit">Sửa</Btn><Btn small ghost onClick={toggle} disabled={!!act.busy || !!row.stale || (sel.kind === 'active' && row.topics.length < 2)} title={sel.kind === 'active' && row.topics.length < 2 ? 'Website cần ít nhất một chủ đề đang dùng.' : undefined} act={sel.kind === 'active' ? 'topic-pause' : 'topic-resume'}>{act.busy ? 'Đang lưu…' : sel.kind === 'active' ? 'Tạm dừng' : 'Dùng lại'}</Btn></div>}
                    {act.error && <p className="st-warn" role="alert" data-st-error="topic">{act.error}</p>}
                    <TopicBody d={sel.d} groups={sel.groups} onGroup={goGroup} onGap={(uid) => ctx.go('market-research', 'list', { uid })}
                      quiet={sel.kind !== 'proposal'} warnings={sel.kind === 'proposal' ? ((row.status.strategy_init.proposed_additions || {}).idea_warnings || []).filter((w) => w.direction === sel.d.name) : ((row.active || {}).idea_warnings || []).filter((w) => w.direction_id === sel.d.id || w.direction === sel.d.name)}
                      extra={sel.groups.length > 0 && <p className="ik-quiet" data-st-near={near.length}>{near.length ? <>Website khác cũng có chủ đề trong nhóm này: {near.map((x) => `${x.domain} (${x.count})`).join(', ')}.</> : 'Chưa có website nào khác dùng nhóm này.'}</p>} />
                    <section><h4>Xem ở phần khác</h4><ul className="ik-links">
                      <li><button type="button" onClick={() => openSite({ siteId: sel.siteId }, 'site')} data-st-link="site">Chiến lược của {sel.domain}</button></li>
                      <li><button type="button" onClick={() => ctx.go('website-strategy')} data-st-link="direction">Định hướng website</button></li>
                      <li><button type="button" onClick={() => ctx.go('foundation', 'main', { siteId: sel.siteId })} data-st-link="keywords">Kho từ khóa của {sel.domain}</button></li>
                      <li><button type="button" onClick={() => ctx.go('industry')} data-st-link="industry">Kiến thức ngành</button></li>
                      <li><button type="button" onClick={() => ctx.go('market-research')} data-st-link="research">Nghiên cứu thị trường</button></li>
                    </ul></section>
                    <Original key={sel.uid} d={sel.d} version={sel.kind === 'proposal' ? null : row.active && row.active.version} />
                  </>
                )}
          </aside>
        </div>
      )}
    </div>
  );
}
