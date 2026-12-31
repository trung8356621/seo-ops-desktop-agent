import React, { useLayoutEffect, useMemo, useState } from 'react';
import { Readable } from '../../RichText';
import { Head, Notice, useView } from '../../views/prepare/v2/industryUi';
import { TYPE_LABEL, chunkByPlan, missingTargets } from '../plan-flow.mjs';
import { num } from '../shared';
import { HOLD, KIND, LINK_REJECT, MAX_LINKS, NO_FILTER, STAGE_TEXT, articleRows, canPick, filterArticles, linksOf, originalOf, periodText, rowNote, stageCounts } from './planModel.mjs';
import { Btn, Empty, Link, Pager, StageBadge } from './parts';
import { EXCLUDE_REASONS } from '../../views/prepare/v2/keywordStoreModel.mjs';
import { useScreenContext } from '../../command/screenContext.mjs';
import { planItemsScreen } from '../../command/screens.mjs';

const SIZE = 20;
const KEEP = { ...NO_FILTER, page: 1, open: '' };

/** Bài và Idea: every article of the plan in one list; the open one is read, corrected and decided beside it. */
export function ItemsModule({ ctx }) {
  const { board, session, plans, workPlan, sites, siteName, readOnly, locked, act, transport, provider, language, jobs, nav } = ctx;
  const [v, set] = useView('planning:items:' + ((session && session.session_ref) || ''), KEEP);
  const [picked, setPicked] = useState(() => new Set());
  const [edit, setEdit] = useState(false);
  const [regen, setRegen] = useState(null);
  const [drop, setDrop] = useState(null); // where the reason is asked: 'bulk' or the key of the open article
  // Opened from a number on another screen: exactly the rows that number counts, from the first paint on.
  useLayoutEffect(() => { if (Object.keys(nav.params).length) { set({ ...KEEP, ...nav.params }); setPicked(new Set()); } }, [nav.params]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => articleRows(plans, workPlan), [plans, workPlan]);
  const shown = useMemo(() => filterArticles(rows, v), [rows, v]);
  useScreenContext('planning:items', planItemsScreen({ session, plans, v, shown, picked, edit, size: SIZE }));
  if (!session || board.phase === 'analyzing' || !plans) return <NoList ctx={ctx} />;

  const filter = (p) => { set({ ...p, page: 1, open: '' }); setPicked(new Set()); setEdit(false); };
  const pages = Math.max(1, Math.ceil(shown.length / SIZE));
  const page = Math.min(v.page, pages);
  const part = shown.slice((page - 1) * SIZE, page * SIZE);
  const it = rows.find((r) => r.key === v.open) || null;
  const scope = rows.filter((r) => !v.site || Number(r.site_id) === Number(v.site));
  const c = stageCounts(scope);
  const off = !!act.busy || !!locked;
  const pickable = readOnly ? [] : shown.filter(canPick);
  const chosen = pickable.filter((r) => picked.has(r.key));
  const of = (...s) => chosen.filter((r) => s.includes(r.stage));
  const pageKeys = part.filter((r) => pickable.includes(r)).map((r) => r.key);
  const pageOn = pageKeys.length > 0 && pageKeys.every((k) => picked.has(k));
  const toggle = (keys, on) => setPicked((s) => { const n = new Set(s); keys.forEach((k) => (on ? n.add(k) : n.delete(k))); return n; });

  /** One call per plan and website; the list is read again also after an error, because a part may be saved. */
  const bulk = async (name, list, fn) => {
    const out = await act.run(name, async () => {
      const res = [];
      try { for (const site of [...new Set(list.map((i) => i.site_id))]) for (const p of chunkByPlan(list.filter((i) => i.site_id === site))) res.push(await fn(p, site)); } finally { await ctx.reload(); }
      return res;
    });
    if (out) setPicked(new Set());
    return out;
  };
  const approve = async (list) => {
    const r = await bulk('approve', list, (p, site) => transport.approveBulk(p.planRef, p.refs, site));
    if (!r) return;
    const skipped = r.flatMap((x) => x.skipped || []);
    act.setNotice('Đã duyệt ' + num(r.reduce((a, x) => a + Number(x.approved || 0), 0)) + ' Idea' + (skipped.length ? ', bỏ qua ' + num(skipped.length) + ' (' + skipped[0].reason + ')' : '') + '.');
  };
  // A new article has a keyword: the reason decides when it comes back to the store. A rewrite has none to give back.
  const askExclude = (from, list) => (list.some((i) => i.kind !== 'rewrite') ? setDrop(from) : exclude(list, true));
  const exclude = async (list, on, reason = null) => { if (await bulk('exclude', list, (p, site) => transport.itemsExclude(p.planRef, p.refs, on, site, reason))) { setDrop(null); act.setNotice(on ? 'Đã loại ' + num(list.length) + ' bài. Xem lại ở trạng thái Đã loại.' : 'Đã đưa lại ' + num(list.length) + ' bài.'); } };

  // The Agent writes for one website at a time.
  const running = jobs.find((j) => j.status === 'running') || null;
  const missing = scope.filter((r) => r.stage === 'missing');
  const bySite = sites.map((s) => ({ id: Number(s.id), n: missing.filter((r) => Number(r.site_id) === Number(s.id)).length })).filter((s) => s.n).sort((a, b) => b.n - a.n);
  const target = bySite[0] || null;
  const agentWhy = readOnly || locked || (!provider ? 'Chọn Agent Provider ở thanh trên cùng trước' : running ? 'Agent đang viết Idea cho ' + siteName(running.siteId) : '');
  const startIdeas = (siteId, targets, instruction = '') => act.run('ideas', async () => { await transport.ideasStart({ siteId, dataLanguage: language(siteId), provider, targets, instruction }); await ctx.refreshJobs(); return true; });
  const regenList = of('review', 'approved');
  const regenSites = [...new Set(regenList.map((r) => Number(r.site_id)))];
  const giveable = of('approved').filter((r) => r.work && !r.hold);

  return (
    <section className="ik-sheet" data-pn-sheet="items">
      <Head testId="items" title="Bài và Idea" meta={['Tháng ' + periodText(session), num(c.total) + ' bài' + (v.site ? ' của ' + siteName(v.site) : ''), num(c.review) + ' chờ duyệt']} />
      {(readOnly || locked) && <Notice testId="locked" tone={locked ? 'warn' : ''} title={readOnly || locked} />}
      <Jobs ctx={ctx} />
      {!readOnly && !running && target && (
        <Notice testId="missing" title={num(missing.length) + ' bài chưa có Idea'} text={'Agent viết từng website. ' + (bySite.length > 1 ? 'Nhiều nhất là ' + siteName(target.id) + '.' : '')}>
          <Btn act="create-ideas" disabled={off || !!agentWhy} title={agentWhy} onClick={() => startIdeas(target.id, missingTargets(missing.filter((r) => Number(r.site_id) === target.id)))}>Tạo {num(target.n)} Idea cho {siteName(target.id)}</Btn>
        </Notice>
      )}
      <div className="ik-tools pn-tools" data-panel="filters">
        <input type="search" value={v.q} placeholder="Tìm bài, từ khóa" aria-label="Tìm bài" onChange={(e) => filter({ q: e.target.value })} data-filter="q" />
        <Pick label="Tất cả website" value={v.site || ''} onChange={(x) => filter({ site: Number(x) || 0 })} name="site" options={sites.map((s) => [s.id, s.domain])} />
        <Pick label="Mọi trạng thái" value={v.stage} onChange={(x) => filter({ stage: x })} name="stage" options={['missing', 'review', 'approved', 'handed', 'excluded'].map((k) => [k, STAGE_TEXT[k] + ' (' + num(k === 'excluded' ? scope.filter((r) => r.stage === k).length : c[k]) + ')'])} />
        <Pick label="Mọi nhân viên" value={v.staff || ''} onChange={(x) => filter({ staff: Number(x) || 0 })} name="staff" options={[...new Map(rows.filter((r) => r.staff).map((r) => [r.staff, r.staffName]))].sort((a, b) => a[1].localeCompare(b[1], 'vi'))} />
        <Pick label="Mọi loại bài" value={v.kind + '|' + v.type} onChange={(x) => { const [kind, type] = (x || '|').split('|'); filter({ kind, type }); }} name="kind" empty="|"
          options={[['new|', 'Viết mới'], ['rewrite|', 'Viết lại'], ...[...new Set(rows.map((r) => r.content_type || 'unknown'))].map((t) => ['|' + t, TYPE_LABEL[t] || t])]} />
        {rows.some((r) => r.hold) && <Pick label="Vướng mắc" value={v.hold} onChange={(x) => filter({ hold: x })} name="hold" options={[['any', 'Có vướng mắc'], ...Object.entries(HOLD).filter(([k]) => rows.some((r) => r.hold === k))]} />}
        {Object.keys(NO_FILTER).some((k) => v[k]) && <Link act="clear-filter" onClick={() => filter(NO_FILTER)}>Bỏ lọc</Link>}
      </div>
      {chosen.length > 0 && (
        <div className="pn-bulk" data-panel="bulk">
          <b>{num(chosen.length)} bài đã chọn</b>
          {pageOn && chosen.length < pickable.length && <Link act="pick-all" onClick={() => toggle(pickable.map((r) => r.key), true)}>Chọn cả {num(pickable.length)} bài</Link>}
          <Link onClick={() => { setPicked(new Set()); setRegen(null); }}>Bỏ chọn</Link>
          <span className="pn-grow" />
          {of('missing', 'review', 'approved').length > 0 && <Link act="ideas-exclude" disabled={off} onClick={() => askExclude('bulk', of('missing', 'review', 'approved'))}>Loại {num(of('missing', 'review', 'approved').length)}</Link>}
          {of('excluded').length > 0 && <Link act="ideas-include" disabled={off} onClick={() => exclude(of('excluded'), false)}>Đưa lại {num(of('excluded').length)}</Link>}
          {regenList.length > 0 && <Link act="ideas-regen" disabled={off || !!agentWhy || regenSites.length > 1} title={agentWhy || (regenSites.length > 1 ? 'Chọn bài của một website' : '')} onClick={() => setRegen('')}>Agent viết lại {num(regenList.length)} Idea</Link>}
          {board.phase === 'deploying' && giveable.length > 0 && <Btn ghost act="to-handoff" disabled={off} onClick={() => { ctx.setPicked(giveable.map((r) => r.work.key)); ctx.go('handoff'); }}>Giao {num(giveable.length)} bài</Btn>}
          {of('review').length > 0 && <Btn act="ideas-approve" disabled={off} onClick={() => approve(of('review'))}>Duyệt {num(of('review').length)} Idea</Btn>}
        </div>
      )}
      {drop === 'bulk' && of('missing', 'review', 'approved').length > 0 && <div className="pn-dropbar"><DropForm list={of('missing', 'review', 'approved')} off={off} onDrop={(reason) => exclude(of('missing', 'review', 'approved'), true, reason)} onClose={() => setDrop(null)} /></div>}
      {regen !== null && regenList.length > 0 && (
        <div className="pn-foot" data-form="regen">
          <label className="pn-grow">Yêu cầu cho Agent (không bắt buộc)<input value={regen} data-field="regen-instruction" placeholder="Ví dụ: nhắm khách đặt số lượng lớn, tiêu đề ngắn hơn" onChange={(e) => setRegen(e.target.value)} /></label>
          <Link onClick={() => setRegen(null)}>Bỏ qua</Link>
          <Btn act="ideas-regen-confirm" disabled={off || !!agentWhy} onClick={async () => { const ok = await startIdeas(regenSites[0], chunkByPlan(regenList, 400), regen.trim()); if (ok) { setRegen(null); setPicked(new Set()); } }}>Viết lại</Btn>
          <p className="ik-quiet">Idea viết lại phải được duyệt lại.</p>
        </div>
      )}
      <div className={it ? 'ik-split' : ''}>
        <div>
          {!shown.length ? <Empty testId="items" title="Không có bài nào khớp" text="Đổi hoặc bỏ bộ lọc để xem các bài khác." /> : (
            <div className="pn-scroll">
              <table className={'pn-table pn-items' + (it ? ' narrow' : '')} data-table="items">
                <thead><tr>{!readOnly && <th className="pick"><input type="checkbox" aria-label="Chọn cả trang" data-act="pick-page" checked={pageOn} disabled={!pageKeys.length} onChange={() => toggle(pageKeys, !pageOn)} /></th>}<th>Bài</th><th className="site">Website</th>{!it && <><th className="kind">Loại</th><th className="staff">Nhân viên</th></>}<th className="state">Trạng thái</th></tr></thead>
                <tbody>{part.map((r) => (
                  <tr key={r.key} className={'go' + (it && it.key === r.key ? ' on' : '')} data-item={r.ref} data-stage={r.stage} onClick={(e) => { if (e.target.closest('input')) return; setEdit(false); set({ open: v.open === r.key ? '' : r.key }); }}>
                    {!readOnly && <td className="pick"><input type="checkbox" aria-label={'Chọn ' + r.title} checked={picked.has(r.key)} disabled={!canPick(r)} onChange={() => toggle([r.key], !picked.has(r.key))} /></td>}
                    <td><button type="button" className="pn-name" data-act="item-open">{r.title}</button>{!it && rowNote(r) && <span>{rowNote(r)}</span>}</td>
                    <td className="site">{siteName(r.site_id)}</td>
                    {!it && <><td className="kind">{KIND[r.kind] || r.kind}<span>{TYPE_LABEL[r.content_type] || 'Chưa rõ loại'}</span></td><td className="staff">{r.staffName || '—'}</td></>}
                    <td className="state"><StageBadge stage={r.stage} />{r.hold && <span className="pn-bad">{HOLD[r.hold] || r.hold}</span>}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
          <Pager page={page} pages={pages} total={shown.length} onPage={(n) => { set({ page: n, open: '' }); setEdit(false); }} />
        </div>
        {it && (
          <aside className="ik-panel" data-panel="item">
            {edit ? <Editor key={it.key} ctx={ctx} it={it} off={off} onClose={() => setEdit(false)} /> : <Reader ctx={ctx} it={it} off={off} onEdit={() => setEdit(true)} onApprove={() => approve([it])} onExclude={(on) => (on ? askExclude(it.key, [it]) : exclude([it], false))} drop={drop === it.key && <DropForm list={[it]} off={off} onDrop={(reason) => exclude([it], true, reason)} onClose={() => setDrop(null)} />} onClose={() => set({ open: '' })} />}
          </aside>
        )}
      </div>
    </section>
  );
}

function Pick({ label, value, onChange, options, name, empty = '' }) {
  return <select className="p2-select" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} data-filter={name}><option value={empty}>{label}</option>{options.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>;
}

export function NoList({ ctx }) {
  const analyzing = ctx.board && ctx.board.phase === 'analyzing';
  const unread = ctx.session && !analyzing;
  return (
    <section className="ik-sheet" data-pn-sheet="none">
      <Empty testId="no-plan" title={unread ? 'Chưa đọc được danh sách bài' : analyzing ? 'Kế hoạch đang được phân tích' : 'Chưa có kế hoạch'} text={unread ? 'Bấm thử lại để đọc từ SEO-OPS.' : analyzing ? 'Danh sách bài có sau khi Agent phân tích xong.' : 'Lập kế hoạch tháng trước, danh sách bài sẽ có ở đây.'}>
        {unread ? <Btn onClick={ctx.reload}>Thử lại</Btn> : <Btn act="go-plan" onClick={() => ctx.go('plan')}>{analyzing ? 'Xem tiến độ' : 'Lập kế hoạch'}</Btn>}
      </Empty>
    </section>
  );
}

const seenJobs = new Set();
/** Idea runs of the Agent; they keep going while other screens are open. */
function Jobs({ ctx }) {
  const [, tick] = useState(0);
  const { jobs, siteName, transport, act } = ctx;
  return jobs.filter((j) => j.status === 'running' || !seenJobs.has(j.siteId + ':' + j.startedAt)).map((j) => {
    const n = j.total ? num(j.updated) + '/' + num(j.total) : num(j.updated);
    const close = <Link onClick={() => { seenJobs.add(j.siteId + ':' + j.startedAt); tick((x) => x + 1); }}>Đóng</Link>;
    if (j.status === 'running') return <Notice key={j.siteId} testId="job" title={'Agent đang viết Idea cho ' + siteName(j.siteId)} text={n + ' bài đã lưu. Bạn có thể mở màn hình khác.'}><Link act="ideas-cancel" disabled={!!act.busy} onClick={() => act.run('cancel', async () => { await transport.ideasCancel(j.siteId); await ctx.refreshJobs(); })}>Dừng</Link></Notice>;
    const notes = (j.notes || []).map((t) => ' ' + t).join(''); // what the Ideas were written without
    if (j.status === 'failed') return <Notice key={j.siteId} tone="err" testId="job-failed" title={'Agent dừng sau ' + n + ' bài của ' + siteName(j.siteId)} text={(j.message || '') + ' Các Idea đã lưu được giữ nguyên.' + notes}>{close}</Notice>;
    if (j.status === 'cancelled') return <Notice key={j.siteId} testId="job-cancelled" title={'Đã dừng viết Idea cho ' + siteName(j.siteId)} text={n + ' bài đã có Idea.' + notes}>{close}</Notice>;
    return <Notice key={j.siteId} tone={j.errors || notes ? 'warn' : 'ok'} testId="job-done" title={'Agent đã viết xong ' + n + ' Idea cho ' + siteName(j.siteId)} text={(j.errors ? num(j.errors) + ' phần không dùng được, bấm tạo tiếp để viết lại.' : 'Đọc và duyệt trong danh sách.') + notes}>{close}</Notice>;
  });
}

const Part = ({ title, text }) => (text ? <><h4>{title}</h4><Readable text={text} /></> : null);

/** Why an article is left out. The keyword goes back to the store, waits, or is not used again, by this answer. */
function DropForm({ list, off, onDrop, onClose }) {
  const [code, setCode] = useState('period');
  const [note, setNote] = useState('');
  const mixed = list.some((i) => i.kind === 'rewrite');
  return (
    <div className="pn-drop" data-form="exclude">
      <b>Vì sao loại {list.length > 1 ? num(list.length) + ' bài này' : 'bài này'}?</b>
      {EXCLUDE_REASONS.map(([k, label, then]) => <label key={k}><input type="radio" name="drop-reason" checked={code === k} onChange={() => setCode(k)} data-reason={k} /><span>{label}<em>{then}</em></span></label>)}
      <input value={note} maxLength={500} placeholder="Ghi chú (không bắt buộc)" aria-label="Ghi chú" onChange={(e) => setNote(e.target.value)} data-field="drop-note" />
      {mixed && <p className="ik-quiet">Bài viết lại chỉ được loại khỏi kế hoạch, bài gốc giữ nguyên.</p>}
      <div className="ik-actions"><Btn act="exclude-confirm" disabled={off} onClick={() => onDrop({ code, ...(note.trim() ? { note: note.trim() } : {}) })}>Loại {list.length > 1 ? num(list.length) + ' bài' : 'bài'}</Btn><Link act="exclude-cancel" disabled={off} onClick={onClose}>Bỏ qua</Link></div>
    </div>
  );
}

function Reader({ ctx, it, off, onEdit, onApprove, onExclude, drop, onClose }) {
  const p = it.proposal || {};
  const links = linksOf(it);
  const editable = !ctx.readOnly && ['missing', 'review', 'approved'].includes(it.stage);
  const mine = it.handed_to;
  return (
    <>
      <div className="rs-title"><StageBadge stage={it.stage} /><Link onClick={onClose} act="item-close">Đóng</Link></div>
      <h3>{it.title}</h3>
      <div className="ik-in"><span>{ctx.siteName(it.site_id)}</span><span>{KIND[it.kind] || it.kind}</span><span>{TYPE_LABEL[it.content_type] || 'Chưa rõ loại'}</span></div>
      {it.hold && <p className="pn-bad" data-field="hold">{HOLD[it.hold] || it.hold}.</p>}
      {(editable || (it.stage === 'excluded' && !ctx.readOnly)) && (
        <div className="ik-actions pn-acts">
          {it.stage === 'review' && <Btn act="item-approve" disabled={off} onClick={onApprove}>Duyệt</Btn>}
          {editable && <Btn ghost act="item-edit" disabled={off} onClick={onEdit}>{it.stage === 'missing' ? 'Tự viết Idea' : 'Sửa'}</Btn>}
          {editable && <Link act="item-exclude" disabled={off} onClick={() => onExclude(true)}>Loại</Link>}
          {it.stage === 'excluded' && <Btn ghost act="item-include" disabled={off} onClick={() => onExclude(false)}>Đưa lại</Btn>}
        </div>
      )}
      {drop}
      <dl className="pn-dl">
        <dt>{it.kind === 'rewrite' ? 'Bài gốc' : 'Từ khóa gốc'}</dt><dd>{originalOf(it)}</dd>
        {p.primary_keyword && <><dt>Từ khóa chính</dt><dd>{p.primary_keyword}</dd></>}
        {it.cluster && <><dt>Chủ đề</dt><dd>{it.cluster}</dd></>}
        <dt>Nhân viên</dt><dd>{it.staffName || 'Chưa xếp'}{it.staffName && !mine ? ' (dự kiến)' : ''}{mine && ctx.onOpenProjects && <> · <Link act="open-project" onClick={() => ctx.onOpenProjects([mine.project_id], ctx.month)}>Mở dự án</Link></>}</dd>
        {it.work && it.work.priority && <><dt>Ưu tiên</dt><dd title={it.work.priority_reason || ''}>{{ P1: 'Làm trước', P2: 'Bình thường', P3: 'Làm sau' }[it.work.priority] || it.work.priority}</dd></>}
        {p.product_type && <><dt>Loại sản phẩm</dt><dd>{p.product_type}</dd></>}
      </dl>
      <Part title="Idea" text={p.description} />
      <Part title="Hướng viết" text={p.writing_direction} />
      <Part title="Yêu cầu cho nhân viên" text={it.brief} />
      <Part title="Thông tin sản phẩm" text={p.product_info} />
      <Part title="Vì sao chọn bài này" text={p.reason} />
      {it.stage !== 'missing' && <><h4>Liên kết nội bộ</h4>{links.length ? <ul>{links.map((l) => <li key={l.article_id} title={l.url}>{l.anchor || l.title} → {l.title}</li>)}</ul> : <p className="ik-quiet">Chưa có.</p>}</>}
    </>
  );
}

function Editor({ ctx, it, off, onClose }) {
  const { transport, act } = ctx;
  const p = it.proposal || {};
  const own = useMemo(() => linksOf(it), [it]);
  const isNew = it.kind !== 'rewrite';
  const [d, setD] = useState({ title: p.title || '', primary_keyword: p.primary_keyword || '', description: p.description || '', writing_direction: p.writing_direction || '', instruction: it.brief || '', content_type: it.content_type || 'article', product_type: p.product_type || '', product_info: p.product_info || '' });
  const [links, setLinks] = useState(own);
  const f = (k) => ({ value: d[k], 'data-field': k, onChange: (e) => setD({ ...d, [k]: e.target.value }) });
  const product = isNew && d.content_type === 'product';
  const why = !d.title.trim() ? 'Nhập tiêu đề' : !d.primary_keyword.trim() ? 'Nhập từ khóa chính' : !d.description.trim() ? 'Nhập Idea' : '';
  const save = async (approve) => {
    const r = await act.run('edit', async () => {
      try {
        const { content_type: type, product_type: pt, product_info: info, ...text } = d;
        // An untouched type is not sent.
        const typed = isNew && (type !== (it.content_type || 'article') || (product && (pt !== (p.product_type || '') || info !== (p.product_info || ''))));
        const saved = await transport.itemEdit(it.planRef, it.ref, { ...text, ...(typed ? { content_type: type, ...(product ? { product_type: pt, product_info: info } : {}) } : {}) }, it.site_id);
        // An article without an Idea becomes one only when its text is saved as a proposal; approving stays its own decision.
        if (it.stage === 'missing') await transport.saveProposal(it.planRef, it.ref, (saved.item && saved.item.proposal) || text);
        const l = JSON.stringify(links) !== JSON.stringify(own) ? await transport.setLinks(it.planRef, it.site_id, it.ref, links.map((x) => ({ article_id: x.article_id, anchor: x.anchor }))) : null;
        if (approve) {
          const a = await transport.approveBulk(it.planRef, [it.ref], it.site_id);
          if (!Number(a.approved || 0)) throw new Error('Đã lưu Idea nhưng chưa duyệt được: ' + (((a.skipped || [])[0] || {}).reason || 'máy chủ không nhận') + '.');
        }
        return l || {};
      } finally { await ctx.reload(); }
    });
    if (!r) return;
    act.setNotice(r.rejected && r.rejected.length ? 'Đã lưu. Không gắn được ' + r.rejected.length + ' liên kết: ' + (LINK_REJECT[r.rejected[0].reason] || r.rejected[0].reason) + '.' : approve ? 'Đã lưu và duyệt Idea.' : 'Đã lưu Idea.');
    onClose();
  };
  return (
    <div className="pn-form" data-form="idea">
      <h3>{it.stage === 'missing' ? 'Viết Idea' : 'Sửa Idea'}</h3>
      <p className="ik-quiet">{isNew ? 'Từ khóa gốc' : 'Bài gốc'}: {originalOf(it)}</p>
      <label>Tiêu đề<textarea rows={2} {...f('title')} /></label>
      <label>Từ khóa chính<input {...f('primary_keyword')} /></label>
      <label>Idea<textarea rows={5} {...f('description')} /></label>
      <label>Hướng viết<textarea rows={4} {...f('writing_direction')} /></label>
      <label>Yêu cầu cho nhân viên<textarea rows={3} {...f('instruction')} /></label>
      {isNew && <label>Loại nội dung<select {...f('content_type')}>{['article', 'product'].map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}</select></label>}
      {product && <label>Loại sản phẩm<input {...f('product_type')} placeholder="Ví dụ: Balo laptop" /></label>}
      {product && <label>Thông tin sản phẩm<textarea rows={3} {...f('product_info')} placeholder="Chất liệu, kích thước, màu, quy cách in" /></label>}
      <LinksEditor links={links} setLinks={setLinks} load={() => transport.linkTargets(it.planRef, it.site_id, it.ref)} />
      <div className="ik-actions pn-acts">
        <Btn act="idea-save" disabled={off || !!why} title={why} onClick={() => save(false)}>Lưu</Btn>
        {it.stage !== 'approved' && <Btn ghost act="idea-save-approve" disabled={off || !!why} title={why} onClick={() => save(true)}>Lưu và duyệt</Btn>}
        <Link onClick={onClose}>Bỏ qua</Link>
      </div>
      {why && <p className="ik-quiet">{why} để lưu.</p>}
    </div>
  );
}

function LinksEditor({ links, setLinks, load }) {
  const [found, setFound] = useState(null);
  const find = () => { setFound({ wait: true }); load().then((r) => setFound({ targets: r.targets || [], note: r.status === 'link_map_unavailable' ? 'Website chưa có dữ liệu liên kết nội bộ.' : '' }), (e) => setFound({ targets: [], note: e.message })); };
  const free = ((found && found.targets) || []).filter((t) => !links.some((l) => l.article_id === t.article_id));
  return (
    <fieldset data-form="idea-links">
      <legend>Liên kết nội bộ ({links.length}/{MAX_LINKS})</legend>
      {links.map((l) => <div key={l.article_id} className="pn-linkrow" data-link={l.article_id}><input aria-label="Chữ gắn liên kết" value={l.anchor} onChange={(e) => setLinks(links.map((x) => (x === l ? { ...x, anchor: e.target.value } : x)))} /><Link onClick={() => setLinks(links.filter((x) => x !== l))}>Bỏ</Link><span title={l.url}>→ {l.title}</span></div>)}
      {links.length < MAX_LINKS && (!found ? <Link act="link-find" onClick={find}>Tìm trang để liên kết</Link> : found.wait ? <p className="ik-quiet">Đang tìm…</p> : !free.length ? <p className="ik-quiet">{found.note || 'Không còn trang phù hợp.'}</p> : (
        <select aria-label="Thêm liên kết" data-field="link-add" value="" onChange={(e) => { const t = free.find((x) => String(x.article_id) === e.target.value); if (t) setLinks([...links, { article_id: t.article_id, anchor: t.anchor_hint || t.title, title: t.title, url: t.url }]); }}>
          <option value="">Thêm trang cần liên kết…</option>{free.map((t) => <option key={t.article_id} value={t.article_id}>{t.title}</option>)}
        </select>
      ))}
    </fieldset>
  );
}
