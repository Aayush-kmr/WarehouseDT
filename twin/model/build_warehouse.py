"""HomeDT warehouse model, rebuilt from contracts/layout.json and contracts/devices.json.

Run (from the repo root):
    blender -b -P twin/model/build_warehouse.py -- --layout contracts/layout.json --out twin/public/models/warehouse.glb
or `npm run model` from twin/. Options after `--`:
    --devices PATH    devices file (default: devices.json next to the layout)
    --atlas N         lightmap atlas size, 1024 or 2048 (default 2048)
    --samples N       Cycles bake samples (default 48)
    --no-bake         skip the Cycles bake (fast iteration; no occlusion texture)
    --no-compress     write the raw Blender export to --out

Notes (this header is the model's README):
- Units are meters. Blender is Z-up, so Blender (X, Y, Z) = layout (x, z, y). The glTF exporter's +Y up
  maps that to glTF (x, y, -z), the same mapping as twin/src/scene/coords.ts.
- Everything is rebuilt from the contracts on every run, so real measurements only need a contract edit.
- Node names the app relies on:
    floor, wall_front, wall_back, wall_left, wall_right, roof (roof_top, roof_ceiling, roof_trusses),
    garage_door > garage_slat_00 (bottom) .. garage_slat_NN (top), garage_drum,
    fixture_<deviceId> (origin at the device position), anchor_<deviceId> (empties), led_tv_stand,
    placeholders > placeholder_sedan / placeholder_suv / placeholder_coupe (origin on the ground, nose toward
    glTF +Z like any glTF asset; the app turns cars to face the back wall).
- Material names the app relies on: headlight, taillight, paint (cars); fixture_lens, led_strip, tv_screen,
  status_led, thermostat_display (device glow); concrete (floor); warm_glow (always-on string lights, lamp
  shade and couch cove, added to bloom).
- Cozy props (static_decor, decor_glow): cushions, a knit throw, a pouf, plants, string lights, a lamp, books
  and a print. They share three vertex-colored materials (soft_fabric, decor, plant) to keep draw calls low.
- Baking: static meshes get a second UV set ("lightmap"). Cycles bakes ambient occlusion and a soft base
  irradiance (one dim area light under the roof), multiplies them into one grayscale atlas, and the
  exporter writes it as the glTF occlusion texture on TEXCOORD_1. three.js applies it to all ambient and
  environment light; device lights stay real-time on top. Moving or movable parts (garage slats, drum,
  fixtures, cars) use separate *_dyn materials and are not baked.
- Compression: twin/model/compress.mjs (gltf-transform dedup, prune, weld, meshopt, KTX2). KTX2 uses the
  ktx2-encoder package because KTX-Software is not on Homebrew; UASTC for normal maps, ETC1S otherwise.
- First bake on a new Mac compiles Cycles Metal kernels (a few minutes, once). Later runs take about a minute.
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

T0 = time.time()


# --- Arguments -----------------------------------------------------------------------------------

def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    opts = {"layout": "contracts/layout.json", "out": "twin/public/models/warehouse.glb", "devices": None,
            "atlas": 2048, "samples": 48, "bake": True, "compress": True}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a in ("--layout", "--out", "--devices"):
            opts[a[2:]] = argv[i + 1]
            i += 2
        elif a in ("--atlas", "--samples"):
            opts[a[2:]] = int(argv[i + 1])
            i += 2
        elif a == "--no-bake":
            opts["bake"] = False
            i += 1
        elif a == "--no-compress":
            opts["compress"] = False
            i += 1
        else:
            raise SystemExit(f"unknown argument {a}")
    opts["layout"] = os.path.abspath(opts["layout"])
    opts["out"] = os.path.abspath(opts["out"])
    if not opts["devices"]:
        opts["devices"] = os.path.join(os.path.dirname(opts["layout"]), "devices.json")
    return opts


OPTS = parse_args()
with open(OPTS["layout"]) as f:
    LAYOUT = json.load(f)
with open(OPTS["devices"]) as f:
    DEVICES = json.load(f)["devices"]

W = LAYOUT["building"]["width"]
L = LAYOUT["building"]["length"]
H = LAYOUT["building"]["height"]
WALL_T = 0.2
BEVEL = 0.02

bpy.ops.wm.read_factory_settings(use_empty=True)
SCENE = bpy.context.scene
RNG = np.random.default_rng(7)


def log(msg):
    print(f"[warehouse {time.time() - T0:6.1f}s] {msg}", flush=True)


def lv(p):
    """Layout [x, y_up, z_back] -> Blender Vector(x, z_back, y_up)."""
    return Vector((p[0], p[2], p[1]))


# --- Materials -------------------------------------------------------------------------------------

def srgb(hexstr):
    h = hexstr.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(((x / 12.92) if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4) for x in c) + (1.0,)


def srgb_display(hexstr):
    """Hex -> linear RGBA for vertex colors (Blender stores float color layers in linear)."""
    return srgb(hexstr)


MATS = {}
STATIC_MATS = set()
GLTF_OUT = None


def gltf_output_group():
    global GLTF_OUT
    if GLTF_OUT is None:
        GLTF_OUT = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
        GLTF_OUT.interface.new_socket("Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    return GLTF_OUT


def material(name, color="#808080", rough=0.6, metal=0.0, static=False, emission=None, emission_strength=0.0,
             sheen=0.0, sheen_tint="#ffffff", coat=0.0, alpha=1.0, transmission=0.0, ior=1.45, specular=0.5):
    if name in MATS:
        return MATS[name]
    m = bpy.data.materials.new(name)
    if m.node_tree is None:
        m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = srgb(color)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    bsdf.inputs["IOR"].default_value = ior
    bsdf.inputs["Specular IOR Level"].default_value = specular
    if emission:
        bsdf.inputs["Emission Color"].default_value = srgb(emission)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    if sheen:
        bsdf.inputs["Sheen Weight"].default_value = sheen
        bsdf.inputs["Sheen Tint"].default_value = srgb(sheen_tint)
        bsdf.inputs["Sheen Roughness"].default_value = 0.45
    if coat:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = 0.05
    if transmission:
        bsdf.inputs["Transmission Weight"].default_value = transmission
    if alpha < 1:
        bsdf.inputs["Alpha"].default_value = alpha
        m.surface_render_method = "BLENDED"
    MATS[name] = m
    if static:
        STATIC_MATS.add(name)
    return m


def vc_material(name, rough=0.6, static=False, sheen=0.0):
    """Principled material whose base color (and sheen tint) come from the mesh's vertex colors."""
    m = material(name, "#ffffff", rough=rough, static=static, sheen=sheen, sheen_tint="#ffffff")
    nt = m.node_tree
    ca = nt.nodes.new("ShaderNodeVertexColor")
    ca.layer_name = "Color"
    ca.location = (-500, 300)
    nt.links.new(ca.outputs["Color"], nt.nodes["Principled BSDF"].inputs["Base Color"])
    return m


def image_from_array(name, arr, non_color=False):
    """arr: float32 (h, w, 4) in 0..1, row 0 = v 0."""
    h, w = arr.shape[:2]
    img = bpy.data.images.new(name, w, h, alpha=True)
    if non_color:  # must precede the pixel write: changing it regenerates a generated image's buffer
        img.colorspace_settings.name = "Non-Color"
    img.file_format = "PNG"
    img.pixels.foreach_set(arr.astype(np.float32).ravel())
    img.pack()
    return img


def tex_node(m, img, uv_map="UVMap", x=-700, y=0):
    nt = m.node_tree
    uvn = nt.nodes.new("ShaderNodeUVMap")
    uvn.uv_map = uv_map
    uvn.location = (x - 250, y)
    t = nt.nodes.new("ShaderNodeTexImage")
    t.image = img
    t.location = (x, y)
    nt.links.new(uvn.outputs[0], t.inputs[0])
    return t


def mat_palette():
    """All materials of the scene. Static ones get the baked occlusion later."""
    # Shell
    material("concrete", "#7a726b", rough=0.35, static=True)
    material("wall", "#544a43", rough=0.88, static=True)
    material("wall_trim", "#1d2129", rough=0.6, metal=0.3, static=True)
    material("roof_ext", "#1a1d24", rough=0.8)
    material("ceiling", "#30343c", rough=0.55, metal=0.6, static=True)
    material("steel", "#3a3f48", rough=0.5, metal=0.7, static=True)
    # Man cave
    material("velvet", "#b4532f", rough=0.85, static=True, sheen=1.0, sheen_tint="#ffc4a0")
    material("couch_base", "#3a2a20", rough=0.6, static=True)
    material("rug", "#cdb69a", rough=0.97, static=True, sheen=0.8, sheen_tint="#fff1de")
    material("walnut", "#4a2c1c", rough=0.5, static=True, coat=0.2)
    material("walnut_dark", "#24160f", rough=0.6, static=True)
    material("stone", "#c9bfb1", rough=0.4, static=True)
    material("black_metal", "#141518", rough=0.45, metal=0.8, static=True)
    material("speaker_fabric", "#26272b", rough=0.95, static=True)
    material("console_white", "#e6e6e8", rough=0.35, static=True)
    # Bathroom
    material("bath_wall", "#62574f", rough=0.8, static=True)
    material("bath_door", "#a07a55", rough=0.55, static=True)
    # Cozy props: one material per surface kind, colors per vertex (keeps draw calls low).
    vc_material("soft_fabric", rough=0.9, static=True, sheen=0.9)
    vc_material("decor", rough=0.55, static=True)
    vc_material("plant", rough=0.6, static=True, sheen=0.25)
    material("warm_glow", "#ffd29a", rough=0.4, emission="#ffb45c", emission_strength=9.0)
    # Moving parts and fixtures (not baked)
    material("door_slat_dyn", "#7a7f88", rough=0.38, metal=0.65)
    material("door_seal_dyn", "#111214", rough=0.8)
    material("steel_dyn", "#3a3f48", rough=0.45, metal=0.75)
    material("fixture_body_dyn", "#16171b", rough=0.4, metal=0.7)
    material("fixture_white_dyn", "#e9e9ec", rough=0.4)
    material("brass_dyn", "#b88a4a", rough=0.3, metal=1.0)
    material("fixture_lens", "#f4f1ea", rough=0.3, emission="#ffffff", emission_strength=0.0)
    material("led_strip", "#202022", rough=0.4, emission="#ffffff", emission_strength=0.0)
    material("led_channel_dyn", "#9ea3aa", rough=0.35, metal=0.9)
    material("tv_body_dyn", "#0b0b0d", rough=0.3, metal=0.4)
    material("tv_screen", "#020203", rough=0.15, emission="#000000", emission_strength=0.0)
    material("soundbar_dyn", "#1b1c1f", rough=0.9)
    material("status_led", "#101010", rough=0.3, emission="#ffffff", emission_strength=0.0)
    material("thermostat_display", "#0a0a0c", rough=0.1, emission="#000000", emission_strength=0.0)
    material("camera_lens_dyn", "#060608", rough=0.05, metal=0.2)
    # Placeholder cars (the app recolors paint per bay and drives the lights)
    material("paint", "#8d939c", rough=0.25, metal=0.6, coat=1.0)
    material("glass", "#07090c", rough=0.05, metal=0.1)
    material("trim", "#0d0e10", rough=0.55)
    material("rim", "#5b5f66", rough=0.3, metal=0.9)
    material("headlight", "#c8ccd2", rough=0.1, emission="#ffffff", emission_strength=0.0)
    material("taillight", "#3a0508", rough=0.2, emission="#ff1a1a", emission_strength=0.0)


