// Multi-hooping: a design larger than the hoop is cut into parts that are sewn one after the other,
// moving the fabric between them. Every part:
//  - holds only the design inside its own tile (cut exactly at the split lines, with a hair of overlap
//    so no gap shows at the seam),
//  - starts with registration crosses in a separate first colour step, sitting on the split lines,
//    at exactly the same fabric positions in both neighbouring parts – the operator aligns the hoop
//    on the crosses sewn by the previous part,
//  - is re-centred on its own hoop centre (the offset is kept so the placement is known).
import { rasterizeRings, shapesFromMask } from './vector.js';
import { ringBounds, pushAll } from './geom.js';
import { compileDesign, designBounds } from './design.js';
import { limitStitchLength } from './stitch.js';

export const MARK_COLOR = '#ff2d55';
const SEAM = 0.35; // mm each part reaches over a split line, so the seam closes
const MARK_ARM = 3; // mm – crosses are 6 mm wide

/** Usable sewing field of a hoop (a round hoop holds the square inside it). */
// (2 mm are kept free for pull compensation / satin edges reaching past the outline)
export function usableField(hoop, margin = 5) {
  if (hoop.shape === 'round') { const s = (hoop.w - 2 * margin) / Math.SQRT2 - 2; return { w: s, h: s }; }
  return { w: hoop.w - 2 * margin - 2, h: hoop.h - 2 * margin - 2 };
}

// fewest tiles along one axis: edge tiles may be U - ov/2 wide, inner tiles U - ov
export function tilesNeeded(len, U, ov) {
  if (len <= U) return 1;
  if (U <= ov + 1) return Infinity;
  return Math.max(2, Math.ceil((len - ov) / (U - ov)));
}

/** Largest tile size that still fits the hoop, for a tile with `inner` sides shared with neighbours. */
const maxTile = (U, ov, innerSides) => U - (ov / 2) * innerSides;

/** Ink profile of the design along one axis (how much design lies on each line) – used to put cuts in gaps. */
function inkProfile(objects, b, axis, res) {
  const n = Math.max(1, Math.ceil((axis === 'x' ? b.w : b.h) / res) + 1);
  const prof = new Float32Array(n);
  for (const o of objects) {
    if (o.visible === false) continue;
    if (o.shapes) for (const s of o.shapes) {
      const sb = ringBounds(s.outer);
      const size = Math.max(sb.maxX - sb.minX, sb.maxY - sb.minY);
      if (size <= 0) continue;
      const r = Math.max(res, size / 400);
      const { mask, w, h, ox, oy } = rasterizeRings([s.outer, ...s.holes], r, 1, 'evenodd');
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (!mask[y * w + x]) continue;
        const v = axis === 'x' ? ox + (x + 0.5) * r - b.minX : oy + (y + 0.5) * r - b.minY;
        const k = Math.round(v / res);
        if (k >= 0 && k < n) prof[k] += r * r;
      }
    }
    if (o.points) for (const p of o.points) {
      const k = Math.round(((axis === 'x' ? p.x - b.minX : p.y - b.minY)) / res);
      if (k >= 0 && k < n) prof[k] += 0.3;
    }
  }
  return prof;
}

/**
 * Suggest split lines: the fewest parts, with every cut moved (within what the hoop allows) to where it
 * crosses the least design – between letters, in gaps of a drawing.
 */
