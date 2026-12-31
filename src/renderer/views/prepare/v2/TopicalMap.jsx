import React, { useEffect, useMemo, useState } from 'react';
import { ChartCanvas } from './ChartCanvas';
import { Badge, Card, Table, fmt } from './ui';
import { UNTAGGED, defaultGrouping, filterKeywords, filterTopics, focusLayout, groupByNode, networkLayout, relatedTopics, sharePct, structureLayout, treemapLayout } from './keywordMap.mjs';

/**
 * Topical Map of one website: the web's Structure / Network / Treemap with the same data and rules (share, user Tags,
 * DNA), plus a table of the same Topics. Click a Topic or a Tag to see its keywords next to the chart.
 */
// Two ways to look at it (Owner, 2026-12-31): the table, and one map that shows every Topic in one frame.
// Structure and Network have no button any more; their drawing stays until the Owner has accepted the new pages.
const VIEWS = [['table', 'Bảng'], ['treemap', 'Bản đồ']];
const DRAWN = ['table', 'treemap', 'structure', 'network'];
const COVERAGE = { strong: 'Mạnh', medium: 'Trung bình', weak: 'Yếu' };
const RANGES = {
  share: [['', 'Mọi tỷ trọng', 0, null], ['5', 'Từ 5%', 5, null], ['1', '1% đến dưới 5%', 1, 5], ['0', 'Dưới 1%', 0, 1]],
  keywords: [['', 'Mọi số từ khóa', 0, null], ['50', 'Từ 50 từ khóa', 50, null], ['10', '10 đến 49', 10, 50], ['0', 'Dưới 10', 0, 10]],
};

const heightNow = (full) => (full ? Math.max(320, window.innerHeight - 130) : Math.max(420, Math.min(640, window.innerHeight - 460)));

