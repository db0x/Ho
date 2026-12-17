# The colony ship, the largest ship of the game, in the low-poly style of
# the fighter: on its back the three biospheres, the hallmark of the
# settler ship - parks of meadows, woods and a lake in their collars, under
# vaults of real glass that the game draws over them (shipshd/colony.js).
# Under them the mass: a deep hull with rows of windows, a keel and tanks
# along its lower flanks; before them the armoured bow with its eye, behind
# them the stern block with the bridge and three engines after the scout's.
#
#   blender -b --python tools/models/colony.py -- <fighter.glb> <scout.blend> <colony.glb>
#   node tools/models/glb2js.mjs <colony.glb> client/js/render/models/colony.js --up 9
#
# The fighter's model lends its material (the palette, which gets the
# colours of the parks added) and its frame, the scout's template its
# engines. Positions are on the grid of the game (see lowpoly_bpy.py), the
# ship from -50 to 50 along x, as the drawings had it.
import math
import os
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy  # noqa: E402
import bmesh  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402
from mathutils.geometry import delaunay_2d_cdt  # noqa: E402
from lowpoly_bpy import Model, load_parts  # noqa: E402

fighter, blend, out = sys.argv[sys.argv.index('--') + 1:][:3]

# ----------------------------------------------------------------- Layout
# Sections from stern to bow: x, half width, middle height, height of the
# top above it, depth of the bottom below it. The back lies at z 1.
HULL = [(-33, 7, -3, 4, 6), (-29, 10, -4, 5, 10), (25, 10, -4, 5, 10), (31, 8.5, -3, 4, 7)]
BOW = [(30, 9.2, -3, 4.5, 8), (36.5, 9.2, -3, 4.5, 7.5), (45, 6.6, -2.5, 3.5, 5), (49.2, 3, -2, 2, 2.6), (50, 1, -2, 0.8, 1)]
STERN = [(-48, 9, -3, 4, 7), (-45, 12.4, -3, 4.5, 9), (-35, 12.4, -3, 4.5, 9), (-31, 7, -3, 4, 6)]
HOUSE = [(-45, 4.4, 2.6, 2.2, 2.2), (-44, 5.2, 2.8, 2.3, 2.3), (-35.6, 5.2, 2.8, 2.3, 2.3), (-34.4, 4.0, 2.6, 1.6, 2.0)]
KEEL = [(-24, 2, -15.5, 2, 2), (-20, 4, -15.5, 2.5, 3.5), (18, 4, -15.5, 2.5, 3.5), (22, 2, -15.5, 2, 2)]
TANKS = [(-27, -12), (-8, 6), (10, 25)]       # along the lower flanks, from - to
TANK = {'y': 10.5, 'z': -9, 'w': 3.2, 'bands': 2.6}
# The biospheres as the drawings have them: x, radius, how far the park is
# turned; their collar, how high it stands and how deep the park lies in it
DOMES = [(-26.5, 10, 2.1), (-3.5, 13.3, -0.9), (21, 11, 0.5)]
COLLAR = {'out': 1.9, 'top': 3.6, 'park': 3.2, 'segments': 48, 'marks': 0.3}
PARK = {'step': 1.35}
# The engines, after the scout's: x of the nozzle, y, z, radius, length
ENGINES = [(-50, 0, -3, 5.2, 10), (-49, 8.6, -3, 3.6, 8), (-49, -8.6, -3, 3.6, 8)]
SCOUT_ENGINE = {'x': 0.59, 'z': 1.415, 'r': 0.55, 'front': 0.55, 'rear': 3.32}
# Rows of small windows along the flanks: pitch, frame, rows (z from, to), x
DECKS = {'pitch': 1.6, 'frame': 0.6, 'rows': [(-2.4, -1.5), (-4.9, -4.0)], 'x': (-28.0, 44.0)}
FACETS = {'hull': 1300, 'bow': 500, 'stern': 600, 'house': 200, 'keel': 200, 'tank': 160}
# The parks, as the drawings paint them
PARKS = {'lawn': '#9df08f', 'green': '#4fc463', 'deep': '#2a8f48', 'meadow': '#c6efa0', 'sand': '#e9e2b8',
         'lake': '#6fd0ff', 'lake.deep': '#2f86d6', 'river': '#4fb4f0', 'wood': '#1f7a3c', 'tree': '#3fae57',
         'lens': '#7fe9ff'}

