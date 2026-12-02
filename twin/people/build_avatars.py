"""HomeDT avatars: Aayush and Sid, built from the CC0 Quaternius Universal Base Characters (one rig shared with
the Universal Animation Library), dressed and styled from contracts/people.json.

Run from the repo root:
    blender -b -P twin/people/build_avatars.py -- [--only aayush|sid] [--preview DIR] [--no-compress]
or `npm run avatars` from twin/. Sources go in twin/people/source/ (gitignored, see twin/people/README.md).

What it does, per person:
- Imports the base male (body, eyes, eyebrows) and the hair meshes rigged to the head bone.
- Slims the superhero build toward each person (limbs and torso pulled toward their bones, weighted by skin
  weights so joints stay smooth); the rest pose and bones are unchanged, so every animation still fits.
- Makes the clothes from the body itself: faces by region (top, trousers, shoes), pushed out along the
  normals, smoothed into fabric, with a folded-in hem; body faces well under the clothes are deleted.
- Adds hair (swept-up waves or curls), beard, glasses, watch, chain.
- Joins everything into one skinned mesh with two materials: skin (the recolored body texture with the eye
  texture packed into a block the clothes freed up) and cloth (vertex colors for clothes, hair and
  accessories). A soft self-occlusion is baked into the vertex colors of both.
- Writes twin/public/models/people/<id>.glb (meshopt + KTX2 via twin/model/compress.mjs).
"""

import json
import math
import os
import subprocess
import sys
import tempfile
import time

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

T0 = time.time()
HERE = os.path.dirname(os.path.abspath(__file__))
TWIN = os.path.dirname(HERE)
REPO = os.path.dirname(TWIN)
SRC = os.path.join(HERE, "source")
OUT = os.path.join(TWIN, "public", "models", "people")


def log(msg):
    print(f"[avatars {time.time() - T0:6.1f}s] {msg}", flush=True)


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    opts = {"only": None, "preview": None, "compress": True, "atlas": 1024, "samples": 24}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a in ("--only", "--preview"):
            opts[a[2:]] = argv[i + 1]
            i += 2
        elif a == "--no-compress":
            opts["compress"] = False
            i += 1
        elif a == "--atlas":
            opts["atlas"] = int(argv[i + 1])
            i += 2
        else:
            raise SystemExit(f"unknown argument {a}")
    return opts


OPTS = parse_args()
with open(os.path.join(REPO, "contracts", "people.json")) as f:
    PEOPLE = {p["id"]: p for p in json.load(f)["people"]}


def srgb_to_linear(hexstr):
    h = hexstr.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(((x / 12.92) if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4) for x in c)


# --- Look per person ---------------------------------------------------------------------------------
# Colors are sRGB hex. Slim factors pull the surface toward the bone (1 = unchanged).
STYLE = {
    "aayush": dict(
        skin="#cf9d7e", height=1.79, sleeve_up="r", tattoo="r",
        slim=dict(upperarm=0.66, lowerarm=0.82, torso=0.8, chest=0.7, thigh=0.88, calf=0.92, neck=0.85),
        top=dict(kind="quarter_zip", color="#a3a5a9", trim="#8b8d92", inner="#f1efea", zip="#6b4a33"),
        bottoms="#2d2f35", shoes=("#e9e6df", "#f6f4ef"),
        hair=dict(kind="swept", color="#1d1612"), beard="#1d1612", brows="#1a1410",
        glasses="#1f140e", watch="r", chain=False,
    ),
    "sid": dict(
        skin="#b07a62", height=1.68, sleeve_up=None, tattoo=None,
        slim=dict(upperarm=0.6, lowerarm=0.78, torso=0.74, chest=0.64, thigh=0.82, calf=0.88, neck=0.8),
        top=dict(kind="open_jacket", color="#1c1d21", trim="#2a2b30", inner="#4a1822", zip="#9a9ca1"),
        bottoms="#262a33", shoes=("#1d1e22", "#e9e7e2"),
        hair=dict(kind="curly", color="#17110e"), beard=None, brows="#16100c",
        glasses=None, watch=None, chain=True,
    ),
}

RESHAPE = dict(clavicle=0.8, chest=0.9, head=1.08)

HEAD = {"Head", "neck_01"}
FINGERS = ("index", "middle", "ring", "pinky", "thumb")


def region(bone):
    if bone in ("Head",):
        return "head"
    if bone == "neck_01":
        return "neck"
    if bone.startswith("hand_") or bone.startswith(FINGERS):
        return "hand"
    if bone.startswith("upperarm"):
        return "upperarm"
    if bone.startswith("lowerarm"):
        return "lowerarm"
    if bone.startswith(("spine", "clavicle")):
        return "torso"
    if bone == "pelvis" or bone == "root":
        return "pelvis"
    if bone.startswith("thigh"):
        return "thigh"
    if bone.startswith("calf"):
        return "calf"
    if bone.startswith(("foot", "ball")):
        return "foot"
    return "other"


# --- Import ------------------------------------------------------------------------------------------

def import_gltf(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in before]


def load_base():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    objs = import_gltf(os.path.join(SRC, "characters", "Superhero_Male_FullBody.gltf"))
    arm = next(o for o in objs if o.type == "ARMATURE")
    arm.animation_data_clear()
    body = next(o for o in objs if o.type == "MESH" and o.name.startswith("SuperHero"))
    eyes = next(o for o in objs if o.type == "MESH" and o.name.startswith("Eyes"))
    brows = next(o for o in objs if o.type == "MESH" and o.name.startswith("Eyebrows"))
    for o in objs:
        if o.type == "MESH" and o.name.startswith("Icosphere"):
            bpy.data.objects.remove(o)
    for o in (body, eyes, brows):
        strip_colors(o)
        weld(o)
    # Thin the base body once, before anything is made from it (clothes keep straight cut lines this way).
    # The face keeps every vertex.
    dom = dominant_bones(body)
    thin = body.vertex_groups.new(name="_thin")
    thin.add([i for i, b in enumerate(dom) if region(b) not in ("head", "neck")], 1.0, "REPLACE")
    bpy.context.view_layer.objects.active = body
    dec = body.modifiers.new("Decimate", "DECIMATE")
    dec.ratio = 0.58
    dec.vertex_group = "_thin"
    dec.use_symmetry = True
    dec.symmetry_axis = "X"
    bpy.ops.object.modifier_apply(modifier=dec.name)
    body.vertex_groups.remove(body.vertex_groups["_thin"])
    return arm, body, eyes, brows


