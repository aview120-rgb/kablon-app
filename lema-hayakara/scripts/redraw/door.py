import sys, json, math
import numpy as np
from PIL import Image
g = json.load(open(sys.argv[1])); base = sys.argv[2]; out = sys.argv[3]
a = np.array(Image.open(base).convert('L')) < 128
ys, xs = np.where(a); x0, x1 = xs.min(), xs.max(); cw = x1 - x0 + 1
k = g['w'] / cw                                     # mm per source pixel
y0 = ys.min()
P = lambda x, y: ((x + 0.5 - x0) * k, (y + 0.5 - y0) * k)
# the two door leaves: inner area of each panel frame (source pixels, corners TL TR BR BL – the wall is in perspective)
leaves = [
    [(1476, 1073), (1498, 1071), (1498, 1245), (1476, 1247)],
    [(1521, 1068), (1546, 1066), (1546, 1239), (1521, 1241)],
]
leaves = [[P(*c) for c in q] for q in leaves]
def inside(q, x, y):
    c = False
    for i in range(4):
        (ax, ay), (bx, by) = q[i], q[(i + 1) % 4]
        if (ay > y) != (by > y) and x < (bx - ax) * (y - ay) / (by - ay) + ax: c = not c
    return c
# 1. take out the old ornaments (circles, triangles) inside the leaves; frame lines stay
def clip(pts):
    out, cur = [], []
    dense = []
    for i in range(len(pts)):
        if i:
            A, B = pts[i - 1], pts[i]; L = math.hypot(B['x'] - A['x'], B['y'] - A['y']); n = max(1, int(L / 0.05))
            for t in range(1, n + 1): dense.append({'x': A['x'] + (B['x'] - A['x']) * t / n, 'y': A['y'] + (B['y'] - A['y']) * t / n})
        else: dense.append(pts[0])
    for p in dense:
        if any(inside(q, p['x'], p['y']) for q in leaves):
            if len(cur) > 1: out.append(cur)
            cur = []
        else: cur.append(p)
    if len(cur) > 1: out.append(cur)
    return out
lines = []
for pts in g['lines']:
    for part in clip(pts):
        L = sum(math.hypot(part[i]['x'] - part[i - 1]['x'], part[i]['y'] - part[i - 1]['y']) for i in range(1, len(part)))
        # little ends of the old ornament left just outside the panel: dropped
        near = lambda p: any(inside(q, p['x'] + dx, p['y'] + dy) for q in leaves for dx in (-0.35, 0, 0.35) for dy in (-0.35, 0, 0.35))
        if L < 0.9 and (near(part[0]) or near(part[-1])): continue
        if L > 0.15: lines.append(part)
removed = len(g['lines'])
# 2. new carved panels in each leaf: an arch at the top, a tall diamond, a rail, a small diamond below
def bil(q, u, v):
    (ax, ay), (bx, by), (cx, cy), (dx, dy) = q
    tx, ty = ax + (bx - ax) * u, ay + (by - ay) * u
    bx2, by2 = dx + (cx - dx) * u, dy + (cy - dy) * u
    return {'x': tx + (bx2 - tx) * v, 'y': ty + (by2 - ty) * v}
extra = []
for q in leaves:
    # arch: a half circle across the top of the leaf
    arch = [bil(q, 0.5 - 0.5 * math.cos(t), 0.115 - 0.095 * math.sin(t)) for t in [i * math.pi / 24 for i in range(25)]]
    extra.append(arch)
    extra.append([bil(q, 0, 0.115), bil(q, 1, 0.115)])                   # spring line under the arch
    extra.append([bil(q, .5, .17), bil(q, .86, .375), bil(q, .5, .58), bil(q, .14, .375), bil(q, .5, .17)])   # tall diamond
    extra.append([bil(q, .5, .27), bil(q, .5, .48)])                     # a line down its middle
    extra.append([bil(q, 0, .625), bil(q, 1, .625)])                     # rail (two lines)
    extra.append([bil(q, 0, .655), bil(q, 1, .655)])
    extra.append([bil(q, .5, .71), bil(q, .84, .825), bil(q, .5, .94), bil(q, .16, .825), bil(q, .5, .71)])   # lower diamond
g2 = {**g, 'lines': lines, 'extra': extra}
json.dump(g2, open(out, 'w'))
print('mm/px', k, 'lines', removed, '->', len(lines), 'new', len(extra))
