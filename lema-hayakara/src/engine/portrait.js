// Portrait mode ("תמונה של אדם – דיוקן"): photos of people embroidered so the person is recognisable.
// What makes a face readable in thread is the shading of the skin (5-6 tones from highlight to shadow)
// and crisp dark features (eyes, brows, nostrils, lips). So:
//  1. gentle, edge-preserving clean-up and local contrast (CLAHE on lightness) – features pop, noise goes;
//  2. a palette built separately for skin and for everything else, with extra weight on detailed
//     (high-gradient) pixels, and a guaranteed dark tone for the eyes;
//  3. a fine grid (≈0.3 mm) and only tiny specks removed – small dark features are protected;
//  4. every colour is sewn as tatami in the same direction, lightest first, darkest last, so the tones
//     sit next to each other like brush strokes and the dark details lie on top.
import { resizeImage, rgbToLab, labToRgb, rgbToHex, labDist, modeFilter, removeSmallRegions, components, traceMask, distanceTransform } from './raster.js';
import { ringsToShapes, simplifyRing, densifyRing, smoothRing, shapeArea, ringBounds, pointInShape } from './geom.js';
import { newId } from './design.js';

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

// weighted k-means (k-means++ seeding) on Lab samples
function kmeansW(pts, wts, k, seed = 11) {
  const n = pts.length / 3;
  if (!n) return [];
  k = Math.min(k, n);
  const rand = rng(seed);
  const d2 = new Float64Array(n).fill(Infinity);
  const centers = [];
  let tot = 0; for (let i = 0; i < n; i++) tot += wts[i];
  let r = rand() * tot, first = 0;
  for (let i = 0; i < n; i++) { r -= wts[i]; if (r <= 0) { first = i; break; } }
  centers.push([pts[first * 3], pts[first * 3 + 1], pts[first * 3 + 2]]);
  while (centers.length < k) {
    const c = centers[centers.length - 1];
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const d = (pts[i * 3] - c[0]) ** 2 + (pts[i * 3 + 1] - c[1]) ** 2 + (pts[i * 3 + 2] - c[2]) ** 2;
      if (d < d2[i]) d2[i] = d;
      sum += d2[i] * wts[i];
    }
    if (!sum) break;
    let rr = rand() * sum, pick = 0;
    for (let i = 0; i < n; i++) { rr -= d2[i] * wts[i]; if (rr <= 0) { pick = i; break; } }
    centers.push([pts[pick * 3], pts[pick * 3 + 1], pts[pick * 3 + 2]]);
  }
  for (let it = 0; it < 30; it++) {
    const acc = centers.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < n; i++) {
      let b = 0, bd = Infinity;
      for (let c = 0; c < centers.length; c++) {
        const C = centers[c];
        const d = (pts[i * 3] - C[0]) ** 2 + (pts[i * 3 + 1] - C[1]) ** 2 + (pts[i * 3 + 2] - C[2]) ** 2;
        if (d < bd) { bd = d; b = c; }
      }
      const a = acc[b], w = wts[i];
      a[0] += pts[i * 3] * w; a[1] += pts[i * 3 + 1] * w; a[2] += pts[i * 3 + 2] * w; a[3] += w;
    }
    let moved = 0;
    for (let c = 0; c < centers.length; c++) {
      const a = acc[c];
      if (!a[3]) continue;
      const nc = [a[0] / a[3], a[1] / a[3], a[2] / a[3]];
      moved += labDist(nc, centers[c]);
      centers[c] = nc;
    }
    if (moved < 0.05) break;
  }
  return centers;
}

// edge-preserving smoothing on Lab (small bilateral filter)
function bilateral(L, A, B, w, h, radius, sigmaC) {
  const oL = new Float32Array(L.length), oA = new Float32Array(L.length), oB = new Float32Array(L.length);
  const inv = 1 / (2 * sigmaC * sigmaC), invS = 1 / (2 * radius * radius);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    let sw = 0, sl = 0, sa = 0, sb = 0;
    for (let dy = -radius; dy <= radius; dy++) {
      const Y = y + dy; if (Y < 0 || Y >= h) continue;
      for (let dx = -radius; dx <= radius; dx++) {
        const X = x + dx; if (X < 0 || X >= w) continue;
        const j = Y * w + X;
        const dc = (L[j] - L[i]) ** 2 + (A[j] - A[i]) ** 2 + (B[j] - B[i]) ** 2;
        const wt = Math.exp(-dc * inv - (dx * dx + dy * dy) * invS);
        sw += wt; sl += L[j] * wt; sa += A[j] * wt; sb += B[j] * wt;
      }
    }
    oL[i] = sl / sw; oA[i] = sa / sw; oB[i] = sb / sw;
  }
  return [oL, oA, oB];
}