# --- Procedural textures --------------------------------------------------------------------------

def value_noise(h, w, cell, rng):
    gh, gw = h // cell + 2, w // cell + 2
    g = rng.random((gh, gw)).astype(np.float32)
    ys = np.arange(h) / cell
    xs = np.arange(w) / cell
    y0 = ys.astype(int)
    x0 = xs.astype(int)
    fy = (ys - y0)[:, None]
    fx = (xs - x0)[None, :]
    fy = fy * fy * (3 - 2 * fy)
    fx = fx * fx * (3 - 2 * fx)
    a = g[y0][:, x0]
    b = g[y0][:, x0 + 1]
    c = g[y0 + 1][:, x0]
    d = g[y0 + 1][:, x0 + 1]
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy


def fbm(h, w, cells, rng):
    out = np.zeros((h, w), np.float32)
    total = 0
    for i, c in enumerate(cells):
        amp = 0.55 ** i
        out += value_noise(h, w, c, rng) * amp
        total += amp
    return out / total


def floor_textures():
    """Polished concrete with saw-cut joints and slightly worn white bay lines. Row 0 = layout z 0."""
    ppm = 85.0
    tw, th = int(round(W * ppm / 4)) * 4, int(round(L * ppm / 4)) * 4
    sx, sz = tw / W, th / L
    n = fbm(th, tw, [256, 96, 32, 8], RNG)
    color = np.ones((th, tw, 4), np.float32)
    base = np.array(srgb("#6c6f73")[:3], np.float32)
    shade = 0.93 + 0.14 * n  # very subtle mottling
    color[..., :3] = base * shade[..., None]
    rough = 0.33 + 0.06 * (n - 0.5)

    # Control joints every 6 m.
    for x in np.arange(6, W, 6):
        c = int(x * sx)
        color[:, c - 1:c + 1, :3] *= 0.72
        rough[:, c - 1:c + 1] = 0.6
    for z in np.arange(6, L, 6):
        r = int(z * sz)
        color[r - 1:r + 1, :, :3] *= 0.72
        rough[r - 1:r + 1, :] = 0.6

    # Bay lines: two sides and a stop line toward the back wall, 0.1 m wide, worn.
    paint = np.zeros((th, tw), np.float32)
    lw = 0.1
    for bay in LAYOUT.get("parking", []):
        cx, cz = bay["center"]
        bw, bl = bay["size"]
        pad = 0.35
        x0, x1 = cx - bw / 2 - pad, cx + bw / 2 + pad
        z0, z1 = cz - bl / 2 - pad, cz + bl / 2 + pad
        rects = [(x0 - lw / 2, z0, x0 + lw / 2, z1), (x1 - lw / 2, z0, x1 + lw / 2, z1), (x0, z1 - lw, x1, z1)]
        for a, b, c, d in rects:
            paint[max(0, int(b * sz)):min(th, int(d * sz)), max(0, int(a * sx)):min(tw, int(c * sx))] = 1.0
    wear = fbm(th, tw, [24, 6, 2], RNG)
    wear = np.clip((wear - 0.28) * 4.0, 0, 1)
    paint *= 0.55 + 0.45 * wear
    line = np.array(srgb("#dcdcd6")[:3], np.float32)
    color[..., :3] = color[..., :3] * (1 - paint[..., None]) + line * paint[..., None]
    rough = rough * (1 - paint) + 0.62 * paint

    rgh = np.zeros((th, tw, 4), np.float32)
    rgh[..., 0] = 1.0
    rgh[..., 1] = rough
    rgh[..., 2] = 0.0
    rgh[..., 3] = 1.0
    return image_from_array("floor_color", color), image_from_array("floor_rough", rgh, non_color=True)


def weave_normal(size=256, scale=1.0):
    """Tileable fabric micro bump as a tangent-space normal map."""
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    k = 2 * math.pi * 24 / size
    hgt = 0.5 * (np.sin(xx * k) * np.sin(yy * k * 0.5) + np.sin(yy * k) * np.sin(xx * k * 0.5))
    hgt += 0.35 * (fbm(size, size, [32, 8], RNG) - 0.5) * 2
    gx = (np.roll(hgt, -1, 1) - np.roll(hgt, 1, 1)) * scale
    gy = (np.roll(hgt, -1, 0) - np.roll(hgt, 1, 0)) * scale
    nrm = np.stack([-gx, -gy, np.ones_like(gx)], -1)
    nrm /= np.linalg.norm(nrm, axis=-1, keepdims=True)
    out = np.ones((size, size, 4), np.float32)
    out[..., :3] = nrm * 0.5 + 0.5
    return image_from_array("fabric_normal", out, non_color=True)


def apply_textures():
    m = MATS["concrete"]
    col, rgh = floor_textures()
    nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    tc = tex_node(m, col, y=300)
    nt.links.new(tc.outputs["Color"], bsdf.inputs["Base Color"])
    tr = tex_node(m, rgh, y=0)
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    sep.location = (-400, 0)
    nt.links.new(tr.outputs["Color"], sep.inputs[0])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

    nimg = weave_normal()
    for name, strength in (("velvet", 0.3), ("rug", 0.22)):
        mm = MATS[name]
        t = tex_node(mm, nimg, y=-300)
        nm = mm.node_tree.nodes.new("ShaderNodeNormalMap")
        nm.inputs["Strength"].default_value = strength
        mm.node_tree.links.new(t.outputs["Color"], nm.inputs["Color"])
        mm.node_tree.links.new(nm.outputs["Normal"], mm.node_tree.nodes["Principled BSDF"].inputs["Normal"])


# --- Geometry builder ------------------------------------------------------------------------------

class Part:
    """Accumulates geometry with per-face materials into one mesh object."""

    def __init__(self, name):
        self.name = name
        self.bm = bmesh.new()
        self.mats = []

    def mi(self, mat_name):
        if mat_name not in self.mats:
            self.mats.append(mat_name)
        return self.mats.index(mat_name)

    color = None  # set before adding pieces to vertex-colored materials (hex string)

    def _append(self, src, mat_name, smooth=False):
        idx = self.mi(mat_name)
        vmap = {}
        for v in src.verts:
            vmap[v] = self.bm.verts.new(v.co)
        col = None
        if self.color is not None:
            layer = self.bm.loops.layers.float_color.get("Color") or self.bm.loops.layers.float_color.new("Color")
            col = (layer, srgb_display(self.color))
        for f in src.faces:
            try:
                nf = self.bm.faces.new([vmap[v] for v in f.verts])
            except ValueError:
                continue
            nf.material_index = idx
            nf.smooth = smooth or f.smooth
            if col:
                for loop in nf.loops:
                    loop[col[0]] = col[1]
        src.free()

    def blob(self, center, size, mat, rot=None, segs=12, rings=8):
        """Smooth ellipsoid (leaves, pouf tops, bulbs)."""
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=0.5)
        m = Matrix.Translation(center) @ (rot or Matrix.Identity(4)) @ Matrix.Diagonal((*size, 1))
        bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
        self._append(bm, mat, smooth=True)

    def pillow(self, center, size, mat, yaw=0.0, tilt=0.0, bevel=0.06):
        """Puffy cushion: a heavily rounded box, yawed and tilted back."""
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        bmesh.ops.transform(bm, matrix=Matrix.Diagonal((*size, 1)), verts=bm.verts)
        r = min(bevel, min(size) * 0.48)
        bmesh.ops.bevel(bm, geom=list(bm.edges) + list(bm.verts), offset=r, offset_type="OFFSET", segments=4,
                        profile=0.5, affect="EDGES", clamp_overlap=True)
        # Puff: push the faces out a little toward the middle.
        for v in bm.verts:
            k = 1 + 0.18 * (1 - min(1, abs(v.co.x) / (size[0] / 2))) * (1 - min(1, abs(v.co.z) / (size[2] / 2)))
            v.co.y *= k
        m = Matrix.Translation(center) @ Matrix.Rotation(yaw, 4, "Z") @ Matrix.Rotation(tilt, 4, "X")
        bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
        self._append(bm, mat, smooth=True)

    def box(self, mn, mx, mat, bevel=0.0, segs=2, smooth=None):
        """Axis-aligned box in Blender coordinates (min/max corners)."""
        bm = bmesh.new()
        mn, mx = Vector(mn), Vector(mx)
        size = mx - mn
        if min(size) <= 1e-5:
            bm.free()
            return
        res = bmesh.ops.create_cube(bm, size=1.0)
        bmesh.ops.transform(bm, matrix=Matrix.Translation((mn + mx) / 2) @ Matrix.Diagonal((*size, 1)),
                            verts=res["verts"])
        if bevel > 0:
            r = min(bevel, min(size) * 0.45)
            bmesh.ops.bevel(bm, geom=list(bm.edges) + list(bm.verts), offset=r, offset_type="OFFSET",
                            segments=segs, profile=0.5, affect="EDGES", clamp_overlap=True)
        self._append(bm, mat, smooth=(bevel > 0) if smooth is None else smooth)

    def cyl(self, center, radius, depth, axis, mat, segs=24, bevel=0.0, bsegs=2, cap=True, radius2=None):
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=cap, cap_tris=False, segments=segs, radius1=radius,
                              radius2=radius if radius2 is None else radius2, depth=depth)
        if bevel > 0:
            rim = [e for e in bm.edges if not e.is_manifold or len(e.link_faces) == 2 and
                   abs(e.link_faces[0].normal.dot(e.link_faces[1].normal)) < 0.5]
            bmesh.ops.bevel(bm, geom=rim, offset=bevel, offset_type="OFFSET", segments=bsegs, profile=0.5,
                            affect="EDGES", clamp_overlap=True)
        rot = {"x": Matrix.Rotation(math.pi / 2, 4, "Y"), "y": Matrix.Rotation(math.pi / 2, 4, "X"),
               "z": Matrix.Identity(4)}[axis] if isinstance(axis, str) else axis
        bmesh.ops.transform(bm, matrix=Matrix.Translation(center) @ rot, verts=bm.verts)
        for f in bm.faces:
            f.smooth = len(f.verts) == 4
        self._append(bm, mat)

    def mesh(self, verts, faces, mat, smooth=True):
        bm = bmesh.new()
        vs = [bm.verts.new(v) for v in verts]
        for f in faces:
            try:
                bm.faces.new([vs[i] for i in f])
            except ValueError:
                pass
        for f in bm.faces:
            f.smooth = smooth
        self._append(bm, mat)

    def empty(self):
        return len(self.bm.faces) == 0

    def build(self, parent=None, uv="box", sharp_angle=50):
        me = bpy.data.meshes.new(self.name)
        uvl = self.bm.loops.layers.uv.new("UVMap")
        if uv == "box":
            for f in self.bm.faces:
                n = f.normal
                ax = max(range(3), key=lambda i: abs(n[i]))
                for loop in f.loops:
                    p = loop.vert.co
                    loop[uvl].uv = (p.y, p.z) if ax == 0 else (p.x, p.z) if ax == 1 else (p.x, p.y)
        elif callable(uv):
            for f in self.bm.faces:
                for loop in f.loops:
                    loop[uvl].uv = uv(loop.vert.co)
        self.bm.normal_update()
        self.bm.to_mesh(me)
        self.bm.free()
        for name in self.mats:
            me.materials.append(MATS[name])
        if sharp_angle:
            me.set_sharp_from_angle(angle=math.radians(sharp_angle))
        ob = bpy.data.objects.new(self.name, me)
        SCENE.collection.objects.link(ob)
        if parent is not None:
            ob.parent = parent
        return ob


