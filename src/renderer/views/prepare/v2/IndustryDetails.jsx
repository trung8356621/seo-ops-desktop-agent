import React, { useEffect, useMemo, useRef, useState } from 'react';
import { LoadState, fmt } from './ui';
import { Readable } from '../../../RichText';
import { Back, Head, useKeepScroll, useView } from './industryUi';
import { AUDIENCE_TYPE, LEVEL, audiencesOf, bridgesOf, byLevel, clean, namesOf, pageOf, productsOf, sourcesOf, topicsFrom } from './industryModel.mjs';

/**
 * The lists behind the overview numbers: one list, one search, direct filters, and the open item beside it. Related
 * items link to their own list by the ids the data carries; "Quay lại" returns with filters, page and scroll as left.
 */

const uniqBy = (xs, id, label) => { const m = new Map(); xs.forEach((x) => { const k = id(x); if (!m.has(k)) m.set(k, { id: k, label: label(x), n: 0 }); m.get(k).n += 1; }); return [...m.values()]; };
const kindFilter = { id: 'kind', all: 'Tất cả loại', options: (xs) => uniqBy(xs, (x) => x.kind, (x) => x.kindLabel) };
const groupFilter = { id: 'groupId', all: 'Tất cả nhóm chuyên môn', options: (xs) => uniqBy(xs, (x) => x.groupId, (x) => x.group) };

function Texts({ title, items, max = 6 }) {
  const [all, setAll] = useState(false);
  const xs = (items || []).map(clean).filter(Boolean);
  if (!xs.length) return null;
  return (
    <section><h4>{title}</h4>
      <ul>{(all ? xs : xs.slice(0, max)).map((x, i) => <li key={i}>{x}</li>)}</ul>
      {xs.length > max && <button type="button" className="p2-link" onClick={() => setAll(!all)}>{all ? 'Thu gọn' : `Xem thêm ${xs.length - max}`}</button>}
    </section>
  );
}
function Links({ title, items, to, open, side = null, none = null }) {
  const [all, setAll] = useState(false);
  if (!items.length) return none ? <section><h4>{title}</h4><p className="ik-quiet">{none}</p></section> : null;
  return (
    <section><h4>{title} ({items.length})</h4>
      <ul className="ik-links">{(all ? items : items.slice(0, 8)).map((x) => <li key={x.key || x.id}><button type="button" onClick={() => open(to, { sel: x.key || x.id })} data-ik-link={`${to}:${x.key || x.id}`}><span>{x.name}</span>{side && <em>{side(x)}</em>}</button></li>)}</ul>
      {items.length > 8 && <button type="button" className="p2-link" onClick={() => setAll(!all)}>{all ? 'Thu gọn' : `Xem thêm ${items.length - 8}`}</button>}
    </section>
  );
}
const Text = ({ children }) => (clean(children) ? <Readable text={String(children).split('\n').map(clean).join('\n')} /> : null);
function Sources({ d, x }) {
  const xs = sourcesOf(d, x);
  return <Texts title="Dựa trên" items={xs.map((s) => `${s.label}: ${s.name}`)} max={5} />;
}
const ideasText = (t) => `${fmt(t.ideaCount)} ý tưởng`;

