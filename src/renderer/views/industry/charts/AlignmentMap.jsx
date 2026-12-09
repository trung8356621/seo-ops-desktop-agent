import React, { useMemo, useState } from 'react';

const BANDS = [
  { id: 'core', label: 'Core', r: 0.28, fill: 'rgba(16,185,129,0.12)', stroke: 'rgba(16,185,129,0.45)' },
  { id: 'discovery', label: 'Discovery', r: 0.48, fill: 'rgba(59,130,246,0.10)', stroke: 'rgba(59,130,246,0.4)' },
  { id: 'breakout', label: 'Breakout', r: 0.68, fill: 'rgba(245,158,11,0.10)', stroke: 'rgba(245,158,11,0.4)' },
  { id: 'outside', label: 'Ngoài phạm vi', r: 0.88, fill: 'rgba(148,163,184,0.08)', stroke: 'rgba(148,163,184,0.35)' },
];

const BAND_RADIUS = { core: 0.18, discovery: 0.38, breakout: 0.58, outside: 0.78, unsurveyed: null };

/**
 * Industry Alignment Map — concentric rings. Breakout ≠ error.
 * Unsurveyed sites are listed, never placed with fake coordinates.
 */
export function AlignmentMap({ sites = [], size = 420, onSelect }) {
  const [hover, setHover] = useState(null);
  const cx = size / 2;
  const cy = size / 2;
  const maxR = size * 0.42;

  const { placed, pending } = useMemo(() => {
    const placed = [];
    const pending = [];
    (sites || []).forEach((s, i) => {
      const band = s.band || 'unsurveyed';
      if (!s.available || BAND_RADIUS[band] == null) {
        pending.push(s);
        return;
      }
      const angle = (i * 2 * Math.PI) / Math.max(1, sites.length) - Math.PI / 2;
      const rr = maxR * BAND_RADIUS[band];
      placed.push({
        ...s,
        x: cx + rr * Math.cos(angle),
        y: cy + rr * Math.sin(angle),
      });
    });
    return { placed, pending };
  }, [sites, cx, cy, maxR]);

  return (
    <div className="stack" data-chart="alignment-map">
      <svg width="100%" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="Industry Alignment Map">
        {[...BANDS].reverse().map((b) => (
          <circle
            key={b.id}
            cx={cx}
            cy={cy}
            r={maxR * b.r}
            fill={b.fill}
            stroke={b.stroke}
            strokeWidth="1.5"
          />
        ))}
        <text x={cx} y={cy - maxR * 0.05} textAnchor="middle" fontSize="11" fill="var(--muted)">Core</text>
        {placed.map((s) => (
          <g
            key={s.site_id}
            style={{ cursor: onSelect ? 'pointer' : 'default' }}
            onClick={() => onSelect && onSelect(s)}
            onMouseEnter={() => setHover(s)}
            onMouseLeave={() => setHover(null)}
          >
            {s.main ? (
              <polygon
                points={`${s.x},${s.y - 8} ${s.x + 7},${s.y + 6} ${s.x - 7},${s.y + 6}`}
                fill="var(--brand)"
                stroke="#fff"
                strokeWidth="1"
              />
            ) : (
              <circle cx={s.x} cy={s.y} r="6" fill="#334155" stroke="#fff" strokeWidth="1.5" />
            )}
            <text x={s.x} y={s.y + 18} textAnchor="middle" fontSize="10" fill="currentColor">
              {s.label || s.domain || `site:${s.site_id}`}
            </text>
          </g>
        ))}
      </svg>
      <div className="muted small row">
        <span>▲ Main Domain</span>
        <span>● Website thành viên</span>
        <span>Breakout ≠ lệch chiến lược</span>
      </div>
      {hover && (
        <div className={`banner ${hover.band === 'outside' ? 'warn' : 'ok'} small`}>
          <b>{hover.label || hover.domain}</b>
          {' · '}
          {hover.band === 'breakout' ? 'Breakout (hợp lệ nếu đúng Strategy)' : hover.band}
          {hover.note ? <div className="muted">{hover.note}</div> : null}
        </div>
      )}
      {pending.length > 0 && (
        <div className="card stack small" data-chart="alignment-pending">
          <b>Chưa khảo sát — không đặt vị trí giả</b>
          {pending.map((s) => (
            <div key={s.site_id} className="muted">
              {s.label || s.domain || `site:${s.site_id}`}
              {s.main ? ' — domain chính' : ''}
              {' · '}
              chưa có dữ liệu Step 2
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
