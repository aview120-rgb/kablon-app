// Ready-made shapes (original, drawn with simple geometry) and outline/appliqué helpers.
import { rasterizeRings, shapesFromMask } from './vector.js';
import { distanceTransform } from './raster.js';
import { pointInRing, pushAll } from './geom.js';

const TAU = Math.PI * 2;
const circle = (cx, cy, r, n = 96) => Array.from({ length: n }, (_, i) => ({ x: cx + r * Math.cos((i / n) * TAU), y: cy + r * Math.sin((i / n) * TAU) }));
const ellipse = (cx, cy, rx, ry, n = 96, rot = 0) => Array.from({ length: n }, (_, i) => {
  const t = (i / n) * TAU, x = rx * Math.cos(t), y = ry * Math.sin(t);
  return { x: cx + x * Math.cos(rot) - y * Math.sin(rot), y: cy + x * Math.sin(rot) + y * Math.cos(rot) };
});
const rev = (r) => r.slice().reverse();
const roundRect = (x0, y0, x1, y1, r) => {
  const pts = [];
  const c = (cx, cy, a0) => { for (let k = 0; k <= 12; k++) { const t = a0 + (k / 12) * (Math.PI / 2); pts.push({ x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) }); } };
  c(x1 - r, y0 + r, -Math.PI / 2); c(x1 - r, y1 - r, 0); c(x0 + r, y1 - r, Math.PI / 2); c(x0 + r, y0 + r, Math.PI);
  return pts;
};
const star = (cx, cy, R, r, n, rot = -Math.PI / 2) => Array.from({ length: n * 2 }, (_, i) => {
  const rad = i % 2 ? r : R, t = rot + (i / (n * 2)) * TAU;
  return { x: cx + rad * Math.cos(t), y: cy + rad * Math.sin(t) };
});
const heart = (cx, cy, s) => Array.from({ length: 120 }, (_, i) => {
  const t = (i / 120) * TAU;
  const x = 16 * Math.sin(t) ** 3, y = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t));
  return { x: cx + (x * s) / 17, y: cy + (y * s) / 17 };
});