export function TopicalMap({ map: source, index, siteLabel, params, onParams, onKeywords }) {
  const [picked, setPicked] = useState(null);
  const by = source.basis === 'share' ? picked || defaultGrouping(source) : 'node';
  const map = useMemo(() => (source.basis === 'share' && by === 'node' ? groupByNode(source, index) : source), [source, index, by]);
  const [full, setFull] = useState(false);
  const [height, setHeight] = useState(() => heightNow(false));
  useEffect(() => {
    const size = () => setHeight(heightNow(full));
    const key = (e) => { if (e.key === 'Escape') setFull(false); };
    size();
    window.addEventListener('resize', size);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('resize', size); window.removeEventListener('keydown', key); };
  }, [full]);
  const view = DRAWN.includes(params.view) ? params.view : 'table';
  const [chosen, setChosen] = useState([]);
  const [rangeId, setRangeId] = useState('');
  const range = RANGES[map.basis].find((r) => r[0] === rangeId) || RANGES[map.basis][0];
  const topics = useMemo(() => filterTopics(map.topics, { groups: chosen, min: range[2], max: range[3] }), [map, chosen, range]);
  const topic = map.topics.find((t) => t.id === String(params.topic || '')) || null;
  const group = !topic && params.tag ? map.groups.find((g) => g.id === String(params.tag)) || null : null;
  const pickTopic = (id) => onParams({ view, topic: topic && topic.id === id ? null : id, tag: null });
  const pickGroup = (id) => onParams({ view, topic: null, tag: group && group.id === id ? null : id });
  const toggle = (id) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  const chart = { topics, map, topic, group, siteLabel, height, pickTopic, pickGroup };
  return (
    <Card testId="topical-map" className={`km-card${full ? ' km-full' : ''}`}>
      <div className="km-bar">
        <div className="km-seg" role="tablist" aria-label="Kiểu biểu đồ">
          {VIEWS.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={view === id} className={view === id ? 'on' : ''} onClick={() => onParams({ ...params, view: id })} data-km-view={id}>{label}</button>)}
        </div>
        <select className="km-select" value={range[0]} onChange={(e) => setRangeId(e.target.value)} aria-label={map.basis === 'share' ? 'Tỷ trọng' : 'Số từ khóa'} data-km-range="1">
          {RANGES[map.basis].map((r) => <option key={r[0]} value={r[0]}>{r[1]}</option>)}
        </select>
        {map.basis === 'share' && (
          <select className="km-select" value={by} onChange={(e) => { setPicked(e.target.value); setChosen([]); if (params.tag) onParams({ view }); }} aria-label="Nhóm theo" data-km-by={by}>
            <option value="tag">Nhóm theo Tag</option>
            <option value="node">Nhóm theo nhóm kỹ năng</option>
          </select>
        )}
        <details className="km-pick" data-km-chips={map.groups.length}>
          <summary data-km-chips-toggle="1">{map.groupLabel}: {chosen.length ? map.groups.filter((g) => chosen.includes(g.id)).map((g) => g.name).join(', ') : 'Tất cả'}</summary>
          <div>
        {map.groups.map((g) => <button key={g.id} type="button" className={`km-chip${chosen.includes(g.id) ? ' on' : ''}`} aria-pressed={chosen.includes(g.id)} onClick={() => toggle(g.id)} data-km-chip={g.id}>{g.name} <b>{fmt(g.count)}</b></button>)}
          </div>
        </details>
        {chosen.length > 0 && <button type="button" className="p2-link" onClick={() => setChosen([])} data-km-chips-clear="1">Bỏ lọc</button>}
        <span className="p2-note" data-km-count={topics.length}>{topics.length === map.total ? `${fmt(map.total)} Topic` : `${fmt(topics.length)}/${fmt(map.total)} Topic`}</span>
        <button type="button" className="p2-link km-fullbtn" onClick={() => setFull(!full)} aria-pressed={full} data-km-full={full ? 'on' : 'off'}>{full ? 'Thu lại' : 'Toàn màn hình'}</button>
      </div>
      {map.basis === 'keywords' && <div className="p2-note km-basis" data-km-basis="keywords">Backend đang chạy chưa trả Tag nhóm và tỷ trọng của Topic, nên biểu đồ tạm nhóm theo nhóm kỹ năng và tính theo số từ khóa.</div>}
      <div className={`km-split${topic || group ? ' open' : ''}`}>
        <div className="km-main">
          {!topics.length ? <div className="p2-empty">Không có Topic nào khớp bộ lọc.</div>
            : view === 'structure' ? <Structure {...chart} chosen={chosen} />
              : view === 'network' ? <Network {...chart} />
                : view === 'treemap' ? <Treemap {...chart} />
                  : <TopicTable {...chart} />}
        </div>
        {topic && <TopicPanel topic={topic} map={map} index={index} onClose={() => onParams({ view })} onTopic={(id) => onParams({ view, topic: id })} onKeywords={onKeywords} />}
        {group && <GroupPanel group={group} map={map} onClose={() => onParams({ view })} onTopic={(id) => onParams({ view, topic: id })} />}
      </div>
    </Card>
  );
}

const tipOf = (t, basis) => [t.name, basis === 'share' ? `Tỷ trọng ${t.label}` : null, t.keywords != null ? `${fmt(t.keywords)} từ khóa` : null, t.articles != null ? `${fmt(t.articles)} bài` : null, t.groups.length ? t.groups.map((g) => g.name).join(', ') : null].filter(Boolean).join(' · ');
const link = (x1, y1, x2, y2) => { const m = (y1 + y2) / 2; return `M${x1} ${y1}C${x1} ${m} ${x2} ${m} ${x2} ${y2}`; };

