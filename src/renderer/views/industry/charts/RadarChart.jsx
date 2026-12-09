import React, { useMemo, useState } from 'react';

/**
 * Reusable SEO Skill Map radar (React + SVG). Dynamic axes from Skill Node Catalog.
 * Unavailable values are omitted — never rendered as 0%.
 */
export function RadarChart({
  axes = [],
  size = 320,
  onSelect,
  legend = true,
}) {
  const [hover, setHover] = useState(null);
  const scopeOnly = useMemo(
    () => (axes || []).filter((a) => a && a.label && a.value == null && a.scopeValue != null),
    [axes],
  );
  const usable = useMemo(
    () => (axes || []).filter((a) => a && a.label && a.value != null && Number.isFinite(Number(a.value))),
    [axes],
  );
  const series = usable.length >= 3 ? usable : (scopeOnly.length >= 3 ? scopeOnly.map((a) => ({ ...a, value: null, _scopeOnly: true })) : []);
  const n = series.length;
  const cx = size / 2;
  const cy = size / 2;
  const r = size * 0.36;
  const isScopeOnly = usable.length < 3 && scopeOnly.length >= 3;

  if (n < 3) {
    return (
      <div className="card skeleton" data-chart="radar-unavailable">
        Radar cần ≥ 3 node. Coverage unavailable không hiển thị như 0%.
      </div>
    );
  }

  const point = (i, value) => {
    const angle = (-Math.PI / 2) + (i * 2 * Math.PI) / n;
    const rr = r * Math.max(0, Math.min(1, Number(value)));
    return [cx + rr * Math.cos(angle), cy + rr * Math.sin(angle)];
  };

  const grid = [0.25, 0.5, 0.75, 1].map((level) => {
    const pts = series.map((_, i) => point(i, level).join(',')).join(' ');
    return <polygon key={level} points={pts} fill="none" stroke="var(--line2)" strokeWidth="1" opacity={0.7} />;
  });

  const spokes = series.map((a, i) => {
    const [x, y] = point(i, 1);
    return <line key={a.id || i} x1={cx} y1={cy} x2={x} y2={y} stroke="var(--line2)" strokeWidth="1" />;
  });

  const poly = !isScopeOnly
    ? series.map((a, i) => point(i, a.value).join(',')).join(' ')
    : null;
  const strategyPoly = series.some((a) => a.scopeValue != null)
    ? series.map((a, i) => point(i, a.scopeValue != null ? 1 : 0).join(',')).join(' ')
    : null;

  const labels = series.map((a, i) => {
    const angle = (-Math.PI / 2) + (i * 2 * Math.PI) / n;
    const lx = cx + (r + 22) * Math.cos(angle);
    const ly = cy + (r + 22) * Math.sin(angle);
    return (
      <text
        key={`l-${a.id || i}`}
        x={lx}
        y={ly}
        textAnchor="middle"
        dominantBaseline="middle"
        fontSize="11"
        fill="currentColor"
        style={{ cursor: onSelect ? 'pointer' : 'default' }}
        onClick={() => onSelect && onSelect(a)}
        onMouseEnter={() => setHover(a)}
        onMouseLeave={() => setHover(null)}
      >
        {a.label}
      </text>
    );
  });

  return (
    <div className="stack" data-chart="radar">
      <svg width="100%" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="SEO Skill Map">
        {grid}
        {spokes}
        {strategyPoly && (
          <polygon points={strategyPoly} fill="rgba(59,130,246,0.08)" stroke="rgba(59,130,246,0.45)" strokeWidth="1.5" strokeDasharray="4 3" />
        )}
        {poly && <polygon points={poly} fill="rgba(16,185,129,0.18)" stroke="rgb(16,185,129)" strokeWidth="2" />}
        {!isScopeOnly && series.map((a, i) => {
          const [x, y] = point(i, a.value);
          return (
            <circle
              key={`p-${a.id || i}`}
              cx={x}
              cy={y}
              r="4"
              fill="rgb(16,185,129)"
              style={{ cursor: onSelect ? 'pointer' : 'default' }}
              onClick={() => onSelect && onSelect(a)}
              onMouseEnter={() => setHover(a)}
              onMouseLeave={() => setHover(null)}
            />
          );
        })}
        {labels}
      </svg>
      {legend && (
        <div className="muted small row">
          {!isScopeOnly && <span>■ Coverage thực</span>}
          {strategyPoly && <span>□ Phạm vi chiến lược / Catalog</span>}
          <span>Unavailable = ẩn, không phải 0%</span>
        </div>
      )}
      {hover && (
        <div className="banner ok small">
          <b>{hover.label}</b>
          {hover.value != null ? (
            <>
              {' · '}
              {Math.round(Number(hover.value) * 100)}%
            </>
          ) : (
            <span className="muted"> · chưa có Coverage</span>
          )}
          {hover.numerator != null && hover.denominator != null && (
            <span className="muted"> · {hover.numerator}/{hover.denominator}</span>
          )}
          {hover.note ? <div className="muted">{hover.note}</div> : null}
        </div>
      )}
    </div>
  );
}
