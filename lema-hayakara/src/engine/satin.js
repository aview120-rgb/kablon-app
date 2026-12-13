import { pushAll } from './geom.js';
// Turning satin: stitches run across the stroke and follow its curve, like a
// professional digitizer does for lettering and narrow shapes.
// Method: rasterise the shape, thin it to a centre-line skeleton, walk every
// skeleton branch and, at small steps, cast rays perpendicular to the branch
// to find the two edges. Areas the satin columns miss (corners, junctions)
// are filled first with small tatami patches so the result has no gaps.
import { rasterizeRings, shapesFromMask } from './vector.js';
import { distanceTransform } from './raster.js';

// Zhang–Suen thinning (in place on a copy). Returns Uint8Array skeleton.
export function thin(mask, w, h) {
  const img = Uint8Array.from(mask);
  const del = [];
  let changed = true;
  const P = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : img[y * w + x]);
  for (let iter = 0; changed && iter < 200; iter++) {
    changed = false;
    for (let step = 0; step < 2; step++) {
      del.length = 0;
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          if (!img[y * w + x]) continue;
          const p2 = P(x, y - 1), p3 = P(x + 1, y - 1), p4 = P(x + 1, y), p5 = P(x + 1, y + 1);
          const p6 = P(x, y + 1), p7 = P(x - 1, y + 1), p8 = P(x - 1, y), p9 = P(x - 1, y - 1);
          const B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
          if (B < 2 || B > 6) continue;
          const seq = [p2, p3, p4, p5, p6, p7, p8, p9, p2];
          let A = 0;
          for (let i = 0; i < 8; i++) if (!seq[i] && seq[i + 1]) A++;
          if (A !== 1) continue;
          if (step === 0) { if (p2 * p4 * p6 !== 0 || p4 * p6 * p8 !== 0) continue; }
          else if (p2 * p4 * p8 !== 0 || p2 * p6 * p8 !== 0) continue;
          del.push(y * w + x);
        }
      }
      if (del.length) { changed = true; for (const i of del) img[i] = 0; }
    }
  }
  return img;
}

const N8 = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

// Split the skeleton into branches (pixel paths) between end/junction points.
// Node detection uses the crossing number so diagonal staircases are not junctions.
export function branches(skel, w, h) {
  const on = (x, y) => x >= 0 && y >= 0 && x < w && y < h && skel[y * w + x] === 1;
  const ring = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const cn = new Uint8Array(w * h);
  const pix = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!skel[y * w + x]) continue;
    let t = 0;
    for (let k = 0; k < 8; k++) {
      const [ax, ay] = ring[k], [bx, by] = ring[(k + 1) % 8];
      if (!on(x + ax, y + ay) && on(x + bx, y + by)) t++;
    }
    cn[y * w + x] = t;
    pix.push(y * w + x);
  }
  const isNode = (i) => cn[i] !== 2;
  const visited = new Uint8Array(w * h);
  const nbrs = (i) => {
    const x = i % w, y = (i - x) / w, four = [], diag = [];
    for (const [dx, dy] of ring) if (on(x + dx, y + dy)) (dx && dy ? diag : four).push((y + dy) * w + x + dx);
    return four.concat(diag);
  };
  const paths = [];
  const walk = (start, first) => {
    const path = [start, first];
    if (isNode(first)) return path;
    visited[first] = 1;
    let prev = start, cur = first;
    for (let guard = 0; guard < w * h; guard++) {
      const cand = nbrs(cur).filter((q) => q !== prev && q !== start || (q === start && path.length > 3));
      let next = cand.find((q) => isNode(q) && q !== prev && path.length > 2) ?? cand.find((q) => !isNode(q) && !visited[q]);
      if (next === undefined) next = cand.find((q) => isNode(q) && q !== prev);
      if (next === undefined) break;
      path.push(next);
      if (isNode(next)) break;
      visited[next] = 1;
      prev = cur; cur = next;
    }
    return path;
  };
  for (const s of pix) {
    if (!isNode(s)) continue;
    for (const n0 of nbrs(s)) {
      if (!isNode(n0) && visited[n0]) continue;
      if (isNode(n0)) continue; // adjacent node pixels belong to the same junction
      const path = walk(s, n0);
      if (path.length >= 3) paths.push({ px: path, startNode: cn[s], endNode: cn[path[path.length - 1]], closed: false });
    }
  }
  // pure loops (every pixel cn==2, e.g. the letter O)
  for (const s of pix) {
    if (visited[s] || isNode(s)) continue;
    visited[s] = 1;
    const path = [s];
    let prev = -1, cur = s;
    for (let guard = 0; guard < w * h; guard++) {
      const next = nbrs(cur).find((q) => q !== prev && !visited[q]);
      if (next === undefined) break;
      visited[next] = 1; path.push(next); prev = cur; cur = next;
    }
    if (path.length > 6) paths.push({ px: path, startNode: 2, endNode: 2, closed: true });
  }
  return paths;
}

// distance (in pixels) from each pixel to the nearest set pixel of `core`; the area outside the
// raster counts as far away (a plain distance transform would treat the border as a core pixel)
function distToCore(core, w, h, pad) {
  const W = w + 2 * pad, H = h + 2 * pad;
  const inv = new Uint8Array(W * H).fill(1);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (core[y * w + x]) inv[(y + pad) * W + x + pad] = 0;
  const d = distanceTransform(inv, W, H);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = d[(y + pad) * W + x + pad];
  return out;
}

function smoothPts(pts, rad, closed) {
  const n = pts.length;
  if (n < 3) return pts;
  const out = [];
  for (let i = 0; i < n; i++) {
    let sx = 0, sy = 0, c = 0;
    for (let k = -rad; k <= rad; k++) {
      let j = i + k;
      if (closed) j = ((j % n) + n) % n; else j = Math.max(0, Math.min(n - 1, j));
      sx += pts[j].x; sy += pts[j].y; c++;
    }
    out.push({ x: sx / c, y: sy / c });
  }
  return out;
}

