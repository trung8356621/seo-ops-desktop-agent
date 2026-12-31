import React, { useEffect, useRef, useState } from 'react';
import { api, unwrap, useAction, useStore } from './data';
import { fmt } from './ui';
import { Failure, anchorOf } from './researchUi';
import { capabilityName, dataState, toolState, toolTags } from './researchModel.mjs';
import { ExternalContext, useContexts } from '../../market-research/ReviewTools';

/**
 * Thiếu bằng chứng: what is missing, the tools that can supply it as tags with their real state, and one guide per
 * tool (the same one from every finding). Tools, exports and connections come from the main process (`tools.sources`),
 * never from a list written here.
 */

const DOCS = '@documents';

export function MissingEvidence({ f, tools, state, onGuide }) {
  const d = tools.data;
  const src = d && d.sources;
  const caps = f.capabilities;
  const known = !!d && !d.requirements_unknown;
  const data = dataState(f, { blocked: tools.blocked, sufficiency: tools.sufficiency, known });
  const tags = toolTags(src, caps);
  const linked = ((state && state.evidence_links) || {})[f.uid] || [];
  const m = f.missing || {};
  const what = m.what && m.what.trim() !== f.statement.trim() ? m.what : null;
  return (
    <section data-rs-missing-evidence={data.ready ? 'ready' : 'lacking'}>
      <h4>Dữ liệu còn thiếu</h4>
      {(what || m.why) && <p>{[what, m.why].filter(Boolean).join(' ')}</p>}
      <p>{caps.length ? caps.map(capabilityName).join(', ') : 'Báo cáo không ghi rõ loại dữ liệu.'}{m.how_to_obtain ? `. ${m.how_to_obtain}` : ''}</p>
      <h4>Có thể lấy từ</h4>
      {!d && <p className="ik-quiet">{tools.error ? 'Chưa đọc được danh sách công cụ.' : 'Đang đọc trạng thái công cụ…'} {tools.error && <button type="button" className="p2-link" onClick={() => tools.reload({ refresh: true })}>Thử lại</button>}</p>}
      <div className="rs-tools" data-rs-tools={tags.length}>
        {tags.map((t) => <button key={t.id} type="button" className={`rs-tool ${t.tone}`} onClick={() => onGuide(t.id)} data-rs-tool={t.id} data-rs-tool-state={t.state}><b>{t.name}</b><span>{t.label}</span></button>)}
        <button type="button" className={`rs-tool${linked.length ? ' ok' : ''}`} onClick={() => onGuide(DOCS)} data-rs-tool="documents"><b>Tài liệu của bạn</b><span>{linked.length ? `Đã gắn ${linked.length} tài liệu` : 'Gắn làm bằng chứng'}</span></button>
      </div>
      <p className={data.ready ? '' : 'ik-quiet'} data-rs-data={data.ready ? 'ready' : 'lacking'}><b>Dữ liệu hiện có:</b> {data.text}</p>
    </section>
  );
}

const STATE_TEXT = {
  data: (n) => `Báo cáo đã có ${n} mẫu dữ liệu từ công cụ này.`, files: (n) => `Đã nhập ${n} file trên máy này. File được dùng khi chạy nghiên cứu lần sau; báo cáo hiện tại chưa có dữ liệu đó.`,
  connected: () => 'SEO-OPS đã kết nối, nhưng báo cáo chưa có dữ liệu nào lấy từ đây.', failed: () => 'SEO-OPS đã kết nối, nhưng lần gọi gần nhất bị lỗi.', off: () => 'Kết nối trên SEO-OPS đang tắt.',
  file: () => 'Chưa có dữ liệu. Nhập được bằng file xuất từ công cụ.', document: () => 'Chưa có dữ liệu. Tải số liệu về rồi đính kèm làm tài liệu.', none: () => 'SEO-OPS chưa kết nối công cụ này.', unknown: () => 'Chưa đọc được trạng thái kết nối từ SEO-OPS.',
};
const SEARCH = ['serp_snapshot', 'trend_tool'];

