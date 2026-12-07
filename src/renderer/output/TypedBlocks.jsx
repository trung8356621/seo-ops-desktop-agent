import React from 'react';
import { MarkdownView } from '../RichText';
import { Chart } from './Chart';
import { fmt } from './format';

/**
 * Output Renderer Registry: typed block -> React component. Shared by Dashboard, Reports, Agent conversation
 * and Plan preview. Validation already happened in the main process; unknown/invalid blocks render a safe
 * notice. No block can inject markup: every value is rendered as text.
 */

const STATUS_TEXT = { unavailable: 'Không khả dụng', not_synced: 'Chưa đồng bộ', partial: 'Một phần', error: 'Lỗi' };

function SourceTag({ source }) {
  if (!source) return null;
  const label = { binding: 'dữ liệu backend', product: 'SEO-OPS', agent: 'Agent', computed: 'tính toán' }[source.kind] || source.kind;
  return <span className={`src src-${source.kind}`} title={source.ref || ''}>{label}</span>;
}

function BlockFrame({ block, children, actions }) {
  return (
    <section className={`tb tb-${block.type}`}>
      {(block.title || block.source || actions) && (
        <header className="tb-head">
          <h4>{block.title || ''}</h4>
          <div className="tb-meta">{actions}{block.status && block.status !== 'ok' && <span className={`pill pill-${block.status}`}>{STATUS_TEXT[block.status] || block.status}</span>}<SourceTag source={block.source} /></div>
        </header>
      )}
      {children}
      {block.note && <div className="tb-note">{block.note}</div>}
    </section>
  );
}

function TextBlock({ block }) {
  if (block.style === 'heading') return <h3 className="tb-heading">{block.text}</h3>;
  const cls = `tb-text tone-${block.tone || 'normal'}`;
  if (block.style === 'markdown') return <div className={cls}><MarkdownView text={block.text} /></div>;
  return <div className={cls}>{block.title && <b>{block.title}</b>}<p>{block.text}</p></div>;
}

function MetricBlock({ block }) {
  return (
    <BlockFrame block={block}>
      <div className="metrics">
        {block.items.map((m, i) => (
          <div key={m.id || i} className={`metric ${m.status && m.status !== 'ok' ? `metric-${m.status}` : ''}`} title={m.note || (m.source && m.source.ref) || ''}>
            <div className="metric-label">{m.label}</div>
            <div className="metric-value">{m.status && m.status !== 'ok' && (m.value === null || m.value === undefined) ? <span className="na">{STATUS_TEXT[m.status] || '—'}</span> : fmt(m.value, m.format)}{m.unit && <small> {m.unit}</small>}</div>
            {m.note && <div className="metric-note">{m.note}</div>}
          </div>
        ))}
      </div>
    </BlockFrame>
  );
}

