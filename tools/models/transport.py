# The transporter, the empire's hauler, in the low-poly style of the
# fighter: an open cargo frame. At the bow the scout's nose and cockpit as
# the command pod, behind it a neck with the docking ring and the sensor
# mast; then the spine, a slim beam in frames with pipes along it, and on it
# four blocks of containers, each round the spine - two stacked on either
# side, one above, one below. At the stern the engine block with three of
# the fighter's nacelles: two on pylons at the flanks, one raised on its
# back as on the Mk II; radiators under them and a dish below.
#
#   blender -b --python tools/models/transport.py -- <fighter.glb> <scout.blend> <transport.glb>
#   node tools/models/glb2js.mjs <transport.glb> client/js/render/models/transport.js --up 9
#
# The fighter's model lends its material (the palette), its frame and its
# nacelle, the scout's template the pod. Positions are in the units of the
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
# Sections: x, half width, middle height, height above it, depth below it
SPINE = [(-36, 2.6, 0, 2.6, 2.6), (24, 2.6, 0, 2.6, 2.6)]
NECK = [(21, 3.4, 0.2, 3.2, 3.2), (24, 5.2, 0.4, 4.6, 4.6), (36.2, 5.6, 0.4, 5.0, 5.0)]
BLOCK = [(-50, 6.0, 0, 5.5, 5.5), (-48, 7.5, 0, 6.5, 6.5), (-38, 7.5, 0, 6.5, 6.5), (-33, 3.6, 0, 3.4, 3.4)]
FRAMES = {'pitch': 4.0, 'half': 0.45, 'out': 3.2, 'x': (-34.0, 22.0)}
PIPES = [(3.1, 1.7, 0.42), (3.1, -1.7, 0.42)]   # along both flanks of the spine: y, z, radius
# The cargo: the blocks of containers from, to along the spine; the cross
# section: the side stacks from and to y, each container's height, the gap
CARGO = [(-30.5, -20.0), (-17.0, -6.5), (-3.5, 7.0), (10.0, 20.5)]
STACK = {'in': 3.3, 'out': 11.4, 'h': 3.9, 'gap': 0.2, 'top': 3.0, 'rib': 1.3}
# Containers' colours, block by block and place by place (side, level)
BOXES = ['#d0d2d9', '#757477', 'accent', '#aeafb5', '#929499', 'light', '#55565c', '#c2c3c9']
# The engines: x of the nozzle, y, z, radius, length - the fighter's nacelle each
ENGINES = [(-51.5, -13.6, 0.6, 4.4, 18), (-51.5, 0, 8.6, 3.6, 18), (-51.5, 13.6, 0.6, 4.4, 18)]
# The fighter Mk I's side nacelle on its grid: from the nozzle to the intake,
# its axis and radius
NACELLE = {'x': (-49.0, -6.0), 'y': 15.25, 'z': 1.1, 'r': 5.5}
RADIATORS = {'x': (-46.0, -37.0), 'from': 7.0, 'to': 19.0, 'z': (-5.4, -4.4), 'fins': 1.3}
# The command pod: the scout's nose, cockpit and canopy (in its own units the
# tip of the nose, the cut behind the canopy, the hull's middle height), how
# much bigger, where its tip and that height go on the grid
POD = {'parts': {'Fuselage.1': 1500, 'Cockpit': 500, 'Canopy': 300, 'Canopy.glass': 160},
       'tip': 4.502, 'cut': -2.2, 'zero': 0.3, 'scale': 5.6, 'nose': 48.6, 'z': 0.4}
# The canopy, frame and glass, at the fighter's size: in the scout's units its
# front, its back and its foot; how much bigger, where its front goes on the
# grid, how deep its foot sinks into the nose
CANOPY = {'parts': {'Canopy', 'Canopy.glass'}, 'tip': 3.759, 'back': 2.108, 'foot': 0.7,
          'scale': 2.4, 'front': 40.0, 'sink': 0.5}
MATS = ['Grey', 'Grey.dark', 'Brown', 'Glass', 'Metal']
MAST = {'x': 23.2, 'top': 11.0}
DOCK = {'x': 26.6, 'r': 2.2}
# The empire colour: a band round the neck, one across the engine block, one across each block of cargo
NECK_BAND, BLOCK_BAND = (27.0, 28.4), (-41.0, -39.4)
FACETS = {'spine': 300, 'neck': 400, 'block': 600, 'pipe': 40}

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
add(*loft(FACETS['spine'], SPINE, p=0.18, around=24), 'spine')
add(*loft(FACETS['neck'], NECK, p=0.3), 'neck')
add(*loft(FACETS['block'], BLOCK, p=0.3), 'block')
# frames round the spine, pipes along it
F = FRAMES
x = F['x'][0]
while x <= F['x'][1]:
    if not any(a - 0.5 < x < b + 0.5 for a, b in CARGO):
        box(x - F['half'], x + F['half'], -F['out'], F['out'], -F['out'], F['out'], 'frame')
    x += F['pitch']
