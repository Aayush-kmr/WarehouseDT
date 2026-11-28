# twin/cars

The four cars in the warehouse, as `twin/cars/<model>.glb`, ready for the twin scene: true to scale, at most 150k triangles and 8 MB each, with materials the scene can animate. This folder has its own `package.json`. Bought source files go in `source/<model>/`, which git ignores.

```bash
npm install && npm run setup             # deps, local KTX tool (.tools/), headless Chrome
npm run inspect -- source/bmw_m5/x.glb   # node tree, materials, triangles: use it to write the recipe
npm run prep -- bmw_m5                   # source -> bmw_m5.glb + stats entry
npm run shots                            # 4 cars x 4 angles x lights off/on -> shots/, stats.json
npm run viewer                           # http://localhost:5180/viewer/?model=bmw_m5&orbit=1
```

## What the scene gets (output contract)

- Meters, Y up, nose along **+Z**, footprint centered on x = z = 0, tires touching y = 0. The car's left side is +X and its right side is -X.
- Nodes: `<model>` > `body`, `wheel_fl`, `wheel_fr`, `wheel_rl`, `wheel_rr`. Each wheel node sits at the wheel center with no rotation, so rotating it about local X spins the wheel. Calipers stay in `body`.
- Materials use only these names: `paint`, `glass`, `chrome`, `trim`, `tire`, `rim`, `caliper`, `headlight`, `taillight`, `interior`, `badge`.
  - `paint`: clearcoat 1 (roughness 0.05), base roughness 0.3, color and metalness from the recipe.
  - `glass`: dark tint, alpha blend, roughness 0.02. Alpha blend instead of transmission, because transmission needs an extra render pass on the iPhone.
  - `headlight`, `taillight`: `emissiveFactor` is 0, so the lights are off by default. The lit color and a suggested intensity are in the material extras, which three.js puts in `material.userData`. To turn them on: `m.emissive.fromArray(m.userData.emissive); m.emissiveIntensity = on ? m.userData.emissiveIntensity : 0`.
- Compression: `EXT_meshopt_compression` with `KHR_mesh_quantization` for geometry, `KHR_texture_basisu` (KTX2) for textures. The loader needs `MeshoptDecoder` and a `KTX2Loader` whose basis transcoder files ship with the app. `viewer/viewer.js` shows the setup.

## Pipeline (`scripts/prep-car.mjs`)

Each car has a recipe in `scripts/cars.config.mjs`: the source file, official specs, source axes, junk to remove, regex rules that map source materials and nodes to the roles above, a wheel regex, paint and caliper colors, and the badge policy. Steps:

1. Load the source. FBX, OBJ and .blend go through Blender headless (`scripts/blender/to-glb.py`), which can also run a per-car fix script, for example to split light meshes out of the body.
2. Orient the model to Y up with the nose at +Z, center the footprint, and put the lowest tire point at y = 0.
3. Scale uniformly to the official overall length, then report width (without mirrors) and height against spec. Anything more than 3% off is flagged.
4. Remove junk: nodes the recipe lists (engine, LODs, plates, props), default patterns (`LOD1`, `shadow`, `ground`, `backdrop`, `studio`, `turntable`), flat ground planes found by shape, and cameras, lights and animations.
5. Build one material per role. Paint, glass, caliper and lights are rebuilt from the values above. Other roles keep the source textures when every merged part shares them. Otherwise each part's average color goes into vertex colors, so merging doesn't flatten the look. Textures on a second UV set (usually baked AO) are dropped.
6. Bake transforms into the geometry and merge per role, so each wheel and the body end up with about one draw call per material. The wheel parts in each corner become `wheel_xx`.
7. Simplify with meshoptimizer to the budget. Interior is cut hardest; paint and glass are cut least. Open borders (panel gaps, glass edges, silhouettes) are locked, and the original vertex normals are kept, so reflections on the body stay smooth.
8. Textures: max 2048 px; KTX2 UASTC for normal and ORM maps, ETC1S for color and emissive.
9. Write `<model>.glb` and merge a `prep` entry (triangles, bytes, materials, wheels, measured size, % off spec) into `shots/stats.json`. The process exits with code 2 if any check fails.