def empty(name, loc=(0, 0, 0), parent=None):
    ob = bpy.data.objects.new(name, None)
    ob.empty_display_size = 0.2
    ob.location = loc
    SCENE.collection.objects.link(ob)
    if parent is not None:
        ob.parent = parent
    return ob


def recenter(ob, origin):
    """Move the object's origin to `origin` (Blender coords) without moving its geometry."""
    origin = Vector(origin)
    ob.data.transform(Matrix.Translation(-origin))
    ob.location = origin


# --- Shell -----------------------------------------------------------------------------------------

def build_floor():
    p = Part("floor")
    p.box((0, 0, -0.15), (W, L, 0), "concrete")
    return p.build(uv=lambda co: (co.x / W, co.y / L), sharp_angle=30)


def wall_openings(wall):
    return sorted([o for o in LAYOUT.get("openings", []) if o["wall"] == wall], key=lambda o: o["from"])


def build_walls():
    t = WALL_T
    specs = {
        # wall: (axis along, fixed coord, span from, span to)
        "front": ("x", -t / 2, -t, W + t),
        "back": ("x", L + t / 2, -t, W + t),
        "left": ("y", -t / 2, 0, L),
        "right": ("y", W + t / 2, 0, L),
    }
    out = {}
    for wall, (axis, c, s0, s1) in specs.items():
        p = Part(f"wall_{wall}")
        segs = []
        cursor = s0
        for o in wall_openings(wall):
            segs.append((cursor, o["from"], 0, H))
            segs.append((o["from"], o["to"], o["height"], H))
            cursor = o["to"]
        segs.append((cursor, s1, 0, H))
        for a, b, z0, z1 in segs:
            if b - a < 1e-3 or z1 - z0 < 1e-3:
                continue
            if axis == "x":
                p.box((a, c - t / 2, z0), (b, c + t / 2, z1), "wall", bevel=BEVEL)
            else:
                p.box((c - t / 2, a, z0), (c + t / 2, b, z1), "wall", bevel=BEVEL)
        # Steel frame around openings.
        for o in wall_openings(wall):
            f, tt, oh = o["from"], o["to"], o["height"]
            inner = c + (t / 2 + 0.03 if wall in ("front", "left") else -t / 2 - 0.03)
            if axis == "x":
                lo, hi = sorted((c, inner))
                p.box((f - 0.12, lo, 0), (f, hi, oh + 0.12), "wall_trim", bevel=0.01)
                p.box((tt, lo, 0), (tt + 0.12, hi, oh + 0.12), "wall_trim", bevel=0.01)
                p.box((f - 0.12, lo, oh), (tt + 0.12, hi, oh + 0.12), "wall_trim", bevel=0.01)
        # Steel columns at every truss line belong to their wall, so they fade with it.
        if wall in ("left", "right"):
            x0, x1 = (0, 0.18) if wall == "left" else (W - 0.18, W)
            wall_x = 0 if wall == "left" else W
            for y in np.arange(3, L - 0.5, 3):
                # Skip a column that would swallow a device mounted on this wall.
                if any(abs(d["position"][0] - wall_x) < 0.5 and abs(d["position"][2] - y) < 0.4 for d in DEVICES):
                    continue
                p.box((x0, y - 0.11, 0), (x1, y + 0.11, H), "steel", bevel=0.01)
        out[wall] = p.build()
    return out


def build_columns_and_roof():
    roof = empty("roof", (0, 0, 0))
    # Roof slab seen from outside.
    top = Part("roof_top")
    top.box((-WALL_T, -WALL_T, H), (W + WALL_T, L + WALL_T, H + 0.14), "roof_ext", bevel=BEVEL)
    top.build(parent=roof)

    # Corrugated ceiling sheet, ridges along the length, facing down.
    period, amp, step = 0.16, 0.022, 0.02
    xs = np.arange(0, W + 1e-6, step)
    verts, faces = [], []
    for y in (0.0, L):
        for x in xs:
            verts.append((float(x), y, H - 0.03 + amp * math.sin(2 * math.pi * x / period)))
    n = len(xs)
    for i in range(n - 1):
        faces.append((i, n + i, n + i + 1, i + 1))  # normals face down
    ceil = Part("roof_ceiling")
    ceil.mesh(verts, faces, "ceiling", smooth=True)
    ceil.build(parent=roof, sharp_angle=0)

    # Warren trusses every 3 m across the width, plus purlins.
    tr = Part("roof_trusses")
    depth, chord, web = 0.7, 0.09, 0.05
    zt, zb = H - 0.08, H - 0.08 - depth
    for y in np.arange(3, L - 0.5, 3):
        tr.box((0, y - chord / 2, zt - chord), (W, y + chord / 2, zt), "steel")
        tr.box((0, y - chord / 2, zb), (W, y + chord / 2, zb + chord), "steel")
        panels = int(round(W / 1.5))
        for i in range(panels):
            x0, x1 = W * i / panels, W * (i + 1) / panels
            a, b = ((x0, zb + chord), (x1, zt - chord)) if i % 2 == 0 else ((x0, zt - chord), (x1, zb + chord))
            ln = math.hypot(b[0] - a[0], b[1] - a[1])
            ang = math.atan2(b[1] - a[1], b[0] - a[0])
            bm = bmesh.new()
            bmesh.ops.create_cube(bm, size=1.0)
            m = (Matrix.Translation(((a[0] + b[0]) / 2, y, (a[1] + b[1]) / 2)) @ Matrix.Rotation(-ang, 4, "Y")
                 @ Matrix.Diagonal((ln, web, web, 1)))
            bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
            tr._append(bm, "steel")
    for x in np.arange(1.5, W, 2.0):
        tr.box((x - 0.04, 0, zt - 0.02), (x + 0.04, L, zt + 0.05), "steel")
    tr.build(parent=roof, sharp_angle=30)

    return roof


# --- Garage door -----------------------------------------------------------------------------------

def build_garage_door():
    door = next((o for o in LAYOUT.get("openings", []) if o["id"] == "garage_door"), None)
    if not door:
        return None
    f, t, oh = door["from"], door["to"], door["height"]
    width = t - f
    cx = (f + t) / 2
    grp = empty("garage_door", (cx, 0, 0))
    n = max(2, round(oh / 0.3))
    sh = oh / n
    yc = 0.07  # slats run just inside the wall face
    for i in range(n):
        p = Part(f"garage_slat_{i:02d}")
        z0 = i * sh
        # Slat: flat face with a shallow center rib and rounded edges.
        p.box((-width / 2 - 0.04, -0.02, z0 + 0.004), (width / 2 + 0.04, 0.02, z0 + sh - 0.004), "door_slat_dyn",
              bevel=0.012, segs=2)
        p.box((-width / 2 - 0.02, -0.028, z0 + sh * 0.45), (width / 2 + 0.02, -0.018, z0 + sh * 0.55),
              "door_slat_dyn", bevel=0.004, segs=1)
        if i == 0:
            p.box((-width / 2 - 0.04, -0.03, 0), (width / 2 + 0.04, 0.03, 0.05), "door_seal_dyn", bevel=0.01)
        ob = p.build(parent=grp, sharp_angle=35)
        ob.location = (0, yc, 0)
        recenter_local(ob, Vector((0, 0, z0 + sh / 2)))
    drum = Part("garage_drum")
    r = 0.26
    drum.cyl((0, 0, 0), r, width + 0.1, "x", "steel_dyn", segs=32, bevel=0.02)
    drum.cyl((0, 0, 0), 0.04, width + 0.5, "x", "steel_dyn", segs=12)
    dob = drum.build(parent=grp, sharp_angle=50)
    dob.location = (0, yc + r + 0.03, oh + r + 0.05)

    # Static guide rails and the drum brackets (baked).
    rails = Part("garage_rails")
    for sx in (-1, 1):
        x = sx * (width / 2 + 0.06)
        rails.box((x - 0.05, 0.0, 0), (x + 0.05, 0.14, oh + 0.1), "steel", bevel=0.01)
        rails.box((x - 0.03 + sx * 0.12, 0.0, oh - 0.05), (x + 0.03 + sx * 0.12, yc + r * 2 + 0.2, oh + 2 * r + 0.25),
                  "steel", bevel=0.01)
    rob = rails.build(parent=grp, sharp_angle=30)
    grp["slat_height"] = sh
    grp["slat_count"] = n
    grp["drum_radius"] = r
    grp["opening_height"] = oh
    return grp


def recenter_local(ob, origin):
    ob.data.transform(Matrix.Translation(-origin))
    ob.location = ob.location + origin


# --- Man cave and bathroom -------------------------------------------------------------------------

def rounded_rect_slab(p, x0, y0, x1, y1, z0, z1, r, mat, segs=6):
    """Slab with rounded corners in plan."""
    pts = []
    for cx, cy, a0 in ((x1 - r, y1 - r, 0), (x0 + r, y1 - r, 90), (x0 + r, y0 + r, 180), (x1 - r, y0 + r, 270)):
        for k in range(segs + 1):
            a = math.radians(a0 + 90 * k / segs)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    n = len(pts)
    verts = [(x, y, z0) for x, y in pts] + [(x, y, z1) for x, y in pts]
    faces = [tuple(range(n - 1, -1, -1)), tuple(range(n, 2 * n))]
    for i in range(n):
        j = (i + 1) % n
        faces.append((i, j, n + j, n + i))
    p.mesh(verts, faces, mat, smooth=False)