/** The one guide of a tool: what it gives, where it stands, and the ways its data gets in that really exist. */
function ToolGuide({ tool, sources, findings, actions, onClose }) {
  const mine = findings.filter((f) => f.claim === 'missing_evidence' && f.capabilities.some((c) => tool.capabilities.includes(c)));
  const c = tool.connection;
  // Kinds of data in the same state share one line.
  const facts = new Map();
  for (const k of tool.capabilities) { const s = toolState(tool, k, sources.unknown); const text = STATE_TEXT[s.state](s.count) + (s.state === 'failed' && c.tags[k].error ? ` ${c.tags[k].error}` : ''); facts.set(text, { state: s.state, names: [...((facts.get(text) || {}).names || []), capabilityName(k)] }); }
  const search = !!(c && c.active) && tool.capabilities.some((k) => SEARCH.includes(k)) && actions.canSearch(tool.id);
  return (
    <>
      <h3>{tool.name}</h3>
      {tool.description && <p>{tool.description}</p>}
      <dl className="rs-guide-facts">
        {[...facts].map(([text, x]) => <React.Fragment key={text}><dt>{x.names.join(', ')}</dt><dd data-rs-guide-state={x.state}>{text}</dd></React.Fragment>)}
        {c && c.usage && <><dt>Hạn mức</dt><dd>{c.usage}</dd></>}
        <dt>Dùng cho</dt><dd>{mine.length ? `${fmt(mine.length)} phát hiện đang thiếu bằng chứng trong báo cáo này` : 'Không có phát hiện nào đang thiếu'}</dd>
      </dl>
      {search && <section><h4>Để Agent tìm</h4><p>Agent tìm qua kết nối này và lưu kết quả làm bằng chứng cho báo cáo đang mở. Có dùng lượt tìm kiếm; bạn xem phạm vi trước khi chạy.</p><button type="button" className="p2-btn p2-btn-sm" onClick={actions.search} data-rs-guide-act="search">Xem phạm vi tìm</button></section>}
      {c && !c.active && <section><h4>Kết nối trên SEO-OPS</h4><p>Khóa API được nhập và lưu trên SEO-OPS, không lưu ở ứng dụng này. Kết nối xong vẫn cần lấy dữ liệu thì phát hiện mới đủ căn cứ.</p><button type="button" className="p2-btn p2-btn-sm" onClick={() => actions.configure(c.path)} data-rs-guide-act="configure">Mở cài đặt kết nối</button></section>}
      {tool.import && (
        <section><h4>Nhập file xuất</h4>
          <ol><li>Trong {tool.id === 'file' ? 'công cụ bạn dùng' : tool.name}, xuất CSV hoặc JSON một trong các loại dưới đây.</li><li>Nhập file cho đúng website và kiểm tra cột ứng dụng nhận diện.</li><li>Dữ liệu được dùng khi chạy nghiên cứu lần sau. Báo cáo hiện tại không tự đổi.</li></ol>
          <ul className="rs-guide-types">{tool.import.types.map((t) => <li key={t.id}><b>{t.label}</b><span>{t.description} Cột bắt buộc: {t.required.join(', ')}.</span></li>)}</ul>
          <button type="button" className="p2-btn p2-btn-sm" onClick={() => actions.importFile(tool.import.vendor)} data-rs-guide-act="import">Nhập file</button></section>
      )}
      {tool.document && <section><h4>Đính kèm số liệu</h4><p>Tải số liệu từ công cụ, rồi gắn làm tài liệu cho phát hiện cần xác minh.</p><button type="button" className="p2-btn p2-btn-sm" onClick={actions.documents} data-rs-guide-act="documents">Gắn tài liệu</button></section>}
      {tool.limitations.length > 0 && <p className="ik-quiet">{tool.limitations.join(' ')}</p>}
      {tool.homepage && <p className="ik-quiet">Trang công cụ: <code className="rs-url">{tool.homepage}</code></p>}
      <div className="rs-guide-foot"><button type="button" className="p2-link" onClick={onClose} data-rs-guide-act="close">Đóng</button></div>
    </>
  );
}