function TableBlock({ block }) {
  const rows = (block.rows || []).map((r) => (Array.isArray(r) ? r : block.columns.map((c) => r[c.key])));
  return (
    <BlockFrame block={block}>
      {rows.length === 0 ? <div className="empty">{block.status && block.status !== 'ok' ? 'Không có dữ liệu.' : 'Không có bản ghi.'}</div> : (
        <div className="table-wrap">
          <table className="dt">
            <thead><tr>{block.columns.map((c) => <th key={c.key}>{c.label}</th>)}</tr></thead>
            <tbody>{rows.map((r, ri) => <tr key={ri}>{block.columns.map((c, ci) => <td key={c.key} className={typeof r[ci] === 'number' ? 'num' : ''}>{fmt(r[ci], c.format)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
      {(block.total != null && block.total > rows.length) && <div className="tb-foot">Hiển thị {fmt(rows.length)} / {fmt(block.total)}{block.complete === false ? ' · danh sách chưa đầy đủ' : ''}</div>}
    </BlockFrame>
  );
}

function ChartBlock({ block }) {
  return <BlockFrame block={block}><Chart block={block} /></BlockFrame>;
}

function ComparisonBlock({ block }) {
  return (
    <BlockFrame block={block}>
      <table className="dt">
        <thead><tr><th /><th>{block.before_label || 'Trước'}</th><th>{block.after_label || 'Sau'}</th><th>Chênh lệch</th></tr></thead>
        <tbody>{block.items.map((it, i) => {
          const d = typeof it.before === 'number' && typeof it.after === 'number' ? it.after - it.before : null;
          return <tr key={i}><td>{it.label}</td><td className="num">{fmt(it.before, it.format)}</td><td className="num">{fmt(it.after, it.format)}</td><td className={`num ${d > 0 ? 'up' : d < 0 ? 'down' : ''}`}>{d === null ? '—' : `${d > 0 ? '+' : ''}${fmt(d, it.format)}`}</td></tr>;
        })}</tbody>
      </table>
    </BlockFrame>
  );
}

function TimelineBlock({ block }) {
  return (
    <BlockFrame block={block}>
      <ol className="timeline">{block.events.map((e, i) => <li key={i} className={`ev ev-${e.status || 'unknown'}`}><time>{fmt(e.at, 'date')}</time><b>{e.title}</b>{e.detail && <p>{e.detail}</p>}</li>)}</ol>
    </BlockFrame>
  );
}

function short(v) {
  if (v === undefined) return '';
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 160 ? `${s.slice(0, 160)}…` : s;
}

function DiffBlock({ block }) {
  return (
    <BlockFrame block={block}>
      {block.changes.length === 0 ? <div className="empty">Không có thay đổi.</div> : (
        <ul className="diff">{block.changes.map((c, i) => (
          <li key={i} className={`d-${c.op}`}><code>{c.op === 'add' ? '+' : c.op === 'remove' ? '−' : '~'}</code> <span className="d-path">{c.path}</span>
            {c.op !== 'add' && <span className="d-before">{short(c.before)}</span>}{c.op === 'change' && ' → '}{c.op !== 'remove' && <span className="d-after">{short(c.after)}</span>}
          </li>
        ))}</ul>
      )}
    </BlockFrame>
  );
}

function PlanBlock({ block, onOpenPlan }) {
  const p = block.plan;
  return (
    <BlockFrame block={{ ...block, title: block.title || `Plan: ${p.title}` }} actions={block.plan_ref && onOpenPlan ? <button className="link" onClick={() => onOpenPlan(block.plan_ref)}>Mở trong Plans →</button> : null}>
      <p className="plan-goal">{p.goal}</p>
      {block.plan_status && <div className="plan-status">Trạng thái: <span className={`pill pill-plan-${block.plan_status}`}>{block.plan_status}</span> · chưa thực thi</div>}
      <ol className="plan-steps">{p.steps.map((s) => (
        <li key={s.id}><b>{s.title}</b> <code>{s.module} · {s.operation}</code> → <code>{s.target.id}</code>{s.depends_on && s.depends_on.length ? <span className="muted"> · sau {s.depends_on.join(', ')}</span> : null}</li>
      ))}</ol>
    </BlockFrame>
  );
}

function PlanV2Block({ block, onOpenPlan }) {
  const groups = block.groups || [];
  const items = groups.reduce((n, g) => n + (g.items || 0), 0);
  return (
    <BlockFrame block={{ ...block, title: block.title || 'Plan V2' }} actions={block.plan_ref && onOpenPlan ? <button className="link" onClick={() => onOpenPlan(block.plan_ref)}>Mở trong Plans →</button> : null}>
      {block.summary && <p className="plan-goal">{block.summary}</p>}
      <div className="plan-status"><span className="pill pill-plan-approved">Plan V2</span> · {groups.length} nhóm · {items} bản ghi{block.merged ? ` · đã gộp lô ${block.batches}` : ''} · chờ Manager duyệt</div>
      <ol className="plan-steps">{groups.map((g) => (
        <li key={g.id}><b>{g.title}</b> <span className="muted">· {g.items} bản ghi{g.coverage ? ` · ${g.coverage}` : ''}{g.next ? ' · còn trang kế tiếp' : ''}</span></li>
      ))}</ol>
    </BlockFrame>
  );
}

function ReportBlock({ block, onOpenPlan }) {
  return (
    <section className="tb tb-report">
      {block.title && <h3 className="tb-heading">{block.title}</h3>}
      {block.summary && <p className="report-summary">{block.summary}</p>}
      {block.sections.map((s, i) => (
        <div key={i} className="report-section">
          {s.title && <h4 className="section-title">{s.title}</h4>}
          <TypedBlocks blocks={s.blocks} onOpenPlan={onOpenPlan} />
        </div>
      ))}
    </section>
  );
}

function Fallback({ block }) {
  return (
    <div className="tb tb-fallback">
      <b>{block.type === 'unsupported' ? `Loại output chưa hỗ trợ: ${block.original_type}` : `Output không hợp lệ${block.original_type ? ` (${block.original_type})` : ''}`}</b>
      <ul>{(block.issues || []).map((i, k) => <li key={k}>{i}</li>)}</ul>
      <div className="muted small">Desktop không hiển thị payload này để tránh lỗi; dữ liệu khác vẫn hiển thị bình thường.</div>
    </div>
  );
}

export const RENDERERS = Object.freeze({
  text: TextBlock,
  metric: MetricBlock,
  table: TableBlock,
  chart: ChartBlock,
  comparison: ComparisonBlock,
  report: ReportBlock,
  timeline: TimelineBlock,
  diff: DiffBlock,
  plan: PlanBlock,
  plan_v2: PlanV2Block,
  unsupported: Fallback,
  invalid: Fallback,
});

class Boundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  render() {
    if (this.state.error) return <Fallback block={{ type: 'invalid', original_type: this.props.type, issues: [`renderer error: ${String(this.state.error.message || this.state.error)}`] }} />;
    return this.props.children;
  }
}

export function TypedBlocks({ blocks, onOpenPlan, layout }) {
  return (
    <div className={`typed ${layout || ''}`}>
      {(blocks || []).map((b, i) => {
        const R = RENDERERS[b && b.type] || Fallback;
        const block = RENDERERS[b && b.type] ? b : { type: 'unsupported', original_type: b && b.type, issues: ['no renderer'] };
        return <Boundary key={i} type={block.type}><R block={block} onOpenPlan={onOpenPlan} /></Boundary>;
      })}
    </div>
  );
}