export function suggestCuts(objects, hoop, overlap = 10, { smart = true } = {}) {
  const b = designBounds(objects);
  const U = usableField(hoop);
  const res = 0.5;
  const axisCuts = (len, start, Ua, axis) => {
    const n = tilesNeeded(len, Ua, overlap);
    if (!isFinite(n) || n <= 1) return [];
    // even spacing first
    let cuts = Array.from({ length: n - 1 }, (_, i) => start + (len * (i + 1)) / n);
    if (!smart) return cuts;
    const prof = inkProfile(objects, b, axis, res);
    // smooth the profile a little (a cut along a thin gap is better than across a thin line)
    const sm = new Float32Array(prof.length);
    for (let i = 0; i < prof.length; i++) { let s = 0; for (let k = -4; k <= 4; k++) s += prof[Math.min(prof.length - 1, Math.max(0, i + k))]; sm[i] = s; }
    for (let i = 0; i < cuts.length; i++) {
      const prev = i === 0 ? start : cuts[i - 1];
      const next = i === cuts.length - 1 ? start + len : cuts[i + 1];
      const leftMax = maxTile(Ua, overlap, i === 0 ? 1 : 2);
      const rightMax = maxTile(Ua, overlap, i === cuts.length - 1 ? 1 : 2);
      // the tile left of this cut and the one right of it must both still fit
      const lo = Math.max(prev + 10, next - rightMax);
      const hi = Math.min(next - 10, prev + leftMax);
      if (hi <= lo) continue;
      let best = cuts[i], bv = Infinity;
      for (let c = lo; c <= hi; c += res) {
        const k = Math.round((c - start) / res);
        // prefer gaps, then staying near the even position
        const v = (sm[k] || 0) + Math.abs(c - cuts[i]) * 0.02;
        if (v < bv) { bv = v; best = c; }
      }
      cuts[i] = best;
    }
    return cuts;
  };
  return {
    xs: axisCuts(b.w, b.minX, U.w, 'x'),
    ys: axisCuts(b.h, b.minY, U.h, 'y'),
    bounds: b,
  };
}

/** Tiles from split lines. */
export function tilesOf(b, xs, ys) {
  const X = [b.minX, ...xs.slice().sort((a, c) => a - c), b.maxX];
  const Y = [b.minY, ...ys.slice().sort((a, c) => a - c), b.maxY];
  const tiles = [];
  for (let r = 0; r < Y.length - 1; r++) for (let c = 0; c < X.length - 1; c++) {
    tiles.push({ col: c, row: r, x0: X[c], x1: X[c + 1], y0: Y[r], y1: Y[r + 1], left: c > 0, right: c < X.length - 2, top: r > 0, bottom: r < Y.length - 2 });
  }
  return { tiles, cols: X.length - 1, rows: Y.length - 1, X, Y };
}

/** Area each part needs on the hoop: its tile plus half the overlap on every shared side. */
export function partArea(t, overlap) {
  const h = overlap / 2;
  return { x0: t.x0 - (t.left ? h : 0), x1: t.x1 + (t.right ? h : 0), y0: t.y0 - (t.top ? h : 0), y1: t.y1 + (t.bottom ? h : 0) };
}

/** Registration crosses: on every shared split line, one or two per shared edge, shared by both parts. */
export function registrationMarks(grid, overlap) {
  const marks = [];
  const along = (a, b) => (b - a < 40 ? [(a + b) / 2] : [a + (b - a) * 0.25, a + (b - a) * 0.75]);
  for (const t of grid.tiles) {
    if (t.right) for (const y of along(t.y0, t.y1)) marks.push({ x: t.x1, y, tiles: [[t.col, t.row], [t.col + 1, t.row]] });
    if (t.bottom) for (const x of along(t.x0, t.x1)) marks.push({ x, y: t.y1, tiles: [[t.col, t.row], [t.col, t.row + 1]] });
  }
  void overlap;
  return marks;
}

function crossStitches(m) {
  const a = MARK_ARM, step = 1.5;
  const run = (p0, p1) => {
    const L = Math.hypot(p1.x - p0.x, p1.y - p0.y), n = Math.max(1, Math.round(L / step));
    return Array.from({ length: n + 1 }, (_, i) => ({ x: p0.x + ((p1.x - p0.x) * i) / n, y: p0.y + ((p1.y - p0.y) * i) / n }));
  };
  const L = { x: m.x - a, y: m.y }, R = { x: m.x + a, y: m.y }, T = { x: m.x, y: m.y - a }, B = { x: m.x, y: m.y + a }, C = { x: m.x, y: m.y };
  // horizontal there and back, then vertical there and back: a firm cross, one penetration exactly at the centre
  return [...run(L, R), ...run(R, C).slice(1), ...run(C, T).slice(1), ...run(T, B).slice(1), ...run(B, C).slice(1)];
}

