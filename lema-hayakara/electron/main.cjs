// Windows desktop shell for "לאמא היקרה".
const { app, BrowserWindow, protocol, net, ipcMain, dialog, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
]);

const DIST = path.join(__dirname, '..', 'dist');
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
  updater.on('error', (e) => console.warn('update error', e && e.message));
  if (app.isPackaged) setTimeout(() => updater.checkForUpdates().catch(() => {}), 8000);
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
}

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
    fs.writeFileSync(r.filePath, Buffer.from(bytes));
    return r.filePath;
  });
  ipcMain.handle('lema:saveMany', async (_e, files) => {
    const r = await dialog.showOpenDialog(win, { title: 'בחרו תיקייה לשמירת הקבצים', defaultPath: app.getPath('documents'), properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    for (const f of files) fs.writeFileSync(path.join(r.filePaths[0], path.basename(f.name)), Buffer.from(f.bytes));
    return r.filePaths[0];
  });
  ipcMain.handle('lema:checkUpdates', async () => {
    if (!updater || !app.isPackaged) return { available: false, version: app.getVersion() };
    const r = await updater.checkForUpdates();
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
  const scanFonts = () => {
    const out = [];
    const walk = (dir, depth) => {
      let names = [];
      try { names = fs.readdirSync(dir); } catch { return; }
      for (const n of names) {
        const full = path.join(dir, n);
        let st; try { st = fs.statSync(full); } catch { continue; }
        if (st.isDirectory()) { if (depth < 3) walk(full, depth + 1); continue; }
        if (!isFontFile(n) || st.size > 40e6) continue;
        try {
          const info = fontInfo(new Uint8Array(fs.readFileSync(full)));
          if (info) out.push({ path: full, ...info });
        } catch { /* not a font we can read */ }
      }
    };
    for (const d of fontDirs()) walk(d, 0);
    out.sort((a, b) => (b.hebrew - a.hebrew) || a.family.localeCompare(b.family));
    return out;
  };
  ipcMain.handle('lema:systemFonts', async () => { if (!fontCache) fontCache = scanFonts(); return fontCache; });
  ipcMain.handle('lema:readFont', async (_e, file) => {
    const real = path.resolve(String(file));
    const okDir = fontDirs().some((d) => real.toLowerCase().startsWith(path.resolve(d).toLowerCase() + path.sep));
    if (!okDir || !isFontFile(real)) throw new Error('not a font file');
    return new Uint8Array(fs.readFileSync(real));
  });

  createWindow();
  setupUpdater();
});

app.on('window-all-closed', () => app.quit());
