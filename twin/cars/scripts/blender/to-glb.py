# Convert an FBX / OBJ / .blend car source to GLB for prep-car.mjs. Run by prep-car.mjs:
#   blender -b --factory-startup --python scripts/blender/to-glb.py -- <in> <out.glb> [fix.py]
# An optional per-car fix script (e.g. splitting light meshes out of the body) runs after import,
# with the imported scene loaded; it should only edit objects and materials.
import os
import sys

import bpy

argv = sys.argv[sys.argv.index("--") + 1:]
src, out = argv[0], argv[1]
fix = argv[2] if len(argv) > 2 and argv[2] else None
ext = os.path.splitext(src)[1].lower()

if ext == ".blend":
    bpy.ops.wm.open_mainfile(filepath=src)
else:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=src, use_image_search=True)
    elif ext == ".obj":
        bpy.ops.wm.obj_import(filepath=src)
    else:
        raise SystemExit(f"to-glb.py: unsupported source type {ext}")

# Bake modifiers (subdivision is left off: the pipeline wants the base mesh) and drop hidden junk.
for ob in list(bpy.context.scene.objects):
    for mod in list(getattr(ob, "modifiers", [])):
        if mod.type == "SUBSURF":
            ob.modifiers.remove(mod)
    if ob.type in {"CAMERA", "LIGHT"} or ob.hide_render:
        bpy.data.objects.remove(ob, do_unlink=True)

if fix:
    exec(compile(open(fix).read(), fix, "exec"), {"bpy": bpy, "__name__": "__fix__"})

bpy.ops.export_scene.gltf(
    filepath=out,
    export_format="GLB",
    export_apply=True,  # apply remaining modifiers
    export_yup=True,
    export_cameras=False,
    export_lights=False,
    export_animations=False,
    use_visible=False,
)
print(f"to-glb.py: wrote {out}")
