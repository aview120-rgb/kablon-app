// Scanning on Windows through WIA (Windows Image Acquisition) – works with any scanner that Windows
// knows, e.g. an HP DeskJet All-in-One on a USB cable once HP's driver is installed.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const LIST_PS = `
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
$out = @()
try {
  $dm = New-Object -ComObject WIA.DeviceManager
  for ($k = 1; $k -le $dm.DeviceInfos.Count; $k++) {
    $i = $dm.DeviceInfos.Item($k)
    $n = ''
    try { $n = $i.Properties.Item('Name').Value } catch {}
    $out += [pscustomobject]@{ id = $i.DeviceID; name = $n; type = $i.Type }
  }
} catch { Write-Output ('ERR:' + $_.Exception.Message); exit 0 }
Write-Output (ConvertTo-Json -Compress -InputObject @($out))
`;

const SCAN_PS = `
param([string]$id, [int]$dpi, [int]$color, [string]$out)
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
if ($id -eq 'none') { $id = '' }
try {
  $dm = New-Object -ComObject WIA.DeviceManager
  $info = $null
  for ($k = 1; $k -le $dm.DeviceInfos.Count; $k++) {
    $i = $dm.DeviceInfos.Item($k)
    if ($i.DeviceID -eq $id) { $info = $i }
    if (-not $info -and $i.Type -eq 1 -and -not $id) { $info = $i }
  }
  if (-not $info) { Write-Output 'ERR:NOSCANNER'; exit 0 }
  $dev = $info.Connect()
  $item = $dev.Items.Item(1)
  foreach ($p in $item.Properties) {
    try {
      if ($p.PropertyID -eq 6146) { $p.Value = $color }
      if ($p.PropertyID -eq 6147) { $p.Value = $dpi }
      if ($p.PropertyID -eq 6148) { $p.Value = $dpi }
    } catch {}
  }
  $img = $null
  foreach ($fmt in @('{B96B3CAF-0728-11D3-9D7B-0000F81EF32E}', '{B96B3CAE-0728-11D3-9D7B-0000F81EF32E}', '{B96B3CAB-0728-11D3-9D7B-0000F81EF32E}')) {
    try { $img = $item.Transfer($fmt); break } catch {}
  }
  if (-not $img) { $img = $item.Transfer() }
  if (Test-Path $out) { Remove-Item $out -Force }
  $img.SaveFile($out)
  Write-Output ('OK:' + $img.FileExtension)
} catch { Write-Output ('ERR:' + $_.Exception.Message) }
`;

function runPs(script, args = [], timeoutMs = 60000) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve('ERR:WINDOWS_ONLY');
    const file = path.join(os.tmpdir(), 'lema-' + Math.random().toString(36).slice(2) + '.ps1');
    fs.writeFileSync(file, '﻿' + script, 'utf8');
    // the full path: some computers have a broken PATH
    const sysPs = path.join(process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const exe = fs.existsSync(sysPs) ? sysPs : 'powershell.exe';
    const ps = spawn(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file, ...args], { windowsHide: true });
    let out = '';
    ps.stdout.on('data', (d) => (out += d.toString('utf8')));
    ps.stderr.on('data', (d) => (out += d.toString()));
    const t = setTimeout(() => { try { ps.kill(); } catch {} resolve('ERR:TIMEOUT'); }, timeoutMs);
    ps.on('close', () => { clearTimeout(t); try { fs.unlinkSync(file); } catch {} resolve(out.trim()); });
    ps.on('error', (e) => { clearTimeout(t); resolve('ERR:' + e.message); });
  });
}

async function listScanners() {
  if (process.env.LEMA_FAKE_SCANNER) return { scanners: [{ id: 'fake', name: 'HP DeskJet 2640 series (בדיקה)', type: 1 }] };
  const r = await runPs(LIST_PS, [], 30000);
  const line = r.split(/\r?\n/).find((l) => l.startsWith('[') || l.startsWith('{') || l.startsWith('ERR:')) || r;
  if (line.startsWith('ERR:')) return { error: line.slice(4), scanners: [] };
  try {
    const arr = JSON.parse(line);
    const list = (Array.isArray(arr) ? arr : [arr]).filter(Boolean);
    return { scanners: list.filter((d) => d.type === 1), other: list.filter((d) => d.type !== 1) };
  } catch { return { error: r.slice(0, 300), scanners: [] }; }
}

async function scan({ id = '', dpi = 300, color = true } = {}) {
  if (process.env.LEMA_FAKE_SCANNER) return { bytes: new Uint8Array(fs.readFileSync(process.env.LEMA_FAKE_SCANNER)), ext: 'png' };
  const out = path.join(os.tmpdir(), 'lema-scan-' + Date.now() + '.img');
  const r = await runPs(SCAN_PS, ['-id', String(id || 'none'), '-dpi', String(dpi | 0), '-color', color ? '1' : '2', '-out', out], 180000);
  const line = r.split(/\r?\n/).find((l) => l.startsWith('OK:') || l.startsWith('ERR:')) || ('ERR:' + r.slice(0, 300));
  if (line.startsWith('ERR:')) return { error: line.slice(4) };
  const ext = line.slice(3).trim().toLowerCase() || 'png';
  const bytes = new Uint8Array(fs.readFileSync(out));
  try { fs.unlinkSync(out); } catch {}
  return { bytes, ext };
}

module.exports = { listScanners, scan };