def build_couch(f, part):
    x0, z0, x1, z1 = f["rect"]  # layout x/z == Blender x/y
    open_side = f.get("open", "-x")
    depth, seat_h, base_h, back_h, back_t = 0.95, 0.44, 0.12, 0.82, 0.24
    # Transform so the couch is built as "open -x" and rotated into place.
    cxr, cyr = (x0 + x1) / 2, (z0 + z1) / 2
    rot = {"-x": 0, "+x": math.pi, "-z": -math.pi / 2, "+z": math.pi / 2}[open_side]
    if open_side in ("-z", "+z"):
        hw, hl = (z1 - z0) / 2, (x1 - x0) / 2
    else:
        hw, hl = (x1 - x0) / 2, (z1 - z0) / 2
    # Local frame: u along -x..+x (u1 = back of the U), v along the open side.
    u0, u1, v0, v1 = -hw, hw, -hl, hl
    pieces = []  # (mn, mx, mat, bevel)
    # Plinths.
    pieces.append(((u1 - depth + 0.04, v0 + 0.04, 0), (u1 - 0.04, v1 - 0.04, base_h), "couch_base", 0.01))
    for va, vb in ((v0, v0 + depth), (v1 - depth, v1)):
        pieces.append(((u0 + 0.04, va + 0.04, 0), (u1 - depth, vb - 0.04, base_h), "couch_base", 0.01))
    # Seat cushions on the base of the U.
    nb = max(2, round((v1 - v0 - 2 * depth) / 0.85))
    span = (v1 - v0 - 2 * depth) / nb
    for i in range(nb):
        a = v0 + depth + i * span
        pieces.append(((u1 - depth + 0.02, a + 0.01, base_h), (u1 - back_t, a + span - 0.01, seat_h), "velvet", 0.1))
    # Corner cushions.
    for va, vb in ((v0 + back_t, v0 + depth - 0.01), (v1 - depth + 0.01, v1 - back_t)):
        pieces.append(((u1 - depth + 0.02, va, base_h), (u1 - back_t, vb, seat_h), "velvet", 0.07))
    # Arm seats.
    na = max(1, round((u1 - depth - u0) / 0.85))
    aspan = (u1 - depth - u0) / na
    for i in range(na):
        a = u0 + i * aspan
        pieces.append(((a + 0.01, v0 + back_t, base_h), (a + aspan - 0.01, v0 + depth - 0.02, seat_h), "velvet", 0.07))
        pieces.append(((a + 0.01, v1 - depth + 0.02, base_h), (a + aspan - 0.01, v1 - back_t, seat_h), "velvet", 0.07))
    # Backrests: one long along the base, two along the arms.
    pieces.append(((u1 - back_t, v0 + 0.01, base_h), (u1 - 0.01, v1 - 0.01, back_h), "velvet", 0.09))
    pieces.append(((u0 + 0.01, v0 + 0.01, base_h), (u1 - back_t, v0 + back_t, back_h), "velvet", 0.09))
    pieces.append(((u0 + 0.01, v1 - back_t, base_h), (u1 - back_t, v1 - 0.01, back_h), "velvet", 0.09))
    m = Matrix.Translation((cxr, cyr, 0)) @ Matrix.Rotation(rot, 4, "Z")
    for mn, mx, mat, bev in pieces:
        bm = bmesh.new()
        mn, mx = Vector(mn), Vector(mx)
        size = mx - mn
        bmesh.ops.create_cube(bm, size=1.0)
        bmesh.ops.transform(bm, matrix=m @ Matrix.Translation((mn + mx) / 2) @ Matrix.Diagonal((*size, 1)),
                            verts=bm.verts)
        r = min(bev, min(size) * 0.45)
        bmesh.ops.bevel(bm, geom=list(bm.edges) + list(bm.verts), offset=r, offset_type="OFFSET", segments=4,
                        profile=0.5, affect="EDGES", clamp_overlap=True)
        part._append(bm, mat, smooth=True)


def build_man_cave(static):
    for z in LAYOUT.get("zones", []):
        if z.get("style") == "rug":
            x0, y0, x1, y1 = z["rect"]
            inset = 0.3
            rounded_rect_slab(static, x0 + inset, y0 + inset, x1 - inset, y1 - inset, 0.0, 0.03, 0.45, "rug", segs=10)

    for f in LAYOUT.get("furniture", []):
        t = f["type"]
        if t == "u_couch":
            build_couch(f, static)
        elif t == "tv_stand":
            cx, cy = f["center"]
            sx, sy = f["size"]
            hgt = f.get("height", 0.55)
            legs = 0.15
            static.box((cx - sx / 2, cy - sy / 2, legs), (cx + sx / 2, cy + sy / 2, hgt), "walnut", bevel=0.04, segs=4)
            # Fluted front facing +x.
            nfl = int(sy / 0.045)
            for i in range(nfl):
                y = cy - sy / 2 + 0.03 + i * (sy - 0.06) / max(1, nfl - 1)
                static.box((cx + sx / 2, y - 0.012, legs + 0.04), (cx + sx / 2 + 0.012, y + 0.012, hgt - 0.04),
                           "walnut", bevel=0.005, segs=1)
            for dx in (-1, 1):
                for dy in (-1, 1):
                    lx, ly = cx + dx * (sx / 2 - 0.06), cy + dy * (sy / 2 - 0.08)
                    static.box((lx - 0.018, ly - 0.018, 0), (lx + 0.018, ly + 0.018, legs), "black_metal")
            # Freestanding fluted media wall behind the stand.
            px = cx - sx / 2 - 0.2
            static.box((px - 0.1, cy - 1.6, 0), (px - 0.02, cy + 1.6, 2.5), "walnut_dark", bevel=0.03, segs=3)
            nsl = int(3.1 / 0.055)
            for i in range(nsl):
                y = cy - 1.55 + i * 3.1 / max(1, nsl - 1)
                static.box((px - 0.02, y - 0.02, 0.02), (px + 0.015, y + 0.02, 2.48), "walnut", bevel=0.006, segs=1)
        elif t == "table":
            cx, cy = f["center"]
            sx, sy = f["size"]
            hgt = f.get("height", 0.45)
            rounded_rect_slab(static, cx - sx / 2, cy - sy / 2, cx + sx / 2, cy + sy / 2, hgt - 0.05, hgt, 0.18, "stone")
            rounded_rect_slab(static, cx - sx / 2 + 0.12, cy - sy / 2 + 0.18, cx + sx / 2 - 0.12, cy + sy / 2 - 0.18,
                              0.0, hgt - 0.05, 0.1, "stone")
        elif t in ("tool_cabinet", "workbench_desk", "console"):
            pass  # built with the decor (one vertex-colored material, no extra draw call): build_decor
        elif t == "speaker":
            cx, cy = f["center"]
            hgt = f.get("height", 1.5)
            static.cyl((cx, cy, 0.01), 0.17, 0.02, "z", "black_metal", segs=32)
            static.cyl((cx, cy, (hgt - 0.42) / 2), 0.022, hgt - 0.42, "z", "black_metal", segs=12)
            static.box((cx - 0.13, cy - 0.15, hgt - 0.42), (cx + 0.13, cy + 0.15, hgt), "speaker_fabric", bevel=0.02,
                       segs=3)
            static.box((cx - 0.135, cy - 0.155, hgt - 0.42), (cx + 0.135, cy + 0.155, hgt - 0.4), "black_metal",
                       bevel=0.005, segs=1)



def shop_frame(f):
    """Local frame for a piece against a wall: u from the wall toward the room (0 at the back face), v along
    the wall (centered). Returns (to_world(u, v, z), depth, width) with the back face clipped to the wall."""
    cx, cy = f["center"]
    sx, sy = f["size"]
    along_z = sx <= sy
    if along_z:
        right = cx > W / 2
        wall_in = W - WALL_T / 2 if right else WALL_T / 2
        back = min(cx + sx / 2, wall_in - 0.01) if right else max(cx - sx / 2, wall_in + 0.01)
        depth = abs((cx - sx / 2 if right else cx + sx / 2) - back)
        sgn = -1 if right else 1

        def to_world(u, v, z):
            return (back + sgn * u, cy + v, z)
        return to_world, depth, sy
    far = cy > L / 2
    wall_in = L - WALL_T / 2 if far else WALL_T / 2
    back = min(cy + sy / 2, wall_in - 0.01) if far else max(cy - sy / 2, wall_in + 0.01)
    depth = abs((cy - sy / 2 if far else cy + sy / 2) - back)
    sgn = -1 if far else 1

    def to_world(u, v, z):
        return (cx + v, back + sgn * u, z)
    return to_world, depth, sx


def shop_box(p, tw, u0, v0, z0, u1, v1, z1, mat, color=None, bevel=0.0, segs=2):
    a, b = tw(u0, v0, z0), tw(u1, v1, z1)
    p.color = color
    p.box(tuple(min(a[i], b[i]) for i in range(3)), tuple(max(a[i], b[i]) for i in range(3)), mat, bevel=bevel, segs=segs)
    p.color = None


def shop_cyl(p, tw, u, v, z, r, depth, mat, color=None, segs=16, bevel=0.0, radius2=None):
    p.color = color
    p.cyl(tw(u, v, z), r, depth, "z", mat, segs=segs, bevel=bevel, radius2=radius2)
    p.color = None


WOOD, WOOD_DARK, WOOD_EDGE, BRASS, CHROME, RUBBER = "#a8754a", "#7d5233", "#c08a5a", "#c9a25e", "#c8ccd2", "#1c1d20"


def build_console_body(f, p):
    """The PS5 lying on the stand: white shells around a black core (static decor). Its light bar is the
    `ps5` device fixture, so it glows when the console is on."""
    cx, cy = f["center"]
    dd, ll = f["size"]
    hh = f.get("height", 0.1)
    z0 = STAND_TOP
    cz = hh * 0.34
    p.color = "#eceef2"
    p.box((cx - dd / 2, cy - ll / 2, z0 + 0.006), (cx + dd / 2, cy + ll / 2, z0 + cz), "decor", bevel=0.012, segs=3)
    p.box((cx - dd / 2 - 0.004, cy - ll / 2 - 0.012, z0 + hh - cz), (cx + dd / 2 + 0.004, cy + ll / 2 + 0.012, z0 + hh), "decor",
          bevel=0.014, segs=3)
    p.color = "#15161a"
    p.box((cx - dd / 2 + 0.012, cy - ll / 2 + 0.01, z0 + cz), (cx + dd / 2 - 0.012, cy + ll / 2 - 0.01, z0 + hh - cz), "decor",
          bevel=0.006, segs=1)
    for yy in (-ll / 3, ll / 3):
        p.box((cx - 0.04, cy + yy - 0.02, z0), (cx + 0.04, cy + yy + 0.02, z0 + 0.006), "decor")
    p.color = None


