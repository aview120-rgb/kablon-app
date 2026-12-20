// Line drawings ("ציור קווים – שחור בלבד"): faxes, scans, colouring pages, pen drawings.
// Only the black lines are embroidered – along their centre, as one continuous route over the line
// network (like drawing without lifting the pen). White is never stitched.
//
// Pipeline: binarize → rotate → remove page junk (fax header, specks at the edges) → crop →
// resample to a fine grid → merge strokes that are closer than the machine can separate →
// skeleton → stroke graph → route (Eulerian, fewest repeated lines) → stitches (run / triple / satin).
// Solid black areas (wider than a line) are filled normally instead of being skeletonised.
import { thin, branches } from './satin.js';
import { distanceTransform } from './raster.js';
import { shapesFromMask } from './vector.js';
import { simplifyLine, pushAll } from './geom.js';

// ---------- detection ----------
/** Is this picture essentially black lines on white (fax, scan, drawing)? */
export function isLineDrawing(img) {
  const { width: w, height: h, data } = img;
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 60000)));
  let n = 0, dark = 0, light = 0, grey = 0, colourful = 0;
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) {
    const i = (y * w + x) * 4;
    if (data[i + 3] < 128) continue;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const v = 0.299 * r + 0.587 * g + 0.114 * b;
    n++;
    if (Math.max(r, g, b) - Math.min(r, g, b) > 60) colourful++;
    if (v < 90) dark++; else if (v > 175) light++; else grey++;
  }
  if (!n) return false;
  return colourful / n < 0.03 && grey / n < 0.06 && dark / n > 0.003 && dark / n < 0.45 && light / n > 0.5;
}

// ---------- bitmap helpers ----------
function binarize(img) {
  const { width: w, height: h, data } = img;
  const gray = new Uint8Array(w * h);
  const hist = new Uint32Array(256);
  for (let i = 0; i < w * h; i++) {
    const a = data[i * 4 + 3] / 255;
    const v = Math.round((0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]) * a + 255 * (1 - a));
    gray[i] = v; hist[v]++;
  }
  // Otsu
  let sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sB = 0, wB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = w * h - wB; if (!wF) break;
    sB += t * hist[t];
    const mB = sB / wB, mF = (sum - sB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; thr = t; }
  }
  thr = Math.min(200, Math.max(60, thr));
  const bw = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) bw[i] = gray[i] <= thr ? 1 : 0;
  return { bw, w, h };
}

/**
 * A phone screenshot of a page has solid black bands around the page (above/below or beside it).
 * Cut them off, so only the page itself is worked on.
 */
function cropDarkBands(bw, w, h) {
  const rowDark = (y) => { let n = 0; for (let x = 0; x < w; x++) n += bw[y * w + x]; return n / w; };
  const colDark = (x, y0, y1) => { let n = 0; for (let y = y0; y < y1; y++) n += bw[y * w + x]; return n / Math.max(1, y1 - y0); };
  let y0 = 0, y1 = h;
  while (y0 < h && rowDark(y0) > 0.8) y0++;
  while (y1 > y0 && rowDark(y1 - 1) > 0.8) y1--;
  let x0 = 0, x1 = w;
  while (x0 < w && colDark(x0, y0, y1) > 0.8) x0++;
  while (x1 > x0 && colDark(x1 - 1, y0, y1) > 0.8) x1--;
  // only a real band (not one dark line of the drawing touching the edge), and something must be left
  const band = (n, total) => n >= total * 0.02;
  if (!band(y0, h)) y0 = 0; if (!band(h - y1, h)) y1 = h;
  if (!band(x0, w)) x0 = 0; if (!band(w - x1, w)) x1 = w;
  if (y1 - y0 < h * 0.2 || x1 - x0 < w * 0.2 || (!y0 && y1 === h && !x0 && x1 === w)) return { bw, w, h };
  // step a little further in: the page border just inside the band is often a grey/dark fringe
  const m = 3;
  y0 = Math.min(y1 - 1, y0 + (y0 ? m : 0)); y1 = Math.max(y0 + 1, y1 - (y1 < h ? m : 0));
  x0 = Math.min(x1 - 1, x0 + (x0 ? m : 0)); x1 = Math.max(x0 + 1, x1 - (x1 < w ? m : 0));
  const W = x1 - x0, H = y1 - y0, out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out[y * W + x] = bw[(y + y0) * w + x + x0];
  return { bw: out, w: W, h: H };
}

