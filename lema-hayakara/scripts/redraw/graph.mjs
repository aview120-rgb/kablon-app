import fs from 'fs';
const R=new URL('../../', import.meta.url).pathname;
const { lineArt } = await import(R+'src/engine/lineart.js');
const [raw, W, H, rot, width, out, detail] = process.argv.slice(2);
const img = { width: +W, height: +H, data: new Uint8ClampedArray(fs.readFileSync(raw)) };
const r = lineArt(img, { rotate: +rot, widthMm: +width, style: 'bold', detail: +(detail||0.5), graph: true });
console.log(r.widthMm, r.heightMm.toFixed(1), JSON.stringify(r.stats), 'lines', r.graph.lines.length, 'solids', r.graph.solids.length);
fs.writeFileSync(out, JSON.stringify({ w: r.widthMm, h: r.heightMm, ...r.graph }));
process.exit(0);
