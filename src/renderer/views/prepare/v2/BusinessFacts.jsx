import React, { useEffect, useRef, useState } from 'react';
import { api, unwrap, useAction, useResource, useStore } from './data';
import { Badge, Card, LoadState, Stat, Title, day, fmt } from './ui';
import { NEW, OPTIONAL, addFact, caseText, changed, draftOf, factsReady, payloadOf, removeFact, runScan, setFact, toConfirm, plainError, toggleSite, versionDiff, warned } from './factsModel.mjs';
import { Assist, factsRun, useFactsRun, useProposal, waiting } from './FactsAssist';
import './business-facts.css';

/**
 * Dữ kiện doanh nghiệp: a block on the Prepare overview and one screen behind it (facts, articles, history).
 * Optional: no step of Prepare waits for it. An agent may propose facts with their evidence (FactsAssist); entering them
 * by hand stays possible. What articles say today stands next to each field for a person to compare; no value is chosen
 * or confirmed by the app.
 */

const KEY = 'bf:facts';
const readFacts = () => unwrap(api.industry.facts());
const PLACE = { body: 'Bài viết', faq: 'FAQ', site: 'Mô tả website' };
const quoteOf = (r) => `${r.title || PLACE[r.place] || ''}${r.place === 'faq' ? ' · FAQ' : r.heading ? ` · ${r.heading}` : ''}`;

export function BusinessFactsCard({ ctx }) {
  const res = useResource(KEY, readFacts);
  if (res.status !== 'ready' && !res.data) return res.status === 'error' ? <LoadState state={res} what="dữ kiện doanh nghiệp" onRetry={res.reload} testId="business-facts" /> : null;
  if (!factsReady(res.data)) return null; // this SEO-OPS does not have it yet
  const open = (tab, key) => ctx.go('overview', 'facts', { tab, key });
  const list = res.data.businesses;
  return (
    <Card title="Dữ kiện doanh nghiệp" testId="business-facts" link={list.length ? { label: 'Thêm doanh nghiệp', onClick: () => open('assist', NEW), testId: 'business-new' } : null}>
      {!list.length && (
        <div className="bf-none">
          <span>Chưa có hồ sơ. Bài viết vẫn viết như trước; khi có hồ sơ, bài mới dùng đúng số năm, số lượng, thời gian và chính sách bạn đã xác nhận.</span>
          <Begin open={open} />
        </div>
      )}
      {list.map((b) => {
        const n = warned(b.check);
        const wait = toConfirm(b.facts);
        return (
          <div key={b.key} className="bf-biz" data-bf-business={b.key}>
            <div className="bf-biz-name">
              <b>{b.name}</b>
              <span>{b.site_ids.map((id) => domainOf(ctx, id)).join(', ') || 'Chưa gắn website nào'}{b.other_sites ? ` và ${b.other_sites} website ngoài phạm vi của bạn` : ''}</span>
            </div>
            <div className="p2-stats p2-stats-3">
              <Stat label="Đã xác nhận" value={b.counts.confirmed} onClick={() => open('facts', b.key)} testId="bf-confirmed" />
              <Stat label="Cần xác nhận" value={wait} onClick={() => open('facts', b.key)} testId="bf-to-confirm" />
              <Stat label="Bài có cảnh báo" value={n} display={n == null ? 'Chưa kiểm tra' : null} onClick={() => open('articles', b.key)} testId="bf-warned" />
            </div>
            <div className="p2-card-foot">
              <span>Phiên bản {b.version}{b.confirmed_by_name ? ` · ${b.confirmed_by_name}` : ''}{b.confirmed_at ? ` · ${day(b.confirmed_at)}` : ''}</span>
              <span className="bf-links">
                <button type="button" className="p2-link" onClick={() => open('assist', b.key)} data-bf-open="assist">Phân tích lại</button>
                <button type="button" className="p2-link" onClick={() => open('facts', b.key)} data-bf-open="facts">Cập nhật</button>
                <button type="button" className="p2-link" onClick={() => open('history', b.key)} data-bf-open="history">Lịch sử</button>
                <button type="button" className="p2-link" onClick={() => open('articles', b.key)} data-bf-open="articles">Kiểm tra bài viết</button>
              </span>
            </div>
          </div>
        );
      })}
      {list.length > 0 && res.data.unbound_site_ids.length > 0 && <div className="p2-note" data-bf-unbound={res.data.unbound_site_ids.length}>Chưa áp dụng cho: {res.data.unbound_site_ids.map((id) => domainOf(ctx, id)).join(', ')}. Các website này viết bài như trước.</div>}
    </Card>
  );
}

