# twin-cars report
Date: 2026-11-28
Branch / last commit: `twin/cars` (see `git log twin/cars`)

Status: **models and colors picked, waiting on downloads**. Aayush picked the #1 model for each car and gave all colors (2026-11-28); licenses are not a concern for this private app. Blocked until the source files are in `twin/cars/source/<model>/`.

## Done-when checklist
- [x] Shortlist written and Aayush picked models and colors: M5 grey / red calipers, X5 Alpine White / blue, Taycan pastel blue / navy, Revuelto orange / black (`twin/cars/scripts/cars.config.mjs`).
- [ ] Four `.glb` files, each 150k triangles or fewer and 8 MB or less. Blocked on the source models. The pipeline meets both limits on the test model: CarConcept went from 213k to 143k triangles at 0.97 MB (`twin/cars/shots/stats.json`).
- [ ] Measured length within 3% of the cited spec. The pipeline scales to the spec length exactly (0.00% on the test). Width and height are checked against spec, and anything more than 3% off is flagged.
- [ ] Every car has the exact material names, including `headlight` and `taillight`. Done on the test: `paint glass chrome trim tire rim caliper headlight taillight interior`.
- [ ] 32 shots plus `stats.json`. `npm run shots` works. 16 test shots are committed (`twin/cars/shots/test_*`).
- [x] Licenses recorded; no source files committed. `twin/cars/.gitignore` covers `source/`, `.tools/`, `.work/` and the test `.glb` files.
- [x] Report at `docs/reports/twin-cars.md`.

## What changed
All under `twin/cars/`, which has its own `package.json`:
- `scripts/prep-car.mjs`: source to `<model>.glb`. Loads the file (FBX, OBJ and .blend via `scripts/blender/to-glb.py`); orients it Y up with the nose at +Z; scales to spec length; removes junk; builds the 11 role materials; creates `wheel_fl/fr/rl/rr` pivot nodes; simplifies with meshopt to 150k triangles; converts textures to KTX2 (UASTC for normal and ORM, ETC1S for color); applies meshopt compression; writes a stats entry.
- `scripts/cars.config.mjs`: one recipe per car (source, specs, axes, removal rules, role rules, wheel regex, paint and caliper colors). The four real cars have specs and placeholder colors; `source` is null until the models are bought.
- `scripts/shots.mjs` and `viewer/`: a headless Chrome three.js viewer in the twin's style. Renders 4 angles x lights off/on and measures each `.glb` independently. `--serve` opens an orbit viewer.
- `scripts/inspect.mjs`: prints a source's node tree and materials, used to write its recipe.
- `scripts/get-ktx.sh`: unpacks the KTX-Software CLI into `.tools/` (no system install).
- `README.md`: output contract for twin-scene, pipeline, specs, shortlist, color needs, license table.

## How to rerun the proof
```bash
cd twin/cars && npm install && npm run setup
mkdir -p source/test_carconcept source/test_toycar
curl -fsSL -o source/test_carconcept/CarConcept.glb https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/CarConcept/glTF-Binary/CarConcept.glb
curl -fsSL -o source/test_toycar/ToyCar.glb https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/ToyCar/glTF-Binary/ToyCar.glb
npm run prep -- test_carconcept && npm run prep -- test_toycar
npm run shots -- test_carconcept test_toycar
```
ToyCar reports missing light, glass and wheel materials. That is expected: it is a one-material toy, used to test junk removal and scaling.

## Notes for twin-scene (no contract change needed)
- Load cars with `GLTFLoader` plus `MeshoptDecoder` and `KTX2Loader`. The basis transcoder (`three/examples/jsm/libs/basis/`) must be bundled with the app, because the single-file build won't inline it. If that is a problem, `prep-car.mjs --no-ktx` keeps PNG and JPEG textures.
- Cars are centered with the nose at +Z. Place each one at its `parking[].center` and rotate it to the bay direction.
- Lights: `emissiveFactor` is 0. Lit color and intensity are in `material.userData.emissive` and `userData.emissiveIntensity`.
- Wheels: `wheel_*` nodes sit at the wheel centers; rotate them about local X to spin.

## Contract requests
`contracts/layout.json` `parking[]`: car_1 says `"color": "white"`, but the M5 is grey. Wanted:
```json
{ "id": "car_1", "model": "bmw_m5", "color": "grey" },
{ "id": "car_2", "model": "bmw_x5", "color": "white" },
{ "id": "car_3", "model": "porsche_taycan", "color": "pastel blue" },
{ "id": "car_4", "model": "lamborghini_revuelto", "color": "orange" }
```
(center and size unchanged). The pipeline reads its colors from its own config, so this only keeps the contract honest.

## Blockers and questions for Aayush
1. **Download the picks** into `twin/cars/source/<model>/` (Aayush is doing this). The Taycan (HKV Studios) is sold as FBX, not GLB; drop the FBX and its textures folder in, and Blender converts it.
2. **Taycan variant** was left blank; the specs and model are the Turbo S. Say if it is another variant (the 4S is 1 mm longer, the Turbo GT has a wing).
3. **Worktree note.** This worktree started out empty, with every file staged as deleted (it looks like the checkout never finished). Restoring it was blocked by permissions, so I wrote only `twin/cars/` and this report, and committed with a pathspec so those deletions are not in any commit. To fix it, run `git restore --staged --worktree .` in `WarehouseDT-cars`.
