import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, unwrap, useAction, useResource, useResources, useStore } from './data';
import { Badge, LoadState, day, fmt } from './ui';
import { Back, Notice, useKeepScroll, useView } from './industryUi';
import { Btn, Link } from './StrategyParts';
import { kfFromStatus } from './model.mjs';
import { providerProblem } from '../../../providerChoice.mjs';
import { plainText } from '../../../RichText';
import { useScreenContext } from '../../../command/screenContext.mjs';
import { keywordsScreen, siteTableScreen } from '../../../command/screens.mjs';
import { keywordStoreService as service } from './keywordStoreService';
import {
  historyText, STAGE_FILTER, STATES, TASK_TEXT, bucketsOf, clusterNumbers, decisionOf, firstTopic, funnel, groundOf, leftOut, reasonLabel, standing, storeTasks, topicRows,
} from './keywordStoreModel.mjs';
import './keyword-store.css';

/**
 * Kho từ khóa: the whole cluster, one website, and the lookup. What the Manager needs to know about the store without
 * managing thousands of keywords; the tools of the survey are under "Nâng cao" (Keywords.jsx).
 * Reading: opening a page reads numbers only. Keywords are read a page at a time, when a list or a topic is opened.
 */
const siteKey = (id) => `kws:site:${id}`;
const statusReq = (id) => ({ key: `fnd:status:${id}`, load: () => unwrap(api.foundation.status(id)) }); // the shell already reads it
const appliedOf = (entries) => Object.fromEntries(Object.entries(entries).map(([k, e]) => [k.split(':')[2], e && e.data ? kfFromStatus(e.data).approved : 0]));

export function KeywordStoreModule({ ctx }) {
  const { nav, cluster, ws } = ctx;
  const sites = (cluster ? cluster.sites : ws.rows).map((r) => ({ site_id: Number(r.site_id), domain: r.domain }));
  const site = sites.find((s) => s.site_id === Number(nav.params.siteId)) || null;
  const p = { ctx, sites, site };
  if (nav.screen === 'lookup') return <Lookup {...p} />;
  return site ? <SitePage key={site.site_id} {...p} /> : <ClusterPage {...p} />;
}

/** The backend in use does not have these numbers yet: say so, and leave the way to the older tools open. */
function StoreError({ state, what, onRetry, children = null }) {
  if (state.kind === 'capability_required') {
    return <Notice tone="warn" testId="ks-capability" title="SEO-OPS đang chạy chưa có số liệu này" text="Phần tính số liệu của Kho từ khóa cần được cập nhật lên máy chủ. Planning không bị ảnh hưởng.">{children}</Notice>;
  }
  return <LoadState state={state} what={what} onRetry={onRetry} testId="keyword-store" />;
}

function Header({ ctx, sites, site, sub, children = null }) {
  const [q, setQ] = useState('');
  const go = (id) => ctx.go('foundation', 'main', id ? { siteId: Number(id) } : {});
  return (
    <div className="p2-title ks-title" data-p2-title="keyword-store">
      <div><h2>Kho từ khóa</h2><div className="p2-sub">{sub}</div></div>
      <div className="ks-title-tools">
        <form onSubmit={(e) => { e.preventDefault(); ctx.go('foundation', 'lookup', { ...(site ? { siteId: site.site_id } : {}), q: q.trim() }); }}>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tra cứu từ khóa, bấm Enter" aria-label="Tra cứu từ khóa" data-ks-search="1" />
        </form>
        <select className="p2-select" value={site ? site.site_id : ''} onChange={(e) => go(e.target.value)} aria-label="Website" data-p2-site-select="keyword-store">
          <option value="">Toàn cụm</option>
          {sites.map((s) => <option key={s.site_id} value={s.site_id}>{s.domain}</option>)}
        </select>
        {children}
      </div>
    </div>
  );
}

function Cards({ items }) {
  return (
    <div className="ks-cards">{items.map((c) => (
      <button key={c.id} type="button" className="p2-card ks-card" disabled={!c.onClick || !c.value} onClick={c.onClick} data-ks-card={c.id} data-value={c.value == null ? '' : c.value}>
        <strong className={c.warn && c.value ? 'warn' : ''}>{fmt(c.value)}</strong><b>{c.label}</b><span>{c.text}</span>
      </button>
    ))}</div>
  );
}
const cardsOf = (c, open) => [
  { id: 'total', value: c && c.total, label: 'Từ khóa trong kho', text: c ? `${fmt(c.usable)} từ còn dùng được` : ' ', onClick: () => open({}) },
  { id: 'selectable', value: c && c.selectable, label: 'Planning có thể chọn', text: c ? `${fmt(c.distinct)} từ không trùng ý` : ' ', onClick: () => open({ stage: 'selectable' }) },
  { id: 'priority', value: c && c.priority, label: 'Ưu tiên viết mới', text: 'Hợp chủ đề chiến lược, chưa có bài', onClick: () => open({ stage: 'priority' }) },
  { id: 'decisions', value: c && c.decisions, label: 'Cần bạn quyết định', text: c && !c.decisions ? 'Không có từ nào đang chờ' : 'Agent chưa đủ căn cứ để tự xếp', warn: true },
];