// Each returns rings in a ~50mm box (nonzero fill; reversed rings make holes).
export const LIBRARY = [
  { id: 'heart', label: 'לב', rings: () => [heart(25, 26, 24)] },
  { id: 'heartframe', label: 'מסגרת לב', rings: () => [heart(25, 26, 24), rev(heart(25, 26.5, 19.5))] },
  { id: 'twohearts', label: 'שני לבבות', rings: () => [heart(18, 24, 15), heart(33, 30, 15)] },
  { id: 'star', label: 'כוכב', rings: () => [star(25, 26, 25, 10, 5)] },
  { id: 'magen', label: 'מגן דוד', rings: () => {
    const tri = (rot) => Array.from({ length: 3 }, (_, i) => ({ x: 25 + 25 * Math.cos(rot + (i / 3) * TAU), y: 25 + 25 * Math.sin(rot + (i / 3) * TAU) }));
    const triIn = (rot) => rev(Array.from({ length: 3 }, (_, i) => ({ x: 25 + 17 * Math.cos(rot + (i / 3) * TAU), y: 25 + 17 * Math.sin(rot + (i / 3) * TAU) })));
    return [tri(-Math.PI / 2), triIn(-Math.PI / 2), tri(Math.PI / 2), triIn(Math.PI / 2)];
  } },
  { id: 'circle', label: 'עיגול', rings: () => [circle(25, 25, 25)] },
  { id: 'ring', label: 'מסגרת עגולה', rings: () => [circle(25, 25, 25), rev(circle(25, 25, 21))] },
  { id: 'oval', label: 'מסגרת אליפסה', rings: () => [ellipse(25, 18, 25, 18), rev(ellipse(25, 18, 21.5, 14.5))] },
  { id: 'rect', label: 'מסגרת מלבן', rings: () => [roundRect(0, 0, 50, 34, 2), rev(roundRect(3.5, 3.5, 46.5, 30.5, 1))] },
  { id: 'rounded', label: 'מסגרת מעוגלת', rings: () => [roundRect(0, 0, 50, 34, 9), rev(roundRect(3.5, 3.5, 46.5, 30.5, 6))] },
  { id: 'double', label: 'מסגרת כפולה', rings: () => [roundRect(0, 0, 50, 34, 7), rev(roundRect(2.5, 2.5, 47.5, 31.5, 5)), roundRect(4.5, 4.5, 45.5, 29.5, 4), rev(roundRect(6.3, 6.3, 43.7, 27.7, 3))] },
  { id: 'flower', label: 'פרח', rings: () => { const r = []; for (let k = 0; k < 6; k++) { const t = (k / 6) * TAU; r.push(ellipse(25 + 13 * Math.cos(t), 25 + 13 * Math.sin(t), 11, 6.5, 64, t)); } r.push(circle(25, 25, 7)); return r; } },
  { id: 'daisy', label: 'חיננית', rings: () => { const r = [circle(25, 25, 8)]; for (let k = 0; k < 12; k++) { const t = (k / 12) * TAU; r.push(ellipse(25 + 15 * Math.cos(t), 25 + 15 * Math.sin(t), 9.5, 3.4, 48, t)); } return r; } },
  { id: 'leaf', label: 'עלה', rings: () => [Array.from({ length: 100 }, (_, i) => { const t = (i / 100) * TAU; return { x: 25 + 24 * Math.cos(t), y: 25 + 11 * Math.sin(t) * Math.abs(Math.cos(t / 2)) * 1.6 }; })] },
  { id: 'crown', label: 'כתר', rings: () => [[{ x: 2, y: 40 }, { x: 0, y: 12 }, { x: 13, y: 25 }, { x: 25, y: 6 }, { x: 37, y: 25 }, { x: 50, y: 12 }, { x: 48, y: 40 }], circle(0, 10, 3, 32), circle(25, 4, 3, 32), circle(50, 10, 3, 32)] },
  { id: 'pomegranate', label: 'רימון', rings: () => [circle(25, 29, 19), [{ x: 18, y: 13 }, { x: 16, y: 4 }, { x: 21, y: 8 }, { x: 25, y: 1 }, { x: 29, y: 8 }, { x: 34, y: 4 }, { x: 32, y: 13 }]] },
  { id: 'moon', label: 'ירח', rings: () => [circle(25, 25, 24)], sub: () => [circle(34, 19, 19)] },
  { id: 'cloud', label: 'ענן', rings: () => [circle(15, 28, 11), circle(27, 21, 14), circle(38, 28, 11), roundRect(8, 26, 44, 39, 6)] },
  { id: 'drop', label: 'טיפה', rings: () => [Array.from({ length: 120 }, (_, i) => { const t = (i / 120) * TAU; return { x: 25 + 27 * Math.sin(t) * Math.sin(t / 2), y: 25 - 24 * Math.cos(t) }; })] },
  { id: 'diamond', label: 'יהלום', rings: () => [[{ x: 25, y: 0 }, { x: 50, y: 25 }, { x: 25, y: 50 }, { x: 0, y: 25 }]] },
  { id: 'paw', label: 'כף רגל', rings: () => [ellipse(25, 33, 13, 11), ellipse(11, 17, 5, 6.5, 48, -0.3), ellipse(20, 10, 5, 6.5), ellipse(30, 10, 5, 6.5), ellipse(39, 17, 5, 6.5, 48, 0.3)] },
  { id: 'banner', label: 'סרט כותרת', rings: () => [[{ x: 0, y: 8 }, { x: 50, y: 8 }, { x: 45, y: 17 }, { x: 50, y: 26 }, { x: 0, y: 26 }, { x: 5, y: 17 }]] },
];

