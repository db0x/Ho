# The tanker, the biggest of the empire's ships, in the low-poly style of
# the fighter: the shape the drawings gave it (shipshd/tanker.js). Two huge
# tanks, cylinders with domed ends, held by pipes to the spine between them;
# straps round the tanks, valve caps on their backs, a band in the empire
# colour at their stern end and a warning field at their bow end. At the
# bow of the spine the scout's nose with a canopy only the fighter's size -
# a speck on a ship this big; at its stern one of the fighter's nacelles, huge.
#
#   blender -b --python tools/models/tanker.py -- <fighter.glb> <scout.blend> <tanker.glb>
#   node tools/models/glb2js.mjs <tanker.glb> client/js/render/models/tanker.js --up 9
#
# The fighter's model lends its material (the palette), its frame and its
# nacelle, the scout's template the nose. Positions are in the units of the
# drawings; the model is scaled to the length 100 afterwards.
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
# The tanks: radius, distance of their axis from the ship's, from and to x (domes included)
TANK = {'r': 14.0, 'y': 25.0, 'x': (-42.0, 38.0)}
# Straps round them: from x every pitch, their width; the band in the empire
# colour and the warning field, from and to x
STRAPS = {'x': (-30.0, 28.0), 'pitch': 11.6, 'w': 2.2}
BAND, WARN = (-38.0, -33.0), (21.0, 27.0)
VALVES = [-35.0, 21.0]
# The spine between them - sections: x, half width, middle height, height above it, depth below it
SPINE = [(-50, 4.6, 0, 3.6, 3.6), (-46, 6.0, 0, 4.6, 4.6), (28, 6.2, 0, 4.6, 4.6), (33, 5.8, 0.2, 4.4, 4.4)]
PIPES = [-22.0, 4.0, 24.0]                       # from the spine to the tanks, at x
LINE = {'y': -2.6, 'z': 4.6, 'r': 0.7, 'x': (-44.0, 26.0)}   # the pipeline on the spine's back
FRAMES = [-30.0, -10.0, 10.0]
# The engine: x of the nozzle, y, z, radius, length - one of the fighter's nacelles, at the spine's stern
ENGINES = [(-58.0, 0, 0.4, 7.6, 26)]
NACELLE = {'x': (-49.0, -6.0), 'y': 15.25, 'z': 1.1, 'r': 5.5}
# The nose: the scout's nose and the body of its cockpit (in its own units
# the tip of the nose, the cut, the hull's middle height), how much bigger,
# where its tip and that height go
POD = {'parts': {'Fuselage.1': 1500, 'Cockpit': 500, 'Canopy': 300, 'Canopy.glass': 160},
       'tip': 4.502, 'cut': -2.2, 'zero': 0.3, 'scale': 5.6, 'nose': 46.0, 'z': 0.6}
# The canopy at the fighter's size, and smaller still against this ship: in
# the scout's units its front, back and foot; how much bigger, where its
# front goes, how deep its foot sinks into the nose
CANOPY = {'parts': {'Canopy', 'Canopy.glass'}, 'tip': 3.759, 'back': 2.108, 'foot': 0.7,
          'scale': 1.5, 'front': 38.4, 'sink': 0.4}
MATS = ['Grey', 'Grey.dark', 'Brown', 'Glass', 'Metal']
MAST = {'x': 30.0, 'top': 10.5}
FACETS = {'tank': 1400, 'spine': 500, 'strap': 120, 'pipe': 40, 'line': 40}

m = Model(fighter)
bm = m.bm
# The fighter's starboard nacelle, kept with its own colours: each facet's
# corners and their places on the palette
N = NACELLE


def in_nacelle(f):
    return all(N['x'][0] <= v.co.x <= N['x'][1] and math.hypot(v.co.y - N['y'], v.co.z - N['z']) < N['r'] + 0.9
               for v in f.verts)


nacelle = [([v.co.copy() for v in f.verts], [loop[m.uv].uv.copy() for loop in f.loops])
           for f in bm.faces if in_nacelle(f)]
