import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, unwrap, useResource } from './data';
import { ActionPanel, Advanced, Badge, Card, LoadState, Table, Title, day, fmt } from './ui';
import { PLACE, catalogGrid, exactCount, filterKeywords, keywordIndex, keywordSteps, structureMode, topicalMap } from './keywordMap.mjs';
import { TopicalMap } from './TopicalMap';
import { CanonicalTags } from '../../FoundationView';
import './keyword-map.css';

/**
 * The read-only screens of Kho từ khóa: Topical Map, keyword table, Canonical Tags, decision history, plus the steps
 * and the tabs. All but the history show ONE read (review-structure), so their numbers cannot disagree.
 */
export const KEYWORD_TABS = [
  ['survey', 'Khảo sát và duyệt'],
  ['topics', 'Topical Map'],
  ['coverage', 'Skill Map và độ phủ'],
  ['keywords', 'Bảng phân loại'],
  ['tags', 'Canonical Tag'],
  ['history', 'Lịch sử quyết định'],
];

export function KeywordTabs({ screen, onGo }) {
  const on = KEYWORD_TABS.some(([id]) => id === screen) ? screen : 'survey';
  const ref = useRef(null);
  // Another tab starts at its top, not at the scroll position of the last one.
  useEffect(() => { const box = ref.current && ref.current.closest('.content'); if (box) box.scrollTop = 0; }, [on]);
  return <nav ref={ref} className="km-tabs" data-km-tabs="1">{KEYWORD_TABS.map(([id, label]) => <button key={id} type="button" className={on === id ? 'on' : ''} aria-current={on === id ? 'page' : undefined} onClick={() => onGo(id)} data-km-tab={id}>{label}</button>)}</nav>;
}

const MARK = { done: '✓', on: '•', todo: '', unknown: '?' };
export function KeywordSteps(props) {
  const steps = keywordSteps(props);
  return <ol className="p2-card km-steps" data-km-steps="1">{steps.map((s) => <li key={s.id} className={s.state} data-km-step={s.id} data-km-step-state={s.state}><b><i>{MARK[s.state]}</i>{s.label}</b><span>{s.text}</span></li>)}</ol>;
}

/**
 * The structure of one website. `rows` is the read the keywords come from (official after Apply, else the survey
 * preview); `map` always comes from the official read, whose Topical Map does not depend on the survey.
 */
export function useStructure(siteId, runRef, k) {
  const mode = structureMode(k, runRef);
  const official = useResource(`fnd:structure:${siteId}:official`, () => unwrap(api.foundation.reviewStructure(siteId, runRef, 'official')));
  const preview = useResource(mode === 'preview' ? `fnd:structure:${siteId}:preview` : null, () => unwrap(api.foundation.reviewStructure(siteId, runRef, 'preview')));
  const rows = mode === 'preview' ? preview : official;
  const index = useMemo(() => keywordIndex(rows.data), [rows.data]);
  const map = useMemo(() => (official.data ? topicalMap(official.data, index) : null), [official.data, index]);
  return { mode, official, rows, index, map };
}

const Preview = ({ mode }) => (mode === 'preview' ? <div className="p2-note" data-km-preview="1">Kết quả khảo sát, chưa áp dụng vào kho từ khóa.</div> : null);

export function TopicsScreen({ ctx, k, crumbs, right, siteId, runRef, row }) {
  const { nav, go } = ctx;
  const s = useStructure(siteId, runRef, k);
  const ready = s.map && (s.mode !== 'preview' || s.rows.data);
  return (
    <>
      <Title crumbs={[...crumbs, { label: 'Topical Map' }]} right={right} testId="keywords-topics" />
      {!ready && <LoadState state={s.official.status === 'error' ? s.official : s.rows.status === 'error' ? s.rows : { status: 'loading' }} what="Topical Map" onRetry={() => { s.official.reload(); if (s.mode === 'preview') s.rows.reload(); }} testId="topical-map" />}
      {ready && !s.map.topics.length && <ActionPanel title="Website chưa có Topic nào" text="Topical Map có dữ liệu khi từ khóa đã được gom vào Topic." secondary={{ label: 'Quay lại', onClick: () => go('foundation', 'survey', { siteId }) }} testId="topics-empty" />}
      {ready && s.map.topics.length > 0 && <><Preview mode={s.mode} /><TopicalMap key={siteId} map={s.map} index={s.index} siteLabel={row.domain} params={nav.params} onParams={(p) => go('foundation', 'topics', { ...p, siteId })} onKeywords={(f) => go('foundation', 'keywords', { siteId, ...f })} /></>}
    </>
  );
}