/** No record yet: let the agent prepare it, or enter it by hand. A proposal that waits is offered first. */
function Begin({ open }) {
  const res = useProposal(NEW);
  const run = useFactsRun();
  const n = waiting(res, null);
  const on = run && run.slot === NEW && run.status === 'running';
  return (
    <span className="bf-links bf-begin">
      <button type="button" className="p2-link" onClick={() => open('facts', NEW)} data-bf-open="new">Nhập thủ công</button>
      <button type="button" className="p2-btn" onClick={() => open('assist', NEW)} data-bf-open="assist">{on ? 'Đang phân tích, xem tiến trình' : n ? `Chọn giá trị chuẩn cho ${n} nhóm` : 'Phân tích và tạo hồ sơ'}</button>
    </span>
  );
}

const domainOf = (ctx, id) => ((ctx.ws.rows || []).find((s) => Number(s.site_id) === Number(id)) || {}).domain || `Website ${id}`;

// Edits not saved yet, kept while the person looks at another screen: business key → draft.
const kept = new Map();

export function BusinessFactsScreen({ ctx }) {
  const res = useResource(KEY, readFacts);
  const { params } = ctx.nav;
  const [key, setKey] = useState(params.key ?? null);
  const [tab, setTab] = useState(params.tab || 'facts');
  useEffect(() => { if (params.key !== undefined) setKey(params.key); if (params.tab) setTab(params.tab); }, [params]);
  const crumbs = [{ label: 'Tổng quan', onClick: () => ctx.go('overview') }, { label: 'Dữ kiện doanh nghiệp' }];
  const list = (res.data && res.data.businesses) || [];
  const business = list.find((b) => b.key === key) || (key === NEW ? null : list[0]) || null;
  const proposal = useProposal(business ? business.key : NEW);
  if (!res.data) return <><Title crumbs={crumbs} /><LoadState state={res} what="dữ kiện doanh nghiệp" onRetry={res.reload} testId="business-facts" /></>;
  if (!factsReady(res.data)) return <><Title crumbs={crumbs} /><Card><div className="p2-empty">SEO-OPS đang kết nối chưa có dữ kiện doanh nghiệp.</div></Card></>;
  const n = business ? warned(business.check) : null;
  const slot = business ? business.key : NEW;
  const wait = waiting(proposal, business);
  const tabs = [
    ...(business ? [] : [['assist', 'Phân tích', wait ? `${wait} nhóm chờ chọn` : null]]),
    ['facts', 'Dữ kiện', business ? `${business.counts.confirmed} đã xác nhận` : null],
    ...(business ? [['assist', 'Phân tích', wait ? `${wait} nhóm có giá trị mới` : null], ['articles', 'Bài viết', n == null ? 'chưa kiểm tra' : `${n} cảnh báo`], ['history', 'Lịch sử', `phiên bản ${business.version}`]] : []),
  ];
  const on = tabs.some((t) => t[0] === tab) ? tab : 'facts';
  return (
    <>
      <Title crumbs={crumbs} testId="business-facts" right={list.length > 0 && (
        <select className="p2-select" aria-label="Doanh nghiệp" value={business ? business.key : NEW} onChange={(e) => { setKey(e.target.value); setTab(e.target.value === NEW ? 'assist' : 'facts'); }} data-bf-select="1">
          {list.map((b) => <option key={b.key} value={b.key}>{b.name}</option>)}
          <option value={NEW}>Doanh nghiệp mới…</option>
        </select>
      )} />
      <div className="p2-tabs bf-tabs" role="tablist">
        {tabs.map(([id, label, note]) => <button key={id} type="button" role="tab" aria-selected={on === id} className={`p2-tab${on === id ? ' on' : ''}`} onClick={() => setTab(id)} data-bf-tab={id}>{label}{note && <span className="bf-tabnote">{note}</span>}</button>)}
      </div>
      {on === 'assist' && <Assist key={`a:${slot}`} ctx={ctx} data={res.data} business={business} domain={(id) => domainOf(ctx, id)} openManual={() => setTab('facts')} onSaved={(k) => { factsRun.clear(); setKey(k); setTab('assist'); }} />}
      {on === 'facts' && <Facts key={slot} ctx={ctx} data={res.data} business={business} onSaved={setKey} openArticles={() => setTab('articles')} reload={res.reload} />}
      {on === 'articles' && <Articles key={business.key} ctx={ctx} business={business} kinds={res.data.kinds} />}
      {on === 'history' && <Versions key={business.key} ctx={ctx} business={business} kinds={res.data.kinds} />}
    </>
  );
}

