# Brief: twin-cars (Round 1)

Branch `twin/cars`, worktree `WarehouseDT-cars`. Read `docs/prompts/round1/README.md` first (shared rules), then `CLAUDE.md`, `contracts/layout.json` and `twin/README.md`.

## Context

The 3D twin shows the owner's four real cars parked in the warehouse. A separate session (twin-scene) builds the warehouse and loads your cars from `twin/cars/<model>.glb`. You prepare those four files: detailed, true to scale, light enough for an iPhone, with light materials the scene can animate.

| Model id | Car | Paint |
| --- | --- | --- |
| `bmw_m5` | BMW M5 (current generation) | white, red brake calipers |
| `bmw_x5` | BMW X5 (current generation) | ask Aayush |
| `porsche_taycan` | Porsche Taycan | ask Aayush |
| `lamborghini_revuelto` | Lamborghini Revuelto | ask Aayush |

You own `twin/cars/` only. Give it its own `package.json` (so you never edit `twin/package.json`, which twin-scene is changing). Shared tooling you need lives in `twin/cars/scripts/`.

## Step 1: shortlist, then stop

For each car, find 2 or 3 candidate models on Sketchfab and TurboSquid (CGTrader is fine too). For each candidate record:

- link, price, license name, and whether the license allows use inside a private personal app (Sketchfab **Standard** and **CC BY** are fine; **Editorial** licenses usually restrict use to news and commentary, so flag them)
- triangle count, whether it has an interior, separate wheels, separate light meshes, PBR textures, file formats
- your quality note (accuracy of the body shape, panel gaps, wheels)

Prefer: accurate exterior, separate head and tail light meshes, separate wheels, PBR, 100k to 500k triangles before optimization. Interiors can be low detail (the camera never goes inside).

Write the shortlist into `twin/cars/README.md` as one table per car, recommend one per car with a reason, list the paint colors you still need, then **stop and ask Aayush** which to get and which colors. He downloads them into `twin/cars/source/<model>/` (gitignored).

While you wait, build the pipeline (step 2) and test it on any free CC0 car model.

## Step 2: pipeline

`twin/cars/scripts/prep-car.mjs <model>` using the `@gltf-transform` libraries (and Blender headless only if a source is FBX or needs repair). It must:

1. Load the source (glTF, GLB, FBX via Blender conversion).
2. Center on the footprint, Y-up, wheels touching y = 0, nose along +Z.
3. Scale to the real overall length. Look up current specs and cite the source in the README (expect roughly: M5 about 5.10 m, X5 about 4.92 m, Taycan about 4.96 m, Revuelto about 4.95 m). Check width and height too.
4. Remove hidden junk (engine internals, duplicate LODs, ground planes, studio props).
5. Rename materials to exactly: `paint`, `glass`, `chrome`, `trim`, `tire`, `rim`, `caliper`, `headlight`, `taillight`, `interior`, `badge`. Merge materials that share a role.
6. Rename wheel nodes `wheel_fl`, `wheel_fr`, `wheel_rl`, `wheel_rr` (so they could spin later).
7. Simplify to 150k triangles or fewer with meshoptimizer, protecting silhouettes; keep the body smooth (no faceting on reflections).
8. Textures: max 2048 px, KTX2 (UASTC for normal maps, ETC1S for color), meshopt geometry compression.
9. Write `twin/cars/<model>.glb` and a stats entry.

## Step 3: materials

- `paint`: MeshPhysical-ready glTF (KHR_materials_clearcoat), clearcoat 1, clearcoat roughness about 0.05, base roughness about 0.3, metallic per paint type, color from the table.
- `glass`: tinted, transmission or alpha blend that looks good from outside with an environment map.
- `headlight` and `taillight`: emissive materials, emissive factor 0 by default (the scene drives them), emissive color warm white and red. If the source has no separate light meshes, split them out in Blender.
- `caliper`: red on the M5.
- Badges: keep them only if the model's license allows; otherwise remove or blank them.

## Step 4: shots

`twin/cars/scripts/shots.mjs` (Playwright, headless Chrome, a minimal three.js viewer in `twin/cars/viewer/`) renders each car at 4 angles (front 3/4, rear 3/4, side, top) with lights off and on, on a dark studio floor with the same HDRI style as the scene, into `twin/cars/shots/<model>__<angle>__<lights>.png`, and writes `twin/cars/shots/stats.json`: triangles, materials found, bytes, measured length, width and height.

## Licensing

- Never commit anything from `twin/cars/source/`.
- Record each chosen model's title, author, link, license and price in `twin/cars/README.md`.
- If a license forbids redistributing even the processed `.glb`, add it to `.gitignore` inside `twin/cars/` and note that it must be produced locally with `prep-car.mjs`.

## Done when

- [ ] Shortlist written and Aayush picked models and colors.
- [ ] Four `.glb` files, each 150k triangles or fewer and 8 MB or less.
- [ ] Measured length within 3% of the cited spec for each.
- [ ] Every car has the exact material names above, including `headlight` and `taillight`.
- [ ] 32 shots committed (4 cars x 4 angles x lights off/on) plus `stats.json`.
- [ ] Licenses recorded; no source files committed.
- [ ] Report at `docs/reports/twin-cars.md`.

Commit on `twin/cars` only. Never push. Stop and report when done or blocked.
