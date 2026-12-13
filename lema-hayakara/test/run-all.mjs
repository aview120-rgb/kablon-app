// Engine test-suite: run with `npm test`. Writes sample files to test/out for format validation.
import fs from 'fs';
import assert from 'assert/strict';
import { fileURLToPath } from 'url';
import { makeImage } from '../src/engine/raster.js';
import { lineArt, isLineDrawing } from '../src/engine/lineart.js';
import { digitizeImage, compileDesign, toPattern, designStats, centerObjects, patternToObjects, mergeSimilarColors, transformObjects, designBounds } from '../src/engine/design.js';
import { writeDST, writePES, writeJEF, writeEXP, readDST, readEXP, STITCH, COLOR, JUMP } from '../src/engine/formats.js';
import { setFontLoader, textToShapes } from '../src/engine/text.js';
import { photoLines } from '../src/engine/photo.js';

import { readPES, readJEF } from '../src/engine/formats.js';
import { LIBRARY, libraryShapes, outlineBand } from '../src/engine/library.js';
import { makeBackground } from '../src/engine/background.js';
import { satinShape } from '../src/engine/satin.js';
import { rasterizeRings } from '../src/engine/vector.js';
import { portraitImage } from '../src/engine/portrait.js';
const OUT = fileURLToPath(new URL('./out/', import.meta.url));
fs.mkdirSync(OUT, { recursive: true });
setFontLoader(async (f) => fs.readFileSync(new URL('../public/fonts/' + f, import.meta.url)));
let passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log('✓', name); }
  catch (e) { console.error('✗', name, '\n ', e.stack); process.exitCode = 1; }
};
function logo() {
  const W = 400, H = 300, img = makeImage(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let c = [255, 255, 255];
    const r = Math.hypot(x - 140, y - 150);
    if (r < 110) c = [220, 30, 40];
    if (r < 60) c = [255, 255, 255];
    if (r < 40) c = [20, 60, 200];
    if (x > 270 && x < 380 && y > 60 && y < 75) c = [20, 20, 20];
    if (Math.abs(x - 330) + Math.abs(y - 180) < 40) c = [30, 160, 60];
    img.data.set([...c, 255], (y * W + x) * 4);
  }
  return img;
}
const maxStep = (st) => { let m = 0; for (let i = 1; i < st.length; i++) if (st[i][2] === STITCH && st[i - 1][2] === STITCH) m = Math.max(m, Math.hypot(st[i][0] - st[i - 1][0], st[i][1] - st[i - 1][1])); return m; };

await test('logo digitizes into the right colours', () => {
  const d = digitizeImage(logo(), { widthMm: 100, colors: 5 });
  assert.equal(d.objects.length, 4, 'red, blue, black, green (white background skipped)');
  const c = compileDesign(centerObjects(d.objects));
  const s = designStats(c);
  assert.ok(s.stitches > 2000 && s.stitches < 8000, 'stitch count ' + s.stitches);
  assert.equal(s.colors, 4);
  assert.ok(s.longest <= 7.01, 'no stitch longer than 7mm');
  fs.writeFileSync(OUT + 'logo.dst', writeDST(toPattern(c, { name: 'logo' })));
  fs.writeFileSync(OUT + 'logo.pes', writePES({ ...toPattern(c), colors: c.blocks.map((b) => b.color) }));
  fs.writeFileSync(OUT + 'logo.jef', writeJEF({ ...toPattern(c), colors: c.blocks.map((b) => b.color) }));
  fs.writeFileSync(OUT + 'logo.exp', writeEXP(toPattern(c)));
});

await test('DST round trip keeps stitches, colours and size', () => {
  const d = digitizeImage(logo(), { widthMm: 80, colors: 5 });
  const c = compileDesign(centerObjects(d.objects));
  const pat = toPattern(c);
  const back = readDST(writeDST(pat));
  const n1 = pat.stitches.filter((s) => s[2] === STITCH).length;
  const n2 = back.stitches.filter((s) => s[2] === STITCH).length;
  assert.ok(Math.abs(n1 - n2) <= 2, `${n1} vs ${n2}`);
  assert.equal(back.stitches.filter((s) => s[2] === COLOR).length, c.blocks.length - 1);
  assert.ok(maxStep(back.stitches) <= 121, 'max DST step');
  const objs = patternToObjects(back, ['#000000']);
  assert.equal(objs.length, c.blocks.length);
});