function Facts({ ctx, data, business, onSaved, openArticles, reload }) {
  const store = useStore();
  const act = useAction();
  const slot = business ? business.key : NEW;
  const [draft, setDraftState] = useState(() => (kept.has(slot) ? kept.get(slot) : draftOf(business)));
  const setDraft = (d) => { setDraftState(d); kept.set(slot, d); };
  const dirty = changed(draft, business);
  const stale = !!business && dirty && draft.version !== business.version;
  // A newer version arrived (saved here, or by somebody else while nothing was being edited).
  useEffect(() => { if (business && !dirty && draft.version !== business.version) { kept.delete(slot); setDraftState(draftOf(business)); } }, [business]); // eslint-disable-line react-hooks/exhaustive-deps
  const fresh = () => { kept.delete(slot); setDraftState(draftOf(business)); act.setError(null); };
  const seen = useResource(draft.site_ids.length ? `bf:seen:${draft.site_ids.join(',')}` : null, () => unwrap(api.industry.factsSeen(draft.site_ids)));
  const taken = Object.fromEntries(data.businesses.filter((b) => !business || b.key !== business.key).flatMap((b) => b.site_ids.map((id) => [id, b.name])));
  const save = async () => {
    const r = await act.run('save', () => unwrap(api.industry.saveFacts(payloadOf(draft))), 'Đã lưu. Bài viết từ bây giờ dùng phiên bản này; các bài cũ không thay đổi.');
    if (!r) { reload(); return; }
    kept.delete(slot);
    setDraftState(draftOf(r.business));
    store.invalidate('bf:');
    onSaved(r.business.key);
  };
  const checkedNone = seen.data && seen.data.checked === 0;
  const kindRow = (k) => <Kind key={k.key} kind={k} ctx={ctx} draft={draft} setDraft={setDraft} seen={seen.data ? seen.data.seen[k.key] || [] : null} />;
  const rare = data.kinds.filter((k) => OPTIONAL.includes(k.key) && !(business && business.facts.some((f) => f.kind === k.key)));
  return (
    <>
      <Card className="bf-who">
        <label className="bf-field"><span>Doanh nghiệp</span><input value={draft.name} maxLength={160} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Tên doanh nghiệp như trong bài viết" data-bf-name="1" /></label>
        <div className="bf-field"><span>Website áp dụng</span>
          <div className="bf-sites">
            {ctx.ws.rows.map((s) => {
              const id = Number(s.site_id);
              return <label key={id} className={taken[id] ? 'off' : ''} title={taken[id] ? `Đang dùng ${taken[id]}` : undefined}><input type="checkbox" checked={draft.site_ids.includes(id)} disabled={!!taken[id]} onChange={() => setDraft(toggleSite(draft, id))} data-bf-site={id} />{s.domain}{taken[id] && <em>{taken[id]}</em>}</label>;
            })}
          </div>
        </div>
      </Card>

      <Card className="bf-sheet">
        <div className="bf-head"><span>Dữ kiện</span><span>Giá trị được viết trong bài</span><span>Đang thấy trong dữ liệu <em>chỉ để tham khảo</em></span></div>
        {checkedNone && <div className="p2-note" data-bf-unchecked="1">Chưa kiểm tra bài nào của các website này, nên cột bên phải mới chỉ có mô tả website. {business ? <button type="button" className="p2-link" onClick={openArticles}>Kiểm tra bài viết</button> : 'Lưu hồ sơ rồi mở “Bài viết” để kiểm tra.'}</div>}
        {seen.status === 'error' && <LoadState state={seen} what="giá trị đang có trong bài" onRetry={seen.reload} testId="bf-seen" />}
        {data.kinds.filter((k) => !rare.includes(k)).map(kindRow)}
        {rare.length > 0 && <details className="bfa-more" data-bf-rare={rare.length}><summary>Nhóm không bắt buộc <span>{rare.map((k) => k.label).join(', ')}</span></summary>{rare.map(kindRow)}</details>}
      </Card>

      <div className="p2-stickybar bf-save" data-bf-dirty={dirty ? '1' : '0'}>
        {act.error && !stale && <span className="bf-err" role="alert" data-bf-error="1">{plainError(act.error)}</span>}
        {stale && <span className="bf-err" data-bf-stale="1">Đã có phiên bản {business.version}, bạn đang sửa trên phiên bản {draft.version}. <button type="button" className="p2-link" onClick={fresh}>Bỏ phần đang sửa, lấy bản mới</button></span>}
        {!act.error && !stale && <span>{act.notice && !dirty ? act.notice : dirty ? 'Có thay đổi chưa lưu. Chỉ dữ kiện đã tích “Xác nhận” được dùng khi viết bài.' : 'Chỉ dữ kiện đã tích “Xác nhận” được dùng khi viết bài.'}</span>}
        <div className="p2-stickybar-acts">
          <input value={draft.note} maxLength={300} placeholder="Ghi chú thay đổi (không bắt buộc)" onChange={(e) => setDraft({ ...draft, note: e.target.value })} data-bf-note="1" />
          <button type="button" className="p2-btn" disabled={!dirty || stale || !!act.busy || !draft.name.trim()} onClick={save} data-bf-save="1">{act.busy ? 'Đang lưu…' : 'Lưu phiên bản mới'}</button>
        </div>
      </div>
    </>
  );
}