// CLAHE on lightness (tiles, clip limit, bilinear blend between tiles)
function clahe(L, w, h, mask, tiles = 6, clip = 2.2, amount = 0.7) {
  const tw = Math.ceil(w / tiles), th = Math.ceil(h / tiles);
  const maps = [];
  for (let ty = 0; ty < tiles; ty++) for (let tx = 0; tx < tiles; tx++) {
    const hist = new Float64Array(101);
    let n = 0;
    for (let y = ty * th; y < Math.min(h, (ty + 1) * th); y++) for (let x = tx * tw; x < Math.min(w, (tx + 1) * tw); x++) {
      const i = y * w + x; if (!mask[i]) continue;
      hist[Math.max(0, Math.min(100, Math.round(L[i])))]++; n++;
    }
    const map = new Float32Array(101);
    if (n < 20) { for (let v = 0; v <= 100; v++) map[v] = v; maps.push(map); continue; }
    const lim = (clip * n) / 101;
    let excess = 0;
    for (let v = 0; v <= 100; v++) if (hist[v] > lim) { excess += hist[v] - lim; hist[v] = lim; }
    for (let v = 0; v <= 100; v++) hist[v] += excess / 101;
    let c = 0;
    let lo = 100, hi = 0;
    for (let v = 0; v <= 100; v++) if (hist[v] > excess / 101 + 1e-9) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    for (let v = 0; v <= 100; v++) { c += hist[v]; map[v] = (c / n) * 100; }
    maps.push(map);
  }
  const out = new Float32Array(L.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!mask[i]) { out[i] = L[i]; continue; }
    const fx = Math.min(tiles - 1, Math.max(0, (x + 0.5) / tw - 0.5)), fy = Math.min(tiles - 1, Math.max(0, (y + 0.5) / th - 0.5));
    const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(tiles - 1, x0 + 1), y1 = Math.min(tiles - 1, y0 + 1);
    const ax = fx - x0, ay = fy - y0;
    const v = Math.max(0, Math.min(100, Math.round(L[i])));
    const m = (tx, ty) => maps[ty * tiles + tx][v];
    const eq = (m(x0, y0) * (1 - ax) + m(x1, y0) * ax) * (1 - ay) + (m(x0, y1) * (1 - ax) + m(x1, y1) * ax) * ay;
    out[i] = L[i] * (1 - amount) + eq * amount;
  }
  return out;
}

const isSkin = (L, a, b) => {
  if (L < 25 || L > 95) return false;
  const c = Math.hypot(a, b), hue = (Math.atan2(b, a) * 180) / Math.PI;
  return c > 9 && c < 50 && hue > 20 && hue < 75 && a > 4;
};

/**
 * Digitize a photo of a person.
 * opts: { widthMm, colors (≤12), detail (0..1), angle (deg), removeBackground (plain bg colour is not sewn) }
 * Returns { objects, widthMm, heightMm }.
 */
