import React from 'react';
import { branchCardLines } from './industryReportModel';

const BRANCHES = [
  { id: 'core', title: 'Core', blurb: 'Hiểu ngành nghề' },
  { id: 'discovery', title: 'Discovery', blurb: 'Khám phá nhu cầu' },
  { id: 'breakout', title: 'Breakout', blurb: 'Mở rộng Traffic' },
  { id: 'match', title: 'Match', blurb: 'Nhận diện ngữ nghĩa' },
];

const day = (iso) => (iso ? String(iso).slice(0, 10) : null);

function Metric({ id, label, value }) {
  return (
    <div className="metric" data-ind-metric={id}>
      <div className="metric-label">{label}</div>
      <div className="metric-value">{value ?? '—'}</div>
    </div>
  );
}

/** Topics and ideas per Skill Node — structure of the knowledge base only (no coverage claims). */
export function KnowledgeStructureChart({ nodes }) {
  const max = Math.max(1, ...nodes.map((n) => Math.max(n.topic_count || 0, n.idea_count || 0)));
  if (!nodes.length) return <div className="muted small">Skill Map chưa có Skill Node.</div>;
  const bar = (v, color) => (
    <div style={{ height: 8, borderRadius: 4, background: color, width: `${Math.max(2, ((v || 0) / max) * 100)}%` }} />
  );
  return (
    <div className="stack small" data-ind-structure-chart="1">
      <div className="row small muted" style={{ gap: 14 }}>
        <span><span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: 'var(--brand)', marginRight: 5 }} />Catalog Topic</span>
        <span><span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: '#a9b8f5', marginRight: 5 }} />Idea</span>
      </div>
      {nodes.map((n) => (
        <div key={n.id} data-ind-node={n.id} style={{ display: 'grid', gridTemplateColumns: 'minmax(160px, 34%) 1fr 64px', gap: 10, alignItems: 'center' }}>
          <span title={n.name} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n.name}</span>
          <div className="stack" style={{ gap: 3 }}>
            {bar(n.topic_count, 'var(--brand)')}
            {bar(n.idea_count, '#a9b8f5')}
          </div>
          <span className="muted">{n.topic_count || 0} · {n.idea_count || 0}</span>
        </div>
      ))}
    </div>
  );
}

function BranchCard({ id, title, blurb, branch, onOpen }) {
  const active = !!branch?.active_id;
  const lines = branchCardLines(id, branch?.stats);
  return (
    <div className="card stack small" data-ind-branch-card={id}>
      <div className="row between">
        <b>{title}</b>
        <span className={`pill ${active ? (branch?.stale ? 'pill-partial' : 'pill-ok') : 'pill-partial'}`}>
          {active ? (branch?.stale ? 'Cần cập nhật' : 'Active') : 'Chưa có'}
        </span>
      </div>
      <div className="muted">{blurb}</div>
      {lines.map((l) => <div key={l.label}>{l.label}: <b>{l.value}</b></div>)}
      {day(branch?.updated_at) && <div className="muted">Cập nhật {day(branch.updated_at)}</div>}
      <div><button type="button" className="link" data-act={`detail-${id}`} onClick={onOpen}>Xem chi tiết →</button></div>
    </div>
  );
}

/**
 * Report-first Industry overview, shown by default once the group's Industry Context is complete. It renders only
 * industry.summary (counts/statuses/directions); research detail is loaded when the Manager opens it.
 */
export function IndustryReport({
  summary, provider, dataLanguage, busy, runAction, reloadSites, onOpenDetail, onOpenManage, onGo,
}) {
  const sites = Array.isArray(summary?.sites) ? summary.sites : [];
  const catalog = summary?.skill_catalog || {};
  const nodes = Array.isArray(catalog.nodes) ? catalog.nodes : [];
  const branches = summary?.branches || {};

  const updated = Object.values(branches).map((b) => day(b && b.updated_at)).filter(Boolean).sort().pop() || day(catalog.activated_at);
  const pendingSites = sites.filter((s) => !s.step0_ready);

  // One scope line and one entry point; technical statistics (Skill Node / Topic / Idea counts) live in the details.
  return (
    <div className="stack" data-industry-report="1">
      <div className="row between wrap">
        <div>
          <h2 style={{ margin: 0 }}>{summary?.name || summary?.key}</h2>
          <div className="muted small" data-ind-scope="1">Kho kiến thức ngành dùng chung cho {sites.length} website trong cụm{updated ? ` · cập nhật ${updated}` : ''}{catalog.semantic_ready ? ' · đang dùng' : ' · chưa hoàn tất'}</div>
        </div>
        <button type="button" className="primary" onClick={onOpenManage} data-act="industry-manage">Xem kiến thức ngành</button>
      </div>
      {pendingSites.length > 0 && (
        <div className="prepare-restricted" data-ind-pending-sites={pendingSites.length}>
          {pendingSites.length} website chưa xác nhận dùng kiến thức này: {pendingSites.map((s) => s.domain || s.site_id).join(', ')}. <button type="button" className="link" onClick={() => onOpenDetail('done')}>Mở bước xác nhận</button>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 10 }} data-ind-branch-cards="1">
        {BRANCHES.map((b) => (
          <BranchCard key={b.id} {...b} branch={branches[b.id]} onOpen={() => onOpenDetail(b.id)} />
        ))}
      </div>

      <details className="card stack" data-ind-technical="1">
        <summary><b>Chi tiết kỹ thuật</b> <span className="muted small">bản đồ kỹ năng, số chủ đề và ý tưởng</span></summary>
        <div className="metrics" data-ind-metrics="1">
          <Metric id="sites" label="Website trong cụm" value={sites.length} />
          <Metric id="nodes" label="Nhóm kỹ năng (Skill Node)" value={catalog.node_count ?? nodes.length} />
          <Metric id="topics" label="Chủ đề (Catalog Topic)" value={catalog.topic_count} />
          <Metric id="ideas" label="Ý tưởng" value={catalog.idea_count} />
        </div>
        <div className="muted small">Số chủ đề và ý tưởng của từng nhóm kỹ năng trong bản đồ đang dùng{catalog.catalog_revision != null ? ` · bản ${catalog.catalog_revision}` : ''}{day(catalog.activated_at) ? ` · kích hoạt ${day(catalog.activated_at)}` : ''}.</div>
        <KnowledgeStructureChart nodes={nodes} />
        <div><button type="button" className="link" data-act="detail-catalog" onClick={() => onOpenDetail('done')}>Xem bản đồ kỹ năng →</button></div>
      </details>
    </div>
  );
}