m = Model(fighter)
bm = m.bm
bmesh.ops.delete(bm, geom=list(bm.verts), context='VERTS')
for c in PARKS.values():
    m.add_colour(c)
kind = {}                                       # face -> (part, detail)


def superellipse(t, w, zc, up, down, p=0.42):
    c, s = math.cos(t), math.sin(t)
    return (math.copysign(w * abs(c) ** p, c), zc + math.copysign((up if s > 0 else down) * abs(s) ** p, s))


def stations(keys, step=1.5):
    """Sections every step along x, each interpolated between the key ones."""
    out = []
    for (a, b) in zip(keys, keys[1:]):
        n = max(1, round((b[0] - a[0]) / step))
        for i in range(n):
            t = i / n
            out.append(tuple(a[k] + (b[k] - a[k]) * t for k in range(5)))
    return out + [keys[-1]]


def loft(target, keys, y0=0.0, around=40, p=0.42):
    """A closed hull through the sections, decimated to target facets in the
    manner of the templates: an uneven net of triangles."""
    tmp = bmesh.new()
    rings = []
    for x, w, zc, up, down in stations(keys):
        ring = []
        for i in range(around):
            y, z = superellipse(2 * math.pi * i / around, w, zc, up, down, p)
            ring.append(tmp.verts.new((x, y0 + y, z)))
        rings.append(ring)
    for a, b in zip(rings, rings[1:]):
        for i in range(around):
            j = (i + 1) % around
            tmp.faces.new((a[i], a[j], b[j], b[i]))
    tmp.faces.new(rings[0])
    tmp.faces.new(list(reversed(rings[-1])))
    bmesh.ops.recalc_face_normals(tmp, faces=list(tmp.faces))
    return decimate(tmp, target)


def decimate(tmp, target):
    me = bpy.data.meshes.new('part')
    tmp.to_mesh(me)
    tmp.free()
    ob = bpy.data.objects.new('part', me)
    bpy.context.scene.collection.objects.link(ob)
    full = sum(len(p.vertices) - 2 for p in me.polygons)
    ob.modifiers.new('decimate', 'DECIMATE').ratio = min(1.0, target / max(1, full))
    dg = bpy.context.evaluated_depsgraph_get()
    ev = ob.evaluated_get(dg).to_mesh()
    return [v.co.copy() for v in ev.vertices], [tuple(p.vertices) for p in ev.polygons]


def add(pts, faces, part, detail=None, at=Matrix.Identity(4)):
    vs = [bm.verts.new(at @ p) for p in pts]
    made = []
    for idx in faces:
        try:
            f = bm.faces.new([vs[i] for i in idx])
        except ValueError:
            continue
        kind[f] = (part, detail(f) if callable(detail) else detail)
        made.append(f)
    return made



# ------------------------------------------------------------------ Hull
add(*loft(FACETS['hull'], HULL), 'hull')
add(*loft(FACETS['bow'], BOW, p=0.6), 'bow')
add(*loft(FACETS['stern'], STERN, p=0.35), 'stern')
add(*loft(FACETS['house'], HOUSE, p=0.2), 'house')
add(*loft(FACETS['keel'], KEEL, around=24), 'keel')
for x0, x1 in TANKS:
    w = TANK['w']
    keys = [(x0, w * 0.45, TANK['z'], w * 0.45, w * 0.45), (x0 + 1.0, w * 0.85, TANK['z'], w * 0.85, w * 0.85),
            (x0 + 2.2, w, TANK['z'], w, w), (x1 - 2.2, w, TANK['z'], w, w),
            (x1 - 1.0, w * 0.85, TANK['z'], w * 0.85, w * 0.85), (x1, w * 0.45, TANK['z'], w * 0.45, w * 0.45)]
    for side in (1, -1):
        add(*loft(FACETS['tank'], keys, y0=side * TANK['y'], around=24, p=1.0), 'tank')

