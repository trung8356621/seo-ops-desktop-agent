import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { api, unwrap, useAction, useResource, useStore } from './data';
import { Badge, Card, LoadState, day, fmt } from './ui';
import { Notice } from './industryUi';
import { errorText } from './industryRun.mjs';
import { ROLES, createFactsRun, dropLine, groupsOf, handled, linesOf, newLine, previewOf, problem, putLine, saveBody, setMode, setValue, standard, stateOf, statusOf, waitingGroups, websiteChoices } from './factsAssistModel.mjs';
import { caseText, plainError, versionDiff } from './factsModel.mjs';

/**
 * Dữ kiện doanh nghiệp, phần phân tích: an agent reads what is already known about the company. A person sets the standard
 * per group of facts and confirms the whole record once, at the end. Until then nothing reaches the record or a writer.
 */

export const factsRun = createFactsRun({ api, unwrap });
export const useFactsRun = () => useSyncExternalStore(factsRun.subscribe, factsRun.current);
export const useProposal = (slot) => useResource(`bf:proposal:${slot}`, async () => (await unwrap(api.industry.factsProposal(slot))).proposal || { none: true });
export const waiting = (res, business) => (res.data && !res.data.none ? waitingGroups(res.data, business) : 0);

const SOURCE = { official: 'Cài đặt website', draft: 'Site MCP nháp', page: 'Trang trên website', registry: 'Đăng ký doanh nghiệp', article: 'Bài viết' };
const openArticle = (id) => { unwrap(api.openSeoOps(`/seo/articles/${id}/edit`)).catch(() => {}); };
// Choices not saved yet, while the person looks at another screen: slot → { proposal time, decisions per group, name }.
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
  const p = res.data.none ? null : res.data;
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
      <p className="p2-note bfa-lead">{business ? 'AI đọc lại dữ liệu hiện có và cho biết nhóm nào có giá trị mới so với hồ sơ đang dùng.' : 'AI đọc dữ liệu đã có về doanh nghiệp rồi gom các giá trị tìm thấy theo từng nhóm. Bạn chọn giá trị chuẩn cho mỗi nhóm và xác nhận một lần ở cuối; chưa xác nhận thì không bài viết nào dùng.'}</p>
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
  const [st, setSt] = useState(memo && memo.at === p.at ? memo : { at: p.at, states: {}, name: business ? business.name : p.name || '', open: '', review: false });
  const put = (patch) => { const next = { ...st, ...patch }; setSt(next); kept.set(slot, next); act.setError(null); };
  const by = useMemo(() => new Map(p.evidence.map((e) => [e.ref, e])), [p]);
  const groups = useMemo(() => groupsOf(p, business), [p, business]);
  const label = Object.fromEntries(data.kinds.map((k) => [k.key, k.label]));
  const of = (kind) => st.states[kind] || stateOf(kind, business);
  const set = (kind, next) => put({ states: { ...st.states, [kind]: next } });
  const back = (kind) => { const states = { ...st.states }; delete states[kind]; put({ states }); };
  const n = Object.keys(st.states).length;
  const why = problem(st.states, data.kinds, st.name);
  const body = saveBody({ business, states: st.states, name: st.name, siteIds: p.siteIds, note: 'Xác nhận hồ sơ từ kết quả phân tích' });
  const finish = async () => {
    const change = previewOf(body, business).changed;
    const r = await act.run('save', async () => {
      const saved = change ? (await unwrap(api.industry.saveFacts(body))).business : null;
      await unwrap(api.industry.decideFacts({ slot, key: saved ? saved.key : slot, version: saved ? saved.version : null, itemIds: handled(p, st.states) }));
      return { saved };
    });
    if (!r) { store.invalidate('bf:facts'); return; }
    kept.delete(slot);
    setSt({ at: p.at, states: {}, name: st.name, open: '', review: false });
    store.invalidate('bf:');
    if (r.saved) onSaved(r.saved.key);
  };
  if (st.review) return <Review body={body} business={business} data={data} label={label} domain={domain} busy={!!act.busy} error={act.error} onBack={() => put({ review: false })} onConfirm={finish} />;
  const open = groups.find((g) => g.kind === st.open);
  const read = p.read;
  return (
    <>
      {!business && (
        <Card className="bfa-name">
          <label className="bf-field"><span>Tên doanh nghiệp</span><input value={st.name} maxLength={160} onChange={(e) => put({ name: e.target.value })} placeholder="Tên như trong bài viết" data-bfa-name="1" /></label>
          {p.names.length > 0 && <details className="bf-field"><summary>{p.names.length} tên đang thấy trong dữ liệu</summary>
            <div className="bfa-names">{p.names.map((x) => <button key={x.value} type="button" className="p2-link" onClick={() => put({ name: x.value })} title={x.refs.map((r) => (by.get(r) || {}).title).join(', ')}>{x.value}</button>)}</div>
          </details>}
        </Card>
      )}
      <div className={`bfa-split${open ? ' open' : ''}`}>
        <Card testId="bfa-groups" className="bfa-groups">
          {groups.map((g) => {
            const s = of(g.kind);
            const v = standard(g.kind, s);
            const [tone, text] = statusOf(g, s, { touched: !!st.states[g.kind], business });
            return (
              <button key={g.kind} type="button" className={`bfa-group${g === open ? ' on' : ''}`} aria-expanded={g === open} onClick={() => put({ open: g === open ? '' : g.kind })} data-bfa-group={g.kind} data-bfa-status={text}>
                <span className="bfa-gname"><b>{label[g.kind]}</b><em>{g.count ? `${g.count} ${g.type === 'place' ? 'địa chỉ' : 'giá trị'} phát hiện` : 'Không thấy giá trị nào'}</em></span>
                <span className="bfa-gvalue">{v.text || <i>Chưa có giá trị chuẩn</i>}{v.more > 0 && <em>và {v.more} trường hợp riêng</em>}</span>
                <Badge tone={tone}>{text}</Badge>
                <span className="p2-link">Chỉnh sửa</span>
              </button>
            );
          })}
          <div className="p2-card-foot">
            <span>Phân tích {day(p.at)} từ {fmt(read.articles)} bài đã kiểm tra, {fmt(read.pages)} trang của website{read.registry === 'ok' ? ' và đăng ký doanh nghiệp' : ''}.{read.registry && read.registry !== 'ok' ? ` ${read.registry}` : ''}</span>
            <span className="bf-links"><button type="button" className="p2-link" onClick={openManual} data-bfa-manual="1">Nhập thủ công</button><button type="button" className="p2-link" onClick={onAgain} data-bfa-again="1">Phân tích lại</button></span>
          </div>
        </Card>
        {open && <Group key={open.kind} g={open} st={of(open.kind)} touched={!!st.states[open.kind]} label={label[open.kind]} business={business} by={by} slot={slot} domain={domain} siteIds={business ? business.site_ids : p.siteIds} more={(read.more || {})[open.kind] || 0} set={(next) => set(open.kind, next)} back={() => back(open.kind)} close={() => put({ open: '' })} />}
      </div>
      <div className="p2-stickybar bf-save" data-bfa-chosen={n}>
        {act.error || (n > 0 && why) ? <span className="bf-err" role="alert" data-bfa-error="1">{plainError(act.error || why.text)}</span> : <span>{n ? `Đã xem ${n} nhóm. Chưa có gì được lưu cho đến khi bạn xác nhận hồ sơ.` : business ? 'Hồ sơ đang dùng không thay đổi.' : 'Nhóm chưa chọn sẽ không được dùng khi viết bài. Không cần chọn đủ mọi nhóm.'}</span>}
        <div className="p2-stickybar-acts"><button type="button" className="p2-btn" disabled={!n || !!why || (!business && !body.facts.length)} onClick={() => put({ review: true })} data-bfa-review="1">Xem lại và xác nhận</button></div>
      </div>
    </>
  );
}