function ClusterPage({ ctx, sites }) {
  const store = useStore();
  const over = useResource('kws:overview', service.overview);
  const pending = (over.data && over.data.pending) || [];
  const wanted = sites.filter((s) => pending.map(Number).includes(s.site_id));
  const reads = useResources(wanted.map((s) => ({ key: siteKey(s.site_id), load: () => service.site(s.site_id) })));
  const status = useResources(sites.map((s) => statusReq(s.site_id)));
  // A website read before this overview, and changed since: worked out once more.
  useEffect(() => {
    const at = (store.entry('kws:overview') || {}).at;
    for (const s of wanted) { const e = store.entry(siteKey(s.site_id)); if (at && e && e.status === 'ready' && e.at < at) store.load(siteKey(s.site_id), () => service.site(s.site_id), true); }
  }, [over.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const x = useMemo(() => clusterNumbers(sites, over.data, Object.fromEntries(Object.entries(reads).map(([k, e]) => [k.split(':')[2], e]))), [sites.length, over.data, reads]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = (f) => ctx.go('foundation', 'lookup', f);
  const host = useKeepScroll('ks:cluster', !!over.data);
  useScreenContext('prepare:sites', over.data ? siteTableScreen(x.rows) : null);
  const sub = `Toàn cụm ${sites.length} website`;
  if (!over.data) return <><Header ctx={ctx} sites={sites} sub={sub} /><StoreError state={over.status === 'error' ? over : { status: 'loading' }} what="kho từ khóa" onRetry={over.reload}><AdvancedMenu ctx={ctx} siteId={ctx.siteId || (sites[0] && sites[0].site_id)} /></StoreError></>;
  return (
    <div ref={host} className="ks-page" data-ks-page="cluster">
      <Header ctx={ctx} sites={sites} sub={sub} />
      {x.building > 0 && <p className="ks-building" role="status" data-ks-building={x.building}>Đang tính số liệu mới của {fmt(x.building)} website. Bạn vẫn xem được các website khác.</p>}
      {x.failed.length > 0 && <Notice tone="err" testId="ks-failed" title={`Chưa đọc được ${x.failed.map((r) => r.domain).join(', ')}`} text={x.partial ? 'Số toàn cụm chưa gồm website này.' : 'Đang hiện số liệu lần trước của website này.'}><Link act="ks-retry" onClick={() => x.failed.forEach((r) => store.load(siteKey(r.site_id), () => service.site(r.site_id), true))}>Thử lại</Link></Notice>}
      <Cards items={cardsOf(x.counts, open)} />
      <Tasks rows={x.rows} applied={appliedOf(status)} onOpen={(t, s) => ctx.go('foundation', t.screen, { siteId: s.site_id })} />
      {x.counts && <Funnel x={x} onOpen={(stage) => open({ stage })} />}
      <section className="p2-card" data-ks-block="sites">
        <h3>Từng website</h3>
        <div className="ks-scroll"><table className="ks-table">
          <thead><tr><th>Website</th><th className="num">Trong kho</th><th className="num">Planning có thể chọn</th><th className="num">Không trùng ý</th><th className="num">Ưu tiên viết mới</th><th className="num">Cần khảo sát</th><th /></tr></thead>
          <tbody>{x.rows.map((r) => {
            const c = r.data && r.data.counts;
            const wait = r.state === 'error' ? 'Chưa đọc được' : 'Đang tính…';
            return (
              <tr key={r.site_id} className="go" onClick={() => ctx.go('foundation', 'main', { siteId: r.site_id })} data-ks-site={r.site_id} data-state={r.state}>
                <td><b>{r.domain}</b>{c && r.state === 'loading' && <em>Đang tính lại</em>}</td>
                {c ? ['total', 'selectable', 'distinct', 'priority', 'to_survey'].map((k) => <td key={k} className={`num${k === 'priority' ? ' strong' : ''}`}>{fmt(c[k])}</td>) : <td className="num ks-wait" colSpan={5}>{wait}</td>}
                <td className="act"><button type="button" className="p2-link">Xem ›</button></td>
              </tr>
            );
          })}</tbody>
        </table></div>
      </section>
    </div>
  );
}

function Tasks({ rows, applied, onOpen, one = false, children = null }) {
  const list = storeTasks(rows, applied).filter((t) => !one || t.id !== 'survey');
  if (!list.length && !children) return null;
  return (
    <section className="p2-card" data-ks-block="tasks">
      <h3>Việc cần xử lý</h3>
      {list.map((t) => (
        <div key={t.id} className="ks-task" data-ks-task={t.id} data-count={t.count}>
          <div><b>{fmt(t.count)} {TASK_TEXT[t.id][0]}</b><span>{TASK_TEXT[t.id][1]}</span></div>
          {one ? <Btn ghost small act={`ks-${t.id}`} onClick={() => onOpen(t, t.sites[0])}>{t.id === 'apply' ? 'Xem và áp dụng' : 'Xem và quyết định'}</Btn>
            : <div className="ks-task-sites">{t.sites.map((s) => <button key={s.site_id} type="button" className="p2-link" onClick={() => onOpen(t, s)} data-ks-task-site={s.site_id}>{s.domain} ({fmt(s.count)})</button>)}</div>}
        </div>
      ))}
      {children}
    </section>
  );
}

function Funnel({ x, onOpen }) {
  const steps = funnel(x);
  return (
    <section className="p2-card" data-ks-block="funnel">
      <h3>Từ kho đến bài viết mới</h3>
      <ol className="ks-funnel">{steps.map((s) => (
        <li key={s.id} data-ks-step={s.id} data-value={s.count}>
          <span className="ks-step">{s.stage ? <button type="button" className="p2-link" onClick={() => onOpen(s.stage)}>{s.label}</button> : s.label}</span>
          <span className="ks-bar"><i className={s.id === 'priority' ? 'on' : ''} style={{ width: `${Math.max(0.6, s.share * 100)}%` }} /><b>{fmt(s.count)}</b></span>
          <span className="ks-less">{s.less > 0 && <><b>Bớt {fmt(s.less)}:</b> {s.out.map((o) => (s.out.length > 1 ? `${o.text} ${fmt(o.count)}` : o.text)).join(', ')}</>}</span>
        </li>
      ))}</ol>
    </section>
  );
}

const ADVANCED = [
  ['survey', 'Khảo sát và duyệt từ khóa'], ['apply', 'Áp dụng và xác minh'], ['topics', 'Topical Map'], ['coverage', 'Skill Map và độ phủ'], ['tags', 'Canonical Tag'], ['keywords', 'Bảng từ khóa đã phân loại'], ['history', 'Lịch sử duyệt của Agent'],
];
function AdvancedMenu({ ctx, siteId }) {
  const box = useRef(null);
  useEffect(() => {
    const close = (e) => { if (box.current && box.current.open && !box.current.contains(e.target)) box.current.open = false; };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  return (
    <details ref={box} className="p2-more ks-more" data-ks-advanced="1">
      <summary>Nâng cao</summary>
      <div>
        {ADVANCED.map(([id, label]) => <button key={id} type="button" className="p2-link" onClick={() => ctx.go('foundation', id, { siteId })} data-ks-tool={id}>{label}</button>)}
        <button type="button" className="p2-link" onClick={() => ctx.go('quarantine')} data-ks-tool="quarantine">Từ khóa cách ly</button>
      </div>
    </details>
  );
}

function SitePage({ ctx, sites, site }) {
  const id = site.site_id;
  const r = useResource(siteKey(id), () => service.site(id));
  const st = useResource(statusReq(id).key, statusReq(id).load);
  const [v, set] = useView(`ks:site:${id}`, { topic: '', bucket: '', page: 1, keyword: null });
  const host = useKeepScroll(`ks:site:${id}`, !!r.data);
  const x = r.data;
  const rows = useMemo(() => (x ? topicRows(x) : []), [x]);
  const topic = rows.find((t) => t.id === v.topic) || firstTopic(rows);
  const open = (f) => ctx.go('foundation', 'lookup', { siteId: id, ...f });
  const c = x && x.counts;
  const sub = [site.domain, c && `${fmt(c.total)} từ khóa trong kho`, r.status === 'loading' && x && 'đang tính lại'].filter(Boolean).join(' · ');
  const head = <Header ctx={ctx} sites={sites} site={site} sub={sub}><AdvancedMenu ctx={ctx} siteId={id} /></Header>;
  if (!x) return <>{head}<StoreError state={r.status === 'error' ? r : { status: 'loading' }} what={`kho từ khóa của ${site.domain}`} onRetry={r.reload} /></>;
  const out = leftOut(x);
  const cell = (t, b) => {
    const num = Number(t[b]) || 0;
    return <td key={b} className={`num${b === 'priority' ? ' strong' : ''}`}>{num ? <button type="button" className="ks-num" onClick={(e) => { e.stopPropagation(); set({ topic: t.id, bucket: b, page: 1, keyword: null }); }} data-ks-cell={`${t.id}:${b}`}>{fmt(num)}</button> : <span className="ks-zero">0</span>}</td>;
  };
  return (
    <div ref={host} className="ks-page" data-ks-page="site">
      {head}
      {r.status === 'error' && <Notice tone="err" testId="ks-stale" title="Chưa đọc được số liệu mới" text={r.message}><Link act="ks-retry" onClick={r.reload}>Thử lại</Link></Notice>}
      {x.read_failed && <Notice tone="warn" testId="ks-partial" title="Chưa đọc đủ dữ liệu của website" text="Một phần dữ liệu không đọc được nên số bên dưới có thể thiếu."><Link act="ks-retry" onClick={r.reload}>Đọc lại</Link></Notice>}
      <Cards items={cardsOf(c, open)} />
      <Tasks one rows={[{ site_id: id, domain: site.domain, data: x }]} applied={appliedOf({ [`fnd:status:${id}`]: st })} onOpen={(t) => ctx.go('foundation', t.screen, { siteId: id })}>
        <SurveyTask ctx={ctx} site={site} x={x} status={st.data} />
      </Tasks>
      <div className="ks-two">
        <section className="p2-card" data-ks-block="topics">
          <h3>Theo chủ đề chiến lược</h3>
          {x.strategy_version == null ? <p className="ik-quiet">Website chưa có chiến lược đang dùng nên từ khóa chưa được gắn vào chủ đề. <button type="button" className="p2-link" onClick={() => ctx.go('master-strategy', 'main', { siteId: id })}>Mở Chiến lược chủ đề ›</button></p>
            : <p className="ik-quiet">Chiến lược bản v{x.strategy_version}. Chỉ đếm từ khóa có căn cứ thuộc chủ đề, nên số nhỏ không có nghĩa là chiến lược thiếu.</p>}
          <table className="ks-table ks-topics">
            <thead><tr><th>Chủ đề</th><th className="num">Ưu tiên</th><th className="num">Đã có bài</th><th className="num">Giữ chỗ</th><th className="num">Trùng ý</th><th className="num">Cần xem xét</th></tr></thead>
            <tbody>{rows.map((t) => (
              <tr key={t.id} className={`go${topic && topic.id === t.id ? ' on' : ''}${t.kind === 'topic' ? '' : ' rest'}`} onClick={() => set({ topic: t.id, bucket: '', page: 1, keyword: null })} data-ks-topic={t.id}>
                <td><button type="button" className="st-name">{t.name}</button>{t.kind !== 'topic' && <em>{t.note}{t.open ? `. ${fmt(t.open)} từ Planning vẫn chọn được, xếp sau.` : ''}</em>}</td>
                {['priority', 'article', 'held', 'duplicate', 'review'].map((b) => cell(t, b))}
              </tr>
            ))}</tbody>
          </table>
          <button type="button" className="p2-link ks-map" onClick={() => ctx.go('foundation', 'topics', { siteId: id, view: 'treemap' })} data-ks-map="1">Xem Topical Map của website ›</button>
        </section>
        <aside className="p2-card ks-side" data-ks-panel="topic">
          {v.keyword ? <KeywordDetail key={v.keyword} ctx={ctx} siteId={id} keywordId={v.keyword} back={{ label: topic ? 'danh sách' : 'chủ đề', onClick: () => set({ keyword: null }) }} />
            : topic && <TopicPanel key={topic.id} ctx={ctx} siteId={id} topic={topic} v={v} set={set} />}
        </aside>
      </div>
      <section className="p2-card" data-ks-block="left-out">
        <h3>Không dùng cho bài mới, và lý do</h3>
        <p className="ik-quiet">{fmt(c.total - c.distinct)} từ khóa. Phần lớn được xét lại khi lý do không còn đúng.</p>
        <table className="ks-table">
          <tbody>{out.map((o) => (
            <tr key={o.id} className="go" onClick={() => open(o.filter)} data-ks-reason={o.id} data-count={o.count}><td>{o.label}<em>{o.again}</em></td><td className="num">{fmt(o.count)}</td><td className="act"><button type="button" className="p2-link">Xem ›</button></td></tr>
          ))}</tbody>
        </table>
      </section>
    </div>
  );
}

/** The Agent reads only the keywords that are new or were judged by an older strategy. Started here, seen here. */
function SurveyTask({ ctx, site, x, status }) {
  const id = site.site_id;
  const store = useStore();
  const act = useAction();
  const [ask, setAsk] = useState(false);
  const [run, setRun] = useState(null);
  useEffect(() => {
    let live = true;
    service.runner(id).then((s) => { if (live) setRun(s); }).catch(() => {});
    const off = service.onProgress(id, (cp) => { setRun((o) => ({ ...(o || {}), ...cp, live: cp.status === 'running' })); if (['done', 'error', 'paused'].includes(cp.status)) store.invalidateSite(id); });
    return () => { live = false; if (typeof off === 'function') off(); };
  }, [id, store]);
  const n = x.counts.to_survey;
  const cov = (run && run.coverage) || {};
  const survey = !!run && (!run.kind || run.kind === 'foundation.survey');
  const running = survey && run.live && run.status === 'running';
  const stopped = survey && !running && ['paused', 'interrupted', 'error'].includes(run.status);
  if (!n && !running && !stopped) return null;
  const chosen = (ctx.providers || []).find((x) => x.id === ctx.provider);
  const req = { siteId: id, dataLanguage: ctx.dataLanguage, provider: ctx.provider, providerKind: (chosen && (chosen.kind || chosen.providerKind)) || 'acp' };
  const problem = providerProblem({ provider: ctx.provider, providers: ctx.providers });
  const verified = !!(status && status.verified_at);
  const start = async (fn) => { const r = await act.run('survey', fn); if (r) { setRun(r); setAsk(false); } };
  if (running || stopped) {
    const at = cov.inventory_total ? `Đã đọc ${fmt(cov.evaluated || 0)}/${fmt(cov.inventory_total)} từ khóa.` : 'Đang chuẩn bị dữ liệu.';
    return (
      <div className="ks-task" data-ks-task="survey" data-state={running ? 'running' : run.status}>
        <div><b>{running ? 'Agent đang khảo sát từ khóa' : 'Lượt khảo sát đang dừng'}</b><span>{at} {running ? 'Bạn có thể mở màn hình khác.' : run.error || 'Phần đã đọc được giữ nguyên.'}</span>{act.error && <span className="ks-err" role="alert">{act.error}</span>}</div>
        {running ? <Link act="ks-survey-pause" disabled={!!act.busy} onClick={() => act.run('pause', () => service.pause(id))}>Tạm dừng</Link>
          : <Btn ghost small act="ks-survey-resume" disabled={!!act.busy || !!problem} title={problem ? problem.text : undefined} onClick={() => start(() => service.resume(req))}>Tiếp tục</Btn>}
      </div>
    );
  }
  return (
    <div className="ks-task" data-ks-task="survey" data-count={n} data-state={ask ? 'ask' : 'idle'}>
      <div>
        <b>{ask ? `Cho Agent khảo sát ${fmt(n)} từ khóa của ${site.domain}?` : `${fmt(n)} ${TASK_TEXT.survey[0]}`}</b>
        <span>{ask ? `Dùng ${(chosen && chosen.label) || ctx.provider || 'Agent'}. ${fmt(x.counts.total - n)} từ còn lại giữ nguyên kết quả. Kết quả chỉ vào kho sau khi được duyệt và áp dụng.` : TASK_TEXT.survey[1]}</span>
        {act.error && <span className="ks-err" role="alert" data-ks-error="survey">{act.error}</span>}
      </div>
      {!verified ? <Btn ghost small act="ks-survey-open" onClick={() => ctx.go('foundation', 'survey', { siteId: id })}>Mở lượt khảo sát hiện tại</Btn>
        : ask ? <div className="st-acts"><Btn small act="ks-survey-start" disabled={!!act.busy || !!problem} title={problem ? problem.text : undefined} onClick={() => start(() => service.survey(req))}>{act.busy ? 'Đang chuẩn bị…' : 'Bắt đầu'}</Btn><Link act="ks-survey-cancel" disabled={!!act.busy} onClick={() => setAsk(false)}>Để sau</Link></div>
          : <Btn ghost small act="ks-survey-ask" onClick={() => setAsk(true)}>Để Agent khảo sát</Btn>}
    </div>
  );
}

const LIST = 20;
let decisions = 0; // a decision made here changes the lists: they are read again under a new key
function useKeywords(f) {
  const last = useRef(null);
  const numbers = useStore().entry(f.siteId ? siteKey(f.siteId) : 'kws:overview');
  const r = useResource(`kws:list:${decisions}:${(numbers && numbers.at) || 0}:${JSON.stringify(f)}`, () => service.search(f));
  if (r.data) last.current = r.data;
  // The page before stays on screen while the next one is read.
  return { ...r, shown: r.data || last.current };
}

function TopicPanel({ ctx, siteId, topic, v, set }) {
  const buckets = bucketsOf(topic);
  const bucket = (buckets.find((b) => b.id === v.bucket) || buckets[0] || {}).id || null;
  return (
    <>
      <h3>{topic.name}</h3>
      {topic.kind === 'topic' ? <button type="button" className="p2-link" onClick={() => ctx.go('master-strategy', 'main', { siteId })} data-ks-strategy="1">Mở trong Chiến lược chủ đề ›</button> : <p className="ik-quiet">{topic.note}.</p>}
      {!bucket ? <p className="ik-quiet" data-ks-empty="topic">Chưa có từ khóa nào có căn cứ thuộc chủ đề này. Điều đó không có nghĩa là chủ đề thiếu nhu cầu tìm kiếm.</p> : (
        <>
          <div className="ks-buckets" role="tablist">{buckets.map((b) => <button key={b.id} type="button" role="tab" aria-selected={b.id === bucket} className={b.id === bucket ? 'on' : ''} onClick={() => set({ topic: topic.id, bucket: b.id, page: 1 })} data-ks-bucket={b.id}>{b.label} <b>{fmt(b.count)}</b></button>)}</div>
          <PanelList siteId={siteId} topic={topic.id} bucket={bucket} page={v.page} onPage={(page) => set({ page })} onOpen={(k) => set({ topic: topic.id, keyword: k })} />
        </>
      )}
    </>
  );
}

function PanelList({ siteId, topic, bucket, page, onPage, onOpen }) {
  const r = useKeywords({ siteId, topic, bucket, page, perPage: LIST });
  if (!r.shown || (r.status === 'error' && !r.data)) return <LoadState state={r.status === 'error' ? r : { status: 'loading' }} what="từ khóa" onRetry={r.reload} testId="ks-list" />;
  return (
    <div className={r.status === 'loading' ? 'ks-dim' : ''} data-ks-list={r.shown.total}>
      <ul className="ks-list">{r.shown.items.map((k) => <li key={k.keyword_id}><button type="button" onClick={() => onOpen(k.keyword_id)} data-ks-keyword={k.keyword_id}>{k.phrase}</button>{k.article ? <em>{plainText(k.article.title)}</em> : bucket === 'review' || bucket === 'held' ? <em>{standing(k)}</em> : null}</li>)}</ul>
      <Pages at={r.shown.page} per={r.shown.per_page} total={r.shown.total} busy={r.status === 'loading'} onPage={onPage} />
    </div>
  );
}

function Pages({ at, per, total, busy, onPage }) {
  const pages = Math.max(1, Math.ceil(total / per));
  if (pages < 2) return null;
  return <div className="ik-pager" data-ks-pager={`${at}/${pages}`}><Link disabled={busy || at <= 1} onClick={() => onPage(at - 1)} act="ks-prev">‹ Trước</Link><span>Trang {fmt(at)}/{fmt(pages)}</span><Link disabled={busy || at >= pages} onClick={() => onPage(at + 1)} act="ks-next">Sau ›</Link></div>;
}

/** Every keyword of the store, a page at a time, by any of the numbers on the pages before. */
function Lookup({ ctx, sites, site }) {
  const p = ctx.nav.params;
  const f = { q: p.q || '', stage: p.stage || '', reason: p.reason || '', state: p.state || '', topic: p.topic || '' };
  const [text, setText] = useState(f.q);
  const [v, set] = useView('ks:lookup', { page: 1, open: null });
  const id = site ? site.site_id : null;
  const at = JSON.stringify([id, f]);
  const seen = useRef(null);
  if (seen.current !== at) { if (seen.current !== null || v.at !== at) Object.assign(v, { page: 1, open: null, at }); seen.current = at; }
  const patch = (x) => { const next = { ...(id ? { siteId: id } : {}), ...f, ...x }; ctx.go('foundation', 'lookup', Object.fromEntries(Object.entries(next).filter(([, y]) => y))); };
  const typed = useRef(patch);
  typed.current = patch;
  useEffect(() => { if (text.trim() === f.q) return undefined; const t = setTimeout(() => typed.current({ q: text.trim() }), 400); return () => clearTimeout(t); }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  const names = useResource(id && f.topic ? siteKey(id) : null, () => service.site(id));
  const r = useKeywords({ ...(id ? { siteId: id } : {}), ...f, page: v.page, perPage: 50 });
  const d = r.shown;
  useScreenContext('prepare:keywords', keywordsScreen({ d, open: v.open }));
  const topicName = f.topic && names.data ? (topicRows(names.data).find((t) => t.id === f.topic) || {}).name : null;
  const any = f.q || f.stage || f.reason || f.state || f.topic;
  return (
    <div className="ks-page" data-ks-page="lookup">
      <Back label="Kho từ khóa" onClick={() => ctx.go('foundation', 'main', id ? { siteId: id } : {})} />
      <section className="ik-sheet">
        <header className="ik-head"><div className="ik-head-main"><h2>Tra cứu từ khóa</h2>{d && <div className="ik-meta"><span data-ks-total={d.total}>{fmt(d.total)} từ khóa</span><span>{site ? site.domain : `Toàn cụm ${sites.length} website`}</span></div>}</div></header>
        <div className="ik-tools ks-tools">
          <input type="search" value={text} autoFocus onChange={(e) => setText(e.target.value)} placeholder="Tìm từ khóa, không cần gõ dấu" aria-label="Tìm từ khóa" data-ks-q="1" />
          <select className="p2-select" value={id || ''} aria-label="Website" onChange={(e) => ctx.go('foundation', 'lookup', Object.fromEntries(Object.entries({ ...f, topic: '', siteId: Number(e.target.value) || null }).filter(([, y]) => y)))} data-ks-filter="site"><option value="">Toàn cụm</option>{sites.map((s) => <option key={s.site_id} value={s.site_id}>{s.domain}</option>)}</select>
          <select className="p2-select" value={f.stage} aria-label="Tình trạng" onChange={(e) => patch({ stage: e.target.value, reason: '' })} data-ks-filter="stage"><option value="">Mọi tình trạng</option>{STAGE_FILTER.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <select className="p2-select" value={f.state} aria-label="Đánh giá theo chiến lược" onChange={(e) => patch({ state: e.target.value })} data-ks-filter="state"><option value="">Mọi đánh giá</option>{Object.entries(STATES).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
          {f.reason && <span className="ks-chip" data-ks-chip="reason">{reasonLabel(f.stage, f.reason)}<button type="button" aria-label="Bỏ lý do" onClick={() => patch({ reason: '' })}>×</button></span>}
          {f.topic && <span className="ks-chip" data-ks-chip="topic">{topicName || 'Theo chủ đề'}<button type="button" aria-label="Bỏ chủ đề" onClick={() => patch({ topic: '' })}>×</button></span>}
          {any && <Link act="ks-clear" onClick={() => { setText(''); ctx.go('foundation', 'lookup', id ? { siteId: id } : {}); }}>Bỏ lọc</Link>}
        </div>
        {!d || (r.status === 'error' && !r.data) ? <StoreError state={r.status === 'error' ? r : { status: 'loading' }} what="từ khóa" onRetry={r.reload} />
          : (
            <div className={v.open ? 'ik-split' : ''}>
              <div className={r.status === 'loading' ? 'ks-dim' : ''}>
                {!d.items.length ? <div className="ik-empty" data-ks-empty="lookup"><b>Không có từ khóa nào khớp</b><span>Thử từ ngắn hơn, đổi website hoặc bỏ bớt bộ lọc.</span></div> : <table className={`ks-table ks-lookup${v.open ? ' narrow' : ''}`} data-ks-table="lookup">
                  <thead><tr><th>Từ khóa</th>{!id && <th className="site">Website</th>}<th>Tình trạng</th>{!v.open && <><th>Đánh giá</th><th>Chủ đề chiến lược</th></>}</tr></thead>
                  <tbody>{d.items.map((k) => {
                    const key = `${k.site_id}:${k.keyword_id}`;
                    return (
                      <tr key={key} className={`go${v.open === key ? ' on' : ''}`} onClick={() => set({ open: v.open === key ? null : key })} data-ks-row={key}>
                        <td><button type="button" className="st-name">{k.phrase}</button></td>{!id && <td className="site">{k.domain}</td>}
                        <td>{standing(k)}</td>{!v.open && <><td><Badge tone={(STATES[k.state] || [])[1]}>{(STATES[k.state] || [k.state])[0]}</Badge></td><td>{k.topic_name || <span className="ks-zero">{k.basis === 'several_topics' ? 'Hợp nhiều chủ đề' : '—'}</span>}</td></>}
                      </tr>
                    );
                  })}</tbody>
                </table>}
                <Pages at={d.page} per={d.per_page} total={d.total} busy={r.status === 'loading'} onPage={(page) => set({ page, open: null })} />
              </div>
              {v.open && <aside className="ik-panel" data-ks-panel="keyword"><KeywordDetail key={v.open} ctx={ctx} siteId={Number(v.open.split(':')[0])} keywordId={Number(v.open.split(':')[1])} onClose={() => set({ open: null })} withSite={!id} /></aside>}
            </div>
          )}
      </section>
    </div>
  );
}


/** One keyword in full: where it stands, why, what happened before, and the one decision the Manager can take. */
function KeywordDetail({ ctx, siteId, keywordId, back = null, onClose = null, withSite = false }) {
  const store = useStore();
  const act = useAction();
  const [ask, setAsk] = useState(false);
  const [note, setNote] = useState('');
  const r = useResource(`kws:show:${siteId}:${keywordId}`, () => service.show(siteId, keywordId));
  const top = <div className="rs-title">{back ? <button type="button" className="p2-link" onClick={back.onClick} data-ks-back="1">‹ Về {back.label}</button> : <span />}{onClose && <Link act="ks-close" onClick={onClose}>Đóng</Link>}</div>;
  if (!r.data) return <>{top}<LoadState state={r.status === 'error' ? r : { status: 'loading' }} what="từ khóa" onRetry={r.reload} testId="ks-keyword" /></>;
  const k = r.data;
  const done = decisionOf(k);
  const decide = (fn, text) => act.run('decide', async () => { await fn(); decisions += 1; setAsk(false); store.invalidateSite(siteId); return true; }, text);
  const [stateText, tone] = STATES[k.state] || [k.state, ''];
  return (
    <div data-ks-detail={keywordId} data-stage={k.stage}>
      {top}
      <h3>{k.phrase}</h3>
      <div className="ik-in">{withSite && <span>{k.domain}</span>}<Badge tone={tone}>{stateText}</Badge></div>
      <h4>Tình trạng</h4><p>{standing(k)}.{k.article && <> Bài: {plainText(k.article.title)}.</>}</p>
      <h4>Chủ đề chiến lược</h4><p>{k.topic_name && <b>{k.topic_name}. </b>}{groundOf(k)}</p>
      {k.candidate_topics && k.candidate_topics.length > 0 && !k.topic_id && k.basis === 'several_topics' && <ul>{k.candidate_topics.map((t) => <li key={t}>{t}</li>)}</ul>}
      <dl className="ks-dl">
        {k.group_name && <><dt>Nhóm kiến thức</dt><dd>{k.group_name}</dd></>}
        {k.site_topic && <><dt>Topic của website</dt><dd>{typeof k.site_topic === 'string' ? k.site_topic : k.site_topic.name}</dd></>}
        {k.impressions != null && <><dt>Lượt hiển thị GSC</dt><dd>{fmt(k.impressions)}</dd></>}
        {k.survey && <><dt>Khảo sát gần nhất</dt><dd>{day(k.survey.at)}{k.surveyed_version ? `, theo chiến lược v${k.surveyed_version}` : ''}</dd></>}
      </dl>
      {k.survey && k.survey.reason && <><h4>Agent ghi</h4><p>{plainText(k.survey.reason)}</p></>}
      {k.quarantine && <><h4>{k.stage === 'blocked' ? 'Vì sao bị cấm' : 'Vì sao bị cách ly'}</h4><p>{k.quarantine.reason || 'Không ghi lý do.'} {day(k.quarantine.at) && `(${day(k.quarantine.at)})`}</p></>}
      {k.plans && k.plans.length > 0 && <><h4>Lịch sử trong kế hoạch</h4><ul className="ks-history" data-ks-history={k.plans.length}>{k.plans.map((h, i) => {
        return <li key={i}><b>{h.plan || h.plan_ref}</b><span>{historyText(h, day(h.at))}</span></li>;
      })}</ul></>}
      {k.elsewhere && k.elsewhere.length > 0 && <><h4>Ở website khác</h4><ul className="ks-history">{k.elsewhere.map((e) => <li key={e.site_id}><b>{e.domain}</b><span>{standing(e)}</span></li>)}</ul></>}
      {act.error && <p className="ks-err" role="alert" data-ks-error="decide">{act.error}</p>}
      {act.notice && <p className="ks-ok" role="status" data-ks-done="1">{act.notice}</p>}
      {done === 'reopen' && <div className="st-acts"><Btn ghost small act="ks-reopen" disabled={!!act.busy} onClick={() => decide(() => service.reopen(siteId, keywordId), 'Đã mở lại từ khóa.')}>{act.busy ? 'Đang lưu…' : 'Mở lại từ khóa'}</Btn></div>}
      {done === 'block' && !ask && <div className="st-acts"><Link act="ks-block-ask" onClick={() => setAsk(true)}>Cấm dùng từ khóa này</Link></div>}
      {done === 'block' && ask && (
        <div className="ks-ask" data-ks-form="block">
          <p>Planning không chọn từ này cho {k.domain} đến khi bạn mở lại.{k.stage === 'held' ? ' Bài đang viết không bị ảnh hưởng.' : ''}</p>
          <input value={note} maxLength={500} placeholder="Lý do (không bắt buộc)" aria-label="Lý do" onChange={(e) => setNote(e.target.value)} data-ks-field="note" />
          <div className="st-acts"><Btn small act="ks-block" disabled={!!act.busy} onClick={() => decide(() => service.block(siteId, keywordId, note.trim() || null), 'Đã cấm dùng từ khóa.')}>{act.busy ? 'Đang lưu…' : 'Cấm dùng'}</Btn><Link act="ks-block-cancel" disabled={!!act.busy} onClick={() => setAsk(false)}>Bỏ qua</Link></div>
        </div>
      )}
    </div>
  );
}