function rotateBits(bw, w, h, deg) {
  const r = (((deg | 0) % 360) + 360) % 360;
  if (!r) return { bw, w, h };
  const W = r === 180 ? w : h, H = r === 180 ? h : w;
  const out = new Uint8Array(W * H);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!bw[y * w + x]) continue;
    let X, Y;
    if (r === 90) { X = h - 1 - y; Y = x; } else if (r === 180) { X = w - 1 - x; Y = h - 1 - y; } else { X = y; Y = w - 1 - x; }
    out[Y * W + X] = 1;
  }
  return { bw: out, w: W, h: H };
}

// connected components (8-neighbour) of black pixels with their bounding boxes
function components(bw, w, h) {
  const lab = new Int32Array(w * h).fill(-1);
  const comps = [];
  const stack = new Int32Array(w * h);
  for (let s = 0; s < w * h; s++) {
    if (!bw[s] || lab[s] >= 0) continue;
    const id = comps.length;
    let sp = 0; stack[sp++] = s; lab[s] = id;
    let n = 0, x0 = w, y0 = h, x1 = -1, y1 = -1;
    while (sp) {
      const i = stack[--sp]; n++;
      const x = i % w, y = (i - x) / w;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy;
        if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
        const j = Y * w + X;
        if (bw[j] && lab[j] < 0) { lab[j] = id; stack[sp++] = j; }
      }
    }
    comps.push({ n, x0, y0, x1, y1 });
  }
  return { lab, comps };
}

/**
 * Remove page junk: specks, and small marks near the page edges (fax header line, page numbers,
 * scanner dirt) that are not part of the drawing.
 */
function cleanPage(bw, w, h) {
  const { lab, comps } = components(bw, w, h);
  if (!comps.length) return { bw, removed: 0 };
  const total = comps.reduce((s, c) => s + c.n, 0);
  const big = comps.reduce((a, c) => (c.n > a.n ? c : a));
  // the drawing = components that are large, or close to the big ones
  const minSpeck = Math.max(6, Math.round((w * h) * 2e-6));
  const mx = w * 0.07, my = h * 0.07;
  const keep = comps.map((c) => {
    if (c.n < minSpeck) return false;
    const nearEdge = c.y1 < my || c.y0 > h - my || c.x1 < mx || c.x0 > w - mx;
    const small = c.n < total * 0.05 && (c.x1 - c.x0) < w * 0.2 && (c.y1 - c.y0) < h * 0.08;
    if (nearEdge && small) {
      // keep it only if it lies inside the main drawing's box (then it is a real detail)
      const inside = c.x0 >= big.x0 && c.x1 <= big.x1 && c.y0 >= big.y0 && c.y1 <= big.y1;
      return inside;
    }
    return true;
  });
  const out = new Uint8Array(w * h);
  let removed = 0;
  for (let i = 0; i < w * h; i++) if (bw[i]) { if (keep[lab[i]]) out[i] = 1; else removed++; }
  return { bw: out, removed };
}