`scripts/shots.mjs` loads each `.glb` with three.js in headless Chrome, using the twin's render style (ACES tone mapping, `#0e0e12` background, room environment, dark floor). It renders `shots/<model>__<front34|rear34|side|top>__<off|on>.png` and adds an independent `render` measurement to `stats.json`.

Pipeline test (no purchased models yet): Khronos `CarConcept` (CC BY 4.0, Eric Chadwick / Darmstadt Graphics Group) went from 213k to 143k triangles at 0.97 MB, with all 10 roles and 4 wheel pivots within 4 mm of each wheel's center. `ToyCar` (CC0) tests junk removal. Shots are in `shots/test_*`.

## Specs (overall length is what the model is scaled to)

| Model id | Length | Width w/o mirrors | Height | Source |
| --- | --- | --- | --- | --- |
| `bmw_m5` | 5.096 m | 1.970 m | 1.510 m | BMW Group, "The all-new BMW M5: Specifications" 06/2024 (G90): [PDF](https://newsroom.bmwgroup.com/global/download/da7b4645-6bba-4eee-912f-12fbf3814c20/20260723090047316-978.pdf), [page](https://newsroom.bmwgroup.com/global/the-all-new-bmw-m5) |
| `bmw_x5` | 4.935 m | 2.004 m | 1.765 m | BMW Group, "The new BMW X5: Specifications" 02/2023 (G05 LCI, xDrive40i / M60i): [PDF](https://newsroom.bmwgroup.com/global/download/ada63747-78b4-4f5f-a233-18962859c9ce/20260723065825719-108.pdf), [page](https://newsroom.bmwgroup.com/global/the-new-bmw-x5-and-the-new-bmw-x6). The brief's 4.92 m is the pre-2023 car |
| `porsche_taycan` | 4.962 m | 1.966 m | 1.378 m | Porsche newsroom, Taycan Turbo S technical data (2025 facelift): [PDF](https://newsroom.porsche.com/dam/jcr:36531be5-a8a3-46ec-b146-27272996361d/pag-taycan-turbo-s-td-en.pdf.PDF). The 4S is 4.963 / 1.966 / 1.379 ([PDF](https://newsroom.porsche.com/dam/jcr:6f919575-99ea-4d5d-8063-dc466e7dfd87/pag-taycan-4s-td-en.pdf.PDF)) |
| `lamborghini_revuelto` | 4.947 m | 2.033 m | 1.160 m | No official page found (the Lamborghini press release now redirects). Figures agree across [Top Gear](https://www.topgear.com/car-reviews/103175/LAMBORGHINI/REVUELTO%20COUPE/6.5%20V12%201015%20PHEV%202dr%20DCT/spec) and [CarExpert](https://www.carexpert.com.au/lamborghini/revuelto/2025/dimensions) |

## Shortlist (step 1)

The licensing landscape changed in 2025, which narrows the choices:
- **The Sketchfab Store is closed.** Paid models moved to Fab, which does not sell Editorial licenses, so Sketchfab now only offers free downloads.
- **Almost every paid model of a real, branded car is sold under an Editorial license** (RenderHub "Extended Use License (IP Restricted)… Editorial Use Only", TurboSquid Editorial). The wording covers news and commentary. A private app that only the owner uses is low practical risk, but it isn't a clean fit with the license.
- **Many free Sketchfab cars are game rips** (CSR2, Forza), so their CC license is not valid. Those are excluded.
- TurboSquid and CGTrader pages would not load for automated checks (TurboSquid returned 403; CGTrader returned empty pages). Their listings are marked unverified. The same sellers' RenderHub listings were checked instead.

Triangle counts: "polys" on RenderHub and TurboSquid usually means quads, so expect about 2x that in triangles.

### BMW M5 (`bmw_m5`, G90, 2025+)

Only Sketchfab could be checked (its API gives the license and triangle counts; previews were viewed). Whether wheels and lights are separate meshes isn't visible until download.

| # | Title / author | Price | License | Private app? | Tris | Interior | Sep. wheels | Sep. lights | PBR | Formats | Quality |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | [2025 BMW M5 Sedan](https://sketchfab.com/3d-models/4ab34c43bada482b8e467be97ebaeba3) / ddiaz-design | free | CC BY-NC-SA 4.0 as labeled, but **its own description says "based on a CSR2 3D model"** (a game asset) | not clean (game IP) | 389k | yes | ? | ? | yes (26 materials, 36 textures) | glTF/GLB (Sketchfab) | Best of the set. Stock G90 (Isle of Man Green): correct split kidney grille, slim headlights, flared arches, stock ride height, clean panel lines |
| 2 | [BMW G90 M5](https://sketchfab.com/3d-models/9dc9e5c88bec4faa94552fdd0b76ed21) / JUSTGAME | free | **CC BY 4.0** (origin not stated) | yes, with credit | 378k | yes | ? | ? | 45 materials, 28 textures | glTF/GLB (Sketchfab) | Correct G90 front, but a game-tuned stance: slammed, with large aftermarket-looking silver wheels. Wheels and ride height would need fixing |
| 3 | [2024 BMW M5 Sedan](https://sketchfab.com/3d-models/d61d5cadc7784d988a0b623ebcba3a9f) / Nazh Design | free | **CC BY 4.0** | yes, with credit | 389k | ? | ? | ? | **no** (1 material, no textures) | glTF/GLB (Sketchfab) | Body shape looks right, but it is one flat material. Lights and wheels would need full re-materialing in Blender |

Rejected: Res1n (same counts as #1, re-licensed CC BY), vecarz (aftermarket body kit), Ruleta (aftermarket, poor wheels), Merc_TV (missing panels), Patricars (no license; sold off-site), Next Level Models (no longer for sale). No TurboSquid or CGTrader G90 listing could be found or opened.

**Recommend #1 for looks, or #2 if you want a clean license.** No candidate is both accurate and cleanly licensed. #1 is the most accurate stock G90, but it comes from a game, so the uploader can't really grant rights to it. That is low practical risk for a private app, but it is not clean. #2 is CC BY and has the right body, but the wheels and stance must be reworked. A browser check of TurboSquid and CGTrader (Hum3D, Squir) may turn up a paid G90, most likely under an Editorial license.

### BMW X5 (`bmw_x5`, G05 LCI, 2023+)

| # | Title / author | Price | License | Private app? | Tris | Interior | Sep. wheels | Sep. lights | PBR | Formats | Quality |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | [2024 Bmw X5 xDrive40i](https://sketchfab.com/3d-models/b453ba441ff04f9290955d09c3d46b9f) / ddiaz-design | free | CC BY-NC-SA 4.0 as labeled, but **"based on a Racing Master 3d model"** (a game asset) | not clean (game IP) | 414k | yes (cognac) | ? | ? | yes (27 materials, 35 textures) | glTF/GLB (Sketchfab) | Correct 2023+ LCI M Sport: new headlights and DRLs, bumper, grille. The tire sidewalls say "Racing Master" and would need retexturing |
| 2 | [2026 BMW X5 xDrive40i Jet Black / Cognac](https://sketchfab.com/3d-models/d75f6285dfb644cd8c7b5b5a2d4a3175) / InnerSticker4122 | free | CC BY-NC-SA 4.0, built from #1 | not clean (same origin) | 414k | yes | ? | ? | 40 materials, 47 textures | glTF/GLB (Sketchfab) | A restyle of #1: black, no M badges, dark calipers. Preview not checked |
| 3 | [BMW X5 2019](https://sketchfab.com/3d-models/9ef4d72fdf9d48dcaf6a2b5cb4130060) / SQUIR3D | $169 | **Editorial** ("newsworthy events" only) | no, under a strict reading | 1.31M | yes | ? | ? | 20 materials, 4 textures | ? | Professional and accurate, but **pre-2023** and heavy. Probably no longer purchasable now that the Sketchfab Store has closed |

Rejected: Eihab_3D X5 M (Editorial, 27k tris, low detail), niev (1.5M tris; the plate says "HUM3D", so it is likely pirated), Car2022 X5 M (pre-LCI, artifacts).

**Recommend #1** (or #2 if the owner's X5 is black). It is the only correct LCI facelift at the right density, with the same game-origin caveat as the M5. A paid Hum3D or Squir LCI X5 on TurboSquid or CGTrader is the clean-but-Editorial alternative, which you'd need to check in a browser.

### Porsche Taycan (`porsche_taycan`)

| # | Title / author | Price | License | Private app? | Tris | Interior | Sep. wheels | Sep. lights | PBR | Formats | Quality |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | [2025 Porsche Taycan Turbo S](https://www.renderhub.com/hkv-studios/2025-porsche-taycan-turbo-s) / HKV Studios | $149 (was $89.40 on sale) | RenderHub Extended, **Editorial** | gray area | 266k polys (~530k tris); 1.06M / 4.25M subdivided options | yes, detailed | yes (27 objects; doors, hood, trunk open) | ? | 25 textures up to 8K (Corona + Standard), PBR ? | max, fbx, obj, c4d, mb, 3ds | **2025 facelift**, correct 4-point headlights, bumper and aero wheels, crisp panel gaps, real mm scale. Best accuracy found. A base [2025 Taycan](https://www.renderhub.com/hkv-studios/2025-porsche-taycan) (266k polys) is listed at the same price |
| 2 | [Porsche Taycan 4 2025 HQ](https://www.renderhub.com/w-modeling-studio/porsche-taycan-4-2025-hq-3d-model) / W modeling studio | $79 (was $47.40 on sale) | RenderHub Extended, **Editorial** | gray area | 1.46M faces (heavy) | yes (in previews) | yes (each wheel and tire named) | ? (emission map present) | **yes**: 8K color, normal, roughness, metallic, alpha, emission | blend, fbx, obj | 2025 facelift Taycan 4, correct headlights, good shape. 945 MB download, needs strong decimation |
| 3 | [Porshe Taycan](https://sketchfab.com/3d-models/c6004141452e4d3ab048bf0fee52666d) / mihailhamanovich | free | **CC BY** | yes, with credit | 3.0M tris (very heavy) | ? (seats visible) | ? | ? | 1 texture | glTF/GLB (Sketchfab) | **2020 to 2024 pre-facelift** Turbo S look, the author's own build, good shape. The only license-clean option, but the wrong generation |

Rejected: ddiaz-design's "2025 Taycan Turbo GT" (a CSR2 rip), plus re-uploads of it, martin002 and Car2022 (untextured, pre-facelift), and SQUIR3D (not downloadable). Unverified (pages wouldn't load): HKV's listings on [CGTrader](https://www.cgtrader.com/3d-models/car/sport-car/2025-porsche-taycan-turbo-s) and TurboSquid at about $149, and a TurboSquid [Porsche Taycan 2025](https://www.turbosquid.com/3d-models/3d-porsche-taycan-2025-model-2536896) at about $80 (Editorial).

**Recommend #1, HKV Studios**, either the Turbo S or the base 2025 Taycan to match the owner's car. It is the only verified, accurate 2025 facelift at a workable density, with separate wheels. Caveats: Editorial license, FBX converted through Blender, about 530k triangles cut to 150k. For a license with no questions, #3 is CC BY, but it is the pre-facelift car.

### Lamborghini Revuelto (`lamborghini_revuelto`)

| # | Title / author | Price | License | Private app? | Tris | Interior | Sep. wheels | Sep. lights | PBR | Formats | Quality |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | [Lamborghini Revuelto](https://sketchfab.com/3d-models/099b60042519463ead19ce054d479724) / Anatolian Studios | free | **CC BY** | yes, with credit | 548k tris | yes | ? | ? | **yes** (metalness, 33 textures, 51 materials) | glTF/GLB (Sketchfab), Blender original | Excellent. Correct LB744 shape, Y-shaped lights, side intakes, wheels and mirrors, clean panel lines. A free promo from a real CGTrader seller |
| 2 | [Lamborghini Revuelto](https://www.renderhub.com/projectx3d/lamborghini-revuelto) / ProjectX3D | $19.99 | RenderHub Extended, **Editorial** | gray area | 393k polys (triangulated); 893k subdivided | ? | ? | ? | textures yes, PBR ? | blend, fbx, obj | Accurate shape, correct lights and wheels, good Blender build |
| 3 | [Lamborghini Revuelto](https://sketchfab.com/3d-models/4258ff5b559c45f2a470344f0e04c8cd) / Outlaw_Games | free | CC BY-NC | yes if original (provenance unclear) | 506k tris | ? | ? | ? | 14 textures | glTF/GLB (Sketchfab) | Very realistic rear (lights, diffuser, carbon). A re-upload under another license exists, so its origin is doubtful |

Also seen: AlphaGroup [Revuelto 2024](https://www.renderhub.com/alphagroup/lamborghini-revuelto-2024) ($69.99, Editorial, 463k polys); ALIEEEN "Free Lamborghini Revuelto" (CC BY, 92k tris, faceted); ddiaz-design (a CSR2 rip). Unverified: a CGTrader [Revuelto HQ](https://www.cgtrader.com/3d-models/car/sport-car/lamborghni-revuelto) at about $39.99, listed as "Royalty Free No AI".

**Recommend #1, Anatolian Studios.** It is free, CC BY (fine with credit), accurate, PBR, downloads as GLB, and is only slightly over 500k triangles.

## Paint colors

| Model id | Paint | Calipers | Status |
| --- | --- | --- | --- |
| `bmw_m5` | Alpine White, solid, `#f2f2ee` | red `#c8102e` | confirmed |
| `bmw_x5` | source model's color | source model's | **color needed** |
| `porsche_taycan` | source model's color | source model's | **color needed** (variant set to Turbo S, per the recommended model) |
| `lamborghini_revuelto` | source model's color | source model's | **color needed** |

"Source model's color" is a placeholder (`paint.color: 'source'` in the recipe). Changing a color later means editing one line in `scripts/cars.config.mjs` and rerunning `npm run prep -- <model>`.

## Licenses of chosen models

Picked 2026-11-28 (the recommendations above). The `.glb` files are only for this private app; the lead decides before Round 1 merges whether they get committed.

| Model id | Title / author | Link | License | Price | `.glb` in git? |
| --- | --- | --- | --- | --- | --- |
| `bmw_m5` | 2025 BMW M5 Sedan / ddiaz-design | [Sketchfab](https://sketchfab.com/3d-models/4ab34c43bada482b8e467be97ebaeba3) | CC BY-NC-SA 4.0 as labeled; the author says it is based on a CSR2 game model | free | yes, private use with credit (game-origin caveat) |
| `bmw_x5` | 2024 Bmw X5 xDrive40i / ddiaz-design | [Sketchfab](https://sketchfab.com/3d-models/b453ba441ff04f9290955d09c3d46b9f) | CC BY-NC-SA 4.0 as labeled; based on a Racing Master game model | free | yes, private use with credit (game-origin caveat) |
| `porsche_taycan` | 2025 Porsche Taycan Turbo S / HKV Studios | [RenderHub](https://www.renderhub.com/hkv-studios/2025-porsche-taycan-turbo-s) | RenderHub Extended Use (IP Restricted), Editorial | $149 list | **no**: a paid license; built locally with `npm run prep -- porsche_taycan` |
| `lamborghini_revuelto` | Lamborghini Revuelto / Anatolian Studios | [Sketchfab](https://sketchfab.com/3d-models/099b60042519463ead19ce054d479724) | CC BY 4.0 | free | yes, with credit |
| `test_carconcept` (pipeline test) | Car Concept / Eric Chadwick, Darmstadt Graphics Group | [Khronos](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept) | CC BY 4.0 | free | no (regenerated) |
| `test_toycar` (pipeline test) | Toy Car / Guido Odendahl, Eric Chadwick | [Khronos](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/ToyCar) | CC0 | free | no (regenerated) |
