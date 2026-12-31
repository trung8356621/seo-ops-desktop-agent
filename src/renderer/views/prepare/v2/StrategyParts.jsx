import React, { useState } from 'react';
import { Badge, fmt } from './ui';
import { Readable, plainText } from '../../../RichText';
import { OBJECTIVES, ORIGIN, TOPIC_STATES, emptyTopic, listText, objectiveLabel, toList } from './strategyModel.mjs';

/** Small display parts of Chiến lược chủ đề. No reads, no calls: everything comes in as props. */

export const State = ({ tone = '', children, id }) => <span className={`ik-state ${tone}`} data-st-state={id}>{children}</span>;
export const TopicState = ({ kind }) => <Badge tone={TOPIC_STATES[kind][1]} testId={`topic-${kind}`}>{TOPIC_STATES[kind][0]}</Badge>;
export const Btn = ({ children, ghost = false, small = false, act, ...rest }) => <button type="button" className={`p2-btn${ghost ? ' ghost' : ''}${small ? ' p2-btn-sm' : ''}`} data-st-act={act} {...rest}>{children}</button>;
export const Link = ({ children, act, ...rest }) => <button type="button" className="p2-link" data-st-act={act} {...rest}>{children}</button>;

/** A heading and what was written under it; nothing at all when the data does not have it. */
export function Text({ title, text, testId }) {
  if (!text || !String(text).trim()) return null;
  return <section data-st-text={testId}><h4>{title}</h4><Readable text={text} /></section>;
}
const lines = (v) => (Array.isArray(v) ? v : []).map((x) => plainText(String(x || ''))).filter((x) => x.trim());

/**
 * One topic in full, in reading order: what it is for, who it is for, what it covers, what it stands on. Codes stay in
 * "Dữ liệu gốc". onGroup / onGap make the groups and the research gaps clickable where the screen can open them.
 */
export function TopicBody({ d, groups = [], warnings = [], quiet = false, onGroup = null, onGap = null, extra = null }) {
  const ideas = lines(d.content_ideas);
  const hints = lines(d.keywords_hint);
  const gaps = Array.isArray(d.depends_on_gaps) ? d.depends_on_gaps : [];
  const objective = objectiveLabel(d.objective);
  const nothing = ![d.goal, d.audience, d.content_scope, d.limits, d.focus, d.reason].some((x) => String(x || '').trim());
  return (
    <>
      <Text title="Mục tiêu" text={d.goal} testId="goal" />
      {(objective || typeof d.supports_product === 'boolean') && <p className="ik-quiet">{[objective && `Loại mục tiêu: ${objective}`, d.supports_product === true ? 'Có hỗ trợ sản phẩm' : d.supports_product === false ? 'Không gắn với sản phẩm' : null].filter(Boolean).join('. ')}</p>}
      <Text title="Khách hàng" text={d.audience} testId="audience" />
      <Text title="Phạm vi nội dung" text={d.content_scope} testId="scope" />
      <Text title="Trọng tâm" text={d.focus} testId="focus" />
      <Text title="Giới hạn" text={d.limits} testId="limits" />
      <Text title="Căn cứ" text={d.reason} testId="reason" />
      {gaps.length > 0 && <section data-st-gaps={gaps.length}><h4>Phần chưa đủ bằng chứng</h4><p>Chủ đề này dựa vào {gaps.length} điểm mà nghiên cứu thị trường chưa xác nhận được.</p>{onGap && <ul className="ik-links">{gaps.map((g, i) => <li key={g}><button type="button" onClick={() => onGap(g)} data-st-gap={g}>Xem điểm {gaps.length > 1 ? i + 1 : 'này'} trong nghiên cứu</button></li>)}</ul>}</section>}
      <section><h4>Nhóm kiến thức</h4>{groups.length ? <div className="ik-in">{groups.map((g) => (onGroup ? <button key={g.key} type="button" className="p2-link" onClick={() => onGroup(g.key)} data-st-group={g.key}>{g.label}</button> : <span key={g.key}>{g.label}</span>))}</div> : <p className="ik-quiet">Chưa gắn nhóm kiến thức nào.</p>}</section>
      {extra}
      {(ideas.length > 0 || warnings.length > 0) && <section><h4>Ví dụ bài viết{ideas.length ? ` (${ideas.length})` : ''}</h4>{warnings.map((w, i) => <p key={i} className={quiet ? 'ik-quiet st-note' : 'st-warn'} data-p2-idea-warning={w.direction}>{w.message}</p>)}<ul>{ideas.map((x, i) => <li key={i}>{x}</li>)}</ul></section>}
      {hints.length > 0 && <section><h4>Từ khóa gợi ý</h4><p>{hints.join(', ')}</p></section>}
      {nothing && <p className="ik-quiet" data-st-empty="topic">Chủ đề này chỉ có tên. Mục tiêu, khách hàng và phạm vi chưa được ghi.</p>}
    </>
  );
}