function Structure({ topics, map, topic, group, chosen, siteLabel, height, pickTopic, pickGroup }) {
  const g = useMemo(() => structureLayout(topics, map.groups, { site: siteLabel, chosen }), [topics, map, siteLabel, chosen]);
  const [hover, setHover] = useState(null);
  const headOf = new Map(g.groups.map((x) => [x.id, x]));
  const lit = hover || (group ? group.id : topic ? (g.topics.find((n) => n.id === topic.id) || {}).group : null);
  const cls = (id) => (lit ? (lit === id ? ' lit' : ' dim') : '');
  return (
    <ChartCanvas box={{ x: 0, y: 0, w: g.w, h: g.h }} height={height} testId="structure" resetKey={`${topics.length}|${chosen.join()}`}>
      {g.groups.map((h) => <path key={h.id} className={`km-link${cls(h.id)}`} d={link(h.x, h.y, g.root.x, g.root.y)} />)}
      {g.topics.map((n) => { const h = headOf.get(n.group); return <path key={n.id} className={`km-link${cls(n.group)}`} d={link(n.x, n.y, h.x, h.y)} />; })}
      {g.topics.map((n) => (
        <g key={n.id} className={`km-node${topic && topic.id === n.id ? ' on' : ''}${cls(n.group)}`} transform={`translate(${n.x} ${n.y})`} onClick={() => pickTopic(n.id)} data-km-topic={n.id}>
          <title>{tipOf(n.topic, map.basis)}</title>
          <rect x={-9} y={-g.topics[0].y} width={18} height={g.topics[0].y + 9} className="km-hit" />
          <circle r={4.5} className={n.group === UNTAGGED ? 'none' : ''} />
          <text transform="translate(4 -10) rotate(-90)" fontSize={g.font}>{n.text}</text>
        </g>
      ))}
      {g.groups.map((h) => {
        const w = Math.max(...h.lines.map((l) => l.length)) * g.font * 0.6 + 10;
        return (
          <g key={h.id} className={`km-head${group && group.id === h.id ? ' on' : ''}${cls(h.id)}`} transform={`translate(${h.x} ${h.y})`} onClick={() => pickGroup(h.id)} onMouseEnter={() => setHover(h.id)} onMouseLeave={() => setHover(null)} data-km-group={h.id}>
            <title>{`${h.name} · ${h.count} Topic`}</title>
            <rect x={-w / 2} y={-8} width={w} height={h.lines.length * 15 + 20} rx={6} className="km-plate" />
            <circle r={5.5} className={h.id === UNTAGGED ? 'none' : ''} />
            {h.lines.map((l, i) => <text key={i} y={21 + i * 15} textAnchor="middle" fontSize={g.font}>{l}</text>)}
          </g>
        );
      })}
      <g className="km-root" transform={`translate(${g.root.x} ${g.root.y})`}><circle r={7} /><text y={26} textAnchor="middle" fontSize={14}>{g.root.name}</text></g>
    </ChartCanvas>
  );
}

function Network({ topics, map, topic, siteLabel, height, pickTopic }) {
  const one = topic && topic.dna && topic.dna.length ? topic : null;
  const g = useMemo(() => (one ? focusLayout(one) : networkLayout(topics, { site: siteLabel })), [one, topics, siteLabel]);
  const label = (n) => <text transform={`rotate(${n.angle})`} x={n.dx} dominantBaseline="central" textAnchor={n.anchor} fontSize={g.font}>{n.text}</text>;
  return (
    <>
      {one
        ? <div className="km-crumb"><button type="button" className="p2-link" onClick={() => pickTopic(one.id)} data-km-network-back="1">‹ Toàn bộ Topic</button><span className="p2-note">{fmt(one.dna.length)} cụm DNA của {one.name}</span></div>
        : <div className="km-crumb"><span className="p2-note">{map.basis === 'share' ? 'Chấm lớn là Topic có tỷ trọng cao. Bấm một Topic để xem các cụm DNA của nó.' : 'Chấm lớn là Topic có nhiều từ khóa.'}</span></div>}
      <ChartCanvas box={{ x: g.x, y: g.y, w: g.w, h: g.h }} height={height} minStart={0.8} centered testId="network" resetKey={one ? `dna:${one.id}` : `all:${topics.length}`}>
        {g.nodes.map((n) => <line key={n.id} className="km-link" x1={0} y1={0} x2={n.x} y2={n.y} />)}
        {g.nodes.map((n) => (
          <g key={n.id} className={`km-node${n.topic ? '' : ' leaf'}${topic && n.id === topic.id ? ' on' : ''}`} transform={`translate(${n.x} ${n.y})`} onClick={n.topic ? () => pickTopic(n.id) : undefined} {...(n.topic ? { 'data-km-topic': n.id } : { 'data-km-dna': n.text })}>
            {n.topic && <title>{tipOf(n.topic, map.basis)}</title>}
            <circle r={n.r} className={n.topic && !n.topic.groups.length ? 'none' : ''} />
            {label(n)}
          </g>
        ))}
        <g className="km-root"><circle r={g.center.r} /><text y={g.center.r + 18} textAnchor="middle" fontSize={15} className="halo">{g.center.name}</text></g>
      </ChartCanvas>
    </>
  );
}