function bbox(bw, w, h) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (bw[y * w + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}

// ---------- graph routing ----------
// Edges: { a, b, pts: [{x,y}] (mm, from node a to node b), len }
function routeComponent(nodes, edges, compEdges, startPos) {
  // adjacency
  const adj = new Map();
  const addAdj = (n, e) => { if (!adj.has(n)) adj.set(n, []); adj.get(n).push(e); };
  for (const e of compEdges) { addAdj(edges[e].a, e); addAdj(edges[e].b, e); }
  const deg = new Map();
  for (const [n, list] of adj) deg.set(n, list.reduce((s, e) => s + (edges[e].a === edges[e].b ? 2 : 1), 0));
  // pair odd nodes along the graph (local Dijkstra to the nearest unpaired odd node) – the paths
  // between them are sewn twice (travel over lines that exist anyway) instead of jumping
  const odd = new Set([...deg].filter(([, d]) => d % 2).map(([n]) => n));
  const extra = []; // extra traversals: arrays of edge ids
  // leave the two odd nodes that are furthest apart as start/end (an open path needs no doubling there)
  const oddList = [...odd];
  let skipA = -1, skipB = -1;
  if (oddList.length >= 2) {
    let bd = -1;
    const p0 = startPos || nodes[oddList[0]];
    let a = oddList[0], da = Infinity;
    for (const n of oddList) { const d = Math.hypot(nodes[n].x - p0.x, nodes[n].y - p0.y); if (d < da) { da = d; a = n; } }
    skipA = a;
    for (const n of oddList) { if (n === a) continue; const d = Math.hypot(nodes[n].x - nodes[a].x, nodes[n].y - nodes[a].y); if (d > bd) { bd = d; skipB = n; } }
    odd.delete(skipA); odd.delete(skipB);
  }
  const visitedPair = new Set();
  for (const s of [...odd]) {
    if (!odd.has(s) || visitedPair.has(s)) continue;
    // Dijkstra (small binary heap) until another unpaired odd node is reached
    const dist = new Map([[s, 0]]), prev = new Map();
    const heap = [[0, s]];
    const push = (it) => { heap.push(it); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    let found = -1, guard = 0;
    while (heap.length && guard++ < 20000) {
      const [d, n] = pop();
      if (d > (dist.get(n) ?? Infinity)) continue;
      if (n !== s && odd.has(n) && !visitedPair.has(n)) { found = n; break; }
      for (const e of adj.get(n) || []) {
        const E = edges[e];
        const m = E.a === n ? E.b : E.a;
        const nd = d + E.len;
        if (nd < (dist.get(m) ?? Infinity)) { dist.set(m, nd); prev.set(m, [n, e]); push([nd, m]); }
      }
    }
    if (found < 0) continue;
    visitedPair.add(s); visitedPair.add(found);
    odd.delete(s); odd.delete(found);
    const path = [];
    for (let n = found; n !== s;) { const [p, e] = prev.get(n); path.push(e); n = p; }
    pushAll(extra, path);
  }
  // multigraph with the doubled edges, then Hierholzer
  const uses = []; // { e, travel }
  for (const e of compEdges) uses.push({ e, travel: false });
  for (const e of extra) uses.push({ e, travel: true });
  const inc = new Map();
  uses.forEach((u, k) => { const E = edges[u.e]; for (const n of E.a === E.b ? [E.a] : [E.a, E.b]) { if (!inc.has(n)) inc.set(n, []); inc.get(n).push(k); } });
  const used = new Uint8Array(uses.length);
  const ptr = new Map();
  // start: an unpaired odd node if any, else the node nearest the current needle
  let start = skipA >= 0 && (deg.get(skipA) % 2) ? skipA : null;
  if (start === null) {
    let bd = Infinity;
    for (const n of inc.keys()) { const d = startPos ? Math.hypot(nodes[n].x - startPos.x, nodes[n].y - startPos.y) : 0; if (d < bd) { bd = d; start = n; } }
  }
  const stack = [[start, -1, false]];
  const circuit = [];
  while (stack.length) {
    const [v] = stack[stack.length - 1];
    const list = inc.get(v) || [];
    let p = ptr.get(v) || 0;
    while (p < list.length && used[list[p]]) p++;
    ptr.set(v, p);
    if (p === list.length) { circuit.push(stack.pop()); continue; }
    const k = list[p]; used[k] = 1;
    const E = edges[uses[k].e];
    const w = E.a === v ? E.b : E.a;
    stack.push([w, k, E.a === v]);
  }
  circuit.reverse();
  // turn into polylines: for each step, edge points oriented in travel direction
  const out = [];
  for (let i = 1; i < circuit.length; i++) {
    const [, k, forward] = circuit[i];
    const E = edges[uses[k].e];
    const pts = forward ? E.pts : E.pts.slice().reverse();
    out.push({ pts, travel: uses[k].travel });
  }
  return out;
}

// ---------- stitches ----------
function resampleKeepCorners(pts, len) {
  // stitch points along a polyline, never cutting sharp corners
  const out = [pts[0]];
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    if (!L) continue;
    let t = len - acc;
    while (t < L - 1e-9) { out.push({ x: a.x + ((b.x - a.x) * t) / L, y: a.y + ((b.y - a.y) * t) / L }); t += len; }
    acc = L - (t - len);
    // a corner: put a needle point exactly there
    if (i < pts.length - 1) {
      const c = pts[i + 1];
      const ux = b.x - a.x, uy = b.y - a.y, vx = c.x - b.x, vy = c.y - b.y;
      const cos = (ux * vx + uy * vy) / ((Math.hypot(ux, uy) * Math.hypot(vx, vy)) || 1);
      if (cos < 0.85 && acc > len * 0.25) { out.push({ x: b.x, y: b.y }); acc = 0; }
    }
  }
  const last = pts[pts.length - 1], q = out[out.length - 1];
  if (Math.hypot(last.x - q.x, last.y - q.y) > len * 0.2) out.push({ x: last.x, y: last.y });
  else out[out.length - 1] = { x: last.x, y: last.y };
  return out;
}

// stitch points that follow the drawn line closely: long stitches on straight parts, short ones on
// curves and small details (a 2 mm circle is a circle, not a triangle)
function followLine(pts, maxLen, minLen = 0.6, tol = 0.1) {
  const dense = resampleKeepCorners(pts, 0.15);
  if (dense.length < 3) return dense;
  const out = [dense[0]];
  let a = 0;
  while (a < dense.length - 1) {
    let best = a + 1;
    for (let b = a + 1; b < dense.length; b++) {
      const A = dense[a], B = dense[b];
      const L = Math.hypot(B.x - A.x, B.y - A.y);
      if (L > maxLen) break;
      let ok = true;
      if (L >= minLen) {
        for (let k = a + 1; k < b; k++) {
          const q = dense[k];
          if (Math.abs((q.x - A.x) * (B.y - A.y) - (q.y - A.y) * (B.x - A.x)) / (L || 1) > tol) { ok = false; break; }
        }
      }
      if (!ok) break;
      best = b;
    }
    out.push(dense[best]);
    a = best;
  }
  return out;
}

function stitchSegment(pts, style, satinWidth, travel) {
  if (pts.length < 2) return [];
  if (travel) return followLine(pts, 2.5, 0.6, 0.2); // runs over a line that is sewn anyway
  if (style === 'thin') return followLine(pts, 2.0);
  if (style === 'satin') {
    const fine = resampleKeepCorners(pts, 0.18);
    const out = [];
    const hw = satinWidth / 2;
    for (let i = 0; i < fine.length; i++) {
      const a = fine[Math.max(0, i - 2)], b = fine[Math.min(fine.length - 1, i + 2)];
      let tx = b.x - a.x, ty = b.y - a.y; const L = Math.hypot(tx, ty) || 1; tx /= L; ty /= L;
      const s = i % 2 ? 1 : -1;
      out.push({ x: fine[i].x - ty * hw * s, y: fine[i].y + tx * hw * s });
    }
    return out;
  }
  // bold: triple (bean) stitch – every stitch is sewn forward, back and forward again
  const run = followLine(pts, 2.0);
  const out = [run[0]];
  for (let i = 1; i < run.length; i++) out.push(run[i], run[i - 1], run[i]);
  return out;
}

/**
 * Turn a line drawing into embroidery.
 * opts: { widthMm, rotate (0|90|180|270), style ('thin'|'bold'|'satin'), detail (min mm between lines),
 *         color, satinWidth }
 * Returns { objects, widthMm, heightMm, stats }
 */
export function lineArt(img, opts = {}) {
  const o = { widthMm: 200, rotate: 0, style: 'bold', detail: 0.6, color: '#000000', satinWidth: 1.4, ...opts };
  let { bw, w, h } = binarize(img);
  ({ bw, w, h } = cropDarkBands(bw, w, h));
  ({ bw, w, h } = rotateBits(bw, w, h, o.rotate));
  const cleaned = cleanPage(bw, w, h);
  bw = cleaned.bw;
  const bb = bbox(bw, w, h);
  if (!bb) return { objects: [], widthMm: o.widthMm, heightMm: 0, stats: { stitches: 0, jumps: 0, trims: 0 } };
  const cw = bb.x1 - bb.x0 + 1, ch = bb.y1 - bb.y0 + 1;
  const heightMm = (o.widthMm * ch) / cw;
  // work grid: fine enough for smooth lines, bounded for speed
  const res = Math.max(0.06, o.widthMm / 3200, Math.sqrt((o.widthMm * heightMm) / 9e6));
  // lines are only joined where they really touch (or the scan broke them); joining everything closer than
  // the machine can separate turned windows, arches and friezes into a mesh of polygons. The "less detail"
  // choice still joins more for a cleaner, simpler result.
  const mergeMm = o.mergeMm ?? (o.detail >= 0.85 ? 0.3 : o.detail >= 0.55 ? 0.12 : 0.08);
  const rd = Math.max(1, mergeMm / res);
  const pad = Math.ceil(rd) + 6;
  const W = Math.max(8, Math.round(o.widthMm / res)) + 2 * pad, H = Math.max(8, Math.round(heightMm / res)) + 2 * pad;
  const srcPerMm = cw / o.widthMm;
  const work = new Uint8Array(W * H);
  // bilinear coverage of the source bitmap, threshold 0.5 (smooth edges instead of fax staircases)
  const S = (x, y) => (x < bb.x0 || y < bb.y0 || x > bb.x1 || y > bb.y1 ? 0 : bw[y * w + x]);
  for (let Y = 0; Y < H; Y++) for (let X = 0; X < W; X++) {
    const sx = bb.x0 + ((X - pad + 0.5) * res) * srcPerMm - 0.5, sy = bb.y0 + ((Y - pad + 0.5) * res) * srcPerMm - 0.5;
    const x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0;
    const v = S(x0, y0) * (1 - fx) * (1 - fy) + S(x0 + 1, y0) * fx * (1 - fy) + S(x0, y0 + 1) * (1 - fx) * fy + S(x0 + 1, y0 + 1) * fx * fy;
    work[Y * W + X] = v >= 0.45 ? 1 : 0;
  }
  const ox = -pad * res, oy = -pad * res; // mm of work pixel (0,0) corner
  // merge strokes closer than the machine can separate: grow every line by half that distance
  const white = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) white[i] = work[i] ? 0 : 1;
  const toBlack = distanceTransform(white, W, H);
  const grown = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) grown[i] = work[i] || toBlack[i] <= rd ? 1 : 0;
  // the distance transform treats the outside of the grid as ink – keep the margin white
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (x < pad - 2 || y < pad - 2 || x >= W - pad + 2 || y >= H - pad + 2) grown[y * W + x] = work[y * W + x];
  // solid black areas (ink much wider than a line in the original) are filled, not drawn as lines
  const inside = distanceTransform(grown, W, H);
  const inkInside = distanceTransform(work, W, H);
  const solidCore = Math.max(rd + 1, (1.0 / res));
  const solid = new Uint8Array(W * H);
  let solidCount = 0;
  {
    const core = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) core[i] = inkInside[i] >= solidCore ? 1 : 0;
    const inv = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) inv[i] = core[i] ? 0 : 1;
    const back = distanceTransform(inv, W, H);
    for (let i = 0; i < W * H; i++) if (work[i] && back[i] <= solidCore + 1) { solid[i] = 1; solidCount++; }
    // small dark spots are drawn as part of the lines (a separate fill for each would add a trim each)
    if (solidCount) {
      const { lab, comps } = components(solid, W, H);
      const minPx = 8 / (res * res);
      solidCount = 0;
      for (let i = 0; i < W * H; i++) if (solid[i]) { if (comps[lab[i]].n < minPx) solid[i] = 0; else solidCount++; }
    }
  }
  const solidAll = o.graph ? solid.slice() : null;
  // skeleton of the lines
  let skel = thin(grown, W, H);
  for (let i = 0; i < W * H; i++) if (solid[i]) skel[i] = 0; // no lines inside solid areas
  let paths = branches(skel, W, H);
  // prune short spurs (made by line ends and corners when lines were grown)
  const spur = Math.max(3, (o.detail * 1.1) / res);
  for (let pass = 0; pass < 3; pass++) {
    let pruned = false;
    const keep = [];
    for (const p of paths) {
      const tip = p.startNode <= 1 || p.endNode <= 1, junction = p.startNode >= 3 || p.endNode >= 3;
      if (tip && junction) {
        const j = p.startNode >= 3 ? p.px[0] : p.px[p.px.length - 1];
        if (p.px.length < Math.max(spur, inside[j] * 1.6)) { pruned = true; continue; }
      }
      if (p.startNode <= 1 && p.endNode <= 1 && p.px.length < spur * 0.6) { pruned = true; continue; }
      keep.push(p);
    }
    if (!pruned) break;
    skel = new Uint8Array(W * H);
    for (const p of keep) for (const i of p.px) skel[i] = 1;
    paths = branches(skel, W, H);
  }
  // stroke graph
  const nodes = [];
  const grid = new Map();
  const nodeAt = (i) => {
    const x = i % W, y = (i - x) / W;
    const key = (gx, gy) => gx + ',' + gy;
    const gx = Math.floor(x / 3), gy = Math.floor(y / 3);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const list = grid.get(key(gx + dx, gy + dy));
      if (!list) continue;
      for (const n of list) if (Math.abs(nodes[n].px - x) <= 2.5 && Math.abs(nodes[n].py - y) <= 2.5) return n;
    }
    const id = nodes.length;
    nodes.push({ px: x, py: y, x: ox + (x + 0.5) * res, y: oy + (y + 0.5) * res });
    const k = key(gx, gy);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(id);
    return id;
  };
  const edges = [];
  const smoothR = Math.max(1, Math.round(0.25 / res));
  for (const p of paths) {
    if (p.px.length < 2) continue;
    let pts = p.px.map((i) => ({ x: ox + ((i % W) + 0.5) * res, y: oy + (Math.floor(i / W) + 0.5) * res }));
    // smooth inner points (ends stay on their nodes)
    if (pts.length > 4) {
      const sm = pts.map((q, i) => {
        if (i === 0 || i === pts.length - 1) return q;
        let sx = 0, sy = 0, c = 0;
        for (let k = -smoothR; k <= smoothR; k++) {
          const j = p.closed ? (((i + k) % pts.length) + pts.length) % pts.length : Math.max(0, Math.min(pts.length - 1, i + k));
          sx += pts[j].x; sy += pts[j].y; c++;
        }
        return { x: sx / c, y: sy / c };
      });
      pts = sm;
    }
    pts = simplifyLine(pts, 0.04);
    const a = nodeAt(p.px[0]);
    const b = p.closed ? a : nodeAt(p.px[p.px.length - 1]);
    pts[0] = { x: nodes[a].x, y: nodes[a].y };
    if (p.closed) pts.push({ x: nodes[a].x, y: nodes[a].y }); else pts[pts.length - 1] = { x: nodes[b].x, y: nodes[b].y };
    let len = 0;
    for (let k = 1; k < pts.length; k++) len += Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y);
    if (len < 0.05) continue;
    edges.push({ a, b, pts, len });
  }
  // connected parts of the line network
  const parent = nodes.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (const e of edges) { const ra = find(e.a), rb = find(e.b); if (ra !== rb) parent[ra] = rb; }
  // a scan breaks lines and leaves details just apart from the rest: a part that lies very close to another
  // is joined to it with one short stitch, so the needle runs on instead of jumping, cutting and tying off
  // (in source pixels a gap of a few pixels is a scan break whatever the size it is sewn at)
  const bridgeMm = o.bridgeMm ?? Math.min(2.5, Math.max(1.6, 8 / srcPerMm));
  let bridges = 0;
  if (bridgeMm > 0 && edges.length > 1) {
    const newNode = (q) => { const id = nodes.length; nodes.push({ px: -1, py: -1, x: q.x, y: q.y }); parent.push(id); return id; };
    // node at point index k of edge ei (splits the edge there)
    const nodeOnEdge = (ei, k) => {
      const E = edges[ei];
      if (k <= 0) return E.a;
      if (k >= E.pts.length - 1) return E.b;
      const n = newNode(E.pts[k]);
      const p1 = E.pts.slice(0, k + 1), p2 = E.pts.slice(k);
      const l1 = p1.reduce((t, q, i) => (i ? t + Math.hypot(q.x - p1[i - 1].x, q.y - p1[i - 1].y) : 0), 0);
      edges[ei] = { a: E.a, b: n, pts: p1, len: l1 };
      edges.push({ a: n, b: E.b, pts: p2, len: Math.max(0.01, E.len - l1) });
      parent[n] = find(E.a);
      return n;
    };
    for (let pass = 0; pass < 40; pass++) {
      // samples every 0.3 mm on every edge
      const cell = bridgeMm, grid2 = new Map(), samples = [];
      edges.forEach((E, ei) => {
        for (let i = 1; i < E.pts.length; i++) {
          const A = E.pts[i - 1], B = E.pts[i], L = Math.hypot(B.x - A.x, B.y - A.y), n = Math.max(1, Math.ceil(L / 0.3));
          for (let t = i === 1 ? 0 : 1; t <= n; t++) {
            const q = { x: A.x + ((B.x - A.x) * t) / n, y: A.y + ((B.y - A.y) * t) / n };
            const sm = { q, ei, seg: i, t: t / n, root: find(E.a) };
            samples.push(sm);
            const key = Math.floor(q.x / cell) + ',' + Math.floor(q.y / cell);
            if (!grid2.has(key)) grid2.set(key, []);
            grid2.get(key).push(sm);
          }
        }
      });
      const size = new Map();
      edges.forEach((E) => { const r = find(E.a); size.set(r, (size.get(r) || 0) + E.len); });
      // the best (shortest) link of each part to a different part
      const best = new Map();
      for (const sm of samples) {
        const gx = Math.floor(sm.q.x / cell), gy = Math.floor(sm.q.y / cell);
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          for (const o2 of grid2.get(gx + dx + ',' + (gy + dy)) || []) {
            if (o2.root === sm.root) continue;
            const d = Math.hypot(o2.q.x - sm.q.x, o2.q.y - sm.q.y);
            if (d > bridgeMm) continue;
            const cur = best.get(sm.root);
            if (!cur || d < cur.d) best.set(sm.root, { d, a: sm, b: o2 });
          }
        }
      }
      if (!best.size) break;
      let joined = 0;
      const touched = new Set(); // an edge split in this pass: its sample positions are stale until the next pass
      // smallest parts first
      const order = [...best.entries()].sort((x, y) => (size.get(x[0]) || 0) - (size.get(y[0]) || 0));
      for (const [, L] of order) {
        if (find(edges[L.a.ei].a) === find(edges[L.b.ei].a)) continue;
        if (L.a.ei === L.b.ei || touched.has(L.a.ei) || touched.has(L.b.ei)) continue;
        touched.add(L.a.ei); touched.add(L.b.ei);
        const attach = (sm) => {
          const E = edges[sm.ei];
          // the sample lies on segment seg: insert it as a point (unless it is a vertex already)
          if (sm.t > 0 && sm.t < 1) { E.pts.splice(sm.seg, 0, sm.q); return nodeOnEdge(sm.ei, sm.seg); }
          return nodeOnEdge(sm.ei, sm.t === 0 ? sm.seg - 1 : sm.seg);
        };
        const na = attach(L.a);
        // edge indices may have shifted only by push (appended), so L.b.ei is still valid, but its points may be the
        // ones just split if both lie on the same edge – skipped above
        const nb = attach(L.b);
        edges.push({ a: na, b: nb, pts: [{ x: nodes[na].x, y: nodes[na].y }, { x: nodes[nb].x, y: nodes[nb].y }], len: Math.max(0.01, L.d), bridge: true });
        const ra = find(na), rb = find(nb); if (ra !== rb) parent[ra] = rb;
        joined++; bridges++;
      }
      if (!joined) break;
    }
  }
  const byComp = new Map();
  edges.forEach((e, k) => { const r = find(e.a); if (!byComp.has(r)) byComp.set(r, []); byComp.get(r).push(k); });
  // sew the parts nearest-first, each as one continuous route
  const comps = [...byComp.values()].map((list) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, len = 0;
    for (const k of list) { len += edges[k].len; for (const q of edges[k].pts) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); } }
    return { list, len, box: { x0, y0, x1, y1 } };
  }).filter((c) => c.len >= Math.max(0.6, o.detail));
  const fills = [];
  // small solid black spots (window slits, dots) are filled inside the same route – the needle comes to them
  // from the lines they sit on, so no separate object far away with long jumps and cuts
  if (solidCount) {
    const { lab, comps: sc } = components(solid, W, H);
    const maxPx = 150 / (res * res), rowPx = Math.max(1, Math.round(0.4 / res));
    sc.forEach((c, id) => {
      if (c.n > maxPx) return;
      const pts = [];
      let dir = 1;
      for (let y = c.y0; y <= c.y1; y += rowPx) {
        // the longest run of this spot on the row
        let bs = -1, be = -1, rs = -1;
        for (let x = c.x0; x <= c.x1 + 1; x++) {
          const on = x <= c.x1 && lab[y * W + x] === id;
          if (on && rs < 0) rs = x;
          if (!on && rs >= 0) { if (x - rs > be - bs) { bs = rs; be = x - 1; } rs = -1; }
        }
        if (bs < 0) continue;
        const a = ox + (bs + 0.5) * res, b = ox + (be + 0.5) * res, yy = oy + (y + 0.5) * res;
        const xs = dir > 0 ? [a, b] : [b, a];
        const L = Math.abs(b - a), n = Math.max(1, Math.ceil(L / 2.5));
        for (let k = 0; k <= n; k++) pts.push({ x: xs[0] + ((xs[1] - xs[0]) * k) / n, y: yy });
        dir = -dir;
      }
      if (pts.length < 2) return;
      for (let i = 0; i < W * H; i++) if (lab[i] === id) { solid[i] = 0; solidCount--; }
      let len = 0;
      for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      fills.push({ fill: pts, len, box: { x0: ox + c.x0 * res, y0: oy + c.y0 * res, x1: ox + (c.x1 + 1) * res, y1: oy + (c.y1 + 1) * res } });
    });
  }
  const points = [];
  let pos = null, jumps = 0, trims = 0, travelLen = 0, sewnLen = 0;
  const left = comps.slice();
  // start top-left
  pos = { x: 0, y: 0 };
  while (left.length) {
    let bi = 0, bd = Infinity;
    left.forEach((c, i) => {
      const dx = Math.max(c.box.x0 - pos.x, 0, pos.x - c.box.x1), dy = Math.max(c.box.y0 - pos.y, 0, pos.y - c.box.y1);
      const d = Math.hypot(dx, dy);
      if (d < bd) { bd = d; bi = i; }
    });
    const c = left.splice(bi, 1)[0];
    let route;
    if (c.fill) {
      const f = c.fill, a = f[0], z = f[f.length - 1];
      route = [{ pts: Math.hypot(a.x - pos.x, a.y - pos.y) <= Math.hypot(z.x - pos.x, z.y - pos.y) ? f : f.slice().reverse(), travel: false, fill: true }];
    } else route = routeComponent(nodes, edges, c.list, pos);
    let first = true;
    for (const seg of route) {
      const st = seg.fill ? seg.pts.map((q) => ({ x: q.x, y: q.y })) : stitchSegment(seg.pts, o.style, o.satinWidth, seg.travel);
      if (!st.length) continue;
      if (seg.travel) travelLen += seg.pts.reduce((s, q, i) => (i ? s + Math.hypot(q.x - seg.pts[i - 1].x, q.y - seg.pts[i - 1].y) : 0), 0);
      else sewnLen += seg.pts.reduce((s, q, i) => (i ? s + Math.hypot(q.x - seg.pts[i - 1].x, q.y - seg.pts[i - 1].y) : 0), 0);
      if (first) {
        if (points.length) {
          const d = Math.hypot(st[0].x - points[points.length - 1].x, st[0].y - points[points.length - 1].y);
          st[0] = { ...st[0], j: true, t: d > 4 };
          jumps++; if (d > 4) trims++;
        }
        first = false;
        pushAll(points, st);
      } else pushAll(points, st.slice(1));
    }
    if (points.length) pos = points[points.length - 1];
  }
  // each small spot is sewn from the nearest point of the route: a few stitches there, fill, and back
  if (fills.length) {
    const ins = [];
    for (const f of fills) {
      const a = f.fill[0], z = f.fill[f.fill.length - 1];
      let bi = -1, bd = Infinity, rev = false;
      for (let i = 0; i < points.length; i++) {
        const q = points[i];
        const da = Math.hypot(q.x - a.x, q.y - a.y), dz = Math.hypot(q.x - z.x, q.y - z.y);
        if (da < bd) { bd = da; bi = i; rev = false; }
        if (dz < bd) { bd = dz; bi = i; rev = true; }
      }
      ins.push({ f, bi, bd, rev });
    }
    ins.sort((x, y) => y.bi - x.bi);
    const walk = (from, to) => {
      const d = Math.hypot(to.x - from.x, to.y - from.y), n = Math.max(1, Math.ceil(d / 1.5)), out = [];
      for (let k = 1; k <= n; k++) out.push({ x: from.x + ((to.x - from.x) * k) / n, y: from.y + ((to.y - from.y) * k) / n });
      return out;
    };
    for (const { f, bi, bd, rev } of ins) {
      const body = rev ? f.fill.slice().reverse() : f.fill.slice();
      const at = bi >= 0 ? points[bi] : null;
      let seq;
      if (!at) seq = body;
      else if (bd <= 3) seq = [...walk(at, body[0]), ...body.slice(1), ...walk(body[body.length - 1], at)];
      else { seq = [{ ...body[0], j: true, t: bd > 4 }, ...body.slice(1), { ...at, j: true, t: bd > 4 }]; jumps += 2; if (bd > 4) trims += 2; }
      points.splice(bi + 1, 0, ...seq);
      sewnLen += f.len;
    }
  }
  const objects = [];
  // solid black areas → normal fill objects
  if (solidCount * res * res > 1) {
    const shapes = shapesFromMask(solid, W, H, res, ox, oy, { smooth: 1, minAreaMm2: 1, simplify: 0.4 });
    if (shapes.length) objects.push({ id: 'la_fill_' + Math.random().toString(36).slice(2, 7), type: 'region', name: 'ציור קווים – שטחים שחורים', color: o.color, shapes, stitch: { kind: 'auto' }, visible: true });
  }
  if (points.length) objects.push({ id: 'la_' + Math.random().toString(36).slice(2, 7), type: 'lines', name: 'ציור קווים', color: o.color, points, visible: true, lineArt: true });
  // density: line length per cm² – a very dense drawing should be made bigger
  const areaCm2 = (o.widthMm * heightMm) / 100;
  const density = sewnLen / 10 / Math.max(1, areaCm2); // cm of line per cm²
  // the drawing itself as clean vectors (centre lines + solid areas), for a redrawn picture
  const graph = o.graph ? {
    lines: edges.filter((e) => !e.bridge).map((e) => e.pts),
    solids: solidAll ? shapesFromMask(solidAll, W, H, res, ox, oy, { smooth: 1, minAreaMm2: 0.05, simplify: 0.05 }) : [],
  } : undefined;
  return {
    graph,
    objects, widthMm: o.widthMm, heightMm,
    stats: { stitches: points.length, jumps, trims, sewnMm: Math.round(sewnLen), travelMm: Math.round(travelLen), density: +density.toFixed(2), parts: comps.length, removedPx: cleaned.removed },
  };
}