const PAGE = 50;
export function KeywordsTable({ ctx, k, crumbs, right, siteId, runRef }) {
  const { nav, go } = ctx;
  const s = useStructure(siteId, runRef, k);
  const { index } = s;
  const p = nav.params;
  const f = { topic: p.topic || '', node: p.node || '', catalog: p.catalog || '', tag: p.tag || '', place: p.place || '' };
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const key = JSON.stringify(f);
  useEffect(() => { setPage(1); }, [key, search, siteId]);
  const rows = useMemo(() => filterKeywords(index.rows, { ...f, search }).sort((a, b) => a.phrase.localeCompare(b.phrase, 'vi')), [index, key, search]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (patch) => go('foundation', 'keywords', { siteId, ...f, ...patch });
  const exact = search ? null : exactCount(index, f);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const at = Math.min(page, pages);
  const any = search || Object.values(f).some(Boolean);
  const catalogs = [...index.catalogById.values()].filter((c) => !f.node || c.nodeId === f.node);
  const pick = (name, label, items) => (
    <select className="km-select" value={f[name]} onChange={(e) => set({ [name]: e.target.value, ...(name === 'node' ? { catalog: '' } : {}) })} aria-label={label} data-km-filter={name}>
      <option value="">{label}</option>
      {items.map((x) => <option key={x.id} value={x.id}>{x.name}{x.keywords != null ? ` (${fmt(x.keywords)})` : ''}</option>)}
    </select>
  );
  const name = (map, ids) => (ids.length ? ids.map((id) => (map.get(id) || {}).name || id).join(', ') : <span className="p2-note">—</span>);
  return (
    <>
      <Title crumbs={[...crumbs, { label: 'Từ khóa' }]} right={right} testId="keywords-table" />
      {!s.mode && <ActionPanel title="Chưa khảo sát" text="Bảng từ khóa có dữ liệu sau khi khảo sát và phân loại." secondary={{ label: 'Quay lại', onClick: () => go('foundation', 'survey', { siteId }) }} testId="table-none" />}
      {s.mode && !s.rows.data && <LoadState state={s.rows.status === 'error' ? s.rows : { status: 'loading' }} what="từ khóa" onRetry={s.rows.reload} testId="keywords-table" />}
      {s.mode && s.rows.data && (
        <Card testId="keywords-table" className="km-card">
          <Preview mode={s.mode} />
          <div className="km-filters">
            <input className="km-search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm từ khóa, không cần gõ dấu" aria-label="Tìm từ khóa" data-km-search="1" />
            {pick('topic', 'Mọi Topic', [...index.topics, { id: 'none', name: 'Chưa có Topic', keywords: index.noTopic }])}
            {pick('node', 'Mọi nhóm kỹ năng', index.nodes)}
            {pick('catalog', 'Mọi chủ đề catalog', catalogs)}
            {pick('tag', 'Mọi Canonical Tag', index.tags)}
            {pick('place', 'Mọi trạng thái phân loại', Object.entries(PLACE).map(([id, label]) => ({ id, name: label })))}
            {any && <button type="button" className="p2-link" onClick={() => { setSearch(''); go('foundation', 'keywords', { siteId }); }} data-km-filter-clear="1">Bỏ lọc</button>}
          </div>
          <div className="p2-note" style={{ margin: '10px 0' }} data-km-rows={rows.length}>
            {fmt(rows.length)} từ khóa{any ? ` / ${fmt(index.total)}` : ''}
            {!index.complete && (exact != null ? exact > rows.length : true) ? `. Backend chỉ trả tối đa 400 từ khóa mỗi nhóm nên bảng có ${fmt(index.listed)}/${fmt(index.total)} từ khóa${any && exact != null ? `; bộ lọc này thật ra có ${fmt(exact)}` : ''}.` : ''}
          </div>
          <div className="km-table">
            <Table testId="keywords" rows={rows.slice((at - 1) * PAGE, at * PAGE)} rowKey={(r) => r.ref} empty="Không có từ khóa nào khớp bộ lọc." columns={[
              { key: 'phrase', label: 'Từ khóa', strong: true },
              { key: 'topic', label: 'Topic', render: (r) => (r.topicId ? <button type="button" className="p2-link" onClick={() => go('foundation', 'topics', { siteId, topic: r.topicId })}>{r.topicName}</button> : <span className="p2-note">Chưa có Topic</span>) },
              { key: 'node', label: 'Nhóm kỹ năng', render: (r) => (r.nodes.length ? name(index.nodeById, r.nodes) : <span className="p2-note">{PLACE[r.place]}</span>) },
              { key: 'catalog', label: 'Chủ đề catalog', render: (r) => name(index.catalogById, r.catalogs) },
              { key: 'tags', label: 'Canonical Tag', render: (r) => name(index.tagById, r.tags) },
            ]} />
          </div>
          <Pager at={at} pages={pages} onPage={setPage} />
        </Card>
      )}
    </>
  );
}

function Pager({ at, pages, onPage, busy = false }) {
  if (pages < 2) return null;
  return (
    <div className="km-pager" data-km-pager={`${at}/${pages}`}>
      <button type="button" className="p2-link" disabled={busy || at <= 1} onClick={() => onPage(at - 1)} data-km-page="prev">‹ Trước</button>
      <span className="p2-note">Trang {fmt(at)}/{fmt(pages)}</span>
      <button type="button" className="p2-link" disabled={busy || at >= pages} onClick={() => onPage(at + 1)} data-km-page="next">Sau ›</button>
    </div>
  );
}

export function TagsScreen({ ctx, k, crumbs, right, siteId, runRef }) {
  const { go, nav } = ctx;
  const s = useStructure(siteId, runRef, k);
  const { index } = s;
  const tag = index.tagById.get(String(nav.params.tag || '')) || null;
  const topics = tag ? index.topics.filter((t) => t.tags.has(tag.id)).map((t) => ({ id: t.id, name: t.name, n: t.tags.get(tag.id) })).sort((a, b) => b.n - a.n) : [];
  return (
    <>
      <Title crumbs={[...crumbs, { label: 'Canonical Tag' }]} right={right} testId="keywords-tags" />
      {s.mode && !s.rows.data && <LoadState state={s.rows.status === 'error' ? s.rows : { status: 'loading' }} what="Canonical Tag" onRetry={s.rows.reload} testId="keywords-tags" />}
      {!s.mode && <ActionPanel title="Chưa khảo sát" text="Canonical Tag có từ khóa sau khi khảo sát và phân loại." testId="tags-none" />}
      {s.mode && s.rows.data && (
        <Card title="Canonical Tag đang có từ khóa" count={fmt(index.tags.length)} testId="tags">
          <Preview mode={s.mode} />
          <div className={`km-split${tag ? ' open' : ''}`}>
            <div className="km-table">
              <Table testId="tags" rows={index.tags} rowKey={(t) => t.id} onRow={(t) => go('foundation', 'tags', { siteId, tag: tag && tag.id === t.id ? null : t.id })} empty="Chưa có Canonical Tag nào gắn với từ khóa." columns={[
                { key: 'name', label: 'Canonical Tag', strong: true, render: (t) => <span className={tag && tag.id === t.id ? 'km-on' : ''}>{t.name}</span> },
                { key: 'keywords', label: 'Từ khóa', render: (t) => fmt(t.keywords) },
                { key: 'topics', label: 'Topic', render: (t) => fmt(t.topics) },
                { key: 'catalogs', label: 'Chủ đề catalog', render: (t) => (t.catalogs.length ? t.catalogs.map((c) => (index.catalogById.get(c) || {}).name || c).join(', ') : <span className="p2-note">Chưa gắn</span>) },
              ]} />
            </div>
            {tag && (
              <aside className="km-panel" data-km-panel="tag" data-km-panel-id={tag.id}>
                <div className="km-panel-head"><h3>{tag.name}</h3><button type="button" className="p2-link" onClick={() => go('foundation', 'tags', { siteId })}>Đóng</button></div>
                <div className="km-facts"><span><b>{fmt(tag.keywords)}</b> từ khóa</span><span><b>{fmt(topics.length)}</b> Topic</span></div>
                <button type="button" className="p2-link" onClick={() => go('foundation', 'keywords', { siteId, tag: tag.id })} data-km-open-keywords="1">Mở trong bảng Từ khóa ›</button>
                <h4>Topic có từ khóa mang tag này</h4>
                <ul className="km-counts">{topics.map((t) => <li key={t.id}><button type="button" className="p2-link" onClick={() => go('foundation', 'topics', { siteId, topic: t.id })}>{t.name}</button><span className="p2-note">{fmt(t.n)}</span></li>)}</ul>
              </aside>
            )}
          </div>
        </Card>
      )}
      <Advanced label="Tạo và rà soát Canonical Tag" testId="tags-tool">{() => <CanonicalTags key={`tags-${siteId}`} siteId={siteId} dataLanguage={ctx.dataLanguage} provider={ctx.provider} />}</Advanced>
    </>
  );
}

const SOURCES = [['auto', 'Hệ thống tự duyệt'], ['owner', 'Bạn đã quyết định']];
const CATS = [['all', 'Mọi loại'], ['topic', 'Chuyển Topic'], ['quarantine', 'Cách ly'], ['case_study', 'Case Study'], ['doubt', 'Nghi vấn']];
const STATE = { evaluated: 'Giữ nguyên', proposed: 'Đề xuất', approved: 'Chờ áp dụng', rejected: 'Từ chối', applied: 'Đã áp dụng', stale: 'Hết hiệu lực', failed: 'Lỗi' };
const typeOf = (it) => (CATS.slice(1).filter(([id]) => (it.categories || []).includes(id)).map(([, label]) => label).join(', ') || 'Giữ nguyên');
const reasonOf = (it) => { const m = /^article_meta\.wp_post_type = (.+)$/.exec(it.reason || ''); return m ? `Trang gắn với từ khóa là loại ${m[1] === 'product' ? 'sản phẩm' : m[1]}` : it.reason || ''; };
const decidedAt = (it) => it.decided_at || (it.proposal && ((it.proposal.case_study && it.proposal.case_study.decided_at) || (it.proposal.auto_allow && it.proposal.auto_allow.decided_at) || it.proposal.decided_at)) || null;

/** Decisions already made, read only: nothing here asks the Owner to approve again. */
export function HistoryScreen({ crumbs, right, siteId, runRef }) {
  const [source, setSource] = useState('auto');
  const [category, setCategory] = useState('all');
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => { const t = setTimeout(() => setSearch(text.trim()), 400); return () => clearTimeout(t); }, [text]);
  useEffect(() => { setPage(1); }, [source, category, search, siteId]);
  const r = useResource(runRef ? `fnd:history:${siteId}:${runRef}:${source}:${category}:${page}:${search}` : null, () => unwrap(api.foundation.review(siteId, runRef, { category, decisionSource: source, page, ...(search ? { search } : {}) })));
  const items = (r.data && r.data.items) || [];
  const total = r.data ? Number(r.data.total || 0) : null;
  const pages = total == null ? 1 : Math.max(1, Math.ceil(total / (Number(r.data.per_page) || 50)));
  return (
    <>
      <Title crumbs={[...crumbs, { label: 'Lịch sử quyết định' }]} right={right} testId="keywords-history" />
      {!runRef ? <ActionPanel title="Chưa có lượt khảo sát" testId="history-none" /> : (
        <Card testId="history" className="km-card">
          <div className="km-filters">
            <div className="km-seg">{SOURCES.map(([id, label]) => <button key={id} type="button" className={source === id ? 'on' : ''} aria-pressed={source === id} onClick={() => setSource(id)} data-km-source={id}>{label}</button>)}</div>
            <select className="km-select" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Loại quyết định" data-km-category="1">{CATS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
            <input className="km-search" type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Tìm từ khóa" aria-label="Tìm trong lịch sử" data-km-history-search="1" />
          </div>
          {!r.data ? <div style={{ marginTop: 12 }}><LoadState state={r.status === 'error' ? r : { status: 'loading' }} what="lịch sử quyết định" onRetry={r.reload} testId="history" /></div> : (
            <>
              <div className="p2-note" style={{ margin: '10px 0' }} data-km-history-total={total}>{fmt(total)} quyết định. Chỉ để xem; không cần duyệt lại.</div>
              <div className="km-table">
                <Table testId="history" rows={items} rowKey={(it) => it.ledger_id} empty={source === 'owner' ? 'Bạn chưa phải quyết định từ khóa nào trong lượt này.' : 'Không có quyết định nào khớp bộ lọc.'} columns={[
                  { key: 'phrase', label: 'Từ khóa', strong: true },
                  { key: 'type', label: 'Loại', render: typeOf },
                  { key: 'topic', label: 'Topic', render: (it) => (it.agent_proposal && it.agent_proposal.topic_name) || (it.topic && it.topic.name) || <span className="p2-note">—</span> },
                  { key: 'reason', label: 'Căn cứ', render: (it) => (it.reason ? <span title={it.reason}>{reasonOf(it).length > 110 ? `${reasonOf(it).slice(0, 109)}…` : reasonOf(it)}</span> : <span className="p2-note">—</span>) },
                  { key: 'state', label: 'Kết quả', render: (it) => <Badge tone={it.state === 'applied' ? 'ok' : ''}>{STATE[it.state] || it.state}</Badge> },
                  { key: 'at', label: 'Ngày', render: (it) => day(decidedAt(it)) || <span className="p2-note">—</span> },
                ]} />
              </div>
              <Pager at={page} pages={pages} onPage={setPage} busy={r.status === 'loading'} />
            </>
          )}
        </Card>
      )}
    </>
  );
}

