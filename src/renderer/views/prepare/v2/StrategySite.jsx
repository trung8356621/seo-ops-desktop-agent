import React, { useEffect, useState } from 'react';
import { Badge, LoadState, day } from './ui';
import { Back, Head, Notice, useKeepScroll, useView } from './industryUi';
import { Readable } from '../../../RichText';
import { Btn, ExportMenu, Link, State, Text, TopicBody, TopicFields, plainText } from './StrategyParts';
import { CHANGE, TEXT_FIELDS, VERSION_STATUS, changeText, draftBody, draftForm, emptyTopic, groupKeys, groupLabel, inUse, listText, paused, ratioText, siteTask, topicKey, topicsOf } from './strategyModel.mjs';

/** One website: its strategy and versions, the draft to approve, and the draft being edited. */

const groupsOf = (d, catalog) => groupKeys(d, catalog).filter((k) => k !== 'none').map((key) => ({ key, label: groupLabel(key, catalog) }));

function Ratio({ value, busy, onSave }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState(value ?? 50);
  useEffect(() => { setV(value ?? 50); setEdit(false); }, [value]);
  return (
    <section data-st-ratio={value ?? ''}>
      <h3>Tỷ lệ bài mới</h3>
      {!edit ? <p>{value == null ? 'Chưa đặt. Agent không áp dụng tỷ lệ cố định nào.' : ratioText(value)} <Link onClick={() => setEdit(true)} act="ratio-edit">{value == null ? 'Đặt tỷ lệ' : 'Sửa'}</Link></p> : (
        <><label className="st-range"><input type="range" min={0} max={100} step={5} value={v} aria-label="Phần trăm bài mới" onChange={(e) => setV(Number(e.target.value))} data-st-field="ratio" /><b>{v}% bài mới</b></label>
          <div className="st-acts"><Btn small disabled={!!busy || v === value} onClick={() => onSave(v)} act="ratio-save">{busy === 'ratio' ? 'Đang lưu…' : 'Lưu'}</Btn>{value != null && <Link disabled={!!busy} onClick={() => onSave(null)} act="ratio-clear">Bỏ tỷ lệ</Link>}<Link onClick={() => { setV(value ?? 50); setEdit(false); }} act="ratio-close">Đóng</Link></div></>
      )}
      <p className="ik-quiet">Dùng khi lập kế hoạch bài hằng tháng.</p>
    </section>
  );
}

function Versions({ row, shown, onShow }) {
  return (
    <section data-st-versions={row.history.length}>
      <h3>Lịch sử phiên bản</h3>
      {!row.history.length && <p className="ik-quiet">Chưa có phiên bản nào.</p>}
      <ul className="st-versions">{row.history.map((h) => {
        const [l, tone] = VERSION_STATUS[h.status] || [h.status, ''];
        return <li key={h.version}><button type="button" className={shown === h.version ? 'on' : ''} onClick={() => onShow(h.version)} data-st-version={h.version}><b>v{h.version}</b><Badge tone={tone}>{l}</Badge><em>{day(h.approved_at || h.created_at) || ''}</em>{h.change_note && <span>{h.change_note}</span>}</button></li>;
      })}</ul>
    </section>
  );
}

function Criteria({ dir }) {
  if (!dir || !dir.has_criteria) return null;
  return <div className="st-criteria">{dir.criteria.filter((c) => Number(c.weight) > 0).map((c) => <span key={c.id}>{dir.labels[c.id] || c.id} <b>{c.weight}%</b></span>)}</div>;
}

function Company({ useSite, siteId }) {
  const [open, setOpen] = useState(false);
  const site = useSite(siteId, open);
  const sc = site.data || {};
  const id = sc.identity || {};
  const total = (x) => (x && typeof x.total === 'number' ? x.total : Array.isArray(x) ? x.length : x && Array.isArray(x.items) ? x.items.length : null);
  const rows = [['Doanh nghiệp', sc.company || id.company_short_identity || id.brand], ['Loại website', sc.website_type_label || id.website_type_label], ['Giới thiệu', sc.short_description || id.short_description], ['Danh mục sản phẩm', total(sc.verified_product_cats)], ['Trang quan trọng', total(sc.important_pages)], ['Liên kết trong website', total(sc.domain_link_list)]].filter(([, v]) => v != null && v !== '');
  return (
    <details className="p2-advanced" onToggle={(e) => setOpen(e.currentTarget.open)} data-st-company="1"><summary>Hồ sơ doanh nghiệp (chỉ đọc)</summary>
      {open && (site.data ? rows.length ? <dl className="st-dl">{rows.map(([l, v]) => <React.Fragment key={l}><dt>{l}</dt><dd>{typeof v === 'string' ? plainText(v) : v}</dd></React.Fragment>)}</dl> : <p className="ik-quiet">Website chưa khai báo hồ sơ.</p> : site.status === 'error' ? <p>Chưa đọc được hồ sơ. <Link onClick={site.reload} act="company-retry">Thử lại</Link></p> : <p className="ik-quiet">Đang tải…</p>)}
    </details>
  );
}