/** One entry per list: what it is, its rows, its columns and the open item. */
export const DETAILS = {
  audiences: {
    title: 'Nhóm khách hàng', what: 'Những người mua và người ra quyết định mà nội dung cần phục vụ.', search: 'Tìm khách hàng, nhu cầu, khó khăn',
    items: (d) => d.audiences.map((a) => ({ ...a, kind: a.type || 'other', kindLabel: AUDIENCE_TYPE[a.type] || 'Khác' })).sort(byLevel('priority')),
    text: (a) => [a.name, ...(a.needs || []), ...(a.pain_points || [])], filters: [kindFilter],
    cols: [{ label: 'Loại', w: '80px', get: (a) => a.kindLabel }, { label: 'Ưu tiên', w: '90px', get: (a) => LEVEL[a.priority] || '—' }, { label: 'Dòng sản phẩm', w: '110px', num: true, get: (a, d) => fmt(productsOf(d, a.id).length) }],
    panel: ({ x, d, open }) => (
      <>
        <Texts title="Nhu cầu" items={x.needs} /><Texts title="Khó khăn" items={x.pain_points} /><Texts title="Khi nào họ mua" items={x.purchase_triggers} />
        <Texts title="Ai quyết định" items={x.decision_roles} /><Texts title="Nội dung họ quan tâm" items={x.content_interests} />
        <Links title="Dòng sản phẩm liên quan" items={productsOf(d, x.id)} to="products" open={open} none="Chưa có dòng sản phẩm nào gắn với nhóm này." />
        <Links title="Chủ đề lấy từ nhóm này" items={topicsFrom(d, `audiences.${x.id}`)} to="topics" open={open} side={ideasText} />
      </>
    ),
  },
  products: {
    title: 'Dòng sản phẩm', what: 'Các dòng sản phẩm, dịch vụ của ngành và nhóm khách hàng của từng dòng.', search: 'Tìm dòng sản phẩm',
    items: (d) => d.products.map((p) => ({ ...p, kind: p.importance || 'none', kindLabel: LEVEL[p.importance] || 'Chưa xếp mức' })).sort(byLevel('importance')),
    text: (p, d) => [p.name, ...audiencesOf(d, p).map((a) => a.name)], filters: [{ ...kindFilter, all: 'Mọi mức quan trọng' }],
    cols: [{ label: 'Mức quan trọng', w: '120px', get: (p) => p.kindLabel }, { label: 'Nhóm khách hàng', w: '120px', num: true, get: (p, d) => fmt(audiencesOf(d, p).length) }, { label: 'Chủ đề', w: '70px', num: true, get: (p, d) => fmt(topicsFrom(d, `offerings.product_families.${p.id}`).length) }],
    panel: ({ x, d, open }) => {
      const n = namesOf(d, x.name);
      return (
        <>
          <Text>{x.description || x.summary}</Text>
          <Links title="Nhóm khách hàng" items={audiencesOf(d, x)} to="audiences" open={open} side={(a) => AUDIENCE_TYPE[a.type]} none="Chưa gắn nhóm khách hàng." />
          <Links title="Chủ đề lấy từ dòng này" items={topicsFrom(d, `offerings.product_families.${x.id}`)} to="topics" open={open} side={ideasText} none="Chưa có chủ đề nào lấy từ dòng sản phẩm này." />
          <Texts title="Cách gọi khác" items={n.aliases} /><Texts title="Không nhầm với" items={n.notConfuse} />
        </>
      );
    },
  },
  groups: {
    title: 'Nhóm chuyên môn', what: 'Các mảng kiến thức lớn. Mỗi nhóm gồm nhiều chủ đề, mỗi chủ đề gồm nhiều ý tưởng.', search: 'Tìm nhóm chuyên môn',
    items: (d) => d.groups, text: (g) => [g.name, g.description], filters: [],
    cols: [{ label: 'Chủ đề', w: '80px', num: true, get: (g) => fmt(g.topicCount) }, { label: 'Ý tưởng', w: '80px', num: true, get: (g) => fmt(g.ideaCount) }],
    panel: ({ x, d, open }) => (
      <>
        <Text>{x.description}</Text>
        <Links title="Chủ đề trong nhóm" items={d.topics.filter((t) => t.groupId === x.id)} to="topics" open={open} side={ideasText} none="Nhóm chưa có chủ đề." />
        <Sources d={d} x={x} />
      </>
    ),
  },
  topics: {
    title: 'Chủ đề', what: 'Chủ đề nội dung thuộc từng nhóm chuyên môn, là nền cho chiến lược chủ đề và từ khóa.', search: 'Tìm chủ đề',
    items: (d) => d.topics, text: (t) => [t.name, t.description, t.group], filters: [groupFilter],
    cols: [{ label: 'Nhóm chuyên môn', w: 'minmax(0, .8fr)', get: (t) => t.group }, { label: 'Ý tưởng', w: '70px', num: true, get: (t) => fmt(t.ideaCount) }],
    panel: ({ x, d, open }) => (
      <>
        <div className="ik-in"><button type="button" className="p2-link" onClick={() => open('groups', { sel: x.groupId })} data-ik-link={`groups:${x.groupId}`}>{x.group}</button></div>
        <Text>{x.description}</Text>
        <Links title="Ý tưởng" items={d.ideas.filter((i) => i.topicKey === x.key)} to="ideas" open={open} none="Chủ đề chưa có ý tưởng." />
        <Sources d={d} x={x} />
      </>
    ),
  },
  ideas: {
    title: 'Ý tưởng', what: 'Góc nội dung cụ thể trong từng chủ đề. Đây chưa phải bài viết hay kế hoạch tháng.', search: 'Tìm ý tưởng', size: 50,
    items: (d) => d.ideas, text: (i) => [i.name, i.description, i.topic, i.group], filters: [groupFilter],
    cols: [{ label: 'Chủ đề', w: 'minmax(0, .8fr)', get: (i) => i.topic }],
    panel: ({ x, d, open }) => (
      <>
        <div className="ik-in"><button type="button" className="p2-link" onClick={() => open('topics', { sel: x.topicKey })} data-ik-link={`topics:${x.topicKey}`}>{x.topic}</button><span>{x.group}</span></div>
        <Text>{x.description}</Text><Sources d={d} x={x} />
      </>
    ),
  },
  needs: {
    title: 'Nhu cầu khách hàng', what: 'Việc cần giải quyết, khó khăn, câu hỏi và yếu tố quyết định chung của khách hàng trong ngành.', search: 'Tìm nhu cầu, câu hỏi',
    items: (d) => d.needs.map((n) => ({ ...n, key: `${n.kind}:${n.id}` })), text: (n) => [n.name, n.description], filters: [kindFilter],
    cols: [{ label: 'Loại', w: '140px', get: (n) => n.kindLabel }],
    panel: ({ x, d, open }) => <><Text>{x.description}</Text><Links title="Chủ đề lấy từ nhu cầu này" items={topicsFrom(d, `customer_needs.${x.kind}.${x.id}`)} to="topics" open={open} side={ideasText} /></>,
  },
  discovery: {
    title: 'Chủ đề khám phá', what: 'Chủ đề gần ngành mà khách hàng quan tâm. Dùng làm nguồn để xếp chủ đề; không cộng vào số Chủ đề.', search: 'Tìm chủ đề, từ khóa',
    items: (d) => d.discovery, text: (x) => [x.name, ...(x.keywords || [])], filters: [],
    cols: [{ label: 'Từ khóa', w: '80px', num: true, get: (x) => fmt((x.keywords || []).length) }],
    panel: ({ x, d }) => <><Text>{x.attention_reason}</Text><Texts title="Liên hệ với ngành" items={bridgesOf(d, x).map((b) => (b.label ? `${b.label}: ${b.name}` : b.name))} /><Texts title="Từ khóa" items={x.keywords} max={10} /><Texts title="Câu khách hàng thường tìm" items={x.query_examples} /></>,
  },
  breakout: {
    title: 'Hướng mở rộng', what: 'Mảng đời sống rộng hơn có thể nối về ngành. Dùng làm nguồn để xếp chủ đề; không cộng vào số Chủ đề.', search: 'Tìm hướng mở rộng, từ khóa',
    items: (d) => d.breakout, text: (x) => [x.name, ...(x.keywords || [])], filters: [],
    cols: [{ label: 'Từ khóa', w: '80px', num: true, get: (x) => fmt((x.keywords || []).length) }],
    panel: ({ x, d }) => <><Text>{x.attention_angle}</Text><Texts title="Cách nối về ngành" items={bridgesOf(d, x).map((b) => (b.label ? `${b.label}: ${b.name}` : b.name))} /><Texts title="Từ khóa" items={x.keywords} max={10} /></>,
  },
  names: {
    title: 'Tên gọi', what: 'Các cách gọi cùng một thứ và những tên dễ nhầm, để hệ thống nhận đúng sản phẩm khi đọc từ khóa.', search: 'Tìm tên gọi', size: 50,
    items: (d) => d.names, text: (n) => [n.name, ...(n.aliases || []), ...(n.do_not_confuse_with || [])], filters: [kindFilter],
    cols: [{ label: 'Loại', w: '150px', get: (n) => n.kindLabel }, { label: 'Cách gọi khác', w: 'minmax(0, .9fr)', get: (n) => (n.aliases || []).join(', ') || (n.do_not_confuse_with ? `Không nhầm với ${n.do_not_confuse_with.join(', ')}` : '—') }],
    panel: ({ x }) => <><Texts title="Cách gọi khác" items={x.aliases} max={12} /><Texts title="Không nhầm với" items={x.do_not_confuse_with} max={12} /></>,
  },
};

