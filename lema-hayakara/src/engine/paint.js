// Painting by marking: the user draws around an area (lasso) or paints over it (brush) and that
// part of the design – exactly the marked part, even half of a leaf – gets a new colour.
import { rasterizeRings, shapesFromMask } from './vector.js';
import { ringBounds } from './geom.js';

// Fill polygons (even-odd) onto an existing grid.
function fillOnGrid(rings, grid, mask) {
  const { w, h, ox, oy, res } = grid;
  const edges = [];
  for (const r of rings) for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length];
    const ay = (a.y - oy) / res, by = (b.y - oy) / res;
    if (ay === by) continue;
    const ax = (a.x - ox) / res, bx = (b.x - ox) / res;
    edges.push(ay < by ? [ax, ay, bx, by] : [bx, by, ax, ay]);
  }
  for (let y = 0; y < h; y++) {
    const yc = y + 0.5;
    const xs = [];
    for (const e of edges) if (e[1] <= yc && yc < e[3]) xs.push(e[0] + ((yc - e[1]) / (e[3] - e[1])) * (e[2] - e[0]));
    xs.sort((p, q) => p - q);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const x0 = Math.max(0, Math.ceil(xs[i] - 0.5)), x1 = Math.min(w - 1, Math.floor(xs[i + 1] - 0.5));
      for (let x = x0; x <= x1; x++) mask[y * w + x] = 1;
    }
  }
}

// A brush stroke: round dabs along the path.
function brushOnGrid(pts, radiusMm, grid, mask) {
  const { w, h, ox, oy, res } = grid;
  const r = radiusMm / res, r2 = r * r;
  const step = Math.max(0.5, r * 0.4);
  const dab = (cx, cy) => {
    const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(w - 1, Math.ceil(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(h - 1, Math.ceil(cy + r));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= r2) mask[y * w + x] = 1;
  };
  for (let i = 0; i < pts.length; i++) {
    const a = { x: (pts[i].x - ox) / res, y: (pts[i].y - oy) / res };
    if (i === 0) { dab(a.x, a.y); continue; }
    const b = { x: (pts[i - 1].x - ox) / res, y: (pts[i - 1].y - oy) / res };
    const L = Math.hypot(a.x - b.x, a.y - b.y);
    const n = Math.max(1, Math.ceil(L / step));
    for (let k = 1; k <= n; k++) dab(b.x + ((a.x - b.x) * k) / n, b.y + ((a.y - b.y) * k) / n);
  }
}

/**
 * Split shapes by a marked region.
 * region: { type: 'lasso', pts } | { type: 'brush', pts, radius }
 * Returns, for every object the mark touches: { id, inside: [shapeIndex], parts: [{ index, inside: [shapes], outside: [shapes] }] }
 * – `inside` lists shapes that are wholly inside (they simply change colour),
 * – `parts` lists shapes that are cut in two.
 */
export function paintSplit(objects, region) {
  const rb = (() => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of region.pts) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
    const pad = region.type === 'brush' ? region.radius : 0;
    return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
  })();
  const out = [];
  for (const o of objects) {
    if (!o.shapes || o.visible === false) continue;
    const res1 = { id: o.id, inside: [], parts: [] };
    o.shapes.forEach((s, index) => {
      const b = ringBounds(s.outer);
      if (b.maxX < rb.minX || b.minX > rb.maxX || b.maxY < rb.minY || b.minY > rb.maxY) return;
      const size = Math.max(b.maxX - b.minX, b.maxY - b.minY);
      const res = Math.max(0.04, Math.min(0.12, size / 900));
      const { mask, w, h, ox, oy } = rasterizeRings([s.outer, ...s.holes], res, 3, 'evenodd');
      const grid = { w, h, ox, oy, res };
      const mark = new Uint8Array(w * h);
      if (region.type === 'brush') brushOnGrid(region.pts, region.radius, grid, mark);
      else fillOnGrid([region.pts], grid, mark);
      let nIn = 0, nOut = 0;
      const inM = new Uint8Array(w * h), outM = new Uint8Array(w * h);
      for (let i = 0; i < w * h; i++) {
        if (!mask[i]) continue;
        if (mark[i]) { inM[i] = 1; nIn++; } else { outM[i] = 1; nOut++; }
      }
      const px = res * res;
      if (nIn * px < 0.15) return; // the mark only grazed it
      if (nOut * px < 0.15 || nOut < nIn * 0.01) { res1.inside.push(index); return; }
      const opts = { smooth: 1, minAreaMm2: 0.2, simplify: 0.3 };
      const inside = shapesFromMask(inM, w, h, res, ox, oy, opts);
      const outside = shapesFromMask(outM, w, h, res, ox, oy, opts);
      if (!inside.length) return;
      if (!outside.length) { res1.inside.push(index); return; }
      res1.parts.push({ index, inside, outside });
    });
    if (res1.inside.length || res1.parts.length) out.push(res1);
  }
  return out;
}