/** What SEO-OPS stores, unchanged, for whoever needs it. */
export function Original({ d, version = null }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="p2-advanced" onToggle={(e) => setOpen(e.currentTarget.open)} data-st-original="1"><summary>Dữ liệu gốc</summary>
      {open && <><p className="ik-quiet rs-tech">Nguồn: {ORIGIN[d.origin] || 'Không ghi'}{d.created_in ? `, có từ bản v${d.created_in}` : ''}{version ? `, đang đọc bản v${version}` : ''}</p><pre className="st-raw">{JSON.stringify(d, null, 2)}</pre></>}
    </details>
  );
}

const FIELDS = [['goal', 'Mục tiêu', 3], ['audience', 'Khách hàng', 2], ['content_scope', 'Phạm vi nội dung', 2], ['limits', 'Giới hạn', 2], ['focus', 'Trọng tâm', 1]];
const FIRST_FIELDS = [['goal', 'Mục tiêu', 3], ['audience', 'Khách hàng', 2], ['content_scope', 'Phạm vi nội dung', 2], ['reason', 'Căn cứ', 2]];

/** Fields of one topic. first: the ones the first proposal has (reason and ideas instead of limits and keywords). */
export function TopicFields({ d, onChange, first = false, catalog = null }) {
  const inGroup = (d.skill_node_ids || []).map(String);
  const known = OBJECTIVES.some((o) => o.toLowerCase() === String(d.objective || '').toLowerCase());
  return (
    <div className="st-fields">
      <label>Tên chủ đề<input value={d.name || ''} maxLength={120} onChange={(e) => onChange({ name: e.target.value })} data-st-field="name" /></label>
      {(first ? FIRST_FIELDS : FIELDS).map(([k, l, rows]) => <label key={k}>{l}<textarea className="p2-textarea" rows={rows} maxLength={1500} value={d[k] || ''} onChange={(e) => onChange({ [k]: e.target.value })} data-st-field={k} /></label>)}
      <label>Loại mục tiêu<select value={d.objective || ''} onChange={(e) => onChange({ objective: e.target.value })} data-st-field="objective"><option value="">Chưa chọn</option>{!known && d.objective && <option value={d.objective}>{d.objective}</option>}{OBJECTIVES.map((o) => <option key={o} value={o}>{objectiveLabel(o)}</option>)}</select></label>
      {!first && <label>Từ khóa gợi ý, cách nhau bằng dấu phẩy<input value={listText(d.keywords_hint)} onChange={(e) => onChange({ keywords_hint: e.target.value })} data-st-field="keywords_hint" /></label>}
      {first && <fieldset><legend>Ví dụ bài viết</legend>{Array.from({ length: 5 }, (_, k) => <input key={k} aria-label={`Ví dụ ${k + 1}`} value={(d.content_ideas || [])[k] || ''} onChange={(e) => { const ideas = Array.from({ length: Math.max(5, (d.content_ideas || []).length) }, (_x, n) => (d.content_ideas || [])[n] || ''); ideas[k] = e.target.value; onChange({ content_ideas: ideas }); }} data-st-idea={k} />)}</fieldset>}
      {catalog && catalog.size > 0 && <fieldset data-st-field="groups"><legend>Nhóm kiến thức</legend><div className="st-groups">{[...catalog].filter(([, name]) => name).map(([id, name]) => <label key={id} className="st-check"><input type="checkbox" checked={inGroup.includes(id)} onChange={(e) => onChange({ skill_node_ids: e.target.checked ? [...inGroup, id] : inGroup.filter((x) => x !== id) })} data-st-group-pick={id} /> {name}</label>)}</div></fieldset>}
      <label className="st-check"><input type="checkbox" checked={d.supports_product === true} onChange={(e) => onChange({ supports_product: e.target.checked })} data-st-field="supports_product" /> Có hỗ trợ sản phẩm</label>
    </div>
  );
}