def build_shop_piece(f, p):
    """Tall warm-wood tool cabinets (drawers under a work ledge, doors above) and the heavy steel parts table
    used as a standing desk, with black storage drawers under the top edge to edge. Vertex colors on the
    shared decor material keep it to one extra draw call."""
    tw, d, w = shop_frame(f)
    h = f.get("height", 1.8)
    hw = w / 2
    if f["type"] == "tool_cabinet":
        plinth, ledge = 0.08, min(0.95, h * 0.53)
        upper_d = min(d, 0.38)
        # Plinth, lower carcass and its overhanging top (the work ledge).
        shop_box(p, tw, 0.0, -hw + 0.03, 0.0, d - 0.05, hw - 0.03, plinth, "decor", WOOD_DARK, bevel=0.006, segs=1)
        shop_box(p, tw, 0.0, -hw, plinth, d - 0.02, hw, ledge - 0.035, "decor", WOOD, bevel=0.01, segs=2)
        shop_box(p, tw, 0.0, -hw - 0.01, ledge - 0.035, d + 0.015, hw + 0.01, ledge, "decor", WOOD_EDGE, bevel=0.008, segs=2)
        # Three columns of drawers, deeper at the bottom, each with a small brass pull.
        rows = [0.3, 0.24, 0.2, 0.16]
        gap = 0.01
        z0, z1 = plinth + 0.015, ledge - 0.05
        heights = [r * (z1 - z0) / sum(rows) for r in rows]
        cols = 3
        cw = (w - 0.05) / cols
        for c in range(cols):
            v0 = -hw + 0.025 + c * cw
            zz = z0
            for dh in heights:
                shop_box(p, tw, d - 0.02, v0 + gap / 2, zz + gap / 2, d + 0.004, v0 + cw - gap / 2, zz + dh - gap / 2,
                         "decor", WOOD_EDGE, bevel=0.005, segs=1)
                vm = v0 + cw / 2
                hz = zz + dh * 0.62
                shop_box(p, tw, d + 0.004, vm - 0.05, hz - 0.006, d + 0.018, vm + 0.05, hz + 0.006, "decor", BRASS,
                         bevel=0.004, segs=1)
                zz += dh
        # Upper section: shallower, two doors with tall pulls, a crown on top.
        top = h - 0.04
        shop_box(p, tw, 0.0, -hw + 0.01, ledge, upper_d - 0.02, hw - 0.01, top, "decor", WOOD, bevel=0.01, segs=2)
        for k, (v0, v1) in enumerate(((-hw + 0.025, -0.006), (0.006, hw - 0.025))):
            shop_box(p, tw, upper_d - 0.02, v0, ledge + 0.05, upper_d + 0.004, v1, top - 0.03, "decor", WOOD_EDGE,
                     bevel=0.006, segs=1)
            # Recessed panel look: a slightly darker inset.
            shop_box(p, tw, upper_d + 0.004, v0 + 0.06, ledge + 0.12, upper_d + 0.008, v1 - 0.06, top - 0.1, "decor",
                     WOOD, bevel=0.004, segs=1)
            vx = v1 - 0.05 if k == 0 else v0 + 0.05
            shop_box(p, tw, upper_d + 0.004, vx - 0.008, ledge + 0.25, upper_d + 0.02, vx + 0.008, ledge + 0.45, "decor",
                     BRASS, bevel=0.005, segs=1)
        shop_box(p, tw, 0.0, -hw - 0.015, top, upper_d + 0.02, hw + 0.015, h, "decor", WOOD_DARK, bevel=0.01, segs=2)
        if f["id"].endswith("front"):
            # Parts organizer on the ledge: small colored bins and a parts tray (the parts bench, people.json).
            for i in range(7):
                col = ("#2f6db5", "#e0a12a", "#3c8f5a")[i % 3]
                v0 = -hw + 0.08 + i * 0.12
                shop_box(p, tw, upper_d + 0.02, v0, ledge, upper_d + 0.13, v0 + 0.1, ledge + 0.07, "decor", col,
                         bevel=0.008, segs=1)
            shop_box(p, tw, upper_d + 0.03, 0.35, ledge, d - 0.02, hw - 0.08, ledge + 0.025, "decor", "#8d939c",
                     bevel=0.006, segs=1)
            for k in range(5):
                shop_cyl(p, tw, upper_d + 0.08 + 0.03 * (k % 2), 0.42 + 0.06 * k, ledge + 0.035, 0.016, 0.02, "decor",
                         CHROME, segs=10)
        else:
            # A small toolbox and a drill on the ledge.
            shop_box(p, tw, upper_d + 0.0, -hw + 0.12, ledge, d - 0.02, -hw + 0.62, ledge + 0.18, "decor", "#20242b",
                     bevel=0.02, segs=2)
            shop_box(p, tw, upper_d + 0.06, -hw + 0.27, ledge + 0.18, upper_d + 0.12, -hw + 0.47, ledge + 0.22, "decor",
                     CHROME, bevel=0.008, segs=1)
            shop_box(p, tw, upper_d + 0.02, 0.25, ledge, upper_d + 0.16, 0.32, ledge + 0.17, "decor", "#e0a12a",
                     bevel=0.02, segs=2)
            shop_box(p, tw, upper_d + 0.02, 0.32, ledge + 0.11, upper_d + 0.16, 0.48, ledge + 0.17, "decor", "#2a2b2e",
                     bevel=0.02, segs=2)
        return
    # Workbench desk: thick steel top over black storage drawers edge to edge (no leg room: it's a standing desk).
    top_t = 0.05
    steel, black, black_edge = "#7b8088", "#18191c", "#232428"
    shop_box(p, tw, -0.01, -hw, h - top_t, d, hw, h, "decor", steel, bevel=0.008, segs=2)
    shop_box(p, tw, 0.0, -hw + 0.01, 0.0, d - 0.03, hw - 0.01, h - top_t, "decor", black, bevel=0.008, segs=2)
    cols = 3
    cw = (w - 0.04) / cols
    rows = [0.36, 0.26, 0.2, 0.18]
    z0, z1 = 0.09, h - top_t - 0.02
    heights = [r * (z1 - z0) / sum(rows) for r in rows]
    for c in range(cols):
        v0 = -hw + 0.02 + c * cw
        zz = z0
        for dh in heights:
            shop_box(p, tw, d - 0.03, v0 + 0.006, zz + 0.006, d - 0.008, v0 + cw - 0.006, zz + dh - 0.006, "decor",
                     black_edge, bevel=0.005, segs=1)
            hz = zz + dh - 0.035
            shop_box(p, tw, d - 0.008, v0 + 0.06, hz - 0.006, d + 0.008, v0 + cw - 0.06, hz + 0.006, "decor", CHROME,
                     bevel=0.003, segs=1)
            zz += dh
    # Monitor facing the room.
    shop_box(p, tw, 0.06, -0.12, h, 0.22, 0.12, h + 0.015, "decor", RUBBER, bevel=0.006, segs=1)
    shop_box(p, tw, 0.11, -0.025, h, 0.14, 0.025, h + 0.2, "decor", RUBBER)
    shop_box(p, tw, 0.14, -0.31, h + 0.12, 0.165, 0.31, h + 0.48, "decor", RUBBER, bevel=0.008, segs=1)
    shop_box(p, tw, 0.165, -0.295, h + 0.135, 0.167, 0.295, h + 0.465, "decor", "#2b3a52")
    shop_box(p, tw, d - 0.32, -0.22, h, d - 0.17, 0.22, h + 0.018, "decor", "#2a2b2e", bevel=0.006, segs=1)
    shop_box(p, tw, d - 0.28, 0.32, h, d - 0.2, 0.37, h + 0.02, "decor", "#2a2b2e", bevel=0.01, segs=1)
    shop_cyl(p, tw, d - 0.25, -0.55, h + 0.05, 0.042, 0.1, "decor", "#e9dcc4", segs=20, bevel=0.006)
    # Shop rag.
    shop_box(p, tw, 0.25, 0.55, h, 0.45, 0.8, h + 0.015, "decor", "#c0392b", bevel=0.007, segs=2)

CUSHION = {"mustard": "#d9a03a", "sage": "#8aa483", "cream": "#ece1cc", "rust": "#c4673f", "blush": "#e3a99a"}


def couch_frame():
    f = next((f for f in LAYOUT.get("furniture", []) if f["type"] == "u_couch"), None)
    return f["rect"] if f else None


def build_plant(p, x, y, z, scale=1.0, kind="leafy"):
    """Potted plant: rounded terracotta pot, soil, and leaves (big leafy, snake or small)."""
    pot_r, pot_h = 0.2 * scale, 0.38 * scale
    p.color = "#b9673f"
    p.cyl((x, y, z + pot_h / 2), pot_r, pot_h, "z", "plant", segs=28, bevel=0.02 * scale, radius2=pot_r * 1.18)
    p.color = "#3a2a1f"
    p.cyl((x, y, z + pot_h - 0.015 * scale), pot_r * 1.08, 0.02, "z", "plant", segs=28)
    rng = np.random.default_rng(int(x * 100 + y * 10))
    top = z + pot_h
    if kind == "snake":
        for i in range(9):
            a = i * 2.4
            r = 0.05 * scale * (1 + i % 3)
            h = (0.55 + 0.35 * rng.random()) * scale
            lean = Matrix.Rotation(0.12 * math.cos(a), 4, "X") @ Matrix.Rotation(0.12 * math.sin(a), 4, "Y")
            p.color = ["#4f7a3f", "#6b8f45", "#3f6b3a"][i % 3]
            p.blob((x + r * math.cos(a), y + r * math.sin(a), top + h / 2), (0.07 * scale, 0.025 * scale, h), "plant",
                   rot=Matrix.Rotation(a, 4, "Z") @ lean, segs=10, rings=8)
        return
    n = 16 if kind == "leafy" else 9
    for i in range(n):
        a = i * 2.39996
        up = 0.25 + 0.75 * ((i * 7) % n) / n
        reach = (0.18 + 0.3 * (1 - up)) * scale
        h = top + (0.25 + 0.9 * up) * scale * (1.0 if kind == "leafy" else 0.45)
        cx, cy = x + reach * math.cos(a), y + reach * math.sin(a)
        # Stem from the pot to the leaf.
        p.color = "#4a6a35"
        mid = Vector(((x + cx) / 2, (y + cy) / 2, (top + h) / 2))
        d = Vector((cx - x, cy - y, h - top))
        rot = Vector((0, 0, 1)).rotation_difference(d.normalized()).to_matrix().to_4x4()
        p.cyl(mid, 0.008 * scale, d.length, rot, "plant", segs=5, cap=False)
        p.color = ["#4e8a46", "#62a052", "#3f7a3d", "#74ac5a"][i % 4]
        leaf = (0.2 * scale, 0.11 * scale, 0.025 * scale) if kind == "leafy" else (0.1 * scale, 0.06 * scale, 0.02 * scale)
        tilt = Matrix.Rotation(-0.5 + 0.6 * up, 4, "Y")
        p.blob((cx, cy, h), leaf, "plant", rot=Matrix.Rotation(a, 4, "Z") @ tilt, segs=12, rings=6)


def string_lights(glow, wire, a, b, sag=0.35, spacing=0.28):
    """Catenary-ish string of warm bulbs between two points (Blender coords)."""
    a, b = Vector(a), Vector(b)
    n = max(2, int((b - a).length / spacing))
    pts = []
    for i in range(n + 1):
        t = i / n
        q = a.lerp(b, t)
        q.z -= sag * 4 * t * (1 - t)
        pts.append(q)
    wire.color = "#2a2420"
    for i in range(n):
        d = pts[i + 1] - pts[i]
        rot = Vector((0, 0, 1)).rotation_difference(d.normalized()).to_matrix().to_4x4()
        wire.cyl((pts[i] + pts[i + 1]) / 2, 0.004, d.length, rot, "decor", segs=4, cap=False)
    for q in pts[1:-1]:
        glow.blob(q - Vector((0, 0, 0.045)), (0.045, 0.045, 0.06), "warm_glow", segs=10, rings=6)
        wire.color = "#2a2420"
        wire.cyl(q - Vector((0, 0, 0.012)), 0.01, 0.025, "z", "decor", segs=8)


