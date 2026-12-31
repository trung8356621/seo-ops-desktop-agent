import React from 'react';
import { Badge } from '../../views/prepare/v2/ui';
import { Notice } from '../../views/prepare/v2/industryUi';
import { num } from '../shared';
import { STAGES, STAGE_TEXT, STAGE_TONE } from './planModel.mjs';

/** Small display parts shared by the Planning screens, in the same sheet style as Prepare. */

export function Btn({ children, ghost = false, act = null, ...rest }) {
  return <button type="button" className={'p2-btn' + (ghost ? ' ghost' : '')} data-act={act || undefined} {...rest}>{children}</button>;
}
export function Link({ children, act = null, ...rest }) {
  return <button type="button" className="p2-link" data-act={act || undefined} {...rest}>{children}</button>;
}
export const StageBadge = ({ stage }) => <Badge tone={STAGE_TONE[stage]}>{STAGE_TEXT[stage]}</Badge>;

/** One row of numbers; each opens the rows it counts. items: [{ id, value, label, color, onClick, sub }] */
export function Strip({ items, testId }) {
  return (
    <div className="ik-strip pn-strip" style={{ gridTemplateColumns: 'repeat(' + items.length + ', minmax(0, 1fr))' }} data-pn-strip={testId}>
      {items.map((i) => (
        <button key={i.id} type="button" onClick={i.onClick} disabled={!i.onClick} data-pn-stat={i.id} data-value={i.value ?? ''}>
          <strong>{i.display ?? num(i.value)}</strong>
          <span>{i.color && <i className="rs-mark" style={{ background: i.color }} />}{i.label}</span>
          {i.sub && <em>{i.sub}</em>}
        </button>
      ))}
    </div>
  );
}

export function StageLegend() {
  return <div className="rs-legend">{STAGES.map((s) => <span key={s.id}><i style={{ background: s.color }} />{s.label}</span>)}</div>;
}

/** Articles per stage of each website; the whole row opens the website. */
export function StageBars({ rows, onOpen }) {
  const max = Math.max(1, ...rows.map((r) => r.total));
  return (
    <div className="pn-bars" data-pn-bars={rows.length}>
      <StageLegend />
      {rows.map((r) => (
        <button key={r.siteId} type="button" className="pn-bar-row" onClick={() => onOpen(r.siteId)} data-website={r.siteId} title={r.domain + ': ' + STAGES.map((s) => s.label.toLowerCase() + ' ' + r[s.id]).join(', ')}>
          <span>{r.domain}</span>
          <span className="pn-bar">{STAGES.filter((s) => r[s.id] > 0).map((s) => <i key={s.id} style={{ width: (r[s.id] / max) * 88 + '%', background: s.color }} />)}<b>{num(r.total)}</b></span>
        </button>
      ))}
    </div>
  );
}

export function Meter({ value, total }) {
  const p = total > 0 ? Math.max(0, Math.min(100, (Number(value || 0) / total) * 100)) : 0;
  return <div className="p2-bar" role="img" aria-label={num(value) + ' trên ' + num(total)}><i style={{ width: p + '%' }} /></div>;
}

/** columns: [{ key, label, num, render }] */
export function DataTable({ columns, rows, rowKey, onRow = null, foot = null, empty = 'Không có dữ liệu.', testId, rowProps = null, selected = null }) {
  if (!rows.length) return <div className="p2-empty" data-pn-empty={testId}>{empty}</div>;
  return (
    <div className="pn-scroll">
      <table className="pn-table" data-table={testId}>
        <thead><tr>{columns.map((c) => <th key={c.key} className={c.num ? 'num' : c.cls || ''}>{c.label}</th>)}</tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={rowKey(r)} className={(onRow ? 'go' : '') + (selected != null && selected === rowKey(r) ? ' on' : '')} onClick={onRow ? (e) => { if (!e.target.closest('input, select, a, button')) onRow(r); } : undefined} data-row={rowKey(r)} {...(rowProps ? rowProps(r) : {})}>
            {columns.map((c) => <td key={c.key} className={c.num ? 'num' : c.cls || ''}>{c.render ? c.render(r) : r[c.key]}</td>)}
          </tr>
        ))}</tbody>
        {foot && <tfoot><tr>{foot.map((f, i) => <td key={i} className={columns[i] && columns[i].num ? 'num' : ''}>{f}</td>)}</tr></tfoot>}
      </table>
    </div>
  );
}

export function Pager({ page, pages, total, unit = 'bài', onPage }) {
  if (pages <= 1) return null;
  return (
    <div className="ik-pager" data-pn-pager={page}>
      <Link disabled={page <= 1} onClick={() => onPage(page - 1)} act="page-prev">← Trước</Link>
      <span>Trang {page}/{pages} · {num(total)} {unit}</span>
      <Link disabled={page >= pages} onClick={() => onPage(page + 1)} act="page-next">Sau →</Link>
    </div>
  );
}

/** Result of the last action, above the sheet. */
export function ActionState({ act }) {
  const close = () => { act.setError(null); act.setNotice(null); };
  if (act.error) return <Notice tone="err" testId="error" title="Chưa thực hiện được" text={act.error}><Link onClick={close}>Đóng</Link></Notice>;
  if (act.notice) return <Notice tone="ok" testId="done" title={act.notice}><Link onClick={close}>Đóng</Link></Notice>;
  return null;
}

export const Empty = ({ title, text, children, testId }) => <div className="ik-empty" data-pn-empty={testId}><b>{title}</b>{text && <span>{text}</span>}{children && <div className="ik-actions">{children}</div>}</div>;