def weld(ob):
    """The glTF import splits vertices at UV seams; merge them back (UVs stay per corner) so the surface is one
    piece and the clothes made from it have real openings only."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bm.to_mesh(ob.data)
    bm.free()


def strip_colors(ob):
    for ca in list(ob.data.color_attributes):
        ob.data.color_attributes.remove(ca)


def import_hair(name, arm):
    objs = import_gltf(os.path.join(SRC, "hair", f"{name}.gltf"))
    mesh = next(o for o in objs if o.type == "MESH" and not o.name.startswith("Icosphere"))
    mw = mesh.matrix_world.copy()
    mesh.parent = arm
    mesh.matrix_world = mw
    for m in mesh.modifiers:
        if m.type == "ARMATURE":
            m.object = arm
    for o in objs:
        if o is not mesh:
            bpy.data.objects.remove(o)
    strip_colors(mesh)
    weld(mesh)
    return mesh


# --- Mesh helpers ------------------------------------------------------------------------------------

def dominant_bones(ob):
    names = {g.index: g.name for g in ob.vertex_groups}
    out = []
    for v in ob.data.vertices:
        best, bw = None, -1
        for g in v.groups:
            if g.weight > bw:
                best, bw = names.get(g.group), g.weight
        out.append(best or "root")
    return out


def bone_segments(arm):
    mw = arm.matrix_world
    return {b.name: (mw @ b.head_local, mw @ b.tail_local) for b in arm.data.bones}


def closest_on_segment(p, a, b):
    ab = b - a
    t = max(0.0, min(1.0, (p - a).dot(ab) / max(ab.length_squared, 1e-9)))
    return a + ab * t


def slim(ob, arm, factors):
    """Pull each vertex toward its bones' axes by the region factor, blended by skin weight."""
    segs = bone_segments(arm)
    names = {g.index: g.name for g in ob.vertex_groups}
    mw, mwi = ob.matrix_world, ob.matrix_world.inverted()
    spine = segs["spine_03"]
    for v in ob.data.vertices:
        p = mw @ v.co
        disp = Vector()
        total = 0.0
        for g in v.groups:
            bone = names.get(g.group)
            if not bone or g.weight < 1e-3:
                continue
            reg = region(bone)
            f = {"upperarm": factors["upperarm"], "lowerarm": factors["lowerarm"], "thigh": factors["thigh"],
                 "calf": factors["calf"], "neck": factors["neck"], "torso": factors["torso"]}.get(reg)
            total += g.weight
            if f is None:
                continue
            a, b = segs[bone]
            c = closest_on_segment(p, a, b)
            d = (c - p) * (1 - f)
            if reg == "torso":
                # Chest and back are flattened more than the sides (less superhero, more t-shirt).
                d = Vector((d.x, d.y * (1 - factors["chest"]) / max(1e-6, 1 - f), d.z * 0.3))
                # Clavicle bones point sideways: their axis pull would pinch the shoulders, so keep the
                # sideways part small there.
                if bone.startswith("clavicle"):
                    d.x *= 0.6
            disp += d * g.weight
        if total > 0:
            v.co = mwi @ (p + disp / total)
    ob.data.update()


def front_sign(eyes, arm):
    """Front along Blender Y is -fs: returns +1 if the character faces -Y (the usual glTF import), else -1."""
    mw = eyes.matrix_world
    ey = sum((mw @ v.co).y for v in eyes.data.vertices) / len(eyes.data.vertices)
    hy = (arm.matrix_world @ arm.data.bones["Head"].head_local).y
    return 1.0 if ey < hy else -1.0


def color_layer(bm):
    return bm.loops.layers.float_color.get("Color") or bm.loops.layers.float_color.new("Color")


def paint(bm, faces, hexstr):
    lay = color_layer(bm)
    c = (*srgb_to_linear(hexstr), 1.0)
    for f in faces:
        for l in f.loops:
            l[lay] = c


def new_object(name, bm, arm, src_ob, mat):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    ob.parent = arm
    ob.matrix_world = src_ob.matrix_world.copy()
    for g in src_ob.vertex_groups:
        if g.name not in ob.vertex_groups:
            ob.vertex_groups.new(name=g.name)
    mod = ob.modifiers.new("Armature", "ARMATURE")
    mod.object = arm
    me.materials.append(mat)
    for p in me.polygons:
        p.use_smooth = True
    return ob