const VIEW = { q: '', page: 1, sel: null, kind: '', groupId: '', scroll: 0 };
const idOf = (x) => x.key || x.id;

export function Explorer({ screen, viewId, data, ws, from, onBack, open }) {
  const spec = DETAILS[screen];
  const size = spec.size || 25;
  const [v, set] = useView(viewId, VIEW);
  const host = useKeepScroll(viewId, !!data);
  const items = useMemo(() => (data ? spec.items(data) : []), [data, spec]);
  const filtered = items.filter((x) => spec.filters.every((f) => !v[f.id] || String(x[f.id]) === String(v[f.id])));
  // A link from another list names the item: open the page that holds it.
  const asked = v.page == null ? Math.floor(Math.max(0, filtered.findIndex((x) => idOf(x) === v.sel)) / size) + 1 : v.page;
  const pg = pageOf(filtered, { q: v.q, page: asked, size, text: (x) => spec.text(x, data) });
  const sel = pg.rows.find((x) => idOf(x) === v.sel) || pg.rows[0] || null;
  const panel = useRef(null);
  useEffect(() => { if (panel.current) panel.current.scrollTop = 0; }, [sel && idOf(sel)]);
  const Panel = spec.panel;
  const cols = `minmax(0, 1fr) ${spec.cols.map((c) => c.w).join(' ')}`;
  const filterOn = v.q || spec.filters.some((f) => v[f.id]);
  return (
    <div className="ik-sheet ik-detail" ref={host} data-ik-detail={screen}>
      <Back label={from ? DETAILS[from].title : 'Tổng quan'} onClick={onBack} />
      <Head title={spec.title} meta={data ? [`${fmt(items.length)} mục`] : []} text={spec.what} testId={`industry-${screen}`} />
      {!data && <LoadState state={ws.status === 'error' ? ws : { status: 'loading' }} what={spec.title.toLowerCase()} onRetry={ws.reload} testId={`industry-${screen}`} />}
      {data && items.length === 0 && <div className="ik-empty" data-ik-empty={screen}><b>Chưa có dữ liệu {spec.title.toLowerCase()}</b><span>Phần này có sau khi phân tích ngành hàng được duyệt.</span></div>}
      {data && items.length > 0 && (
        <>
          <div className="ik-tools">
            <input type="search" value={v.q} placeholder={spec.search} aria-label={spec.search} onChange={(e) => set({ q: e.target.value, page: 1 })} data-ik-search={screen} />
            {spec.filters.map((f) => {
              const opts = f.options(items);
              return opts.length > 1 && (
                <select key={f.id} value={v[f.id]} aria-label={f.all} onChange={(e) => set({ [f.id]: e.target.value, page: 1 })} data-ik-filter={f.id}>
                  <option value="">{f.all}</option>{opts.map((o) => <option key={o.id} value={o.id}>{o.label} ({o.n})</option>)}
                </select>
              );
            })}
            <span className="ik-quiet" data-ik-total={pg.total}>{pg.total ? `${fmt(pg.from)} đến ${fmt(pg.to)} trong ${fmt(pg.total)}` : 'Không có kết quả'}</span>
            {filterOn && <button type="button" className="p2-link" onClick={() => set({ q: '', page: 1, ...Object.fromEntries(spec.filters.map((f) => [f.id, ''])) })} data-ik-act="clear-filter">Bỏ lọc</button>}
          </div>
          {pg.total === 0 ? <div className="ik-empty" data-ik-empty="search"><b>Không tìm thấy mục phù hợp</b><span>Thử từ khác hoặc bỏ lọc.</span></div> : (
            <div className="ik-split">
              <div>
                <div className="ik-row ik-row-head" style={{ gridTemplateColumns: cols }}><span>Tên</span>{spec.cols.map((c) => <span key={c.label} className={c.num ? 'num' : ''}>{c.label}</span>)}</div>
                {pg.rows.map((x) => (
                  <button key={idOf(x)} type="button" className={`ik-row${sel === x ? ' on' : ''}`} style={{ gridTemplateColumns: cols }} aria-pressed={sel === x} onClick={() => set({ sel: idOf(x), page: pg.page })} data-ik-item={idOf(x)}>
                    <span className="ik-name">{x.name}</span>{spec.cols.map((c) => <span key={c.label} className={c.num ? 'num' : 'ik-quiet'}>{c.get(x, data)}</span>)}
                  </button>
                ))}
                {pg.pages > 1 && (
                  <div className="ik-pager" data-ik-pages={pg.pages}>
                    <button type="button" className="p2-link" disabled={pg.page <= 1} onClick={() => set({ page: pg.page - 1, sel: null })} data-ik-page="prev">← Trang trước</button>
                    <span>Trang {pg.page}/{pg.pages}</span>
                    <button type="button" className="p2-link" disabled={pg.page >= pg.pages} onClick={() => set({ page: pg.page + 1, sel: null })} data-ik-page="next">Trang sau →</button>
                  </div>
                )}
              </div>
              <aside className="ik-panel" ref={panel} data-ik-panel={idOf(sel)}>
                <h3>{sel.name}</h3>
                <Panel key={idOf(sel)} x={sel} d={data} open={open} />
              </aside>
            </div>
          )}
        </>
      )}
    </div>
  );
}