function Kind({ kind, ctx, draft, setDraft, seen }) {
  const rows = draft.facts.filter((f) => f.kind === kind.key);
  const locked = !kind.many && rows.some((f) => f.mode === 'locked');
  const used = new Set(rows.map((f) => f.value.trim().toLowerCase()));
  return (
    <div className="bf-kind" data-bf-kind={kind.key}>
      <div className="bf-label">{kind.label}{!rows.length && <em>chưa có</em>}</div>
      <div className="bf-values">
        {rows.map((f) => <Fact key={f.uid} f={f} kind={kind} ctx={ctx} draft={draft} setDraft={setDraft} />)}
        {!locked && <button type="button" className="p2-link" onClick={() => setDraft(addFact(draft, kind.key))} data-bf-add={kind.key}>{!rows.length ? 'Thêm giá trị' : kind.many ? 'Thêm dòng' : 'Thêm ngoại lệ'}</button>}
      </div>
      <div className="bf-seen">
        {seen && seen.length === 0 && <span className="p2-note">Không thấy</span>}
        {(seen || []).slice(0, 8).map((v) => (
          <details key={v.value} data-bf-seen={v.value}>
            <summary><b>{v.value}</b><span>{v.articles} nơi</span></summary>
            {v.samples.map((s, i) => <Quote key={i} s={s} ctx={ctx} />)}
            {!used.has(v.value.trim().toLowerCase()) && !locked && <button type="button" className="p2-link" onClick={() => setDraft(addFact(draft, kind.key, v.value))} data-bf-copy={v.value}>Chép vào cột giữa, chưa xác nhận</button>}
          </details>
        ))}
      </div>
    </div>
  );
}

