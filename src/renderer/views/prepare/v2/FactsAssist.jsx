import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { api, unwrap, useAction, useResource, useStore } from './data';
import { Badge, Card, LoadState, Stat, day, fmt } from './ui';
import { Notice } from './industryUi';
import { errorText } from './industryRun.mjs';
import { chosen, counts, createFactsRun, handled, live, pick, plain, problem, rowsOf, saveBody, split, websiteChoices } from './factsAssistModel.mjs';
import { plainError } from './factsModel.mjs';

/**
 * Dữ kiện doanh nghiệp, phần phân tích: an agent reads what is already known about the company and proposes; a person
 * looks at the evidence, chooses, edits, confirms or skips. Until then nothing reaches the record or a writer.
 */

export const factsRun = createFactsRun({ api, unwrap });
export const useFactsRun = () => useSyncExternalStore(factsRun.subscribe, factsRun.current);
export const useProposal = (slot) => useResource(`bf:proposal:${slot}`, async () => (await unwrap(api.industry.factsProposal(slot))).proposal || { none: true });
export const waiting = (res, business) => (res.data && !res.data.none ? live(res.data, business).items.length : 0);

const SOURCE = { official: 'Cài đặt website', draft: 'Site MCP nháp', page: 'Trang trên website', registry: 'Đăng ký doanh nghiệp', article: 'Bài viết' };
const openArticle = (id) => { unwrap(api.openSeoOps(`/seo/articles/${id}/edit`)).catch(() => {}); };
// Choices not saved yet, while the person looks at another screen: slot → { proposal time, rows, name }.
const kept = new Map();

export function Assist({ ctx, data, business, domain, onSaved, openManual }) {
  const slot = business ? business.key : '';
  const store = useStore();
  const run = useFactsRun();
  const res = useProposal(slot);
  const [setup, setSetup] = useState(false);
  const mine = run && run.slot === slot ? run : null;
  const start = async (req) => { setSetup(false); const r = await factsRun.start({ ...req, slot }); if (r) { kept.delete(slot); store.invalidate('bf:'); } };
  if (!res.data) return <LoadState state={res} what="kết quả phân tích" onRetry={res.reload} testId="bf-proposal" />;
  const p = res.data.none ? null : live(res.data, business);
  const running = run && run.status === 'running';
  return (
    <>
      <RunLine run={mine} />
      {(!p || setup) && !(mine && running) && <Setup ctx={ctx} data={data} business={business} domain={domain} last={p} busy={running} onStart={start} onClose={p ? () => setSetup(false) : null} openManual={openManual} />}
      {p && !setup && !(mine && running) && <Result key={p.at} p={p} slot={slot} data={data} business={business} domain={domain} onAgain={() => setSetup(true)} onSaved={onSaved} openManual={openManual} />}
    </>
  );
}

/** A technical sentence of the runtime is kept as detail, not shown as the reason. */
const runError = (m) => { const t = errorText(plainError(m)); return /[À-ỹ]/.test(t) ? t : 'AI dừng giữa chừng nên chưa có kết quả.'; };