await test('EXP round trip', () => {
  const c = compileDesign(centerObjects(digitizeImage(logo(), { widthMm: 60, colors: 4 }).objects));
  const back = readEXP(writeEXP(toPattern(c)));
  assert.ok(back.stitches.filter((s) => s[2] === STITCH).length > 1000);
});

await test('Hebrew, mixed scripts and emoji text', async () => {
  for (const [t, o] of [['שלום אמא', { font: 'rubik' }], ['Mazal Tov מזל טוב 123', { font: 'heebo' }], ['مرحبا 你好 नमस्ते Привет', { font: 'notosans' }], ['אמא ❤ 😀', { font: 'secular' }]]) {
    const r = await textToShapes(t, { ...o, heightMm: 12 });
    assert.ok(r.shapes.length >= 4, t + ' shapes ' + r.shapes.length);
    assert.ok(r.heightMm > 10.5 && r.heightMm < 17, 'height ' + r.heightMm); // letter height = plain letter; ל/ק/l reach beyond it
    const c = compileDesign([{ id: 't', color: '#000000', shapes: r.shapes, stitch: { kind: 'auto' } }]);
    assert.ok(designStats(c).stitches > 200);
  }
  const arc = await textToShapes('לאמא היקרה', { heightMm: 10, arc: 140 });
  assert.ok(arc.heightMm > 12, 'arc makes the block taller');
});

await test('photo line shading', () => {
  const W = 200, H = 150, img = makeImage(W, H);
  for (let i = 0; i < W * H; i++) { const v = (i % W) * 255 / W; img.data.set([v, v, v, 255], i * 4); }
  const p = photoLines(img, { widthMm: 80 });
  const c = compileDesign(centerObjects(p.objects));
  assert.ok(designStats(c).stitches > 1500);
  fs.writeFileSync(OUT + 'photo.dst', writeDST(toPattern(c)));
});

await test('merge colours to 12 needles and scaling', () => {
  const objs = Array.from({ length: 20 }, (_, i) => ({ id: 'o' + i, color: '#' + ((i * 0x0c0a05 + 0x101010) & 0xffffff).toString(16).padStart(6, '0'), shapes: [{ outer: [{ x: i * 5, y: 0 }, { x: i * 5 + 4, y: 0 }, { x: i * 5 + 4, y: 4 }, { x: i * 5, y: 4 }], holes: [] }] }));
  const m = mergeSimilarColors(objs, 12);
  assert.equal(new Set(m.map((o) => o.color)).size, 12);
  const b0 = designBounds(objs), b1 = designBounds(transformObjects(objs, { scale: 2 }));
  assert.ok(Math.abs(b1.w - b0.w * 2) < 1e-6);
});


// ---- new features ----

await test('turning satin: one continuous column per stroke, full coverage', async () => {
  const r = await textToShapes('ל', { font: 'rubik', heightMm: 25 });
  const s = r.shapes[0];
  const sat = satinShape(s, { satinSpacing: 0.4, pullComp: 0.2 });
  assert.ok(sat && sat.runs.length >= 1 && sat.runs.length <= 3, 'columns ' + (sat && sat.runs.length));
  const c = compileDesign([{ id: 't', color: '#000000', shapes: r.shapes, stitch: { kind: 'auto' } }]);
  const st = designStats(c);
  assert.ok(st.longest < 7.1, 'no over-long stitch');
  assert.ok(st.stitches > 150, "stitches " + st.stitches);
});

await test('PES / JEF round trip keeps every colour step', () => {
  const c = compileDesign(centerObjects(digitizeImage(logo(), { widthMm: 60, colors: 5 }).objects));
  const pat = { ...toPattern(c), colors: c.blocks.map((b) => b.color) };
  for (const [w, r] of [[writePES, readPES], [writeJEF, readJEF]]) {
    const back = r(w(pat));
    assert.equal(back.stitches.filter((s) => s[2] === COLOR).length, c.blocks.length - 1);
    assert.ok(back.stitches.filter((s) => s[2] === STITCH).length > 1000);
  }
});