// ---- more helpers for the shapes below
// orient a ring counter-clockwise or clockwise (nonzero fill: same direction = filled, opposite = hole)
const area2 = (r) => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p.x * q.y - q.x * p.y; } return a; };
const pos = (r) => (area2(r) >= 0 ? r : rev(r));
const neg = (r) => (area2(r) < 0 ? r : rev(r));
// a thick line along a polyline (rounded ends), as one filled ring
const stroke = (pts, wd) => {
  const L = [], R = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let tx = b.x - a.x, ty = b.y - a.y; const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
    L.push({ x: pts[i].x - ty * wd / 2, y: pts[i].y + tx * wd / 2 });
    R.push({ x: pts[i].x + ty * wd / 2, y: pts[i].y - tx * wd / 2 });
  }
  const cap = (c, from, to, n = 8) => { const out = []; for (let k = 1; k < n; k++) { const t = from + ((to - from) * k) / n; out.push({ x: c.x + (wd / 2) * Math.cos(t), y: c.y + (wd / 2) * Math.sin(t) }); } return out; };
  const e = pts[pts.length - 1], s = pts[0];
  const ae = Math.atan2(L[L.length - 1].y - e.y, L[L.length - 1].x - e.x), as = Math.atan2(R[0].y - s.y, R[0].x - s.x);
  return pos(L.concat(cap(e, ae, ae - Math.PI), R.reverse(), cap(s, as, as - Math.PI)));
};
const arcPts = (cx, cy, r, a0, a1, n = 40) => Array.from({ length: n + 1 }, (_, i) => { const t = a0 + ((a1 - a0) * i) / n; return { x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) }; });
const leafShape = (cx, cy, len, wid, rot) => Array.from({ length: 60 }, (_, i) => {
  const t = (i / 60) * TAU, x = (len / 2) * Math.cos(t), y = (wid / 2) * Math.sin(t) * (1 - 0.35 * Math.cos(t));
  return { x: cx + x * Math.cos(rot) - y * Math.sin(rot), y: cy + x * Math.sin(rot) + y * Math.cos(rot) };
});
const drop = (cx, cy, w, h) => Array.from({ length: 60 }, (_, i) => { const t = (i / 60) * TAU; return { x: cx + w * Math.sin(t) * Math.sin(t / 2), y: cy - h * Math.cos(t) * 0.55 + h * 0.2 }; });
// cut(...) makes a hole through everything below it; over(...) is drawn after the holes are cut
const cut = (r) => ({ cut: r });
const over = (r) => ({ over: r });
const heartAt = (cx, cy, s, rot = 0) => heart(0, 0, s).map((p) => ({ x: cx + p.x * Math.cos(rot) - p.y * Math.sin(rot), y: cy + p.x * Math.sin(rot) + p.y * Math.cos(rot) }));
const petalHeart = (cx, cy, len, rot) => heart(0, 0, len).map((p) => { const x = p.x, y = -p.y + len * 0.55; return { x: cx + x * Math.cos(rot) - y * Math.sin(rot), y: cy + x * Math.sin(rot) + y * Math.cos(rot) }; });

