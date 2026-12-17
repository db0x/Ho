# The scout: the shape from a detailed .blend model, the surface from the
# fighter - the template is decimated to the fighter's density of facets
# and coloured from its palette, so both ships look made the same way.
#
#   blender -b --python tools/models/scout.py -- <fighter.glb> <scout.blend> <scout.glb>
#   node tools/models/glb2js.mjs <scout.glb> client/js/render/models/scout.js --up 9
#
# The fighter's model only lends its material (the palette texture) and its
# frame; its geometry is replaced. Positions are on the grid of the game
# (see lowpoly_bpy.py).
import math
import os
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy  # noqa: E402
import bmesh  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402
from lowpoly_bpy import Model  # noqa: E402

fighter, blend, out = sys.argv[sys.argv.index('--') + 1:][:3]

# The parts of the template that make the shape, each with the number of
# facets it is reduced to; landing gear, gyro and the small antennas stay out
PARTS = {
    'Fuselage.1': 1500, 'Wings.1': 1100, 'Engines': 4000, 'Tail': 700, 'Wings.2': 500,
    'Cockpit': 500, 'Canopy': 300, 'Door': 300, 'F.1': 300, 'Canopy.glass': 160, 'Radar': 160,
}

# As on an A-10: the engines twice as thick and a little longer, set
# out to the sides high on the rear body, the fins standing on them. In the
# template's units: each engine's axis and radius as it is, then where it goes
ENGINE = {'x': 0.59, 'z': 1.415, 'r': 0.55, 'rear': 3.32}
ENGINE_NEW = {'x': 1.5, 'z': 1.7, 'grow': 2.0, 'stretch': 1.2, 'rear': 4.0}
FIN_ROOT = {'x': 1.47, 'z': 0.95, 'y': 2.1}  # the middle of a fin's root
FIN_ON = 1.3                                 # where it stands: round the engine from the top, in radians - on its outer flank

# Parts that are only round with their subdivision
SMOOTH = {'Engines'}

# The empire colour's places (see accent below): the outer ends of the
# wings, the top of the fins, the outside of the intakes - as fractions of the
# part - and a band across the nose on the grid
ACCENT = {'wing_end': 3.0, 'fin_tip': 0.14, 'ring': (0.0, 0.11), 'nose': (39.0, 42.5)}

m = Model(fighter)
bm = m.bm
bmesh.ops.delete(bm, geom=list(bm.verts), context='VERTS')

with bpy.data.libraries.load(blend, link=False) as (src, dst):
    dst.objects = [n for n in src.objects if n in PARTS]
meshes = []
for o in dst.objects:
    bpy.context.scene.collection.objects.link(o)
    for mod in list(o.modifiers):
        if mod.type == 'SUBSURF':
            # Round parts keep one step of their subdivision, so they are
            # still round once decimated; the rest is flat enough without
            if o.name in SMOOTH:
                mod.levels = 1
            else:
                o.modifiers.remove(mod)
    dg = bpy.context.evaluated_depsgraph_get()
    full = sum(len(p.vertices) - 2 for p in o.evaluated_get(dg).to_mesh().polygons)
    o.evaluated_get(dg).to_mesh_clear()
    dec = o.modifiers.new('decimate', 'DECIMATE')
    dec.ratio = min(1.0, PARTS[o.name] / max(1, full))
    dg = bpy.context.evaluated_depsgraph_get()
    me = o.evaluated_get(dg).to_mesh()
    pts = [o.matrix_world @ v.co for v in me.vertices]
    mats = [s.material.name if s.material else 'Grey' for s in o.material_slots] or ['Grey']
    faces = [(tuple(p.vertices), mats[min(p.material_index, len(mats) - 1)]) for p in me.polygons]
    meshes.append((o.name, pts, faces))
    print(f'{o.name}: {full} -> {sum(len(f[0]) - 2 for f in faces)} facets')



def a10(name, s, p):
    """Where a point of the engines or fins goes on side s (+1 or -1)."""
    if name == 'Engines':
        g, k = ENGINE_NEW['grow'], ENGINE_NEW['stretch']
        return Vector((s * ENGINE_NEW['x'] + (p.x - s * ENGINE['x']) * g,
                       ENGINE_NEW['rear'] - (ENGINE['rear'] - p.y) * k,
                       ENGINE_NEW['z'] + (p.z - ENGINE['z']) * g))
    if name == 'Wings.2':
        r = ENGINE['r'] * ENGINE_NEW['grow']
        rx = ENGINE_NEW['x'] + r * math.sin(FIN_ON) - FIN_ROOT['x']
        rz = ENGINE_NEW['z'] + r * math.cos(FIN_ON) - 0.15 - FIN_ROOT['z']
        ry = ENGINE_NEW['rear'] - 1.2 - FIN_ROOT['y']
        return p + Vector((s * rx, ry, rz))
    return p


# Engines and fins are split into their two sides, each moved on its own
for i, (name, pts, faces) in enumerate(meshes):
    if name not in ('Engines', 'Wings.2'):
        continue
    new_pts, index, new_faces = [], {}, []
    for idx, mat in faces:
        s = 1 if sum(pts[j].x for j in idx) > 0 else -1
        out_idx = []
        for j in idx:
            if (j, s) not in index:
                index[(j, s)] = len(new_pts)
                new_pts.append(a10(name, s, pts[j]))
            out_idx.append(index[(j, s)])
        new_faces.append((tuple(out_idx), mat))
    meshes[i] = (name, new_pts, new_faces)

