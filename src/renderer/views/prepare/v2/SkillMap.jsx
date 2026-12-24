import React, { useState } from 'react';
import { RadarChart } from '../../industry/charts/RadarChart';
import { ActionPanel, Badge, Bar, Card, Stat, fmt } from './ui';
import { GAP_LABEL, expansionHint, pct } from './model.mjs';

/**
 * Skill Maps of one website, inside the Kho từ khóa screens: one map for the strategy, another for the applied keywords.
 * Three things stay apart:
 *   Thực tế (Actual)          Catalog Topics that have an applied keyword, from the backend metrics
 *   Chiến lược (Strategic)    Skill Nodes chosen in the Master Strategy
 *   No number                 says why (not surveyed, no keyword, missing input): never drawn or written as 0%
 * Apply and Verify are progress of the keyword work, not coverage, and are shown elsewhere.
 */
const stateBadge = (r) => (r.state === 'out_of_scope' ? <Badge>Ngoài chiến lược</Badge> : r.state === 'unavailable' ? <Badge tone={r.gap === 'no_keyword' ? 'warn' : ''}>{GAP_LABEL[r.gap]}</Badge> : null);

export function nodeText(r) {
  if (r.state === 'actual') return `${r.gap ? `${GAP_LABEL[r.gap]} · ` : ''}${fmt(r.numerator)}/${fmt(r.denominator)} chủ đề · ${pct(r.ratio)}%`;
  return r.state === 'out_of_scope' ? 'Ngoài chiến lược' : GAP_LABEL[r.gap];
}

/** Coverage near or at 100%: the way on is a wider strategy, through the existing "Mở rộng chủ đề" screen. */
export function ExpandHint({ ctx, sum, status, siteId }) {
  const h = expansionHint(sum, status);
  if (!h) return null;
  return <ActionPanel tone="warn" title={h.title} text={h.text} primary={{ label: h.label, onClick: () => ctx.go('master-strategy', 'expand', { siteId }), testId: 'skill-map-expand' }} testId="skill-map-expand" />;
}

export function SkillMapCard({ sum, strategy, onDetail = null }) {
  const known = sum.actual.ratio != null; // before Apply no node has a number, not even 0
  const [selected, setSelected] = useState(null);
  const body = (strategy && strategy.active && strategy.active.body) || null;
  const node = sum.nodes.find((r) => r.id === selected) || null;
  const axes = sum.nodes.slice().sort((a, b) => a.id.localeCompare(b.id)).map((r) => ({ id: r.id, label: r.name, fullName: r.name, shortLabel: r.name.length > 24 ? `${r.name.slice(0, 23).trim()}…` : r.name, inStrategy: r.state !== 'out_of_scope', dimmed: r.state === 'out_of_scope', value: known && r.state === 'actual' ? r.ratio : null }));
  const drawn = axes.filter((a) => a.value != null).length;
  const pick = (a) => setSelected((cur) => (cur === a.id ? null : a.id));
  return (
    <Card title="Skill Map" testId="skill-map" link={onDetail ? { label: 'Xem độ phủ từng nhóm', onClick: onDetail, testId: 'skill-map-detail' } : null}>
      <div className="p2-stats p2-stats-3">
        <Stat label="Thực tế" value={sum.actual.ratio} display={sum.actual.ratio == null ? sum.actual.pendingLabel : `${fmt(sum.actual.numerator)}/${fmt(sum.actual.denominator)} chủ đề · ${pct(sum.actual.ratio)}%`} muted={sum.actual.ratio == null} bar={sum.actual.ratio != null ? <Bar value={sum.actual.numerator} total={sum.actual.denominator} tone="green" /> : null} testId="cov-actual" />
        <Stat label="Chiến lược" value={sum.strategic.chosen} display={sum.strategic.total ? `${fmt(sum.strategic.chosen)}/${fmt(sum.strategic.total)} nhóm kỹ năng` : 'Chưa có nhóm kỹ năng'} muted={!sum.strategic.total} testId="cov-strategic" />
        <Stat label="Nhóm còn thiếu" value={sum.unavailable} display={sum.unavailable == null ? 'Chưa đọc được' : sum.gaps.length ? sum.gaps.map((g) => `${g.label}: ${fmt(g.count)}`).join(' · ') : 'Không có'} muted={!sum.gaps.length} testId="cov-unavailable" />
      </div>
      {sum.actual.note && <div className="p2-note" data-p2-note="actual">{sum.actual.note}</div>}
      <div className="km-radars">
        <div data-p2-radar="strategic">
          <h4>Strategic Skill Map</h4>
          <div className="p2-note">Nhóm website chọn phát triển. Nhóm mờ là ngoài chiến lược.</div>
          {body ? <RadarChart axes={axes.map((a) => ({ ...a, value: null }))} mode="knowledge" outward legend={false} legendCards={false} onSelect={pick} selectedId={selected} /> : <div className="p2-empty">Chưa có chiến lược đang dùng.</div>}
        </div>
        <div data-p2-radar="actual">
          <h4>Actual Skill Map</h4>
          <div className="p2-note">Phần chủ đề catalog đã có từ khóa áp dụng.</div>
          {drawn >= 3 ? <RadarChart axes={axes} mode="coverage" outward legend={false} legendCards={false} onSelect={pick} selectedId={selected} />
            : <div className="p2-empty">{sum.actual.ratio == null ? sum.actual.pendingLabel : 'Cần ít nhất 3 nhóm có số liệu để vẽ; xem số từng nhóm ở mục độ phủ.'}</div>}
        </div>
      </div>
      {node && (
        <div className="p2-note" data-p2-skill-node={node.id}>
          <b>{node.name}</b>: {nodeText(node)}{node.keywords != null ? ` · ${fmt(node.keywords)} từ khóa` : ''}
          {node.why ? `. ${node.why}` : ''}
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
          display={<>{stateBadge(r) || nodeText(r)}{r.why && r.state !== 'out_of_scope' && <span className="p2-note"> {r.why}</span>}{r.keywords != null && <span className="p2-note"> · {fmt(r.keywords)} từ khóa</span>}</>}
          bar={r.state === 'actual' ? <Bar value={r.numerator} total={r.denominator || 1} tone="green" /> : null} />
      ))}
    </div>
  );
}