await test('shapes library: every shape stitches', () => {
  for (const it of LIBRARY) {
    const sh = libraryShapes(it.id, 30);
    assert.ok(sh.length >= 1, it.id);
    const c = compileDesign([{ id: it.id, color: '#aa0000', shapes: sh, stitch: { kind: 'auto' } }]);
    assert.ok(designStats(c).stitches > 100, it.id);
  }
});

await test('appliqué makes three steps with stops, outline band has no stray frame', () => {
  const sh = libraryShapes('heart', 60);
  const c = compileDesign([{ id: 'a', color: '#2266aa', shapes: sh, applique: { width: 3 } }]);
  assert.equal(c.blocks.length, 3);
  const band = outlineBand(sh, 3, 0.6);
  const b = designBounds([{ shapes: band }]);
  const h = designBounds([{ shapes: sh }]);
  assert.ok(b.w < h.w + 4, 'band hugs the heart (no frame around the image)');
});

await test('background with knock-out and border', async () => {
  const r = await textToShapes('טלית', { font: 'frank', heightMm: 20, weight: 900 });
  const t = { id: 't', color: '#1a2a6c', shapes: r.shapes, stitch: { kind: 'auto' } };
  const bg = makeBackground([t], { shape: 'rect', margin: 6, color: '#d9c7a0', border: true, borderColor: '#1f5f8b', borderWidth: 3.5 });
  assert.equal(bg.length, 2);
  const c = compileDesign([...bg, t]);
  assert.equal(c.blocks.length, 3);
  fs.writeFileSync(OUT + 'talit.dst', writeDST(toPattern(c)));
});

await test('arc text: letters keep their exact shape; embolden thickens any font; tight spacing', async () => {
  const { shapeArea } = await import('../src/engine/geom.js');
  const areas = (r) => r.shapes.map((s) => shapeArea(s)).sort((a, b) => a - b);
  const flat = await textToShapes('שלום', { font: 'rubik', heightMm: 20 });
  for (const o of [{ shape: 'arc', arc: 200 }, { shape: 'arc', arc: -200 }, { shape: 'circle', circleDiameter: 50 }]) {
    const arc = await textToShapes('שלום', { font: 'rubik', heightMm: 20, ...o });
    const a = areas(arc), f = areas(flat);
    assert.equal(a.length, f.length, 'same letters');
    a.forEach((x, i) => assert.ok(Math.abs(x - f[i]) / f[i] < 0.04, JSON.stringify(o) + ' letter area changed ' + f[i].toFixed(1) + ' -> ' + x.toFixed(1)));
  }
  // embolden works on a single-weight font, keeps the height, keeps letters apart
  const thin = await textToShapes('שלום', { font: 'vilna', weight: 400, heightMm: 20 });
  const fat = await textToShapes('שלום', { font: 'vilna', weight: 400, heightMm: 20, embolden: 100 });
  const sum = (r) => r.shapes.reduce((t, s) => t + shapeArea(s), 0);
  assert.ok(sum(fat) > sum(thin) * 1.4, 'thicker ' + sum(thin).toFixed(0) + ' -> ' + sum(fat).toFixed(0));
  assert.ok(Math.abs(fat.heightMm - thin.heightMm) < 2.5, 'height kept ' + thin.heightMm.toFixed(1) + ' / ' + fat.heightMm.toFixed(1));
  assert.equal(fat.shapes.length, thin.shapes.length, 'letters stay apart');
  // tighter letters than before (-40%)
  const tight = await textToShapes('שלום', { font: 'rubik', heightMm: 20, letterSpacing: -0.4 });
  assert.ok(tight.widthMm < flat.widthMm * 0.85, 'tight spacing ' + flat.widthMm.toFixed(1) + ' -> ' + tight.widthMm.toFixed(1));
});

await test('continuous column: no jumps inside a letter, heads filled neatly; straight-line STaM font', async () => {
  for (const [font, weight] of [['frank', 700], ['vilna', 400], ['stamashk', 400], ['rubik', 400], ['stamblock', 400], ['imaphoto', 400]]) {
    let inner = 0;
    for (const H of [12, 20, 28]) {
    const r = await textToShapes('שלום אמא אבגדהוזחטיכלמנסעפצקרשת', { font, heightMm: H, weight });
    for (const sh of r.shapes) {
      const c = compileDesign([{ id: 't', type: 'text', color: '#000', shapes: [sh], stitch: { kind: 'column' } }]);
      inner += c.blocks.reduce((t, b) => t + b.points.filter((p, i) => i > 0 && p.j).length, 0);
      assert.ok(designStats(c).longest < 7.6, font + ' long stitch ' + designStats(c).longest);
    }
    }
    assert.equal(inner, 0, font + ' jumps inside letters');
  }
});

