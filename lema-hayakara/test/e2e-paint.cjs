// Paint by marking: circle half of a shape -> exactly that half gets the new colour; tap colours a whole part; undo.
const { chromium } = require('playwright');
const out = process.argv[2] || '/tmp/claude-0/shots-paint';
require('fs').mkdirSync(out, { recursive: true });
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 412, height: 860 } });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await p.goto('http://localhost:4173/');
  // a text in one colour is enough to test cutting shapes
  await p.click('[data-start=text]');
  await p.fill('#tv', 'אבא');
  await p.fill('#th', '4');
  await p.click('#ok');
  await p.waitForFunction(() => window.__lema.compiled && window.__lema.compiled.blocks.length > 0, null, { timeout: 30000 });
  await p.waitForTimeout(500);
  await p.click('#btnPaint');
  await p.waitForSelector('.pswatch');
  await p.click('.pswatch[data-pc="#2e7d32"]');
  await p.screenshot({ path: out + '/p1-bar.png' });
  // lasso round the left half of the design
  const geo = await p.evaluate(() => {
    const pv = window.__lema.preview, r = pv.c.getBoundingClientRect();
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const o of window.__lema.project.objects) for (const s of o.shapes) for (const q of s.outer) { x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); }
    const sx = (x) => r.left + r.width / 2 + pv.view.ox + x * pv.view.scale, sy = (y) => r.top + r.height / 2 + pv.view.oy + y * pv.view.scale;
    return { L: sx(x0 - 2), M: sx((x0 + x1) / 2 - 3), T: sy(y0 - 2), B: sy(y1 + 2) };
  });
  await p.mouse.move(geo.L, geo.T); await p.mouse.down();
  const path = [[geo.M, geo.T], [geo.M, geo.B], [geo.L, geo.B], [geo.L, geo.T + 3]];
  for (const [x, y] of path) for (let k = 1; k <= 12; k++) { const prev = await p.evaluate(() => 0); void prev; await p.mouse.move(x, y, { steps: 3 }); }
  await p.screenshot({ path: out + '/p2-drawing.png' });
  await p.mouse.up();
  await p.waitForFunction(() => window.__lema.project.objects.some((o) => o.color === '#2e7d32'), null, { timeout: 15000 });
  await p.waitForTimeout(900);
  const st = await p.evaluate(() => window.__lema.project.objects.map((o) => ({ type: o.type, color: o.color, n: o.shapes.length, linkTo: o.linkTo || null })));
  console.log('after lasso', JSON.stringify(st));
  await p.screenshot({ path: out + '/p3-painted.png' });
  // undo brings it back
  await p.click('#btnUndo');
  await p.waitForTimeout(900);
  const st2 = await p.evaluate(() => window.__lema.project.objects.map((o) => o.color));
  console.log('after undo', st2);
  if (st2.includes('#2e7d32')) throw new Error('undo did not remove the paint');
  console.log('errors', errors);
  await b.close();
  if (errors.length) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