/** Everything one version says, for reading. */
function VersionBody({ rev, catalog, old = false, onTopic = null, open, onOpen }) {
  const b = (rev && rev.body) || {};
  const topics = [...inUse(rev), ...paused(rev)];
  return (
    <>
      <section className="st-block"><h3>{inUse(rev).length} chủ đề{old ? ` trong bản v${rev.version}` : ' đang dùng'}{paused(rev).length ? `, ${paused(rev).length} tạm dừng` : ''}</h3>
        <ul className="st-topics" data-st-topics={topics.length}>{topics.map((d) => (
          <li key={topicKey(d)}><button type="button" aria-expanded={onTopic ? undefined : open === topicKey(d)} onClick={() => (onTopic ? onTopic(d) : onOpen(open === topicKey(d) ? null : topicKey(d)))} data-st-topic={topicKey(d)}><b>{d.name}</b>{d.status === 'paused' && <Badge>Tạm dừng</Badge>}{d.goal && <span className="rs-text">{plainText(d.goal)}</span>}</button>
            {!onTopic && open === topicKey(d) && <div className="st-inline"><TopicBody d={d} groups={groupsOf(d, catalog)} /></div>}</li>
        ))}</ul></section>
      {TEXT_FIELDS.some(([k]) => b[k]) || listText(b.core_topics) || listText(b.support_topics) ? (
        <section className="st-block st-read"><h3>Nội dung chung</h3>
          {TEXT_FIELDS.map(([k, l]) => <Text key={k} title={l} text={b[k]} testId={k} />)}
          <Text title="Chủ đề cốt lõi" text={listText(b.core_topics)} /><Text title="Chủ đề hỗ trợ" text={listText(b.support_topics)} /></section>
      ) : <p className="ik-quiet" data-st-empty="general">Phiên bản này chỉ có danh sách chủ đề, chưa ghi khách hàng, mục tiêu và giới hạn chung.</p>}
      {b.foundation_summary && <details className="p2-advanced" data-st-summary="1"><summary>Ghi chú của lượt tạo phiên bản</summary><Readable text={b.foundation_summary} /></details>}
    </>
  );
}

