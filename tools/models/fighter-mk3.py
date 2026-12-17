# The fighter Mk III, built from the Mk II model in Blender: the wings bent
# down from the side nacelles outwards - seen from ahead an upturned Y where
# the Mk II is an upturned T - and a gun on each wing tip in place of the
# little pod that sat there.
#
#   blender -b --python tools/models/fighter-mk3.py -- <mk2.glb> <mk3.glb>
#   node tools/models/glb2js.mjs <mk3.glb> client/js/render/models/fighter3.js --up 9
#
# Positions are on the grid of the game (see lowpoly_bpy.py).
import math
import os
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bmesh  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402
from lowpoly_bpy import Model, centre  # noqa: E402

src, out = sys.argv[sys.argv.index('--') + 1:][:2]

# The wing bends about a line along the ship just outside the side nacelles
DROOP = math.radians(30)
BEND_Z = -3.2                    # the middle of the wing there
POD_Y = 36.4                     # the pod on the tip: everything further out
TIP = Vector((0, 37.5, -3.65))   # the middle of the tip before the bend (x unused)

m = Model(src)
bm = m.bm

# The line the wing bends about: just outside whatever stands above the wing
bend_y = max(abs(v.co.y) for v in bm.verts if v.co.z > -1.2 and abs(v.co.y) < 28) + 0.3


def bent(y, z):
    """Where a point outside the bend goes: turned down about the line."""
    s = 1 if y > 0 else -1
    d, dz = abs(y) - bend_y, z - BEND_Z
    c, n = math.cos(DROOP), math.sin(DROOP)
    return s * (bend_y + d * c + dz * n), BEND_Z - d * n + dz * c


# 1. The pods on the wing tips go, the wing ends are closed
pods = [f for f in bm.faces if abs(centre(f).y) > POD_Y]
bmesh.ops.delete(bm, geom=pods, context='FACES_ONLY')
m.close('fighter-mk3 tips')

# 2. The wings bend down
for v in bm.verts:
    if abs(v.co.y) > bend_y:
        v.co.y, v.co.z = bent(v.co.y, v.co.z)

# 3. A gun on each tip: a housing with a band in the empire colour, a long
# barrel, a muzzle brake - eight-sided like the rest of the model
GUN = [  # x from, x to, radius from, radius to, colour
    (-22.5, -20.0, 1.0, 1.8, '#929499'),
    (-20.0, -5.5, 1.8, 1.8, '#d0d2d9'),
    (-12.5, -10.0, 1.95, 1.95, '#c46229'),
    (-5.5, -2.5, 1.8, 0.85, '#aeafb5'),
    (-2.5, 11.0, 0.62, 0.62, '#3c3e41'),
    (9.5, 12.5, 0.95, 0.95, '#202327'),
]
ty, tz = bent(TIP.y, TIP.z)
for side in (1, -1):
    for x0, x1, r0, r1, colour in GUN:
        at = Matrix.Translation(((x0 + x1) / 2, side * ty, tz)) @ Matrix.Rotation(math.pi / 2, 4, 'Y') @ Matrix.Rotation(math.pi / 8, 4, 'Z')
        made = bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=8,
                                     radius1=r0, radius2=r1, depth=x1 - x0, matrix=at)
        faces = {f for v in made['verts'] for f in v.link_faces}
        m.paint(faces, colour)
bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
print(f'fighter-mk3: bend at y {bend_y:.2f}, tip now y {ty:.2f} z {tz:.2f}')
m.save(out)