const NO_LEVEL = { shipping: 'Không có chính sách chung', design_support: 'Không có chính sách chung' };
const OWN = { experience: 'hơn 20 năm', moq: '100 sản phẩm', sample_time: '3–5 ngày', production_time: '15–20 ngày', warranty: '12 tháng' };

/** One group: its values with their sources, the special cases and the two decisions that are not a value. */
function Group({ g, st, touched, label, business, by, slot, domain, siteIds, more, set, back, close }) {
  const box = useRef(null);
  const [all, setAll] = useState(false);
  useEffect(() => { if (box.current) box.current.scrollIntoView({ block: 'nearest' }); }, []);
  const pickOne = g.type === 'one' || g.type === 'level';
  const lines = linesOf(g, st);
  const main = g.type === 'place' ? lines : lines.filter((l) => l.general);
  const special = g.type === 'place' ? [] : lines.filter((l) => !l.general);
  const isOn = (o) => st.mode === 'value' && !st.own && (o.value === st.value || o.writings.includes(st.value));
  const known = [...g.values, ...g.aside].some(isOn);
  const own = st.mode === 'value' && !known;
  const values = all ? g.values : g.values.filter((o, i) => i < 6 || isOn(o));
  const near = [...new Set(g.cases.filter((c) => c.near.length).flatMap((c) => c.options.map((o) => o.value)))];
  const props = { g, by, slot, domain, siteIds, st, set };
  const radio = (o) => (
    <div key={o.key} className="bfa-option" data-bfa-option={o.value}>
      <label><input type="radio" name={`bfa-${g.kind}`} checked={isOn(o)} onChange={() => set(setValue(st, o.value))} data-bfa-pick="1" /><b>{o.value}</b></label>
      {o.aside && <p className="p2-note">{o.aside}</p>}
      <Sources o={o} {...props} />
    </div>
  );
  const exceptions = special.filter((l) => l.on).length;
  return (
    <section ref={box} className="p2-card bfa-panel" aria-label={label} data-bfa-panel={g.kind}>
      <div className="p2-card-head"><h3>{label}</h3><button type="button" className="p2-link" onClick={close} data-bfa-close="1">Đóng</button></div>
      {g.notes.map((t) => <p key={t} className="p2-note">{t}</p>)}
      {near.length > 1 && <p className="p2-note" data-bfa-near={near.length}>{near.length} địa chỉ cùng đường nhưng khác số nhà. Hệ thống giữ riêng từng địa chỉ, bạn chỉ chọn địa chỉ đúng.</p>}
      {g.unread > 0 && <p className="p2-note">Có {g.unread} câu nhắc tới nhưng chưa rút ra được giá trị rõ ràng.</p>}
      <div className="bfa-options">
        {pickOne && values.map(radio)}
        {pickOne && g.values.length > 6 && <button type="button" className="p2-link" onClick={() => setAll(!all)} data-bfa-rest="1">{all ? 'Thu gọn' : `Xem thêm ${g.values.length - 6} giá trị`}</button>}
        {pickOne && (
          <div className="bfa-option bfa-own">
            <label><input type="radio" name={`bfa-${g.kind}`} checked={own} onChange={() => set(setValue(st, '', true))} data-bfa-own="1" /><b>Tự nhập</b></label>
            <input value={own ? st.value : ''} maxLength={300} aria-label={`Giá trị chuẩn của ${label}`} placeholder={`Ví dụ: ${OWN[g.kind]}`} onChange={(e) => set(setValue(st, e.target.value, true))} data-bfa-value="1" />
          </div>
        )}
        {!pickOne && main.map((l) => <Line key={l.id} l={l} {...props} />)}
        {!pickOne && <button type="button" className="p2-link" onClick={() => set(newLine(st, false))} data-bfa-add="1">{g.type === 'place' ? 'Thêm địa chỉ' : 'Thêm chính sách'}</button>}
        {(g.type === 'level' || g.type === 'list') && <label className="bfa-choice"><input type="radio" name={`bfa-${g.kind}`} checked={st.mode === 'none'} onChange={() => set(setMode(st, 'none', g.type))} data-bfa-none="1" /><span><b>{NO_LEVEL[g.kind] || 'Không có mức chung'}</b><em>Bài viết nói rằng tùy sản phẩm và đơn hàng, trừ các trường hợp riêng đã chọn.</em></span></label>}
        <label className="bfa-choice"><input type="radio" name={`bfa-${g.kind}`} checked={st.mode === 'silent'} onChange={() => set(setMode(st, 'silent', g.type))} data-bfa-silent="1" /><span><b>Không đề cập khi viết bài</b><em>Đây là một quyết định, khác với “chưa chọn”: hệ thống sẽ không hỏi lại nhóm này.</em></span></label>
      </div>
      {g.type !== 'one' && g.type !== 'place' && st.mode !== 'silent' && (
        <details className="bfa-more" data-bfa-cases={special.length} open={special.some((l) => l.extra && l.on) || undefined}>
          <summary>Trường hợp riêng <span>{exceptions ? `đã chọn ${exceptions}` : 'không bắt buộc'}{special.length ? ` · ${special.length} trường hợp` : ''}</span></summary>
          {special.map((l) => <Line key={l.id} l={l} {...props} />)}
          <button type="button" className="p2-link" onClick={() => set(newLine(st))} data-bfa-add-case="1">Thêm trường hợp riêng</button>
        </details>
      )}
      {g.type === 'one' && st.lines.length > 0 && <p className="p2-note">Hồ sơ còn {st.lines.length} trường hợp riêng: {st.lines.map((l) => `${l.value}${l.condition ? ` (${l.condition})` : ''}`).join('; ')}. Sửa ở mục “Dữ kiện”.</p>}
      {pickOne && g.aside.length > 0 && <details className="bfa-more" data-bfa-aside={g.aside.length}><summary>{g.type === 'one' ? 'Câu không nói về doanh nghiệp' : 'Không phải mức chung của doanh nghiệp'} <span>{g.aside.length} giá trị</span></summary>{g.aside.map(radio)}</details>}
      {g.dropped.length > 0 && <details className="bfa-more" data-bfa-dropped={g.dropped.length}><summary>AI đề xuất nhưng bằng chứng không đỡ được <span>{g.dropped.length}</span></summary><ul className="p2-gaps">{g.dropped.map((d, i) => <li key={i}>{d.value}: {d.why}</li>)}</ul></details>}
      {more > 0 && <p className="p2-note">Còn {more} cách viết ít gặp hơn không đưa vào đây.</p>}
      <div className="p2-card-foot">
        {touched ? <button type="button" className="p2-link bf-del" onClick={back} data-bfa-undo="1">{business ? 'Trở về hồ sơ đang dùng' : 'Bỏ lựa chọn của nhóm này'}</button> : business && g.fresh ? <button type="button" className="p2-link" onClick={() => set(st)} data-bfa-keep="1">Giữ như hồ sơ đang dùng</button> : <span />}
        <button type="button" className="p2-btn ghost" onClick={close} data-bfa-done="1">Xong</button>
      </div>
    </section>
  );
}