function ringArea(r) { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p.x * q.y - q.x * p.y; } return a / 2; }

await test('same letter height for every word, straight or arched; strong thickening keeps holes and covers every part', async () => {
  const hOf = (sh) => { let a = Infinity, b = -Infinity; for (const p of sh.outer) { a = Math.min(a, p.y); b = Math.max(b, p.y); } return b - a; };
  for (const font of ['rubik', 'vilna', 'frank', 'imaphoto']) {
    const plain = await textToShapes('ס', { font, heightMm: 20 });
    const withL = await textToShapes('סלק', { font, heightMm: 20 }); // ל and ק reach beyond the plain letters
    const arc = await textToShapes('ססס', { font, heightMm: 20, shape: 'arc', arc: 120 });
    const h0 = hOf(plain.shapes[0]);
    assert.ok(Math.abs(h0 - 20) < 0.6, font + ' plain letter is 2 cm: ' + h0);
    const sIn = withL.shapes.reduce((m, sh) => (sh.holes.length ? sh : m), null);
    assert.ok(Math.abs(hOf(sIn) - h0) < 0.3, font + ' ס keeps its size next to ל/ק');
    for (const sh of arc.shapes) {
        const ar = (r) => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p.x * q.y - q.x * p.y; } return Math.abs(a / 2); };
      const a0 = ar(plain.shapes[0].outer) - plain.shapes[0].holes.reduce((t, x) => t + ar(x), 0);
      const a1 = ar(sh.outer) - sh.holes.reduce((t, x) => t + ar(x), 0);
      assert.ok(Math.abs(a1 / a0 - 1) < 0.04, font + ' arched letter keeps its size ' + (a1 / a0).toFixed(3));
    }
  }
  for (const font of ['rubik', 'vilna', 'imaphoto']) {
    const b = await textToShapes('ס', { font, heightMm: 20, embolden: 100 });
    assert.equal(b.shapes.length, 1); assert.equal(b.shapes[0].holes.length, 1, font + ' bold ס keeps its hole');
    const sh = await textToShapes('ש', { font, heightMm: 20, embolden: 100 });
    assert.ok(sh.shapes.every((s2) => s2.bold), 'bold letters are filled evenly');
    const c = compileDesign([{ id: 't', type: 'text', color: '#000', shapes: sh.shapes, stitch: { kind: 'auto' } }]);
    assert.ok(designStats(c).longest < 7.6);
  }
});

await test("mum's photographed letters: all 27 letters present, filled, keep the drawn proportions", async () => {
  const ab = 'אבגדהוזחטיכךלמםנןסעפףצץקרשת';
  for (const ch of ab) {
    const r = await textToShapes(ch, { font: 'imaphoto', heightMm: 20 });
    assert.ok(r.shapes.length >= 1 && r.shapes.length <= 4, ch + ' parts ' + r.shapes.length);
    const area = r.shapes.reduce((t, sh) => t + Math.abs(ringArea(sh.outer)) - sh.holes.reduce((u, h) => u + Math.abs(ringArea(h)), 0), 0);
    assert.ok(area > r.widthMm * r.heightMm * 0.15, ch + ' is filled, not an outline');
  }
  const s = await textToShapes('ס', { font: 'imaphoto', heightMm: 20 });
  assert.equal(s.shapes[0].holes.length, 1, 'ס keeps its hole');
  const w = await textToShapes('050-1234567 שלום', { font: 'imaphoto', heightMm: 12 });
  assert.ok(w.shapes.length >= 15, 'digits come from the fallback font');
});