function Quote({ s, ctx }) {
  return (
    <div className="bf-quote">
      <q>{s.quote}</q>
      <span>{s.article_id ? <button type="button" className="p2-link" onClick={() => openArticle(s.article_id)}>{quoteOf(s)}</button> : quoteOf(s)}{s.site_id ? ` · ${domainOf(ctx, s.site_id)}` : ''}</span>
    </div>
  );
}

const openArticle = (id) => { unwrap(api.openSeoOps(`/seo/articles/${id}/edit`)).catch(() => {}); };

function Fact({ f, kind, ctx, draft, setDraft }) {
  const [open, setOpen] = useState(false);
  const set = (patch) => setDraft(setFact(draft, f.uid, patch));
  const domain = (id) => domainOf(ctx, id);
  const about = caseText(f, domain);
  return (
    <div className="bf-fact" data-bf-fact={f.value} data-bf-status={f.status}>
      <div className="bf-line">
        <input className="bf-value" value={f.value} maxLength={300} onChange={(e) => set({ value: e.target.value })} aria-label={kind.label} placeholder={kind.figure ? 'Số và đơn vị' : 'Nội dung'} />
        <label className="bf-ok"><input type="checkbox" checked={f.status === 'confirmed'} disabled={!f.value.trim()} onChange={(e) => set({ status: e.target.checked ? 'confirmed' : 'pending' })} data-bf-confirm="1" />Xác nhận</label>
        <button type="button" className="p2-link" aria-expanded={open} onClick={() => setOpen(!open)} data-bf-case="1">Điều kiện</button>
        <button type="button" className="p2-link bf-del" aria-label={`Bỏ ${kind.label} ${f.value}`} onClick={() => setDraft(removeFact(draft, f.uid))} data-bf-remove="1">Bỏ</button>
      </div>
      {(about || f.confirmed_by_name) && !open && <div className="p2-note">{[about, f.status === 'confirmed' && f.confirmed_by_name ? `${f.confirmed_by_name} xác nhận${f.confirmed_at ? ` ${day(f.confirmed_at)}` : ''}` : null].filter(Boolean).join(' · ')}</div>}
      {open && (
        <div className="bf-case">
          <label><span>Chỉ đúng khi</span><input value={f.condition} maxLength={200} disabled={f.mode === 'locked'} onChange={(e) => set({ condition: e.target.value })} placeholder="Ví dụ: đơn từ 500 sản phẩm. Để trống nếu luôn đúng" data-bf-condition="1" /></label>
          <label><span>Website</span>
            <select value={f.site_ids.length > 1 ? 'many' : f.site_ids[0] ?? ''} disabled={f.mode === 'locked'} onChange={(e) => e.target.value !== 'many' && set({ site_ids: e.target.value ? [Number(e.target.value)] : [] })} data-bf-fact-site="1">
              <option value="">Mọi website áp dụng</option>
              {f.site_ids.length > 1 && <option value="many">{f.site_ids.map(domain).join(', ')}</option>}
              {draft.site_ids.map((id) => <option key={id} value={id}>{domain(id)}</option>)}
            </select>
          </label>
          {!kind.many && <label className="bf-ok"><input type="checkbox" checked={f.mode === 'locked'} onChange={(e) => set({ mode: e.target.checked ? 'locked' : 'default' })} data-bf-lock="1" />Khóa: không có ngoại lệ nào</label>}
        </div>
      )}
    </div>
  );
}

