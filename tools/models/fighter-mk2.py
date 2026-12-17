# The fighter Mk II, built from the Mk I model in Blender: a third engine
# nacelle raised on the spine behind the canopy, the two fins that stood on
# the side nacelles taken off and one fin set on the middle nacelle instead.
#
#   blender -b --python tools/models/fighter-mk2.py -- <mk1.glb> <mk2.glb>
#   node tools/models/glb2js.mjs <mk2.glb> client/js/render/models/fighter2.js --up 9
#
# Positions are on the grid of the game (see lowpoly_bpy.py).
import os
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bmesh  # noqa: E402
from mathutils import Vector  # noqa: E402
from lowpoly_bpy import Model, centre  # noqa: E402

src, out = sys.argv[sys.argv.index('--') + 1:][:2]

# Where things are on the Mk I (measured from the model)
NAC_Y, NAC_Z, NAC_R = 15.25, 1.1, 5.5        # side nacelle: axis and radius
NAC_X = (-49.0, -6.0)                        # from its nozzle to its intake
FIN_Y = (9.0, 13.6)                          # the fins stand on the inner shoulder
FIN_ZMIN, FIN_XMAX = 7.2, -18.0
# The middle nacelle: its axis, raised so it lies on the spine
MID_Z = 9.6

m = Model(src)
bm = m.bm


def on_nacelle(f, side):
    """Every corner of the face within the side nacelle's tube."""
    for v in f.verts:
        dy, dz = v.co.y - side * NAC_Y, v.co.z - NAC_Z
        if not (NAC_X[0] <= v.co.x <= NAC_X[1]) or (dy * dy + dz * dz) ** 0.5 > NAC_R + 0.9:
            return False
    return True


def is_fin(f, side):
    c = centre(f)
    return FIN_Y[0] <= side * c.y <= FIN_Y[1] and c.z > FIN_ZMIN and c.x < FIN_XMAX


# 1. The middle nacelle, moved in and up from the side ones: its starboard
# half is the outer half of the starboard nacelle, its port half that of the
# port one - their inner halves are pressed flat towards the fuselage. Each
# copy is cut along its axis and the halves are welded on the centre line.
mid_verts = []
for side in (1, -1):
    faces = [f for f in bm.faces if on_nacelle(f, side)]
    dup = bmesh.ops.duplicate(bm, geom=faces)['geom']
    cut = bmesh.ops.bisect_plane(bm, geom=dup, dist=1e-4, plane_co=Vector((0, side * NAC_Y, 0)),
                                 plane_no=Vector((0, side, 0)), clear_inner=True)
    half = set()
    for g in cut['geom'] + cut['geom_cut']:
        if g.is_valid:
            half |= {g} if isinstance(g, bmesh.types.BMVert) else set(g.verts)
    half = [v for v in half if v.is_valid and v.link_faces]
    bmesh.ops.translate(bm, verts=half, vec=Vector((0, -side * NAC_Y, MID_Z - NAC_Z)))
    mid_verts += half
bmesh.ops.remove_doubles(bm, verts=list(set(mid_verts)), dist=0.01)

# 2. The middle fin: a copy of the starboard fin, set on top of the middle nacelle
fin = [f for f in bm.faces if is_fin(f, 1)]
fin_z0 = min(v.co.z for f in fin for v in f.verts)
fin_y0 = sum(centre(f).y for f in fin) / len(fin)
dup = bmesh.ops.duplicate(bm, geom=fin)
fin_verts = {v for g in dup['geom'] if isinstance(g, bmesh.types.BMFace) for v in g.verts}
bmesh.ops.translate(bm, verts=list(fin_verts), vec=Vector((0, -fin_y0, MID_Z + NAC_R - 0.6 - fin_z0)))

# 3. The fins on the side nacelles go; the openings they leave are closed
gone = [f for f in bm.faces if not set(f.verts) & fin_verts and (is_fin(f, 1) or is_fin(f, -1))]
bmesh.ops.delete(bm, geom=gone, context='FACES_ONLY')
m.close('fighter-mk2')
m.save(out)