def build_decor():
    """Warm, lived-in props for the man cave: cushions, a throw, plants, string lights, a lamp, books."""
    deco = Part("static_decor")
    glow = Part("decor_glow")
    # Shop pieces and the PS5 body share the decor material (vertex colors).
    for f in LAYOUT.get("furniture", []):
        if f["type"] in ("tool_cabinet", "workbench_desk"):
            build_shop_piece(f, deco)
        elif f["type"] == "console":
            build_console_body(f, deco)
    rect = couch_frame()
    zone = next((z for z in LAYOUT.get("zones", []) if z["id"] == "man_cave"), None)
    if not rect or not zone:
        return
    x0, y0, x1, y1 = rect
    depth, seat_h, back_t = 0.95, 0.44, 0.24
    # Cushions along the base of the U (against the backrest at x1).
    bx = x1 - back_t - 0.1
    for y, col, w in ((y0 + depth + 0.2, "mustard", 0.46), (y0 + depth + 0.62, "cream", 0.42),
                      (y1 - depth - 0.6, "sage", 0.42), (y1 - depth - 0.18, "rust", 0.46)):
        deco.color = CUSHION[col]
        deco.pillow((bx, y, seat_h + w / 2 - 0.02), (w, 0.15, w), "soft_fabric", yaw=math.pi / 2 + 0.08 * math.sin(y * 7),
                    tilt=-0.28)
    # Corner cushions and one on each arm, leaning on the arm backrests.
    for y, col, yaw in ((y0 + back_t + 0.1, "blush", 0.15), (y1 - back_t - 0.1, "mustard", -0.15)):
        deco.color = CUSHION[col]
        deco.pillow((x1 - depth / 2 - 0.05, y, seat_h + 0.2), (0.44, 0.15, 0.44), "soft_fabric", yaw=yaw,
                    tilt=-0.3 if y < (y0 + y1) / 2 else 0.3)
    deco.color = CUSHION["sage"]
    deco.pillow((x0 + 0.55, y0 + back_t + 0.1, seat_h + 0.19), (0.42, 0.14, 0.42), "soft_fabric", yaw=-0.1, tilt=-0.3)
    # Knit throw draped over the open end of the back arm.
    deco.color = "#e9dcc4"
    ty0, ty1 = y1 - depth + 0.08, y1 - back_t - 0.05
    deco.box((x0 + 0.02, ty0, seat_h - 0.005), (x0 + 0.75, ty1, seat_h + 0.035), "soft_fabric", bevel=0.018, segs=3)
    deco.box((x0 - 0.035, ty0, 0.16), (x0 + 0.02, ty1, seat_h + 0.03), "soft_fabric", bevel=0.017, segs=3)
    for k in range(4):  # knit ridges
        yy = ty0 + 0.08 + k * (ty1 - ty0 - 0.16) / 3
        deco.cyl((x0 + 0.38, yy, seat_h + 0.04), 0.012, 0.7, "x", "soft_fabric", segs=8)
    # Round knit pouf by the coffee table.
    zx0, zy0, zx1, zy1 = zone["rect"]
    deco.color = CUSHION["mustard"]
    px, py = zx0 + 1.3, zy0 + 1.0
    deco.cyl((px, py, 0.17), 0.28, 0.3, "z", "soft_fabric", segs=36, bevel=0.1, bsegs=4)
    # Side table with a warm lamp, at the open end of the back arm.
    sx, sy = x0 - 0.45, y1 - 0.4
    deco.color = "#b98a5c"
    deco.cyl((sx, sy, 0.49), 0.24, 0.04, "z", "decor", segs=40, bevel=0.012)
    deco.cyl((sx, sy, 0.245), 0.03, 0.47, "z", "decor", segs=12)
    deco.cyl((sx, sy, 0.015), 0.16, 0.03, "z", "decor", segs=32, bevel=0.01)
    deco.color = "#efe6d6"
    deco.cyl((sx + 0.05, sy, 0.6), 0.07, 0.18, "z", "decor", segs=24, bevel=0.03, radius2=0.05)
    glow.color = None
    glow.cyl((sx + 0.05, sy, 0.8), 0.15, 0.2, "z", "warm_glow", segs=32, radius2=0.11, cap=False)
    # Books and a mug on the coffee table.
    table = next((f for f in LAYOUT.get("furniture", []) if f["type"] == "table"), None)
    if table:
        tx, ty = table["center"]
        th = table.get("height", 0.45)
        for i, (col, w, d) in enumerate((("#2f4a6b", 0.26, 0.2), ("#c8a25a", 0.24, 0.18), ("#8b3f35", 0.22, 0.16))):
            deco.color = col
            deco.box((tx - w / 2, ty - 0.35 - d / 2, th + i * 0.032), (tx + w / 2, ty - 0.35 + d / 2, th + (i + 1) * 0.032 - 0.002),
                     "decor", bevel=0.006, segs=2)
        deco.color = "#f1ebe2"
        deco.cyl((tx + 0.05, ty + 0.3, th + 0.05), 0.045, 0.1, "z", "decor", segs=24, bevel=0.008)
    # Framed print above the couch, hung on the right wall (it fades with the wall).
    art = Part("wall_right_art")
    wx = W - WALL_T / 2 - 0.02
    art.color = "#c9a477"
    art.box((wx - 0.03, 1.75, 1.25), (wx, 3.05, 2.05), "decor", bevel=0.012)
    for i, col in enumerate(("#e7d7bd", "#d58b5b", "#7f9c84", "#e3b65a")):
        art.color = col
        yy0 = 1.82 + i * 0.29
        art.box((wx - 0.04, yy0, 1.32), (wx - 0.03, yy0 + 0.26, 1.98), "decor")
    wall = bpy.data.objects.get("wall_right")
    aob = art.build(sharp_angle=35)
    if wall is not None:
        aob.parent = wall
        aob.matrix_parent_inverse = wall.matrix_world.inverted()
    # Plants: a big leafy one by the media wall, a snake plant in the back corner, a small one on the stand.
    build_plant(deco, zx0 + 0.45, zy0 + 0.45, 0.0, 1.25, "leafy")
    build_plant(deco, zx1 - 0.35, zy1 - 0.35, 0.0, 1.0, "snake")
    stand = next((f for f in LAYOUT.get("furniture", []) if f["type"] == "tv_stand"), None)
    if stand:
        cx, cy = stand["center"]
        build_plant(deco, cx, cy - stand["size"][1] / 2 + 0.16, stand.get("height", 0.55), 0.38, "small")
    # String lights: two warm strands across the man cave from the media wall to the side wall.
    mx = zx0 + 0.15
    for yy in (zy0 + 0.9, zy1 - 0.9):
        string_lights(glow, deco, (mx, yy, 2.45), (W - WALL_T / 2, yy + 0.25, 2.75), sag=0.4)
    # Warm cove glow under the couch plinth.
    glow.box((x1 - depth + 0.08, y0 + 0.1, 0.01), (x1 - 0.1, y0 + 0.12, 0.03), "warm_glow")
    deco.build(sharp_angle=35)
    glow.build(sharp_angle=35)


def build_rooms(static):
    for z in LAYOUT.get("zones", []):
        if z.get("style") != "room":
            continue
        x0, y0, x1, y1 = z["rect"]
        h = z.get("wallHeight", 2.6)
        t = 0.12
        p = Part(z["id"])
        sides = []
        if x1 < W:
            sides.append(("x", x1 - t / 2, y0, y1))
        if x0 > 0:
            sides.append(("x", x0 + t / 2, y0, y1))
        if y0 > 0:
            sides.append(("y", y0 + t / 2, x0, x1))
        if y1 < L:
            sides.append(("y", y1 - t / 2, x0, x1))
        # Door on the warehouse side: the first interior wall facing the parking, near its inner end.
        door_side = next((s for s in sides if s[0] == "y"), sides[0] if sides else None)
        for s in sides:
            axis, c, a, b = s
            if s is door_side:
                dw, dh = 0.9, 2.1
                d1 = b - 0.3 if axis == "y" and b < W else a + 0.3 + dw
                d0 = d1 - dw
                segs = [(a, d0, 0, h), (d0, d1, dh, h), (d1, b, 0, h)]
                if axis == "y":
                    p.box((d0 + 0.01, c - 0.03, 0.01), (d1 - 0.01, c + 0.03, dh - 0.01), "bath_door", bevel=0.01)
                    hy = c - 0.05
                    p.box((d0 + 0.08, hy - 0.04, 1.0), (d0 + 0.2, hy, 1.03), "black_metal", bevel=0.008)
                    p.box((d0 - 0.04, c - t / 2 - 0.01, 0), (d0, c + t / 2 + 0.01, dh + 0.04), "wall_trim")
                    p.box((d1, c - t / 2 - 0.01, 0), (d1 + 0.04, c + t / 2 + 0.01, dh + 0.04), "wall_trim")
                    p.box((d0 - 0.04, c - t / 2 - 0.01, dh), (d1 + 0.04, c + t / 2 + 0.01, dh + 0.04), "wall_trim")
            else:
                segs = [(a, b, 0, h)]
            for sa, sb, z0, z1 in segs:
                if sb - sa < 1e-3:
                    continue
                if axis == "x":
                    p.box((c - t / 2, sa, z0), (c + t / 2, sb, z1), "bath_wall", bevel=0.015)
                else:
                    p.box((sa, c - t / 2, z0), (sb, c + t / 2, z1), "bath_wall", bevel=0.015)
        p.box((x0, y0, h), (x1, y1, h + 0.08), "bath_wall", bevel=0.015)
        p.build(sharp_angle=30)


# --- Device fixtures and anchors -------------------------------------------------------------------

def nearest_wall(pos):
    x, y = pos[0], pos[2]
    d = {"left": x, "right": W - x, "front": y, "back": L - y}
    w = min(d, key=d.get)
    return w, d[w]


STAND_TOP = next((f.get("height", 0.55) for f in LAYOUT.get("furniture", []) if f["type"] == "tv_stand"), 0.55)
WALL_NORMAL = {"left": (1, 0), "right": (-1, 0), "front": (0, 1), "back": (0, -1)}


def fixture_frame(normal_xy):
    """Rotation so that local -Y (the fixture's 'front') points along normal_xy in Blender XY."""
    ang = math.atan2(normal_xy[1], normal_xy[0]) + math.pi / 2
    return Matrix.Rotation(ang, 4, "Z")


