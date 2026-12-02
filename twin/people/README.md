# twin/people

Aayush and Sid as avatars in the twin (design.md 11). Built in Blender from free CC0 packs, written to `public/models/people/`.

```bash
npm run avatars          # people/build_avatars.py + people/build_moves.py (about 1 min)
AVATAR_DEBUG=1 npm run avatars   # also logs each garment's openings
```

- **Sources** (CC0, by Quaternius, not committed): put them in `people/source/`.
  - [Universal Base Characters](https://quaternius.com/packs/universalbasecharacters.html) (free Standard version): `Base Characters/Godot - UE/*` into `source/characters/`, `Hairstyles/Rigged to Head Bone/glTF (Godot -Unreal)/*` into `source/hair/`.
  - [Universal Animation Library](https://quaternius.com/packs/universalanimationlibrary.html) (free Standard version): `Unreal-Godot/UAL1_Standard.glb` into `source/anims/`. Same rig as the characters, so no retargeting.
- **Reference photos** stay in `people/reference/` on the Mac (gitignored). Never commit, ship or upload them.
- **build_avatars.py**: per person (looks in its `STYLE` table, from `contracts/people.json`): slims the base build toward the bones (skin-weighted, rest pose unchanged), makes the clothes from the body (regions by bone, draped: smooth then pushed back outside the body, straight hems, a collar grown from the neck opening, a hem that hangs past the hips, plane cuts for color seams), hair (swept-up waves, or curls raised on a buzzed cap), beard, glasses, watch, chain, zipper and jacket edges as geometry. Body faces under the clothes are removed. One skinned mesh, two materials: `skin` (the recolored body texture with the eye texture packed into a freed block) and `cloth` (vertex colors with baked occlusion). About 14k triangles each.
- **build_moves.py**: the clips both avatars share, by twin name (`idle`, `walk`, `sit`, ...), in place; casual hands (fists relaxed) and a narrower idle stance.
- **Twin side**: `src/people/avatars.ts` loads both and plays the clips through one mixer per avatar on the twin clock. Look test shots: `npm run shots -- people/aayush-front ...` into `shots/people/`.