function resample(pts, step, closed) {
  const src = closed ? pts.concat([pts[0]]) : pts;
  const out = [src[0]];
  let carry = 0;
  for (let i = 1; i < src.length; i++) {
    const a = src[i - 1], b = src[i];
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    if (!L) continue;
    let t = step - carry;
    while (t <= L) { out.push({ x: a.x + ((b.x - a.x) * t) / L, y: a.y + ((b.y - a.y) * t) / L }); t += step; }
    carry = L - (t - step);
  }
  if (!closed) {
    const l = src[src.length - 1], q = out[out.length - 1];
    if (Math.hypot(l.x - q.x, l.y - q.y) > step * 0.3) out.push(l);
  }
  return out;
}

/**
 * Turning satin for a narrow shape.
 * Returns { runs: [[pts]...], gaps: [shapes] } – gaps should be filled before the runs.
 */
export function satinShape(shape, o) {
  const width = shape.width || 3;
  const res = Math.max(0.035, Math.min(0.09, width / 26));
  // nonzero with holes wound against the outline: an outline that touches or overlaps itself (a ball at
  // the end of a curl, e.g. the top of a 3) stays filled instead of turning into a hole
  const sArea = (r) => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p.x * q.y - q.x * p.y; } return a; };
  const outerSign = Math.sign(sArea(shape.outer)) || 1;
  const rings = [shape.outer, ...shape.holes.map((hr) => (Math.sign(sArea(hr)) === outerSign ? hr.slice().reverse() : hr))];
  const { mask, w, h, ox, oy } = rasterizeRings(rings, res, 3, 'nonzero');
  let count = 0;
  for (let i = 0; i < mask.length; i++) count += mask[i];
  if (count < 12) return null;
  const dt = distanceTransform(mask, w, h);
  const inside = (x, y) => {
    const px = Math.floor((x - ox) / res), py = Math.floor((y - oy) / res);
    return px >= 0 && py >= 0 && px < w && py < h && mask[py * w + px] === 1;
  };
  const dtAt = (x, y) => {
    const px = Math.min(w - 1, Math.max(0, Math.floor((x - ox) / res))), py = Math.min(h - 1, Math.max(0, Math.floor((y - oy) / res)));
    return dt[py * w + px] * res;
  };
  let skel = thin(mask, w, h);
  let paths = branches(skel, w, h);
  // prune short spurs (branches ending in a tip shorter than the local half-width)
  for (let pass = 0; pass < 3; pass++) {
    let pruned = false;
    const keep = [];
    for (const p of paths) {
      const tip = p.startNode <= 1 || p.endNode <= 1;
      const junction = p.startNode >= 3 || p.endNode >= 3;
      if (tip && junction) {
        const j = p.startNode >= 3 ? p.px[0] : p.px[p.px.length - 1];
        const jd = dt[j];
        if (p.px.length < jd * 1.25) { pruned = true; continue; }
      }
      keep.push(p);
    }
    if (!pruned) break;
    skel = new Uint8Array(w * h);
    for (const p of keep) for (const i of p.px) skel[i] = 1;
    paths = branches(skel, w, h);
  }
  const toMm = (i) => ({ x: ox + ((i % w) + 0.5) * res, y: oy + (Math.floor(i / w) + 0.5) * res });
  const step = Math.max(0.12, (o.satinSpacing || 0.4) / 2);
  const pc = o.pullComp ?? 0.2;
  const cov = new Uint8Array(w * h);
  const runs = [];
  const underlays = [];
  const cols = [];
  const fillQuad = (a, b, c, d) => {
    // rasterise convex quad a-b-c-d onto coverage grid
    const q = [a, b, c, d].map((p) => ({ x: (p.x - ox) / res, y: (p.y - oy) / res }));
    const minY = Math.max(0, Math.floor(Math.min(...q.map((p) => p.y)))), maxY = Math.min(h - 1, Math.ceil(Math.max(...q.map((p) => p.y))));
    for (let y = minY; y <= maxY; y++) {
      const yc = y + 0.5;
      const xs = [];
      for (let i = 0; i < 4; i++) {
        const p = q[i], r = q[(i + 1) % 4];
        if ((p.y <= yc && r.y > yc) || (r.y <= yc && p.y > yc)) xs.push(p.x + ((yc - p.y) / (r.y - p.y)) * (r.x - p.x));
      }
      if (xs.length < 2) continue;
      const x0 = Math.max(0, Math.floor(Math.min(...xs) - 0.5)), x1 = Math.min(w - 1, Math.ceil(Math.max(...xs) + 0.5));
      for (let x = x0; x <= x1; x++) cov[y * w + x] = 1;
    }
  };
  for (const p of paths) {
    if (p.px.length < 2 && !p.closed) continue;
    let pts = p.px.map(toMm);
    pts = smoothPts(pts, Math.max(2, Math.round((width * 0.45) / res)), p.closed);
    pts = smoothPts(pts, Math.max(2, Math.round((width * 0.3) / res)), p.closed);
    pts = resample(pts, step, p.closed);
    if (pts.length < 2) continue;
    // extend open ends along the tangent so stroke tips are covered
    if (!p.closed) {
      const ext = (endIdx, prevIdx, corner) => {
        const e = pts[endIdx], q = pts[prevIdx];
        let dx = e.x - q.x, dy = e.y - q.y;
        const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
        const add = [];
        const maxExt = Math.max(0.3, dtAt(e.x, e.y) * 1.6);
        for (let t = step; t <= maxExt; t += step) {
          const x = e.x + dx * t, y = e.y + dy * t;
          if (!inside(x, y)) break;
          add.push({ x, y });
        }
        return add;
      };
      const k = Math.min(pts.length - 1, Math.max(4, Math.round((width * 0.6) / step)));
      const head = ext(0, k).reverse();
      const tail = ext(pts.length - 1, pts.length - 1 - k);
      pts = head.concat(pts, tail);
    }
    const n = pts.length;
    const left = [], right = [];
    for (let i = 0; i < n; i++) {
      const K = Math.max(3, Math.round((width * 0.55) / step));
      const a = pts[p.closed ? (((i - K) % n) + n) % n : Math.max(0, i - K)];
      const b = pts[p.closed ? (i + K) % n : Math.min(n - 1, i + K)];
      let tx = b.x - a.x, ty = b.y - a.y;
      const L = Math.hypot(tx, ty) || 1; tx /= L; ty /= L;
      const nx = -ty, ny = tx;
      const c = pts[i];
      const maxRay = Math.max(0.45, dtAt(c.x, c.y) * 1.35);
      const march = (sx) => {
        let t = 0;
        const st = res * 0.5;
        while (t < maxRay && inside(c.x + nx * sx * (t + st), c.y + ny * sx * (t + st))) t += st;
        return t;
      };
      const tl = march(1), tr = march(-1);
      left.push({ x: c.x + nx * (tl + pc), y: c.y + ny * (tl + pc), d: tl });
      right.push({ x: c.x - nx * (tr + pc), y: c.y - ny * (tr + pc), d: tr });
    }
    cols.push({ p, pts, left, right });
  }
  // typical stroke width of this shape; much wider spots (serif balls, blobs,
  // sharp corners) get a regular fill instead of a fan of satin stitches
  const widths = [];
  for (const c of cols) for (let i = 0; i < c.left.length; i++) widths.push(c.left[i].d + c.right[i].d);
  widths.sort((a, b) => a - b);
  const med = widths.length ? widths[Math.floor(widths.length / 2)] : width;
  const maxW = Math.min(Math.max(med * 2.3, med + 2), (o.satinMax || 7.5) * 1.15);
  const dirs = [];
  for (const { pts, left, right } of cols) {
    const n = pts.length;
    for (let i = 0; i < n; i += 3) dirs.push({ x: pts[i].x, y: pts[i].y, ang: Math.atan2(left[i].y - right[i].y, left[i].x - right[i].x) });
    let zig = [];
    const flush = () => { if (zig.length >= 4) runs.push(zig.map(({ x, y }) => ({ x, y }))); zig = []; };
    let prevOk = false;
    for (let i = 0; i < n; i++) {
      const wd = left[i].d + right[i].d;
      // a sharp change of ray direction between neighbours makes a fan – skip those too
      let turn = false;
      if (i > 0) {
        const ax = left[i].x - right[i].x, ay = left[i].y - right[i].y, bx = left[i - 1].x - right[i - 1].x, by = left[i - 1].y - right[i - 1].y;
        const cosA = (ax * bx + ay * by) / ((Math.hypot(ax, ay) * Math.hypot(bx, by)) || 1);
        turn = cosA < 0.5;
      }
      if (wd < 0.15 || wd > maxW || turn) { prevOk = false; flush(); continue; }
      zig.push(i % 2 === 0 ? left[i] : right[i]);
      if (prevOk) fillQuad(left[i - 1], right[i - 1], right[i], left[i]);
      prevOk = true;
    }
    flush();
    if (o.underlay !== false && width > 1.2 && n > 4) underlays.push(resample(pts, 2, false));
  }
  if (false) {
    const zig = [];
  }
  if (!runs.length) return null;
  // gaps: mask pixels not covered by any column
  const gapMask = new Uint8Array(w * h);
  let gapCount = 0;
  for (let i = 0; i < w * h; i++) if (mask[i] && !cov[i]) { gapMask[i] = 1; gapCount++; }
  let gaps = [];
  // morphological opening: drop thin slivers along column edges, keep real blobs
  if (gapCount) {
    const gdt = distanceTransform(gapMask, w, h);
    const r = Math.max(1.5, 0.3 / res);
    const core = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) core[i] = gdt[i] >= r ? 1 : 0;
    // grow the cores back (dilate by r + a little overlap into the columns)
    const odt = distToCore(core, w, h, Math.ceil(r + 3));
    gapCount = 0;
    for (let i = 0; i < w * h; i++) { gapMask[i] = mask[i] && odt[i] <= r + 1.5 / 1 ? 1 : 0; gapCount += gapMask[i]; }
  }
  if (gapCount * res * res > 0.15) {
    gaps = shapesFromMask(gapMask, w, h, res, ox, oy, { smooth: 1, minAreaMm2: 0.9, simplify: 0.5 });
  }
  return { runs, underlays, gaps, dirs };
}