def build_fixture(d, parent):
    kind = d["kind"]
    pos = lv(d["position"])
    p = Part(f"fixture_{d['id']}")
    wall, dist = nearest_wall(d["position"])
    on_wall = dist < 0.45
    facing = d.get("facing")
    normal = tuple(facing) if facing else WALL_NORMAL[wall]
    # Build in local space: origin = device position, local -Y = front.
    if kind in ("light", "switch"):
        ceil_gap = H - 0.03 - d["position"][1]  # local z of the ceiling sheet

        def rod(x, y, z0):
            if ceil_gap > z0:
                p.cyl((x, y, (z0 + ceil_gap) / 2), 0.006, ceil_gap - z0, "z", "fixture_body_dyn", segs=6)
        if on_wall and ceil_gap > 0.6:
            p.cyl((0, 0.05, 0), 0.07, 0.3, "z", "fixture_body_dyn", segs=24, bevel=0.01)
            p.cyl((0, 0.05, 0.16), 0.064, 0.01, "z", "fixture_lens", segs=24)
            p.cyl((0, 0.05, -0.16), 0.064, 0.01, "z", "fixture_lens", segs=24)
            p.box((-0.04, 0.1, -0.06), (0.04, 0.13, 0.06), "fixture_body_dyn")
        elif d.get("zone") == "man_cave":
            # Drum pendant.
            p.cyl((0, 0, 0.06), 0.3, 0.2, "z", "brass_dyn", segs=48, bevel=0.015, cap=False)
            p.cyl((0, 0, 0.16), 0.3, 0.01, "z", "brass_dyn", segs=48)
            p.cyl((0, 0, -0.03), 0.285, 0.008, "z", "fixture_lens", segs=48)
            rod(0, 0, 0.16)
            p.cyl((0, 0, ceil_gap - 0.015), 0.06, 0.03, "z", "brass_dyn", segs=24)
        else:
            # Linear high bay on short rods.
            p.box((-0.11, -0.7, 0.0), (0.11, 0.7, 0.07), "fixture_body_dyn", bevel=0.012)
            p.box((-0.09, -0.67, -0.008), (0.09, 0.67, 0.002), "fixture_lens", bevel=0.004, segs=1)
            for y in (-0.5, 0.5):
                rod(0, y, 0.07)
        rot = Matrix.Identity(4)
    elif kind == "light_strip":
        ln = d.get("length", 1.5)
        along_x = d.get("axis", "z") == "x"
        hx, hy = (ln / 2, 0.012) if along_x else (0.012, ln / 2)
        p.box((-hx - 0.01, -hy - 0.01, -0.012), (hx + 0.01, hy + 0.01, 0.0), "led_channel_dyn", bevel=0.002, segs=1)
        diff = Part("led_tv_stand" if d["id"] == "tv_stand_strip" else f"led_{d['id']}")
        diff.box((-hx, -hy, -0.018), (hx, hy, -0.010), "led_strip", bevel=0.002, segs=1)
        rot = Matrix.Identity(4)
        fob = p.build(sharp_angle=40)
        fob.parent = parent
        fob.location = pos
        # UV u runs 0..1 along the strip for the moving patterns.
        dob = diff.build(parent=fob, uv=(lambda co: ((co.x + hx) / (2 * hx), 0.5)) if along_x else
                         (lambda co: ((co.y + hy) / (2 * hy), 0.5)), sharp_angle=40)
        return fob
    elif kind == "tv":
        w, h = 1.45, 0.83
        p.box((-0.022, -w / 2, -h / 2), (0.022, w / 2, h / 2), "tv_body_dyn", bevel=0.006, segs=2)
        foot = STAND_TOP - d["position"][1]  # stand top in TV local z
        if foot < -h / 2:
            p.box((-0.015, -0.05, foot), (0.015, 0.05, -h / 2 + 0.05), "tv_body_dyn")
            p.box((-0.12, -0.17, foot), (0.12, 0.17, foot + 0.012), "tv_body_dyn", bevel=0.004, segs=1)
        scr = Part("tv_screen")
        scr.box((0.0225, -w / 2 + 0.008, -h / 2 + 0.008), (0.024, w / 2 - 0.008, h / 2 - 0.008), "tv_screen")
        facing = d.get("facing", [1, 0])
        rot = Matrix.Rotation(math.atan2(facing[1], facing[0]), 4, "Z")
        fob = p.build(sharp_angle=40)
        fob.parent = parent
        fob.matrix_world = Matrix.Translation(pos) @ rot
        scr.build(parent=fob, uv=lambda co: ((co.y + w / 2) / w, (co.z + h / 2) / h), sharp_angle=0)
        return fob
    elif kind == "soundbar":
        p.box((-0.05, -0.45, STAND_TOP - d["position"][1]), (0.05, 0.45, STAND_TOP - d["position"][1] + 0.07),
              "soundbar_dyn", bevel=0.02, segs=3)
        p.box((0.045, -0.02, STAND_TOP - d["position"][1] + 0.03), (0.052, 0.02, STAND_TOP - d["position"][1] + 0.036),
              "status_led")
        facing = d.get("facing", [1, 0])
        rot = Matrix.Rotation(math.atan2(facing[1], facing[0]), 4, "Z")
    elif kind == "thermostat":
        p.cyl((0, 0, 0), 0.05, 0.03, "y", "fixture_white_dyn", segs=40, bevel=0.006)
        p.cyl((0, -0.016, 0), 0.036, 0.004, "y", "thermostat_display", segs=40)
        rot = fixture_frame(normal)
    elif kind == "camera":
        p.box((-0.04, -0.01, -0.05), (0.04, 0.02, 0.05), "fixture_white_dyn", bevel=0.01)
        p.cyl((0, -0.1, -0.03), 0.045, 0.2, "y", "fixture_white_dyn", segs=24, bevel=0.012)
        p.cyl((0, -0.2, -0.03), 0.03, 0.01, "y", "camera_lens_dyn", segs=24)
        p.cyl((0, -0.2, -0.03), 0.04, 0.006, "y", "status_led", segs=24, radius2=0.034)
        rot = fixture_frame(normal)
    elif kind in ("air_quality", "motion_sensor", "contact_sensor"):
        if kind == "motion_sensor":
            p.cyl((0, -0.01, 0), 0.05, 0.03, "y", "fixture_white_dyn", segs=32, bevel=0.01)
            p.cyl((0, -0.03, 0), 0.035, 0.03, "y", "fixture_white_dyn", segs=32, radius2=0.01)
        else:
            p.box((-0.065, -0.02, -0.065), (0.065, 0.02, 0.065), "fixture_white_dyn", bevel=0.02, segs=3)
        p.cyl((0.03, -0.024, -0.03), 0.006, 0.004, "y", "status_led", segs=12)
        rot = fixture_frame(normal if on_wall else (0, -1))
    elif kind == "game_console":
        # The light bar along the front edge of the console (lying flat on the stand).
        f = next((f for f in LAYOUT.get("furniture", []) if f["type"] == "console"), None)
        dd, ll = (f["size"] if f else (0.2, 0.3))
        hh = f.get("height", 0.1) if f else 0.1
        z0 = STAND_TOP - d["position"][1]
        cz = hh * 0.34
        # Only the light bar is the fixture (the body is static decor, build_console_body): one draw call.
        for zz in (z0 + cz + 0.002, z0 + hh - cz - 0.004):
            p.box((dd / 2 - 0.012, -ll / 2 + 0.012, zz), (dd / 2 - 0.004, ll / 2 - 0.012, zz + 0.0025), "status_led")
        facing = d.get("facing", [1, 0])
        rot = Matrix.Rotation(math.atan2(facing[1], facing[0]), 4, "Z")
    elif kind == "temp_sensor":
        p.box((-0.03, -0.03, -0.035), (0.03, 0.03, 0.035), "fixture_white_dyn", bevel=0.01, segs=2)
        p.box((-0.022, -0.031, -0.01), (0.022, -0.029, 0.02), "thermostat_display")
        rot = Matrix.Rotation(math.pi / 2, 4, "Z")
    else:
        return None
    fob = p.build(sharp_angle=40)
    fob.parent = parent
    fob.matrix_world = Matrix.Translation(pos) @ rot
    return fob


def build_devices():
    fixtures = empty("fixtures")
    anchors = empty("anchors")
    for d in DEVICES:
        build_fixture(d, fixtures)
        empty(f"anchor_{d['id']}", lv(d["position"]), anchors)


# --- Placeholder cars ------------------------------------------------------------------------------

CAR_VARIANTS = {
    # length, width, height, clearance, sill, belt (rear, mid, hood), cabin (t0, t1, rear window, windshield), wheel r
    "sedan": dict(L=4.9, Wd=1.95, Hg=1.42, zc=0.17, belt=(0.92, 0.88, 0.76), cab=(0.2, 0.74, 0.12, 0.2), r=0.34),
    "suv": dict(L=4.9, Wd=1.98, Hg=1.76, zc=0.22, belt=(1.06, 1.04, 0.98), cab=(0.06, 0.74, 0.06, 0.16), r=0.39),
    "coupe": dict(L=4.9, Wd=2.0, Hg=1.16, zc=0.13, belt=(0.86, 0.76, 0.62), cab=(0.26, 0.7, 0.2, 0.22), r=0.36),
}


