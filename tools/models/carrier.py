# The carrier, the capital ship of the game, in the low-poly style of the
# fighter: the shape the drawings gave it (shipshd/destroyer.js), the
# surface of the fighter. In front the broad head whose flanks curve out
# backwards, a ribbed deck set into it; behind it the taller midsection with
# its raised spine and the emblem, gun turrets all along; at the stern two
# engine nacelles with machinery between them. Far out on both sides the
# landing decks, open at both ends, held by three cross struts.
#
#   blender -b --python tools/models/carrier.py -- <fighter.glb> <scout.blend> <carrier.glb>
#   node tools/models/glb2js.mjs <carrier.glb> client/js/render/models/carrier.js --up 9
#
# The fighter's model lends its material (the palette) and its frame, the
# scout's template the engines. Positions are those of the drawings (bow at
# 52, stern at -38); the model is scaled to the length 100 afterwards.
import math
import os
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy  # noqa: E402
import bmesh  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402
from lowpoly_bpy import Model, load_parts  # noqa: E402

fighter, blend, out = sys.argv[sys.argv.index('--') + 1:][:3]


# ----------------------------------------------------------------- Layout
# As in the drawings: the head's half width, broad at the back; the
# midsection's, a bulge in the middle; how the head gets lower towards the bow
def head_half(x):
    return 6.6 + 6.8 * (1 - ((x - 18) / 33) ** 2)


def mid_half(x):
    return 9.2 + 1.5 * math.sin(math.pi * (19 - x) / 46)


def head_scale(x):
    return 1 - 0.6 * min(1, max(0, (x - 20) / 32))


# Sections: x, half width, middle height, height above it, depth below it[, y]
HEAD = [(x, head_half(x), 0.5 * head_scale(x), 6.1 * head_scale(x), 6.1 * head_scale(x)) for x in range(18, 51, 3)]
HEAD += [(51.2, 6.2, 0.5 * head_scale(51.2), 6.1 * head_scale(51.2), 6.1 * head_scale(51.2)), (52.2, 4.8, 0.4, 1.9, 1.9)]
MID = [(x, mid_half(x), 0.55, 6.85, 6.85) for x in (-27, -22, -16, -10, -4, 2, 8, 14, 19.5)]
SPINE = [(-26, 1.8, 7.95, 0.75, 0.75), (18, 1.8, 7.95, 0.75, 0.75)]
NACELLE = {'y': 6.6, 'keys': [(-35, 4.0, 0, 4.0, 4.0), (-27, 4.4, 0, 4.4, 4.4), (-24.5, 4.0, 0, 4.0, 4.0), (-22, 1.6, 0, 1.6, 1.6)]}
MACHINERY = [(-35, 3, 0, 2, 2), (-23, 3, 0, 2, 2)]
# The landing decks round their centre line y POD, from x 17 back to -27;
# both their ends open as bays
POD = {'y': 16.4, 'z': -2.6, 'h': 2.3, 'x': (17.0, -27.0)}
STRUTS = [(7.6, 10.8), (-3.4, -0.2), (-14.4, -11.2)]
STRUT = {'t': 0.9, 'path': [(0, 7.6), (9, 7.6), (14.5, 0.4), (19.8, -1.2)], 'windows': (10.6, 13.7)}
TUBES = [11.4, 12.9]
# The guns: x, y, the height they stand at, radius
TURRETS = ([(x, y, 8.7, 1.15) for x in (5.4, 2.8, -17.4, -20) for y in (-1.4, 1.4)]
           + [(x, y, 7.2, 1.0) for x in (16.4, 13, 3.8, -7.8, -20.6, -25) for y in (-7.9, 7.9)]
           + [(-28.6, y, 4.3, 1.0) for y in (-6.6, 6.6)]
           + [(x, y, 6.6 * head_scale(x) - 0.2, 1.15) for x in (22.5, 28.5, 34.5) for y in (-8.6, 8.6)])
EMBLEM = {'x': 14.6, 'r': 2.9, 'core': 1.85, 'z': 8.7}
# The deck set into the head, its ribs; the empire colour across the head
DECK = {'x': (19.0, 34.0), 'half': 4.6, 'rib': 1.6}
BAND, MARKS = (42.2, 43.4), {'x': (46.4, 47.7), 'y': (4.0, 6.6)}
# The engines, after the scout's: x of the nozzle, y, z, radius, length
ENGINES = [(-38, 6.6, 0, 3.2, 6), (-38, -6.6, 0, 3.2, 6), (-35.5, 1.5, 0, 1.2, 3), (-35.5, -1.5, 0, 1.2, 3)]
SCOUT_ENGINE = {'x': 0.59, 'z': 1.415, 'r': 0.55, 'front': 0.55, 'rear': 3.32}
# Rows of small windows along the flanks of head and midsection
DECKS = {'pitch': 1.6, 'frame': 0.6, 'rows': [(2.6, 3.4), (-0.4, 0.4)], 'x': (-26.0, 48.0)}
FACETS = {'head': 900, 'mid': 1100, 'spine': 80, 'nacelle': 220, 'machinery': 60, 'pod': 500, 'tube': 24,
          'turret': 40, 'barrel': 12}