/** Centre lines of a thin shape (for sewing hairline strokes as one bean-stitch line). */
export function centerlines(shape) {
  const width = shape.width || 0.8;
  const res = Math.max(0.03, Math.min(0.06, width / 10));
  const { mask, w, h, ox, oy } = rasterizeRings([shape.outer, ...shape.holes], res, 3, 'evenodd');
  let count = 0;
  for (let i = 0; i < mask.length; i++) count += mask[i];
  if (count < 4) return [];
  const skel = thin(mask, w, h);
  const paths = branches(skel, w, h);
  const toMm = (i) => ({ x: ox + ((i % w) + 0.5) * res, y: oy + (Math.floor(i / w) + 0.5) * res });
  const out = [];
  for (const p of paths) {
    if (p.px.length < 3) continue;
    let pts = p.px.map(toMm);
    pts = smoothPts(pts, Math.max(1, Math.round(0.2 / res)), p.closed);
    pts = resample(pts, 1.4, p.closed);
    if (p.closed && pts.length > 2) pts.push({ ...pts[0] });
    if (pts.length >= 2) out.push(pts);
  }
  return out;
}

/**
 * Continuous satin along the letter ("עמודה רציפה").
 * Every stroke of the shape is sewn as ONE satin column from one end to the other, turning with the
 * letter (a ר is one band from its top end round the corner to its foot) – no part is sewn, left and
 * patched later. Strokes are joined through junctions where they continue straight on; the stitch
 * spacing is kept even on the outer edge of curves, and inner-curve stitches are shortened instead
 * of piling up.
 * Returns { runs, underlays, gaps, dirs } like satinShape.
 */