// ---- clipping
function clipShape(s, rect) {
  const b = ringBounds(s.outer);
  if (b.maxX <= rect.x0 || b.minX >= rect.x1 || b.maxY <= rect.y0 || b.minY >= rect.y1) return [];
  if (b.minX >= rect.x0 && b.maxX <= rect.x1 && b.minY >= rect.y0 && b.maxY <= rect.y1) return [s];
  const size = Math.max(b.maxX - b.minX, b.maxY - b.minY);
  const res = Math.max(0.04, Math.min(0.1, size / 1200));
  const { mask, w, h, ox, oy } = rasterizeRings([s.outer, ...s.holes], res, 3, 'evenodd');
  let n = 0;
  for (let y = 0; y < h; y++) {
    const py = oy + (y + 0.5) * res;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      const px = ox + (x + 0.5) * res;
      if (px < rect.x0 || px > rect.x1 || py < rect.y0 || py > rect.y1) mask[i] = 0; else n++;
    }
  }
  if (n * res * res < 0.05) return [];
  // the pieces keep the width of the whole shape, so they are sewn with the same kind of stitch as
  // their neighbour on the other side of the cut (a wide fill does not turn into satin slivers)
  return shapesFromMask(mask, w, h, res, ox, oy, { smooth: 1, minAreaMm2: 0.05, simplify: 0.25 })
    .map((p) => ({ ...p, width: s.width != null ? Math.max(s.width, p.width || 0) : p.width }));
}

// pre-computed stitches (photo line shading, imported files): keep the stitches inside, tie off at the cut
function clipPoints(points, rect) {
  const inside = (p) => p.x >= rect.x0 && p.x <= rect.x1 && p.y >= rect.y0 && p.y <= rect.y1;
  const out = [];
  let run = [];
  const flush = () => {
    if (run.length >= 2) {
      const a = run[0], b = run[1];
      const z = run[run.length - 1], y = run[run.length - 2];
      const tie = (p, q) => { const L = Math.hypot(q.x - p.x, q.y - p.y) || 1, k = Math.min(0.5, L / 2) / L; const m = { x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k }; return [m, { x: p.x, y: p.y }, m, { x: p.x, y: p.y }]; };
      const startJump = out.length > 0;
      out.push({ x: a.x, y: a.y, j: startJump, t: startJump }, ...tie(a, b), ...run.slice(1).map((p) => ({ x: p.x, y: p.y, j: !!p.j, t: !!p.t })), ...tie(z, y));
    }
    run = [];
  };
  // where a stitch crosses the edge of the tile, the stitch is cut exactly at the edge (no gap at the seam)
  const cross = (a, b) => {
    let t0 = 0, t1 = 1;
    const dx = b.x - a.x, dy = b.y - a.y;
    for (const [pp, qq] of [[-dx, a.x - rect.x0], [dx, rect.x1 - a.x], [-dy, a.y - rect.y0], [dy, rect.y1 - a.y]]) {
      if (pp === 0) { if (qq < 0) return null; continue; }
      const r = qq / pp;
      if (pp < 0) { if (r > t1) return null; if (r > t0) t0 = r; } else { if (r < t0) return null; if (r < t1) t1 = r; }
    }
    return [{ x: a.x + dx * t0, y: a.y + dy * t0 }, { x: a.x + dx * t1, y: a.y + dy * t1 }];
  };
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const prev = i > 0 ? points[i - 1] : null;
    const pin = inside(p), prevIn = prev && inside(prev);
    if (pin) {
      if (p.j || !prev) { flush(); run = [p]; continue; }
      if (!prevIn) { flush(); const c = cross(prev, p); run = c ? [c[0], p] : [p]; continue; }
      run.push(p);
    } else {
      if (prevIn && !p.j) { const c = cross(prev, p); if (c) run.push(c[1]); }
      else if (prev && !p.j) { const c = cross(prev, p); if (c) { flush(); run = [c[0], c[1]]; } }
      flush();
    }
  }
  flush();
  return out;
}