m = Model(fighter)
bm = m.bm
bmesh.ops.delete(bm, geom=list(bm.verts), context='VERTS')
GOLD = '#e8c547'
m.add_colour(GOLD)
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
            out.append(tuple(a[k] + (b[k] - a[k]) * t for k in range(len(a))))
    return out + [keys[-1]]


def loft(target, keys, y0=0.0, around=40, p=0.42):
    """A closed hull through the sections, decimated to target facets in the
    manner of the templates: an uneven net of triangles."""
    tmp = bmesh.new()
    rings = []
    for key in stations(keys):
        x, w, zc, up, down = key[:5]
        yc = key[5] if len(key) > 5 else 0.0
        ring = []
        for i in range(around):
            y, z = superellipse(2 * math.pi * i / around, w, zc, up, down, p)
            ring.append(tmp.verts.new((x, y0 + yc + y, z)))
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




def bar(x0, x1, path, t, part, detail=None):
    """A flat bar along the path (y, z) across the ship, from x0 to x1,
    mirrored to both sides: a strut from one landing deck to the other."""
    pts = [(-y, z) for y, z in reversed(path)] + [p for p in path if p[0] > 0]
    rings = []
    for i, (y, z) in enumerate(pts):
        a, b = pts[max(0, i - 1)], pts[min(len(pts) - 1, i + 1)]
        d = Vector((b[0] - a[0], b[1] - a[1])).normalized()
        nrm = Vector((-d.y, d.x)) * t / 2
        rings.append([bm.verts.new((x, y + s * nrm.x, z + s * nrm.y)) for x in (x0, x1) for s in (1, -1)])
    made = []
    for a, b in zip(rings, rings[1:]):
        for i, j in ((0, 1), (1, 3), (3, 2), (2, 0)):
            made.append(bm.faces.new((a[i], a[j], b[j], b[i])))
    made.append(bm.faces.new((rings[0][0], rings[0][1], rings[0][3], rings[0][2])))
    made.append(bm.faces.new((rings[-1][0], rings[-1][2], rings[-1][3], rings[-1][1])))
    for f in made:
        kind[f] = (part, detail)


# ------------------------------------------------------------------ Hull
add(*loft(FACETS['head'], HEAD, p=0.28), 'head')
add(*loft(FACETS['mid'], MID, p=0.3), 'mid')
add(*loft(FACETS['spine'], SPINE, p=0.15, around=16), 'spine')
add(*loft(FACETS['machinery'], MACHINERY, p=0.2, around=16), 'machinery')
for s in (1, -1):
    add(*loft(FACETS['nacelle'], NACELLE['keys'], y0=s * NACELLE['y'], p=1.0, around=28), 'nacelle')
    # the landing deck: its outer flank bulges, the inner one only slightly
    keys = []
    for i in range(12):
        t = i / 11
        x = POD['x'][1] + (POD['x'][0] - POD['x'][1]) * t
        bulge = math.sin(math.pi * t)
        keys.append((x, 1.9 + 1.3 * bulge, POD['z'], POD['h'], POD['h'], s * (POD['y'] + 0.3 * bulge)))
    add(*loft(FACETS['pod'], keys, p=0.3), 'pod', s)
    for y in TUBES:
        for (a0, a1), (b0, b1) in zip(STRUTS[1:], STRUTS[:-1]):
            add(*loft(FACETS['tube'], [(max(a0, a1), 0.32, 3.4, 0.32, 0.32), (min(b0, b1), 0.32, 3.4, 0.32, 0.32)],
                      y0=s * y, p=1.0, around=8), 'tube')
for x0, x1 in STRUTS:
    bar(min(x0, x1), max(x0, x1), STRUT['path'], STRUT['t'], 'strut')
