"""HomeDT avatar moves: the animation clips both avatars share, from the CC0 Quaternius Universal Animation Library
(same rig as the Universal Base Characters the avatars are built from).

Run from the repo root:
    blender -b -P twin/people/build_moves.py
or `npm run avatars` from twin/. Writes twin/public/models/people/moves.glb: the rig (no mesh) with one action
per clip, in place (no root motion; the twin walks the avatars along its own paths).
"""

import math
import os
import subprocess
import tempfile

import bpy
from mathutils import Quaternion

HERE = os.path.dirname(os.path.abspath(__file__))
TWIN = os.path.dirname(HERE)
SRC = os.path.join(HERE, "source", "anims", "UAL1_Standard.glb")
OUT = os.path.join(TWIN, "public", "models", "people", "moves.glb")

# Library clips used as they are (twin names on the left).
CLIPS = {
    "idle": "Idle_Loop",
    "walk": "Walk_Loop",
    "sit_down": "Sitting_Enter",
    "sit": "Sitting_Idle_Loop",
    "sit_talk": "Sitting_Talking_Loop",
    "stand_up": "Sitting_Exit",
    "dance": "Dance_Loop",
    "wrench": "Fixing_Kneeling",
    "chat": "Idle_Talking_Loop",
    "interact": "Interact",
    "pick_up": "PickUp_Table",
}


FINGERS = ("index", "middle", "ring", "pinky", "thumb")
# Clips whose hands hold or grab something keep their fingers.
GRIP = {"wrench", "interact", "pick_up"}


def fcurves_of(act):
    """F-curves of a (Blender 5 layered) action."""
    if hasattr(act, "fcurves"):
        return list(act.fcurves)
    return [fc for layer in act.layers for strip in layer.strips for bag in strip.channelbags for fc in bag.fcurves]


def relax(act, bone_pred, k):
    """Blend a bone's rotation keys toward its rest pose by k (pose space: rest is the identity)."""
    groups = {}
    for fc in fcurves_of(act):
        if not fc.data_path.endswith("rotation_quaternion"):
            continue
        bone = fc.data_path.split('"')[1]
        if bone_pred(bone):
            groups.setdefault(bone, {})[fc.array_index] = fc
    for bone, fcs in groups.items():
        if len(fcs) != 4:
            continue
        n = min(len(fc.keyframe_points) for fc in fcs.values())
        for i in range(n):
            q = Quaternion([fcs[c].keyframe_points[i].co[1] for c in range(4)])
            r = q.slerp(Quaternion(), k)
            for c in range(4):
                kp = fcs[c].keyframe_points[i]
                d = r[c] - kp.co[1]
                kp.co[1] = r[c]
                kp.handle_left[1] += d
                kp.handle_right[1] += d


def swing(act, arm, bone, axis, angle):
    """Turn a bone by `angle` about an armature-space axis on every key (pose space: R^-1 D R q)."""
    rest = arm.data.bones[bone].matrix_local.to_quaternion()
    delta = rest.inverted() @ Quaternion(axis, angle) @ rest
    fcs = {fc.array_index: fc for fc in fcurves_of(act) if fc.data_path == f'pose.bones["{bone}"].rotation_quaternion'}
    if len(fcs) != 4:
        return
    n = min(len(fc.keyframe_points) for fc in fcs.values())
    for i in range(n):
        q = Quaternion([fcs[c].keyframe_points[i].co[1] for c in range(4)])
        r = delta @ q
        for c in range(4):
            kp = fcs[c].keyframe_points[i]
            d = r[c] - kp.co[1]
            kp.co[1] = r[c]
            kp.handle_left[1] += d
            kp.handle_right[1] += d


def body_axes(arm):
    b = arm.data.bones
    up = (b["Head"].head_local - b["pelvis"].head_local).normalized()
    left = (b["clavicle_l"].tail_local - b["clavicle_r"].tail_local).normalized()
    fwd = left.cross(up).normalized()
    if (b["ball_l"].head_local - b["foot_l"].head_local).dot(fwd) < 0:
        fwd = -fwd
    return up, left, fwd


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=SRC)
    arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    for o in list(bpy.data.objects):
        if o is not arm:
            bpy.data.objects.remove(o)
    keep = {}
    for name, src in CLIPS.items():
        act = bpy.data.actions.get(src)
        if act is None:
            raise SystemExit(f"clip {src} not in the library")
        act.name = name
        keep[name] = act
        # Casual hands: the library's fists open into a loose curl; the idle stands a little narrower.
        if name not in GRIP:
            relax(act, lambda b: b.startswith(FINGERS), 0.6)
        if name in ("idle", "chat"):
            # Arms closer to the body: relaxed, not an A-pose.
            up, left, fwd = body_axes(arm)
            for side, sgn in (("l", 1), ("r", -1)):
                ang = math.radians(9) * sgn
                # Pick the turn direction that brings the hanging arm in toward the body.
                down = -up
                test = Quaternion(fwd, ang) @ down
                if test.dot(left) * sgn > 0:
                    ang = -ang
                swing(act, arm, f"upperarm_{side}", fwd, ang)
        if name == "idle":
            # Narrower stance, less of a hero hunch.
            relax(act, lambda b: b.startswith("thigh"), 0.35)
            relax(act, lambda b: b.startswith(("spine", "clavicle", "neck")), 0.35)
    for act in list(bpy.data.actions):
        if act.name not in keep:
            bpy.data.actions.remove(act)
    # One NLA track per action so the exporter writes each as its own animation.
    arm.animation_data_create()
    arm.animation_data.action = None
    for name, act in keep.items():
        tr = arm.animation_data.nla_tracks.new()
        tr.name = name
        tr.strips.new(name, int(act.frame_range[0]), act)
    raw = os.path.join(tempfile.gettempdir(), "homedt_moves_raw.glb")
    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    bpy.ops.export_scene.gltf(filepath=raw, export_format="GLB", use_selection=True, export_yup=True,
                              export_animations=True, export_animation_mode="NLA_TRACKS",
                              export_skins=True, export_def_bones=False, export_optimize_animation_size=True)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    subprocess.run(["node", os.path.join(TWIN, "model", "compress.mjs"), raw, OUT], check=True)
    print(f"moves: wrote {OUT} ({os.path.getsize(OUT) / 1e6:.2f} MB), clips {list(keep)}")


main()