/** The design's objects cut to one tile. */
export function clipObjects(objects, rect) {
  const out = [];
  for (const o of objects) {
    if (o.visible === false) continue;
    if (o.shapes) {
      const shapes = o.shapes.flatMap((s) => clipShape(s, rect));
      if (shapes.length) out.push({ ...o, shapes });
    } else if (o.points) {
      const points = clipPoints(o.points, rect);
      if (points.length >= 2) out.push({ ...o, points });
    }
  }
  return out;
}

/**
 * Split a design into hoopings.
 * opts: { hoop: {w,h,shape}, xs: [x cuts], ys: [y cuts], overlap (mm) }
 * Returns { parts: [{ index, col, row, tile, area, offset, blocks, bounds, size, fits, marks }], cols, rows, marks }
 */
export function splitDesign(objects, settings, { hoop, xs = [], ys = [], overlap = 10 } = {}) {
  const b = designBounds(objects);
  const grid = tilesOf(b, xs, ys);
  const marks = registrationMarks(grid, overlap);
  const U = usableField(hoop);
  const parts = [];
  for (const t of grid.tiles) {
    // reach a hair over shared split lines so the two halves close the seam
    const rect = { x0: t.x0 - (t.left ? SEAM : 0.01), x1: t.x1 + (t.right ? SEAM : 0.01), y0: t.y0 - (t.top ? SEAM : 0.01), y1: t.y1 + (t.bottom ? SEAM : 0.01) };
    const objs = clipObjects(objects, rect);
    if (!objs.length) continue;
    const comp = compileDesign(objs, settings);
    if (!comp.blocks.some((bl) => bl.points.length > 2)) continue;
    const myMarks = marks.filter((m) => m.tiles.some(([c, r]) => c === t.col && r === t.row));
    const area = partArea(t, overlap);
    const offset = { x: (area.x0 + area.x1) / 2, y: (area.y0 + area.y1) / 2 };
    const blocks = [];
    if (myMarks.length) {
      const pts = [];
      myMarks.forEach((m, i) => {
        const cr = crossStitches(m);
        cr[0] = { ...cr[0], j: i > 0, t: i > 0 };
        pushAll(pts, cr);
      });
      blocks.push({ color: MARK_COLOR, points: pts, name: 'סימני יישור – לרקום ראשון', marks: true, objectIds: [] });
    }
    pushAll(blocks, comp.blocks);
    // re-centre on this part's hoop
    for (const bl of blocks) bl.points = limitStitchLength(bl.points.map((p) => ({ ...p, x: p.x - offset.x, y: p.y - offset.y })), 7);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const bl of blocks) for (const p of bl.points) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
    // the real field (the 2 mm slack of usableField is for exactly this overshoot)
    const FW = U.w + 2, FH = U.h + 2;
    const fits = Math.max(Math.abs(minX), Math.abs(maxX)) <= FW / 2 + 0.01 && Math.max(Math.abs(minY), Math.abs(maxY)) <= FH / 2 + 0.01;
    parts.push({
      col: t.col, row: t.row, tile: { x0: t.x0, x1: t.x1, y0: t.y0, y1: t.y1 }, area, offset, blocks,
      bounds: { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY }, fits,
      marks: myMarks.map((m) => ({ x: m.x, y: m.y, local: { x: m.x - offset.x, y: m.y - offset.y } })),
    });
  }
  parts.forEach((p, i) => (p.index = i + 1));
  return { parts, cols: grid.cols, rows: grid.rows, marks, bounds: b, X: grid.X, Y: grid.Y };
}