# The template's bow points to -y: turned a quarter about z it points to +x
# as on the grid, without mirroring; the length becomes 100
ys = [p.y for _, pts, _ in meshes for p in pts]
k = 100 / (max(ys) - min(ys))
mid = (max(ys) + min(ys)) / 2
# the hull's middle height on the plane of the ship
zs = [p.z for name, pts, _ in meshes if name == 'Fuselage.1' for p in pts]
zmid = (max(zs) + min(zs)) / 2
to_grid = (Matrix.Diagonal((k, k, k, 1)) @ Matrix.Rotation(math.pi / 2, 4, 'Z')
           @ Matrix.Translation((0, -mid, -zmid)))

kind = {}
for name, pts, faces in meshes:
    vs = [bm.verts.new(to_grid @ p) for p in pts]
    for idx, mat in faces:
        try:
            kind[bm.faces.new([vs[i] for i in idx])] = (name, mat)
        except ValueError:
            pass
# Some parts of the template face inwards; every part outwards
bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
tri = bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
for new, old in tri['face_map'].items():
    kind[new] = kind.get(old, ('Fuselage.1', 'Grey'))
bm.normal_update()


# The intakes open, as on an A-10: the cap at the front of each engine is
# pushed deep inside as the fan, the facets between it and the rim become
# the walls of the intake, the rim stays as the lip
INTAKE = {'lip': 0.8, 'cap': 0.4, 'depth': 0.9}  # radius of the lip, depth of the cap taken, depth of the fan - times the radius
fan, tunnel = set(), set()
for side in (1, -1):
    ev = {v for f in bm.faces if kind.get(f, ('',))[0] == 'Engines' and f.calc_center_median().y * side > 0 for v in f.verts}
    ys, zs, xs = [v.co.y for v in ev], [v.co.z for v in ev], [v.co.x for v in ev]
    cy, cz = (max(ys) + min(ys)) / 2, (max(zs) + min(zs)) / 2
    radius, front = (max(zs) - min(zs)) / 2, max(xs)
    moved = set()
    for v in ev:
        rad = math.hypot(v.co.y - cy, v.co.z - cz)
        if v.co.x > front - INTAKE['cap'] * radius and rad < INTAKE['lip'] * radius:
            v.co.x = front - INTAKE['depth'] * radius
            moved.add(v)
    for f in {f for v in moved for f in v.link_faces}:
        (fan if all(v in moved for v in f.verts) else tunnel).add((f, cy, cz, radius))
    print(f'intake {side}: radius {radius:.1f}, {len(moved)} points moved')
bm.normal_update()


# The surface from the fighter's palette: the hull light and mottled facet by
# facet, glass dark, metal grey, the nozzles blue, accents in the empire colour
def mottle(f, shades):
    c = f.calc_center_median()
    h = (math.sin(c.x * 12.9898 + c.y * 78.233 + c.z * 37.719) * 43758.5453) % 1
    return shades[int(h * len(shades)) % len(shades)]


HULL = ['#d0d2d9', '#d0d2d9', '#d0d2d9', '#c2c3c9', '#c2c3c9', '#aeafb5']


# Where the empire colour goes, as on the fighter: the wing ends, the tips of
# the fins, a ring round each engine and a band across the nose
box = {}
for f in bm.faces:
    name = kind.get(f, ('Fuselage.1',))[0]
    for v in f.verts:
        lo, hi = box.get(name, (v.co.copy(), v.co.copy()))
        box[name] = (Vector(map(min, lo, v.co)), Vector(map(max, hi, v.co)))


def accent(f, name):
    c, n = f.calc_center_median(), f.normal
    lo, hi = box[name]
    if name == 'Wings.1':
        return abs(c.y) > hi.y - ACCENT['wing_end']
    if name == 'Wings.2':
        return c.z > hi.z - ACCENT['fin_tip'] * (hi.z - lo.z)
    if name == 'Engines':
        t = (hi.x - c.x) / (hi.x - lo.x)
        return ACCENT['ring'][0] < t < ACCENT['ring'][1] and abs(n.x) < 0.5
    if name in ('Fuselage.1', 'Cockpit'):
        return ACCENT['nose'][0] < c.x < ACCENT['nose'][1] and n.z > 0.2
    return False


intake = {f: (cy, cz, r, True) for f, cy, cz, r in fan}
intake.update({f: (cy, cz, r, False) for f, cy, cz, r in tunnel})
counts = {}
for f in bm.faces:
    name, mat = kind.get(f, ('Fuselage.1', 'Grey'))
    n = f.normal
    if mat == 'Glass':
        colour = '#202327' if n.z > 0.75 else '#0b0d0d'
    elif mat == 'Grey.dark':
        colour = mottle(f, ['#3c3e41', '#55565c'])
    elif mat == 'Metal':
        colour = mottle(f, ['#929499', '#757477'])
    elif mat == 'Brown':
        colour = '#c46229'
    else:
        colour = mottle(f, HULL)
    if accent(f, name):
        colour = '#c46229' if n.z > 0.3 or abs(n.y) > 0.6 else '#d6977e'
    if name == 'Engines' and n.x < -0.8:
        colour = mottle(f, ['#007cdd', '#00bcff', '#0e295a'])
    if f in intake:
        cy, cz, radius, is_fan = intake[f]
        c = f.calc_center_median()
        hub = math.hypot(c.y - cy, c.z - cz) < 0.28 * radius
        colour = ('#55565c' if hub else mottle(f, ['#0b0d0d', '#202327'])) if is_fan else mottle(f, ['#3c3e41', '#202327'])
    m.paint([f], colour)
    counts[colour] = counts.get(colour, 0) + 1
print('scout:', len(bm.faces), 'facets', counts)
m.save(out)