await test('text shapes: arc, circle, wave, vertical, slant – and real STaM font', async () => {
  const flat = await textToShapes('לאמא היקרה', { font: 'rubik', heightMm: 15 });
  for (const o of [{ shape: 'arc', arc: 120 }, { shape: 'circle', circleDiameter: 80 }, { shape: 'circle', circleDiameter: 80, circleBottom: true }, { shape: 'wave', waveHeight: 50, waveCount: 1.5 }, { shape: 'vertical' }, { slant: 15 }]) {
    const r = await textToShapes('לאמא היקרה', { font: 'rubik', heightMm: 15, ...o });
    assert.ok(r.shapes.length >= 8, JSON.stringify(o) + ' letters ' + r.shapes.length);
    const c = compileDesign([{ id: 't', color: '#000', shapes: r.shapes, stitch: { kind: 'auto' } }]);
    assert.ok(designStats(c).longest < 7.1);
    if (o.shape === 'vertical') assert.ok(r.heightMm > flat.heightMm * 4 && r.widthMm < flat.widthMm / 3, 'vertical is tall and narrow');
    if (o.shape === 'circle') assert.ok(r.heightMm > flat.heightMm * 1.3, 'circle bends the text');
  }
  const stam = await textToShapes('טלית', { font: 'stamashk', heightMm: 25 });
  assert.equal(stam.shapes.length, 4);
  // vertical stitches: every stitch of a forced 90° fill runs up/down
  const box = [{ outer: [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 20 }, { x: 0, y: 20 }], holes: [], width: 20 }];
  const cv = compileDesign([{ id: 'b', color: '#000', shapes: box, stitch: { kind: 'fill', angle: Math.PI / 2 } }]);
  let sx = 0, sy = 0;
  const pts = cv.blocks[0].points;
  for (let i = 1; i < pts.length; i++) { if (pts[i].j) continue; const dx = Math.abs(pts[i].x - pts[i - 1].x), dy = Math.abs(pts[i].y - pts[i - 1].y); if (dx + dy > 1) { sx += dx; sy += dy; } }
  assert.ok(sy > sx * 3, 'stitches run top to bottom (dy ' + sy.toFixed(0) + ' dx ' + sx.toFixed(0) + ')');
});

await test('logo with thin gold text on white keeps every letter in one colour', async () => {
  // anti-aliased thin letters (like a printed logo): rasterise 4x, then average down
  const t = await textToShapes('Heritage Foundation', { font: 'opensans', heightMm: 6 });
  const res = 0.1; // mm per final pixel
  const { mask, w, h } = rasterizeRings(t.shapes.flatMap((sh) => [sh.outer, ...sh.holes]), res / 4, 16, 'evenodd');
  const W = Math.floor(w / 4), H = Math.floor(h / 4);
  const img = makeImage(W, H);
  const gold = [186, 140, 40];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let c = 0; for (let dy = 0; dy < 4; dy++) for (let dx = 0; dx < 4; dx++) c += mask[(y * 4 + dy) * w + x * 4 + dx];
    const a = c / 16, o = (y * W + x) * 4;
    for (let k = 0; k < 3; k++) img.data[o + k] = Math.round(255 * (1 - a) + gold[k] * a);
    img.data[o + 3] = 255;
  }
  const d = digitizeImage(img, { widthMm: W * res, colors: 3, removeBackground: true, detail: 0.5, mode: 'logo' });
  assert.equal(d.objects.length, 1, 'one thread colour, got ' + d.objects.map((o) => o.color).join(','));
  const letters = t.shapes.length;
  const got = d.objects[0].shapes.length;
  assert.ok(got >= letters - 1, `letters kept: ${got} of ${letters}`);
});

