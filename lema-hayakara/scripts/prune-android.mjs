// Slim the phone build before `cap sync android`:
//  - the 176 MB people model is left out (the app falls back to the accurate RMBG model, which handles
//    people well) – a smaller APK installs more reliably and needs far less free space on the phone;
//  - the bundler's second copy of the onnxruntime wasm is removed (the app loads it from dist/ort/).
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
let saved = 0;
const drop = (f) => { if (fs.existsSync(f)) { saved += fs.statSync(f).size; fs.unlinkSync(f); console.log('removed', path.relative(dist, f)); } };

drop(path.join(dist, 'models', 'u2net_human_seg.onnx'));
if (fs.existsSync(path.join(dist, 'ort', 'ort-wasm-simd-threaded.wasm'))) {
  for (const f of fs.readdirSync(path.join(dist, 'assets'))) if (/^ort-wasm.*\.wasm$/.test(f)) drop(path.join(dist, 'assets', f));
}
console.log('phone build slimmed by', (saved / 1e6).toFixed(1), 'MB');
