// Adding your own font file (e.g. Guttman Vilna) and writing with it.
const { chromium } = require('playwright');
const fontFile = process.argv[2];
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 412, height: 860 } });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await p.goto('http://localhost:4173/');
  await p.click('[data-start=text]');
  await p.fill('#tv', 'שלום');
  await p.click('#addFontBtn');
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('#afFile')]);
  await fc.setFiles(fontFile);
  await p.waitForSelector('#tv');
  await p.waitForTimeout(600);
  const chosen = await p.inputValue('#tf');
  console.log('font chosen', chosen, 'text kept', await p.inputValue('#tv'), 'label', await p.textContent('#fontName'));
  if (!chosen.startsWith('user-')) throw new Error('added font not chosen');
  await p.click('#ok');
  await p.waitForFunction(() => window.__lema.compiled && window.__lema.compiled.blocks.length > 0, null, { timeout: 30000 });
  const o = await p.evaluate(() => { const o = window.__lema.project.objects[0]; return { font: o.text.font, shapes: o.shapes.length }; });
  console.log('object', o);
  if (o.shapes < 4) throw new Error('no letters from the added font');
  // after a reload the font is still there
  await p.reload();
  await p.waitForSelector('.big');
  await p.click('[data-start=text]');
  await p.waitForTimeout(800);
  const mine = await p.$$eval('#fCats button', (bs) => bs.map((x) => x.textContent));
  console.log('categories', mine.join(' | '));
  if (!mine.some((t) => t.includes('הגופנים שלי'))) throw new Error('my fonts missing after reload');
  console.log('errors', errors);
  await b.close();
  if (errors.length) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