/** Add or edit one topic in its panel. sites: choose the website first (adding only). */
export function TopicForm({ d = null, sites = null, catalog = null, busy, error = null, onSave, onClose }) {
  const [x, setX] = useState(() => ({ ...emptyTopic(), ...(d || {}) }));
  const [siteId, setSiteId] = useState(sites && sites.length === 1 ? sites[0].siteId : '');
  const ready = x.name.trim() && (!sites || siteId);
  return (
    <div data-st-form={d ? 'edit' : 'add'}>
      <h3>{d ? 'Sửa chủ đề' : 'Thêm chủ đề'}</h3>
      <p className="ik-quiet">Lưu xong sẽ có một phiên bản mới, được dùng ngay. Phiên bản trước nằm trong lịch sử.</p>
      {sites && <div className="st-fields"><label>Website<select value={siteId} onChange={(e) => setSiteId(Number(e.target.value) || '')} data-st-field="site"><option value="">Chọn website</option>{sites.map((s) => <option key={s.siteId} value={s.siteId}>{s.domain}</option>)}</select></label></div>}
      <TopicFields d={x} catalog={catalog} onChange={(p) => setX({ ...x, ...p })} />
      {error && <p className="st-warn" role="alert">{error}</p>}
      <div className="st-acts"><Btn small disabled={!!busy || !ready} onClick={() => onSave({ ...x, keywords_hint: toList(x.keywords_hint) }, siteId)} act="topic-save">{busy ? 'Đang lưu…' : 'Lưu chủ đề'}</Btn><Link onClick={onClose} act="topic-close">Đóng</Link></div>
    </div>
  );
}

/** Copy or save the version on screen. make: () => Promise<{ markdown, value, name }> */
export function ExportMenu({ make, onCopy, onDownload }) {
  const [msg, setMsg] = useState(null);
  const run = (how) => async () => {
    setMsg('Đang chuẩn bị…');
    try {
      const x = await make();
      if (how === 'file') { onDownload(x.name, x.value); setMsg('Đã lưu file'); } else { await onCopy(how === 'md' ? x.markdown : JSON.stringify(x.value, null, 2)); setMsg('Đã chép'); }
    } catch (e) { setMsg((e && e.message) || 'Chưa xuất được'); }
  };
  return (
    <details className="p2-more st-export" data-p2-export="strategy">
      <summary>Xuất dữ liệu</summary>
      <div>
        <button type="button" className="p2-link" onClick={run('md')} data-p2-export-md="1">Chép để đọc</button>
        <button type="button" className="p2-link" onClick={run('json')} data-p2-export-json="1">Chép dữ liệu JSON</button>
        <button type="button" className="p2-link" onClick={run('file')} data-p2-export-file="1">Lưu file JSON</button>
        {msg && <span className="ik-quiet" role="status">{msg}</span>}
      </div>
    </details>
  );
}

export const count = (n, unit) => `${fmt(n)} ${unit}`;
export { plainText };