const MORE_SHAPES = [
  // ---- hearts
  { id: 'heartinheart', label: 'לב בתוך לב', rings: () => [pos(heart(25, 26, 24)), neg(heart(25, 26.6, 19.5)), pos(heart(25, 27, 13))] },
  { id: 'threehearts', label: 'שלושה לבבות', rings: () => [pos(heart(8, 26, 8)), pos(heart(25, 24, 11)), pos(heart(42, 26, 8))] },
  { id: 'heartwings', label: 'לב עם כנפיים', rings: () => {
    const r = [pos(heart(25, 26, 14))];
    for (const side of [-1, 1]) for (let k = 0; k < 4; k++) r.push(pos(ellipse(25 + side * (16 + k * 1.6), 18 + k * 3.6, 11.5 - k * 1.6, 3.3, 40, side * (0.25 + k * 0.16))));
    return r;
  } },
  { id: 'heartcircle', label: 'לבבות במעגל', rings: () => Array.from({ length: 8 }, (_, k) => { const t = (k / 8) * TAU - Math.PI / 2; return pos(heartAt(25 + 19 * Math.cos(t), 25 + 19 * Math.sin(t), 6, t + Math.PI / 2)); }) },
  { id: 'heartballoon', label: 'בלון לב', rings: () => [pos(heart(25, 19, 18)), stroke([{ x: 25, y: 36 }, { x: 22, y: 41 }, { x: 28, y: 46 }, { x: 24, y: 51 }], 1.2)] },
  { id: 'heartarrow', label: 'לב עם חץ', rings: () => [pos(heart(25, 26, 20)), stroke([{ x: 3, y: 42 }, { x: 47, y: 10 }], 1.6), pos([{ x: 51, y: 7 }, { x: 42, y: 9 }, { x: 47, y: 14 }]), pos([{ x: 2, y: 40 }, { x: 0, y: 46 }, { x: 6, y: 44 }])] },
  // ---- flowers and plants
  { id: 'tulip', label: 'צבעוני', rings: () => [pos([{ x: 14, y: 4 }, { x: 20, y: 12 }, { x: 25, y: 3 }, { x: 30, y: 12 }, { x: 36, y: 4 }, { x: 37, y: 18 }, { x: 33, y: 26 }, { x: 25, y: 29 }, { x: 17, y: 26 }, { x: 13, y: 18 }]), stroke([{ x: 25, y: 28 }, { x: 25, y: 52 }], 1.8), pos(leafShape(17, 44, 16, 5, -0.9)), pos(leafShape(33, 41, 15, 5, 0.9))] },
  { id: 'rose', label: 'שושנה', rings: () => {
    const r = [pos(circle(25, 22, 16))];
    const sp = []; for (let i = 0; i <= 120; i++) { const t = i / 120 * 3.3 * TAU, rad = 1.5 + i / 120 * 13; sp.push({ x: 25 + rad * Math.cos(t), y: 22 + rad * Math.sin(t) }); }
    r.push(neg(stroke(sp, 1.1)));
    r.push(stroke([{ x: 25, y: 37 }, { x: 25, y: 54 }], 1.8), pos(leafShape(18, 46, 13, 5, -0.6)), pos(leafShape(32, 48, 13, 5, 0.6)));
    return r;
  } },
  { id: 'sunflower', label: 'חמנייה', rings: () => { const r = [pos(star(25, 25, 25, 12, 16, 0)), neg(circle(25, 25, 11))]; r.push(pos(circle(25, 25, 9))); return r; } },
  { id: 'flower5', label: 'פרח לבבות', rings: () => { const r = []; for (let k = 0; k < 5; k++) { const t = (k / 5) * TAU - Math.PI / 2; r.push(pos(petalHeart(25 + 2 * Math.cos(t), 25 + 2 * Math.sin(t), 12, t + Math.PI / 2))); } r.push(cut(circle(25, 25, 6))); r.push(over(circle(25, 25, 4.2))); return r; } },
  { id: 'blossom', label: 'פריחה', rings: () => { const r = []; for (let k = 0; k < 5; k++) { const t = (k / 5) * TAU - Math.PI / 2; r.push(pos(circle(25 + 13 * Math.cos(t), 25 + 13 * Math.sin(t), 10))); } r.push(cut(circle(25, 25, 5.5))); for (let k = 0; k < 5; k++) { const t = (k / 5) * TAU - Math.PI / 2 + TAU / 10; r.push(over(circle(25 + 3.6 * Math.cos(t), 25 + 3.6 * Math.sin(t), 1.1, 16))); } return r; } },
  { id: 'wreath', label: 'זר עלים', rings: () => { const r = []; for (let k = 0; k < 18; k++) { const t = (k / 18) * TAU; r.push(pos(leafShape(25 + 20 * Math.cos(t), 25 + 20 * Math.sin(t), 10, 4.2, t + Math.PI / 2 + 0.5))); } r.push(pos(circle(25, 25, 18.6, 120)), neg(circle(25, 25, 17.4, 120))); return r; } },
  { id: 'olive', label: 'ענף זית', rings: () => {
    const stem = arcPts(25, 55, 44, -Math.PI * 0.78, -Math.PI * 0.22, 60);
    const r = [stroke(stem, 1.4)];
    for (let i = 6; i < 60; i += 8) { const p = stem[i], q = stem[i + 1]; const a = Math.atan2(q.y - p.y, q.x - p.x); for (const sd of [-1, 1]) r.push(pos(leafShape(p.x + Math.cos(a + sd * 1.1) * 4.5, p.y + Math.sin(a + sd * 1.1) * 4.5, 9, 3.4, a + sd * 0.9))); }
    return r;
  } },
  { id: 'clover', label: 'תלתן', rings: () => [pos(heartAt(25, 13, 11, 0)), pos(heartAt(13, 25, 11, -Math.PI / 2)), pos(heartAt(37, 25, 11, Math.PI / 2)), stroke([{ x: 25, y: 26 }, { x: 27, y: 40 }, { x: 32, y: 50 }], 1.8)] },
  // ---- nice things
  { id: 'butterfly', label: 'פרפר', rings: () => [pos(ellipse(14, 17, 13, 10, 60, -0.5)), pos(ellipse(36, 17, 13, 10, 60, 0.5)), pos(ellipse(16, 34, 9, 7, 60, 0.6)), pos(ellipse(34, 34, 9, 7, 60, -0.6)), neg(ellipse(13, 17, 5, 3.5, 40, -0.5)), neg(ellipse(37, 17, 5, 3.5, 40, 0.5)), pos(ellipse(25, 26, 2.3, 15, 40)), stroke([{ x: 24, y: 12 }, { x: 19, y: 3 }], 0.9), stroke([{ x: 26, y: 12 }, { x: 31, y: 3 }], 0.9)] },
  { id: 'dove', label: 'יונה', rings: () => [pos(ellipse(24, 30, 17, 9, 60, -0.15)), pos(circle(40, 22, 6)), pos([{ x: 45, y: 21 }, { x: 52, y: 23 }, { x: 45, y: 25 }]), pos([{ x: 9, y: 30 }, { x: 0, y: 24 }, { x: 2, y: 36 }]), pos([{ x: 16, y: 26 }, { x: 22, y: 6 }, { x: 34, y: 2 }, { x: 30, y: 14 }, { x: 33, y: 26 }]), neg(circle(41.5, 20.5, 1.1, 16)), stroke([{ x: 50, y: 24 }, { x: 54, y: 30 }], 1.2), pos(leafShape(55, 33, 7, 3, 1.2))] },
  { id: 'hamsa', label: 'חמסה', rings: () => {
    const r = [pos(roundRect(10, 22, 40, 50, 9))];
    const fingers = [[13, 9], [20, 3], [27, 2], [34, 6]];
    for (const [x, y] of fingers) r.push(pos(roundRect(x - 3.2 + 0.5, y, x + 3.2 + 0.5, 30, 3.2)));
    r.push(pos(roundRect(3, 22, 10.5, 40, 3.7)), pos(roundRect(39.5, 22, 47, 40, 3.7)));
    r.push(neg(ellipse(25, 36, 7, 4.2, 48)), pos(circle(25, 36, 2.4, 24)));
    return r;
  } },
  { id: 'sun', label: 'שמש', rings: () => { const r = [pos(circle(25, 25, 12))]; for (let k = 0; k < 12; k++) { const t = (k / 12) * TAU; r.push(pos([{ x: 25 + 14 * Math.cos(t - 0.14), y: 25 + 14 * Math.sin(t - 0.14) }, { x: 25 + 25 * Math.cos(t), y: 25 + 25 * Math.sin(t) }, { x: 25 + 14 * Math.cos(t + 0.14), y: 25 + 14 * Math.sin(t + 0.14) }])); } return r; } },
  { id: 'bow', label: 'פפיון', rings: () => [pos([{ x: 25, y: 20 }, { x: 4, y: 6 }, { x: 0, y: 20 }, { x: 4, y: 34 }]), pos([{ x: 25, y: 20 }, { x: 46, y: 6 }, { x: 50, y: 20 }, { x: 46, y: 34 }]), pos(roundRect(21, 15, 29, 25, 3)), pos([{ x: 22, y: 23 }, { x: 15, y: 42 }, { x: 19, y: 40 }, { x: 21, y: 44 }, { x: 25, y: 25 }]), pos([{ x: 28, y: 23 }, { x: 35, y: 42 }, { x: 31, y: 40 }, { x: 29, y: 44 }, { x: 25, y: 25 }])] },
  { id: 'scroll', label: 'קישוט מפריד', rings: () => {
    const wave = Array.from({ length: 121 }, (_, i) => ({ x: i / 120 * 50, y: 10 + 4 * Math.sin(i / 120 * TAU * 1.5) }));
    const r = [stroke(wave, 1.4)];
    for (const [cx, sgn] of [[0, 1], [50, -1]]) { const sp = []; for (let i = 0; i <= 50; i++) { const t = i / 50 * 1.6 * TAU, rad = 5 - i / 50 * 4; sp.push({ x: cx + sgn * (rad * Math.sin(t)), y: 10 - rad * Math.cos(t) + 5 }); } r.push(stroke(sp, 1.3)); }
    r.push(pos(heart(25, 10.5, 4.5)));
    return r;
  } },
  // ---- Judaica
  { id: 'menorah', label: 'מנורה', rings: () => {
    const r = [stroke([{ x: 25, y: 8 }, { x: 25, y: 44 }], 2.2), pos(roundRect(15, 43, 35, 47, 1.5)), pos(roundRect(19, 40, 31, 44, 1.5))];
    for (const rad of [6, 12, 18]) r.push(stroke(arcPts(25, 8, rad, 0, Math.PI, 40), 1.8));
    for (const x of [7, 13, 19, 25, 31, 37, 43]) r.push(pos(ellipse(x, 4.2, 1.4, 2.6, 24)));
    return r;
  } },
  { id: 'candles', label: 'נרות שבת', rings: () => {
    const r = [];
    for (const x of [15, 35]) { r.push(pos(roundRect(x - 4, 16, x + 4, 46, 1)), pos(drop(x, 9, 3.2, 6.5)), pos(roundRect(x - 7, 44, x + 7, 49, 1.5))); }
    return r;
  } },
  { id: 'cup', label: 'גביע', rings: () => [pos([{ x: 8, y: 2 }, { x: 42, y: 2 }, { x: 40, y: 14 }, { x: 33, y: 23 }, { x: 27, y: 26 }, { x: 27, y: 38 }, { x: 36, y: 44 }, { x: 36, y: 47 }, { x: 14, y: 47 }, { x: 14, y: 44 }, { x: 23, y: 38 }, { x: 23, y: 26 }, { x: 17, y: 23 }, { x: 10, y: 14 }]), neg(roundRect(11, 7, 39, 10, 1.5))] },
  { id: 'magencircle', label: 'מגן דוד במעגל', rings: () => {
    const tri = (rot, R) => Array.from({ length: 3 }, (_, i) => ({ x: 25 + R * Math.cos(rot + (i / 3) * TAU), y: 25 + R * Math.sin(rot + (i / 3) * TAU) }));
    return [pos(circle(25, 25, 25)), neg(circle(25, 25, 22)), pos(tri(-Math.PI / 2, 19)), neg(tri(-Math.PI / 2, 13.5)), pos(tri(Math.PI / 2, 19)), neg(tri(Math.PI / 2, 13.5))];
  } },
];

