// Fonts the user adds herself (e.g. "Guttman Vilna" from the computer) – kept on the device.
import { fontInfo } from './fontinfo.js';
const DB = 'lema-fonts', STORE = 'fonts';
function open() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function tx(mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => res(out && out.result !== undefined ? out.result : out);
    t.onerror = () => rej(t.error);
  });
}
export const listUserFonts = async () => (await tx('readonly', (s) => s.getAll())) || [];
export const deleteUserFont = (id) => tx('readwrite', (s) => s.delete(id));

/** Add a font file. Returns the stored record { id, label, file, bytes, hebrew }. */
export async function addUserFont(bytes, fallbackName = 'גופן') {
  const u8 = new Uint8Array(bytes);
  const info = fontInfo(u8);
  if (!info) throw new Error('זה לא קובץ גופן שאפשר לקרוא (צריך TTF או OTF)');
  let h = 2166136261;
  for (let i = 0; i < u8.length; i += 7) h = Math.imul(h ^ u8[i], 16777619) >>> 0;
  const id = 'user-' + h.toString(36) + '-' + u8.length.toString(36);
  const label = (info.hebrewName || info.family || fallbackName) + (info.style && !/^(regular|book|normal)$/i.test(info.style) ? ' ' + info.style : '');
  const rec = { id, label, file: id + '.ttf', bytes: u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength), hebrew: info.hebrew, added: Date.now() };
  await tx('readwrite', (s) => s.put(rec));
  return rec;
}