# ------------------------------------------------------- Collars and parks
for n, (x, R, turn) in enumerate(DOMES):
    C, S = COLLAR, COLLAR['segments']
    # the collar: its wall from the hull up, its rim, the inner wall down to the park
    profile = [(R + C['out'], -1.0), (R + C['out'], C['top']), (R, C['top']), (R, C['park'])]
    rings = [[bm.verts.new((x + r * math.cos(2 * math.pi * i / S), r * math.sin(2 * math.pi * i / S), z))
              for i in range(S)] for r, z in profile]
    for k, (a, b) in enumerate(zip(rings, rings[1:])):
        for i in range(S):
            j = (i + 1) % S
            kind[bm.faces.new((a[i], a[j], b[j], b[i]))] = ('collar', (n, k))
    # the park: an uneven net of triangles, as the facets of the hull
    step = PARK['step']
    pts = [Vector((R * math.cos(2 * math.pi * i / S), R * math.sin(2 * math.pi * i / S))) for i in range(S)]
    rows = int(R / step) + 1
    for a in range(-rows, rows + 1):
        for b in range(-rows, rows + 1):
            px, py = (a + 0.5 * (b % 2)) * step, b * step * 0.87
            h = math.sin(px * 12.9898 + py * 78.233 + n * 7.1) * 43758.5453
            px += ((h % 1) - 0.5) * step * 0.6
            py += (((h * 7.3) % 1) - 0.5) * step * 0.6
            if math.hypot(px, py) < R - step * 0.45:
                pts.append(Vector((px, py)))
    co, _, faces, *_ = delaunay_2d_cdt(pts, [], [], 0, 1e-5)
    vs = [bm.verts.new((x + p.x, p.y, C['park'])) for p in co]
    for f in faces:
        try:
            kind[bm.faces.new([vs[i] for i in f])] = ('park', n)
        except ValueError:
            pass

# --------------------------------------------------------------- Engines
parts = load_parts(blend, {'Engines': 1800}, smooth={'Engines'})
engines = next((pts, faces) for name, pts, faces in parts if name == 'Engines')
# the scout's starboard engine, three times over
pts, faces = engines
one = [(idx, mat) for idx, mat in faces if sum(pts[i].x for i in idx) > 0]
E = SCOUT_ENGINE
for n, (x, y, z, r, length) in enumerate(ENGINES):
    kr, kl = r / E['r'], length / (E['rear'] - E['front'])
    at = (Matrix.Translation((x, y, z)) @ Matrix(((0, -kl, 0, 0), (kr, 0, 0, 0), (0, 0, kr, 0), (0, 0, 0, 1)))
          @ Matrix.Translation((-E['x'], -E['rear'], -E['z'])))
    vs = {}
    for idx, mat in one:
        for i in idx:
            if i not in vs:
                vs[i] = bm.verts.new(at @ pts[i])
        try:
            kind[bm.faces.new([vs[i] for i in idx])] = ('engine%d' % n, mat)
        except ValueError:
            pass


bmesh.ops.recalc_face_normals(bm, faces=[f for f in bm.faces if kind.get(f, ('hull',))[0] not in ('park', 'collar')])
for f in bm.faces:
    part = kind.get(f, ('hull',))[0]
    if part == 'park' and f.normal.z < 0:
        f.normal_flip()
    if part == 'collar':
        # outward on the outer wall and the rim, inward on the inner wall
        x = DOMES[kind[f][1][0]][0]
        c = f.calc_center_median()
        way = Vector((c.x - x, c.y, 0)).normalized() if kind[f][1][1] != 2 else -Vector((c.x - x, c.y, 0)).normalized()
        if kind[f][1][1] == 1:
            way = Vector((0, 0, 1))
        if f.normal.dot(way) < 0:
            f.normal_flip()
tri = bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
for new, old in tri['face_map'].items():
    kind[new] = kind.get(old, ('hull', None))
bm.normal_update()


# --------------------------------------------------------------- Windows
def cut(faces, planes):
    """Cuts the faces along the planes (point, normal); returns the faces after."""
    faces = set(faces)
    for co, no in planes:
        g = [f for f in faces if f.is_valid]
        if not g:
            break
        res = bmesh.ops.bisect_plane(bm, geom=g + list({v for f in g for v in f.verts}) + list({e for f in g for e in f.edges}),
                                     dist=1e-4, plane_co=co, plane_no=no)
        new = {x for x in res['geom'] if isinstance(x, bmesh.types.BMFace)}
        faces = {f for f in faces if f.is_valid} | new
    return faces