function RunLine({ run }) {
  const [, tick] = useState(0);
  const on = run && run.status === 'running';
  useEffect(() => { if (!on) return undefined; const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, [on]);
  if (!run || run.status === 'done') return null;
  const close = <button type="button" className="p2-link" onClick={factsRun.clear}>Đóng</button>;
  if (run.status === 'cancelled') return <Notice testId="facts-cancelled" title="Đã dừng phân tích" text="Hồ sơ không thay đổi.">{close}</Notice>;
  if (run.status === 'error') return <Notice tone="err" testId="facts-error" title="Phân tích chưa hoàn tất" text={`${runError(run.error)} Hồ sơ không thay đổi.`} detail={runError(run.error) === run.error ? null : run.error}>{close}</Notice>;
  const s = Math.round((Date.now() - run.startedAt) / 1000);
  return (
    <Notice testId="facts-run" title={run.text} text={`${s < 60 ? `${s} giây` : `${Math.floor(s / 60)} phút ${s % 60} giây`}. Bạn có thể xem phần khác; giữ ứng dụng mở cho đến khi xong.`}>
      <button type="button" className="p2-link" disabled={!!run.stopping} onClick={factsRun.cancel} data-bf-stop-run="1">{run.stopping ? 'Đang dừng…' : 'Dừng phân tích'}</button>
    </Notice>
  );
}

function Setup({ ctx, data, business, domain, last, busy, onStart, onClose, openManual }) {
  const web = useResource(business ? null : 'bf:websites', () => unwrap(api.industry.factsWebsites()));
  const taken = Object.fromEntries(data.businesses.flatMap((b) => b.site_ids.map((id) => [id, b.name])));
  const choice = useMemo(() => (web.data && web.data.sites ? websiteChoices(web.data, taken) : null), [web.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const [own, setOwn] = useState(last && !business ? last.siteIds : null);
  const [tax, setTax] = useState((last && last.taxCode) || '');
  const sites = business ? business.site_ids : own || (choice ? choice.suggested : []);
  const flip = (id) => setOwn(sites.includes(id) ? sites.filter((x) => x !== id) : [...sites, id].sort((a, b) => a - b));
  const ai = (ctx.providers || []).find((p) => p.id === ctx.provider);
  if (!business && web.data && web.data.available === false) return <Card><div className="p2-empty">SEO-OPS đang kết nối chưa hỗ trợ phân tích. <button type="button" className="p2-link" onClick={openManual}>Nhập thủ công</button></div></Card>;
  if (!business && !choice) return <LoadState state={web} what="danh sách website" onRetry={web.reload} testId="bf-websites" />;
  return (
    <Card title={business ? 'Phân tích lại' : 'Phân tích và tạo hồ sơ'} testId="bf-setup">
      <p className="p2-note bfa-lead">{business ? 'AI đọc lại dữ liệu hiện có và chỉ đưa ra những gì khác với hồ sơ đã duyệt.' : 'AI đọc dữ liệu đã có về doanh nghiệp rồi đề xuất từng dữ kiện kèm bằng chứng. Bạn chọn và xác nhận; chưa xác nhận thì không bài viết nào dùng.'}</p>
      <div className="bfa-setup">
        <div>
          <h4>Website của doanh nghiệp</h4>
          {business ? <p>{business.site_ids.map(domain).join(', ')}</p> : (
            <ul className="bfa-sites">
              {choice.rows.map((s) => (
                <li key={s.site_id}>
                  <label title={s.detail || undefined}><input type="checkbox" checked={sites.includes(s.site_id)} disabled={!!s.taken} onChange={() => flip(s.site_id)} data-bfa-site={s.site_id} /><b>{s.domain}</b></label>
                  <span>{s.taken ? `Đang dùng ${s.taken}` : s.why || 'Chưa thấy điểm chung với website khác'}</span>
                </li>
              ))}
            </ul>
          )}
          {!business && choice.suggested.length > 0 && <p className="p2-note">Các website được chọn sẵn trùng ít nhất hai trong bốn thông tin: tên, địa chỉ, điện thoại, email. Cùng ngành không được tính.</p>}
        </div>
        <div>
          <label className="bf-field"><span>Mã số thuế (không bắt buộc)</span><input value={tax} maxLength={14} inputMode="numeric" onChange={(e) => setTax(e.target.value)} placeholder="10 số" data-bfa-tax="1" /></label>
          <p className="p2-note">Dùng để tra tên và địa chỉ đăng ký tại VietQR (dữ liệu của Cục Thuế). Không dùng để suy ra số năm kinh nghiệm hay địa chỉ xưởng.</p>
        </div>
      </div>
      <div className="p2-card-foot">
        <span>{ai ? `Dùng 1 lượt AI của ${ai.label || ai.id}` : 'Chưa chọn AI ở thanh trên cùng'}. Bài viết chưa kiểm tra sẽ được kiểm tra bằng quy tắc trước, không sửa bài.</span>
        <span className="bf-links">
          {onClose ? <button type="button" className="p2-link" onClick={onClose}>Xem kết quả lần trước</button> : !business && <button type="button" className="p2-link" onClick={openManual} data-bfa-manual="1">Nhập thủ công</button>}
          <button type="button" className="p2-btn" disabled={busy || !ctx.provider || !sites.length} onClick={() => onStart({ siteIds: sites, taxCode: tax.trim(), provider: ctx.provider })} data-bfa-start="1">{busy ? 'Đang có lượt phân tích khác' : business ? 'Phân tích lại' : `Phân tích ${sites.length} website`}</button>
        </span>
      </div>
    </Card>
  );
}

function Result({ p, slot, data, business, domain, onAgain, onSaved, openManual }) {
  const store = useStore();
  const act = useAction();
  const memo = kept.get(slot);
  const [st, setSt] = useState(memo && memo.at === p.at ? memo : { at: p.at, rows: {}, name: business ? business.name : p.name || '', show: '' });
  const put = (patch) => { const next = { ...st, ...patch }; setSt(next); kept.set(slot, next); act.setError(null); };
  const setRow = (r) => put({ rows: { ...st.rows, [r.id]: r } });
  const drop = (r) => { const rows = { ...st.rows }; delete rows[r.id]; put({ rows }); };
  const by = useMemo(() => new Map(p.evidence.map((e) => [e.ref, e])), [p]);
  const label = Object.fromEntries(data.kinds.map((k) => [k.key, k.label]));
  const rows = rowsOf(p.items, st.rows);
  const n = counts(p);
  const on = chosen(rows);
  const skipped = rows.filter((r) => r.skipped).length;
  const why = problem(rows, p.items, data.kinds, st.name);
  const items = p.items.filter((x) => !st.show || x.state === st.show);
  const single = p.items.filter((x) => plain(x) && !(st.rows[x.id] && (st.rows[x.id].on || st.rows[x.id].skipped)));
  const finish = async () => {
    const itemIds = handled(rows);
    const r = await act.run('save', async () => {
      const saved = on.length ? (await unwrap(api.industry.saveFacts(saveBody({ business, rows, items: p.items, kinds: data.kinds, name: st.name, siteIds: p.siteIds, note: 'Xác nhận từ kết quả phân tích' })))).business : null;
      await unwrap(api.industry.decideFacts({ slot, key: saved ? saved.key : slot, version: saved ? saved.version : null, itemIds }));
      return { saved };
    });
    if (!r) { store.invalidate('bf:facts'); return; }
    kept.delete(slot);
    store.invalidate('bf:');
    if (r.saved) onSaved(r.saved.key, p.items.length > itemIds.length);
  };
  const read = p.read;
  return (
    <>
      <Card testId="bf-proposal">
        <div className="p2-stats p2-stats-4 bfa-stats">
          <Stat label="Có nhiều giá trị, cần chọn" value={n.choose} swatch="var(--p2-amber)" onClick={() => put({ show: st.show === 'choose' ? '' : 'choose' })} testId="bfa-choose" />
          <Stat label="Một giá trị, cần xác nhận" value={n.confirm} swatch="var(--p2-brand)" onClick={() => put({ show: st.show === 'confirm' ? '' : 'confirm' })} testId="bfa-confirm" />
          <Stat label="Chưa tìm thấy" value={n.missing} testId="bfa-missing" />
          {business ? <Stat label="Đúng như đã duyệt" value={n.same} swatch="var(--p2-green)" testId="bfa-same" /> : <Stat label="Website" value={p.siteIds.length} testId="bfa-sites" />}
        </div>
        <div className="p2-card-foot">
          <span>Phân tích {day(p.at)} từ {fmt(read.articles)} bài đã kiểm tra, {fmt(read.pages)} trang của website{read.registry === 'ok' ? ', đăng ký doanh nghiệp' : ''}{p.known ? `. ${fmt(p.known)} giá trị bạn đã quyết định trước đó không hỏi lại` : ''}.</span>
          <button type="button" className="p2-link" onClick={onAgain} data-bfa-again="1">Phân tích lại</button>
        </div>
        {read.registry && read.registry !== 'ok' && <div className="p2-note" data-bfa-registry="error">{read.registry} Các phần khác vẫn đầy đủ.</div>}
      </Card>

      {!business && p.items.length > 0 && (
        <Card className="bfa-name">
          <label className="bf-field"><span>Tên doanh nghiệp</span><input value={st.name} maxLength={160} onChange={(e) => put({ name: e.target.value })} placeholder="Tên như trong bài viết" data-bfa-name="1" /></label>
          <div className="bf-field"><span>Tên đang thấy trong dữ liệu</span>
            <div className="bfa-names">{p.names.map((x) => <button key={x.value} type="button" className="p2-link" onClick={() => put({ name: x.value })} title={x.refs.map((r) => (by.get(r) || {}).title).join(', ')}>{x.value}</button>)}{!p.names.length && <span className="p2-note">Chưa thấy</span>}</div>
          </div>
        </Card>
      )}

      <Card title={st.show ? (st.show === 'choose' ? 'Có nhiều giá trị' : 'Một giá trị') : business ? 'Khác với hồ sơ đã duyệt' : 'Dữ kiện đề xuất'} count={items.length} testId="bfa-items" className="bfa-list"
        link={st.show ? { label: 'Xem tất cả', onClick: () => put({ show: '' }) } : single.length > 1 ? { label: `Chọn ${single.length} mục rõ ràng`, testId: 'bfa-all', onClick: () => put({ rows: { ...st.rows, ...Object.fromEntries(rowsOf(single, st.rows).filter((r) => r.value).map((r) => [r.id, { ...r, on: true }])) } }) } : null}>
        {!items.length && <div className="p2-empty" data-bfa-empty="1">{business ? 'Không có gì khác với hồ sơ đã duyệt. Không cần phiên bản mới.' : 'Không có đề xuất nào cần xem.'}</div>}
        {items.map((x) => <Item key={x.id} item={x} slot={slot} rows={rows.filter((r) => r.of === x.id)} label={label[x.kind]} by={by} domain={domain} siteIds={p.siteIds} setRow={setRow} drop={drop} onSplit={(o) => setRow(split(x, o, st.rows))} more={x.condition ? 0 : read.more[x.kind] || 0} />)}
      </Card>

      {(p.missing.length > 0 || p.unread.length > 0 || p.dropped.length > 0) && (
        <Card title="Chưa tìm thấy" count={n.missing} testId="bfa-missing" link={{ label: 'Nhập thủ công', onClick: openManual, testId: 'bfa-manual' }}>
          {p.missing.length > 0 && <p data-bfa-missing={p.missing.join(',')}>{p.missing.map((k) => label[k]).join(', ')}: không có bằng chứng nào trong dữ liệu đã đọc.</p>}
          {p.unread.map((u) => <p key={u.kind}>{label[u.kind]}: có {u.sentences} câu nhắc tới nhưng AI chưa rút ra được dữ kiện rõ ràng.</p>)}
          {p.dropped.length > 0 && <details className="bfa-dropped" data-bfa-dropped={p.dropped.length}><summary>{p.dropped.length} đề xuất của AI bị loại vì bằng chứng không đỡ được</summary><ul className="p2-gaps">{p.dropped.map((d, i) => <li key={i}>{label[d.kind] || d.kind}: {d.value} ({d.why})</li>)}</ul></details>}
        </Card>
      )}

      {p.items.length > 0 && (
        <div className="p2-stickybar bf-save" data-bfa-chosen={on.length}>
          {act.error || (on.length > 0 && why) ? <span className="bf-err" role="alert" data-bfa-error="1">{plainError(act.error || why)}</span> : <span>{on.length ? `Đã chọn ${on.length} mục${skipped ? `, bỏ qua ${skipped}` : ''}. Bài viết từ sau khi lưu mới dùng các dữ kiện này.` : skipped ? `Bỏ qua ${skipped} mục. Hồ sơ không thay đổi.` : 'Chưa chọn mục nào. Dữ kiện chưa xác nhận không được dùng khi viết bài.'}</span>}
          <div className="p2-stickybar-acts"><button type="button" className="p2-btn" disabled={!!act.busy || (!on.length && !skipped) || (on.length > 0 && !!why)} onClick={finish} data-bfa-save="1">{act.busy ? 'Đang lưu…' : on.length ? `Xác nhận ${on.length} mục` : skipped ? `Bỏ qua ${skipped} mục` : 'Xác nhận'}</button></div>
        </div>
      )}
    </>
  );
}

function Item({ item, slot, rows, label, by, domain, siteIds, setRow, drop, onSplit, more }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const row = rows[0];
  const extra = rows.slice(1);
  const many = item.options.length > 1 || item.change === 'different';
  const shown = all ? item.options : item.options.slice(0, 5);
  if (row.skipped) return <div className="bfa-item skipped" data-bfa-item={item.id}><span className="bfa-label">{label}</span><span className="p2-note">{item.current ? `Giữ ${item.current.value}` : 'Bỏ qua'}. Lần phân tích sau không hỏi lại các giá trị này.</span><button type="button" className="p2-link" onClick={() => setRow({ ...row, skipped: false })} data-bfa-undo="1">Hoàn tác</button></div>;
  return (
    <div className={`bfa-item${row.on ? ' on' : ''}`} data-bfa-item={item.id} data-bfa-state={item.state}>
      <input type="checkbox" aria-label={`Chọn ${label}`} checked={row.on} disabled={!row.value.trim()} onChange={(e) => setRow({ ...row, on: e.target.checked })} data-bfa-on="1" />
      <button type="button" className="bfa-label" aria-expanded={open} onClick={() => setOpen(!open)} data-bfa-open="1">{label}{item.condition && <em>{item.condition}</em>}</button>
      <span className="bfa-value">
        {row.value ? <b>{row.value}</b> : <span className="bfa-values">{item.options.slice(0, 3).map((o) => o.value).join(' · ')}{item.options.length > 3 ? ` và ${item.options.length - 3} giá trị khác` : ''}</span>}
        {item.current && <em>Đang dùng: {item.current.value}</em>}
        {extra.map((r) => <em key={r.id}>{r.value}{r.condition ? `, khi ${r.condition}` : ', chưa ghi điều kiện'}</em>)}
      </span>
      {item.state === 'choose' && !row.value ? <Badge tone="warn">{item.change === 'different' ? 'Khác hồ sơ' : 'Cần chọn'}</Badge> : item.near.length > 0 ? <Badge tone="warn">Gần giống {item.near.length} địa chỉ khác</Badge> : !item.conditionFound ? <Badge tone="warn">Kiểm tra điều kiện</Badge> : row.on ? <Badge tone="ok">Đã chọn</Badge> : <Badge tone="info">Cần xác nhận</Badge>}
      <span className="bf-links">
        <button type="button" className="p2-link" onClick={() => setOpen(!open)} data-bfa-more="1">{open ? 'Thu gọn' : many ? 'Chọn giá trị' : 'Bằng chứng'}</button>
        <button type="button" className="p2-link bf-del" onClick={() => setRow({ ...row, on: false, skipped: true })} data-bfa-skip="1">{item.current ? 'Giữ giá trị cũ' : 'Bỏ qua'}</button>
      </span>
      {open && (
        <div className="bfa-body">
          {item.note && <p className="p2-note">{item.note}</p>}
          {item.near.length > 0 && <p className="p2-note">Cùng đường, khác số nhà: {item.near.join('; ')}. Chỉ xác nhận địa chỉ đúng.</p>}
          {!item.conditionFound && <p className="p2-note">AI ghi điều kiện này nhưng bằng chứng không nói rõ. Sửa hoặc xóa nếu không đúng.</p>}
          {many && <p className="p2-note">Số nơi chỉ cho biết giá trị được viết ở bao nhiêu chỗ, không cho biết giá trị nào đúng.</p>}
          {shown.map((o) => (
            <div key={o.key} className="bfa-option" data-bfa-option={o.value}>
              {many && <label><input type="radio" name={item.id} checked={row.value === o.value} onChange={() => setRow(pick(row, o))} data-bfa-pick="1" /><b>{o.value}</b></label>}
              <details open={!many || undefined}>
                <summary>{[...new Set(o.refs.map((r) => SOURCE[by.get(r).source]))].join(', ')} · {fmt(o.places)} nơi · {o.site_ids.map(domain).join(', ')}</summary>
                {o.writings.length > 1 && <p className="p2-note">Cũng viết là: {o.writings.slice(1).join('; ')}</p>}
                {o.refs.map((r) => <Evidence key={r} e={by.get(r)} slot={slot} domain={domain} />)}
              </details>
              {o.aside && <span className="p2-note">AI cho rằng không nói về doanh nghiệp: {o.aside}</span>}
              {many && row.value && row.value !== o.value && <button type="button" className="p2-link" onClick={() => onSplit(o)} data-bfa-split="1">Cũng đúng, trong trường hợp riêng</button>}
            </div>
          ))}
          {item.options.length > 5 && <button type="button" className="p2-link" onClick={() => setAll(!all)} data-bfa-rest="1">{all ? 'Thu gọn' : `Xem thêm ${item.options.length - 5} giá trị`}</button>}
          {more > 0 && (all || item.options.length <= 5) && <p className="p2-note">Còn {more} cách viết ít gặp hơn không đưa vào đây.</p>}
          {rows.map((r) => <Edit key={r.id} row={r} item={item} domain={domain} siteIds={siteIds} setRow={setRow} drop={r.extra ? () => drop(r) : null} />)}
        </div>
      )}
    </div>
  );
}

function Edit({ row, item, domain, siteIds, setRow, drop }) {
  const set = (patch) => setRow({ ...row, ...patch });
  return (
    <div className="bf-case bfa-edit" data-bfa-edit={row.id}>
      <label><span>{drop ? 'Giá trị cho trường hợp riêng' : 'Giá trị sẽ lưu'}</span><input value={row.value} maxLength={300} onChange={(e) => set({ value: e.target.value, on: e.target.value.trim() ? row.on : false })} placeholder={item.options.length > 1 ? 'Chọn ở trên hoặc tự nhập' : ''} data-bfa-value="1" /></label>
      <label><span>Chỉ đúng khi</span><input value={row.condition} maxLength={200} onChange={(e) => set({ condition: e.target.value })} placeholder="Để trống nếu luôn đúng" data-bfa-condition="1" /></label>
      <label><span>Website</span>
        <select value={row.site_ids[0] ?? ''} onChange={(e) => set({ site_ids: e.target.value ? [Number(e.target.value)] : [] })}>
          <option value="">Mọi website của doanh nghiệp</option>
          {siteIds.map((id) => <option key={id} value={id}>{domain(id)}</option>)}
        </select>
      </label>
      {drop && <button type="button" className="p2-link bf-del" onClick={drop}>Bỏ dòng này</button>}
    </div>
  );
}

function Evidence({ e, slot, domain }) {
  return (
    <div className="bf-quote" data-bfa-evidence={e.source}>
      <q>{e.text}</q>
      <span>{SOURCE[e.source]}: {e.article_id ? <button type="button" className="p2-link" onClick={() => openArticle(e.article_id)}>{e.title}</button> : e.source === 'page' ? <button type="button" className="p2-link" title={e.url} onClick={() => { unwrap(api.industry.openFactsPage(slot, e.ref)).catch(() => {}); }}>{e.title}</button> : e.title} · {e.site_ids.map(domain).join(', ')}</span>
    </div>
  );
}
