# Shared steps of the Blender scripts that build the fighters from the model
# (fighter-mk2.py, fighter-mk3.py): load a .glb onto the grid of the game,
# close what a cut left open, colour new parts from the palette, export.
#
# The grid of the game: 100 units of ship length, bow to +x, y to starboard,
# z up, the plane of the ship at z = 0 as glb2js --up 9 puts it. A model is
# turned back before the export, so glb2js reads every model the same way.
import math
import bpy
import bmesh
from mathutils import Matrix, Vector

UP = 9


class Model:
    """A .glb as one welded bmesh on the grid of the game."""

    def __init__(self, src):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=src)
        self.obj = next(o for o in bpy.context.scene.objects if o.type == 'MESH')
        bpy.context.view_layer.objects.active = self.obj
        self.obj.select_set(True)
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        self.me = self.obj.data
        # Blender's -x is the bow, -y starboard; the length becomes 100
        xs = [v.co.x for v in self.me.vertices]
        k = 100 / (max(xs) - min(xs))
        mid = (max(xs) + min(xs)) / 2
        self.to_game = (Matrix.Translation((0, 0, -UP)) @ Matrix.Diagonal((k, k, k, 1))
                        @ Matrix.Rotation(math.pi, 4, 'Z') @ Matrix.Translation((-mid, 0, 0)))
        self.me.transform(self.to_game)
        self.bm = bmesh.new()
        self.bm.from_mesh(self.me)
        # The import keeps every facet's corners apart: weld them, so edges are shared
        bmesh.ops.remove_doubles(self.bm, verts=self.bm.verts, dist=0.002)
        self.uv = self.bm.loops.layers.uv.active
        self.open_before = boundary(self.bm.edges)
        self._palette = None

    def palette_uv(self, hex_colour):
        """The UV of the palette texel with this colour."""
        if self._palette is None:
            img = next(n.image for n in self.obj.active_material.node_tree.nodes if n.type == 'TEX_IMAGE')
            w, h = img.size
            px = list(img.pixels)
            self._palette = {}
            for y in range(h):
                for x in range(w):
                    i = (y * w + x) * 4
                    key = '#' + ''.join(f'{round(c * 255):02x}' for c in px[i:i + 3])
                    self._palette.setdefault(key, ((x + 0.5) / w, (y + 0.5) / h))
        return self._palette[hex_colour]

    def add_colour(self, hex_colour):
        """A colour the model has not got, put on texels it does not use (its white)."""
        self.palette_uv('#d0d2d9')
        if hex_colour in self._palette:
            return
        img = next(n.image for n in self.obj.active_material.node_tree.nodes if n.type == 'TEX_IMAGE')
        w, h = img.size
        px = list(img.pixels)
        free = [i for i in range(w * h) if all(c > 0.999 for c in px[i * 4:i * 4 + 3])
                and not getattr(self, '_taken', set()) & {i}]
        if not free:
            raise RuntimeError('no free texel for ' + hex_colour)
        i = free[0]
        self._taken = getattr(self, '_taken', set()) | {i}
        px[i * 4:i * 4 + 3] = [int(hex_colour[k:k + 2], 16) / 255 for k in (1, 3, 5)]
        img.pixels[:] = px
        img.update()
        img.pack()
        x, y = i % w, i // w
        self._palette[hex_colour] = ((x + 0.5) / w, (y + 0.5) / h)

    def paint(self, faces, hex_colour):
        u = self.palette_uv(hex_colour)
        for f in faces:
            for loop in f.loops:
                loop[self.uv].uv = u

    def close(self, name):
        """Closes every opening a step left, each patch in the colour beside it."""
        bm = self.bm
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
        opened = boundary(bm.edges) - self.open_before
        if opened:
            filled = bmesh.ops.holes_fill(bm, edges=list(opened), sides=0)['faces']
            for f in filled:
                near = next((o for e in f.edges for o in e.link_faces if o not in filled), None)
                if near:
                    for loop in f.loops:
                        loop[self.uv].uv = near.loops[0][self.uv].uv
            bmesh.ops.triangulate(bm, faces=[f for f in filled if len(f.verts) > 3])
        print(f'{name}: closed {len(opened)} open edges, {len(boundary(bm.edges) - self.open_before)} left')

    def save(self, out):
        self.bm.to_mesh(self.me)
        self.bm.free()
        self.me.transform(self.to_game.inverted())
        self.me.update()
        bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', use_selection=False, export_yup=True)


def centre(f):
    return sum((v.co for v in f.verts), Vector()) / len(f.verts)


def boundary(edges):
    return {e for e in edges if e.is_boundary}


def load_parts(blend, parts, smooth=()):
    """Parts of a detailed .blend model, each decimated to the number of
    facets given for it: [(name, points, [(vertex indices, material name)])]
    in the .blend's own frame, modifiers applied. Their subdivision goes,
    except on the parts named in smooth - those are only round with it, so
    they keep one step of it before the decimation."""
    with bpy.data.libraries.load(blend, link=False) as (src, dst):
        dst.objects = [n for n in src.objects if n in parts]
    meshes = []
    for o in dst.objects:
        bpy.context.scene.collection.objects.link(o)
        for mod in list(o.modifiers):
            if mod.type == 'SUBSURF':
                if o.name in smooth:
                    mod.levels = 1
                else:
                    o.modifiers.remove(mod)
        dg = bpy.context.evaluated_depsgraph_get()
        full = sum(len(p.vertices) - 2 for p in o.evaluated_get(dg).to_mesh().polygons)
        o.evaluated_get(dg).to_mesh_clear()
        o.modifiers.new('decimate', 'DECIMATE').ratio = min(1.0, parts[o.name] / max(1, full))
        dg = bpy.context.evaluated_depsgraph_get()
        me = o.evaluated_get(dg).to_mesh()
        pts = [o.matrix_world @ v.co for v in me.vertices]
        mats = [s.material.name if s.material else 'Grey' for s in o.material_slots] or ['Grey']
        faces = [(tuple(p.vertices), mats[min(p.material_index, len(mats) - 1)]) for p in me.polygons]
        meshes.append((o.name, pts, faces))
        print(f'{o.name}: {full} -> {sum(len(f[0]) - 2 for f in faces)} facets')
    return meshes