for y, z, r in PIPES:
    for s in (1, -1):
        tube(-36, 22, s * y, z, r, 'pipe', target=FACETS['pipe'])
# the cargo: each block round the spine, with a collar at both ends
T = STACK
CONTAINERS = []                                  # centre x, y, z and colour of each
for b, (x0, x1) in enumerate(CARGO):
    places = []
    for s in (1, -1):
        y0, y1 = sorted((s * T['in'], s * T['out']))
        places += [(y0, y1, T['gap'], T['gap'] + T['h']), (y0, y1, -T['gap'] - T['h'], -T['gap'])]
    places += [(-T['in'] + 0.2, T['in'] - 0.2, T['top'], T['top'] + T['h']),
               (-T['in'] + 0.2, T['in'] - 0.2, -T['top'] - T['h'], -T['top'])]
    for k, (y0, y1, z0, z1) in enumerate(places):
        c = BOXES[(b * 3 + k * 5) % len(BOXES)]
        box(x0 + 0.3, x1 - 0.3, y0, y1, z0, z1, 'container')
        CONTAINERS.append(((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, c))
    # a bulkhead at both ends: the side stacks' frame, and round the top and bottom one
    for xc in (x0, x1 - 0.5):
        box(xc, xc + 0.5, -T['out'] - 0.4, T['out'] + 0.4, -T['gap'] - T['h'] - 0.4, T['gap'] + T['h'] + 0.4, 'collar')
        box(xc, xc + 0.5, -T['in'] - 0.2, T['in'] + 0.2, -T['top'] - T['h'] - 0.4, T['top'] + T['h'] + 0.4, 'collar')
    # a lamp on each block's outer corners
    for s in (1, -1):
        box(x1 - 1.4, x1 - 0.5, s * T['out'] - 0.5, s * T['out'] + 0.4, T['gap'] + T['h'], T['gap'] + T['h'] + 0.6, 'lamp')
# the neck: the docking ring on top, the sensor mast, thrusters on its flanks
made = bmesh.ops.create_cone(bm, cap_ends=True, segments=20, radius1=DOCK['r'], radius2=DOCK['r'], depth=1.6,
                             matrix=Matrix.Translation((DOCK['x'], 0, 5.2)))
for f in {f for v in made['verts'] for f in v.link_faces}:
    kind[f] = ('dock', None)
box(MAST['x'] - 0.5, MAST['x'] + 0.5, -0.5, 0.5, 3.0, MAST['top'], 'mast')
for z in (7.6, 9.8):
    box(MAST['x'] - 0.3, MAST['x'] + 0.3, -3.6, 3.6, z, z + 0.4, 'mast', 'spar')
box(MAST['x'] - 0.5, MAST['x'] + 0.5, -0.5, 0.5, MAST['top'], MAST['top'] + 0.8, 'lamp')
for s in (1, -1):
    box(23.0, 25.4, *sorted((s * 5.0, s * 6.0)), -1.4, 1.4, 'thruster')
    box(-46.0, -43.6, *sorted((s * 7.3, s * 8.0)), -4.0, -2.0, 'thruster')
# the engine block: pylons out to the side nacelles and up to the middle one,
# radiators under them, a dish below
for s in (1, -1):
    box(-48, -37, *sorted((s * 7.0, s * 9.6)), -0.4, 1.6, 'pylon')
    R = RADIATORS
    y0, y1 = sorted((s * R['from'], s * R['to']))
    box(R['x'][0], R['x'][1], y0, y1, R['z'][0] - 0.2, R['z'][0], 'radiator', 'base')
    x = R['x'][0] + 0.4
    while x < R['x'][1]:
        box(x, x + 0.35, y0, y1, R['z'][0], R['z'][1] + 0.5, 'radiator', 'fin')
        x += R['fins']
box(-48, -38, -1.0, 1.0, 5.6, 7.0, 'pylon')
dish = bmesh.ops.create_cone(bm, cap_ends=True, segments=16, radius1=2.4, radius2=0.7, depth=0.9,
                             matrix=Matrix.Translation((-43.0, 0, -7.0)) @ Matrix.Rotation(math.pi, 4, 'X'))
for f in {f for v in dish['verts'] for f in v.link_faces}:
    kind[f] = ('dish', None)
box(-43.3, -42.7, -0.3, 0.3, -6.8, -6.0, 'mast')

# --------------------------------------------------------------- Engines
parts = load_parts(blend, POD['parts'])

# ------------------------------------------------------------ Command pod
# The scout's nose with the body of its cockpit, cut behind it and closed
# there, set at the bow looking forward; on it the canopy in the size it has
# on the fighter, so the bow reads as the big ship it is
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
# the fighter's nacelle, three times over, kept in its own colours
for n, (x, y, z, r, length) in enumerate(ENGINES):
    kr, kl = r / N['r'], length / (N['x'][1] - N['x'][0])
    for corners, uv in nacelle:
        pts = [Vector((x + (p.x - N['x'][0]) * kl, y + (p.y - N['y']) * kr, z + (p.z - N['z']) * kr)) for p in corners]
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
# the bands, the vents on the engine block, the containers' ribs
split('neck', lambda f: True, [(X * x, X) for x in NECK_BAND])
split('block', lambda f: f.normal.z > 0.3, [(X * x, X) for x in BLOCK_BAND])
split('block', lambda f: abs(f.normal.y) > 0.6, [(Z * z, Z) for z in (1.4, 2.8)] + [(X * v, X) for v in lattice(-47, -38, 1.2, 0.5)], 'vents')
split('container', lambda f: abs(f.normal.x) < 0.5,
      [(X * v, X) for a, b in CARGO for v in lattice(a + 1.3, b - 1.3, STACK['rib'], 0.35)])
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


def on(v, lo, hi, pitch, frame):
    return lo < v < hi and off_frame(v - lo, pitch, frame)


def hull(f, n):
    return mottle(f, WHITE) if n.z > -0.35 else mottle(f, METAL)


def colour(f, part, detail):
    c, n = f.calc_center_median(), f.normal
    if part == 'spine':
        return mottle(f, METAL)
    if part == 'frame':
        return mottle(f, DARK)
    if part == 'neck':
        if NECK_BAND[0] < c.x < NECK_BAND[1] and n.z > -0.3:
            return ACCENT
        return hull(f, n)
    if part == 'block':
        if n.z > 0.3 and BLOCK_BAND[0] < c.x < BLOCK_BAND[1]:
            return ACCENT
        if abs(n.y) > 0.6 and 1.4 < c.z < 2.8 and on(c.x, -47, -38, 1.2, 0.5):
            return BLACK
        return hull(f, n)
    if part == 'pod':
        if detail == 'Glass':
            return '#202327' if n.z > 0.75 else BLACK
        if detail == 'Grey.dark':
            return mottle(f, DARK)
        if detail == 'Brown':
            return ACCENT
        return hull(f, n)
    if part == 'container':
        x, y, z, base = min(CONTAINERS, key=lambda o: abs(o[0] - c.x) + abs(o[1] - c.y) + abs(o[2] - c.z))
        base = {'accent': ACCENT, 'light': ACCENT_LIGHT}.get(base, base)
        a = next((a for a, b in CARGO if a <= c.x <= b), None)
        if a is not None and abs(n.x) < 0.5:
            d = (c.x - a - 1.3) % STACK['rib']
            if min(d, STACK['rib'] - d) < 0.2:
                return mottle(f, DARK)                      # its ribs
        return base
    if part == 'collar':
        return ACCENT if abs(n.x) > 0.8 and abs(c.y) > STACK['out'] - 1.2 else mottle(f, METAL)
    if part == 'pipe':
        return mottle(f, ['#929499', '#aeafb5', '#c2c3c9'])
    if part == 'radiator':
        return mottle(f, DARK) if detail == 'fin' and n.z < 0.5 else mottle(f, METAL)
    if part == 'thruster':
        return BLACK if abs(n.x) > 0.8 else mottle(f, METAL)
    if part == 'dock':
        return ACCENT if n.z > 0.8 and math.hypot(c.x - DOCK['x'], c.y) > DOCK['r'] - 0.7 else mottle(f, METAL)
    if part == 'lamp':
        return '#fbf3d5' if n.z > 0.5 or abs(n.x) > 0.5 else mottle(f, DARK)
    if part == 'mast':
        return ACCENT if detail == 'spar' and n.z > 0.5 else mottle(f, METAL)
    if part == 'pylon':
        return mottle(f, METAL)
    if part == 'dish':
        return mottle(f, ['#d0d2d9', '#c2c3c9'])
    return hull(f, n)


m.add_colour('#fbf3d5')
counts = {}
for f in bm.faces:
    part, detail = kind.get(f, ('spine', None))
    if not part.startswith('engine'):           # the nacelles keep the fighter's colours
        m.paint([f], colour(f, part, detail))
    counts[part] = counts.get(part, 0) + 1
print('transport:', len(bm.faces), 'facets', dict(sorted(counts.items())))
print('grid box:', [round(min(v.co[i] for v in bm.verts), 2) for i in range(3)],
      [round(max(v.co[i] for v in bm.verts), 2) for i in range(3)])
m.save(out)
