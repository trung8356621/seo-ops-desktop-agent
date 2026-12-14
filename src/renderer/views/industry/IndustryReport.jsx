import React from 'react';
import { GroupDirections } from './GroupDirections';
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
function KnowledgeStructureChart({ nodes }) {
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
  const allReady = sites.length > 0 && sites.every((s) => s.step0_ready);

  return (
    <div className="stack" data-industry-report="1">
      <div className="row between">
        <div>
          <h2 style={{ margin: 0 }}>{summary?.name || summary?.key}</h2>
          <div className="muted small">Industry Context của nhóm website · dùng chung cho mọi website trong nhóm</div>
        </div>
        <div className="row">
          <button type="button" onClick={onOpenManage} data-act="industry-manage">Quản lý kiến thức ngành</button>
        </div>
      </div>

      <div className="metrics" data-ind-metrics="1">
        <Metric id="sites" label="Website trong nhóm" value={sites.length} />
        <Metric id="nodes" label="Skill Node" value={catalog.node_count ?? nodes.length} />
        <Metric id="topics" label="Catalog Topic" value={catalog.topic_count} />
        <Metric id="ideas" label="Idea" value={catalog.idea_count} />
      </div>

      <div className="card stack">
        <b>Cấu trúc kiến thức ngành</b>
        <div className="muted small">Số Catalog Topic và Idea của từng Skill Node trong Skill Map đang dùng.</div>
        <KnowledgeStructureChart nodes={nodes} />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 10 }} data-ind-branch-cards="1">
        {BRANCHES.map((b) => (
          <BranchCard key={b.id} {...b} branch={branches[b.id]} onOpen={() => onOpenDetail(b.id)} />
        ))}
        <div className="card stack small" data-ind-branch-card="catalog">
          <div className="row between">
            <b>Skill Catalog</b>
            <span className={`pill ${catalog.semantic_ready ? 'pill-ok' : 'pill-partial'}`}>{catalog.semantic_ready ? 'Đã xác nhận' : 'Chưa xác nhận'}</span>
          </div>
          <div className="muted">Skill Map ngành</div>
          <div>Skill Node: <b>{catalog.node_count ?? nodes.length}</b></div>
          <div>Catalog Topic: <b>{catalog.topic_count ?? 0}</b></div>
          {catalog.catalog_revision != null && <div className="muted">Revision {catalog.catalog_revision}{day(catalog.activated_at) ? ` · ${day(catalog.activated_at)}` : ''}</div>}
          <div><button type="button" className="link" data-act="detail-catalog" onClick={() => onOpenDetail('done')}>Xem chi tiết →</button></div>
        </div>
      </div>

      <div className="card stack" data-wiz-group-members="1">
        <GroupDirections
          industryKey={summary?.key}
          provider={provider}
          dataLanguage={dataLanguage}
          enabled={!!(summary?.key && catalog.semantic_ready)}
          busy={busy || !!summary?.directions_generating}
          runAction={runAction}
          initialSites={sites}
          loadSites={reloadSites}
        />
      </div>

      <div className="row">
        <button className="primary" disabled={!allReady} onClick={() => onGo('master-strategy')} data-act="go-master-strategy">Sang Master Strategy →</button>
        {!allReady && (
          <span className="muted small">
            Còn website chưa xác nhận Industry Context —{' '}
            <button type="button" className="link" onClick={() => onOpenDetail('done')}>mở bước xác nhận</button>
          </span>
        )}
      </div>
    </div>
  );
}
