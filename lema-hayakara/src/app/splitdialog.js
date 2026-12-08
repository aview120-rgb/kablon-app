// "✂️ פיצול לכמה חישוקים" – choose a hoop, the app suggests the fewest parts with the cuts placed in gaps
// of the design; the split lines can be dragged with a finger; every part is saved as its own file, with
// a placement sheet. File names are Latin (part1-of4): the machine screen and some browsers do not take Hebrew names.
import { call } from './engine.js';
import { HOOPS } from './hoops.js';
import { FORMATS } from '../engine/formats.js';
import { toPattern } from '../engine/design.js';
import { saveMany, saveFile, platform } from './platform.js';
import { drawSplitOverview, renderSplitSheet } from './splitsheet.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * deps: { project, modal, toast, busy, hoopId, customHoop, fileBase }
 */
export function openSplitDialog(deps) {
  const P = deps.project;
  const objects = P.objects.filter((o) => o.visible !== false);
  if (!objects.length) { deps.toast('אין עדיין עיצוב לפצל'); return; }
  const hoops = HOOPS.filter((h) => !h.cap);
  let hoopId = hoops.some((h) => h.id === deps.hoopId) ? deps.hoopId : 'r300x200';
  const hoopOf = () => { const h = hoops.find((x) => x.id === hoopId); return h.custom && deps.customHoop ? { ...h, w: deps.customHoop.w, h: deps.customHoop.h } : h; };
  let overlap = 10, xs = [], ys = [], split = null, fmt = 'dst', seq = 0;

  deps.modal(`
    <h2>✂️ פיצול לכמה חישוקים</h2>
    <div class="hint">לעיצוב גדול מהחישוק: האפליקציה מחלקת אותו לחלקים, כל חלק נרקם בנפרד, וצלבים אדומים קטנים עוזרים ליישר את הבד בין החלקים.</div>
    <div class="grid2" style="margin-top:8px">
      <div class="field"><label>חישוק</label><select id="spHoop">${hoops.map((h) => `<option value="${h.id}" ${h.id === hoopId ? 'selected' : ''}>${esc(h.label)}</option>`).join('')}</select></div>
      <div class="field"><label>חפיפה בין חלקים: <b id="spOvV">${(overlap / 10).toFixed(1)} ס״מ</b></label><input type="range" id="spOv" min="6" max="20" step="1" value="${overlap}" /></div>
    </div>
    <div class="split-stage"><canvas id="spCv" aria-label="תצוגת החלוקה"></canvas></div>
    <div class="hint" id="spHint">אפשר לגרור באצבע את הקווים המקווקווים כדי להזיז את מקום החיתוך (למשל לרווח בין אותיות).</div>
    <div id="spInfo" class="split-info"></div>
    <div class="field"><div class="label">פורמט הקבצים</div><div class="seg" id="spFmt">${Object.entries(FORMATS).map(([k]) => `<button data-f="${k}" class="${k === fmt ? 'on' : ''}">${k.toUpperCase()}</button>`).join('')}</div></div>
    <div class="modal-actions" style="flex-wrap:wrap">
      <button class="btn" id="spSave">💾 שמירת כל החלקים</button>
      <button class="btn secondary" id="spSheet">📄 דף הוראות למיקום</button>
      <button class="btn secondary" id="spAuto">🔀 חלוקה אוטומטית</button>
      <button class="btn ghost" id="spClose">סגירה</button>
    </div>`, (el, close) => {
    const cv = $('#spCv', el);
    const ctx = cv.getContext('2d');
    let view = null, drag = null;

    const draw = (tmpX, tmpY) => {
      const dpr = window.devicePixelRatio || 1;
      const W = cv.clientWidth || 340, H = cv.clientHeight || 260;
      cv.width = W * dpr; cv.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#ece6dc'; ctx.fillRect(0, 0, W, H);
      if (!split) { ctx.fillStyle = '#555'; ctx.font = '16px Rubik, Arial'; ctx.textAlign = 'center'; ctx.fillText('מחשב חלוקה…', W / 2, H / 2); return; }
      const sp = tmpX || tmpY ? { ...split, X: tmpX || split.X, Y: tmpY || split.Y } : split;
      view = drawSplitOverview(ctx, sp, { x: 0, y: 0, w: W, h: H }, { numbers: !(tmpX || tmpY) });
    };
    const info = () => {
      if (!split) return;
      const bad = split.parts.filter((p) => !p.fits);
      $('#spInfo', el).innerHTML = `<b>${split.parts.length === 1 ? 'העיצוב נכנס לחישוק אחד – אין צורך לפצל ✓' : `${split.parts.length} חלקים`}</b>
        ${bad.length ? `<div class="warn-line">⚠️ חלק ${bad.map((p) => p.index).join(', ')} גדול מהחישוק – הזיזו את קווי החיתוך, הקטינו את החפיפה או לחצו "חלוקה אוטומטית".</div>` : ''}
        <ul>${split.parts.map((p) => `<li class="${p.fits ? '' : 'bad'}">חלק ${p.index}: ${(p.bounds.w / 10).toFixed(1)} × ${(p.bounds.h / 10).toFixed(1)} ס״מ ${p.fits ? '✓' : '– גדול מהחישוק'}</li>`).join('')}</ul>`;
    };
    const compute = async () => {
      const my = ++seq;
      split = null; draw(); $('#spInfo', el).textContent = '';
      try {
        const r = await call('split', { objects, settings: P.settings, hoop: hoopOf(), xs, ys, overlap });
        if (my !== seq) return;
        split = r; draw(); info();
      } catch (e) { deps.toast('החלוקה נכשלה: ' + e.message, 4000); }
    };
    const suggest = async () => {
      const r = await call('splitSuggest', { objects, hoop: hoopOf(), overlap });
      xs = r.xs; ys = r.ys;
      await compute();
    };

    // dragging the split lines
    const toMm = (e) => {
      const r = cv.getBoundingClientRect();
      return { x: (e.clientX - r.left - view.ox) / view.s, y: (e.clientY - r.top - view.oy) / view.s, px: e.clientX - r.left, py: e.clientY - r.top };
    };
    cv.addEventListener('pointerdown', (e) => {
      if (!split || !view) return;
      const m = toMm(e);
      let best = null, bd = 16;
      xs.forEach((x, i) => { const d = Math.abs(view.ox + x * view.s - m.px); if (d < bd) { bd = d; best = { axis: 'x', i }; } });
      ys.forEach((y, i) => { const d = Math.abs(view.oy + y * view.s - m.py); if (d < bd) { bd = d; best = { axis: 'y', i }; } });
      if (!best) return;
      drag = best;
      cv.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    cv.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const m = toMm(e);
      const arr = drag.axis === 'x' ? xs : ys;
      const b = split.bounds;
      const lo = drag.i > 0 ? arr[drag.i - 1] + 15 : (drag.axis === 'x' ? b.minX : b.minY) + 15;
      const hi = drag.i < arr.length - 1 ? arr[drag.i + 1] - 15 : (drag.axis === 'x' ? b.maxX : b.maxY) - 15;
      arr[drag.i] = Math.max(lo, Math.min(hi, drag.axis === 'x' ? m.x : m.y));
      const X = [split.X[0], ...xs, split.X[split.X.length - 1]], Y = [split.Y[0], ...ys, split.Y[split.Y.length - 1]];
      draw(X, Y);
    });
    const end = () => { if (!drag) return; drag = null; compute(); };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);

    $('#spHoop', el).onchange = (e) => { hoopId = e.target.value; suggest(); };
    $('#spOv', el).oninput = (e) => { overlap = +e.target.value; $('#spOvV', el).textContent = (overlap / 10).toFixed(1) + ' ס״מ'; };
    $('#spOv', el).onchange = () => suggest();
    $('#spAuto', el).onclick = () => suggest();
    $$('#spFmt button', el).forEach((b) => (b.onclick = () => { fmt = b.dataset.f; $$('#spFmt button', el).forEach((x) => x.classList.toggle('on', x === b)); }));
    $('#spClose', el).onclick = close;

    const partPattern = (p) => {
      const blocks = p.blocks.map((b) => {
        const pts = [];
        for (let i = 0; i < b.flags.length; i++) pts.push({ x: b.xy[i * 2], y: b.xy[i * 2 + 1], j: !!(b.flags[i] & 1), t: !!(b.flags[i] & 2) });
        return { color: b.color, points: pts };
      });
      const pat = toPattern({ blocks }, { name: `part${p.index}` });
      pat.colors = blocks.map((b) => b.color);
      return pat;
    };
    $('#spSave', el).onclick = async () => {
      if (!split) return;
      if (split.parts.some((p) => !p.fits)) { deps.toast('יש חלק שגדול מהחישוק – תקנו את החלוקה לפני השמירה', 4500); return; }
      const N = split.parts.length;
      const files = split.parts.map((p) => ({ name: `${deps.fileBase}-part${p.index}-of${N}.${FORMATS[fmt].ext}`, bytes: FORMATS[fmt].write(partPattern(p)) }));
      try {
        deps.busy(true, 'שומר את החלקים…');
        const r = await saveMany(files);
        if (r.ok) deps.toast(`נשמרו ${N} קבצים ✓ ${r.where || ''}`, 5000);
      } catch (e) { deps.toast('השמירה נכשלה: ' + e.message, 4500); }
      finally { deps.busy(false); }
    };
    $('#spSheet', el).onclick = () => {
      if (!split) return;
      const canvas = renderSplitSheet(split, { name: P.name, hoopLabel: hoopOf().label, overlap });
      const url = canvas.toDataURL('image/png');
      deps.modal(`<h2>דף הוראות – פיצול לחישוקים</h2><img src="${url}" style="width:100%;border-radius:12px;background:#fff" alt="דף הוראות" id="spSheetImg" />
        <div class="modal-actions"><button class="btn" id="ssSave">💾 שמירה כתמונה</button>${platform !== 'android' ? '<button class="btn secondary" id="ssPrint">🖨️ הדפסה</button>' : ''}<button class="btn ghost" id="ssBack">חזרה</button></div>`, (el2, close2) => {
        $('#ssSave', el2).onclick = async () => {
          const bin = atob(url.split(',')[1]); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
          const r = await saveFile(`${deps.fileBase}-split-sheet.png`, u);
          if (r.ok) deps.toast('נשמר ✓ ' + (r.where || ''), 4000);
        };
        if ($('#ssPrint', el2)) $('#ssPrint', el2).onclick = () => {
          const w = window.open('', '_blank');
          if (!w) return;
          w.document.write(`<html dir="rtl"><body style="margin:0"><img src="${url}" style="width:100%" onload="window.print()"/></body></html>`);
          w.document.close();
        };
        $('#ssBack', el2).onclick = () => { close2(); openSplitDialog(deps); };
      });
    };
    window.__lemaSplit = { get split() { return split; }, get xs() { return xs; }, get ys() { return ys; } };
    draw();
    suggest();
  });
}
