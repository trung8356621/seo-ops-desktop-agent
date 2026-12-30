import React, { useMemo, useState } from 'react';
import { api, unwrap, useAction, useStore } from './data';
import { LoadState, day, fmt } from './ui';
import { Back, Head, Notice, StaleNotice, useKeepScroll } from './industryUi';
import { PART_LABEL, changesByArea, historyRows, industryDiff, partVersions, pendingParts } from './industryModel.mjs';

/** Proposed changes (changes only, approve or keep) and the versions the backend still holds. */

const KIND = { added: ['ok', 'Thêm'], removed: ['err', 'Bỏ'], changed: ['warn', 'Sửa'] };
const counts = (g) => [g.added && `thêm ${g.added}`, g.changed && `sửa ${g.changed}`, g.removed && `bỏ ${g.removed}`].filter(Boolean).join(', ');

function Field({ f }) {
  if (f.added) return <div className="ik-field">{f.label && <em>{f.label}</em>}<span>{f.added.map((x, i) => <ins key={`a${i}`}>+ {x}</ins>)}{f.removed.map((x, i) => <del key={`r${i}`}>− {x}</del>)}</span></div>;
  return <div className="ik-field">{f.label && <em>{f.label}</em>}<span><del>{f.before ?? 'Chưa có'}</del> <b aria-label="đổi thành">→</b> <ins>{f.after ?? 'Bỏ trống'}</ins></span></div>;
}

/** First result: customers and products open first, single facts (language, market...) last and closed. */
const LEAD = ['Nhóm khách hàng', 'Dòng sản phẩm', 'Nhóm chuyên môn', 'Chủ đề'];
const isFact = (c) => c.fields.length === 1 && c.fields[0].label == null && !c.fields[0].added && c.fields[0].before == null;
const rank = (g) => (LEAD.includes(g.area) ? LEAD.indexOf(g.area) : g.items.every(isFact) ? 99 : 50);

function Area({ g, first, open }) {
  const [all, setAll] = useState(false);
  const max = first ? 6 : 12;
  return (
    <details className="ik-area" open={open} data-ik-area={g.area}>
      <summary><b>{g.area}</b><span>{first ? `${fmt(g.items.length)} mục` : counts(g)}</span></summary>
      {(all ? g.items : g.items.slice(0, max)).map((c, i) => (
        <div key={i} className="ik-change" data-p2-change={c.kind}>
          {!first && <span className={`p2-badge ${KIND[c.kind][0]}`}>{KIND[c.kind][1]}</span>}
          {first && isFact(c) ? <div>{c.name === g.area ? '' : `${c.name}: `}{c.fields[0].after}</div> : <div><div className={c.kind === 'removed' ? 'p2-diff-old' : ''}>{c.name}</div>{c.fields.map((f, j) => <Field key={j} f={f} />)}</div>}
        </div>
      ))}
      {g.items.length > max && <button type="button" className="p2-link" onClick={() => setAll(!all)}>{all ? 'Thu gọn' : `Xem thêm ${fmt(g.items.length - max)}`}</button>}
    </details>
  );
}

function Part({ part, before, after, right = null, view = false }) {
  const diff = useMemo(() => industryDiff(before && before.context, after.context, part), [before, after, part]);
  const first = !before;
  const found = changesByArea(diff.changes);
  const areas = first ? found.map((g, i) => [rank(g), i, g]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]) : found;
  return (
    <section className="ik-part" data-ik-part={part} data-ik-changes={diff.changes.length}>
      <div className="ik-part-head">
        <div><h3>{PART_LABEL[part]}</h3><span className="ik-quiet">{!after.context ? 'Chưa đọc được nội dung bản này.' : first ? (view ? 'Toàn bộ nội dung của bản này.' : 'Bản đầu tiên, chưa có bản để so sánh.') : diff.changes.length ? `${fmt(diff.changes.length)} thay đổi, giữ nguyên ${fmt(diff.same)} mục.` : `Nội dung giống bản đang dùng (${fmt(diff.same)} mục).`}</span></div>
        {right}
      </div>
      {areas.map((g, i) => <Area key={g.area} g={g} first={first} open={!first || i < 2} />)}
    </section>
  );
}

