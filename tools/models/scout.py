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
from mathutils import Matrix  # noqa: E402
from lowpoly_bpy import Model  # noqa: E402

fighter, blend, out = sys.argv[sys.argv.index('--') + 1:][:3]

# The parts of the template that make the shape, each with the number of
# facets it is reduced to; landing gear, gyro and the small antennas stay out
PARTS = {
    'Fuselage.1': 1500, 'Wings.1': 1100, 'Engines': 1000, 'Tail': 700, 'Wings.2': 500,
    'Cockpit': 500, 'Canopy': 300, 'Door': 300, 'F.1': 300, 'Canopy.glass': 160, 'Radar': 160,
}

# On the grid: the empire colour's places (see accent below)
ACCENT = {'wing_end': 31.0, 'fin_tip': 24.5, 'ring': (-24.0, -20.5), 'nose': (39.0, 42.5)}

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
            o.modifiers.remove(mod)
    dg = bpy.context.evaluated_depsgraph_get()
    full = sum(len(p.vertices) - 2 for p in o.evaluated_get(dg).to_mesh().polygons)
    o.evaluated_get(dg).to_mesh_clear()
    o.modifiers.new('decimate', 'DECIMATE').ratio = min(1.0, PARTS[o.name] / max(1, full))
    dg = bpy.context.evaluated_depsgraph_get()
    me = o.evaluated_get(dg).to_mesh()
    pts = [o.matrix_world @ v.co for v in me.vertices]
    mats = [s.material.name if s.material else 'Grey' for s in o.material_slots] or ['Grey']
    faces = [(tuple(p.vertices), mats[min(p.material_index, len(mats) - 1)]) for p in me.polygons]
    meshes.append((o.name, pts, faces))
    print(f'{o.name}: {full} -> {sum(len(f[0]) - 2 for f in faces)} facets')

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


# The surface from the fighter's palette: the hull light and mottled facet by
# facet, glass dark, metal grey, the nozzles blue, accents in the empire colour
def mottle(f, shades):
    c = f.calc_center_median()
    h = (math.sin(c.x * 12.9898 + c.y * 78.233 + c.z * 37.719) * 43758.5453) % 1
    return shades[int(h * len(shades)) % len(shades)]


HULL = ['#d0d2d9', '#d0d2d9', '#d0d2d9', '#c2c3c9', '#c2c3c9', '#aeafb5']


# Where the empire colour goes, as on the fighter: the wing ends, the tips of
# the fins, a ring round each engine and a band across the nose
def accent(f, name):
    c, n = f.calc_center_median(), f.normal
    if name == 'Wings.1':
        return abs(c.y) > ACCENT['wing_end']
    if name == 'Wings.2':
        return c.z > ACCENT['fin_tip']
    if name == 'Engines':
        return ACCENT['ring'][0] < c.x < ACCENT['ring'][1] and abs(n.x) < 0.5
    if name in ('Fuselage.1', 'Cockpit'):
        return ACCENT['nose'][0] < c.x < ACCENT['nose'][1] and n.z > 0.2
    return False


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
    m.paint([f], colour)
    counts[colour] = counts.get(colour, 0) + 1
print('scout:', len(bm.faces), 'facets', counts)
m.save(out)