function Treemap({ topics, map, topic, height, pickTopic }) {
  const g = useMemo(() => treemapLayout(topics, { h: height }), [topics, height]);
  return (
    <ChartCanvas box={{ x: 0, y: 0, w: g.w, h: g.h }} height={height} minStart={0} testId="treemap" resetKey={`${topics.length}`}>
      {g.cells.map((c) => (
        <g key={c.id} className={`km-cell${topic && topic.id === c.id ? ' on' : ''}${c.tone > 0.55 ? ' dark' : ''}`} transform={`translate(${c.x} ${c.y})`} onClick={() => pickTopic(c.id)} data-km-topic={c.id}>
          <title>{tipOf(c.topic, map.basis)}</title>
          <rect x={1} y={1} width={Math.max(0.5, c.w - 2)} height={Math.max(0.5, c.h - 2)} rx={Math.min(4, c.w / 4, c.h / 4)} style={{ fillOpacity: 0.14 + 0.86 * c.tone }} />
          {c.lines.map((l, i) => <text key={i} x={8} y={6 + c.size * (1 + i * 1.25)} fontSize={c.size}>{l}</text>)}
          {c.lines.length > 0 && <text x={8} y={6 + c.size * (1 + c.lines.length * 1.25)} fontSize={c.size * 0.92} className="v">{c.topic.label}</text>}
        </g>
      ))}
    </ChartCanvas>
  );
}

function TopicTable({ topics, map, topic, pickTopic }) {
  const share = map.basis === 'share';
  const [sort, setSort] = useState('value');
  const rows = useMemo(() => topics.slice().sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name, 'vi') : (b[sort] ?? -1) - (a[sort] ?? -1) || a.name.localeCompare(b.name, 'vi'))), [topics, sort]);
  const max = Math.max(1e-9, ...topics.map((t) => t.value));
  const head = (key, label) => <button type="button" className={`km-sort${sort === key ? ' on' : ''}`} onClick={() => setSort(key)} data-km-sort={key}>{label}{sort === key ? ' ↓' : ''}</button>;
  return (
    <div className="km-table">
      <Table testId="topics" rows={rows} rowKey={(t) => t.id} onRow={(t) => pickTopic(t.id)} columns={[
        { key: 'name', label: head('name', 'Topic'), strong: true, render: (t) => <span className={topic && topic.id === t.id ? 'km-on' : ''}>{t.name}</span> },
        { key: 'groups', label: map.groupLabel, render: (t) => (t.groups.length ? t.groups.map((g) => g.name).join(', ') : <span className="p2-note">{map.groupLabel === 'Tag' ? 'Chưa gắn tag' : 'Chưa có'}</span>) },
        ...(share ? [{ key: 'value', label: head('value', 'Tỷ trọng'), render: (t) => <span className="km-meter"><i style={{ width: `${(t.value / max) * 100}%` }} /><b>{t.label}</b></span> }] : []),
        { key: 'keywords', label: head(share ? 'keywords' : 'value', 'Từ khóa'), render: (t) => (t.keywords == null ? 'Chưa khảo sát' : fmt(t.keywords)) },
        ...(share ? [
          { key: 'articles', label: head('articles', 'Bài viết'), render: (t) => fmt(t.articles) },
          { key: 'coverage', label: 'Độ phủ bài', render: (t) => COVERAGE[t.coverage] || '—' },
        ] : []),
      ]} />
    </div>
  );
}