export function StrategySite({ row, dir, catalog, viewId, act, issue = null, useVersion, useSite, onRatio, onCloseDraft, onExport, onCopy, onDownload, onTopic, openSite, go, backLabel, onBack, flash }) {
  const [v, set] = useView(viewId, { version: null, open: null, scroll: 0 });
  const host = useKeepScroll(viewId);
  const old = v.version && (!row.active || v.version !== row.active.version) ? v.version : null;
  const read = useVersion(row.siteId, old);
  const rev = old ? read.data : row.active;
  const task = siteTask(row);
  const covered = new Set(row.topics.flatMap((d) => groupsOf(d, catalog).map((g) => g.key))).size;
  return (
    <div className="ik-sheet ik-detail" ref={host} data-st-screen="site" data-st-site-id={row.siteId}>
      <Back label={backLabel} onClick={onBack} />
      <Head title={`Chiến lược của ${row.domain}`} testId="strategy-site"
        meta={row.active ? [<State key="s" tone="ok">Đang dùng v{row.active.version}</State>, row.active.approved_at ? `Duyệt ngày ${day(row.active.approved_at)}` : null, `${row.topics.length} chủ đề`, catalog.size ? `${covered}/${catalog.size} nhóm kiến thức` : null] : [<State key="s" tone="none">Chưa có chiến lược đang dùng</State>]}
        actions={row.active && <><ExportMenu make={onExport} onCopy={onCopy} onDownload={onDownload} /><Btn ghost onClick={() => openSite(row, 'edit')} act="edit-strategy">{row.draft && !row.legacy ? 'Sửa bản nháp' : 'Soạn bản mới'}</Btn></>} />
      {flash && <Notice tone="ok" testId="flash" title={flash} />}
      {['review', 'first_review', 'none', 'proposals'].includes(row.state) && <Notice tone="warn" testId="site-task" title={task.text}><Btn onClick={() => openSite(row, task.screen)} data-p2-primary={row.state === 'none' ? 'strategy-initial' : `strategy-${task.screen}`}>{task.label}</Btn></Notice>}
      {(row.closable || row.state === 'draft_same') && <Notice testId="draft-same" title={`Bản nháp v${row.draft.version} không có thay đổi`} text="Không có gì để duyệt. Bản đang dùng và kế hoạch nội dung không bị ảnh hưởng."><CloseDraft row={row} act={act} onClose={onCloseDraft} /></Notice>}
      {act.error && <Notice tone="err" testId="site-act" title="Chưa thực hiện được" text={act.error} />}{act.notice && <Notice tone="ok" testId="site-act" title={act.notice} />}
      <div className="ik-cols">
        <div className="rs-main">
          {old && <Notice testId="old-version" title={`Đang xem bản v${old}`} text="Chỉ để tham khảo, không ảnh hưởng bản đang dùng."><Link onClick={() => set({ version: null, open: null })} act="version-current">Về bản đang dùng</Link></Notice>}
          {old && !rev ? <LoadState state={read.status === 'error' ? read : { status: 'loading' }} what={`bản v${old}`} onRetry={read.reload} testId="strategy-version" /> : (
            <>
              {!old && <section className="st-block"><div className="rs-title"><h3>Định hướng đã duyệt</h3><Link onClick={() => go('website-strategy', 'edit', { siteId: row.siteId })} act="open-direction">Mở định hướng</Link></div>
                {row.direction ? <><Readable text={row.direction} /><Criteria dir={dir} /></> : <p className="ik-quiet">{row.directionKnown ? 'Định hướng của website này chưa được duyệt. Chiến lược đang dùng vẫn có hiệu lực.' : 'Chưa đọc được định hướng của website này.'}</p>}</section>}
              {rev && <VersionBody rev={rev} catalog={catalog} old={!!old} onTopic={old ? null : onTopic} open={v.open} onOpen={(open) => set({ open })} />}
              {!rev && !old && <div className="ik-empty"><b>Chưa có chiến lược đang dùng</b><span>Agent đề xuất các chủ đề đầu tiên, bạn xem rồi mới duyệt.</span></div>}
            </>
          )}
        </div>
        <aside className="ik-side st-side">
          {row.active && <Ratio value={row.active.new_article_ratio ?? null} busy={act.busy} onSave={onRatio} />}
          {row.active && <section data-st-expand={row.gate && row.gate.allowed ? 'open' : 'locked'}><h3>Mở rộng chủ đề</h3>
            {!row.gate ? <p className="ik-quiet">Chưa đọc được trạng thái của website.</p> : row.gate.allowed ? <><p>Agent tìm mảng còn thiếu và đề xuất thêm. Chủ đề đã duyệt giữ nguyên.</p>{issue && <p className="ik-quiet">{issue.text}</p>}<div className="st-acts"><Btn small ghost onClick={() => openSite(row, 'expand')} data-p2-primary="strategy-expand">Mở rộng chủ đề</Btn></div></> : <p>Chưa mở được. {row.gate.missing.join('. ')}. <Link onClick={() => go('foundation', 'main', { siteId: row.siteId })} act="open-keywords">Mở kho từ khóa</Link></p>}</section>}
          <Versions row={row} shown={v.version || (row.active && row.active.version)} onShow={(x) => set({ version: row.active && x === row.active.version ? null : x, open: null })} />
          <Company useSite={useSite} siteId={row.siteId} />
        </aside>
      </div>
    </div>
  );
}

/** Only offered when SEO-OPS says the draft is empty; it keeps the version in the history as withdrawn. */
export const CloseDraft = ({ row, act, onClose }) => (row.closable ? <Btn ghost disabled={!!act.busy} onClick={() => onClose(row)} act="close-draft">{act.busy === 'close' ? 'Đang đóng…' : 'Đóng bản nháp'}</Btn> : null);

// ───────────── Duyệt và so sánh ─────────────

