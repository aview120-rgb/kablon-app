// Placement sheet for a design split over several hoopings: the order, where every part sits on the
// fabric, where the alignment crosses are, and plain step-by-step instructions – printable PNG.
import { thumbnail } from './render.js';
import { compiledStats } from './warnings.js';

const MARK = '#ff2d55';
const BRAND = '#7a2e5c';
const TINTS = ['#2456a6', '#b3264a', '#1d8a4c', '#a8650f', '#6b2fa0', '#0f7f86', '#5b5b5b', '#c25a00', '#3f6f1f', '#8a1f6a'];

function wrap(ctx, text, maxW) {
  const words = text.split(' ');
  const lines = [];
  let cur = '';
  for (const w of words) {
    const t = cur ? cur + ' ' + w : w;
    if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t;
  }
  if (cur) lines.push(cur);
  return lines;
}

/** Draw the whole design with the tiles, part numbers and crosses into a box. */
export function drawSplitOverview(ctx, split, box, { numbers = true, highlight = null, partColors = true } = {}) {
  const { X, Y } = split;
  const x0 = X[0], x1 = X[X.length - 1], y0 = Y[0], y1 = Y[Y.length - 1];
  const s = Math.min((box.w - 20) / Math.max(1, x1 - x0), (box.h - 20) / Math.max(1, y1 - y0));
  const ox = box.x + (box.w - (x1 - x0) * s) / 2 - x0 * s, oy = box.y + (box.h - (y1 - y0) * s) / 2 - y0 * s;
  const P = (x, y) => [ox + x * s, oy + y * s];
  ctx.save();
  // part areas (tile + overlap)
  split.parts.forEach((p, i) => {
    const a = p.area;
    const [ax, ay] = P(a.x0, a.y0);
    ctx.fillStyle = (highlight === p.index ? '#fff3c4' : '#f7f4ee');
    ctx.globalAlpha = highlight == null || highlight === p.index ? 1 : 0.6;
    ctx.fillRect(ax, ay, (a.x1 - a.x0) * s, (a.y1 - a.y0) * s);
    ctx.globalAlpha = 1;
    void i;
  });
  // stitches of every part, in its place on the fabric
  ctx.lineCap = 'round';
  split.parts.forEach((p, i) => {
    for (const b of p.blocks) {
      ctx.strokeStyle = b.marks ? MARK : partColors ? TINTS[i % TINTS.length] : b.color;
      ctx.globalAlpha = highlight == null || highlight === p.index || b.marks ? 1 : 0.25;
      ctx.lineWidth = b.marks ? 2 : Math.max(0.6, 0.35 * s);
      ctx.beginPath();
      for (let k = 0; k < b.flags.length; k++) {
        const [x, y] = P(b.xy[k * 2] + p.offset.x, b.xy[k * 2 + 1] + p.offset.y);
        if (k === 0 || b.flags[k] & 1) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  });
  ctx.globalAlpha = 1;
  // split lines
  ctx.strokeStyle = '#222'; ctx.lineWidth = 2; ctx.setLineDash([10, 6]);
  for (const x of X.slice(1, -1)) { ctx.beginPath(); ctx.moveTo(...P(x, y0)); ctx.lineTo(...P(x, y1)); ctx.stroke(); }
  for (const y of Y.slice(1, -1)) { ctx.beginPath(); ctx.moveTo(...P(x0, y)); ctx.lineTo(...P(x1, y)); ctx.stroke(); }
  ctx.setLineDash([]);
  // crosses
  ctx.strokeStyle = MARK; ctx.lineWidth = 3;
  for (const m of split.marks) {
    const [cx, cy] = P(m.x, m.y), r = Math.max(6, 3 * s);
    ctx.beginPath(); ctx.moveTo(cx - r, cy); ctx.lineTo(cx + r, cy); ctx.moveTo(cx, cy - r); ctx.lineTo(cx, cy + r); ctx.stroke();
  }
  // part numbers
  if (numbers) {
    for (const p of split.parts) {
      const [cx, cy] = P((p.tile.x0 + p.tile.x1) / 2, (p.tile.y0 + p.tile.y1) / 2);
      const r = Math.max(18, Math.min(34, Math.min(p.tile.x1 - p.tile.x0, p.tile.y1 - p.tile.y0) * s * 0.18));
      ctx.fillStyle = p.fits ? BRAND : '#c62828';
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = `bold ${Math.round(r * 1.1)}px Rubik, Arial, sans-serif`;
      ctx.fillText(String(p.index), cx, cy + 1);
    }
  }
  ctx.restore();
  return { s, ox, oy };
}

export function renderSplitSheet(split, { name = 'עיצוב', hoopLabel = '', overlap = 10 } = {}) {
  const W = 1240;
  const N = split.parts.length;
  const rowH = 250;
  const steps = [
    'לפני שמתחילים: מותחים את הבד עם פליזלין (מייצב) מתחת. בגלל שמזיזים את הבד כמה פעמים – כדאי מייצב גדול שמכסה את כל הציור.',
    `רוקמים את החלקים לפי הסדר: 1, 2, 3… כל חלק הוא קובץ נפרד (part1-of${N}, part2-of${N} וכן הלאה).`,
    'כל חלק מתחיל בצלבים אדומים קטנים (שלב הצבע הראשון). אלה סימני היישור – הם נרקמים על קו החלוקה, בדיוק באותו מקום בשני חלקים שכנים.',
    'חלק 1: מותחים את הבד בחישוק כך שהאזור של חלק 1 במרכז, ורוקמים את כל החלק – כולל הצלבים.',
    'מעבר לחלק הבא: משחררים את החישוק, מזיזים את הבד כך שהאזור של החלק הבא יהיה במרכז החישוק (הצלבים שכבר נרקמו נראים בצד), ומותחים שוב.',
    'יישור: פותחים במכונה את הקובץ של החלק הבא. מזיזים את המסגרת במכונה (עם החיצים) עד שהמחט עומדת בדיוק מעל מרכז הצלב שכבר רקום. אפשר להריץ את שלב הצלבים לאט, או במצב מעקב (Trace), ולבדוק שהצלבים החדשים יושבים בדיוק על הישנים. אם לא – מתקנים את המסגרת ומתחילים שוב.',
    'כשהצלבים מתאימים – ממשיכים לרקום את שאר החלק.',
    'בסוף: את תפרי הצלבים אפשר לפרום בעדינות. טיפ: לשלב הצלבים שמים חוט בצבע הבד או חוט מסיס במים, ואז לא צריך לפרום.',
  ];
  const c = document.createElement('canvas');
  // measure the steps first
  const tmp = c.getContext('2d');
  tmp.font = '27px Rubik, Arial, sans-serif';
  const stepLines = steps.map((t, i) => wrap(tmp, `${i + 1}. ${t}`, W - 100));
  const stepsH = stepLines.reduce((s, l) => s + l.length * 38 + 14, 0);
  const H = 110 + 40 + 620 + 70 + stepsH + 60 + N * rowH + 60;
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  ctx.direction = 'rtl';
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = BRAND; ctx.fillRect(0, 0, W, 110);
  ctx.fillStyle = '#fff'; ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
  ctx.font = 'bold 44px Rubik, Arial, sans-serif';
  ctx.fillText('פיצול לחישוקים – ' + name, W - 40, 70);
  ctx.fillStyle = '#333'; ctx.font = '28px Rubik, Arial, sans-serif';
  ctx.fillText(`${N} חלקים · חישוק: ${hoopLabel} · חפיפה: ${(overlap / 10).toFixed(1)} ס״מ · גודל כולל: ${((split.bounds.w) / 10).toFixed(1)} × ${((split.bounds.h) / 10).toFixed(1)} ס״מ`, W - 40, 150);
  // overview
  ctx.strokeStyle = '#ddd'; ctx.strokeRect(40, 170, W - 80, 600);
  drawSplitOverview(ctx, split, { x: 40, y: 170, w: W - 80, h: 600 });
  ctx.direction = 'rtl'; ctx.textAlign = 'right';
  ctx.fillStyle = '#555'; ctx.font = '24px Rubik, Arial, sans-serif';
  ctx.fillText('מספר בעיגול = סדר הרקמה · קו מקווקו = קו החלוקה · ✚ אדום = צלב יישור', W - 40, 805);
  // steps
  let y = 860;
  ctx.fillStyle = BRAND; ctx.font = 'bold 32px Rubik, Arial, sans-serif';
  ctx.fillText('איך רוקמים – שלב אחרי שלב', W - 40, y); y += 46;
  ctx.fillStyle = '#222'; ctx.font = '27px Rubik, Arial, sans-serif';
  for (const lines of stepLines) { for (const l of lines) { ctx.fillText(l, W - 50, y); y += 38; } y += 14; }
  // parts
  y += 20;
  split.parts.forEach((p) => {
    ctx.strokeStyle = '#e4dde4'; ctx.strokeRect(40, y, W - 80, rowH - 20);
    const th = thumbnail({ blocks: p.blocks }, rowH - 40, '#f7f5f0');
    ctx.drawImage(th, 60, y + 10);
    const st = compiledStats({ blocks: p.blocks });
    ctx.fillStyle = p.fits ? BRAND : '#c62828'; ctx.font = 'bold 34px Rubik, Arial, sans-serif'; ctx.textAlign = 'right';
    ctx.fillText(`חלק ${p.index} מתוך ${N}${p.fits ? '' : ' – ⚠️ גדול מהחישוק'}`, W - 70, y + 52);
    ctx.fillStyle = '#333'; ctx.font = '26px Rubik, Arial, sans-serif';
    const neighbours = split.parts.filter((q) => q !== p && Math.abs(q.col - p.col) + Math.abs(q.row - p.row) === 1).map((q) => q.index);
    const lines = [
      `גודל על החישוק: ${(p.bounds.w / 10).toFixed(1)} × ${(p.bounds.h / 10).toFixed(1)} ס״מ`,
      `מיקום בציור: עמודה ${p.col + 1}, שורה ${p.row + 1}${neighbours.length ? ` · צמוד לחלקים ${neighbours.join(', ')}` : ''}`,
      `צלבי יישור: ${p.marks.length} · תפרים: ${st.stitches.toLocaleString('he-IL')} · כ-${Math.max(1, Math.round(st.minutes))} דקות`,
    ];
    lines.forEach((t, i) => ctx.fillText(t, W - 70, y + 100 + i * 40));
    y += rowH;
  });
  return c;
}
