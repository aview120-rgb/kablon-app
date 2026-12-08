// Photo of a person -> "תמונה של אדם – דיוקן": choosing the people AI switches to portrait mode,
// the background is cut, the face comes out in many skin tones (≤12 colours).
const { chromium } = require('playwright');
const port = process.env.PORT || 4173;
const photo = process.argv[2];
const shot = process.argv[3];
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 412, height: 860 } });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await p.goto(`http://localhost:${port}/`);
  await p.waitForSelector('.big');
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('[data-start=photo]')]);
  await fc.setFiles(photo);
  await p.waitForSelector('#go', { timeout: 20000 });
  await p.click('#aiSeg [data-a=people]');
  await p.waitForSelector('#modeChoice [data-m=portrait].on', { timeout: 5000 });
  console.log('switched to portrait mode, width', await p.inputValue('#widthCm'));
  const t = Date.now();
  await p.click('#go');
  await p.waitForFunction(() => window.__lema.compiled && window.__lema.compiled.blocks.length > 0, null, { timeout: 240000 });
  const r = await p.evaluate(() => ({ mode: window.__lema.project.source.mode, ai: !!window.__lema.project.source.aiImage, colors: window.__lema.compiled.blocks.length }));
  console.log('done in', Date.now() - t, 'ms', JSON.stringify(r));
  if (r.mode !== 'portrait' || !r.ai || r.colors > 12 || r.colors < 4) throw new Error('portrait flow wrong');
  await p.waitForTimeout(800);
  if (shot) await p.screenshot({ path: shot });
  console.log('errors', errors);
  await b.close();
  if (errors.length) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
