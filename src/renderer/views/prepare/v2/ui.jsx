import React from 'react';

/**
 * Prepare V2 shared building blocks (stats, charts, action panel, badges, detail rows, history, states).
 * Presentation only: no IPC. Numbers always come from the caller; nothing here invents data.
 */

export const fmt = (v) => (v == null || !Number.isFinite(Number(v)) ? '—' : Number(v).toLocaleString('vi-VN'));
export const day = (v) => {
  if (!v) return null;
  const s = String(v).slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : s;
};

/** Screen title with breadcrumb: Module / Sub-screen; the module part goes back to the module's main screen. */
export function Title({ crumbs, sub = [], right = null, testId = null }) {
  const parts = (crumbs || []).filter(Boolean);
  return (
    <div className="p2-title" data-p2-title={testId || ''}>
      <div>
        <h2>
          {parts.map((c, i) => (
            <React.Fragment key={i}>
              {i > 0 && <span className="p2-sep">/</span>}
              {c.onClick && i < parts.length - 1 ? <button type="button" className="p2-crumb" onClick={c.onClick} data-p2-crumb={i}>{c.label}</button> : <span>{c.label}</span>}
            </React.Fragment>
          ))}
        </h2>
        {sub.filter(Boolean).length > 0 && <div className="p2-sub">{sub.filter(Boolean).map((s, i) => <span key={i} className={i ? 'p2-dotsep' : ''}>{s}</span>)}</div>}
      </div>
      {right}
    </div>
  );
}

/** The one decision of a screen: title, short description, a secondary link and the primary button. */
export function ActionPanel({ title, text = null, primary = null, secondary = null, tone = '', testId = null }) {
  return (
    <div className={`p2-card p2-action ${tone ? `tone-${tone}` : ''}`} data-p2-action={testId || ''}>
      <div className="p2-action-text"><b>{title}</b>{text && <span>{text}</span>}</div>
      {(primary || secondary) && (
        <div className="p2-action-btns">
          {(Array.isArray(secondary) ? secondary : [secondary]).filter(Boolean).map((s, i) => (
            <button key={i} type="button" className="p2-link" onClick={s.onClick} disabled={s.disabled} data-p2-secondary={s.testId || i}>{s.label}</button>
          ))}
          {primary && <button type="button" className={`p2-btn${primary.ghost ? ' ghost' : ''}`} onClick={primary.onClick} disabled={!!primary.disabled} title={primary.title || undefined} data-p2-primary={primary.testId || '1'}>{primary.label}{primary.arrow === false ? null : <span className="p2-arrow">→</span>}</button>}
        </div>
      )}
    </div>
  );
}