function Change({ r, catalog, open, onOpen }) {
  const [label, tone] = CHANGE[r.kind];
  return (
    <li className="ik-change rs-change" data-st-change={r.kind} data-st-key={r.key}>
      <Badge tone={tone}>{label}</Badge>
      <div><button type="button" className="st-name" aria-expanded={open} onClick={onOpen}>{r.topic.name}</button>
        {r.kind === 'removed' && <p className="ik-quiet">Sẽ tạm dừng. Bài và từ khóa đã có không bị xóa, có thể dùng lại sau.</p>}
        {r.kind === 'added' && r.topic.goal && !open && <p className="rs-text">{plainText(r.topic.goal)}</p>}
        {r.fields.length > 0 && <dl className="st-diff">{r.fields.map((f) => <React.Fragment key={f.field}><dt>{f.label}</dt><dd>{f.from ? <del><Readable text={f.from} /></del> : <em>Trước đây để trống</em>}{f.to ? <ins><Readable text={f.to} /></ins> : <em>Bản nháp để trống</em>}</dd></React.Fragment>)}</dl>}
        {open && <div className="st-inline"><TopicBody d={r.topic} groups={groupsOf(r.topic, catalog)} /></div>}</div>
    </li>
  );
}

export function StrategyReview({ row, catalog, viewId, act, fresh, reads, directionsOk, onApprove, onCloseDraft, openSite, go, backLabel, onBack }) {
  const [v, set] = useView(viewId, { all: false, only: null, open: null, scroll: 0 });
  const host = useKeepScroll(viewId);
  const { draft, active, diff } = row;
  if (!draft) return <div className="ik-sheet ik-detail" ref={host} data-st-screen="compare"><Back label={backLabel} onClick={onBack} /><div className="ik-empty" data-st-empty="draft"><b>Không có bản nháp nào chờ duyệt</b><span>{row.domain} đang dùng {active ? `bản v${active.version}` : 'chưa có bản nào'}.</span></div></div>;
  const c = diff ? diff.count : { same: 0, added: topicsOf(draft).length, changed: 0, removed: 0, resumed: 0 };
  const rows = diff ? diff.rows : topicsOf(draft).map((d) => ({ key: topicKey(d), topic: d, kind: 'added', fields: [] }));
  const none = !!diff && !diff.changes;
  const order = ['added', 'changed', 'removed', 'resumed', 'same'];
  const shown = rows.filter((r) => (v.only ? r.kind === v.only : v.all || none || r.kind !== 'same')).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  const older = !!active && draft.version < active.version;
  // Adding topics to a confirmed strategy needs the keyword foundation; the app refuses it, so say it before the click.
  const early = c.added > 0 && !!row.gate && row.gate.confirmed && !row.gate.allowed;
  const blocked = row.legacy ? 'Bản nháp theo cách làm cũ chỉ để tham khảo.' : !fresh ? 'Đang đọc bản nháp mới nhất.' : directionsOk === false ? 'Định hướng của nhóm website chưa được xác nhận hết.' : directionsOk == null ? 'Chưa biết định hướng của nhóm website đã được xác nhận chưa.' : early ? 'Bản nháp thêm chủ đề mới nhưng kho từ khóa chưa xong.' : null;
  const bad = reads.find((x) => x.status === 'error');
  const warnings = draft.idea_warnings || [];
  const loose = catalog.size ? inUse(draft).filter((d) => !groupsOf(d, catalog).length) : [];
  const tiles = [['added', c.added, 'Thêm'], ['changed', c.changed, 'Sửa'], ['removed', c.removed, 'Loại'], ...(c.resumed ? [['resumed', c.resumed, 'Dùng lại']] : []), ['same', c.same, 'Giữ nguyên']];
  return (
    <div className="ik-sheet ik-detail" ref={host} data-st-screen="compare">
      <Back label={backLabel} onClick={onBack} />
      <Head title={none ? `Bản nháp v${draft.version} không có thay đổi` : `Duyệt bản nháp v${draft.version}`} testId="strategy-compare" meta={[row.domain, active ? `Đang dùng v${active.version}` : 'Chưa có bản đang dùng', draft.created_at ? `Bản nháp ngày ${day(draft.created_at)}` : null]} text={draft.change_note ? `Ghi chú của bản nháp: ${draft.change_note}` : null}
        actions={!row.legacy && <><Btn ghost onClick={() => openSite(row, 'edit')} act="edit-draft">Sửa bản nháp</Btn>{none ? <CloseDraft row={row} act={act} onClose={onCloseDraft} /> : <Btn disabled={!!act.busy || !!blocked} title={blocked || undefined} onClick={() => onApprove(draft.version)} data-p2-primary="strategy-activate">{act.busy === 'activate' ? 'Đang duyệt…' : `Duyệt và dùng v${draft.version}`}</Btn>}</>} />
      {act.error && <Notice tone="err" testId="activate" title={none ? 'Chưa thực hiện được' : 'Chưa duyệt được'} text={act.error} />}
      {bad ? <Notice tone="err" testId="compare-stale" title="Chưa đọc được bản nháp mới nhất" text="Nút duyệt mở lại sau khi đọc được."><Btn ghost onClick={() => reads.forEach((x) => x.status === 'error' && x.reload())} data-p2-draft-reload="1">Tải lại</Btn></Notice>
        : row.legacy ? <Notice testId="compare-legacy" title="Bản nháp theo cách làm cũ" text="Chỉ để tham khảo, không duyệt được." />
          : directionsOk === false ? <Notice tone="warn" testId="compare-direction" title="Chưa duyệt được" text="Định hướng của nhóm website cần được xác nhận trước khi dùng chiến lược mới."><Btn onClick={() => go('website-strategy')} data-p2-primary="compare-direction">Mở định hướng website</Btn></Notice>
            : directionsOk == null ? <Notice testId="compare-direction-unknown" title="Chưa biết định hướng đã xác nhận chưa" text="Bạn xem được thay đổi bên dưới. Nút duyệt mở khi đọc được định hướng của nhóm website." />
              : early ? <Notice tone="warn" testId="compare-gate" title="Chưa duyệt được bản nháp có chủ đề mới" text={`${row.gate.missing.join('. ')}. Bạn cũng có thể sửa bản nháp để bỏ chủ đề mới.`}><Btn onClick={() => go('foundation', 'main', { siteId: row.siteId })} act="open-keywords">Mở kho từ khóa</Btn></Notice>
                : none ? <Notice testId="compare-none" title="Không có gì để duyệt" text="Chủ đề, mục tiêu, phạm vi và cấu hình đều giống bản đang dùng. Các chủ đề được liệt kê bên dưới để đối chiếu." /> : null}
      {older && !none && <Notice tone="warn" testId="compare-older" title={`Bản nháp được soạn trước bản v${active.version} đang dùng`} text="Duyệt bản nháp sẽ thay các sửa đổi làm sau đó. Xem kỹ phần Sửa và Loại." />}
      {warnings.length > 0 && !none && <p className="ik-quiet" data-st-note="ideas">Ghi chú: {warnings.length} chủ đề có ít hơn 5 ví dụ bài viết ({warnings.map((w) => w.direction).join(', ')}). Vẫn duyệt được.</p>}
      {loose.length > 0 && !none && !row.legacy && <Notice tone="warn" testId="compare-groups" title={`${loose.length} chủ đề chưa gắn nhóm kiến thức`} text="Chọn nhóm trong Sửa bản nháp để các chủ đề này có mặt trong bảng phân bổ." />}
      <div className="ik-strip st-tiles" style={{ gridTemplateColumns: `repeat(${tiles.length}, minmax(0, 1fr))` }}>{tiles.map(([id, n, l]) => <button key={id} type="button" disabled={!n} aria-pressed={v.only === id} className={v.only === id ? 'on' : ''} onClick={() => set({ only: v.only === id ? null : id })} data-st-diff={id} data-value={n}><strong>{n}</strong><span>{l}</span></button>)}</div>
      <section className="ik-part"><div className="ik-part-head"><h3>{v.only ? `${shown.length} chủ đề: ${CHANGE[v.only][0].toLowerCase()}` : none || v.all ? `Tất cả ${rows.length} chủ đề` : diff ? `${rows.length - c.same} chủ đề thay đổi` : `${rows.length} chủ đề trong bản nháp`}</h3>{(v.only || (!none && c.same > 0)) && <Link onClick={() => set(v.only ? { only: null } : { all: !v.all })} act="show-all">{v.only ? 'Bỏ lọc' : v.all ? 'Chỉ xem thay đổi' : `Xem cả ${c.same} chủ đề giữ nguyên`}</Link>}</div>
        <ul className="st-changes" data-st-changes={shown.length}>{shown.map((r) => <Change key={r.key} r={r} catalog={catalog} open={v.open === r.key} onOpen={() => set({ open: v.open === r.key ? null : r.key })} />)}</ul>
        {!shown.length && <p className="ik-quiet">Danh sách chủ đề không đổi{diff && diff.general.length ? ', chỉ nội dung chung thay đổi' : ''}.</p>}</section>
      {diff && diff.general.length > 0 && <section className="ik-part" data-st-general={diff.general.length}><h3>Nội dung chung thay đổi</h3><dl className="st-diff">{diff.general.map((f) => <React.Fragment key={f.field}><dt>{f.label}</dt><dd>{f.from ? <del><Readable text={f.from} /></del> : <em>Trước đây để trống</em>}{f.to ? <ins><Readable text={f.to} /></ins> : <em>Bản nháp để trống</em>}</dd></React.Fragment>)}</dl></section>}
    </div>
  );
}