pushAll(LIBRARY, MORE_SHAPES);

/** Build stitchable shapes for a library item at a given width (mm). */
export function libraryShapes(id, widthMm = 50) {
  const item = LIBRARY.find((x) => x.id === id) || LIBRARY[0];
  const raw = item.rings();
  let rings = raw.filter(Array.isArray);
  const cuts = raw.filter((r) => r && r.cut).map((r) => r.cut);
  const overs = raw.filter((r) => r && r.over).map((r) => r.over);
  rings = rings.concat(overs);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const r of rings) for (const p of r) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
  const k = widthMm / Math.max(1e-6, maxX - minX);
  rings = rings.map((r) => r.map((p) => ({ x: (p.x - (minX + maxX) / 2) * k, y: (p.y - (minY + maxY) / 2) * k })));
  const res = Math.max(0.05, widthMm / 900);
  const kk = (r) => r.map((p) => ({ x: (p.x - (minX + maxX) / 2) * k, y: (p.y - (minY + maxY) / 2) * k }));
  const overK = rings.slice(rings.length - overs.length);
  const baseK = rings.slice(0, rings.length - overs.length);
  const { mask, w, h, ox, oy } = rasterizeRings(rings, res, 3, 'nonzero');
  if (cuts.length) {
    // holes through the shapes below, then the "over" parts on top again
    const cutK = cuts.map(kk);
    const under = new Uint8Array(mask.length);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      const px = ox + (x + 0.5) * res, py = oy + (y + 0.5) * res;
      const inOver = overK.some((r) => pointInRing(px, py, r));
      const inBase = baseK.some((r) => pointInRing(px, py, r));
      if (cutK.some((r) => pointInRing(px, py, r)) && !inOver) mask[i] = 0;
      else if (!inBase && !inOver) mask[i] = 0;
      void under;
    }
  }
  if (item.sub) {
    // subtract cut-out shapes (e.g. the crescent moon) on the same grid
    const sub = item.sub().map((r) => r.map((p) => ({ x: (p.x - (minX + maxX) / 2) * k, y: (p.y - (minY + maxY) / 2) * k })));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      const px = ox + (x + 0.5) * res, py = oy + (y + 0.5) * res;
      if (sub.some((r) => pointInRing(px, py, r))) mask[i] = 0;
    }
  }
  return shapesFromMask(mask, w, h, res, ox, oy, { smooth: 2, minAreaMm2: 0.5, simplify: 0.4 });
}

