import React, { useMemo, useState } from 'react';

export const PAGE_SIZE = 25;

export function textMatch(hay, q) {
  if (!q) return true;
  return String(hay || '').toLowerCase().includes(String(q).toLowerCase());
}

export function ChipList({ items, empty = '—' }) {
  const list = Array.isArray(items) ? items.filter((x) => x != null && x !== '') : [];
  if (!list.length) return <span className="muted">{empty}</span>;
  return (
    <div className="ke-chips">
      {list.map((x, i) => <span key={i} className="ke-chip">{String(x)}</span>)}
    </div>
  );
}

export function KvGrid({ rows }) {
  const list = (rows || []).filter((r) => r && r.label);
  if (!list.length) return <div className="muted small">Không có dữ liệu.</div>;
  return (
    <div className="ke-kv">
      {list.map((r) => (
        <div key={r.label} className="ke-kv-row">
          <div className="ke-kv-k">{r.label}</div>
          <div className="ke-kv-v">{r.value == null || r.value === '' ? <span className="muted">—</span> : r.value}</div>
        </div>
      ))}
    </div>
  );
}

export function SearchBar({ value, onChange, placeholder = 'Tìm…', extra = null }) {
  return (
    <div className="row ke-toolbar">
      <input
        className="ke-search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
      />
      {extra}
    </div>
  );
}

export function Pager({ page, pageSize, total, onPage }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return <div className="muted small">{total} mục</div>;
  return (
    <div className="row ke-pager">
      <button type="button" disabled={page <= 1} onClick={() => onPage(page - 1)}>←</button>
      <span className="muted small">Trang {page}/{pages} · {total} mục</span>
      <button type="button" disabled={page >= pages} onClick={() => onPage(page + 1)}>→</button>
    </div>
  );
}

/** Table + optional detail panel. rows: [{ id, cells: ReactNode[], searchText, detail }] */
export function ExplorerTable({
  columns,
  rows,
  searchPlaceholder = 'Tìm trong danh sách…',
  empty = 'Không có mục.',
  pageSize = PAGE_SIZE,
  filterExtra = null,
  initialSelectedId = null,
}) {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState(initialSelectedId);

  const filtered = useMemo(() => {
    const qq = q.trim();
    if (!qq) return rows || [];
    return (rows || []).filter((r) => textMatch(r.searchText, qq));
  }, [rows, q]);

  const pageRows = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, page, pageSize]);

  const selected = useMemo(
    () => (rows || []).find((r) => r.id === selectedId) || null,
    [rows, selectedId],
  );

  const onSearch = (v) => { setQ(v); setPage(1); };

  return (
    <div className="ke-split">
      <div className="ke-list stack">
        <SearchBar value={q} onChange={onSearch} placeholder={searchPlaceholder} extra={filterExtra} />
        {filtered.length === 0 ? (
          <div className="muted small">{empty}</div>
        ) : (
          <div className="table-wrap ke-table-wrap">
            <table className="dt">
              <thead>
                <tr>{columns.map((c) => <th key={c.key || c}>{c.label || c}</th>)}</tr>
              </thead>
              <tbody>
                {pageRows.map((r) => (
                  <tr
                    key={r.id}
                    className={selectedId === r.id ? 'active-row' : ''}
                    onClick={() => setSelectedId(r.id)}
                    style={{ cursor: 'pointer' }}
                  >
                    {r.cells.map((cell, i) => <td key={i}>{cell}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={page} pageSize={pageSize} total={filtered.length} onPage={setPage} />
      </div>
      <div className="ke-detail card small stack">
        <b>Chi tiết</b>
        {!selected ? (
          <div className="muted small">Chọn một dòng để xem đầy đủ.</div>
        ) : (
          selected.detail
        )}
      </div>
    </div>
  );
}

export function RefItemDetail({ item }) {
  if (!item) return null;
  return (
    <KvGrid rows={[
      { label: 'ID', value: item.id },
      { label: 'Tên', value: item.name },
      { label: 'Mô tả', value: item.description },
    ]} />
  );
}

export function StringListPanel({ title, items, searchPlaceholder }) {
  const list = Array.isArray(items) ? items : [];
  const rows = list.map((s, i) => ({
    id: `s-${i}`,
    searchText: String(s),
    cells: [<span key="t">{String(s)}</span>],
    detail: <div className="small" style={{ whiteSpace: 'pre-wrap' }}>{String(s)}</div>,
  }));
  return (
    <div className="stack">
      {title && <div className="row"><b>{title}</b><span className="muted small">{list.length}</span></div>}
      <ExplorerTable
        columns={[{ key: 'v', label: 'Giá trị' }]}
        rows={rows}
        searchPlaceholder={searchPlaceholder || 'Tìm…'}
        empty="Danh sách trống."
      />
    </div>
  );
}

export function MonthCalendar({ annual }) {
  const months = [
    'T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10', 'T11', 'T12',
  ];
  const peak = new Set(annual?.peak_months || []);
  const strong = new Set(annual?.strong_months || []);
  const normal = new Set(annual?.normal_months || []);
  const low = new Set(annual?.low_months || []);
  const tone = (m) => {
    if (peak.has(m)) return 'ke-month peak';
    if (strong.has(m)) return 'ke-month strong';
    if (low.has(m)) return 'ke-month low';
    if (normal.has(m)) return 'ke-month normal';
    return 'ke-month';
  };
  return (
    <div className="stack">
      <div className="ke-months">
        {months.map((label, i) => {
          const m = i + 1;
          return <div key={m} className={tone(m)} title={`Tháng ${m}`}>{label}</div>;
        })}
      </div>
      <div className="row small muted">
        <span className="ke-leg peak">Peak</span>
        <span className="ke-leg strong">Strong</span>
        <span className="ke-leg normal">Normal</span>
        <span className="ke-leg low">Low</span>
      </div>
    </div>
  );
}