// ───────────── Soạn bản nháp ─────────────

/** What the user typed is kept while they look at other screens; a newer draft on SEO-OPS is never overwritten silently. */
export function StrategyEdit({ row, catalog, viewId, act, fresh, redraft, useSite, onSave, backLabel, onBack }) {
  const base = row.draft && !row.legacy ? row.draft : row.active;
  const site = useSite(row.siteId);
  const key = base ? `${base.version}:${JSON.stringify(base.body)}` : '';
  const start = () => ({ key, form: draftForm(base), note: (row.draft && !row.legacy && row.draft.change_note) || '', dirty: false, open: null, ask: '', scroll: 0 });
  const [v, set] = useView(viewId, start());
  const host = useKeepScroll(viewId);
  const moved = !!v.key && v.key !== key;
  useEffect(() => { if (fresh && moved && !v.dirty) set(start()); }, [fresh, key, v.dirty]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!base) return <div className="ik-sheet ik-detail" ref={host} data-st-screen="edit"><Back label={backLabel} onClick={onBack} /><div className="ik-empty"><b>Chưa có bản nào để sửa</b><span>Tạo chủ đề đầu tiên trước.</span></div></div>;
  const f = v.form;
  const edit = (p) => set({ form: { ...f, ...p }, dirty: true });
  const topic = (i, p) => edit({ directions: f.directions.map((d, j) => (j === i ? { ...d, ...p } : d)) });
  const names = f.directions.map((d) => String(d.name || '').trim().toLowerCase()).filter(Boolean);
  // Only a topic already in use can be paused; one that exists in the draft alone is simply left out.
  const used = new Set(topicsOf(row.active).map(topicKey));
  const twice = names.length !== new Set(names).size;
  const active = f.directions.filter((d) => String(d.name || '').trim() && d.status !== 'paused').length;
  const why = redraft.running ? 'Agent đang soạn lại bản nháp.' : !active ? 'Cần ít nhất một chủ đề đang dùng.' : twice ? 'Có hai chủ đề trùng tên.' : moved ? 'Bản nháp trên SEO-OPS đã thay đổi.' : null;
  const save = async () => {
    const body = draftBody({ ...f, directions: f.directions.map((d) => ({ ...d, keywords_hint: typeof d.keywords_hint === 'string' ? d.keywords_hint.split(/[,\n]+/).map((x) => x.trim()).filter(Boolean) : d.keywords_hint })) }, base, site.data);
    if (await onSave(body, v.note)) set({ dirty: false });
  };
  return (
    <div className="ik-sheet ik-detail" ref={host} data-st-screen="edit">
      <Back label={backLabel} onClick={onBack} />
      <Head title={row.draft && !row.legacy ? `Sửa bản nháp v${row.draft.version}` : 'Soạn bản mới'} testId="strategy-edit" meta={[row.domain, row.draft && !row.legacy ? null : `Bắt đầu từ bản v${base.version} đang dùng`]} text="Lưu chỉ tạo bản nháp. Bản đang dùng không đổi cho đến khi bạn duyệt." />
      {act.error && <Notice tone="err" testId="save" title="Chưa lưu được" text={act.error} />}{act.notice && <Notice testId="save" title={act.notice} />}
      {moved && v.dirty && <Notice tone="warn" testId="edit-moved" title="Bản nháp trên SEO-OPS vừa thay đổi" text="Phần bạn đang sửa vẫn còn trên màn hình nhưng chưa lưu được để không ghi đè."><Btn ghost onClick={() => set(start())} act="edit-reload">Dùng bản mới, bỏ phần đang sửa</Btn></Notice>}
      <section className="ik-part st-first"><div className="ik-part-head"><h3>Chủ đề ({f.directions.length})</h3><Link onClick={() => edit({ directions: [...f.directions, emptyTopic()] }) || set({ open: f.directions.length })} act="draft-add">Thêm chủ đề</Link></div>
        <ul className="st-edit">{f.directions.map((d, i) => (
          <li key={d.id || `n${i}`} data-st-draft-topic={i}>
            <div><button type="button" className="st-name" aria-expanded={v.open === i} onClick={() => set({ open: v.open === i ? null : i })}>{d.name || 'Chủ đề mới'}</button>{d.status === 'paused' && <Badge>Tạm dừng</Badge>}<span />
              <Link onClick={() => set({ open: v.open === i ? null : i })} act={`draft-open-${i}`}>{v.open === i ? 'Đóng' : 'Sửa'}</Link>
              {d.id && used.has(topicKey(d)) ? <Link onClick={() => topic(i, { status: d.status === 'paused' ? 'active' : 'paused' })} act={`draft-pause-${i}`}>{d.status === 'paused' ? 'Dùng lại' : 'Tạm dừng'}</Link> : <Link onClick={() => { edit({ directions: f.directions.filter((_, j) => j !== i) }); set({ open: null }); }} act={`draft-remove-${i}`}>Bỏ</Link>}</div>
            {v.open === i && <TopicFields d={d} catalog={catalog} onChange={(p) => topic(i, p)} />}
          </li>
        ))}</ul></section>
      <section className="ik-part"><h3>Nội dung chung</h3><p className="ik-quiet">Hồ sơ doanh nghiệp lấy từ cấu hình website, không nhập lại ở đây.</p>
        <div className="st-fields st-two">{TEXT_FIELDS.map(([k, l]) => <label key={k}>{l}<textarea className="p2-textarea" rows={3} value={f[k]} onChange={(e) => edit({ [k]: e.target.value })} data-st-field={`text-${k}`} /></label>)}
          <label>Chủ đề cốt lõi, cách nhau bằng dấu phẩy<input value={f.core_topics} onChange={(e) => edit({ core_topics: e.target.value })} data-st-field="core_topics" /></label>
          <label>Chủ đề hỗ trợ, cách nhau bằng dấu phẩy<input value={f.support_topics} onChange={(e) => edit({ support_topics: e.target.value })} data-st-field="support_topics" /></label></div></section>
      <section className="ik-part" data-st-redraft={redraft.running ? 'running' : redraft.error ? 'error' : redraft.done ? 'done' : 'idle'}><h3>Nhờ Agent soạn lại bản nháp</h3>
        <div className="st-fields"><label>Bạn muốn thay đổi điều gì?<textarea className="p2-textarea" rows={2} maxLength={1000} value={redraft.running ? redraft.note : v.ask} disabled={redraft.running} onChange={(e) => set({ ask: e.target.value })} data-st-field="redraft" /></label></div>
        <div className="st-acts">{redraft.running ? <><span>Agent đang soạn. Bạn có thể xem phần khác.</span><Link onClick={redraft.stop} act="redraft-stop">Dừng</Link></> : <Btn small ghost disabled={!!redraft.issue || v.dirty} onClick={() => redraft.start(v.ask)} act="redraft">Nhờ Agent soạn lại</Btn>}
          {!redraft.running && redraft.issue && <span className="ik-quiet">{redraft.issue.text}</span>}{!redraft.running && !redraft.issue && v.dirty && <span className="ik-quiet">Lưu phần đang sửa trước.</span>}</div>
        {redraft.error && <p className="st-warn" role="alert">{redraft.error}</p>}</section>
      <div className="st-foot"><label>Ghi chú cho lần sửa này<input value={v.note} maxLength={500} onChange={(e) => set({ note: e.target.value, dirty: true })} data-st-field="note" /></label>
        <Btn disabled={!!act.busy || !v.dirty || !fresh || !!why} title={why || undefined} onClick={save} act="draft-save">{act.busy === 'save' ? 'Đang lưu…' : 'Lưu bản nháp và xem thay đổi'}</Btn>
        {v.dirty && !act.busy && <Link onClick={() => set(start())} act="draft-reset">Bỏ phần đang sửa</Link>}{why && v.dirty && <span className="ik-quiet">{why}</span>}</div>
    </div>
  );
}
