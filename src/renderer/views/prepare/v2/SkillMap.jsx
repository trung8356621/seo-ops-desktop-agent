import React, { useState } from 'react';
import { StrategyScopeRadar } from '../../MasterStrategyView';
import { Badge, Bar, Card, Stat, fmt } from './ui';
import { pct } from './model.mjs';

/**
 * Strategic Skill Map of one website, inside the Kho từ khóa screens (no tab of its own). Three things stay apart:
 *   Thực tế (Actual)          Catalog Topics that have an applied keyword, from the backend metrics
 *   Chiến lược (Strategic)    Skill Nodes chosen in the Master Strategy
 *   Chưa có dữ liệu           no number exists: never drawn or written as 0%
 * Apply and Verify are progress of the keyword work, not coverage, and are shown elsewhere.
 */
const STATE = {
  actual: null,
  unavailable: <Badge>Chưa có dữ liệu</Badge>,
  out_of_scope: <Badge>Ngoài chiến lược</Badge>,
};

export function nodeText(r) {
  if (r.state === 'actual') return `${fmt(r.numerator)}/${fmt(r.denominator)} chủ đề · ${pct(r.ratio)}%`;
  return r.state === 'out_of_scope' ? 'Ngoài chiến lược' : 'Chưa có dữ liệu';
}

export function SkillMapCard({ sum, strategy, metrics, onDetail = null }) {
  const [selected, setSelected] = useState(null);
  const body = (strategy && strategy.active && strategy.active.body) || null;
  const node = sum.nodes.find((r) => r.id === selected) || null;
  return (
    <Card title="Bản đồ kỹ năng chiến lược" testId="skill-map" link={onDetail ? { label: 'Xem độ phủ từng nhóm', onClick: onDetail, testId: 'skill-map-detail' } : null}>
      <div className="p2-stats p2-stats-3">
        <Stat label="Thực tế" value={sum.actual.ratio} display={sum.actual.ratio == null ? sum.actual.pendingLabel : `${fmt(sum.actual.numerator)}/${fmt(sum.actual.denominator)} chủ đề · ${pct(sum.actual.ratio)}%`} muted={sum.actual.ratio == null} bar={sum.actual.ratio != null ? <Bar value={sum.actual.numerator} total={sum.actual.denominator} tone="green" /> : null} testId="cov-actual" />
        <Stat label="Chiến lược" value={sum.strategic.chosen} display={sum.strategic.total ? `${fmt(sum.strategic.chosen)}/${fmt(sum.strategic.total)} nhóm kỹ năng` : 'Chưa có dữ liệu'} muted={!sum.strategic.total} testId="cov-strategic" />
        <Stat label="Chưa có dữ liệu" value={sum.unavailable} display={sum.unavailable == null ? 'Chưa đọc được' : `${fmt(sum.unavailable)} nhóm`} muted={!sum.unavailable} testId="cov-unavailable" />
      </div>
      {sum.actual.note && <div className="p2-note" data-p2-note="actual">{sum.actual.note}</div>}
      {body
        ? <StrategyScopeRadar body={body} metrics={metrics} catalogNodes={sum.nodes.map((r) => ({ id: r.id, name: r.name }))} confirmed bare selectedId={selected} onSelect={(a) => setSelected((cur) => (cur === a.id ? null : a.id))} />
        : <div className="p2-empty">Chưa có chiến lược đang dùng nên chưa vẽ được bản đồ.</div>}
      {node && (
        <div className="p2-note" data-p2-skill-node={node.id}>
          <b>{node.name}</b>: {nodeText(node)}{node.keywords != null ? ` · ${fmt(node.keywords)} từ khóa` : ''}
          {node.state === 'out_of_scope' ? '. Nhóm này không thuộc chiến lược của website nên không tính độ phủ.' : ''}
        </div>
      )}
    </Card>
  );
}

export function NodeRows({ sum }) {
  return (
    <div className="p2-stats">
      {sum.nodes.map((r) => (
        <Stat key={r.id} label={r.name} value={r.ratio} muted={r.state !== 'actual'} testId={`cov-${r.id}`}
          display={<>{STATE[r.state] || nodeText(r)}{r.keywords != null && <span className="p2-note"> · {fmt(r.keywords)} từ khóa</span>}</>}
          bar={r.state === 'actual' ? <Bar value={r.numerator} total={r.denominator || 1} tone="green" /> : null} />
      ))}
    </div>
  );
}