def smoothstep(a, b, x):
    t = min(1.0, max(0.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def car_profile(v, t):
    """Cross-section parameters at t (0 rear .. 1 front)."""
    Lc, Wd, Hg, zc = v["L"], v["Wd"], v["Hg"], v["zc"]
    br, bm, bh = v["belt"]
    c0, c1, rw, ws = v["cab"]
    e = abs(2 * t - 1)
    w = Wd / 2 * (1 - 0.22 * e ** 6)
    zb = zc + 0.1 * smoothstep(0.82, 1.0, e)
    # Belt / hood / deck line.
    if t < 0.5:
        zt = br + (bm - br) * smoothstep(0.0, 0.5, t)
    else:
        zt = bm + (bh - bm) * smoothstep(0.55, 0.85, t)
    zt -= 0.2 * smoothstep(0.86, 1.0, e) * (zt - zb) / max(0.4, zt - zb)
    p = smoothstep(c0, c0 + rw, t) * (1 - smoothstep(c1 - ws, c1, t))
    zr = zt + (Hg - zt) * p
    wr = w * 0.8
    return w, zb, zt, zr, wr, p


def car_ring(v, t):
    w, zb, zt, zr, wr, p = car_profile(v, t)
    lerp = lambda a, b, k: a + (b - a) * k
    right = [
        (0.0, zb),
        (w * 0.82, zb),
        (w, zb + 0.12),
        (w, (zb + zt) / 2 + 0.04),
        (w * 0.98, zt - 0.06),
        (w * 0.9, zt),
        (lerp(w * 0.72, wr, p), zt + (zr - zt) * 0.12 + 0.01),
        (lerp(w * 0.55, wr * 0.82, p), zr - (zr - zt) * 0.12),
        (lerp(w * 0.35, wr * 0.55, p), zr),
        (0.0, zr + 0.015 + 0.02 * p),
    ]
    left = [(-x, z) for x, z in reversed(right[1:-1])]
    return right + left


def build_car(name, v, parent):
    Lc = v["L"]
    ts = [0.0, 0.012, 0.035, 0.07, 0.11] + list(np.linspace(0.16, 0.84, 18)) + [0.89, 0.93, 0.965, 0.988, 1.0]
    rings = []
    for t in ts:
        ring = car_ring(v, t)
        y = -(t - 0.5) * Lc  # nose (t = 1) toward Blender -Y, i.e. glTF +Z
        if t in (0.0, 1.0):
            cxz = (0.0, sum(z for _, z in ring) / len(ring))
            ring = [(cxz[0] + (x - cxz[0]) * 0.55, cxz[1] + (z - cxz[1]) * 0.6) for x, z in ring]
        rings.append([(x, y, z) for x, z in ring])
    n = len(rings[0])
    verts = [p for r in rings for p in r]
    # Materials are assigned on the coarse cage, so after subdivision their borders are clean curves.
    # Ring segments (right side, mirrored on the left): 0-1 underbody, 2 sill, 3 upper side,
    # 4 shoulder, 5 beltline, 6 side window, 7 roof edge, 8 roof. Left: 9..17 in reverse.
    names = ["paint", "glass", "trim", "headlight", "taillight"]
    PAINT, GLASS, TRIM, HEAD, TAIL = range(5)
    mirror = lambda j: n - 1 - j  # segment index on the other side
    faces, mats = [], []
    for i in range(len(rings) - 1):
        tm = (ts[i] + ts[i + 1]) / 2
        p = car_profile(v, tm)[5]
        for j in range(n):
            a, b = i * n + j, i * n + (j + 1) % n
            c, d = (i + 1) * n + (j + 1) % n, (i + 1) * n + j
            faces.append((a, d, c, b))
            side = min(j, mirror(j))
            m = PAINT
            if side in (0, 1, 2):
                m = TRIM
            elif side >= 6 and p > 0.12:
                m = GLASS
            elif side in (3, 4) and ts[i] >= 0.93:
                m = HEAD
            elif side in (3, 4) and ts[i + 1] <= 0.07:
                m = TAIL
            mats.append(m)
    faces.append(tuple(range(n)))
    last = (len(rings) - 1) * n
    faces.append(tuple(range(last + n - 1, last - 1, -1)))
    mats += [PAINT, PAINT]
    me = bpy.data.meshes.new(name + "_tmp")
    me.from_pydata(verts, [], faces)
    for nm in names:
        me.materials.append(MATS[nm])
    for poly, m in zip(me.polygons, mats):
        poly.material_index = m
        poly.use_smooth = True
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    me.update()
    tmp = bpy.data.objects.new(name + "_tmp", me)
    SCENE.collection.objects.link(tmp)
    mod = tmp.modifiers.new("sub", "SUBSURF")
    mod.levels = 2
    mod.render_levels = 2
    dg = bpy.context.evaluated_depsgraph_get()
    body_me = bpy.data.meshes.new_from_object(tmp.evaluated_get(dg))
    bpy.data.objects.remove(tmp)
    bpy.data.meshes.remove(me)
    for poly in body_me.polygons:
        poly.use_smooth = True
    r = v["r"]
    axles = [-(0.83 - 0.5) * Lc, -(0.19 - 0.5) * Lc]  # front axle toward -Y, rear
    wheels = Part(f"{name}_wheels")
    tw = 0.25
    for ay in axles:
        for sx in (-1, 1):
            x = sx * (v["Wd"] / 2 - tw / 2 + 0.015)
            wheels.cyl((x, ay, r), r, tw, "x", "trim", segs=28, bevel=0.06, bsegs=3)
            wheels.cyl((x + sx * (tw / 2 - 0.01), ay, r), r * 0.66, 0.03, "x", "rim", segs=28, bevel=0.008)
            wheels.cyl((x + sx * (tw / 2 + 0.006), ay, r), r * 0.14, 0.012, "x", "trim", segs=16)
    # One mesh per car: body and wheels share materials, so the car costs one draw per material.
    bm = bmesh.new()
    bm.from_mesh(body_me)
    for nm in wheels.mats:
        if nm not in names:
            names.append(nm)
            body_me.materials.append(MATS[nm])
    remap = [names.index(m) for m in wheels.mats]
    vmap = {}
    for v in wheels.bm.verts:
        vmap[v] = bm.verts.new(v.co)
    for f in wheels.bm.faces:
        nf = bm.faces.new([vmap[v] for v in f.verts])
        nf.material_index = remap[f.material_index]
        nf.smooth = f.smooth
    wheels.bm.free()
    bm.to_mesh(body_me)
    bm.free()
    body_me.set_sharp_from_angle(angle=math.radians(50))
    body = bpy.data.objects.new(f"{name}_body", body_me)
    SCENE.collection.objects.link(body)
    body.parent = parent


def build_placeholders():
    grp = empty("placeholders")
    for variant, v in CAR_VARIANTS.items():
        root = empty(f"placeholder_{variant}", (0, 0, 0), grp)
        root["length"] = v["L"]
        root["width"] = v["Wd"]
        build_car(f"placeholder_{variant}", v, root)
    return grp


# --- Bake ------------------------------------------------------------------------------------------

def static_objects():
    out = []
    for ob in SCENE.objects:
        if ob.type != "MESH" or ob.name == "roof_top":
            continue
        names = {m.name for m in ob.data.materials}
        if names and names <= STATIC_MATS:
            out.append(ob)
        elif names & STATIC_MATS:
            raise RuntimeError(f"{ob.name} mixes static and dynamic materials: {names}")
    return out


UV_WEIGHT = {"floor": 1.0, "roof_ceiling": 0.2, "roof_trusses": 0.3, "garage_rails": 0.4,
             "wall_front": 0.3, "wall_back": 0.3, "wall_left": 0.3, "wall_right": 0.3, "static_man_cave": 1.6,
             "static_decor": 1.2, "wall_right_art": 0.3}


def setup_cycles():
    SCENE.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    try:
        prefs.compute_device_type = "METAL"
        prefs.get_devices()
        for d in prefs.devices:
            d.use = d.type != "CPU"
        SCENE.cycles.device = "GPU"
    except Exception as e:  # noqa: BLE001
        log(f"GPU unavailable, baking on CPU ({e})")
    SCENE.cycles.use_denoising = False


def masked_blur(img, mask, radius):
    """Blur that ignores pixels outside UV islands (box blur x3 ~ gaussian)."""
    def box(a, r):
        for axis in (0, 1):
            m = np.moveaxis(a, axis, 0)
            c = np.cumsum(np.pad(m, [(r + 1, r), (0, 0)], mode="edge"), axis=0)
            a = np.moveaxis((c[2 * r + 1:] - c[:-2 * r - 1]) / (2 * r + 1), 0, axis)
        return a
    num, den = img * mask, mask.astype(np.float32)
    for _ in range(3):
        num, den = box(num, radius), box(den, radius)
    return np.where(den > 1e-4, num / np.maximum(den, 1e-4), img)


def bake(objs):
    size = OPTS["atlas"]
    for ob in objs:
        me = ob.data
        lm = me.uv_layers.new(name="lightmap")
        me.uv_layers.active = lm
    bpy.ops.object.select_all(action="DESELECT")
    for ob in objs:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.0)
    bpy.ops.uv.average_islands_scale()
    bpy.ops.object.mode_set(mode="OBJECT")
    for ob in objs:
        wgt = UV_WEIGHT.get(ob.name, 0.6)
        if wgt != 1.0:
            uv = ob.data.uv_layers["lightmap"].data
            co = np.zeros(len(uv) * 2, np.float32)
            uv.foreach_get("uv", co)
            uv.foreach_set("uv", co * math.sqrt(wgt))
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(margin=4.0 / size, rotate=True, scale=True, margin_method="FRACTION")
    bpy.ops.object.mode_set(mode="OBJECT")

    target = bpy.data.images.new("bake_target", size, size, alpha=True, float_buffer=True)
    nodes = []
    for name in STATIC_MATS:
        m = MATS[name]
        t = tex_node(m, target, uv_map="lightmap", x=-900, y=-600)
        m.node_tree.nodes.active = t
        nodes.append((m, t))

    for ob in SCENE.objects:
        if ob.name.startswith("placeholder") or ob.name == "placeholders":
            ob.hide_render = True
    setup_cycles()
    SCENE.render.bake.margin = 6
    SCENE.render.bake.margin_type = "EXTEND"

    def run(kind, samples, **kw):
        target.pixels.foreach_set(np.zeros(size * size * 4, np.float32))
        SCENE.cycles.samples = samples
        t = time.time()
        bpy.ops.object.bake(type=kind, **kw)
        arr = np.zeros(size * size * 4, np.float32)
        target.pixels.foreach_get(arr)
        log(f"baked {kind} in {time.time() - t:.1f}s")
        return arr.reshape(size, size, 4)

    # AO with a short distance so it reads as contact shadow, not a dark room.
    SCENE.world = bpy.data.worlds.new("bake_world")
    SCENE.world.color = (0.05, 0.05, 0.06)
    SCENE.world.light_settings.distance = 1.2
    ao = run("AO", OPTS["samples"])
    mask = ao[..., 3] > 0.5

    # Soft base irradiance: one big dim area light under the roof plus a faint world.
    ld = bpy.data.lights.new("bake_area", "AREA")
    ld.shape = "RECTANGLE"
    ld.size, ld.size_y = W * 0.9, L * 0.9
    ld.energy = 2500
    lo = bpy.data.objects.new("bake_area", ld)
    lo.location = (W / 2, L / 2, H - 0.9)
    SCENE.collection.objects.link(lo)
    irr = run("DIFFUSE", OPTS["samples"], pass_filter={"DIRECT", "INDIRECT"})
    bpy.data.objects.remove(lo)

    a = ao[..., 0]
    i = irr[..., :3].mean(-1)
    ref = np.percentile(i[mask], 95) if mask.any() else 1.0
    i = np.clip(i / max(ref, 1e-6), 0, 1)
    out = a * (0.62 + 0.38 * i)
    out = masked_blur(out, mask, 2)
    out = np.clip(out, 0.04, 1.0)
    img_arr = np.ones((size, size, 4), np.float32)
    img_arr[..., 0] = img_arr[..., 1] = img_arr[..., 2] = out
    lightmap = image_from_array("lightmap", img_arr, non_color=True)

    # Re-point the bake nodes at the final atlas and wire them into glTF occlusion.
    grp = gltf_output_group()
    for m, t in nodes:
        t.image = lightmap
        sep = m.node_tree.nodes.new("ShaderNodeSeparateColor")
        m.node_tree.links.new(t.outputs["Color"], sep.inputs[0])
        g = m.node_tree.nodes.new("ShaderNodeGroup")
        g.node_tree = grp
        m.node_tree.links.new(sep.outputs["Red"], g.inputs[0])
    bpy.data.images.remove(target)
    for ob in objs:
        ob.data.uv_layers.active = ob.data.uv_layers["UVMap"]
    for ob in SCENE.objects:
        ob.hide_render = False


# --- Main ------------------------------------------------------------------------------------------

def main():
    mat_palette()
    apply_textures()
    build_floor()
    build_walls()
    build_columns_and_roof()
    build_garage_door()
    man = Part("static_man_cave")
    build_man_cave(man)
    man.build(sharp_angle=35)
    build_decor()
    build_rooms(None)
    build_devices()
    build_placeholders()
    log(f"built {sum(1 for o in SCENE.objects if o.type == 'MESH')} meshes, "
        f"{sum(len(o.data.polygons) for o in SCENE.objects if o.type == 'MESH')} faces")

    if OPTS["bake"]:
        bake(static_objects())

    os.makedirs(os.path.dirname(OPTS["out"]), exist_ok=True)
    raw = OPTS["out"] if not OPTS["compress"] else os.path.join(tempfile.gettempdir(), "homedt_warehouse_raw.glb")
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(filepath=raw, export_format="GLB", export_yup=True, export_extras=True,
                              export_apply=True, export_lights=False, export_cameras=False,
                              export_image_format="AUTO", export_texcoords=True, export_normals=True,
                              export_materials="EXPORT", export_vertex_color="MATERIAL")
    log(f"exported {raw} ({os.path.getsize(raw) / 1e6:.1f} MB)")
    if OPTS["compress"]:
        script = os.path.join(os.path.dirname(os.path.abspath(__file__)), "compress.mjs")
        subprocess.run(["node", script, raw, OPTS["out"]], check=True)
        log(f"compressed {OPTS['out']} ({os.path.getsize(OPTS['out']) / 1e6:.1f} MB)")


main()