export function portraitImage(img, opts = {}) {
  const o = { widthMm: 100, colors: 12, detail: 0.6, angle: 135, removeBackground: true, ...opts };
  o.colors = Math.max(3, Math.min(12, o.colors | 0));
  const aspect = img.height / img.width;
  const heightMm = o.widthMm * aspect;
  // fine grid: 0.42 → 0.26 mm per pixel with detail, never finer than the photo itself
  const mmPerPxWanted = 0.42 - 0.16 * o.detail;
  let w = Math.min(900, Math.max(120, Math.round(o.widthMm / mmPerPxWanted)));
  w = Math.min(w, Math.max(120, img.width * 1.5 | 0));
  let h = Math.max(8, Math.round(w * aspect));
  if (h > 900) { h = 900; w = Math.max(8, Math.round(h / aspect)); }
  const work = resizeImage(img, w, h);
  const mmPerPx = o.widthMm / w;
  const N = w * h;
  const mask = new Uint8Array(N);
  let L = new Float32Array(N), A = new Float32Array(N), B = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const d = work.data;
    if (d[i * 4 + 3] < 128) continue;
    mask[i] = 1;
    const lab = rgbToLab(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
    L[i] = lab[0]; A[i] = lab[1]; B[i] = lab[2];
  }
  // 1. clean-up keeping edges, then local contrast so eyes/mouth/nose shading read
  const rad = Math.max(1, Math.round(0.35 / mmPerPx));
  [L, A, B] = bilateral(L, A, B, w, h, rad, 9);
  L = clahe(L, w, h, mask, 6, 1.7, 0.45);
  // 2. palette: skin and the rest separately, detailed pixels weigh more
  const grad = new Float32Array(N);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    grad[i] = Math.hypot(L[i + 1] - L[i - 1], L[i + w] - L[i - w]);
  }
  const step = Math.max(1, Math.floor(N / 40000));
  const sk = [], skW = [], rest = [], restW = [];
  let nOpaque = 0, nSkin = 0, nDark = 0;
  for (let i = 0; i < N; i += step) {
    if (!mask[i]) continue;
    nOpaque++;
    const wt = 1 + Math.min(3, grad[i] / 12);
    if (isSkin(L[i], A[i], B[i])) { sk.push(L[i], A[i], B[i]); skW.push(wt); nSkin++; }
    else { rest.push(L[i], A[i], B[i]); restW.push(wt); }
    if (L[i] < 22) nDark++;
  }
  let palette = [];
  const skinShare = nSkin / Math.max(1, nOpaque);
  if (skinShare > 0.06 && rest.length) {
    const kS = Math.max(3, Math.min(7, Math.round(o.colors * (0.4 + 0.3 * Math.min(1, skinShare * 2)))));
    palette = kmeansW(sk, skW, kS).concat(kmeansW(rest, restW, Math.max(2, o.colors - kS)));
  } else palette = kmeansW(sk.concat(rest), skW.concat(restW), o.colors);
  // a real dark for the eyes, brows and nostrils
  if (nDark > nOpaque * 0.002 && Math.min(...palette.map((c) => c[0])) > 24) {
    let sL = 0, sA = 0, sB = 0, n = 0;
    for (let i = 0; i < N; i += step) if (mask[i] && L[i] < 22) { sL += L[i]; sA += A[i]; sB += B[i]; n++; }
    // replace the colour closest to another colour (it is the least missed)
    let worst = 0, wd = Infinity;
    palette.forEach((c, i) => palette.forEach((d, j) => { if (i !== j) { const dd = labDist(c, d); if (dd < wd) { wd = dd; worst = i; } } }));
    palette[worst] = [sL / n, sA / n, sB / n];
  }
  // merge near-identical colours
  for (let i = palette.length - 1; i >= 0; i--) for (let j = 0; j < i; j++) if (labDist(palette[i], palette[j]) < 3.5) { palette.splice(i, 1); break; }
  // 3. labels on the fine grid (lightness counts a bit more: shading is what reads)
  // Between two neighbouring tones the pixels alternate in thin bands that run along the stitch
  // direction (like a hand embroiderer blending shades), so shading looks smooth instead of patchy.
  let labels = new Int16Array(N).fill(-1);
  const ang = (o.angle * Math.PI) / 180, ca = Math.cos(ang), sa = Math.sin(ang);
  const period = Math.max(2, 1.3 / mmPerPx); // band pair width ≈1.3 mm
  for (let i = 0; i < N; i++) {
    if (!mask[i]) continue;
    let b = 0, bd = Infinity, b2 = -1, bd2 = Infinity;
    for (let c = 0; c < palette.length; c++) {
      const C = palette[c];
      const d = 1.6 * (L[i] - C[0]) ** 2 + (A[i] - C[1]) ** 2 + (B[i] - C[2]) ** 2;
      if (d < bd) { bd2 = bd; b2 = b; bd = d; b = c; } else if (d < bd2) { bd2 = d; b2 = c; }
    }
    if (o.blend === true && b2 >= 0 && labDist(palette[b], palette[b2]) < 22) {
      // how far between the two tones this pixel is (0 = exactly b, 0.5 = halfway)
      const t = Math.sqrt(bd) / (Math.sqrt(bd) + Math.sqrt(bd2));
      const x = i % w, y = (i - x) / w;
      const u = (((x * -sa + y * ca) / period) % 1 + 1) % 1; // position across the bands
      if (t > 0.28 && u < (t - 0.28) * 1.6) b = b2;
    }
    labels[i] = b;
  }
  labels = modeFilter(labels, w, h, 1);
  // tiny islands of a tone cost a thread cut each and add nothing – they are merged into their
  // neighbours; small DARK spots (pupils, nostrils, the corner of a smile) are kept
  const minArea = 0.5 - 0.35 * o.detail; // mm², smallest dark feature
  const bigArea = 3.6 - 2 * o.detail;  // mm², smallest island of any other tone
  const fine = removeSmallRegions(labels, w, h, Math.max(2, Math.round(minArea / (mmPerPx * mmPerPx))));
  labels = removeSmallRegions(fine, w, h, Math.max(3, Math.round(bigArea / (mmPerPx * mmPerPx))));
  const darkTone = palette.map((c) => c[0] < 32);
  for (let i = 0; i < N; i++) if (fine[i] >= 0 && darkTone[fine[i]] && labels[i] !== fine[i]) labels[i] = fine[i];
  // 4. background: a plain photo background (most of the border) is not sewn
  const used = new Map();
  for (let i = 0; i < N; i++) if (labels[i] >= 0) used.set(labels[i], (used.get(labels[i]) || 0) + 1);
  let bg = null;
  if (o.removeBackground) {
    const bc = new Map(); let bn = 0;
    const add = (i) => { if (labels[i] >= 0) { bc.set(labels[i], (bc.get(labels[i]) || 0) + 1); bn++; } };
    for (let x = 0; x < w; x++) { add(x); add((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { add(y * w); add(y * w + w - 1); }
    for (const [l, n] of bc) if (n > bn * 0.45) bg = l;
    if (bg !== null) {
      // only the background area touching the border goes – the same colour inside the person stays
      const { comp, info } = components(labels, w, h);
      const edgeComps = new Set();
      for (let x = 0; x < w; x++) { edgeComps.add(comp[x]); edgeComps.add(comp[(h - 1) * w + x]); }
      for (let y = 0; y < h; y++) { edgeComps.add(comp[y * w]); edgeComps.add(comp[y * w + w - 1]); }
      for (let i = 0; i < N; i++) if (labels[i] === bg && edgeComps.has(comp[i]) && info[comp[i]].size > N * 0.02) labels[i] = -1;
      // little islands left floating in the removed background (bits of the backdrop) go too
      const cc = components(labels, w, h);
      const edgeN = new Map();
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x, c = cc.comp[i];
        if (labels[i] < 0 || cc.info[c].size > N * 0.01) continue;
        let e = edgeN.get(c); if (!e) edgeN.set(c, (e = [0, 0]));
        for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
          if (j < 0) { e[0]++; continue; }
          if (cc.comp[j] === c) continue;
          if (labels[j] < 0) e[0]++; else e[1]++;
        }
      }
      for (let i = 0; i < N; i++) { const e = edgeN.get(cc.comp[i]); if (e && e[0] > (e[0] + e[1]) * 0.6) labels[i] = -1; }
      used.clear();
      for (let i = 0; i < N; i++) if (labels[i] >= 0) used.set(labels[i], (used.get(labels[i]) || 0) + 1);
    }
  }
  // 5. regions → shapes, sewn lightest first, darkest last
  const order = [...used.keys()].sort((a, b) => palette[b][0] - palette[a][0]);
  const objects = [];
  for (const l of order) {
    const m = new Uint8Array(N);
    for (let i = 0; i < N; i++) m[i] = labels[i] === l ? 1 : 0;
    const dt = distanceTransform(m, w, h);
    const rings = traceMask(m, w, h).map((r) => {
      let pts = densifyRing(r, 1);
      pts = smoothRing(pts, 1);
      pts = smoothRing(pts, 1, -2);
      pts = pts.map((p) => ({ x: p.x * mmPerPx, y: p.y * mmPerPx }));
      return simplifyRing(pts, mmPerPx * 0.25);
    });
    const shapes = ringsToShapes(rings).filter((s) => shapeArea(s) > minArea * 0.4);
    if (!shapes.length) continue;
    const { comp } = components(Uint8Array.from(m), w, h);
    const peak = new Map();
    for (let i = 0; i < N; i++) if (m[i]) { const c = comp[i], cur = peak.get(c); if (!cur || dt[i] > cur.d) peak.set(c, { d: dt[i], i }); }
    const peaks = [...peak.values()].map((v) => ({ d: v.d, x: ((v.i % w) + 0.5) * mmPerPx, y: (Math.floor(v.i / w) + 0.5) * mmPerPx }));
    for (const s of shapes) {
      const bb = ringBounds(s.outer);
      let best = 0;
      for (const pk of peaks) if (pk.x >= bb.minX && pk.x <= bb.maxX && pk.y >= bb.minY && pk.y <= bb.maxY && pk.d > best && pointInShape(pk.x, pk.y, s)) best = pk.d;
      s.width = best ? best * 2 * mmPerPx : null;
    }
    const [R, G, Bc] = labToRgb(...palette[l]);
    objects.push({
      id: newId(), type: 'region', name: 'דיוקן – גוון ' + (objects.length + 1), color: rgbToHex(R, G, Bc), shapes,
      // the same stitch direction for every tone so they blend like brush strokes; short stitches for detail
      stitch: { kind: 'fill', angle: (o.angle * Math.PI) / 180, stitchLength: 2.6, portrait: true }, visible: true,
    });
  }
  return { objects, widthMm: o.widthMm, heightMm };
}