await test('line drawing: only the black lines, one continuous route, page junk removed', () => {
  // a fax-like page: a house drawn with 2px black lines + a "header" text strip at the top edge
  const W = 600, H = 800, img = makeImage(W, H);
  img.data.fill(255);
  const ink = (x, y) => { if (x < 0 || y < 0 || x >= W || y >= H) return; const i = (y * W + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = 0; };
  const line = (x0, y0, x1, y1) => { const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0)); for (let k = 0; k <= n; k++) { const x = Math.round(x0 + ((x1 - x0) * k) / n), y = Math.round(y0 + ((y1 - y0) * k) / n); ink(x, y); ink(x + 1, y); ink(x, y + 1); } };
  const rect = (x0, y0, x1, y1) => { line(x0, y0, x1, y0); line(x1, y0, x1, y1); line(x1, y1, x0, y1); line(x0, y1, x0, y0); };
  rect(100, 300, 500, 700); line(100, 300, 300, 150); line(300, 150, 500, 300); rect(250, 520, 350, 700); rect(150, 380, 230, 460); rect(370, 380, 450, 460);
  for (let k = 0; k < 6; k++) { line(120 + k * 60, 330, 120 + k * 60, 360); } // a row of small marks
  for (let x = 20; x < 200; x += 14) rect(x, 8, x + 8, 20); // fax header near the top edge
  assert.ok(isLineDrawing(img), 'detected as a line drawing');
  const r = lineArt(img, { widthMm: 120 });
  const lines = r.objects.find((o) => o.lineArt);
  assert.ok(lines && lines.points.length > 200, 'stitches made');
  assert.ok(r.objects.every((o) => o.color === '#000000'), 'black only – white is never stitched');
  assert.ok(r.heightMm > 160 && r.heightMm < 169, 'header removed and page cropped to the drawing (height ' + r.heightMm.toFixed(1) + ')');
  // the drawing has 9 separate pieces (house, 2 windows, 6 marks) – about one trim each, no more
  assert.ok(r.stats.trims <= 10, 'few trims: ' + r.stats.trims);
  const c = compileDesign(r.objects);
  assert.equal(c.blocks.length, 1);
  assert.ok(designStats(c).longest < 7.1);
  // rotated a quarter turn: width and height swap
  const q = lineArt(img, { widthMm: 120, rotate: 90 });
  assert.ok(q.heightMm < 100 && q.heightMm > 80, 'rotated (height ' + q.heightMm.toFixed(1) + ')');
});

await test('multi-hooping: every part fits the hoop, together they cover the design, crosses match', async () => {
  const { suggestCuts, splitDesign, MARK_COLOR } = await import('../src/engine/split.js');
  const t = await textToShapes('לאמא היקרה', { font: 'rubik', heightMm: 50, weight: 700 });
  const move = (s, dx, dy) => ({ ...s, outer: s.outer.map((p) => ({ x: p.x + dx, y: p.y + dy })), holes: s.holes.map((h) => h.map((p) => ({ x: p.x + dx, y: p.y + dy }))) });
  const heart = libraryShapes('heart', 60).map((s) => move(s, 0, 60));
  const objs = [{ id: 't', type: 'text', color: '#1b2a6b', shapes: t.shapes.map((s) => move(s, -t.widthMm / 2, -25)), stitch: { kind: 'auto' } }, { id: 'h', color: '#c8102e', shapes: heart, stitch: { kind: 'auto' } }];
  const hoop = { w: 150, h: 150, shape: 'round' };
  const { xs, ys } = suggestCuts(objs, hoop, 10);
  const r = splitDesign(objs, {}, { hoop, xs, ys, overlap: 10 });
  assert.ok(r.parts.length >= 4, 'parts ' + r.parts.length);
  const R = (150 - 10) / 2; // usable radius of a 15 cm round hoop (5 mm safety margin)
  for (const p of r.parts) {
    assert.ok(p.fits, 'part ' + p.index + ' fits');
    for (const b of p.blocks) for (const q of b.points) assert.ok(Math.hypot(q.x, q.y) <= R + 0.01, `part ${p.index} stitch inside the round hoop`);
    assert.equal(p.blocks[0].color, MARK_COLOR, 'crosses are the first colour step');
    assert.ok(p.blocks.slice(1).every((b) => b.color !== MARK_COLOR));
  }
  // coverage: the stitches of all parts (back in place) cover the original shapes
  const res = 1;
  const b = designBounds(objs);
  const W = Math.ceil(b.w / res) + 3, H = Math.ceil(b.h / res) + 3;
  const want = new Uint8Array(W * H), got = new Uint8Array(W * H);
  const { pointInShape } = await import('../src/engine/geom.js');
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const px = b.minX + (x + 0.5) * res, py = b.minY + (y + 0.5) * res;
    if (objs.some((o) => o.shapes.some((s) => pointInShape(px, py, s)))) want[y * W + x] = 1;
  }
  for (const p of r.parts) for (const bl of p.blocks.slice(1)) {
    for (let i = 1; i < bl.points.length; i++) {
      const a = bl.points[i - 1], c = bl.points[i];
      if (c.j) continue;
      const n = Math.max(1, Math.ceil(Math.hypot(c.x - a.x, c.y - a.y) / (res / 2)));
      for (let k = 0; k <= n; k++) {
        const x = Math.floor((a.x + ((c.x - a.x) * k) / n + p.offset.x - b.minX) / res), y = Math.floor((a.y + ((c.y - a.y) * k) / n + p.offset.y - b.minY) / res);
        if (x >= 0 && y >= 0 && x < W && y < H) got[y * W + x] = 1;
      }
    }
  }
  let need = 0, hit = 0;
  for (let i = 0; i < W * H; i++) if (want[i]) { need++; if (got[i]) hit++; }
  assert.ok(hit / need > 0.97, 'covered ' + (hit / need).toFixed(3));
  // every cross sits at the same fabric spot in both parts that share it
  for (const m of r.marks) {
    const owners = r.parts.filter((p) => p.marks.some((q) => Math.abs(q.x - m.x) < 1e-9 && Math.abs(q.y - m.y) < 1e-9));
    for (const p of owners) {
      const q = p.marks.find((z) => Math.abs(z.x - m.x) < 1e-9 && Math.abs(z.y - m.y) < 1e-9);
      assert.ok(Math.abs(q.local.x + p.offset.x - m.x) < 1e-9 && Math.abs(q.local.y + p.offset.y - m.y) < 1e-9);
      // and the cross centre is really stitched in that part
      assert.ok(p.blocks[0].points.some((s) => Math.abs(s.x - q.local.x) < 0.01 && Math.abs(s.y - q.local.y) < 0.01), 'cross centre stitched');
    }
  }
  // the files can be written
  const back = readDST(writeDST(toPattern({ blocks: r.parts[0].blocks })));
  assert.ok(back.stitches.filter((s) => s[2] === STITCH).length > 100);
});