/** Skill Node × Catalog Topic with the number of keywords in each: where the coverage is thin. */
export function CatalogGrid({ ctx, k, siteId, runRef }) {
  const s = useStructure(siteId, runRef, k);
  const open = (f) => ctx.go('foundation', 'keywords', { siteId, ...f });
  if (s.mode && !s.rows.data) return <LoadState state={s.rows.status === 'error' ? s.rows : { status: 'loading' }} what="từ khóa theo chủ đề catalog" onRetry={s.rows.reload} testId="catalog-grid" />;
  const grid = catalogGrid(s.index, !!s.mode);
  if (!grid.length) return null;
  const max = Math.max(1, ...grid.flatMap((n) => n.cells.map((c) => c.value || 0)));
  return (
    <Card title="Số từ khóa theo từng chủ đề catalog" testId="catalog-grid">
      <div className="p2-note" style={{ marginBottom: 6 }}>{s.mode === 'preview' ? 'Kết quả khảo sát, chưa áp dụng. ' : ''}Ô càng đậm càng nhiều từ khóa. Bấm một ô để xem từ khóa.</div>
      <div className="km-grid">
        {grid.map((n) => (
          <div key={n.id} className="km-grid-row" data-km-node={n.id}>
            <button type="button" className="p2-link" onClick={() => open({ node: n.id })} disabled={!n.keywords}>{n.name}<br /><span className="p2-note">{n.keywords == null ? 'Chưa khảo sát' : `${fmt(n.keywords)} từ khóa`}</span></button>
            <div className="km-cells">{n.cells.map((c) => (
              <button key={c.id} type="button" className={`km-cellbtn${c.value ? '' : ' none'}`} disabled={!c.value} onClick={() => open({ node: n.id, catalog: c.id })} style={c.value ? { background: `rgba(68, 89, 221, ${(0.07 + 0.33 * Math.sqrt(c.value / max)).toFixed(3)})` } : undefined} data-km-catalog={c.id} data-km-catalog-value={c.value == null ? '' : c.value}>
                <span>{c.name}</span><b>{c.value == null ? 'Chưa khảo sát' : c.value === 0 ? 'Chưa có từ khóa' : fmt(c.value)}</b>
              </button>
            ))}</div>
          </div>
        ))}
      </div>
    </Card>
  );
}
