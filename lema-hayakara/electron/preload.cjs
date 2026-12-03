const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('lemaNative', {
  saveFile: (name, bytes) => ipcRenderer.invoke('lema:save', name, bytes),
  saveMany: (files) => ipcRenderer.invoke('lema:saveMany', files),
  checkUpdates: () => ipcRenderer.invoke('lema:checkUpdates'),
  installUpdate: () => ipcRenderer.invoke('lema:installUpdate'),
  version: () => ipcRenderer.invoke('lema:version'),
  systemFonts: () => ipcRenderer.invoke('lema:systemFonts'),
  readFont: (file) => ipcRenderer.invoke('lema:readFont', file),
  scanners: () => ipcRenderer.invoke('lema:scanners'),
  scan: (opts) => ipcRenderer.invoke('lema:scan', opts),
  open: (what) => ipcRenderer.invoke('lema:open', what),
  onUpdateEvent: (cb) => ipcRenderer.on('lema:update', (_e, ev) => cb(ev)),
});