await test('portrait: a shaded face keeps its dark eyes, skin tones, ≤12 colours, no long stitches', () => {
  // synthetic portrait: grey backdrop, a shaded skin oval, two dark eyes and a mouth
  const W = 360, H = 440;
  const img = makeImage(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4;
    let c = [205, 200, 196];
    const fx = (x - 180) / 120, fy = (y - 210) / 160;
    if (fx * fx + fy * fy < 1) {
      const shade = 0.75 + 0.25 * (1 - (x / W)); // light from the left
      c = [232 * shade, 184 * shade, 150 * shade];
      for (const ex of [135, 225]) if (((x - ex) / 18) ** 2 + ((y - 180) / 10) ** 2 < 1) c = [40, 30, 28];
      if (((x - 180) / 45) ** 2 + ((y - 290) / 9) ** 2 < 1) c = [150, 60, 60];
    }
    img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = 255;
  }
  const t = Date.now();
  const d = portraitImage(img, { widthMm: 80 });
  const ms = Date.now() - t;
  assert.ok(ms < 8000, 'took ' + ms + 'ms');
  assert.ok(d.objects.length >= 3 && d.objects.length <= 12, 'colours ' + d.objects.length);
  const lab = (hex) => { const v = parseInt(hex.slice(1), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; };
  assert.ok(d.objects.some((o) => Math.max(...lab(o.color)) < 90), 'a dark tone for the eyes');
  // the plain backdrop is not sewn
  assert.ok(!d.objects.some((o) => { const [r, g, b] = lab(o.color); return Math.abs(r - 205) < 12 && Math.abs(g - 200) < 12 && Math.abs(b - 196) < 12; }), 'backdrop left out');
  const c = compileDesign(centerObjects(d.objects));
  assert.ok(designStats(c).longest <= 7.05, 'longest ' + designStats(c).longest);
});

await test('very large designs: 250,000 stitches in one colour do not overflow', () => {
  const pts = [];
  for (let i = 0; i < 250000; i++) pts.push({ x: (i % 500) * 1, y: Math.floor(i / 500) * 1 });
  const objs = [{ id: 'a', color: '#000000', points: pts }, { id: 'b', color: '#000000', points: pts.slice(0, 200000) }];
  const c = compileDesign(objs);
  assert.equal(c.blocks.length, 1);
  assert.ok(c.blocks[0].points.length > 400000);
});

console.log(`\n${passed} tests passed`);