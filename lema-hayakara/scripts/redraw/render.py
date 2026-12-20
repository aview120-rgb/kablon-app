import sys, json
g = json.load(open(sys.argv[1])); out = sys.argv[2]
sw = float(sys.argv[3]) if len(sys.argv) > 3 else 0.45   # stroke width, mm
M = 4.0  # white margin, mm
W, H = g['w'] + 2 * M, g['h'] + 2 * M
import math
def smooth(pts, sig=0.3, closed=False):
    # resample every 0.1 mm, then a gentle gaussian along the line (ends stay put): removes the fax wobble
    if len(pts) < 3: return pts
    d = [pts[0]]
    for i in range(1, len(pts)):
        A, B = pts[i - 1], pts[i]; L = math.hypot(B['x'] - A['x'], B['y'] - A['y']); n = max(1, int(L / 0.1))
        for t in range(1, n + 1): d.append({'x': A['x'] + (B['x'] - A['x']) * t / n, 'y': A['y'] + (B['y'] - A['y']) * t / n})
    r = int(sig / 0.1 * 2.5); w = [math.exp(-0.5 * (j * 0.1 / sig) ** 2) for j in range(-r, r + 1)]
    out = []
    for i in range(len(d)):
        if not closed and (i == 0 or i == len(d) - 1): out.append(d[i]); continue
        sx = sy = sw_ = 0
        for j in range(-r, r + 1):
            k = i + j
            if closed: k %= len(d)
            elif k < 0 or k >= len(d): continue
            # near the ends the window shrinks symmetrically so the end does not drift
            if not closed and (i - abs(j) < 0 or i + abs(j) > len(d) - 1): continue
            sx += d[k]['x'] * w[j + r]; sy += d[k]['y'] * w[j + r]; sw_ += w[j + r]
        out.append({'x': sx / sw_, 'y': sy / sw_})
    return out[::2] if len(out) > 6 else out
def path(pts, close=False):
    if len(pts) < 2: return ''
    s = 'M%.3f %.3f' % (pts[0]['x'] + M, pts[0]['y'] + M)
    # smooth: quadratic curves through midpoints (no corners lost: points are dense where the line turns)
    if len(pts) > 2:
        for i in range(1, len(pts) - 1):
            mx = (pts[i]['x'] + pts[i + 1]['x']) / 2 + M; my = (pts[i]['y'] + pts[i + 1]['y']) / 2 + M
            s += ' Q%.3f %.3f %.3f %.3f' % (pts[i]['x'] + M, pts[i]['y'] + M, mx, my)
    s += ' L%.3f %.3f' % (pts[-1]['x'] + M, pts[-1]['y'] + M)
    return s + (' Z' if close else '')
parts = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}mm" height="{H}mm" viewBox="0 0 {W:.3f} {H:.3f}">',
         f'<rect width="100%" height="100%" fill="#fff"/>']
for sh in g.get('solids', []):
    d = path(sh['outer'], True) + ''.join(' ' + path(h, True) for h in sh.get('holes', []))
    parts.append(f'<path d="{d}" fill="#000" fill-rule="evenodd" stroke="#000" stroke-width="{sw*0.6}" stroke-linejoin="round"/>')
parts.append(f'<g fill="none" stroke="#000" stroke-width="{sw}" stroke-linecap="round" stroke-linejoin="round">')
SIG = float(sys.argv[4]) if len(sys.argv) > 4 else 0.3
def dp(pts, tol):
    # Douglas-Peucker: a long wall/stone line becomes straight pieces (the fax made it wavy)
    if len(pts) < 3: return pts
    A, B = pts[0], pts[-1]; dx, dy = B['x'] - A['x'], B['y'] - A['y']; L = math.hypot(dx, dy) or 1e-9
    best, bi = 0, 0
    for i in range(1, len(pts) - 1):
        d = abs((pts[i]['x'] - A['x']) * dy - (pts[i]['y'] - A['y']) * dx) / L
        if d > best: best, bi = d, i
    if best <= tol: return [A, B]
    return dp(pts[:bi + 1], tol)[:-1] + dp(pts[bi:], tol)
def length(p): return sum(math.hypot(p[i]['x'] - p[i - 1]['x'], p[i]['y'] - p[i - 1]['y']) for i in range(1, len(p)))
for pts in g['lines']:
    # long lines (walls, stones, columns) are smoothed more; small details keep their shape
    L = length(pts); sg = SIG * 2 if L > 6 else SIG if L > 2 else SIG * 0.6
    q = smooth(pts, sg) if SIG > 0 else pts
    chord = math.hypot(pts[-1]['x'] - pts[0]['x'], pts[-1]['y'] - pts[0]['y'])
    if L > 3 and chord > 0.75 * L: q = dp(q, 0.12)     # only lines that are basically straight (not rings, arches)
    parts.append(f'<path d="{path(q)}"/>')
for pts in g.get('extra', []):
    parts.append(f'<path d="{path(pts)}"/>')
parts.append('</g></svg>')
open(out, 'w').write('\n'.join(parts))