for x, y, z, r in TURRETS:
    tmp = bmesh.new()
    bmesh.ops.create_icosphere(tmp, subdivisions=1, radius=r, matrix=Matrix.Translation((x, y, z)) @ Matrix.Diagonal((1, 1, 0.7, 1)))
    bmesh.ops.delete(tmp, geom=[v for v in tmp.verts if v.co.z < z - 0.3 * r], context='VERTS')
    tmp.verts.index_update()
    add([v.co.copy() for v in tmp.verts], [tuple(v.index for v in f.verts) for f in tmp.faces], 'turret')
    tmp.free()
    for dy in (-0.38 * r, 0.38 * r):
        add(*loft(FACETS['barrel'], [(x, 0.13 * r, z + 0.25 * r, 0.13 * r, 0.13 * r), (x + 2.4 * r, 0.13 * r, z + 0.25 * r, 0.13 * r, 0.13 * r)],
                  y0=y + dy, p=1.0, around=6), 'barrel')
E = EMBLEM
made = bmesh.ops.create_cone(bm, cap_ends=True, segments=24, radius1=E['r'], radius2=E['r'], depth=0.5,
                             matrix=Matrix.Translation((E['x'], 0, E['z'])))
for f in {f for v in made['verts'] for f in v.link_faces}:
    kind[f] = ('emblem', None)

# --------------------------------------------------------------- Engines
parts = load_parts(blend, {'Engines': 1800}, smooth={'Engines'})
engines = next((pts, faces) for name, pts, faces in parts if name == 'Engines')
# the scout's starboard engine, four times over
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

bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
tri = bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
for new, old in tri['face_map'].items():
    kind[new] = kind.get(old, ('head', None))
bm.normal_update()


# ---------------------------------------------------- Markings and windows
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


def keep(faces, part, detail=None):
    for f in faces:
        if f.is_valid:
            kind[f] = (part, detail)


def faces_of(part, test):
    return [f for f in bm.faces if kind.get(f, ('',))[0] == part and test(f)]


# the deck in the head and its ribs, the band and the marks in the empire colour
top = faces_of('head', lambda f: f.normal.z > 0.5)
planes = [(Vector((0, s * DECK['half'], 0)), Vector((0, 1, 0))) for s in (1, -1)]
planes += [(Vector((x, 0, 0)), Vector((1, 0, 0))) for x in DECK['x'] + BAND + MARKS['x']]
planes += [(Vector((0, s * y, 0)), Vector((0, 1, 0))) for s in (1, -1) for y in MARKS['y']]
keep(cut(top, planes), 'head')
deck = faces_of('head', lambda f: f.normal.z > 0.5 and DECK['x'][0] < f.calc_center_median().x < DECK['x'][1]
                and abs(f.calc_center_median().y) < DECK['half'])
x, ribs = DECK['x'][0], []
while x < DECK['x'][1]:
    ribs += [x + DECK['rib'] * 0.6]
    x += DECK['rib']
    ribs += [x]
keep(cut(deck, [(Vector((v, 0, 0)), Vector((1, 0, 0))) for v in ribs]), 'head', 'deck')
# the emblem's ring and its golden core
keep(cut(faces_of('emblem', lambda f: f.normal.z > 0.9), []), 'emblem')
# the windows in the struts, where they reach out over the gap
keep(cut(faces_of('strut', lambda f: True), [(Vector((0, s * y, 0)), Vector((0, 1, 0))) for s in (1, -1) for y in STRUT['windows']]), 'strut')
# the corners of the landing decks' fronts, in the empire colour
for s in (1, -1):
    keep(cut(faces_of('pod', lambda f: kind[f][1] == s and f.normal.z > 0.3),
             [(Vector((x, 0, 0)), Vector((1, 0, 0))) for x in (14.4, 16.1)]), 'pod', s)
D = DECKS
flank = [f for f in bm.faces if kind.get(f, ('',))[0] in ('head', 'mid') and abs(f.normal.y) > 0.55
         and D['x'][0] - 2 < f.calc_center_median().x < D['x'][1] + 2
         and D['rows'][-1][0] - 2 < f.calc_center_median().z < D['rows'][0][1] + 2]
was = {f: kind[f][0] for f in flank}
flank = cut(flank, [(Vector((0, 0, z)), Vector((0, 0, 1))) for row in D['rows'] for z in row])
for f in flank:
    if f.is_valid and f not in kind:
        kind[f] = ('head' if f.calc_center_median().x > 18.5 else 'mid', None)
rows = [f for f in flank if f.is_valid and any(a < f.calc_center_median().z < b for a, b in D['rows'])]
for f in cut(rows, [(Vector((x, 0, 0)), Vector((1, 0, 0))) for x in lattice(D['x'][0], D['x'][1], D['pitch'], D['frame'])]):
    if f.is_valid:
        kind[f] = ('head' if f.calc_center_median().x > 18.5 else 'mid', 'flank')
tri = bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
for new, old in tri['face_map'].items():
    kind[new] = kind.get(old, ('head', None))
bm.normal_update()


