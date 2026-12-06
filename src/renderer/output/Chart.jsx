import React from 'react';
import { fmt, PALETTE } from './format';

/** Typed `chart` block -> SVG (bar, horizontal_bar, line, pie, donut, stacked_bar). Data only, no markup input. */
export function Chart({ block }) {
  const series = block.series || [];
  const points = series[0] ? series[0].data : [];
  const allNull = series.every((s) => s.data.every((d) => d.y === null));
  if (allNull) return <div className="chart-empty">Không có dữ liệu để vẽ biểu đồ.</div>;
  switch (block.chart) {
    case 'pie':
    case 'donut': return <Pie points={points} donut={block.chart === 'donut'} unit={block.unit} />;
    case 'line': return <Line series={series} unit={block.unit} />;
    case 'horizontal_bar': return <HBar points={points} unit={block.unit} />;
    case 'stacked_bar': return <Stacked series={series} unit={block.unit} />;
    default: return <Bars series={series} unit={block.unit} />;
  }
}

function Legend({ items }) {
  return (
    <div className="legend">
      {items.map((it, i) => <span key={i}><i style={{ background: it.color }} />{it.label}{it.value !== undefined ? ` · ${fmt(it.value)}` : ''}</span>)}
    </div>
  );
}

function Bars({ series, unit }) {
  const xs = series[0].data.map((d) => d.x);
  const max = Math.max(1, ...series.flatMap((s) => s.data.map((d) => d.y || 0)));
  const W = 560; const H = 220; const pad = 30; const bw = (W - pad * 2) / Math.max(1, xs.length);
  const inner = bw / series.length;
  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H + 40}`} role="img">
        {[0, 0.5, 1].map((t) => <g key={t}><line x1={pad} x2={W - pad} y1={H - t * (H - 20)} y2={H - t * (H - 20)} className="grid" /><text x={pad - 4} y={H - t * (H - 20) + 4} className="axis" textAnchor="end">{fmt(Math.round(max * t))}</text></g>)}
        {xs.map((x, i) => (
          <g key={x + i}>
            {series.map((s, si) => {
              const v = s.data[i] ? s.data[i].y : null;
              const h = v ? ((H - 20) * v) / max : 0;
              const xpos = pad + i * bw + si * inner + inner * 0.15;
              return (
                <g key={si}>
                  <rect x={xpos} y={H - h} width={inner * 0.7} height={h} rx="3" fill={PALETTE[si % PALETTE.length]}><title>{`${x}: ${fmt(v)}${unit ? ` ${unit}` : ''}`}</title></rect>
                  {series.length === 1 && <text x={xpos + inner * 0.35} y={H - h - 4} className="val" textAnchor="middle">{fmt(v)}</text>}
                </g>
              );
            })}
            <text x={pad + i * bw + bw / 2} y={H + 16} className="axis" textAnchor="middle">{String(x).slice(0, 14)}</text>
          </g>
        ))}
      </svg>
      {series.length > 1 && <Legend items={series.map((s, i) => ({ label: s.name, color: PALETTE[i % PALETTE.length] }))} />}
    </div>
  );
}

function HBar({ points, unit }) {
  const max = Math.max(1, ...points.map((p) => p.y || 0));
  return (
    <div className="hbars">
      {points.map((p, i) => (
        <div className="hbar" key={p.x + i} title={`${p.x}: ${fmt(p.y)}${unit ? ` ${unit}` : ''}`}>
          <span className="hbar-label">{p.x}</span>
          <span className="hbar-track"><span className="hbar-fill" style={{ width: `${((p.y || 0) / max) * 100}%`, background: PALETTE[i % PALETTE.length] }} /></span>
          <span className="hbar-val">{fmt(p.y)}</span>
        </div>
      ))}
    </div>
  );
}

function Pie({ points, donut }) {
  const total = points.reduce((a, p) => a + (p.y || 0), 0);
  if (!total) return <div className="chart-empty">Tổng bằng 0.</div>;
  let angle = -Math.PI / 2;
  const R = 80; const cx = 100; const cy = 100;
  const arcs = points.map((p, i) => {
    const frac = (p.y || 0) / total;
    const a0 = angle; const a1 = angle + frac * Math.PI * 2;
    angle = a1;
    if (frac >= 0.9999) return <circle key={i} cx={cx} cy={cy} r={R} fill={PALETTE[i % PALETTE.length]} />;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const d = `M ${cx} ${cy} L ${cx + R * Math.cos(a0)} ${cy + R * Math.sin(a0)} A ${R} ${R} 0 ${large} 1 ${cx + R * Math.cos(a1)} ${cy + R * Math.sin(a1)} Z`;
    return <path key={i} d={d} fill={PALETTE[i % PALETTE.length]}><title>{`${p.x}: ${fmt(p.y)} (${fmt(frac * 100, 'percent')})`}</title></path>;
  });
  return (
    <div className="chart pie">
      <svg viewBox="0 0 200 200" width="180" height="180" role="img">
        {arcs}
        {donut && <circle cx={cx} cy={cy} r={48} className="donut-hole" />}
        {donut && <text x={cx} y={cy + 5} textAnchor="middle" className="donut-total">{fmt(total)}</text>}
      </svg>
      <Legend items={points.map((p, i) => ({ label: `${p.x} (${fmt(((p.y || 0) / total) * 100, 'percent')})`, value: p.y, color: PALETTE[i % PALETTE.length] }))} />
    </div>
  );
}

function Line({ series }) {
  const xs = series[0].data.map((d) => d.x);
  const max = Math.max(1, ...series.flatMap((s) => s.data.map((d) => d.y || 0)));
  const W = 560; const H = 200; const pad = 30;
  const step = (W - pad * 2) / Math.max(1, xs.length - 1);
  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H + 30}`} role="img">
        <line x1={pad} x2={W - pad} y1={H} y2={H} className="grid" />
        {series.map((s, si) => (
          <polyline key={si} fill="none" stroke={PALETTE[si % PALETTE.length]} strokeWidth="2.5"
            points={s.data.map((d, i) => `${pad + i * step},${H - ((d.y || 0) / max) * (H - 20)}`).join(' ')} />
        ))}
        {xs.map((x, i) => <text key={i} x={pad + i * step} y={H + 18} className="axis" textAnchor="middle">{String(x).slice(0, 10)}</text>)}
      </svg>
      <Legend items={series.map((s, i) => ({ label: s.name, color: PALETTE[i % PALETTE.length] }))} />
    </div>
  );
}

function Stacked({ series }) {
  const xs = series[0].data.map((d) => d.x);
  const totals = xs.map((_, i) => series.reduce((a, s) => a + ((s.data[i] && s.data[i].y) || 0), 0));
  const max = Math.max(1, ...totals);
  return (
    <div className="chart">
      <div className="hbars">
        {xs.map((x, i) => (
          <div className="hbar" key={x + i}>
            <span className="hbar-label">{x}</span>
            <span className="hbar-track">
              {series.map((s, si) => <span key={si} className="hbar-fill stacked" title={`${s.name}: ${fmt(s.data[i] && s.data[i].y)}`} style={{ width: `${(((s.data[i] && s.data[i].y) || 0) / max) * 100}%`, background: PALETTE[si % PALETTE.length] }} />)}
            </span>
            <span className="hbar-val">{fmt(totals[i])}</span>
          </div>
        ))}
      </div>
      <Legend items={series.map((s, i) => ({ label: s.name, color: PALETTE[i % PALETTE.length] }))} />
    </div>
  );
}