def lattice(lo, hi, pitch, frame):
    """The two edges of every frame between lo and hi."""
    out, x = [], lo
    while x <= hi:
        out += [x - frame / 2, x + frame / 2]
        x += pitch
    return out


def off_frame(v, pitch, frame):
    d = (v / pitch) % 1 * pitch
    return frame / 2 < d < pitch - frame / 2


D = DECKS
flank = [f for f in bm.faces if kind.get(f, ('hull',))[0] in ('hull', 'bow') and abs(f.normal.y) > 0.55
         and D['x'][0] - 2 < f.calc_center_median().x < D['x'][1] + 2
         and D['rows'][-1][0] - 2 < f.calc_center_median().z < D['rows'][0][1] + 2]
part_of = {f: kind[f][0] for f in flank}
flank = cut(flank, [(Vector((0, 0, z)), Vector((0, 0, 1))) for row in D['rows'] for z in row])
rows = [f for f in flank if f.is_valid and any(a < f.calc_center_median().z < b for a, b in D['rows'])]
for f in cut(rows, [(Vector((x, 0, 0)), Vector((1, 0, 0))) for x in lattice(D['x'][0], D['x'][1], D['pitch'], D['frame'])]):
    kind[f] = ('hull' if f.calc_center_median().x < BOW[0][0] + 1 else 'bow', 'flank')
for f in flank:
    if f.is_valid and f not in kind:
        kind[f] = ('hull', None)
tri = bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
for new, old in tri['face_map'].items():
    kind[new] = kind.get(old, ('hull', None))
bm.normal_update()


def window(f, part, detail):
    c, n = f.calc_center_median(), f.normal
    if detail == 'flank' and abs(n.y) > 0.55:
        return (any(a < c.z < b for a, b in D['rows']) and D['x'][0] < c.x < D['x'][1]
                and off_frame(c.x - D['x'][0], D['pitch'], D['frame']))
    return False


# --------------------------------------------------------------- Colours
def mottle(f, shades):
    c = f.calc_center_median()
    h = (math.sin(c.x * 12.9898 + c.y * 78.233 + c.z * 37.719) * 43758.5453) % 1
    return shades[int(h * len(shades)) % len(shades)]


WHITE = ['#d0d2d9'] * 5 + ['#c2c3c9'] * 2 + ['#aeafb5']
METAL = ['#929499', '#757477', '#929499', '#aeafb5']
DARK = ['#3c3e41', '#55565c']
ACCENT, ACCENT_LIGHT = '#c46229', '#d6977e'