export function Card({ title = null, link = null, children, className = '', testId = null, count = null }) {
  return (
    <section className={`p2-card ${className}`} data-p2-card={testId || ''}>
      {(title || link) && (
        <div className="p2-card-head">
          <h3>{title}{count != null && <span className="p2-count">{count}</span>}</h3>
          {link && <button type="button" className="p2-link" onClick={link.onClick} disabled={link.disabled} data-p2-card-link={link.testId || ''}>{link.label} ›</button>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Bar({ value, total, tone = '' }) {
  const p = total > 0 && value != null ? Math.max(0, Math.min(100, (Number(value) / Number(total)) * 100)) : 0;
  return <div className="p2-bar"><i className={tone} style={{ width: `${p}%` }} /></div>;
}

/** One block per website (n of total filled). */
export function Segments({ value, total }) {
  const n = Math.max(0, Number(total) || 0);
  return <div className="p2-segs" style={{ gridTemplateColumns: `repeat(${Math.max(1, n)}, 1fr)` }}>{Array.from({ length: n }, (_, i) => <i key={i} className={i < (Number(value) || 0) ? 'on' : ''} />)}</div>;
}

/**
 * Clickable statistic. value null/undefined = not loaded or not surveyed ("—" or the given placeholder), never 0.
 */
export function Stat({ label, value, display = null, onClick = null, bar = null, swatch = null, testId = null, muted = false }) {
  const shown = display != null ? display : fmt(value);
  return (
    <button type="button" className="p2-stat" onClick={onClick || undefined} disabled={!onClick} data-p2-stat={testId || label} data-p2-stat-value={value == null ? '' : String(value)}>
      <span className="p2-stat-label">{swatch && <i className="p2-swatch" style={{ background: swatch }} />}{label}</span>
      <span className={`p2-stat-value${muted || value == null ? ' muted' : ''}`}>{shown}</span>
      <span className="p2-chev">{onClick ? '›' : ''}</span>
      {bar && <span className="p2-stat-bar">{bar}</span>}
    </button>
  );
}

/** Donut of parts [{ key, value, color }], total in the middle. Empty or unknown data shows no chart. */
export function Donut({ parts, total, label }) {
  const sum = parts.reduce((a, p) => a + (Number(p.value) || 0), 0);
  if (!sum) return null;
  const r = 70; const c = 2 * Math.PI * r; let off = 0;
  return (
    <div className="p2-donut" data-p2-donut={sum}>
      <svg viewBox="0 0 180 180" aria-hidden="true">
        <circle cx="90" cy="90" r={r} fill="none" stroke="#eef0f6" strokeWidth="20" />
        {parts.filter((p) => p.value > 0).map((p) => {
          const len = (p.value / sum) * c;
          const el = <circle key={p.key} cx="90" cy="90" r={r} fill="none" stroke={p.color} strokeWidth="20" strokeDasharray={`${Math.max(0, len - 2)} ${c}`} strokeDashoffset={-off} />;
          off += len;
          return el;
        })}
      </svg>
      <div className="p2-donut-center"><strong>{fmt(total)}</strong><span>{label}</span></div>
    </div>
  );
}

export function Badge({ tone = '', children, testId = null }) {
  return <span className={`p2-badge ${tone}`} data-p2-badge={testId || ''}>{children}</span>;
}

/** Label / value rows used by every detail screen. */
export function KV({ items }) {
  return (
    <div className="p2-kv">
      {items.filter(Boolean).map((it, i) => (
        <div key={i} className="p2-kv-item" data-p2-kv={it.testId || it.label}>
          <div className="p2-kv-label">{it.icon}{it.label}{it.edit && <><span>·</span><button type="button" className="p2-link" onClick={it.edit} data-p2-kv-edit={it.testId || it.label}>Sửa</button></>}</div>
          <div className={`p2-kv-value${it.plain ? ' plain' : ''}`}>
            {it.onClick ? <button type="button" className="p2-link" onClick={it.onClick} data-p2-kv-go={it.testId || it.label}>{it.value == null || it.value === '' ? (it.empty || '—') : it.value} ›</button> : (it.value == null || it.value === '' ? <span className="p2-note">{it.empty || '—'}</span> : it.value)}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Rows: main text, optional side columns, whole row clickable. */
export function Rows({ items, cols = null, empty = 'Không có mục nào.', testId = null }) {
  if (!items.length) return <div className="p2-empty" data-p2-rows-empty={testId || ''}>{empty}</div>;
  return (
    <div className="p2-rows" data-p2-rows={testId || ''}>
      {items.map((it) => (
        <button key={it.key} type="button" className="p2-row" onClick={it.onClick} disabled={!it.onClick} data-p2-row={it.key}>
          <span className="p2-row-cols" style={{ gridTemplateColumns: cols || (it.side != null ? 'minmax(0, 1fr) minmax(0, .9fr)' : '1fr') }}>
            <span className="p2-row-main">{it.main}</span>
            {it.side != null && <span className="p2-row-side">{it.side}</span>}
          </span>
          <span className="p2-chev">{it.onClick ? '›' : ''}</span>
        </button>
      ))}
    </div>
  );
}

/** Table with clickable rows. columns: [{ key, label, render(row), strong }]. */
export function Table({ columns, rows, onRow = null, rowKey = (r) => r.key, testId = null, empty = 'Không có dữ liệu.' }) {
  if (!rows.length) return <div className="p2-empty" data-p2-table-empty={testId || ''}>{empty}</div>;
  return (
    <table className="p2-table" data-p2-table={testId || ''}>
      <thead><tr>{columns.map((c) => <th key={c.key}>{c.label}</th>)}{onRow && <th />}</tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={rowKey(r)} className={onRow ? 'p2-click' : ''} onClick={onRow ? () => onRow(r) : undefined} data-p2-tr={rowKey(r)}>
            {columns.map((c) => <td key={c.key} className={c.strong ? 'p2-strong' : ''}>{c.render ? c.render(r) : r[c.key]}</td>)}
            {onRow && <td className="p2-chevcell">›</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Loading / error / permission, with retry. Never a spinner that cannot end: the caller passes the finished state. */
export function LoadState({ state, what, onRetry = null, testId = null }) {
  if (!state || state.status === 'ready') return null;
  if (state.status === 'loading') return <div className="p2-card" data-p2-loading={testId || what}><div className="p2-state"><span>Đang tải {what}…</span></div><div className="p2-skel" style={{ marginTop: 12, width: '60%' }} /></div>;
  const perm = state.kind === 'permission_denied' || state.kind === 'auth_required';
  const limited = state.kind === 'rate_limited' || /429|giới hạn|rate/i.test(state.message || '');
  return (
    <div className="p2-card" data-p2-error={testId || what} data-p2-error-kind={state.kind || ''}>
      <div className="p2-state err">
        <span>{perm ? `Kết nối hiện tại không có quyền xem ${what}.` : limited ? `SEO-OPS đang giới hạn số lượt gọi, chưa tải được ${what}.` : `Không tải được ${what}.`} <span className="p2-note">{state.message}</span></span>
        {onRetry && !perm && <button type="button" className="p2-btn ghost" style={{ minWidth: 0 }} onClick={onRetry} data-p2-retry={testId || what}>Thử lại</button>}
      </div>
    </div>
  );
}

/**
 * Sources of the workspace that are not complete, one short line each, each error with its own Retry. Shows nothing
 * once everything is read; the content below stays on screen all the time.
 */
export function SourceStrip({ sources }) {
  const open = sources.filter((s) => (s.status === 'loading' && (s.data == null || s.total > s.done + s.failed)) || s.status === 'error' || s.failed > 0);
  if (!open.length) return null;
  const count = (s) => (s.total > 1 ? ` (${s.done}/${s.total})` : '');
  return (
    <div className="p2-sources" data-p2-sources={open.length}>
      {open.map((s) => {
        const bad = s.status === 'error' || s.failed > 0;
        return (
          <div key={s.id} className={bad ? 'err' : ''} data-p2-source={s.id} data-p2-source-state={bad ? 'error' : 'loading'}>
            <span title={bad ? s.message || undefined : undefined}>
              {bad ? `${s.kind === 'rate_limited' ? 'SEO-OPS đang giới hạn số lượt gọi, chưa tải được' : 'Không tải được'} ${s.label}${s.total > 1 ? ` của ${s.failed}/${s.total}` : ''}${s.data != null && !(s.total > 1) ? '; đang hiện dữ liệu đã tải trước đó' : ''}.` : `Đang tải ${s.label}${count(s)}…`}
            </span>
            {bad && <button type="button" className="p2-link" onClick={s.reload} data-p2-retry={`source-${s.id}`}>Thử lại</button>}
          </div>
        );
      })}
    </div>
  );
}

/** Earlier versions, collapsed. */
export function History({ title = 'Lịch sử', items, empty = 'Chưa có phiên bản trước.', testId = null }) {
  return (
    <details className="p2-advanced" data-p2-history={testId || ''}>
      <summary>{title}{items ? ` (${items.length})` : ''}</summary>
      {!items ? <div className="p2-note">Đang tải…</div> : !items.length ? <div className="p2-note">{empty}</div> : (
        <div className="p2-history">{items.map((h, i) => <div key={i} className="p2-history-item">{h}</div>)}</div>
      )}
    </details>
  );
}

/** Rarely used functions of the previous screens, kept working, out of the main flow. Mounted only when opened. */
export function Advanced({ label = 'Nâng cao', children, testId = null, open = false }) {
  const [shown, setShown] = React.useState(!!open);
  return (
    <details className="p2-advanced" data-p2-advanced={testId || ''} open={open || undefined} onToggle={(e) => { if (e.currentTarget.open) setShown(true); }}>
      <summary data-p2-advanced-toggle={testId || ''}>{label}</summary>
      {shown && <div className="p2-legacy">{typeof children === 'function' ? children() : children}</div>}
    </details>
  );
}

export function SiteSelect({ sites, value, onChange, testId = null }) {
  return (
    <select className="p2-select" value={value ?? ''} onChange={(e) => e.target.value && onChange(Number(e.target.value))} data-p2-site-select={testId || ''}>
      {value == null && <option value="">Chọn website</option>}
      {(sites || []).map((s) => <option key={s.site_id} value={s.site_id}>{s.domain}</option>)}
    </select>
  );
}