/** SVG path preview of a library item (for the picker). */
export function librarySvgPath(id) {
  const item = LIBRARY.find((x) => x.id === id);
  const raw = item.rings();
  const rs = raw.filter(Array.isArray).concat(raw.filter((r) => r && r.cut).map((r) => rev(r.cut)), raw.filter((r) => r && r.over).map((r) => r.over), item.sub ? item.sub().map(rev) : []);
  return rs.map((r) => 'M' + r.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join('L') + 'Z').join('');
}

/**
 * A band along the outline of shapes (for satin borders / appliqué cover stitch).
 * widthMm: band width; inside: fraction of the band that lies inside the shape.
 */
export function outlineBand(shapes, widthMm = 3, inside = 0.6) {
  const rings = [];
  for (const s of shapes) rings.push(s.outer, ...s.holes);
  const res = Math.max(0.05, Math.min(0.12, widthMm / 30));
  const pad = Math.ceil((widthMm * 1.2) / res) * 2 + 6;
  const { mask, w, h, ox, oy } = rasterizeRings(rings, res, pad, 'evenodd');
  const din = distanceTransform(mask, w, h);
  const inv = new Uint8Array(w * h);
  for (let i = 0; i < inv.length; i++) inv[i] = mask[i] ? 0 : 1;
  const dout = distanceTransform(inv, w, h);
  const band = new Uint8Array(w * h);
  const a = (widthMm * inside) / res, b = (widthMm * (1 - inside)) / res;
  const edge = Math.ceil(b) + 2; // the image border counts as 'outside' in the distance transform – ignore it
  for (let i = 0; i < band.length; i++) {
    const x = i % w, y = (i - x) / w;
    const nearBorder = x < edge || y < edge || x >= w - edge || y >= h - edge;
    band[i] = mask[i] ? (din[i] <= a ? 1 : 0) : (!nearBorder && dout[i] <= b ? 1 : 0);
  }
  const out = shapesFromMask(band, w, h, res, ox, oy, { smooth: 2, minAreaMm2: 0.3, simplify: 0.4 });
  out.forEach((s) => (s.width = widthMm));
  return out;
}

/** Inset outline (for appliqué placement / tack-down lines). */
export function insetShapes(shapes, mm) {
  const rings = [];
  for (const s of shapes) rings.push(s.outer, ...s.holes);
  const res = 0.08;
  const { mask, w, h, ox, oy } = rasterizeRings(rings, res, 3, 'evenodd');
  const din = distanceTransform(mask, w, h);
  const m2 = new Uint8Array(w * h);
  for (let i = 0; i < m2.length; i++) m2[i] = mask[i] && din[i] * res > mm ? 1 : 0;
  return shapesFromMask(m2, w, h, res, ox, oy, { smooth: 2, minAreaMm2: 0.3, simplify: 0.4 });
}