def park(f, n):
    """The park of dome n as the drawing paints it, in units of a park of radius 15."""
    x, R, turn = DOMES[n]
    c = f.calc_center_median()
    u, v = (c.x - x) * 15 / R, c.y * 15 / R
    u, v = u * math.cos(-turn) - v * math.sin(-turn), u * math.sin(-turn) + v * math.cos(-turn)

    def ell(mx, my, rx, ry, a):
        du, dv = u - mx, v - my
        du, dv = du * math.cos(-a) - dv * math.sin(-a), du * math.sin(-a) + dv * math.cos(-a)
        return (du / rx) ** 2 + (dv / ry) ** 2
    lake = ell(5, 3.6, 5.2, 3.3, 0.4)
    if lake < 1:
        return PARKS['lake'] if lake < 0.5 or v < 4 else PARKS['lake.deep']
    if ell(5, 3.6, 6, 4, 0.4) < 1:
        return PARKS['sand']
    # the river from the lake, out towards the rim
    for (ax, ay), (bx, by) in (((1, 2.6), (-6, 1.2)), ((-6, 1.2), (-13, 4))):
        t = max(0, min(1, ((u - ax) * (bx - ax) + (v - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)))
        if math.hypot(u - ax - t * (bx - ax), v - ay - t * (by - ay)) < 0.75:
            return PARKS['river']
    for tx, ty in ((-7, 7), (-4, 10), (-9, 3), (11, -6), (8, -10), (-1, -9), (-5, -11), (12, -1), (-11, -4), (2, -5)):
        d = math.hypot(u - tx, v - ty)
        if d < 2.1:
            return PARKS['tree'] if d < 1.2 and (u - tx) + (v - ty) < 0 else PARKS['wood']
    for mx, my, rx, ry, a in ((-6, -5, 5, 3, 0.4), (7, -8, 4, 2.4, -0.3), (-2, 9, 5, 2.6, 0.1)):
        if ell(mx, my, rx, ry, a) < 1:
            return PARKS['meadow']
    d = math.hypot(u + 3, v + 4) / 15
    return PARKS['lawn'] if d < 0.35 else PARKS['green'] if d < 0.85 else PARKS['deep']


def colour(f, part, detail):
    c, n = f.calc_center_median(), f.normal
    if window(f, part, detail):
        return '#0b0d0d' if n.z > 0.3 else mottle(f, ['#0b0d0d', '#202327'])
    if part == 'park':
        return park(f, detail)
    if part == 'collar':
        dn, k = detail
        x = DOMES[dn][0]
        a = (math.atan2(c.y, c.x - x) - math.pi / 4) % (math.pi / 2)
        if k == 1 and min(a, math.pi / 2 - a) < COLLAR['marks']:
            return ACCENT                                   # four marks in the empire colour
        return mottle(f, METAL) if k != 0 or n.z < -0.3 else mottle(f, WHITE)
    if part == 'bow':
        if c.x > 45 and abs(c.y) < 3 and n.x > 0.35 and c.z > -3.2:
            return PARKS['lens']                            # the eye
        if 32.4 < c.x < 34.8 and n.z > 0.35:
            return ACCENT                                   # the band across the bow
        return mottle(f, WHITE) if n.z > -0.35 else mottle(f, METAL)
    if part == 'house':
        if n.x > 0.4 and c.z > 2.6:
            return '#0b0d0d'                                # the bridge's panes
        if abs(n.y) > 0.6 and 3.0 < c.z < 3.9:
            return mottle(f, ['#0b0d0d', '#202327'])
        return mottle(f, WHITE) if n.z > 0.2 else mottle(f, METAL)
    if part == 'stern':
        if -39.6 < c.x < -33.6 and abs(n.y) > 0.5 and c.z > -3:
            return ACCENT                                   # a stripe down each flank
        if -47 < c.x < -42 and n.z > 0.5 and abs(c.y) > 7:
            return mottle(f, DARK)                          # the vents
        return mottle(f, WHITE) if n.z > -0.35 else mottle(f, METAL)
    if part.startswith('engine'):
        if n.x < -0.8:
            return mottle(f, ['#007cdd', '#00bcff', '#0e295a'])
        x, y, z, r, length = ENGINES[int(part[6:])]
        if x + length * 0.89 < c.x and abs(n.x) < 0.5:
            return ACCENT if n.z > 0.3 or abs(n.y) > 0.6 else ACCENT_LIGHT
        return mottle(f, METAL) if detail == 'Metal' else mottle(f, DARK) if detail == 'Grey.dark' else mottle(f, WHITE)
    if part == 'tank':
        x0, x1 = next((a, b) for a, b in TANKS if a - 1 <= c.x <= b + 1)
        if c.x > x1 - 2.2 and n.x > 0.35:
            return ACCENT                                   # the front caps
        if min(abs(c.x - (x0 + TANK['bands'])), abs(c.x - (x1 - TANK['bands']))) < 0.6:
            return mottle(f, DARK)
        return mottle(f, WHITE) if n.z > -0.2 else mottle(f, METAL)
    if part == 'keel':
        return mottle(f, METAL)
    # The hull: white above, grey metal underneath, a darker belly
    if n.z < -0.75:
        return mottle(f, METAL + DARK[1:])
    return mottle(f, WHITE) if n.z > -0.35 else mottle(f, METAL + ['#c2c3c9'])


counts = {}
for f in bm.faces:
    part, detail = kind.get(f, ('hull', None))
    m.paint([f], colour(f, part, detail))
    counts[part] = counts.get(part, 0) + 1
print('colony:', len(bm.faces), 'facets', dict(sorted(counts.items())))
print('grid box:', [round(min(v.co[i] for v in bm.verts), 2) for i in range(3)],
      [round(max(v.co[i] for v in bm.verts), 2) for i in range(3)])
m.save(out)
