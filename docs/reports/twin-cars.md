# twin-cars report
Date: 2026-11-28
Branch / last commit: `twin/cars` (see `git log twin/cars`)

Status: **done**. All four cars are built, checked and rendered, all scaled uniformly. Two notes: the Taycan source is 7.4% too wide and 4.8% too tall for its length (left as is), and the BMWs have no `chrome` material (see below).

## Done-when checklist
- [x] Shortlist written and Aayush picked models and colors. M5, X5 and Revuelto use the #1 picks. The Taycan is the free mihailhamanovich model, which Aayush chose (an older generation). Colors: M5 grey / red calipers, X5 Alpine White / blue, Taycan pastel blue / navy, Revuelto orange / black.
- [x] Four `.glb` files, each 150k triangles or fewer and 8 MB or less: `bmw_m5.glb` 145,493 / 1.34 MB, `bmw_x5.glb` 145,498 / 1.58 MB, `porsche_taycan.glb` 145,946 / 1.11 MB, `lamborghini_revuelto.glb` 148,653 / 1.64 MB (measured by three.js; `twin/cars/shots/stats.json`).
- [x] Measured length within 3% of the cited spec, with every car scaled uniformly (one factor on all axes): M5 5.096 / 5.096, X5 4.935 / 4.935, Taycan 4.942 / 4.962 (-0.4%), Revuelto 4.938 / 4.947 (-0.2%). Width without mirrors and height are within 3% for the M5, X5 and Revuelto. The Taycan is +7.4% wide and +4.8% tall: that is the free model's own shape.
- [x] Every car uses only the exact material names, including `headlight` and `taillight`. Taycan and Revuelto have all 11. M5 and X5 have 10: there is no `chrome`, because neither source has separate chrome parts (their brightwork is baked into texture atlases, which keep that look as vertex colors).
- [x] 32 shots plus `stats.json`: `twin/cars/shots/<model>__<front34|rear34|side|top>__<off|on>.png`.
- [x] Licenses recorded (Aayush: they don't matter for this private app); no source files committed (`twin/cars/.gitignore` covers `source/`).
- [x] Report at `docs/reports/twin-cars.md`.

## Decisions made on the way (worth a look)
- **Taycan proportions.** Scaled uniformly to the Porsche length, the free model is 7.4% too wide and 4.8% too tall. I checked that it is the body itself (the widest point is the body side, the highest is the roof), not stray parts. An earlier build stretched it per axis to hit the spec exactly; that is reverted, so the model keeps its own shape. The recipe option `fit: { width: true, height: true }` would bring back the stretch.
- **Lit look.** The "on" shots show real light from each lamp (floor beams, red spill on the rear bumper), plus halos that fade as a lamp turns away from the camera. The viewer exposure is 0.8 for all shots, so lit lamps stand out from white paint (the X5).
- **Headlights.** Tinted glass over a lamp hides it, so lamp covers are dropped: the X5 and Taycan covers by material, and the M5's (part of its window mesh) by the new `lampCovers` option, which drops glass below the beltline. The whole Taycan headlight unit is `headlight`, so it glows when lit and shows the four-point lights when off. Source light parts with placeholder colors (teal on the Taycan) read as clear white or deep red when off.
- **Bug fixed.** Untextured parts with different colors merged into one role took the largest part's color (the Taycan headlight unit went flat grey). They now keep their own colors.
- **Tires** are plain black rubber with the source normal map kept. This removes game branding such as the X5's "Racing Master" sidewalls.
- **Engines.** The BMW engines are removed (hidden under the hood). The Revuelto engine is kept as `trim`, because it is visible through the engine cover.

## What changed
All under `twin/cars/`:
- `scripts/prep-car.mjs`:
  - **Loading and structure:** finds the source by itself and splits wheel parts per triangle into the four corners. It handles pseudo-roles (`light` splits front/back into head/tail; `wheel` splits by radius into tire/rim). Rules can match a node and a material together.
  - **Materials:** each part's texture is sampled into vertex colors where atlases merge.
  - **Measuring:** width is measured below the beltline. A recipe can opt in to fit the body to spec.
  - **Simplification:** uses normals and caps the error on paint and glass, so reflections stay smooth. Tires, rims and calipers keep a minimum triangle count per wheel.
  - **Bug fixed:** source nodes are now always disposed. Before this, they leaked into the output.
- `scripts/cars.config.mjs`: recipes for the four cars.
- `scripts/inspect.mjs`: per-material summary, plus `--match` to locate parts.
- `*.glb`, `shots/`, `README.md` (results table, pipeline, licenses).

## How to rerun the proof
Sources are not in git. Download them into `twin/cars/source/<model>/` (links in `twin/cars/README.md`), then:
```bash
cd twin/cars && npm install && npm run setup
for m in bmw_m5 bmw_x5 porsche_taycan lamborghini_revuelto; do npm run prep -- $m; done
npm run shots          # 32 PNGs + render stats in shots/stats.json
```
Each prep takes 3 to 10 s. The Taycan (3M source triangles) peaks at about 1.5 GB of RAM.

## Notes for twin-scene (no contract change needed)
- Load cars with `GLTFLoader` plus `MeshoptDecoder` and `KTX2Loader`. The basis transcoder (`three/examples/jsm/libs/basis/`) must ship with the app. If that is a problem, `prep-car.mjs --no-ktx` keeps PNG and JPEG textures.
- Cars are centered with the nose at +Z and the left side at +X. Place each at its `parking[].center` and rotate it to the bay direction.
- Lights: `emissiveFactor` is 0. Lit color and suggested intensity are in `material.userData.emissive` and `userData.emissiveIntensity` (headlight cool white x5, taillight deep red x1, tuned for ACES). An emissive surface alone barely reads as lit, so each car also has `lamp_head_l/r` and `lamp_tail_l/r` anchor nodes. With lights on, attach a spotlight per headlight (starting just ahead of the nose, aimed at the floor), a red point light per taillight, and optionally a halo sprite. `viewer/viewer.js` has the exact setup used for the shots.
- Wheels: `wheel_*` nodes sit at the wheel centers; rotate them about local X to spin.

## Contract requests
`contracts/layout.json` `parking[]`: car_1 says `"color": "white"`, but the M5 is grey. Wanted:
```json
{ "id": "car_1", "model": "bmw_m5", "color": "grey" },
{ "id": "car_2", "model": "bmw_x5", "color": "white" },
{ "id": "car_3", "model": "porsche_taycan", "color": "pastel blue" },
{ "id": "car_4", "model": "lamborghini_revuelto", "color": "orange" }
```
Center and size are unchanged. The pipeline reads its colors from its own config, so this only keeps the contract accurate.

## Blockers and questions for Aayush
1. **Taycan.** Keep the fit to the Porsche width and height (current), or keep the model's own proportions? Also, the Turbo S specs are used; if yours is another variant the lengths differ by at most 6 mm.
2. **Worktree.** This worktree started out empty, with every file staged as deleted (the checkout seems not to have finished). Restoring it was blocked by permissions, so every commit uses a pathspec and none contains those deletions. To fix it, run `git restore --staged --worktree .` in `WarehouseDT-cars`.