function Articles({ ctx, business, kinds }) {
  const store = useStore();
  const act = useAction();
  const c = business.check;
  const [f, setF] = useState({ level: '', kind: '', month: '', page: 1 });
  const [run, setRun] = useState(null);
  const stop = useRef(false);
  useEffect(() => () => { stop.current = true; }, []);
  const q = { siteIds: business.site_ids, ...f };
  const res = useResource(c.checked > 0 ? `bf:articles:${JSON.stringify(q)}` : null, () => unwrap(api.industry.factsArticles(q)));
  const filter = (patch) => setF({ ...f, page: 1, ...patch });
  const scan = async () => {
    stop.current = false;
    await act.run('scan', () => runScan((body) => unwrap(api.industry.scanFacts(body)), { site_ids: business.site_ids, ...(f.month ? { month: f.month } : {}) }, { onProgress: setRun, stopped: () => stop.current }));
    store.invalidate('bf:');
  };
  const busy = act.busy === 'scan';
  return (
    <>
      <Card testId="bf-check">
        <div className="p2-stats p2-stats-3">
          <Stat label="Mâu thuẫn dữ kiện đã duyệt" value={c.checked ? c.red : null} swatch="var(--p2-red-ink)" onClick={() => filter({ level: 'red' })} testId="bf-red" />
          <Stat label="Cần xem lại" value={c.checked ? c.yellow : null} swatch="var(--p2-amber)" onClick={() => filter({ level: 'yellow' })} testId="bf-yellow" />
          <Stat label="Đã kiểm tra" value={c.checked} display={`${fmt(c.checked)}/${fmt(c.articles)}`} testId="bf-checked" />
        </div>
        <div className="p2-card-foot bf-scan">
          <span data-bf-progress={run ? run.done : ''}>
            {busy ? `Đang kiểm tra ${fmt(run ? run.done : 0)}${run && run.total != null ? `/${fmt(run.total)}` : ''} bài…` : [
              c.last_at ? `Lần cuối ${day(c.last_at)}` : 'Chưa kiểm tra lần nào', c.old ? `${fmt(c.old)} bài kiểm tra theo dữ kiện cũ hoặc đã sửa sau đó` : null, run && run.unread ? `${fmt(run.unread)} bài không có nội dung trong SEO-OPS` : null,
            ].filter(Boolean).join(' · ')}
          </span>
          <label className="bf-month"><span>Kế hoạch tháng</span><input type="month" value={f.month} disabled={busy} onChange={(e) => filter({ month: e.target.value })} data-bf-month="1" /></label>
          {busy ? <button type="button" className="p2-btn ghost" onClick={() => { stop.current = true; }} data-bf-stop="1">Dừng</button>
            : <button type="button" className="p2-btn" onClick={scan} disabled={!business.site_ids.length} data-bf-scan="1">{f.month ? `Kiểm tra bài tháng ${f.month.slice(5)}/${f.month.slice(0, 4)}` : 'Kiểm tra tất cả bài'}</button>}
        </div>
        {act.error && <div className="bf-err" role="alert">{plainError(act.error)}</div>}
        <div className="p2-note">Kiểm tra bằng quy tắc trong SEO-OPS, không dùng AI. Kết quả chỉ là cảnh báo: không sửa bài, không chặn duyệt hay xuất bản.</div>
      </Card>

      {c.checked > 0 && (
        <Card testId="bf-articles" title="Bài có cảnh báo" count={res.data ? fmt(res.data.total) : null}>
          <div className="bf-filters">
            {[['', 'Tất cả'], ['red', 'Mâu thuẫn'], ['yellow', 'Cần xem lại']].map(([id, label]) => <button key={id} type="button" className={`p2-mod${f.level === id ? ' on' : ''}`} aria-pressed={f.level === id} onClick={() => filter({ level: id })} data-bf-level={id || 'all'}>{label}</button>)}
            <select value={f.kind} aria-label="Loại dữ kiện" onChange={(e) => filter({ kind: e.target.value })} data-bf-kind-filter="1"><option value="">Mọi loại dữ kiện</option>{kinds.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}</select>
          </div>
          <LoadState state={res.data ? null : res} what="danh sách bài" onRetry={res.reload} testId="bf-articles" />
          {res.data && !res.data.items.length && <div className="p2-empty">Không có bài nào khớp.</div>}
          {res.data && res.data.items.map((a) => (
            <details key={a.article_id} className="bf-article" data-bf-article={a.article_id}>
              <summary><span className="bf-atitle">{a.title}</span><span className="p2-note">{domainOf(ctx, a.site_id)}{a.changed ? ' · đã sửa sau khi kiểm tra' : ''}</span>{a.red > 0 && <Badge tone="err">{a.red} mâu thuẫn</Badge>}{a.yellow > 0 && <Badge tone="warn">{a.yellow} cần xem</Badge>}</summary>
              {a.rows.map((r, i) => (
                <div key={i} className={`bf-find ${r.level}`} data-bf-find={r.level}>
                  <q>{r.quote}</q>
                  <span>{r.place === 'faq' ? 'FAQ' : r.heading || 'Mở bài'} · {r.label}: {r.message}</span>
                  {r.approved && <span>Dữ kiện đã duyệt: <b>{r.approved}</b></span>}
                </div>
              ))}
              <button type="button" className="p2-link" onClick={() => openArticle(a.article_id)} data-bf-edit={a.article_id}>Mở bài trong Editor ›</button>
            </details>
          ))}
          {res.data && res.data.total > res.data.per_page && (
            <div className="p2-card-foot"><button type="button" className="p2-link" disabled={f.page <= 1} onClick={() => setF({ ...f, page: f.page - 1 })}>‹ Trước</button><span>Trang {f.page}/{Math.ceil(res.data.total / res.data.per_page)}</span><button type="button" className="p2-link" disabled={f.page * res.data.per_page >= res.data.total} onClick={() => setF({ ...f, page: f.page + 1 })}>Sau ›</button></div>
          )}
        </Card>
      )}
    </>
  );
}

