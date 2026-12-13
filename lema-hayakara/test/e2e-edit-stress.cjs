// Upload a picture and keep editing it in every way a person would – any "שגיאה"/"נכשל" message or page error fails the test.
// Run: node test/e2e-edit-stress.cjs <image> [port] [viewport w] [viewport h]
const { chromium } = require('playwright');
const img = process.argv[2];
const port = process.argv[3] || '4173';
const W = +(process.argv[4] || 412), H = +(process.argv[5] || 860);
(async () => {
  // STACK_KB: simulate the smaller JavaScript stack of phones (Android WebView)
  const b = await chromium.launch(process.env.STACK_KB ? { args: ['--js-flags=--stack-size=' + process.env.STACK_KB] } : {});
  const p = await b.newPage({ viewport: { width: W, height: H } });
  const problems = [];
  p.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') problems.push('console: ' + m.text().slice(0, 300)); });
  await p.exposeFunction('__toastSeen', (t) => { if (/שגיאה|נכשל|error|Error/.test(t)) problems.push('TOAST: ' + t); });
  await p.goto(`http://localhost:${port}/`);
  await p.waitForSelector('.big');
  await p.evaluate(() => {
    const t = document.querySelector('#toast');
    new MutationObserver(() => { if (!t.hidden) window.__toastSeen(t.textContent); }).observe(t, { childList: true, characterData: true, subtree: true, attributes: true });
  });
  const step = async (name, fn) => {
    const before = problems.length;
    const t0 = Date.now();
    try { await fn(); } catch (e) { problems.push(`STEP ${name} threw: ${e.message.split('\n')[0]}`); }
    await p.waitForTimeout(700);
    await p.waitForFunction(() => document.querySelector('#busy').hidden, null, { timeout: 120000 }).catch(() => problems.push(`STEP ${name}: still busy after 2 min`));
    if (problems.length > before) console.log('✗', name, ((Date.now() - t0) / 1000).toFixed(1) + 's', problems.slice(before).join(' | '));
    else console.log('✓', name, ((Date.now() - t0) / 1000).toFixed(1) + 's');
  };
  const compiled = () => p.waitForFunction(() => window.__lema.compiled && window.__lema.compiled.blocks.length > 0, null, { timeout: 120000 });
  await step('open image', async () => {
    const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('[data-start=image]')]);
    await fc.setFiles(img);
    await p.waitForSelector('#go', { timeout: 30000 });
    await p.click('#go');
    await compiled();
  });
  const tab = (t) => p.click(`[data-tab=${t}]`);
  const imgTab = async () => { await tab('image'); await p.waitForSelector('#apply'); };
  for (const m of ['photo', 'logo', 'portrait', 'lines', 'lineart', 'logo']) {
    await step('image mode ' + m, async () => {
      await imgTab();
      const btn = await p.$(`#md [data-m=${m}]`);
      if (!btn) throw new Error('no mode button ' + m);
      await btn.click();
      await p.waitForTimeout(300);
      await p.click('#apply');
      await compiled();
    });
  }
  await step('colours slider + reconvert', async () => {
    await imgTab();
    const cc = await p.$('#cc');
    if (cc) { await cc.fill('3'); await cc.dispatchEvent('input'); await cc.dispatchEvent('change'); }
    const dt = await p.$('#dt');
    if (dt) { await dt.fill('0.8'); await dt.dispatchEvent('input'); await dt.dispatchEvent('change'); }
    await p.click('#apply');
    await compiled();
  });
  await step('AI fast', async () => { await imgTab(); await p.click('#aif'); await compiled(); });
  await step('AI undo', async () => { await imgTab(); const b2 = await p.$('#aio'); if (b2) await b2.click(); await compiled(); });
  await step('size: width', async () => {
    await tab('size');
    const w = await p.$('#wcm') || await p.$('input[type=number]');
    if (w) { await w.fill('9'); await w.dispatchEvent('change'); }
  });
  for (const id of ['rot90', 'flip', 'fitHoop']) await step('size button ' + id, async () => { await tab('size'); const b2 = await p.$('#' + id); if (b2) await b2.click(); });
  await step('size panel buttons', async () => {
    await tab('size');
    const btns = await p.$$('#panel button');
    for (const bt of btns.slice(0, 6)) { const txt = (await bt.textContent()).trim(); if (/פיצול|מחק/.test(txt)) continue; await bt.click().catch(() => {}); await p.waitForTimeout(400); }
  });
  await step('fabric change', async () => { await tab('size'); const s = await p.$('#fabric'); if (s) { const opts = await s.$$eval('option', (o) => o.map((x) => x.value)); await s.selectOption(opts[1] || opts[0]); } });
  await step('colours tab: recolour + needle', async () => {
    await tab('colors');
    const c = await p.$('[data-col]');
    if (c) await c.evaluate((el) => { el.value = '#123456'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
    const n = await p.$('[data-needle]');
    if (n) await n.selectOption('3');
  });
  await step('outline + appliqué', async () => { await tab('colors'); const o = await p.$('[data-outl]'); if (o) await o.click(); await p.waitForTimeout(1500); const a = await p.$('[data-appl]'); if (a) await a.click(); });
  await step('merge colours', async () => { await tab('colors'); const m2 = await p.$('#merge'); if (m2) await m2.click(); });
  await step('stitch tab: density + kinds + direction', async () => {
    await tab('stitch');
    const d = await p.$('#denSeg button:nth-child(3)'); if (d) await d.click();
    await p.waitForTimeout(500);
    const k = await p.$('[data-kind]'); if (k) await k.selectOption('column');
    await p.waitForTimeout(500);
    const dir = await p.$('[data-dirsel]'); if (dir) await dir.selectOption('v');
  });
  await step('text add', async () => {
    await tab('text'); await p.click('#addText'); await p.fill('#tv', 'שלום'); await p.click('#ok');
    await p.waitForFunction(() => window.__lema.project.objects.some((o) => o.type === 'text'), null, { timeout: 180000 });
  });
  await step('background', async () => { await tab('text'); const s = await p.$('[data-bg="rect"]') || await p.$('#bgShape'); if (s) await s.click().catch(() => {}); });
  await step('select + delete part + undo + redo', async () => {
    await p.evaluate(() => window.__lema.selectFirst());
    await p.waitForTimeout(300);
    const d = await p.$('[data-sa=delObj]'); if (d) await d.click();
    await p.click('#btnUndo'); await p.waitForTimeout(800); await p.click('#btnRedo'); await p.waitForTimeout(800); await p.click('#btnUndo');
  });
  await step('paint mode tap', async () => {
    await p.click('#btnPaint');
    const r = await p.evaluate(() => { const c = window.__lema.preview.c.getBoundingClientRect(); return { x: c.left + c.width / 2, y: c.top + c.height / 2 }; });
    await p.mouse.click(r.x, r.y);
    await p.click('#btnPaint');
  });
  await step('image cleanup open/close', async () => { await imgTab(); await p.click('#cleanup'); await p.waitForTimeout(800); const c = await p.$('#ctClose'); if (c) await c.click(); });
  await step('view tab + simulation', async () => { await tab('view'); const btns = await p.$$('#panel button'); for (const bt of btns.slice(0, 4)) { await bt.click().catch(() => {}); await p.waitForTimeout(300); } });
  await step('export dialog', async () => { await p.click('#btnExport'); await p.waitForTimeout(800); await p.keyboard.press('Escape'); await p.evaluate(() => { document.querySelector('#modal').hidden = true; }); });
  await step('back home + reopen', async () => { await p.click('#btnBack'); await p.waitForTimeout(1000); const r = await p.$('.recent-item, [data-open]'); if (r) await r.click(); await p.waitForTimeout(2000); });
  console.log('\nPROBLEMS:', problems.length ? problems : 'none');
  await b.close();
  process.exit(problems.length ? 1 : 0);
})();