const LIST = 60;
function TopicPanel({ topic, map, index, onClose, onTopic, onKeywords }) {
  const own = index.topicById.get(topic.id) || null;
  const rows = useMemo(() => filterKeywords(index.rows, { topic: topic.id }), [index, topic.id]);
  const related = useMemo(() => relatedTopics(index, topic.id), [index, topic.id]);
  const top = (m, names) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([id, n]) => ({ id, name: (names.get(id) || {}).name || id, n }));
  return (
    <aside className="km-panel" data-km-panel="topic" data-km-panel-id={topic.id}>
      <PanelHead title={topic.name} onClose={onClose} />
      <div className="km-facts">
        {map.basis === 'share' && <span><b>{topic.label}</b> tỷ trọng</span>}
        <span><b>{topic.keywords == null ? 'Chưa khảo sát' : fmt(topic.keywords)}</b>{topic.keywords == null ? '' : ' từ khóa'}</span>
        {topic.articles != null && <span><b>{fmt(topic.articles)}</b> bài</span>}
        {COVERAGE[topic.coverage] && <span>Độ phủ bài: <b>{COVERAGE[topic.coverage]}</b></span>}
      </div>
      {topic.groups.length > 0 && <div className="km-tags">{topic.groups.map((g) => <Badge key={g.id} tone="info">{g.name}</Badge>)}</div>}
      <Section title={`Từ khóa${own ? ` · ${fmt(own.keywords)}` : ''}`}>
        {!rows.length ? <div className="p2-note">{index.available ? 'Topic này chưa có từ khóa trong kho.' : 'Chưa khảo sát.'}</div> : (
          <>
            <ul className="km-list" data-km-keywords={rows.length}>{rows.slice(0, LIST).map((r) => <li key={r.ref}>{r.phrase}</li>)}</ul>
            <button type="button" className="p2-link" onClick={() => onKeywords({ topic: topic.id })} data-km-open-keywords="1">Mở trong bảng Từ khóa ›</button>
          </>
        )}
      </Section>
      {own && own.nodes.size > 0 && <Section title="Nhóm kỹ năng"><Counts items={top(own.nodes, index.nodeById)} onPick={(id) => onKeywords({ topic: topic.id, node: id })} /></Section>}
      {own && own.tags.size > 0 && <Section title="Canonical Tag"><Counts items={top(own.tags, index.tagById)} onPick={(id) => onKeywords({ topic: topic.id, tag: id })} /></Section>}
      {related.length > 0 && <Section title="Topic liên quan (chung Canonical Tag)"><ul className="km-counts">{related.map((r) => <li key={r.id}><button type="button" className="p2-link" onClick={() => onTopic(r.id)} title={r.shared.join(', ')} data-km-related={r.id}>{r.name}</button><span className="p2-note">{r.shared.length} tag chung</span></li>)}</ul></Section>}
      {topic.dna && topic.dna.length > 0 && <Section title={`DNA · ${fmt(topic.dna.length)} cụm`}><div className="p2-note">{topic.dna.join(', ')}</div></Section>}
    </aside>
  );
}

function GroupPanel({ group, map, onClose, onTopic }) {
  const topics = filterTopics(map.topics, { groups: [group.id] }).sort((a, b) => b.value - a.value);
  const known = topics.every((t) => t.keywords != null);
  return (
    <aside className="km-panel" data-km-panel="group" data-km-panel-id={group.id}>
      <PanelHead title={group.name} onClose={onClose} />
      <div className="km-facts">
        <span><b>{fmt(topics.length)}</b> Topic</span>
        {map.basis === 'share' && <span><b>{sharePct(topics.reduce((a, t) => a + t.value, 0))}</b> tỷ trọng</span>}
        <span><b>{known ? fmt(topics.reduce((a, t) => a + t.keywords, 0)) : 'Chưa khảo sát'}</b>{known ? ' từ khóa' : ''}</span>
      </div>
      <ul className="km-counts" data-km-group-topics={topics.length}>{topics.map((t) => <li key={t.id}><button type="button" className="p2-link" onClick={() => onTopic(t.id)}>{t.name}</button><span className="p2-note">{t.label}{map.basis === 'share' && t.keywords != null ? ` · ${fmt(t.keywords)} từ khóa` : ''}</span></li>)}</ul>
    </aside>
  );
}

const PanelHead = ({ title, onClose }) => <div className="km-panel-head"><h3>{title}</h3><button type="button" className="p2-link" onClick={onClose} aria-label="Đóng" data-km-close="1">Đóng</button></div>;
const Section = ({ title, children }) => <section><h4>{title}</h4>{children}</section>;
const Counts = ({ items, onPick }) => <ul className="km-counts">{items.map((x) => <li key={x.id}><button type="button" className="p2-link" onClick={() => onPick(x.id)}>{x.name}</button><span className="p2-note">{fmt(x.n)}</span></li>)}</ul>;