function Versions({ ctx, business, kinds }) {
  const res = useResource(`bf:history:${business.key}`, () => unwrap(api.industry.factsHistory(business.key)));
  const label = Object.fromEntries(kinds.map((k) => [k.key, k.label]));
  const line = (f) => `${label[f.kind] || f.kind}: ${f.value}${caseText(f, (id) => domainOf(ctx, id)) ? ` (${caseText(f, (id) => domainOf(ctx, id))})` : ''}`;
  if (!res.data) return <LoadState state={res} what="lịch sử" onRetry={res.reload} testId="bf-history" />;
  return (
    <Card testId="bf-history">
      {res.data.versions.map((v, i) => {
        const d = versionDiff(v, res.data.versions[i + 1]);
        return (
          <details key={v.version} className="bf-article" open={i === 0} data-bf-version={v.version}>
            <summary><span className="bf-atitle">Phiên bản {v.version}{i === 0 ? ', đang dùng' : ''}</span><span className="p2-note">{[v.confirmed_by_name, day(v.confirmed_at), v.change_note].filter(Boolean).join(' · ')}</span></summary>
            <ul className="p2-gaps">
              {d.added.map((f, n) => <li key={`a${n}`}>Thêm {line(f)}{f.status === 'confirmed' ? ', đã xác nhận' : ', chưa xác nhận'}</li>)}
              {d.confirmed.map((f, n) => <li key={`c${n}`}>Xác nhận {line(f)}</li>)}
              {d.removed.map((f, n) => <li key={`r${n}`} className="p2-diff-old">{line(f)}</li>)}
              {!d.added.length && !d.confirmed.length && !d.removed.length && <li>Không đổi dữ kiện (đổi tên, website hoặc cách áp dụng)</li>}
            </ul>
          </details>
        );
      })}
    </Card>
  );
}
