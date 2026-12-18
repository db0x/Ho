# The satellite, Mk I, in the low-poly style of the fighter: not a radio
# satellite but a guard platform. A faceted hexagonal core with a band in
# the empire colour, on it a turret whose dome carries the colour too and
# whose long barrel points along +x - on the map away from the world it
# guards. Two rectangular solar wings on struts stand to the sides, their
# cells in a grid on a silver frame, their tips in the empire colour; a
# sensor dish looks back.
#
#   blender -b --python tools/models/satellite.py -- <fighter.glb> <satellite.glb>
#   node tools/models/glb2js.mjs <satellite.glb> client/js/render/models/satellite.js --up 9 --grid -19,37.6
#
# The platform is not 100 units long as a ship: --grid keeps it on the grid
# as built here (its x from the dish to the muzzle, as the script prints).
#
# The fighter's model lends its material (the palette) and its frame.
# Positions are on the grid of the game (see lowpoly_bpy.py): +x the barrel,
# y to starboard, z up.
import math
import os
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bmesh  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402
from lowpoly_bpy import Model  # noqa: E402

fighter, out = sys.argv[sys.argv.index('--') + 1:][:2]

# ----------------------------------------------------------------- Layout
# The core: rings of the hexagon from below to above, (z, radius)
CORE = [(-12.5, 1.2), (-9, 6.5), (-5, 13), (2, 13), (4.5, 10.5)]
BAND = (-5, 2)                                  # the side faces in the empire colour
# The turret on top: (z, radius), eight sided, and where its barrel starts
DOME = [(4.5, 8.2), (7.5, 7.6), (9.8, 5.2), (10.8, 1.5)]
# The barrel: along x at height z; sections (x, radius), six sided
BARREL = {'z': 7.6, 'sections': [(3, 3.2), (9, 3.2), (9, 1.5), (31, 1.5), (31, 2.2), (37, 2.2), (37, 1.0), (37.6, 0.2)]}
# A wing: a flat rectangle from the strut out - its root and tip, each x of
# the leading edge, chord, y, height z; in panels along the span, each panel
# a grid of cells (along the chord, along the span) with gaps between them
# showing the frame; the empire colour on a strip along the tip
WING = {'root': (9, 18, 18, 0.5), 'tip': (9, 18, 48, 0.5), 'cells': 5, 'thick': 0.7, 'frame': 1.0,
        'grid': (4, 2), 'gap': 0.35, 'edge': 1.2}
STRUT = {'y': (10, 19), 'z': 0.5, 'r': 1.6}
DISH = {'x': (-12, -19), 'r': (1.5, 6.0), 'z': 0}
FACET = {'core': 6, 'dome': 8, 'barrel': 6, 'strut': 6, 'dish': 10}

m = Model(fighter)
bm = m.bm
bmesh.ops.delete(bm, geom=list(bm.verts), context='VERTS')
kind = {}                                       # face -> part


def tube(sections, sides, frame, phase=0.0, cap=(True, True)):
    """A body of rings: sections (position along the axis, radius); frame
    turns (along, u, v) into a point. Flat facets, one ring per section."""
    rings = []
    for t, r in sections:
        ring = []
        for i in range(sides):
            a = 2 * math.pi * i / sides + phase
            ring.append(bm.verts.new(frame(t, r * math.cos(a), r * math.sin(a))))
        rings.append(ring)
    faces = []
    for a, b in zip(rings, rings[1:]):
        for i in range(sides):
            j = (i + 1) % sides
            try:
                faces.append(bm.faces.new((a[i], a[j], b[j], b[i])))
            except ValueError:
                pass
    if cap[0]:
        faces.append(bm.faces.new(list(reversed(rings[0]))))
    if cap[1]:
        faces.append(bm.faces.new(rings[-1]))
    return faces


def tag(faces, part):
    for f in faces:
        kind[f] = part


def slab(outline, thick, part):
    """A flat plate: the outline (points) and the same moved down by thick."""
    top = [bm.verts.new(p) for p in outline]
    bot = [bm.verts.new(p - Vector((0, 0, thick))) for p in outline]
    n = len(outline)
    faces = [bm.faces.new(top), bm.faces.new(list(reversed(bot)))]
    faces += [bm.faces.new((top[i], bot[i], bot[(i + 1) % n], top[(i + 1) % n])) for i in range(n)]
    tag(faces, part)
    return faces


# ------------------------------------------------------------------ Parts
# the core, a flat face of the hexagon towards the barrel
tag(tube(CORE, FACET['core'], lambda t, u, v: (u, v, t), phase=math.pi / 6), 'core')
tag(tube(DOME, FACET['dome'], lambda t, u, v: (u, v, t), phase=math.pi / 8), 'dome')
B = BARREL
tag(tube(B['sections'], FACET['barrel'], lambda t, u, v: (t, u, B['z'] + v), phase=math.pi / 6), 'barrel')
D = DISH
dish = [(D['x'][0], D['r'][0]), (D['x'][1], D['r'][1]), (D['x'][1] + 0.8, D['r'][1] - 0.6), (D['x'][0] - 1.5, 0.6)]
tag(tube(dish, FACET['dish'], lambda t, u, v: (t, u, D['z'] + v)), 'dish')

