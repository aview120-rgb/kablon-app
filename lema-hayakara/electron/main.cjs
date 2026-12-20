// Windows desktop shell for "לאמא היקרה".
const { app, BrowserWindow, protocol, net, ipcMain, dialog, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
]);

const DIST = path.join(__dirname, '..', 'dist');

// ---- a small log file the user can send us when something goes wrong
// (%APPDATA%\LeImaHayakara\lema-log.txt)
function logLine(...a) {
  try {
    const f = path.join(app.getPath('userData'), 'lema-log.txt');
    if (fs.existsSync(f) && fs.statSync(f).size > 2e6) fs.renameSync(f, f + '.old');
    fs.appendFileSync(f, new Date().toISOString() + ' ' + a.map((x) => (x && x.stack) || String(x)).join(' ') + '\n');
  } catch { /* never let logging break the app */ }
}
process.on('uncaughtException', (e) => logLine('uncaught', e));
process.on('unhandledRejection', (e) => logLine('unhandled', e));

// Old or unusual graphics drivers can crash Chromium's GPU process (white or frozen window).
// After such a crash the app restarts itself once with software drawing, and remembers it.
const gpuFlag = () => path.join(app.getPath('userData'), 'no-gpu');
try { if (fs.existsSync(gpuFlag())) app.disableHardwareAcceleration(); } catch { /* ignore */ }

// only one copy of the app: a second launch brings the open window to the front instead of starting
// a second engine on the same saved-jobs database
if (!app.requestSingleInstanceLock()) { app.quit(); }
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
let win = null;
let updater = null;
let lastUpdate = null;

function send(ev) { if (win && !win.isDestroyed()) win.webContents.send('lema:update', ev); }

function setupUpdater() {
  try {
    ({ autoUpdater: updater } = require('electron-updater'));
  } catch { return; }
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.on('update-available', (i) => { lastUpdate = i; send({ type: 'available', version: i.version }); });
  updater.on('update-downloaded', (i) => { lastUpdate = i; send({ type: 'downloaded', version: i.version }); });
  // no internet is normal for this app – update errors are only written to the log, never shown
  updater.on('error', (e) => logLine('update check skipped:', e && e.message));
  if (app.isPackaged) setTimeout(() => { try { updater.checkForUpdates().catch(() => {}); } catch { /* offline */ } }, 8000);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 380, minHeight: 600,
    title: 'לאמא היקרה',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    backgroundColor: '#f6f2f4',
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  Menu.setApplicationMenu(null);
  win.loadURL('app://lema/index.html');
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('console-message', (_e, level, message, line, source) => { if (level >= 3) logLine('page error:', message, source + ':' + line); });
  // the page crashed or ran out of memory (very large designs, AI on a small computer): reload it
  win.webContents.on('render-process-gone', (_e, d) => {
    logLine('page gone:', d && d.reason);
    if (d && d.reason !== 'clean-exit' && win && !win.isDestroyed()) setTimeout(() => win.reload(), 800);
  });
  win.on('unresponsive', () => logLine('window not responding'));
}

app.on('child-process-gone', (_e, d) => {
  if (d && d.type === 'GPU' && d.reason !== 'clean-exit') {
    logLine('GPU process gone:', d.reason, '– switching to software drawing');
    try { fs.writeFileSync(gpuFlag(), 'GPU crashed ' + new Date().toISOString()); } catch { /* ignore */ }
    if (!app.isQuitting) { app.relaunch(); app.exit(0); }
  }
});