const hasChanges = (p) => !p.active || industryDiff(p.active.context, p.draft.context, p.part).changes.length > 0;

export function Compare({ ctx, ws, kept, onKeep, onBack, viewId }) {
  const { nav, go, cluster } = ctx;
  const act = useAction();
  const store = useStore();
  const host = useKeepScroll(viewId, !!ws.data);
  const past = nav.params.version; // "<part>:<id>" from the history: read only
  const all = useMemo(() => pendingParts(ws.data, kept), [ws.data, kept]);
  // Everything else is built on customers and products: they are decided first.
  const shown = all.some((p) => p.part === 'core') ? all.filter((p) => p.part === 'core') : all;
  const later = all.length - shown.length;
  // An unchanged proposal needs no approval, unless its part must be marked as still right for the current products.
  const todo = shown.filter((p) => p.draft.context && (hasChanges(p) || p.active.stale));
  const done = (text) => go('industry', 'main', { flash: text });
  const apply = () => act.run('apply', async () => {
    const ok = [];
    try {
      for (const p of todo) {
        if (p.part === 'catalog') await unwrap(api.industry.skillCatalogActivate(ctx.cluster.key, p.draft.id)); else await unwrap(api.industry.activate(p.draft.id));
        ok.push(PART_LABEL[p.part]);
      }
    } catch (e) {
      throw new Error(`${ok.length ? `Đã áp dụng: ${ok.join(', ')}. ` : ''}Chưa áp dụng được ${PART_LABEL[todo[ok.length].part].toLowerCase()}: ${e.message}`);
    } finally {
      if (ok.length) store.invalidate('ind:', 'ws:', 'fnd:status:');
    }
    done('Đã áp dụng thay đổi. Bản trước vẫn nằm trong lịch sử.');
  });
  const keep = () => { onKeep(Object.fromEntries(shown.map((p) => [p.part, p.draft.id]))); done('Đã giữ bản đang dùng. Đề xuất vẫn xem được trong lịch sử.'); };

  if (!ws.data) return <div className="ik-sheet"><Back onClick={onBack} /><Head title="Thay đổi được đề xuất" /><LoadState state={ws.status === 'error' ? ws : { status: 'loading' }} what="các phiên bản" onRetry={ws.reload} testId="diff" /></div>;
  if (past) {
    const row = historyRows(ws.data).find((r) => r.key === past);
    const now = row && partVersions(ws.data, row.part).active;
    return (
      <div className="ik-sheet" ref={host} data-ik-screen="version">
        <Back label="Lịch sử phiên bản" onClick={onBack} />
        <Head title={row ? `${PART_LABEL[row.part]}, ${row.state === 'old' ? 'bản cũ dùng đến' : 'bản'} ${day(row.at) || row.id}` : 'Phiên bản'} text={row ? (row.state === 'active' ? 'Đây là bản đang dùng.' : 'Những gì đã đổi từ bản này đến bản đang dùng. Chỉ để xem.') : 'Phiên bản này không còn trên máy chủ.'} testId="diff" />
        {row && <Part part={row.part} before={row.state === 'active' ? null : row} after={row.state === 'active' ? row : now} view />}
      </div>
    );
  }
  if (!shown.length) return <div className="ik-sheet"><Back onClick={onBack} /><Head title="Không có thay đổi nào chờ duyệt" text="Kiến thức ngành đang dùng là bản mới nhất." testId="diff" /></div>;
  const n = cluster.sites.length;
  const core = shown.some((p) => p.part === 'core');
  const first = shown.every((p) => !p.active);
  return (
    <div className="ik-sheet" ref={host} data-ik-screen="review">
      <Back onClick={onBack} />
      <Head title={first ? 'Kết quả phân tích' : 'Thay đổi được đề xuất'} testId="diff"
        text={first ? 'Kiểm tra khách hàng, sản phẩm và chủ đề đã đúng với việc kinh doanh của bạn chưa rồi duyệt.' : todo.length ? `Xem phần thay đổi rồi quyết định. Bản đang dùng chỉ đổi khi bạn áp dụng.${later ? ` ${later} phần khác sẽ xem sau khi quyết định phần này.` : ''}` : 'Lượt phân tích mới cho kết quả giống bản đang dùng, nên không cần duyệt.'}
        actions={<>
          <button type="button" className="p2-btn ghost" onClick={keep} disabled={!!act.busy || ws.status !== 'ready'} data-ik-act="keep">{first ? 'Chưa dùng bản này' : todo.length ? 'Giữ bản đang dùng' : 'Đóng đề xuất'}</button>
          {todo.length > 0 && <button type="button" className="p2-btn" onClick={apply} disabled={!!act.busy || ws.status !== 'ready'} data-p2-act="industry-activate">{act.busy ? 'Đang áp dụng…' : first ? 'Duyệt kết quả' : 'Áp dụng thay đổi'}</button>}
        </>} />
      {ws.status === 'error' && <StaleNotice state={ws} />}
      {ws.status === 'loading' && <Notice testId="refreshing" title="Đang đọc lại dữ liệu…" />}
      {act.error && <Notice tone="err" testId="apply-error" title="Chưa áp dụng được" text={act.error} />}
      {core && !first && todo.length > 0 && <Notice tone="warn" testId="core-effect" title="Ảnh hưởng khi áp dụng" text={`${n} website cần xác nhận lại, và chủ đề khám phá, hướng mở rộng, tên gọi cần phân tích lại theo dữ liệu mới. Trong lúc chưa xác nhận, các website này chưa lập được chiến lược và kế hoạch mới.`} />}
      {shown.map((p) => <Part key={p.part} part={p.part} before={p.active} after={p.draft} right={p.active && p.active.stale ? <span className="p2-badge warn">Bản đang dùng đã cũ so với sản phẩm hiện tại</span> : null} />)}
    </div>
  );
}

