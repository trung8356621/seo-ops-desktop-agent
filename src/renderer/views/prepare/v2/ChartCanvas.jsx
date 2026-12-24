import React, { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Pan and zoom frame for an SVG drawing with a fixed size (box: { x, y, w, h }). Buttons, Ctrl + wheel and dragging;
 * the plain wheel keeps scrolling the page. Opens at `fit`, but never below `minStart`: a drawing wider than the frame
 * opens readable, at its left edge (`centered`: at its top, in the middle), instead of shrunk to unreadable names.
 */
const MIN = 0.08; const MAX = 4;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function ChartCanvas({ box, height = 600, minStart = 0.8, centered = false, resetKey = '', testId = null, children }) {
  const host = useRef(null);
  const [size, setSize] = useState({ w: 0, h: height });
  const [view, setView] = useState(null); // { k, x, y }: screen = drawing * k + (x, y)
  const drag = useRef(null);
  const moved = useRef(false);

  useEffect(() => {
    const el = host.current;
    if (!el) return undefined;
    const read = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const at = useCallback((k) => {
    const w = box.w * k; const h = box.h * k;
    return { k, x: (w <= size.w || centered ? (size.w - w) / 2 : 0) - box.x * k, y: (h <= size.h ? (size.h - h) / 2 : 0) - box.y * k };
  }, [box.x, box.y, box.w, box.h, size.w, size.h, centered]);
  const fitK = size.w ? clamp(Math.min(size.w / box.w, size.h / box.h), MIN, 1.6) : 1;
  const fit = useCallback(() => setView(at(fitK)), [at, fitK]);
  useEffect(() => { if (size.w) setView(at(Math.max(fitK, centered ? minStart : Math.min(minStart, size.h / box.h)))); }, [resetKey, size.w, size.h, box.w, box.h]); // eslint-disable-line react-hooks/exhaustive-deps

  const zoom = useCallback((factor, px, py) => setView((v) => {
    if (!v) return v;
    const k = clamp(v.k * factor, MIN, MAX);
    const cx = px ?? size.w / 2; const cy = py ?? size.h / 2;
    return { k, x: cx - ((cx - v.x) * k) / v.k, y: cy - ((cy - v.y) * k) / v.k };
  }), [size.w, size.h]);
  useEffect(() => {
    const el = host.current;
    if (!el) return undefined;
    // React attaches wheel listeners as passive; preventDefault needs a native one.
    const onWheel = (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoom]);

  const down = (e) => { if (e.button !== 0 || !view) return; drag.current = { x: e.clientX - view.x, y: e.clientY - view.y, sx: e.clientX, sy: e.clientY }; moved.current = false; };
  const move = (e) => {
    const d = drag.current;
    if (!d) return;
    if (!(e.buttons & 1)) { drag.current = null; return; }
    if (!moved.current && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 5) return;
    moved.current = true;
    setView((v) => ({ ...v, x: e.clientX - d.x, y: e.clientY - d.y }));
  };
  return (
    <div className="km-canvas" data-km-canvas={testId || ''}>
      <div className="km-zoom">
        <button type="button" onClick={() => zoom(1 / 1.25)} aria-label="Thu nhỏ" data-km-zoom="out">−</button>
        <span data-km-zoom-level={view ? Math.round(view.k * 100) : ''}>{view ? `${Math.round(view.k * 100)}%` : ''}</span>
        <button type="button" onClick={() => zoom(1.25)} aria-label="Phóng to" data-km-zoom="in">+</button>
        <button type="button" onClick={fit} data-km-zoom="fit">Vừa khung</button>
      </div>
      <div ref={host} className="km-frame" style={{ height }} onPointerDown={down} onPointerMove={move} onPointerUp={() => { drag.current = null; }} onPointerLeave={() => { drag.current = null; }}
        onClickCapture={(e) => { if (moved.current) { e.stopPropagation(); moved.current = false; } }}>
        {view && <svg width="100%" height="100%"><g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>{children}</g></svg>}
      </div>
    </div>
  );
}