app.whenReady().then(() => {
  protocol.handle('app', async (req) => {
    const u = new URL(req.url);
    let rel = decodeURIComponent(u.pathname);
    if (rel === '/' || !rel) rel = '/index.html';
    const file = path.normalize(path.join(DIST, rel));
    if (!file.startsWith(DIST)) return new Response('forbidden', { status: 403 });
    const res = await net.fetch(pathToFileURL(file).toString());
    const headers = new Headers(res.headers);
    // cross-origin isolation enables multi-threaded AI
    headers.set('Cross-Origin-Opener-Policy', 'same-origin');
    headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
    headers.set('Cross-Origin-Resource-Policy', 'same-origin');
    if (file.endsWith('.wasm')) headers.set('Content-Type', 'application/wasm');
    if (file.endsWith('.mjs') || file.endsWith('.js')) headers.set('Content-Type', 'text/javascript');
    return new Response(res.body, { status: res.status, headers });
  });

  ipcMain.handle('lema:save', async (_e, name, bytes) => {
    const r = await dialog.showSaveDialog(win, {
      title: 'שמירת קובץ',
      defaultPath: path.join(app.getPath('documents'), name),
      filters: [{ name: path.extname(name).slice(1).toUpperCase() || 'File', extensions: [path.extname(name).slice(1) || '*'] }, { name: 'All', extensions: ['*'] }],
    });
    if (r.canceled || !r.filePath) return null;
    try { fs.writeFileSync(r.filePath, Buffer.from(bytes)); }
    catch (e) { logLine('save failed', r.filePath, e); throw new Error('לא הצלחנו לשמור בתיקייה הזאת – נסו תיקייה אחרת (למשל "מסמכים" או דיסק און קי)'); }
    return r.filePath;
  });
  ipcMain.handle('lema:saveMany', async (_e, files) => {
    const r = await dialog.showOpenDialog(win, { title: 'בחרו תיקייה לשמירת הקבצים', defaultPath: app.getPath('documents'), properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    try { for (const f of files) fs.writeFileSync(path.join(r.filePaths[0], path.basename(f.name)), Buffer.from(f.bytes)); }
    catch (e) { logLine('saveMany failed', r.filePaths[0], e); throw new Error('לא הצלחנו לשמור בתיקייה הזאת – נסו תיקייה אחרת (למשל "מסמכים" או דיסק און קי)'); }
    return r.filePaths[0];
  });
  ipcMain.handle('lema:checkUpdates', async () => {
    if (!updater || !app.isPackaged) return { available: false, version: app.getVersion() };
    let r;
    try { r = await updater.checkForUpdates(); }
    catch (e) { logLine('update check failed', e && e.message); return { available: false, version: app.getVersion(), offline: true }; }
    const v = r && r.updateInfo ? r.updateInfo.version : app.getVersion();
    const available = !!(r && r.updateInfo && r.updateInfo.version !== app.getVersion() && r.isUpdateAvailable !== false);
    return { available, version: v };
  });
  ipcMain.handle('lema:installUpdate', async () => {
    if (updater && lastUpdate) { setImmediate(() => updater.quitAndInstall(true, true)); return true; }
    return false;
  });
  ipcMain.handle('lema:version', () => app.getVersion());

  // ---- scanning from a printer/scanner on a USB cable (Windows WIA)
  const scanner = require('./scan.cjs');
  ipcMain.handle('lema:scanners', () => scanner.listScanners());
  ipcMain.handle('lema:scan', (_e, opts) => scanner.scan(opts || {}));
  // only these pages may be opened from the app
  ipcMain.handle('lema:open', (_e, what) => {
    const allowed = {
      hpDrivers: 'https://support.hp.com/il-he/drivers',
      hpSmart: 'ms-windows-store://pdp/?productid=9WZDNCRFHWLH',
      printers: 'ms-settings:printers',
    };
    if (allowed[what]) shell.openExternal(allowed[what]);
    return !!allowed[what];
  });

  // ---- fonts installed on this computer (Windows fonts, the user's fonts, Office cloud fonts such as
  // Guttman Vilna). Only these folders are read, and only font files.
  const { fontInfo } = require('./fontinfo.cjs');
  const fontDirs = () => {
    const dirs = [];
    if (process.env.WINDIR) dirs.push(path.join(process.env.WINDIR, 'Fonts'));
    if (process.env.LOCALAPPDATA) {
      dirs.push(path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Windows', 'Fonts'));
      dirs.push(path.join(process.env.LOCALAPPDATA, 'Microsoft', 'FontCache', '4', 'CloudFonts'));
    }
    if (process.platform !== 'win32') dirs.push('/usr/share/fonts', path.join(app.getPath('home'), '.fonts'));
    return dirs.filter((d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } });
  };
  const isFontFile = (f) => /\.(ttf|otf|ttc)$/i.test(f);
  let fontCache = null;
  // A Windows computer has hundreds of fonts (some 20 MB+). Only the font's table directory and its
  // "name" and "OS/2" tables are read, and the work yields between files so the window never freezes.
  const readFontHead = async (file) => {
    const fh = await fs.promises.open(file, 'r');
    try {
      const st = await fh.stat();
      const head = Buffer.alloc(Math.min(st.size, 12 + 16 * 64 + 16));
      await fh.read(head, 0, head.length, 0);
      let base = 0;
      if (head.toString('latin1', 0, 4) === 'ttcf') {
        base = head.readUInt32BE(12);
        await fh.read(head, 0, Math.min(head.length, st.size - base), base);
      }
      const n = head.readUInt16BE(4);
      const need = [];
      for (let i = 0; i < n && 12 + i * 16 + 16 <= head.length; i++) {
        const o = 12 + i * 16, tag = head.toString('latin1', o, o + 4);
        if (tag === 'name' || tag === 'OS/2') need.push({ off: head.readUInt32BE(o + 8), len: head.readUInt32BE(o + 12) });
      }
      // build a small sparse copy of the file that holds just those parts at their real offsets
      const end = Math.max(base + head.length, ...need.map((t) => t.off + t.len));
      if (end > 64e6) return null;
      const buf = Buffer.alloc(end);
      head.copy(buf, base);
      if (base) { const h0 = Buffer.alloc(16); await fh.read(h0, 0, 16, 0); h0.copy(buf, 0); }
      for (const t of need) if (t.off + t.len <= st.size) await fh.read(buf, t.off, t.len, t.off);
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    } finally { await fh.close(); }
  };
  const scanFonts = async () => {
    const out = [];
    const walk = async (dir, depth) => {
      let names = [];
      try { names = await fs.promises.readdir(dir); } catch { return; }
      for (const n of names) {
        const full = path.join(dir, n);
        let st; try { st = await fs.promises.stat(full); } catch { continue; }
        if (st.isDirectory()) { if (depth < 3) await walk(full, depth + 1); continue; }
        if (!isFontFile(n) || st.size > 60e6) continue;
        try {
          const bytes = await readFontHead(full);
          const info = bytes && fontInfo(bytes);
          if (info) out.push({ path: full, ...info });
        } catch { /* not a font we can read */ }
      }
    };
    for (const d of fontDirs()) await walk(d, 0);
    out.sort((a, b) => (b.hebrew - a.hebrew) || a.family.localeCompare(b.family));
    return out;
  };
  ipcMain.handle('lema:systemFonts', async () => { if (!fontCache) fontCache = scanFonts().catch((e) => { fontCache = null; logLine('fonts scan', e); return []; }); return fontCache; });
  ipcMain.handle('lema:readFont', async (_e, file) => {
    const real = path.resolve(String(file));
    const okDir = fontDirs().some((d) => real.toLowerCase().startsWith(path.resolve(d).toLowerCase() + path.sep));
    if (!okDir || !isFontFile(real)) throw new Error('not a font file');
    return new Uint8Array(fs.readFileSync(real));
  });

  createWindow();
  setupUpdater();
});

app.on('before-quit', () => { app.isQuitting = true; });
app.on('window-all-closed', () => app.quit());