W = WING
for s in (1, -1):
    S = STRUT
    tag(tube([(S['y'][0], S['r']), (S['y'][1], S['r'])], FACET['strut'],
             lambda t, u, v, s=s: (u, s * t, S['z'] + v)), 'strut')
    # the wing, cell by cell from the root to the tip; frames between the cells
    (rx, rc, ry, rz), (tx, tc, ty, tz) = W['root'], W['tip']
    n, fr = W['cells'], W['frame']

    def at(k, edge):
        """Point on the wing: k from 0 (root) to 1 (tip), edge 0 leading, 1 trailing."""
        x, c, y, z = (a + (b - a) * k for a, b in zip(W['root'], W['tip']))
        return Vector((x - c * edge, s * y, z))
    span, chord = ty - ry, rc
    edge = W['edge'] / span                      # the tip strip, as a share of the span
    lift = Vector((0, 0, 0.12))

    def plate(k0, k1, e0, e1, thick, part, up=Vector()):
        pts = [at(k0, e0) + up, at(k1, e0) + up, at(k1, e1) + up, at(k0, e1) + up]
        slab(pts if s > 0 else list(reversed(pts)), thick, part)
    for i in range(n):
        k0, k1 = i / n * (1 - edge), (i + 1) / n * (1 - edge)
        plate(k0, k1, 0, 1, W['thick'], 'frame')
        # the cells, a hair above the frame, a gap round each
        f0, f1 = k0 + fr / 2 / span, k1 - fr / 2 / span
        e0, e1 = fr / 2 / chord, 1 - fr / 2 / chord
        ca, cs = W['grid']
        ga, gs = W['gap'] / 2 / chord, W['gap'] / 2 / span
        for a in range(ca):
            for b in range(cs):
                plate(f0 + (f1 - f0) * b / cs + gs, f0 + (f1 - f0) * (b + 1) / cs - gs,
                      e0 + (e1 - e0) * a / ca + ga, e0 + (e1 - e0) * (a + 1) / ca - ga, 0.2, ('cell', i), lift)
    plate(1 - edge, 1, 0, 1, W['thick'] + 0.2, 'tip')

bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
tri = bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
for new, old in tri['face_map'].items():
    kind[new] = kind.get(old, 'core')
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
CELLS = ['#2b4f99', '#335ca8', '#24458a', '#3d6bbf']
MUZZLE = '#ffb45c'
for c in CELLS + [MUZZLE]:
    m.add_colour(c)


def colour(f, part):
    c, n = f.calc_center_median(), f.normal
    if part == 'core':
        if BAND[0] < c.z < BAND[1] and abs(n.z) < 0.3:
            # the band: the empire colour, the face towards the barrel dark as a hatch
            return mottle(f, DARK) if n.x > 0.9 else ACCENT
        return mottle(f, WHITE) if n.z > 0.2 else mottle(f, METAL)
    if part == 'dome':
        return ACCENT_LIGHT if c.z > DOME[2][0] else ACCENT
    if part == 'barrel':
        if c.x > BARREL['sections'][-2][0] - 0.1 and n.x > 0.5:
            return MUZZLE                                  # the mouth glows
        if c.x < BARREL['sections'][2][0] + 0.1:
            return mottle(f, METAL)                        # the mantlet
        if BARREL['sections'][3][0] - 0.1 < c.x:
            return mottle(f, DARK)                         # the muzzle brake
        return mottle(f, ['#55565c', '#757477'])
    if part == 'dish':
        return mottle(f, WHITE) if n.x < 0 else mottle(f, METAL)
    if part == 'strut':
        return mottle(f, METAL)
    if part == 'frame':
        return mottle(f, METAL) if n.z > 0.3 else mottle(f, DARK)
    if part == 'tip':
        return ACCENT if n.z > 0.3 else mottle(f, DARK)
    if isinstance(part, tuple):
        return mottle(f, CELLS) if n.z > 0.3 else mottle(f, DARK)
    return mottle(f, METAL)


counts = {}
for f in bm.faces:
    part = kind.get(f, 'core')
    m.paint([f], colour(f, part))
    name = part[0] if isinstance(part, tuple) else part
    counts[name] = counts.get(name, 0) + 1
print('satellite:', len(bm.faces), 'facets', dict(sorted(counts.items())))
print('grid box:', [round(min(v.co[i] for v in bm.verts), 2) for i in range(3)],
      [round(max(v.co[i] for v in bm.verts), 2) for i in range(3)])
m.save(out)