# its real ends: the nozzle's rim and the lip of the intake
N['x'] = (min(p.x for c, _ in nacelle for p in c), max(p.x for c, _ in nacelle for p in c))
print('nacelle:', len(nacelle), 'facets, from', N['x'])
bmesh.ops.delete(bm, geom=list(bm.verts), context='VERTS')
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


def box(x0, x1, y0, y1, z0, z1, part, detail=None):
    made = bmesh.ops.create_cube(bm, size=1, matrix=Matrix.Translation(((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2))
                                 @ Matrix.Diagonal((x1 - x0, y1 - y0, z1 - z0, 1)))
    for f in {f for v in made['verts'] for f in v.link_faces}:
        kind[f] = (part, detail)


def tube(x0, x1, y, z, r, part, detail=None, around=10, target=40):
    add(*loft(target, [(x0, r, z, r, r), (x1, r, z, r, r)], y0=y, p=1.0, around=around), part, detail)


# ------------------------------------------------------------------ Hull
def tank_keys(r, x0, x1, step=1.2):
    """Sections of a cylinder with domed ends, its axis at height 0."""
    keys, x = [], x0
    while x < x1:
        d = max(0.0, max(x0 + r - x, x - (x1 - r)))
        w = math.sqrt(max(0.0, r * r - d * d))
        keys.append((x, max(w, 0.3), 0, max(w, 0.3), max(w, 0.3)))
        x += step if d < r * 0.6 else step / 3
    return keys + [(x1, 0.3, 0, 0.3, 0.3)]


T = TANK
for s in (1, -1):
    add(*loft(FACETS['tank'], tank_keys(T['r'], *T['x']), y0=s * T['y'], p=1.0, around=40), 'tank')
    # the straps: rings standing a little off the skin
    x = STRAPS['x'][0]
    while x <= STRAPS['x'][1]:
        tube(x, x + STRAPS['w'], s * T['y'], 0, T['r'] + 0.3, 'strap', around=40, target=FACETS['strap'])
        x += STRAPS['pitch']
    # the valve caps on their backs
    for x in VALVES:
        made = bmesh.ops.create_cone(bm, cap_ends=True, segments=12, radius1=2.2, radius2=1.8, depth=1.4,
                                     matrix=Matrix.Translation((x, s * T['y'], T['r'] + 0.3)))
        for f in {f for v in made['verts'] for f in v.link_faces}:
            kind[f] = ('valve', None)
    # the pipes from the spine to the tanks, a flange on each
    for x in PIPES:
        y0, y1 = sorted((s * 5.4, s * (T['y'] - T['r'] + 1.0)))
        box(x - 1.3, x + 1.3, y0, y1, -1.3, 1.3, 'pipe')
        box(x - 2.0, x + 2.0, *sorted((s * 8.0, s * 8.8)), -2.0, 2.0, 'flange')
add(*loft(FACETS['spine'], SPINE, p=0.3), 'spine')
tube(LINE['x'][0], LINE['x'][1], LINE['y'], LINE['z'], LINE['r'], 'line', target=FACETS['line'])
x = LINE['x'][0] + 4
while x < LINE['x'][1]:
    box(x - 0.4, x + 0.4, LINE['y'] - 0.9, LINE['y'] + 0.9, LINE['z'] - 0.8, LINE['z'] + 0.5, 'line', 'clamp')
    x += 8
# the mast with its dish behind the canopy, a lamp on top
box(MAST['x'] - 0.3, MAST['x'] + 0.3, 1.8, 2.4, 4.0, MAST['top'], 'mast')
dish = bmesh.ops.create_cone(bm, cap_ends=True, segments=16, radius1=1.6, radius2=0.5, depth=0.6,
                             matrix=Matrix.Translation((MAST['x'], 2.1, MAST['top'] - 1.6)) @ Matrix.Rotation(0.9, 4, 'Y'))
for f in {f for v in dish['verts'] for f in v.link_faces}:
    kind[f] = ('dish', None)
box(MAST['x'] - 0.4, MAST['x'] + 0.4, 1.7, 2.5, MAST['top'], MAST['top'] + 0.6, 'lamp')
# blocks of machinery at the spine's stern, round the nacelle's intake
box(-50, -40, -4.4, 4.4, -5.6, -3.0, 'machinery')
box(-49, -42, -3.0, 3.0, 4.0, 5.4, 'machinery')

parts = load_parts(blend, POD['parts'])

# ------------------------------------------------------------ Command pod
# The scout's nose with the body of its cockpit at the spine's bow; on it the
# canopy at the fighter's size, so the bow reads as the huge ship it is
big = []
for name, pts, faces in sorted(parts, key=lambda p: p[0] in CANOPY['parts']):
    if name not in POD['parts']:
        continue
    tmp = bmesh.new()
    vs = [tmp.verts.new(p) for p in pts]
    for idx, mat in faces:
        try:
            tmp.faces.new([vs[i] for i in idx]).material_index = MATS.index(mat)
        except ValueError:
            pass
    if name == 'Fuselage.1':
        geom = list(tmp.verts) + list(tmp.edges) + list(tmp.faces)
        cut_ = bmesh.ops.bisect_plane(tmp, geom=geom, plane_co=(0, POD['cut'], 0), plane_no=(0, 1, 0), clear_outer=True)
        bmesh.ops.holes_fill(tmp, edges=[e for e in tmp.edges if e.is_boundary])
    if name in CANOPY['parts']:
        C = CANOPY
        S = C['scale']
        span = (C['front'] - (C['tip'] - C['back']) * S, C['front'])
        # its foot sunk a little into the top of the nose there
        base = max(p.z for p in big if span[0] <= p.x <= span[1]) - C['sink']
        at = (Matrix.Translation((C['front'], 0, base)) @ Matrix.Diagonal((S, S, S, 1))
              @ Matrix.Translation((-C['tip'], 0, -C['foot'])) @ Matrix.Rotation(math.pi / 2, 4, 'Z'))
    else:
        S = POD['scale']
        at = (Matrix.Translation((POD['nose'], 0, POD['z'])) @ Matrix.Diagonal((S, S, S, 1))
              @ Matrix.Translation((-POD['tip'], 0, -POD['zero'])) @ Matrix.Rotation(math.pi / 2, 4, 'Z'))
        big += [at @ v.co for v in tmp.verts]
    tmp.verts.index_update()
    for k, mat in enumerate(MATS):
        add([at @ v.co for v in tmp.verts], [[v.index for v in f.verts] for f in tmp.faces if f.material_index == k], 'pod', mat)
    tmp.free()
# The fighter's nacelle is flattened on its inner side, towards the
# fuselage; as the one engine on the axis it is made of its outer half and
# that half mirrored - the corners that reach over the axis pressed onto it,
# so the two halves meet - kept in its own colours
half = []
for corners, uv in nacelle:
    if sum(p.y for p in corners) / len(corners) < N['y']:
        continue
    pressed = [Vector((p.x, max(p.y, N['y']), p.z)) for p in corners]
    half.append((pressed, uv))
    half.append(([Vector((p.x, 2 * N['y'] - p.y, p.z)) for p in reversed(pressed)], list(reversed(uv))))
# its nozzle's rim, which the inner half may have reached further back than the outer one
NOZZLE = min(p.x for c, _ in half for p in c)
for n, (x, y, z, r, length) in enumerate(ENGINES):
    kr, kl = r / N['r'], length / (N['x'][1] - NOZZLE)
    for corners, uv in half:
        pts = [Vector((x + (p.x - NOZZLE) * kl, y + (p.y - N['y']) * kr, z + (p.z - N['z']) * kr)) for p in corners]
        try:
            f = bm.faces.new([bm.verts.new(p) for p in pts])
        except ValueError:
            continue
        kind[f] = ('engine%d' % n, None)
        for loop, u in zip(f.loops, uv):
            loop[m.uv].uv = u

bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
tri = bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
for new, old in tri['face_map'].items():
    kind[new] = kind.get(old, ('spine', None))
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


def split(part, test, planes, detail=None):
    """Cuts the faces of a part that pass the test; they keep their part and detail."""
    group = [f for f in bm.faces if kind.get(f, ('',))[0] == part and test(f)]
    old = {f: kind[f][1] for f in group}
    for f in cut(group, planes):
        if f.is_valid and f not in old:
            kind[f] = (part, detail)
    return group


X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
# the tanks: the band, the warning field in slices, the seams between the straps
split('tank', lambda f: True, [(X * x, X) for x in BAND + WARN] + [(X * x, X) for x in range(int(WARN[0]) + 1, int(WARN[1]))])
split('spine', lambda f: True, [(X * x, X) for f0 in FRAMES for x in (f0 - 0.4, f0 + 0.4)]
      + [(X * x, X) for x in lattice(-48, -42, 1.2, 0.5)])
tri = bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
for new, old in tri['face_map'].items():
    kind[new] = kind.get(old, ('spine', None))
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
GLASS = ['#0b0d0d', '#202327']


YELLOW, RED = '#e8c547', '#d54a3a'


def hull(f, n):
    return mottle(f, WHITE) if n.z > -0.35 else mottle(f, METAL)


def colour(f, part, detail):
    c, n = f.calc_center_median(), f.normal
    if part == 'tank':
        if BAND[0] < c.x < BAND[1]:
            return ACCENT if n.z > -0.2 else ACCENT_LIGHT
        if WARN[0] < c.x < WARN[1]:
            return YELLOW if int(c.x - WARN[0] + (1 if c.z > 0 else 0)) % 2 == 0 else '#3c3e41'
        return hull(f, n)
    if part == 'strap':
        return mottle(f, METAL) if n.z > -0.35 else mottle(f, DARK)
    if part == 'valve':
        return RED if n.z > 0.8 else mottle(f, METAL)
    if part == 'pipe':
        return mottle(f, ['#929499', '#aeafb5', '#c2c3c9'])
    if part == 'flange':
        return mottle(f, DARK)
    if part == 'spine':
        if any(abs(c.x - x) < 0.4 for x in FRAMES):
            return mottle(f, DARK)
        if abs(n.y) > 0.6 and -48 < c.x < -42 and abs(c.z) < 2.4:
            return BLACK                                    # vents at the stern
        return hull(f, n)
    if part == 'line':
        return mottle(f, DARK) if detail == 'clamp' else mottle(f, ['#c2c3c9', '#aeafb5'])
    if part == 'pod':
        if detail == 'Glass':
            return '#202327' if n.z > 0.75 else BLACK
        if detail == 'Grey.dark':
            return mottle(f, DARK)
        if detail == 'Brown':
            return ACCENT
        return hull(f, n)
    if part == 'mast':
        return mottle(f, METAL)
    if part == 'dish':
        return mottle(f, ['#d0d2d9', '#c2c3c9'])
    if part == 'lamp':
        return '#fbf3d5'
    if part == 'machinery':
        return mottle(f, DARK + METAL[:1])
    return hull(f, n)


m.add_colour('#fbf3d5')
m.add_colour(YELLOW)
m.add_colour(RED)
counts = {}
for f in bm.faces:
    part, detail = kind.get(f, ('spine', None))
    if not part.startswith('engine'):           # the nacelles keep the fighter's colours
        m.paint([f], colour(f, part, detail))
    counts[part] = counts.get(part, 0) + 1
print('tanker:', len(bm.faces), 'facets', dict(sorted(counts.items())))
print('grid box:', [round(min(v.co[i] for v in bm.verts), 2) for i in range(3)],
      [round(max(v.co[i] for v in bm.verts), 2) for i in range(3)])
m.save(out)