export function columnShape(shape, o) {
  const width = shape.width || 3;
  const res = Math.max(0.035, Math.min(0.09, width / 26));
  // nonzero with holes wound against the outline: an outline that touches or overlaps itself (a ball at
  // the end of a curl, e.g. the top of a 3) stays filled instead of turning into a hole
  const sArea = (r) => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p.x * q.y - q.x * p.y; } return a; };
  const outerSign = Math.sign(sArea(shape.outer)) || 1;
  const rings = [shape.outer, ...shape.holes.map((hr) => (Math.sign(sArea(hr)) === outerSign ? hr.slice().reverse() : hr))];
  const { mask, w, h, ox, oy } = rasterizeRings(rings, res, 3, 'nonzero');
  let count = 0;
  for (let i = 0; i < mask.length; i++) count += mask[i];
  if (count < 12) return null;
  const dt = distanceTransform(mask, w, h);
  const inside = (x, y) => {
    const px = Math.floor((x - ox) / res), py = Math.floor((y - oy) / res);
    return px >= 0 && py >= 0 && px < w && py < h && mask[py * w + px] === 1;
  };
  const dtAt = (x, y) => {
    const px = Math.min(w - 1, Math.max(0, Math.floor((x - ox) / res))), py = Math.min(h - 1, Math.max(0, Math.floor((y - oy) / res)));
    return dt[py * w + px] * res;
  };
  // ---- skeleton, short spurs pruned
  let skel = thin(mask, w, h);
  let paths = branches(skel, w, h);
  for (let pass = 0; pass < 4; pass++) {
    let pruned = false;
    const keep = [];
    for (const p of paths) {
      const tip = p.startNode <= 1 || p.endNode <= 1;
      const junction = p.startNode >= 3 || p.endNode >= 3;
      if (tip && junction) {
        const j = p.startNode >= 3 ? p.px[0] : p.px[p.px.length - 1];
        if (p.px.length < dt[j] * 1.35) { pruned = true; continue; }
      }
      keep.push(p);
    }
    if (!pruned) break;
    skel = new Uint8Array(w * h);
    for (const p of keep) for (const i of p.px) skel[i] = 1;
    paths = branches(skel, w, h);
  }
  const P = (i) => ({ x: i % w, y: Math.floor(i / w) });
  // ---- join branches into long strokes: at a junction the two branches that continue most
  // straight into each other become one stroke
  const open = paths.filter((p) => !p.closed && p.px.length >= 2);
  const ends = []; // { pi, end: 0|1, at, dir }
  open.forEach((p, pi) => {
    const n = p.px.length;
    const k = Math.min(n - 1, Math.max(3, Math.round((width * 0.8) / res)));
    for (const end of [0, 1]) {
      const node = end === 0 ? p.startNode : p.endNode;
      if (node < 3) continue;
      const a = P(p.px[end === 0 ? 0 : n - 1]), b = P(p.px[end === 0 ? k : n - 1 - k]);
      const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      ends.push({ pi, end, at: a, dir: { x: (b.x - a.x) / L, y: (b.y - a.y) / L } });
    }
  });
  const partner = new Map(); // key "pi:end" -> { pi, end }
  const used = new Set();
  const pairs = [];
  for (let i = 0; i < ends.length; i++) for (let j = i + 1; j < ends.length; j++) {
    const A = ends[i], B = ends[j];
    if (A.pi === B.pi) continue;
    if (Math.hypot(A.at.x - B.at.x, A.at.y - B.at.y) > Math.max(4, (width * 0.6) / res)) continue; // same junction
    const dot = A.dir.x * B.dir.x + A.dir.y * B.dir.y;
    if (dot < -0.4) pairs.push({ i, j, dot });
  }
  pairs.sort((a, b) => a.dot - b.dot);
  for (const { i, j } of pairs) {
    if (used.has(i) || used.has(j)) continue;
    used.add(i); used.add(j);
    partner.set(ends[i].pi + ':' + ends[i].end, { pi: ends[j].pi, end: ends[j].end });
    partner.set(ends[j].pi + ':' + ends[j].end, { pi: ends[i].pi, end: ends[i].end });
  }
  const chains = [];
  const seen = new Set();
  const isTip = (pi, end) => (end === 0 ? open[pi].startNode : open[pi].endNode) <= 1;
  const walkFrom = (pi, startEnd) => {
    const seq = [];
    let cur = pi, from = startEnd;
    let closed = false;
    const startTip = isTip(pi, startEnd);
    let endTip = false, endPx = -1;
    for (let guard = 0; guard < open.length + 1; guard++) {
      seen.add(cur);
      const px = open[cur].px;
      pushAll(seq, (from === 0 ? px : px.slice().reverse()));
      const outEnd = from === 0 ? 1 : 0;
      const nx = partner.get(cur + ':' + outEnd);
      if (!nx) { endTip = isTip(cur, outEnd); break; }
      if (seen.has(nx.pi)) { closed = nx.pi === pi; break; }
      cur = nx.pi; from = nx.end;
    }
    return { px: seq, closed, startTip, endTip };
  };
  // start at stroke ends that are free (tips or unpaired), then whatever is left are loops
  open.forEach((p, pi) => {
    if (seen.has(pi)) return;
    for (const end of [0, 1]) if (!seen.has(pi) && !partner.has(pi + ':' + end)) chains.push(walkFrom(pi, end));
  });
  open.forEach((p, pi) => { if (!seen.has(pi)) chains.push(walkFrom(pi, 0)); });
  for (const p of paths) if (p.closed) chains.push({ px: p.px, closed: true, startTip: false, endTip: false });

  const toMm = (i) => ({ x: ox + ((i % w) + 0.5) * res, y: oy + (Math.floor(i / w) + 0.5) * res });
  const sp = Math.max(0.12, (o.satinSpacing || 0.4) / 2); // distance between crossings on the outer edge
  // continuous mode reaches into wide heads, where the stitches fan out: sample the centre line finer
  // so the fan stays dense on its outer edge
  const fine = Math.min(0.05, sp / 3);
  const pc = o.pullComp ?? 0.2;
  const satinMax = o.satinMax || 7.5;
  const cov = new Uint8Array(w * h);
  const fillQuad = (a, b, c, d) => {
    const q = [a, b, c, d].map((p) => ({ x: (p.x - ox) / res, y: (p.y - oy) / res }));
    const minY = Math.max(0, Math.floor(Math.min(...q.map((p) => p.y)))), maxY = Math.min(h - 1, Math.ceil(Math.max(...q.map((p) => p.y))));
    for (let y = minY; y <= maxY; y++) {
      const yc = y + 0.5;
      const xs = [];
      for (let i = 0; i < 4; i++) {
        const p = q[i], r = q[(i + 1) % 4];
        if ((p.y <= yc && r.y > yc) || (r.y <= yc && p.y > yc)) xs.push(p.x + ((yc - p.y) / (r.y - p.y)) * (r.x - p.x));
      }
      if (xs.length < 2) continue;
      const x0 = Math.max(0, Math.floor(Math.min(...xs) - 0.5)), x1 = Math.min(w - 1, Math.ceil(Math.max(...xs) + 0.5));
      for (let x = x0; x <= x1; x++) cov[y * w + x] = 1;
    }
  };
  const paintZig = (zig) => {
      const rr = Math.max(1, (sp * 1.3) / res), r2 = rr * rr, R0 = Math.ceil(rr);
      for (let q = 1; q < zig.length; q++) {
        const a = zig[q - 1], b = zig[q];
        const ax = (a.x - ox) / res, ay = (a.y - oy) / res, bx = (b.x - ox) / res, by = (b.y - oy) / res;
        const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / Math.max(0.5, rr * 0.7)));
        for (let t = 0; t <= steps; t++) {
          const cx = ax + ((bx - ax) * t) / steps, cy = ay + ((by - ay) * t) / steps;
          const x0 = Math.round(cx), y0 = Math.round(cy);
          for (let dy = -R0; dy <= R0; dy++) for (let dx = -R0; dx <= R0; dx++) {
            const X = x0 + dx, Y = y0 + dy;
            if (X >= 0 && Y >= 0 && X < w && Y < h && (X - cx) ** 2 + (Y - cy) ** 2 <= r2) cov[Y * w + X] = 1;
          }
        }
      }
    };
  // sharp corners of the outline (turning more than ~65° within half a millimetre)
  const sharpPts = [];
  if (o.continuous) {
    for (const ring of [shape.outer, ...shape.holes]) {
      const rs = resample(ring, 0.08, true), m = rs.length, s = 4;
      if (m < 2 * s + 2) continue;
      for (let i = 0; i < m; i++) {
        const a = rs[(i - s + m) % m], c = rs[i], b = rs[(i + s) % m];
        const d1x = c.x - a.x, d1y = c.y - a.y, d2x = b.x - c.x, d2y = b.y - c.y;
        const cs = (d1x * d2x + d1y * d2y) / ((Math.hypot(d1x, d1y) * Math.hypot(d2x, d2y)) || 1);
        if (cs < 0.42) sharpPts.push(c);
      }
    }
  }
  const runs = [], underlays = [], dirs = [], spurs = [], centres = [], cand = [];
  for (const ch of chains) {
    let pts;
    if (ch.pre) pts = ch.pre;
    else {
      if (ch.px.length < 3) continue;
      pts = ch.px.map(toMm);
      pts = smoothPts(pts, Math.max(2, Math.round((width * 0.45) / res)), ch.closed);
      pts = smoothPts(pts, Math.max(2, Math.round((width * 0.3) / res)), ch.closed);
      pts = resample(pts, fine, ch.closed);
    }
    if (pts.length < 3) continue;
    // continuous mode: a sharp corner between two long strokes (the top of a 5, the joint of a 7) is not
    // turned with a fan of crossing stitches – the first stroke runs into the corner, the next one starts
    // at its edge, each a clean straight column
    if (o.continuous && !ch.closed) {
      const n0 = pts.length, M = Math.max(4, Math.round((width * 0.8) / fine));
      const turnAt = (i, m) => {
        const a = pts[i - m], c = pts[i], b = pts[i + m];
        const d1x = c.x - a.x, d1y = c.y - a.y, d2x = b.x - c.x, d2y = b.y - c.y;
        return (d1x * d2x + d1y * d2y) / ((Math.hypot(d1x, d1y) * Math.hypot(d2x, d2y)) || 1);
      };
      const minSeg = Math.round((width * 1.0) / fine);
      let best = -1, bestCos = 0.42;
      for (let i = Math.max(M, minSeg); i < n0 - Math.max(M, minSeg); i++) {
        const c1 = turnAt(i, M);
        if (c1 >= bestCos) continue;
        // a real corner: the turn is all in one spot, not a round bowl that keeps turning
        const m2 = Math.min(2 * M, i, n0 - 1 - i);
        const a1 = Math.acos(Math.max(-1, Math.min(1, c1))), a2 = Math.acos(Math.max(-1, Math.min(1, turnAt(i, m2))));
        if (m2 > M && a2 > a1 * 1.35) continue;
        // and the outline really has a sharp corner there (a bowl's inner edge is round)
        const c = pts[i], rr = (dtAt(c.x, c.y) * 1.15) ** 2;
        if (!sharpPts.some((q) => (q.x - c.x) ** 2 + (q.y - c.y) ** 2 <= rr)) continue;
        best = i; bestCos = c1;
      }
      if (best > 0) {
        // the stroke that points into the outer corner runs right into it; the other starts at its edge,
        // so the corner is covered once, not twice with crossing stitches
        const reach = (from, toward) => {
          const e = pts[from], q = pts[toward];
          let dx = e.x - q.x, dy = e.y - q.y;
          const L0 = Math.hypot(dx, dy) || 1; dx /= L0; dy /= L0;
          let t = 0;
          while (t < width * 3 && inside(e.x + dx * (t + fine), e.y + dy * (t + fine))) t += fine;
          return t;
        };
        const rA = reach(best, Math.max(0, best - M)), rB = reach(best, Math.min(n0 - 1, best + M));
        const aWins = rA >= rB;
        // both pieces stop short of the rounded-off turn and run straight from there: the winner straight
        // out into the corner, the other from the winner's edge
        const hb = Math.round((width * 0.45) / fine);
        // the other stroke starts where it leaves the winner's column (its axis, straight on to the corner)
        const wEnd = aWins ? best - hb : best + hb, wIn = aWins ? Math.max(0, best - hb - M) : Math.min(n0 - 1, best + hb + M);
        const ax = pts[wEnd].x - pts[wIn].x, ay = pts[wEnd].y - pts[wIn].y, aL = Math.hypot(ax, ay) || 1;
        const hwA = dtAt(pts[wIn].x, pts[wIn].y);
        const off = (q) => Math.abs(((q.x - pts[wEnd].x) * ay - (q.y - pts[wEnd].y) * ax) / aL);
        let cut = best;
        if (aWins) { while (cut < n0 - 4 && off(pts[cut]) < hwA * 0.95) cut++; }
        else { while (cut > 3 && off(pts[cut]) < hwA * 0.95) cut--; }
        if (aWins) {
          chains.push({ pre: pts.slice(0, wEnd + 1), closed: false, startTip: ch.startTip, endTip: true, cornerEnd: true });
          chains.push({ pre: pts.slice(cut), closed: false, startTip: false, endTip: ch.endTip, keepStart: true });
        } else {
          chains.push({ pre: pts.slice(0, cut + 1), closed: false, startTip: ch.startTip, endTip: false, keepEnd: true });
          chains.push({ pre: pts.slice(wEnd), closed: false, startTip: true, endTip: ch.endTip, cornerStart: true });
        }
        continue;
      }
    }
    let blobStart = false, blobEnd = false, headN = 0, tailN = 0;
    if (!ch.closed) {
      // a stroke that ends in a wide head (flag / serif ball, e.g. the top of a bold ש or ם): the column
      // stops where the head begins and the head itself is filled separately – no fan of crossing stitches
      const dd = pts.map((q) => dtAt(q.x, q.y));
      const sorted = dd.slice().sort((a, b) => a - b);
      const sMed = sorted[Math.floor(sorted.length * 0.4)] || 0;
      const cutHead = (fromStart) => {
        const n0 = pts.length, lim = Math.floor(n0 * 0.45);
        const at = (k) => dd[fromStart ? k : n0 - 1 - k];
        let k = 0;
        while (k < lim && at(k) < sMed * 1.55) k++;
        if (k >= lim || at(k) < sMed + 0.35) return false;
        let maxD = 0;
        for (let q = 0; q < k; q++) maxD = Math.max(maxD, at(q));
        while (k < n0 - 3 && at(k) > sMed * 1.2) { maxD = Math.max(maxD, at(k)); k++; }
        if (k >= Math.floor(n0 * 0.6)) return false;
        // a head is short and round; a long thick part (the thick top bar of a ה or ב) is a stroke and stays satin
        if (k * fine > 2.2 * (2 * maxD)) return false;
        const back = Math.max(0, k - Math.round((sMed * 0.8) / fine)); // overlap into the head a little
        if (fromStart) { pts = pts.slice(back); dd.splice(0, back); } else { pts = pts.slice(0, n0 - back); dd.splice(n0 - back); }
        return true;
      };
      if (o.cutHeads !== false) { if (ch.startTip) blobStart = cutHead(true); if (ch.endTip) blobEnd = cutHead(false); }
      if (pts.length < 3) continue;
      // an end that runs into another stroke stops at that stroke's edge instead of crossing it
      const trim = (fromStart) => {
        const e = fromStart ? pts[0] : pts[pts.length - 1];
        const cut = dtAt(e.x, e.y) * (o.continuous ? 1.15 : 0.8);
        let acc = 0;
        if (fromStart) { let i = 1; while (i < pts.length - 3 && acc < cut) { acc += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y); i++; } pts = pts.slice(i - 1); }
        else { let i = pts.length - 2; while (i > 2 && acc < cut) { acc += Math.hypot(pts[i].x - pts[i + 1].x, pts[i].y - pts[i + 1].y); i--; } pts = pts.slice(0, i + 2); }
      };
      if (!ch.startTip && !ch.keepStart) trim(true);
      if (!ch.endTip && !ch.keepEnd) trim(false);
      if (pts.length < 3) continue;
      // reach right into the stroke tips
      const ext = (endIdx, prevIdx, corner) => {
        const e = pts[endIdx], q = pts[prevIdx];
        let dx = e.x - q.x, dy = e.y - q.y;
        const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
        const add = [];
        const maxExt = Math.max(0.3, dtAt(e.x, e.y) * 1.8) + (corner ? width : 0);
        for (let t = fine; t <= maxExt; t += fine) {
          const x = e.x + dx * t, y = e.y + dy * t;
          if (!inside(x, y)) break;
          add.push({ x, y });
        }
        return add;
      };
      const k = Math.min(pts.length - 1, Math.max(6, Math.round((width * 0.6) / fine)));
      const head = ch.startTip && !blobStart ? ext(0, k, ch.cornerStart).reverse() : [];
      const tail = ch.endTip && !blobEnd ? ext(pts.length - 1, pts.length - 1 - k, ch.cornerEnd) : [];
      pts = head.concat(pts, tail);
      headN = head.length; tailN = tail.length;
    }
    const n = pts.length;
    const K = Math.max(4, Math.round((width * 0.55) / fine));
    // local stroke half-width: the smaller of the thinnest spot just before and just after each point,
    // so a blob (junction triangle, wide corner) never makes the stitches there longer than the stroke itself
    const dv = pts.map((q) => dtAt(q.x, q.y));
    // continuous mode: the stretch reaching into a tip or a corner keeps the stroke's own width (the rays still
    // stop at the outline), so square ends and corners are filled right out
    if (o.continuous) {
      for (let i = 0; i < headN && headN < n; i++) dv[i] = Math.max(dv[i], dv[headN]);
      for (let i = n - tailN; i < n && tailN < n; i++) dv[i] = Math.max(dv[i], dv[n - 1 - tailN]);
    }
    const env = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const W = Math.max(4, Math.round((dv[i] * 2.5) / fine));
      let m1 = Infinity, m2 = Infinity;
      for (let k2 = 0; k2 <= W; k2++) {
        const a1 = ch.closed ? (((i - k2) % n) + n) % n : i - k2, a2 = ch.closed ? (i + k2) % n : i + k2;
        if (a1 >= 0) m1 = Math.min(m1, dv[a1]);
        if (a2 < n) m2 = Math.min(m2, dv[a2]);
      }
      // near an open end only one side exists – use it
      env[i] = Math.max(m1 === Infinity ? 0 : m1, m2 === Infinity ? 0 : m2);
    }
    const L = [], R = [];
    for (let i = 0; i < n; i++) {
      // continuous mode: in a wide spot the stitch direction follows a longer stretch of the centre line,
      // so long stitches stay parallel instead of fanning open into wedges
      const Ki = o.continuous ? Math.max(K, Math.round((dv[i] * 2.2) / fine)) : K;
      const a = pts[ch.closed ? (((i - Ki) % n) + n) % n : Math.max(0, i - Ki)];
      const b = pts[ch.closed ? (i + Ki) % n : Math.min(n - 1, i + Ki)];
      let tx = b.x - a.x, ty = b.y - a.y;
      const ln = Math.hypot(tx, ty) || 1; tx /= ln; ty /= ln;
      const nx = -ty, ny = tx;
      const c = pts[i];
      // in a turn the ray may run further to reach the outer corner; elsewhere it stops near the edge
      // so it never pokes into a neighbouring stroke
      const a2 = pts[ch.closed ? (((i - 2 * K) % n) + n) % n : Math.max(0, i - 2 * K)], b2 = pts[ch.closed ? (i + 2 * K) % n : Math.min(n - 1, i + 2 * K)];
      const t1x = c.x - a2.x, t1y = c.y - a2.y, t2x = b2.x - c.x, t2y = b2.y - c.y;
      const cosT = (t1x * t2x + t1y * t2y) / ((Math.hypot(t1x, t1y) * Math.hypot(t2x, t2y)) || 1);
      // continuous mode: the column itself reaches the full local width (heads, serifs, corners)
      // instead of leaving them to separate patches
      const dLoc = o.continuous ? dv[i] * 1.15 : Math.min(dv[i], Math.max(env[i] * 1.25, env[i] + 0.25));
      const maxRay = Math.min(satinMax * 0.6, Math.max(0.45, dLoc * (cosT < 0.8 ? 1.75 : 1.35)));
      const march = (sx) => { let t = 0; const st = res * 0.5; while (t < maxRay && inside(c.x + nx * sx * (t + st), c.y + ny * sx * (t + st))) t += st; return t; };
      const tl = march(1), tr = march(-1);
      L.push({ x: c.x + nx * (tl + pc), y: c.y + ny * (tl + pc), d: tl });
      R.push({ x: c.x - nx * (tr + pc), y: c.y - ny * (tr + pc), d: tr });
    }
    // steady edges (the raster edge search jitters a little)
    const smW = Math.max(3, Math.round(0.15 / fine));
    const sm = (arr) => arr.map((q, i) => {
      let sx = 0, sy = 0, c = 0;
      for (let k2 = -smW; k2 <= smW; k2++) { const j = ch.closed ? (((i + k2) % n) + n) % n : Math.max(0, Math.min(n - 1, i + k2)); sx += arr[j].x; sy += arr[j].y; c++; }
      return { x: sx / c, y: sy / c, d: q.d };
    });
    const Ls = sm(L), Rs = sm(R);
    for (let i = 0; i < n; i++) { L[i] = Ls[i]; R[i] = Rs[i]; }
    // pick the crossings: even spacing on whichever edge travels further (the outer edge of a curve)
    const pick = [0];
    let accL = 0, accR = 0;
    for (let i = 1; i < n; i++) {
      accL += Math.hypot(L[i].x - L[i - 1].x, L[i].y - L[i - 1].y);
      accR += Math.hypot(R[i].x - R[i - 1].x, R[i].y - R[i - 1].y);
      const cen = Math.hypot(pts[i].x - pts[pick[pick.length - 1]].x, pts[i].y - pts[pick[pick.length - 1]].y);
      if (Math.max(accL, accR, cen) >= sp && cen >= sp * 0.3) { pick.push(i); accL = 0; accR = 0; }
    }
    if (pick[pick.length - 1] !== n - 1) pick.push(n - 1);
    const zig = [];
    let side = 0; // which edge the next crossing lands on (split points and extras must not flip it)
    let prev = -1;
    for (let k = 0; k < pick.length; k++) {
      const i = pick[k];
      if (L[i].d + R[i].d < 0.12) continue;
      const leftSide = side % 2 === 0;
      side++;
      let pnt = leftSide ? L[i] : R[i];
      if (prev >= 0) {
        // short stitch on the inner side of a tight curve: the inner edge barely moved since the
        // last crossing on this side, so this stitch stops two thirds of the way across
        const innerMove = leftSide ? Math.hypot(L[i].x - L[prev].x, L[i].y - L[prev].y) : Math.hypot(R[i].x - R[prev].x, R[i].y - R[prev].y);
        const outerMove = leftSide ? Math.hypot(R[i].x - R[prev].x, R[i].y - R[prev].y) : Math.hypot(L[i].x - L[prev].x, L[i].y - L[prev].y);
        if (!o.continuous && innerMove < outerMove * 0.35 && k % 4 === 2) {
          const other = leftSide ? R[i] : L[i];
          pnt = { x: other.x + (pnt.x - other.x) * 0.66, y: other.y + (pnt.y - other.y) * 0.66 };
        }
        if (!o.continuous) fillQuad(L[prev], R[prev], R[i], L[i]);
      }
      // very wide spots: split the long stitch, at staggered places so no line shows
      const last = zig[zig.length - 1];
      if (last) {
        const len = Math.hypot(pnt.x - last.x, pnt.y - last.y);
        const maxL = Math.min(7, satinMax);
        if (len > maxL) {
          const parts = Math.ceil(len / maxL);
          const shift = [0, 0.33, 0.66][k % 3] / parts;
          for (let q = 1; q < parts; q++) {
            const f = q / parts + shift * 0.5;
            zig.push({ x: last.x + (pnt.x - last.x) * f, y: last.y + (pnt.y - last.y) * f });
          }
        }
      }
      // continuous mode: where this side's edge jumped (a wide head's corner), the stitches would open into a
      // wedge – fan a few extra stitches from the other side's last point into the gap, ends kept inside
      if (o.continuous && o.fanFill === true && zig.length >= 2) {
        const A = zig[zig.length - 2], B = zig[zig.length - 1];
        const gapLen = Math.hypot(pnt.x - A.x, pnt.y - A.y);
        const extra = Math.min(4, Math.floor(gapLen / (sp * 2.2)));
        for (let q = 1; q <= extra; q++) {
          const f = q / (extra + 1);
          let x = A.x + (pnt.x - A.x) * f, y = A.y + (pnt.y - A.y) * f;
          // pull the end back toward B until it is inside the letter
          for (let g = 0; g < 40 && !inside(x, y); g++) { x += (B.x - x) * 0.06; y += (B.y - y) * 0.06; }
          if (!inside(x, y) || Math.hypot(x - B.x, y - B.y) < 0.4) continue;
          zig.push({ x, y }, { x: B.x + (pnt.x - B.x) * 0.02, y: B.y + (pnt.y - B.y) * 0.02 });
        }
      }
      zig.push({ x: pnt.x, y: pnt.y });
      prev = i;
    }
    // continuous mode: what is covered is what the stitches really cover (each zig triangle), so any spot
    // the column missed is found and filled
    if (zig.length >= 4) {
      let len = 0;
      for (let i = 1; i < n; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      cand.push({ zig, len, closed: ch.closed, centre: o.underlay !== false && width > 1.2 && n > 8 ? resample(pts, 2, false) : null });
    }
    for (let i = 0; i < n; i += 30) dirs.push({ x: pts[i].x, y: pts[i].y, ang: Math.atan2(L[i].y - R[i].y, L[i].x - R[i].x) });
  }
  // short pieces (serifs, little arms, the foot of a stroke) are sewn first, under the main columns;
  // every main column gets its own centre underlay, sewn just before it
  const longest = Math.max(0, ...cand.map((c) => c.len));
  for (const c of cand) {
    if (o.continuous && !c.closed && cand.length > 1 && c.len < width * 0.9) continue; // a tiny wedge at a joint: the columns cover it
    if (o.continuous) paintZig(c.zig); // only what is really sewn counts as covered
    if (!o.continuous && !c.closed && cand.length > 1 && c.len < Math.min(width * 2.2, longest * 0.6)) spurs.push(c.zig);
    else { runs.push(c.zig); centres.push(c.centre); }
  }
  if (!runs.length && spurs.length) { pushAll(runs, spurs.splice(0)); runs.forEach(() => centres.push(null)); }
  if (!runs.length) return null;
  // what the columns could not reach at all (big serif balls): filled first, under the columns
  const gapMask = new Uint8Array(w * h);
  let gapCount = 0;
  for (let i = 0; i < w * h; i++) if (mask[i] && !cov[i]) { gapMask[i] = 1; gapCount++; }
  let gaps = [];
  if (gapCount) {
    const gdt = distanceTransform(gapMask, w, h);
    const r = Math.max(1.5, 0.35 / res);
    const core = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) core[i] = gdt[i] >= r ? 1 : 0;
    const odt = distToCore(core, w, h, Math.ceil(r + 3));
    gapCount = 0;
    for (let i = 0; i < w * h; i++) { gapMask[i] = mask[i] && odt[i] <= r + 1.5 ? 1 : 0; gapCount += gapMask[i]; }
  }
  if (gapCount * res * res > 0.4) gaps = shapesFromMask(gapMask, w, h, res, ox, oy, { smooth: 1, minAreaMm2: 1.2, simplify: 0.5 });
  return { runs, underlays, gaps, dirs, spurs, centres };
}
