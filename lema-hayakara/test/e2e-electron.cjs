// Windows desktop app (Electron) – every main flow with NO internet (all network sent to a dead proxy).
// Run: xvfb-run -a node test/e2e-electron.cjs [shotsDir]
const { _electron: electron } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const root = path.resolve(__dirname, '..');
const out = process.argv[2] || path.join(os.tmpdir(), 'lema-electron-shots');
fs.mkdirSync(out, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'לאמא היקרה '));  // Hebrew + space, like a Hebrew Windows user folder
const logo = process.env.LOGO || '/tmp/claude-0/logo.png';
const pdf = process.env.PDF || '';
const face = process.env.FACE || '';

(async () => {
  const problems = [];
  const app = await electron.launch({
    // EXE=<packaged app binary> tests the installed app itself (asar, unpacked AI models, auto-update offline)
    args: [...(process.env.EXE ? [] : [root]), '--no-sandbox', '--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=<-loopback>'],
    executablePath: process.env.EXE || path.join(root, 'node_modules/electron/dist/electron'),
    env: { ...process.env, LEMA_FAKE_SCANNER: logo, TMPDIR: tmp, TEMP: tmp, TMP: tmp },
  });
  const proc = app.process();
  proc.stdout.on('data', (d) => { const s = d.toString(); if (/error|Error|exception/i.test(s) && !/dbus|Fontconfig|gpu|GPU|viz/i.test(s)) problems.push('main: ' + s.trim().slice(0, 300)); });
  proc.stderr.on('data', (d) => { const s = d.toString(); if (/Uncaught|TypeError|ReferenceError|unhandled/i.test(s)) problems.push('main-err: ' + s.trim().slice(0, 300)); });
  // save dialogs answer by themselves (into the Hebrew temp folder)
  await app.evaluate(({ dialog }, dir) => {
    dialog.showSaveDialog = async (_w, o) => ({ canceled: false, filePath: dir + '/' + String((o && o.defaultPath) || 'file.dst').split(/[\\/]/).pop() });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, tmp);
  const w = await app.firstWindow();
  w.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
  w.on('console', (m) => { if (m.type() === 'error') problems.push('console: ' + m.text().slice(0, 300)); });
  const step = async (name, fn) => {
    const t = Date.now();
    try { await fn(); console.log('✓', name, Date.now() - t, 'ms'); }
    catch (e) { problems.push(name + ': ' + e.message.split('\n')[0]); console.log('✗', name, e.message.split('\n')[0]); await w.screenshot({ path: path.join(out, 'fail-' + name.replace(/\W+/g, '_') + '.png') }).catch(() => {}); await home().catch(() => {}); }
  };
  const home = async () => {
    await w.evaluate(() => { const m = document.querySelector('#modal'); if (m) m.hidden = true; const b = document.querySelector('#busy'); if (b) b.hidden = true; });
    if (await w.isVisible('#btnBack')) await w.click('#btnBack');
    await w.waitForSelector('.big:visible', { timeout: 15000 });
  };
  // wait for a NEW compiled design (not the one left from the previous step)
  const mark = () => w.evaluate(() => { window.__old = window.__lema.compiled; });
  const compiled = () => w.waitForFunction(() => window.__lema.compiled && window.__lema.compiled !== window.__old && window.__lema.compiled.blocks.length > 0, null, { timeout: 180000 });
  const pickImage = async (tile, file) => {
    await mark();
    const [fc] = await Promise.all([w.waitForEvent('filechooser'), w.click(`[data-start=${tile}]`)]);
    await fc.setFiles(file);
    await w.waitForSelector('#go', { timeout: 30000 });
  };

  await step('start offline', async () => {
    await w.waitForSelector('.big', { timeout: 30000 });
    const iso = await w.evaluate(() => self.crossOriginIsolated);
    if (!iso) throw new Error('not cross-origin isolated (AI would be single-threaded)');
    await w.waitForTimeout(9000); // the auto update check fires after 8 s – it must stay silent offline
    await w.screenshot({ path: path.join(out, '01-home.png') });
  });
  await step('settings: update check offline', async () => {
    await w.click('#btnSettings');
    await w.click('#upd');
    await w.waitForFunction(() => { const t = document.querySelector('#updMsg')?.textContent || ''; return t && !/בודק/.test(t); }, null, { timeout: 30000 });
    const msg = await w.textContent('#updMsg');
    console.log('   update message:', msg);
    if (/[a-z]{4,}/i.test(msg)) throw new Error('English/technical message shown: ' + msg);
    await w.screenshot({ path: path.join(out, '02-update-offline.png') });
    await home();
  });
  await step('logo + export DST', async () => {
    await pickImage('image', logo);
    await w.click('#go');
    await compiled();
    await w.click('#btnExport');
    await w.click('#save');
    await w.waitForTimeout(1500);
    const files = fs.readdirSync(tmp).filter((f) => f.endsWith('.dst'));
    if (!files.length) throw new Error('no DST saved into the Hebrew folder');
    await w.evaluate(() => { document.querySelector('#modal').hidden = true; });
    await home();
  });
  if (face) await step('photo of a person with AI (offline)', async () => {
    await pickImage('photo', face);
    await w.click('#aiSeg [data-a=people]');
    await w.click('#go');
    await compiled();
    await w.waitForFunction(() => !!window.__lema.project.source.aiImage, null, { timeout: 120000 });
    const ok = true;
    if (!ok) throw new Error('AI background removal did not run');
    await w.screenshot({ path: path.join(out, '03-portrait.png') });
    await home();
  });
  if (pdf) await step('line drawing from the fax PDF', async () => {
    await pickImage('image', pdf);
    await w.click('#go');
    await compiled();
    const cols = await w.evaluate(() => window.__lema.compiled.blocks.map((b) => b.color));
    if (cols.some((c) => c.toLowerCase() !== '#000000')) throw new Error('not black only: ' + cols);
    await w.screenshot({ path: path.join(out, '04-lineart.png') });
    await home();
  });
  await step('text + my fonts from the computer', async () => {
    await mark();
    await w.click('[data-start=text]');
    await w.fill('#tv', 'שלום');
    await w.click('#addFontBtn');
    await w.waitForSelector('.sys-font', { timeout: 60000 });
    await w.click('#sfHe');
    await w.click('.sys-font');
    await w.waitForSelector('#tv');
    await w.click('#ok');
    await compiled();
  });
  await step('paint by marking', async () => {
    await w.click('#btnPaint');
    await w.waitForSelector('.pswatch');
    await w.click('[data-pa=done]');
  });
  await step('split into hoops + save all parts', async () => {
    const before = fs.readdirSync(tmp).length;
    await w.evaluate(() => { const p = window.__lema.project; p.objects.forEach((o) => o.shapes && (o.shapes = o.shapes.map((s) => ({ ...s, outer: s.outer.map((q) => ({ x: q.x * 6, y: q.y * 6 })), holes: s.holes.map((h) => h.map((q) => ({ x: q.x * 6, y: q.y * 6 }))) })))); });
    await mark();
    await w.evaluate(() => window.__lema.project && document.querySelector('[data-tab=size]').click());
    await w.waitForTimeout(500);
    await w.click('#btnExport');
    await w.click('#splitE');
    await w.waitForFunction(() => !/מחשב/.test(document.querySelector('#spCv')?.parentElement?.textContent || '') && (document.querySelector('#spInfo')?.textContent || '').length > 5, null, { timeout: 120000 });
    const save = await w.$('#spSave, [data-sp=save], button:has-text("שמירת כל החלקים")');
    if (!save) throw new Error('split save button not found');
    await save.click();
    await w.waitForTimeout(3000);
    const after = fs.readdirSync(tmp).length;
    if (after <= before) throw new Error('no part files written');
    await w.screenshot({ path: path.join(out, '05-split.png') });
    await w.evaluate(() => { document.querySelector('#modal').hidden = true; });
    await home();
  });
  await step('scan from the printer (fake scanner)', async () => {
    await w.click('[data-start=scan]');
    await w.waitForSelector('#scGo:not([hidden])', { timeout: 30000 });
    await mark();
    await w.click('#scGo');
    await w.waitForSelector('#go', { timeout: 30000 });
    await w.click('#go');
    await compiled();
    await home();
  });
  console.log('files written:', fs.readdirSync(tmp).join(', '));
  console.log('PROBLEMS:', problems.length ? '\n  ' + problems.join('\n  ') : 'none');
  await app.close();
  process.exit(problems.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
