// Read a font file's family name and whether it has Hebrew letters (TTF / OTF / first font of a TTC).
// Kept in step with electron/fontinfo.cjs.
export function fontInfo(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let base = 0;
  const tag = String.fromCharCode(u8[0], u8[1], u8[2], u8[3]);
  if (tag === 'ttcf') base = dv.getUint32(12);
  const sig = dv.getUint32(base);
  if (sig !== 0x00010000 && sig !== 0x4f54544f && sig !== 0x74727565) return null;
  const n = dv.getUint16(base + 4);
  const tables = {};
  for (let i = 0; i < n; i++) {
    const o = base + 12 + i * 16;
    const t = String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
    tables[t] = { off: dv.getUint32(o + 8), len: dv.getUint32(o + 12) };
  }
  let family = '', sub = '', full = '', famHe = '';
  if (tables.name) {
    const t = tables.name.off;
    const count = dv.getUint16(t + 2), strOff = t + dv.getUint16(t + 4);
    for (let i = 0; i < count; i++) {
      const r = t + 6 + i * 12;
      const plat = dv.getUint16(r), enc = dv.getUint16(r + 2), lang = dv.getUint16(r + 4), id = dv.getUint16(r + 6), len = dv.getUint16(r + 8), off = dv.getUint16(r + 10);
      if (![1, 2, 4, 16].includes(id)) continue;
      let s = '';
      if (plat === 3 || plat === 0) { for (let k = 0; k + 1 < len; k += 2) s += String.fromCharCode(dv.getUint16(strOff + off + k)); }
      else if (plat === 1 && enc === 0) { for (let k = 0; k < len; k++) s += String.fromCharCode(u8[strOff + off + k]); }
      else continue;
      const en = plat !== 3 || lang === 0x409;
      if (plat === 3 && lang === 0x40d && (id === 1 || id === 16)) famHe = s;
      if ((id === 16 || (id === 1 && !family)) && en) family = s;
      if (id === 2 && en && !sub) sub = s;
      if (id === 4 && en && !full) full = s;
    }
  }
  let hebrew = false;
  if (tables['OS/2'] && tables['OS/2'].len >= 46) hebrew = !!(dv.getUint32(tables['OS/2'].off + 42) & (1 << 11));
  return { family: family || full || famHe || 'גופן', hebrewName: famHe, style: sub || 'Regular', full: full || family, hebrew };
}
