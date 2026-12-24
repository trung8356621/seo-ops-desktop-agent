import React, { useMemo, useState } from 'react';
import { nodeColor, shortLabel } from './chartUtils';

/**
 * SEO Skill Map radar.
 * - knowledge: radial structure map (colored nodes on rim) — no fake 100% coverage polygon.
 * - coverage: polygon from real metric values (Website Skill Map after Keyword Foundation).
 * Unavailable coverage is omitted — never drawn as 0%.
 */
export function RadarChart({
  axes = [],
  size = 280,
  mode = 'auto',
  onSelect,
  selectedId = null,
  legend = true,
  legendCards = true,
  outward = false, // names run away from the dots instead of being centred on their point
  coverageLegend = 'Actual Skill Map — Coverage thực (sau Keyword Foundation)',
}) {
  const [hover, setHover] = useState(null);

  const prepared = useMemo(() => (axes || []).map((a, i) => {
    const id = a?.id || `axis-${i}`;
    const fullName = a?.fullName || a?.label || id;
    const color = a?.color || nodeColor(id, i).fill;
    const colorSoft = a?.colorSoft || nodeColor(id, i).soft;
    const colorStroke = a?.colorStroke || nodeColor(id, i).stroke;
    return {
      ...a,
      id,
      fullName,
      shortLabel: a?.shortLabel || shortLabel(fullName),
      label: a?.label || fullName,
      color,
      colorSoft,
      colorStroke,
      value: a?.value != null && Number.isFinite(Number(a.value)) ? Number(a.value) : null,
    };
  }), [axes]);

  const withCoverage = useMemo(
    () => prepared.filter((a) => a.value != null),
    [prepared],
  );
  const series = prepared.length >= 3 ? prepared : [];
  const n = series.length;

  const resolvedMode = mode === 'auto'
    ? (withCoverage.length >= 3 ? 'coverage' : 'knowledge')
    : mode;
  const isKnowledge = resolvedMode === 'knowledge' || withCoverage.length < 3;

  // Fixed drawing box + padding for labels — SVG must not stretch with page width.
  const pad = 36;
  const vb = size + pad * 2;
  const cx = vb / 2;
  const cy = vb / 2;
  const r = size * 0.38;

  if (n < 3) {
    return (
      <div className="chart-frame" data-chart="radar-unavailable">
        <div className="muted small">Skill Map cần ≥ 3 node. Coverage unavailable không hiển thị như 0%.</div>
      </div>
    );
  }

  const angleOf = (i) => (-Math.PI / 2) + (i * 2 * Math.PI) / n;
  const point = (i, value) => {
    const angle = angleOf(i);
    const rr = r * Math.max(0, Math.min(1, Number(value)));
    return [cx + rr * Math.cos(angle), cy + rr * Math.sin(angle)];
  };

  const grid = [0.35, 0.65, 1].map((level) => {
    const pts = series.map((_, i) => point(i, level).join(',')).join(' ');
    return <polygon key={level} points={pts} className="radar-grid" />;
  });

  const spokes = series.map((a, i) => {
    const [x, y] = point(i, 1);
    return <line key={`s-${a.id}`} x1={cx} y1={cy} x2={x} y2={y} className="radar-spoke" />;
  });

  const coveragePoly = !isKnowledge && withCoverage.length >= 3
    ? series.map((a, i) => (a.value != null ? point(i, a.value).join(',') : null)).filter(Boolean).join(' ') // no number: skipped, not pulled to 0
    : null;

  const labels = series.map((a, i) => {
    const angle = angleOf(i);
    const lx = cx + (r + 22) * Math.cos(angle);
    const ly = cy + (r + 22) * Math.sin(angle);
    const active = selectedId != null && String(selectedId) === String(a.id);
    const dimmed = !!a.dimmed;
    return (
      <text
        key={`l-${a.id}`}
        x={lx}
        y={ly}
        textAnchor={!outward || Math.abs(Math.cos(angle)) < 0.2 ? 'middle' : Math.cos(angle) > 0 ? 'start' : 'end'}
        dominantBaseline="middle"
        className={`radar-label${active ? ' is-active' : ''}${dimmed ? ' is-dimmed' : ''}${a.inStrategy ? ' is-strategic' : ''}`}
        fill={a.colorStroke}
        opacity={dimmed ? 0.4 : 1}
        style={{ cursor: onSelect ? 'pointer' : 'default' }}
        onClick={() => onSelect && onSelect(a)}
        onMouseEnter={() => setHover(a)}
        onMouseLeave={() => setHover(null)}
      >
        {a.shortLabel}
      </text>
    );
  });

  const tip = hover || (selectedId != null ? series.find((a) => String(a.id) === String(selectedId)) : null);

  return (
    <div className="stack chart-frame" data-chart="radar" data-mode={isKnowledge ? 'knowledge' : 'coverage'}>
      <div className="radar-svg-wrap">
        <svg
          viewBox={`0 0 ${vb} ${vb}`}
          width={Math.min(vb, 340)}
          height={Math.min(vb, 340)}
          role="img"
          aria-label={isKnowledge ? 'Industry Skill Map — cấu trúc kiến thức' : 'Website Skill Map — Coverage'}
        >
          {grid}
          {spokes}
          {coveragePoly && (
            <polygon points={coveragePoly} className="radar-coverage" />
          )}
          {series.map((a, i) => {
            const rim = isKnowledge ? 0.92 : (a.value != null ? a.value : null);
            if (rim == null) return null;
            const [x, y] = point(i, rim);
            const active = selectedId != null && String(selectedId) === String(a.id);
            const dimmed = !!a.dimmed;
            const strategic = !!a.inStrategy;
            return (
              <circle
                key={`p-${a.id}`}
                cx={x}
                cy={y}
                r={active || strategic ? 7 : (dimmed ? 4 : 5.5)}
                fill={a.color}
                fillOpacity={dimmed ? 0.35 : 1}
                stroke={strategic ? a.colorStroke : '#fff'}
                strokeWidth={strategic || active ? 2 : 1.25}
                style={{ cursor: onSelect ? 'pointer' : 'default' }}
                onClick={() => onSelect && onSelect(a)}
                onMouseEnter={() => setHover(a)}
                onMouseLeave={() => setHover(null)}
              />
            );
          })}
          {labels}
        </svg>
      </div>

      {legend && (
        <div className="muted small row wrap gap radar-legend-meta">
          {isKnowledge
            ? <span>Industry Skill Map · Strategic nodes nổi bật · không vẽ Coverage giả</span>
            : <span>■ {coverageLegend}</span>}
          <span>Unavailable / chưa khảo sát ≠ 0%</span>
        </div>
      )}

      {legendCards && (
        <div className="radar-node-cards" role="list">
          {series.map((a) => {
            const active = selectedId != null && String(selectedId) === String(a.id);
            const dimmed = !!a.dimmed;
            return (
              <button
                key={a.id}
                type="button"
                role="listitem"
                className={`radar-node-card${active ? ' is-active' : ''}${a.inStrategy ? ' is-strategic' : ''}${dimmed ? ' is-dimmed' : ''}`}
                style={{ borderColor: a.colorStroke, background: active || a.inStrategy ? a.colorSoft : undefined }}
                onClick={() => onSelect && onSelect(a)}
                onMouseEnter={() => setHover(a)}
                onMouseLeave={() => setHover(null)}
                title={a.fullName}
              >
                <span className="radar-node-swatch" style={{ background: a.color, opacity: dimmed ? 0.4 : 1 }} />
                <span className="radar-node-card-text">
                  <span className="radar-node-card-name">{a.shortLabel}</span>
                  {a.value != null ? (
                    <span className="muted small">{Math.round(a.value * 100)}%</span>
                  ) : (
                    <span className="muted small">{a.inStrategy ? 'Strategic' : 'Industry'}</span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {tip && (
        <div className="banner ok small radar-tooltip">
          <b>{tip.fullName}</b>
          <span className="muted"> · id={tip.id}</span>
          {tip.value != null ? (
            <span>
              {' · '}
              {Math.round(Number(tip.value) * 100)}%
            </span>
          ) : (
            <span className="muted"> · chưa có Coverage website</span>
          )}
          {tip.numerator != null && tip.denominator != null && (
            <span className="muted"> · {tip.numerator}/{tip.denominator}</span>
          )}
          {tip.note ? <div className="muted">{tip.note}</div> : null}
        </div>
      )}
    </div>
  );
}