/** The user's own documents as evidence for one finding: the existing import of documents, and which ones to link. */
function Documents({ f, ctx, st, live, state, onClose, onLinked }) {
  const act = useAction();
  const contexts = useContexts(anchorOf(ctx.cluster));
  const now = ((state && state.evidence_links) || {})[f.uid] || [];
  const [ids, setIds] = useState(now);
  const same = ids.length === now.length && ids.every((x) => now.includes(x));
  const save = () => act.run('link', async () => { await unwrap(api.marketResearch.linkEvidence(st.ref, f.uid, ids)); onLinked(); }, ids.length ? 'Đã gắn tài liệu cho phát hiện này trên máy này.' : 'Đã bỏ tài liệu đã gắn.');
  return (
    <>
      <h3>Tài liệu của bạn</h3>
      <p>Báo giá, bảng số liệu hoặc nghiên cứu bạn có sẵn. Agent đọc như ý kiến chưa xác minh, không phải số đo trực tiếp. Tài liệu lưu trên máy này, không gửi lên SEO-OPS.</p>
      {live ? (
        <section><h4>Gắn cho: {f.title}</h4>
          {contexts.options.length === 0 && <p className="ik-quiet">Chưa có tài liệu nào. Thêm ở phần dưới.</p>}
          {contexts.options.map((o) => <label key={o.id} className="rs-doc"><input type="checkbox" checked={ids.includes(o.id)} onChange={() => setIds(ids.includes(o.id) ? ids.filter((x) => x !== o.id) : [...ids, o.id])} data-rs-doc={o.id} />{o.label}</label>)}
          {(contexts.options.length > 0 || now.length > 0) && <button type="button" className="p2-btn p2-btn-sm" disabled={same || !!act.busy} onClick={save} data-rs-guide-act="link">Lưu tài liệu đã gắn</button>}
          <Failure act={act} testId="link" />{act.notice && <p className="ik-quiet" role="status">{act.notice}</p>}
        </section>
      ) : <p className="ik-quiet">Báo cáo này chỉ để xem lại nên không gắn thêm được. Tài liệu thêm ở đây dùng cho lần sau.</p>}
      <ExternalContext siteId={anchorOf(ctx.cluster)} clusterSites={ctx.cluster.sites} contexts={contexts} />
      <div className="rs-guide-foot"><button type="button" className="p2-link" onClick={onClose} data-rs-guide-act="close">Đóng</button></div>
    </>
  );
}

/** The dialog that holds a guide. One at a time; Esc and a click outside close it. */
export function GuideDialog({ id, f, ctx, st, live, state, tools, findings, actions, onGuide }) {
  const box = useRef(null);
  const store = useStore();
  useEffect(() => { if (box.current && !box.current.open) box.current.showModal(); }, []);
  useEffect(() => { if (box.current) box.current.scrollTop = 0; }, [id]);
  const close = () => onGuide(null);
  const src = tools.data && tools.data.sources;
  const tool = src && src.tools.find((t) => t.id === id);
  const all = { ...actions, documents: () => onGuide(DOCS), canSearch: (tid) => { const qa = tools.data && tools.data.quick_audit; return st.reviewable && tid === 'serpapi' && !!(qa && qa.agent); } };
  return (
    <dialog ref={box} className="rs-guide" onClose={close} onClick={(e) => { if (e.target === box.current) close(); }} data-rs-guide={id === DOCS ? 'documents' : id}>
      <div>
        {id === DOCS ? <Documents f={f} ctx={ctx} st={st} live={live} state={state} onClose={close} onLinked={() => { store.invalidate(`mr:audit:${st.ref}`); tools.reload(); }} />
          : tool ? <ToolGuide tool={tool} sources={src} findings={findings} actions={all} onClose={close} /> : <p>Không đọc được thông tin công cụ này.</p>}
      </div>
    </dialog>
  );
}