const stamp = (v) => { const t = new Date(v || NaN); if (!/T/.test(String(v))) return day(v) || '—'; return Number.isNaN(t.getTime()) ? '—' : `${t.toLocaleDateString('en-GB')} ${t.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`; };
const STATE = { active: ['ok', 'Đang dùng'], proposed: ['warn', 'Đề xuất'], old: ['', 'Bản cũ'] };

export function VersionHistory({ ws, kept, onOpen, onReview, onBack, viewId }) {
  const host = useKeepScroll(viewId, !!ws.data);
  const rows = useMemo(() => historyRows(ws.data), [ws.data]);
  return (
    <div className="ik-sheet" ref={host} data-ik-screen="history">
      <Back onClick={onBack} />
      <Head title="Lịch sử phiên bản" text="Máy chủ giữ 3 bản gần nhất của mỗi phần. Riêng nhóm chuyên môn, chủ đề và ý tưởng chỉ hiện bản đang dùng và bản đề xuất." testId="ind-history" />
      {!ws.data ? <LoadState state={ws.status === 'error' ? ws : { status: 'loading' }} what="lịch sử phiên bản" onRetry={ws.reload} testId="ind-history" /> : rows.length === 0 ? <div className="ik-empty"><b>Chưa có phiên bản</b></div> : (
        <div data-p2-table="ind-history">
          <div className="ik-row ik-row-head ik-hist"><span>Phần</span><span>Ngày</span><span>Trạng thái</span><span /></div>
          {rows.map((r) => {
            const aside = r.state === 'proposed' && Number(kept[r.part]) >= r.id;
            return (
              <button key={r.key} type="button" className="ik-row ik-hist" onClick={() => (r.state === 'proposed' ? onReview(r.part) : onOpen(r.key))} data-ik-version={r.key} data-ik-version-state={r.state}>
                <span className="ik-name">{PART_LABEL[r.part]}</span><span>{r.state === 'old' ? 'đến ' : ''}{stamp(r.at)}</span>
                <span><span className={`p2-badge ${aside ? '' : STATE[r.state][0]}`}>{aside ? 'Đề xuất đã bỏ qua' : STATE[r.state][1]}</span></span><span className="p2-link">{r.state === 'active' ? 'Xem nội dung' : r.state === 'proposed' ? (aside ? 'Xem lại' : 'Xem và quyết định') : 'Xem đã đổi gì'}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