/** An address, an offer or a special case: ticked when it holds, with where and when it holds. */
function Line({ l, g, by, slot, domain, siteIds, st, set }) {
  const put = (patch) => set(putLine(st, l, patch));
  const place = g.type === 'place';
  const options = l.options || [];
  const values = options.length > 1 ? options : [];
  const about = [l.condition, l.hint && `Dữ liệu ghi: ${l.hint}`, l.role && !l.on && ROLES.find((r) => r[0] === l.role)[1]].filter(Boolean).join(' · ');
  return (
    <div className={`bfa-line${l.on ? ' on' : ''}`} data-bfa-line={l.id}>
      <label><input type="checkbox" checked={l.on} onChange={(e) => (l.extra && !e.target.checked ? set(dropLine(st, l.id)) : put({ on: e.target.checked }))} data-bfa-on="1" /><span><b>{l.value || (values.length ? values.map((o) => o.value).join(' hoặc ') : 'Dòng mới')}</b>{about && !(l.on && !l.hint) && <em>{about}</em>}</span></label>
      {l.on && (
        <div className="bf-case">
          <label className="wide"><span>{place ? 'Địa chỉ sẽ viết trong bài' : 'Giá trị sẽ viết trong bài'}</span><input value={l.value} maxLength={300} onChange={(e) => put({ value: e.target.value })} data-bfa-line-value="1" /></label>
          {values.length > 0 && <div className="bfa-picks wide">{values.map((o) => <button key={o.key} type="button" className="p2-link" onClick={() => put({ value: o.value })}>{o.value}</button>)}</div>}
          {place && <label><span>Vai trò</span><select value={l.role} onChange={(e) => put({ role: e.target.value })} data-bfa-role="1">{ROLES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>}
          <label className={place ? '' : 'wide'}><span>Chỉ đúng khi</span><input value={l.condition} maxLength={150} onChange={(e) => put({ condition: e.target.value })} placeholder={l.general || place ? 'Để trống nếu luôn đúng' : 'Ví dụ: đơn từ 500 sản phẩm'} data-bfa-condition="1" /></label>
          <label className="wide"><span>Phạm vi</span><select value={l.some ? '1' : ''} onChange={(e) => put({ some: !!e.target.value, site_ids: [] })} data-bfa-scope="1"><option value="">Mọi website của doanh nghiệp</option><option value="1">Chỉ một số website</option></select></label>
          {l.some && <div className="bf-sites wide">{siteIds.map((id) => <label key={id}><input type="checkbox" checked={l.site_ids.includes(id)} onChange={() => put({ site_ids: l.site_ids.includes(id) ? l.site_ids.filter((x) => x !== id) : [...l.site_ids, id].sort((a, b) => a - b) })} data-bfa-line-site={id} />{domain(id)}</label>)}</div>}
          {l.conditionFound === false && <p className="p2-note wide">Bằng chứng không nói rõ điều kiện này. Sửa hoặc xóa nếu không đúng.</p>}
        </div>
      )}
      {l.note && <p className="p2-note">{l.note}</p>}
      {options.map((o) => <Sources key={o.key} o={o} by={by} slot={slot} domain={domain} name={values.length ? o.value : ''} />)}
    </div>
  );
}

function Sources({ o, by, slot, domain, name = '' }) {
  const list = o.refs.map((r) => by.get(r)).filter(Boolean);
  if (!list.length) return null;
  return (
    <details className="bfa-sources">
      <summary>{name && `${name}: `}{fmt(o.places)} nơi · {[...new Set(list.map((e) => SOURCE[e.source]))].join(', ')}</summary>
      <p className="p2-note">{o.site_ids.map(domain).join(', ')}{o.writings.length > 1 ? `. Cũng viết là: ${o.writings.slice(1).join('; ')}` : ''}</p>
      {list.map((e) => <Evidence key={e.ref} e={e} slot={slot} domain={domain} />)}
    </details>
  );
}

/** The one confirmation. It lists what the request holds, nothing else. */
function Review({ body, business, data, label, domain, busy, error, onBack, onConfirm }) {
  const v = previewOf(body, business);
  const d = business ? versionDiff(body, business) : null;
  const text = (f) => { const c = caseText(f, domain); return `${f.value}${c ? ` (${c})` : ''}`; };
  const kinds = data.kinds.filter((k) => v.use.some((f) => f.kind === k.key));
  return (
    <>
      <Card title="Xem lại hồ sơ trước khi xác nhận" testId="bfa-review" className="bfa-review">
        <p className="p2-note">{body.name} · {body.site_ids.map(domain).join(', ')}{business && business.other_sites ? ` và ${business.other_sites} website khác` : ''}</p>
        <h4>Bài viết sẽ dùng</h4>
        {!kinds.length && <p>Không có dữ kiện nào.</p>}
        <dl>{kinds.map((k) => <React.Fragment key={k.key}><dt>{k.label}</dt><dd>{v.use.filter((f) => f.kind === k.key).map((f, i) => <div key={i} data-bfa-use={f.kind}><b>{f.value}</b>{caseText(f, domain) && <em>{caseText(f, domain)}</em>}</div>)}</dd></React.Fragment>)}</dl>
        {(v.none.length > 0 || v.silent.length > 0 || v.never.length > 0) && <h4>Bài viết sẽ không nêu</h4>}
        <dl>
          {v.none.length > 0 && <><dt>Không có mức chung</dt><dd data-bfa-review-none={v.none.join(',')}>{v.none.map((k) => label[k]).join(', ')}</dd></>}
          {v.silent.length > 0 && <><dt>Không đề cập</dt><dd data-bfa-review-silent={v.silent.join(',')}>{v.silent.map((k) => label[k]).join(', ')}</dd></>}
          {v.never.length > 0 && <><dt>Cụm từ bị cấm</dt><dd>{v.never.map((f) => f.value).join('; ')}</dd></>}
        </dl>
        {v.open.length > 0 && <><h4>Chưa quyết định</h4><p data-bfa-review-open={v.open.join(',')}>{v.open.map((k) => label[k]).join(', ')}. AI viết bài không có dữ kiện này và được yêu cầu không tự nêu con số. Bạn có thể chọn sau.</p></>}
        {d && v.changed && <><h4>Khác với phiên bản {business.version}</h4><ul className="p2-gaps" data-bfa-diff={d.added.length + d.removed.length}>{d.added.map((f, i) => <li key={`a${i}`}>Thêm {label[f.kind]}: {text(f)}</li>)}{d.confirmed.map((f, i) => <li key={`c${i}`}>Xác nhận {label[f.kind]}: {text(f)}</li>)}{d.removed.map((f, i) => <li key={`r${i}`} className="p2-diff-old">{label[f.kind]}: {text(f)}</li>)}</ul></>}
      </Card>
      <div className="p2-stickybar bf-save">
        {error ? <span className="bf-err" role="alert" data-bfa-error="1">{plainError(error)}</span> : <span>{v.changed ? 'Bài viết tạo sau khi xác nhận mới dùng hồ sơ này. Các bài cũ không thay đổi.' : 'Hồ sơ không thay đổi nên không tạo phiên bản mới.'}</span>}
        <div className="p2-stickybar-acts"><button type="button" className="p2-btn ghost" disabled={busy} onClick={onBack} data-bfa-back="1">Quay lại chọn</button><button type="button" className="p2-btn" disabled={busy} onClick={onConfirm} data-bfa-save="1">{busy ? 'Đang lưu…' : v.changed ? 'Xác nhận hồ sơ' : 'Giữ hồ sơ hiện tại'}</button></div>
      </div>
    </>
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