def vc_material(name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    attr = nt.nodes.new("ShaderNodeVertexColor")
    attr.layer_name = "Color"
    nt.links.new(attr.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.8
    return m


# --- Clothes -----------------------------------------------------------------------------------------

BODY_BVH = None


def garment(body, arm, name, pred, offset, drape, mat, hem_in=True, flatten=(), collar=None, skirt=None, cuts=(), bunch=()):
    """Duplicate the body faces whose vertices all satisfy pred(index, world_pos, bone) and drape them: each
    pass smooths the surface and pushes it back to at least `offset` outside the body, so fabric bridges over
    muscles and hollows instead of following them. `flatten` levels open edges to a straight hem
    [("below"|"above", z)], `collar` grows the neck opening up (height, inward), and the open edges fold in.
    Keeps the skin weights (the deform layer is copied)."""
    global BODY_BVH
    dom = dominant_bones(body)
    mw = body.matrix_world
    bm = bmesh.new()
    bm.from_mesh(body.data)
    bm.normal_update()
    BODY_BVH = BVHTree.FromBMesh(bm)
    bm.verts.ensure_lookup_table()
    keep = [pred(v.index, mw @ v.co, dom[v.index]) for v in bm.verts]
    dead = [f for f in bm.faces if not all(keep[v.index] for v in f.verts)]
    bmesh.ops.delete(bm, geom=dead, context="FACES")
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    bm.normal_update()
    for v in bm.verts:
        v.co += v.normal * offset

    def push_out(verts, gap):
        for v in verts:
            loc, n, _, _ = BODY_BVH.find_nearest(v.co)
            if loc is None:
                continue
            d = (v.co - loc).dot(n)
            if d < gap:
                v.co += n * (gap - d)

    boundary = {v for e in bm.edges if e.is_boundary for v in e.verts}
    if os.environ.get("AVATAR_DEBUG"):
        seen = set()
        for v0 in boundary:
            if v0 in seen:
                continue
            comp, stack = [], [v0]
            while stack:
                v = stack.pop()
                if v in seen:
                    continue
                seen.add(v)
                comp.append(v)
                stack += [e.other_vert(v) for e in v.link_edges if e.is_boundary]
            zs = [v.co.z for v in comp]
            xs = [v.co.x for v in comp]
            log(f"  {name} opening: {len(comp)} verts, z {min(zs):.3f}..{max(zs):.3f}, x {min(xs):.3f}..{max(xs):.3f}")
    for f in flatten:
        if f[0] == "plane":
            _, pt, nrm, reach = f
            for v in boundary:
                if (v.co - pt).length < reach:
                    v.co -= nrm * (v.co - pt).dot(nrm)
            continue
        side, z = f
        for v in boundary:
            if (side == "below" and v.co.z < z + 0.08) or (side == "above" and v.co.z > z - 0.08):
                v.co.z = z
    inner = [v for v in bm.verts if v not in boundary]
    for _ in range(drape):
        bmesh.ops.smooth_vert(bm, verts=inner, factor=0.6, use_axis_x=True, use_axis_y=True, use_axis_z=True)
        push_out(inner, offset)
    push_out(boundary, offset * 0.8)
    bm.normal_update()
    if collar:
        height, inward, z_min, axis_xy, max_r = collar
        near = lambda v: (Vector((v.co.x, v.co.y)) - axis_xy).length < max_r
        edges = [e for e in bm.edges if e.is_boundary and all(v.co.z > z_min and near(v) for v in e.verts)]
        if edges:
            res = bmesh.ops.extrude_edge_only(bm, edges=edges)
            nv = [g for g in res["geom"] if isinstance(g, bmesh.types.BMVert)]
            cen = sum((v.co for v in nv), Vector()) / len(nv)
            for v in nv:
                d = Vector((v.co.x - cen.x, v.co.y - cen.y, 0))
                v.co += Vector((0, 0, height)) - d * inward
            res2 = bmesh.ops.extrude_edge_only(bm, edges=[e for e in bm.edges if e.is_boundary and all(v in nv for v in e.verts)])
            nv2 = [g for g in res2["geom"] if isinstance(g, bmesh.types.BMVert)]
            tag = bm.faces.layers.int.get("part") or bm.faces.layers.int.new("part")
            collar_verts = set(nv) | set(nv2)
            for f in bm.faces:
                if any(v in collar_verts for v in f.verts):
                    f[tag] = 1  # collar
            for v in nv2:
                d = Vector((v.co.x - cen.x, v.co.y - cen.y, 0))
                v.co += Vector((0, 0, height * 0.15)) - d * inward * 0.5
    if skirt:
        # The hem hangs straight past the hips (instead of following the body into the crotch).
        drop, flare, z_top = skirt
        edges = [e for e in bm.edges if e.is_boundary and all(v.co.z < z_top and abs(v.co.x) < 0.3 for v in e.verts)]
        if edges:
            loop_verts = {v for e in edges for v in e.verts}
            cen = sum((v.co for v in loop_verts), Vector()) / len(loop_verts)
            for step in (0.5, 0.5):
                res = bmesh.ops.extrude_edge_only(bm, edges=edges)
                nv = [g for g in res["geom"] if isinstance(g, bmesh.types.BMVert)]
                for v in nv:
                    d = Vector((v.co.x - cen.x, v.co.y - cen.y, 0))
                    v.co += d * (flare - 1) * step - Vector((0, 0, drop * step))
                # Clear the trousers (about 1.6 cm out) and the seat: the hem hangs over them.
                push_out(nv, offset + 0.02)
                edges = [g for g in res["geom"] if isinstance(g, bmesh.types.BMEdge) and all(v in nv for v in g.verts)]
    # Pushed-up sleeves bunch: the last few centimeters stand off further.
    bm.normal_update()
    for pt, nrm, width, extra in bunch:
        if extra <= 0:
            continue
        for v in bm.verts:
            k = (v.co - pt).dot(nrm)
            if -width < k <= 0.001 and (v.co - pt).length < 0.12:
                v.co += v.normal * extra * (1 - abs(k) / width) ** 0.5
    smooth_openings(bm, 6)
    # Straight seams for the color regions (jacket front, hem band, cuffs): slice the surface with planes.
    for co, no in cuts:
        bmesh.ops.bisect_plane(bm, geom=list(bm.verts) + list(bm.edges) + list(bm.faces), dist=1e-5,
                               plane_co=co, plane_no=no)
    if hem_in:
        bm.normal_update()
        edges = [e for e in bm.edges if e.is_boundary]
        res = bmesh.ops.extrude_edge_only(bm, edges=edges)
        new_verts = set(g for g in res["geom"] if isinstance(g, bmesh.types.BMVert))
        tag = bm.faces.layers.int.get("part") or bm.faces.layers.int.new("part")
        for f in bm.faces:
            if f[tag] == 0 and any(v in new_verts for v in f.verts):
                f[tag] = 2  # folded-in edge
        for v in new_verts:
            n = Vector()
            for e in v.link_edges:
                o = e.other_vert(v)
                if o not in new_verts:
                    n += o.normal
            if n.length > 0:
                v.co -= n.normalized() * offset * 1.2
    # Extrusions can wind faces either way: make the outside face out (three culls back faces).
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    ob = new_object(name, bm, arm, body, mat)
    return ob, None


def smooth_openings(bm, iters):
    """Soft fabric edges: each open edge loop is smoothed along itself (in its own plane), so collars, hems and
    cuffs are round instead of following the triangles."""
    for _ in range(iters):
        moves = {}
        for v in bm.verts:
            nb = [e.other_vert(v) for e in v.link_edges if e.is_boundary]
            if len(nb) == 2:
                moves[v] = (nb[0].co + nb[1].co) / 2
        for v, target in moves.items():
            v.co = v.co * 0.5 + target * 0.5


def surface_line(ob, pts, fs, lift=0.003):
    """Project world points onto the front of a mesh (rays from the front), lifted off the surface a little."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bm.transform(ob.matrix_world)
    bvh = BVHTree.FromBMesh(bm)
    out = []
    fwd = Vector((0, -fs, 0))
    for p in pts:
        hit, n, _, _ = bvh.ray_cast(p + fwd * 0.5, -fwd)
        if hit is not None:
            out.append(hit + n * lift)
    bm.free()
    return out


def body_cut(body, covered_pred, rings=2):
    """Delete body faces fully under a garment, except `rings` rows next to the garment's openings."""
    dom = dominant_bones(body)
    mw = body.matrix_world
    bm = bmesh.new()
    bm.from_mesh(body.data)
    bm.verts.ensure_lookup_table()
    inside = {v for v in bm.verts if covered_pred(v.index, mw @ v.co, dom[v.index])}
    faces = {f for f in bm.faces if all(v in inside for v in f.verts)}
    for _ in range(rings):
        edge_verts = {v for f in faces for v in f.verts if any(lf not in faces for lf in v.link_faces)}
        faces = {f for f in faces if not any(v in edge_verts for v in f.verts)}
    bmesh.ops.delete(bm, geom=list(faces), context="FACES")
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    bm.to_mesh(body.data)
    bm.free()


def paint_object(ob, fn):
    """fn(world_pos, normal) -> hex color, per face (by its center)."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    lay = color_layer(bm)
    tag = bm.faces.layers.int.get("part")
    mw = ob.matrix_world
    nm = mw.to_3x3()
    for f in bm.faces:
        c = mw @ f.calc_center_median()
        col = fn(c, (nm @ f.normal).normalized(), f[tag] if tag else 0)
        if col:
            cc = (*srgb_to_linear(col), 1.0)
            for l in f.loops:
                l[lay] = cc
    bm.to_mesh(ob.data)
    bm.free()


# --- Accessories (built in world space, skinned rigidly to one bone) ----------------------------------

def rigid(name, bm, arm, bone, mat, ref):
    ob = new_object(name, bm, arm, ref, mat)
    ob.matrix_world = Matrix.Identity(4)
    # new_object copied the reference transform; geometry is in world space, so reset and bind to the bone.
    g = ob.vertex_groups[bone] if bone in ob.vertex_groups else ob.vertex_groups.new(name=bone)
    g.add(list(range(len(ob.data.vertices))), 1.0, "REPLACE")
    return ob


def torus(bm, center, axis, R, r, seg=20, rseg=6, color=None, squash=1.0, up=None):
    axis = axis.normalized()
    u = (up or (Vector((0, 0, 1)) if abs(axis.z) < 0.9 else Vector((1, 0, 0)))).cross(axis).normalized()
    w = axis.cross(u).normalized()
    rings = []
    for i in range(seg):
        a = 2 * math.pi * i / seg
        cdir = u * math.cos(a) + w * math.sin(a) * squash
        ring = []
        for j in range(rseg):
            b = 2 * math.pi * j / rseg
            p = center + cdir * R + (cdir.normalized() * math.cos(b) + axis * math.sin(b)) * r
            ring.append(bm.verts.new(p))
        rings.append(ring)
    faces = []
    for i in range(seg):
        for j in range(rseg):
            a, b = rings[i][j], rings[i][(j + 1) % rseg]
            c, d = rings[(i + 1) % seg][(j + 1) % rseg], rings[(i + 1) % seg][j]
            faces.append(bm.faces.new((a, b, c, d)))
    if color:
        paint(bm, faces, color)
    return faces


def tube(bm, pts, r, rseg=6, color=None):
    """Polyline tube through world points."""
    rings = []
    for i, p in enumerate(pts):
        t = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        u = t.cross(Vector((0, 0, 1)) if abs(t.z) < 0.9 else Vector((1, 0, 0))).normalized()
        w = t.cross(u)
        rings.append([bm.verts.new(p + (u * math.cos(2 * math.pi * j / rseg) + w * math.sin(2 * math.pi * j / rseg)) * r)
                      for j in range(rseg)])
    faces = []
    for i in range(len(rings) - 1):
        for j in range(rseg):
            faces.append(bm.faces.new((rings[i][j], rings[i][(j + 1) % rseg], rings[i + 1][(j + 1) % rseg],
                                       rings[i + 1][j])))
    if color:
        paint(bm, faces, color)
    return faces


def box(bm, center, size, color=None, rot=None):
    res = bmesh.ops.create_cube(bm, size=1.0)
    m = Matrix.Translation(center) @ (rot or Matrix.Identity(4)) @ Matrix.Diagonal((*size, 1))
    bmesh.ops.transform(bm, matrix=m, verts=res["verts"])
    faces = list({f for v in res["verts"] for f in v.link_faces})
    if color:
        paint(bm, faces, color)
    return faces


def eye_centers(eyes):
    mw = eyes.matrix_world
    pts = [mw @ v.co for v in eyes.data.vertices]
    left = [p for p in pts if p.x > 0]
    right = [p for p in pts if p.x <= 0]
    c = lambda ps: sum(ps, Vector()) / len(ps)
    return c(left), c(right), max(p.z for p in pts) - min(p.z for p in pts)


def head_bvh(body):
    dg = bpy.context.evaluated_depsgraph_get()
    bm = bmesh.new()
    bm.from_object(body, dg)
    bm.transform(body.matrix_world)
    return BVHTree.FromBMesh(bm), bm


# --- Hair --------------------------------------------------------------------------------------------

def style_hair(hair, kind, fs, head_top, head_center):
    """Swept-up waves: lift the front and top, add a soft wave. Returns the hair object."""
    mw, mwi = hair.matrix_world, hair.matrix_world.inverted()
    for v in hair.data.vertices:
        p = mw @ v.co
        rel = p - head_center
        front = -rel.y * fs  # + toward the face
        top = p.z - (head_top - 0.06)
        if kind == "swept" and top > 0:
            k = min(1.0, top / 0.06) * max(0.0, min(1.0, (front + 0.04) / 0.1))
            p.z += 0.03 * k
            p.y += -fs * 0.012 * k
            n = Vector((rel.x, rel.y, max(rel.z, 0))).normalized()
            p += n * 0.012 * math.sin(p.x * 70 + p.y * 40) * min(1.0, top / 0.04)
        v.co = mwi @ p
    hair.data.update()


def curly_cap(cap, head_center, fs, seed=3):
    """Short curly hair close to the head, from the buzzed cap: subdivide once, then raise small rounded curls
    (centers scattered over the cap), a little fuller on top, short at the sides and nape."""
    rng = np.random.default_rng(seed)
    bm = bmesh.new()
    bm.from_mesh(cap.data)
    bmesh.ops.subdivide_edges(bm, edges=list(bm.edges), cuts=1, use_grid_fill=True)
    bm.normal_update()
    mw, mwi = cap.matrix_world, cap.matrix_world.inverted()
    world = [mw @ v.co for v in bm.verts]
    # Curl centers: random cap vertices.
    idx = rng.choice(len(world), size=min(260, len(world)), replace=False)
    centers = [world[i] for i in idx]
    radii = 0.011 + 0.007 * rng.random(len(centers))
    for v, p in zip(bm.verts, world):
        rel = p - head_center
        up = max(0.0, min(1.0, (rel.z + 0.02) / 0.1))  # 0 at the ears, 1 on top
        front = -rel.y * fs
        bump = 0.0
        for c, r in zip(centers, radii):
            d = (p - c).length
            if d < r:
                k = 1 - (d / r) ** 2
                bump = max(bump, k)
        lift = (0.003 + 0.011 * up) * (0.45 + 0.55 * bump)
        if front > 0.06 and rel.z < 0.07:
            lift *= 0.6  # keep the hairline low over the forehead
        n = (mw.to_3x3() @ v.normal).normalized()
        v.co = mwi @ (p + n * lift)
    bm.to_mesh(cap.data)
    bm.free()
    for poly in cap.data.polygons:
        poly.use_smooth = True



# --- Friendlier faces, Sims-like proportions -----------------------------------------------------------

def soften_face(body, eyes, brows, fs, tex_path):
    """The base face is a chiseled hero. Softer and friendlier: smooth the head (eyelids kept), narrow the
    jaw and chin, lift the mouth corners into a small smile, and raise the inner ends of the brows."""
    le, re_, _ = eye_centers(eyes)
    em = (le + re_) / 2
    img = bpy.data.images.load(tex_path, check_existing=False)
    w, h = img.size
    tex = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)
    mw, mwi = body.matrix_world, body.matrix_world.inverted()
    bm = bmesh.new()
    bm.from_mesh(body.data)
    uvl = bm.loops.layers.uv[0]
    dom = dominant_bones(body)
    bm.verts.ensure_lookup_table()
    head = [v for v in bm.verts if region(dom[v.index]) == "head"]
    world = {v: mw @ v.co for v in head}
    fwd = Vector((0, -fs, 0))
    # Lips: reddish texels on the front of the face, a few centimeters under the eyes.
    lips = []
    for v in head:
        p = world[v]
        if not (em.z - 0.11 < p.z < em.z - 0.045) or (p - em).dot(fwd) < -0.01 or abs(p.x) > 0.04:
            continue
        uv = v.link_loops[0][uvl].uv if v.link_loops else None
        if uv is None:
            continue
        c = tex[min(h - 1, int(uv.y * h)), min(w - 1, int(uv.x * w))]
        if c[0] > c[1] * 1.45 and c[0] > c[2] * 1.45:
            lips.append(v)
    mouth_z = sum(world[v].z for v in lips) / len(lips) if lips else em.z - 0.075
    corners = []
    for sx in (1, -1):
        side = [v for v in lips if world[v].x * sx > 0]
        if side:
            corners.append(max(side, key=lambda v: abs(world[v].x)))
    log(f"  face: {len(lips)} lip verts, mouth {em.z - mouth_z:.3f} under the eyes, corners {[round(world[c].x, 3) for c in corners]}")
    # Smooth the head, keeping the eyelids (they wrap the eyeballs).
    head_set = set(head)
    soft = [v for v in head if min((world[v] - le).length, (world[v] - re_).length) > 0.024
            and all(e.other_vert(v) in head_set for e in v.link_edges)]
    for _ in range(3):
        bmesh.ops.smooth_vert(bm, verts=soft, factor=0.35, use_axis_x=True, use_axis_y=True, use_axis_z=True)
    for v in head:
        p = mw @ v.co
        # Narrower, rounder jaw and chin.
        below = max(0.0, min(1.0, (mouth_z + 0.01 - p.z) / 0.05))
        front = max(0.0, min(1.0, ((p - em).dot(fwd) + 0.06) / 0.06))
        p.x *= 1 - 0.07 * below * front
        # Smile: mouth corners up and a touch out.
        for c in corners:
            d = (p - world[c]).length
            if d < 0.016:
                k = (1 - d / 0.016) ** 2
                p.z += 0.0028 * k
                p.x += 0.0008 * k * (1 if world[c].x > 0 else -1)
        v.co = mwi @ p
    bm.to_mesh(body.data)
    bm.free()
    # Brows: inner ends up a little (relaxed, not stern).
    bw, bwi = brows.matrix_world, brows.matrix_world.inverted()
    for v in brows.data.vertices:
        p = bw @ v.co
        k = max(0.0, 1 - abs(p.x) / 0.045)
        p.z += 0.0035 * k
        v.co = bwi @ p
    brows.data.update()


def reshape_rig(arm, objs, f):
    """Sims-like proportions on the skeleton itself: shorter clavicles (narrower shoulders), a slimmer chest and
    a slightly bigger head. Posed with scale, baked into every mesh, then applied as the new rest pose, so the
    shared clips (rotations) still fit."""
    bones = arm.data.bones
    iso = ["neck_01", "clavicle_l", "clavicle_r", "upperarm_l", "upperarm_r"]
    saved = {n: bones[n].inherit_scale for n in iso}
    for n in iso:
        bones[n].inherit_scale = "NONE"
    pb = arm.pose.bones
    for side in "lr":
        pb[f"clavicle_{side}"].scale = (1, f["clavicle"], 1)
    pb["spine_03"].scale = (f["chest"], 1, f["chest"])
    pb["Head"].scale = (f["head"],) * 3
    bpy.context.view_layer.update()
    for ob in objs:
        mod = next((m for m in ob.modifiers if m.type == "ARMATURE"), None)
        if mod is None:
            continue
        bpy.context.view_layer.objects.active = ob
        with bpy.context.temp_override(object=ob, active_object=ob):
            bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="POSE")
    bpy.ops.pose.armature_apply(selected=False)
    bpy.ops.object.mode_set(mode="OBJECT")
    for n, v in saved.items():
        bones[n].inherit_scale = v
    for ob in objs:
        m = ob.modifiers.new("Armature", "ARMATURE")
        m.object = arm


def raster_paint(px, size, ob, face_ok, color_at):
    """Paint into a texture through a mesh's UVs: every texel of the selected faces gets color_at(world_pos),
    an (rgb linear, alpha) pair or None."""
    me = ob.data
    uv = me.uv_layers[0].data
    mw = ob.matrix_world
    n3 = mw.to_3x3()
    count = 0
    for poly in me.polygons:
        if not face_ok(mw @ poly.center, (n3 @ poly.normal).normalized()):
            continue
        li = list(poly.loop_indices)
        for k in range(1, len(li) - 1):
            tri = (li[0], li[k], li[k + 1])
            uvs = np.array([uv[l].uv[:] for l in tri]) * size
            ps = [mw @ me.vertices[me.loops[l].vertex_index].co for l in tri]
            (ax, ay), (bx, by), (cx, cy) = uvs
            det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
            if abs(det) < 1e-9:
                continue
            x0, y0 = np.floor(uvs.min(0)).astype(int)
            x1, y1 = np.ceil(uvs.max(0)).astype(int)
            for iy in range(max(0, y0), min(size, y1 + 1)):
                for ix in range(max(0, x0), min(size, x1 + 1)):
                    x, y = ix + 0.5, iy + 0.5
                    w0 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det
                    w1 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det
                    w2 = 1 - w0 - w1
                    if w0 < -0.05 or w1 < -0.05 or w2 < -0.05:
                        continue
                    res = color_at(ps[0] * w0 + ps[1] * w1 + ps[2] * w2)
                    if res:
                        col, a = res
                        px[iy, ix, :3] = px[iy, ix, :3] * (1 - a) + np.array(col) * a
                        count += 1
    return count


def tattoo_at(a, b):
    """A stylized ink sleeve on the forearm from a (sleeve end) to b (wrist): swirling lines and filled spots."""
    axis = (b - a).normalized()
    length = (b - a).length
    ref = Vector((0, 0, 1)) - axis * axis.z
    ref.normalize()
    side = axis.cross(ref)
    ink = np.array(srgb_to_linear("#28302f"))

    def at(p):
        t = (p - a).dot(axis) / length
        if t < 0.04 or t > 0.9:
            return None
        q = p - a - axis * (p - a).dot(axis)
        ang = math.atan2(q.dot(side), q.dot(ref))
        f1 = math.sin(ang * 2 + t * 9 + 1.3 * math.sin(t * 5))
        f2 = math.sin(t * 17 - ang * 3)
        f3 = math.sin(ang * 5 - t * 6)
        if abs(f1) < 0.2 or f2 > 0.84 or (abs(f3) < 0.08 and t > 0.5):
            fade = min(1.0, (t - 0.04) / 0.08, (0.9 - t) / 0.06)
            return ink, 0.78 * fade
        return None
    return at


# --- Bake --------------------------------------------------------------------------------------------

def recolor_skin(img_path, target_hex):
    """The base texture is a light skin; scale it to the person's tone, keeping its detail and lips."""
    img = bpy.data.images.load(img_path, check_existing=False)
    px = np.array(img.pixels[:], dtype=np.float32).reshape(-1, 4)
    rgb = px[:, :3]
    sat = rgb.max(1) - rgb.min(1)
    skin = rgb[(sat > 0.12) & (rgb[:, 0] > 0.3)]
    mean = skin.mean(0)
    target = np.array(srgb_to_linear(target_hex), dtype=np.float32)
    # Texture pixels are linear floats here (Blender converts sRGB on load).
    lum = rgb @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
    lum_mean = float(mean @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32))
    by_lum = (lum / max(lum_mean, 1e-4))[:, None] * target[None, :]
    by_channel = rgb * (target / np.maximum(mean, 1e-4))
    # Mostly the target tone shaded by the texture's light and dark; a little of its own hue (lips, cheeks).
    px[:, :3] = np.clip(0.85 * by_lum + 0.15 * by_channel, 0, 1)
    img.pixels[:] = px.ravel()
    img.update()
    return img


def emission_from_base(mat):
    """Route Base Color (texture, vertex color or value) into an Emission shader for a pure albedo bake."""
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    out = next(n for n in nt.nodes if n.type == "OUTPUT_MATERIAL")
    em = nt.nodes.new("ShaderNodeEmission")
    link = next((l for l in nt.links if l.to_socket == bsdf.inputs["Base Color"]), None)
    if link:
        nt.links.new(link.from_socket, em.inputs["Color"])
    else:
        em.inputs["Color"].default_value = bsdf.inputs["Base Color"].default_value
    nt.links.new(em.outputs["Emission"], out.inputs["Surface"])


def skin_material(pid, body, eyes, skin_hex, size, painters=()):
    """One skin texture: the recolored body texture with the eye texture packed into a block no kept body face
    uses (the parts under the clothes are gone), and the eye UVs moved into that block."""
    img = recolor_skin(os.path.join(SRC, "characters", "T_Superhero_Male_Dark.png"), skin_hex)
    img.scale(size, size)
    px = np.array(img.pixels[:], dtype=np.float32).reshape(size, size, 4)
    cells = 64
    occ = np.zeros((cells, cells), bool)
    uv = body.data.uv_layers[0].data
    for poly in body.data.polygons:
        us = [uv[i].uv for i in poly.loop_indices]
        c0, c1 = int(min(u.x for u in us) * cells) - 1, int(max(u.x for u in us) * cells) + 1
        r0, r1 = int(min(u.y for u in us) * cells) - 1, int(max(u.y for u in us) * cells) + 1
        occ[max(r0, 0):min(r1 + 1, cells), max(c0, 0):min(c1 + 1, cells)] = True
    n = 10  # cells per side of the eye block (160 px at 1024)
    spot = None
    for r in range(cells - n):
        for c in range(cells - n):
            if not occ[r:r + n, c:c + n].any():
                spot = (r, c)
                break
        if spot:
            break
    if not spot:
        raise RuntimeError("no free block for the eyes in the skin texture")
    bs = n * size // cells
    r0, c0 = spot[0] * size // cells, spot[1] * size // cells
    eye = bpy.data.images.load(os.path.join(SRC, "characters", "T_Eye_Brown.png"), check_existing=False)
    eye.scale(bs, bs)
    px[r0:r0 + bs, c0:c0 + bs] = np.array(eye.pixels[:], dtype=np.float32).reshape(bs, bs, 4)
    px[:, :, 3] = 1.0
    for name, face_ok, color_at in painters:
        n = raster_paint(px, size, body, face_ok, color_at)
        log(f"{pid}: painted {name} ({n} texels)")
    out = bpy.data.images.new(f"{pid}_skin", size, size, alpha=False)
    out.pixels[:] = px.ravel()
    path = os.path.join(tempfile.gettempdir(), f"homedt_{pid}_skin.png")
    out.filepath_raw = path
    out.file_format = "PNG"
    out.save()
    out.filepath = path
    euv = eyes.data.uv_layers[0]
    inset = 2 / size
    for l in euv.data:
        u, v = min(max(l.uv.x, 0), 1), min(max(l.uv.y, 0), 1)
        l.uv = ((c0 / size) + inset + u * (bs / size - 2 * inset), (r0 / size) + inset + v * (bs / size - 2 * inset))
    euv.name = body.data.uv_layers[0].name
    m = bpy.data.materials.new(f"{pid}_skin")
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = out
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.62
    log(f"{pid}: skin texture {size}px, eyes at px {c0},{r0} ({bs}px)")
    return m


def bake_ao_into_colors(ob, samples):
    """Soft self-occlusion (rest pose) multiplied into the vertex colors: folds, collar, under the hair."""
    me = ob.data
    ao = me.color_attributes.new("AO", "FLOAT_COLOR", "CORNER")
    me.color_attributes.active_color = ao
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.render.bake.target = "VERTEX_COLORS"
    scene.world = scene.world or bpy.data.worlds.new("bake")
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.bake(type="AO")
    col = np.zeros(len(me.loops) * 4, dtype=np.float32)
    occ = np.zeros(len(me.loops) * 4, dtype=np.float32)
    me.color_attributes["Color"].data.foreach_get("color", col)
    me.color_attributes["AO"].data.foreach_get("color", occ)
    col = col.reshape(-1, 4)
    occ = occ.reshape(-1, 4)
    col[:, :3] *= (0.5 + 0.5 * occ[:, :1])
    me.color_attributes["Color"].data.foreach_set("color", col.ravel())
    me.color_attributes.remove(me.color_attributes["AO"])
    me.color_attributes.active_color = me.color_attributes["Color"]


# --- Build one avatar ----------------------------------------------------------------------------------

def build(pid):
    st = STYLE[pid]
    arm, body, eyes, brows = load_base()
    fs = front_sign(eyes, arm)
    segs = bone_segments(arm)
    head_c = (segs["Head"][0] + segs["Head"][1]) / 2
    bvh_src = max((body.matrix_world @ v.co).z for v in body.data.vertices)
    head_top = bvh_src
    log(f"{pid}: base loaded, faces {'-Y' if fs > 0 else '+Y'}, head top {head_top:.3f}")

    # Skin: recolor the body texture.
    bmat = body.data.materials[0]
    for n in bmat.node_tree.nodes:
        if n.type == "TEX_IMAGE" and n.image and n.image.name.startswith("T_Superhero_Male_Dark"):
            n.image = recolor_skin(os.path.join(SRC, "characters", "T_Superhero_Male_Dark.png"), st["skin"])
    # Drop normal and roughness inputs (the bake only needs color).
    nt = bmat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    for s in ("Normal", "Roughness"):
        for l in list(nt.links):
            if l.to_socket == bsdf.inputs[s]:
                nt.links.remove(l)

    slim(body, arm, st["slim"])
    soften_face(body, eyes, brows, fs, os.path.join(SRC, "characters", "T_Superhero_Male_Dark.png"))

    cloth = vc_material(f"{pid}_cloth")
    z_pelvis = segs["pelvis"][0].z
    z_knee = segs["calf_l"][0].z
    z_ankle = segs["foot_l"][0].z
    z_neck = segs["neck_01"][0].z
    torso_regions = {"torso", "upperarm", "lowerarm", "pelvis"}
    z_hip = segs["thigh_l"][0].z
    hem_z = z_hip + 0.03  # the body of the top ends over the hips; a straight hem hangs below (skirt)
    waist_z = hem_z + 0.03

    def top_pred(i, p, b):
        r = region(b)
        if r == "lowerarm":
            end, d = sleeve_end[b[-1]]
            return (p - end).dot(d) < 0.01
        if r in ("torso", "upperarm", "pelvis"):
            return p.z > hem_z
        if r == "neck":
            return p.z < z_neck + 0.01
        return False

    def bottoms_pred(i, p, b):
        r = region(b)
        if r == "pelvis":
            return p.z < waist_z + 0.04
        if r == "thigh":
            return True
        if r == "calf":
            return p.z > z_ankle + 0.02
        return False

    def shoes_pred(i, p, b):
        r = region(b)
        return r == "foot" or (r == "calf" and p.z < z_ankle + 0.05)

    t = st["top"]
    jacket = t["kind"] == "open_jacket"
    cuffs = []
    sleeve_end = {}
    for side in ("l", "r"):
        a, b = segs[f"lowerarm_{side}"]
        d = (b - a).normalized()
        # A pushed-up sleeve ends a little below the elbow (shows the forearm, the watch and the tattoo).
        end = a + (b - a) * 0.42 if st["sleeve_up"] == side else b - d * 0.035
        sleeve_end[side] = (end, d)
        cuffs.append(("plane", end, d, 0.09))
    neck_xy = Vector((segs["neck_01"][0].x, segs["neck_01"][0].y))
    nb0, nb1 = segs["neck_01"]
    neck_dir = (nb1 - nb0).normalized()
    neck_ring = ("plane", nb0 + neck_dir * 0.02, neck_dir, 0.13)
    top, _ = garment(body, arm, f"{pid}_top", top_pred, 0.024 if jacket else 0.022, 14, cloth,
                     flatten=[("below", hem_z), neck_ring] + cuffs, skirt=(0.11 if jacket else 0.09, 1.05, hem_z + 0.01),
                     cuts=[(Vector((0, 0, hem_z - 0.06)), Vector((0, 0, 1)))] +
                          ([(Vector((sx * 0.07, 0, 0)), Vector((1, 0, 0))) for sx in (-1, 1)] +
                           [(Vector((0, 0, z_neck - 0.012)), Vector((0, 0, 1)))] if jacket else []) +
                          [(c[1] - c[2] * 0.035, c[2]) for c in cuffs],
                     bunch=[(c[1], c[2], 0.05, 0.007 if st["sleeve_up"] else 0.0) for c in cuffs],
                     collar=(0.045 if not jacket else 0.035, 0.06, z_neck - 0.06, neck_xy, 0.13))
    bottoms, _ = garment(body, arm, f"{pid}_bottoms", bottoms_pred, 0.012, 12, cloth,
                         flatten=[("above", waist_z), ("below", z_ankle + 0.025)])
    shoes, _ = garment(body, arm, f"{pid}_shoes", shoes_pred, 0.014, 4, cloth, flatten=[("above", z_ankle + 0.05)],
                       cuts=[(Vector((0, 0, 0.028)), Vector((0, 0, 1)))])

    # Colors on the clothes.
    x_wrist = abs(segs["hand_l"][0].x)
    fwd_dir = Vector((0, -fs, 0))

    def top_color(c, n, part=0):
        if part:
            return t["trim"]  # collar and folded-in edges
        if c.z < hem_z - 0.06:
            return t["trim"]  # hem band
        for _, pt, nrm, _ in cuffs:
            if (c - pt).dot(nrm) > -0.035 and (c - pt).length < 0.12:
                return t["trim"]  # cuffs
        if jacket and abs(c.x) < 0.07 and (c - head_c).dot(fwd_dir) > 0 and z_neck - 0.012 > c.z > hem_z - 0.06:
            return t["inner"]  # the shirt under the open jacket
        return t["color"]

    paint_object(top, top_color)
    paint_object(bottoms, lambda c, n, part=0: st["bottoms"])
    paint_object(shoes, lambda c, n, part=0: st["shoes"][1] if c.z < 0.028 else st["shoes"][0])
    parts = [top, bottoms, shoes]

    # Lines drawn as geometry on the clothes: the quarter-zip's zipper (with its pull), the jacket's open
    # edges, Sid's chain.
    acc = bmesh.new()
    z_collar = z_neck + 0.04
    if not jacket:
        line = surface_line(top, [Vector((0, 0, z_collar - k * 0.01)) for k in range(22)], fs)
        if len(line) > 3:
            tube(acc, line, 0.0035, rseg=5, color=t["zip"])
            end = line[-1]
            box(acc, end + fwd_dir * 0.004 + Vector((0, 0, -0.012)), (0.011, 0.005, 0.026), t["zip"])
    else:
        for sx in (-1, 1):
            line = surface_line(top, [Vector((sx * 0.072, 0, z_neck - 0.01 - k * 0.025)) for k in range(int((z_neck - hem_z + 0.1) / 0.025))], fs, lift=0.002)
            if len(line) > 3:
                tube(acc, line, 0.007, rseg=5, color=t["trim"])
    if st["chain"]:
        pts = []
        for i in range(17):
            u = -1 + 2 * i / 16
            pts.append(Vector((u * 0.058, 0, z_neck - 0.02 - 0.08 * (1 - u * u))))
        line = surface_line(top, pts, fs, lift=0.004)
        # Only where it lies on the shirt (the rays at the ends can land on the collar above).
        line = [p for p in line if p.z < z_neck - 0.016]
        if len(line) > 3:
            tube(acc, line, 0.0034, rseg=6, color="#eceef2")
    if acc.verts:
        parts.append(rigid(f"{pid}_acc", acc, arm, "spine_03", cloth, body))
    else:
        acc.free()
    # Body faces under the clothes go (keeping a couple of rows at each opening).
    body_cut(body, lambda i, p, b: top_pred(i, p, b) and region(b) != "neck", rings=2)
    body_cut(body, lambda i, p, b: bottoms_pred(i, p, b) and p.z < hem_z - 0.02, rings=2)
    body_cut(body, shoes_pred, rings=1)

    # Hair.
    hair_mat = vc_material(f"{pid}_hair")
    if st["hair"]["kind"] == "swept":
        hair = import_hair("Hair_SimpleParted", arm)
        style_hair(hair, "swept", fs, head_top, head_c)
        hair.data.materials.clear()
        hair.data.materials.append(hair_mat)
        hbm = bmesh.new()
        hbm.from_mesh(hair.data)
        paint(hbm, hbm.faces, st["hair"]["color"])
        hbm.to_mesh(hair.data)
        hbm.free()
        parts.append(hair)
    else:
        cap = import_hair("Hair_Buzzed", arm)
        cap.data.materials.clear()
        cap.data.materials.append(hair_mat)
        curly_cap(cap, head_c, fs)
        cbm = bmesh.new()
        cbm.from_mesh(cap.data)
        paint(cbm, cbm.faces, st["hair"]["color"])
        cbm.to_mesh(cap.data)
        cbm.free()
        parts.append(cap)
    beard = None
    if st["beard"]:
        beard = import_hair("Hair_Beard", arm)
        bbm = bmesh.new()
        bbm.from_mesh(beard.data)
        bbm.normal_update()
        for v in bbm.verts:
            v.co += v.normal * 0.0015  # full and short
        paint(bbm, bbm.faces, st["beard"])
        bbm.to_mesh(beard.data)
        bbm.free()
        beard.data.materials.clear()
        beard.data.materials.append(hair_mat)
        parts.append(beard)
    # Eyebrows: recolored and kept.
    brows.data.materials.clear()
    brows.data.materials.append(hair_mat)
    bbm = bmesh.new()
    bbm.from_mesh(brows.data)
    paint(bbm, bbm.faces, st["brows"])
    bbm.to_mesh(brows.data)
    bbm.free()
    parts.append(brows)

    # Glasses: round frames in dark tortoise, temples back to the ears.
    if st["glasses"]:
        le, re_, eh = eye_centers(eyes)
        g = bmesh.new()
        fwd = Vector((0, -fs, 0))
        for c in (le, re_):
            torus(g, c + fwd * 0.023, fwd, 0.0235, 0.0052, seg=24, rseg=6, color=st["glasses"], squash=0.92)
        tube(g, [le + fwd * 0.022 + Vector((-0.0225, 0, 0.004)) * (1 if le.x > 0 else -1),
                 (le + re_) / 2 + fwd * 0.026 + Vector((0, 0, 0.006)),
                 re_ + fwd * 0.022 + Vector((0.0225, 0, 0.004)) * (1 if le.x > 0 else -1)], 0.0042, rseg=5,
             color=st["glasses"])
        for c, sx in ((le, 1), (re_, -1)):
            s = c + fwd * 0.022 + Vector((sx * 0.024, 0, 0.004))
            tube(g, [s, s + Vector((sx * 0.012, fs * 0.03, 0)), s + Vector((sx * 0.016, fs * 0.095, -0.01)),
                     s + Vector((sx * 0.012, fs * 0.11, -0.03))], 0.0034, rseg=5, color=st["glasses"])
        parts.append(rigid(f"{pid}_glasses", g, arm, "Head", cloth, body))

    # Silver watch on the left wrist (over the cuff).
    if st["watch"]:
        side = st["watch"]
        a, b = segs[f"lowerarm_{side}"]
        axis = (b - a).normalized()
        c = a + (b - a) * 0.9
        # Fit the band around the wrist skin.
        bmw = body.matrix_world
        ring = [bmw @ v.co for v in body.data.vertices if abs(((bmw @ v.co) - c).dot(axis)) < 0.012 and ((bmw @ v.co) - c).length < 0.07]
        rad = (sum(((p - c) - axis * (p - c).dot(axis)).length for p in ring) / len(ring) if ring else 0.03) + 0.004
        w = bmesh.new()
        torus(w, c, axis, rad, 0.005, seg=20, rseg=5, color="#c9ccd1")
        up = Vector((0, 0, 1)) - axis * axis.z
        torus(w, c + up.normalized() * (rad + 0.003), up.normalized(), 0.013, 0.004, seg=16, rseg=4, color="#e3e5e8")
        parts.append(rigid(f"{pid}_watch", w, arm, f"lowerarm_{side}", cloth, body))

    # Two materials: skin (body and eyes, one texture) and cloth (everything else, vertex colors).
    painters = []
    if st["tattoo"]:
        end, d = sleeve_end[st["tattoo"]]
        wrist = segs[f"lowerarm_{st['tattoo']}"][1]
        a0, b0 = segs[f"lowerarm_{st['tattoo']}"]

        def on_forearm(c, n, a0=a0, b0=b0, end=end, d=d):
            return (c - closest_on_segment(c, a0, b0)).length < 0.07 and (c - end).dot(d) > -0.01
        painters.append(("tattoo", on_forearm, tattoo_at(end, wrist - d * 0.02)))
    if st["beard"]:
        bbm2 = bmesh.new()
        bbm2.from_mesh(beard.data)
        bbm2.transform(beard.matrix_world)
        beard_bvh = BVHTree.FromBMesh(bbm2)
        shadow = np.array(srgb_to_linear("#3a2a20"))

        def near_beard(c, n):
            loc = beard_bvh.find_nearest(c)[0]
            return loc is not None and (loc - c).length < 0.02

        def stubble(p):
            loc = beard_bvh.find_nearest(p)[0]
            if loc is None:
                return None
            dd = (loc - p).length
            return (shadow, 0.55 * max(0.0, 1 - dd / 0.012)) if dd < 0.012 else None
        painters.append(("beard shadow", near_beard, stubble))
    skin = skin_material(pid, body, eyes, st["skin"], OPTS["atlas"], painters)
    for o in (body, eyes):
        o.data.materials.clear()
        o.data.materials.append(skin)
    for o in parts:
        o.data.materials.clear()
        o.data.materials.append(cloth)
    # Clothes and hair are smooth: thin them out; the face and hands keep every vertex.
    for o in parts:
        tris0 = sum(len(p.vertices) - 2 for p in o.data.polygons)
        if tris0 < 600 or not o.name.startswith(("Hair", "Eyebrows")) or "Beard" in o.name:
            continue  # only the hair meshes are thinned here (the body was thinned before the clothes)
        bpy.context.view_layer.objects.active = o
        dec = o.modifiers.new("Decimate", "DECIMATE")
        dec.ratio = 0.5
        bpy.ops.object.modifier_apply(modifier=dec.name)
    for o in [body, eyes] + parts:
        log(f"{pid}:   {o.name:24s} {sum(len(p.vertices) - 2 for p in o.data.polygons):6d} tris")
    objs = [body, eyes] + parts
    reshape_rig(arm, objs, RESHAPE)
    log(f"{pid}: reshaped the rig {RESHAPE}")
    for o in objs:
        if "Color" not in o.data.color_attributes:
            ca = o.data.color_attributes.new("Color", "FLOAT_COLOR", "CORNER")
            ca.data.foreach_set("color", [1.0] * (4 * len(ca.data)))
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.join()
    av = body
    av.name = pid
    av.data.name = pid
    for uvl in list(av.data.uv_layers)[1:]:
        av.data.uv_layers.remove(uvl)
    tris = sum(len(p.vertices) - 2 for p in av.data.polygons)
    log(f"{pid}: {tris} triangles, materials {[m.name for m in av.data.materials]}")
    bake_ao_into_colors(av, OPTS["samples"])
    log(f"{pid}: baked occlusion into vertex colors")

    # Height: scale the whole avatar (armature) to the person's height; animations are rotations.
    h0 = max((av.matrix_world @ v.co).z for v in av.data.vertices)
    s = st["height"] / h0
    arm.scale = arm.scale * s
    bpy.context.view_layer.update()
    arm.name = f"{pid}_rig"
    arm["person"] = pid
    arm["triangles"] = tris
    return arm, av


def export(pid, arm, av):
    os.makedirs(OUT, exist_ok=True)
    out = os.path.join(OUT, f"{pid}.glb")
    raw = out if not OPTS["compress"] else os.path.join(tempfile.gettempdir(), f"homedt_{pid}_raw.glb")
    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    av.select_set(True)
    bpy.ops.export_scene.gltf(filepath=raw, export_format="GLB", use_selection=True, export_yup=True,
                              export_extras=True, export_animations=False, export_skins=True,
                              export_texcoords=True, export_normals=True, export_materials="EXPORT",
                              export_vertex_color="ACTIVE", export_image_format="AUTO")
    if OPTS["compress"]:
        subprocess.run(["node", os.path.join(TWIN, "model", "compress.mjs"), raw, out], check=True)
    log(f"{pid}: wrote {out} ({os.path.getsize(out) / 1e6:.2f} MB)")


def preview(pid, arm, av, out_dir):
    """Quick Eevee turnaround for iterating on the look (the real turnaround shots render in the twin)."""
    os.makedirs(out_dir, exist_ok=True)
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x, scene.render.resolution_y = 480, 720
    world = bpy.data.worlds.new("w")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.32, 0.28, 0.25, 1)
    world.node_tree.nodes["Background"].inputs[1].default_value = 1.0
    scene.world = world
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy = 3
    sun.rotation_euler = (math.radians(50), 0, math.radians(30))
    scene.collection.objects.link(sun)
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    cam.data.lens = 85
    scene.collection.objects.link(cam)
    scene.camera = cam
    # Arms down (the rig's rest pose is a T).
    bpy.context.view_layer.update()
    for side, sgn in (("l", 1), ("r", -1)):
        pb = arm.pose.bones[f"upperarm_{side}"]
        head = pb.head.copy()
        pb.matrix = Matrix.Translation(head) @ Matrix.Rotation(sgn * math.radians(72), 4, "Y") @ Matrix.Translation(-head) @ pb.matrix
        bpy.context.view_layer.update()
    h = STYLE[pid]["height"]
    for name, az in (("front", 0), ("three_quarter", 35), ("side", 90), ("back", 180), ("face", 20)):
        a = math.radians(az)
        d = 6.0 if name != "face" else 1.6
        tz = h * 0.55 if name != "face" else h * 0.93
        cam.location = (math.sin(a) * d, -math.cos(a) * d, tz)
        cam.rotation_euler = (math.radians(90), 0, a)
        scene.render.filepath = os.path.join(out_dir, f"{pid}_{name}.png")
        bpy.ops.render.render(write_still=True)


def main():
    ids = [OPTS["only"]] if OPTS["only"] else list(STYLE)
    for pid in ids:
        if pid not in PEOPLE:
            raise SystemExit(f"{pid} is not in contracts/people.json")
        arm, av = build(pid)
        export(pid, arm, av)
        if OPTS["preview"]:
            preview(pid, arm, av, OPTS["preview"])


main()