# --------------------------------------------------------------- Colours
def mottle(f, shades):
    c = f.calc_center_median()
    h = (math.sin(c.x * 12.9898 + c.y * 78.233 + c.z * 37.719) * 43758.5453) % 1
    return shades[int(h * len(shades)) % len(shades)]


WHITE = ['#d0d2d9'] * 5 + ['#c2c3c9'] * 2 + ['#aeafb5']
METAL = ['#929499', '#757477', '#929499', '#aeafb5']
DARK = ['#3c3e41', '#55565c']
ACCENT, ACCENT_LIGHT = '#c46229', '#d6977e'
BLACK = '#0b0d0d'


def window(f, part, detail):
    c, n = f.calc_center_median(), f.normal
    if detail == 'flank' and abs(n.y) > 0.55:
        return (any(a < c.z < b for a, b in D['rows']) and D['x'][0] < c.x < D['x'][1]
                and off_frame(c.x - D['x'][0], D['pitch'], D['frame']))
    return False


def hull(f, n):
    return mottle(f, WHITE) if n.z > -0.35 else mottle(f, METAL)


def colour(f, part, detail):
    c, n = f.calc_center_median(), f.normal
    if window(f, part, detail):
        return BLACK if n.z > 0.3 else mottle(f, [BLACK, '#202327'])
    if part == 'head':
        if n.z > 0.5:
            if detail == 'deck':
                rib = (c.x - DECK['x'][0]) % DECK['rib'] < DECK['rib'] * 0.6
                return mottle(f, METAL[:3]) if rib else mottle(f, DARK)
            if BAND[0] < c.x < BAND[1]:
                return ACCENT
            if MARKS['x'][0] < c.x < MARKS['x'][1] and MARKS['y'][0] < abs(c.y) < MARKS['y'][1]:
                return ACCENT
        return hull(f, n)
    if part == 'mid':
        if n.z > 0.85 and abs(c.y) < 5.4 and -9.6 < c.x < -5.2:
            return mottle(f, METAL)                         # a hatch in the back
        return hull(f, n)
    if part == 'spine':
        return mottle(f, WHITE) if n.z > 0.5 else mottle(f, METAL)
    if part == 'emblem':
        if n.z > 0.9:
            return GOLD if math.hypot(c.x - EMBLEM['x'], c.y) < EMBLEM['core'] else ACCENT
        return mottle(f, METAL)
    if part == 'nacelle':
        if c.x < -32.4:
            return mottle(f, DARK)                          # the darker ring towards the nozzle
        return hull(f, n)
    if part == 'machinery':
        return mottle(f, DARK + METAL[:1])
    if part == 'pod':
        if abs(n.x) > 0.6:
            return BLACK                                    # the bays at both ends
        if 14.4 < c.x < 16.1 and n.z > 0.3 and abs(abs(c.y) - POD['y']) > 0.5:
            return ACCENT                                   # the corners of their fronts
        outer = (c.y - detail * POD['y']) * detail > 0.6
        if outer and abs(n.y) > 0.4:
            return mottle(f, METAL + DARK)                  # the ribbed outer flank
        return hull(f, n)
    if part == 'strut':
        if STRUT['windows'][0] < abs(c.y) < STRUT['windows'][1] and n.z > 0.3:
            return mottle(f, [BLACK, '#202327', '#3c3e41'])
        return mottle(f, WHITE) if n.z > 0.3 else mottle(f, METAL)
    if part == 'tube':
        return mottle(f, ['#d0d2d9', '#c2c3c9'])
    if part == 'turret':
        return mottle(f, METAL[:1] + ['#aeafb5', '#c2c3c9'])
    if part == 'barrel':
        return mottle(f, DARK)
    if part.startswith('engine'):
        if n.x < -0.8:
            return mottle(f, ['#007cdd', '#00bcff', '#0e295a'])
        x, y, z, r, length = ENGINES[int(part[6:])]
        if x + length * 0.89 < c.x and abs(n.x) < 0.5:
            return ACCENT if n.z > 0.3 or abs(n.y) > 0.6 else ACCENT_LIGHT
        return mottle(f, METAL) if detail == 'Metal' else mottle(f, DARK) if detail == 'Grey.dark' else mottle(f, WHITE)
    return hull(f, n)


counts = {}
for f in bm.faces:
    part, detail = kind.get(f, ('head', None))
    m.paint([f], colour(f, part, detail))
    counts[part] = counts.get(part, 0) + 1
print('carrier:', len(bm.faces), 'facets', dict(sorted(counts.items())))
print('grid box:', [round(min(v.co[i] for v in bm.verts), 2) for i in range(3)],
      [round(max(v.co[i] for v in bm.verts), 2) for i in range(3)])
m.save(out)
