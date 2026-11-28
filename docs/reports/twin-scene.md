# twin-scene report
Date: 2026-11-28
Branch / last commit: `twin/scene` / 1bf32d3 (plus this report)

## Done-when checklist
- [x] `npm run verify` passes with no budget breach: draw calls (overview, idle) 174 of 200, max triangles 302,629 of 1.2M, `dist/` 4.7 MB of 40 MB (2.6 MB gzip), slowest shot 345 ms of 10 s, 0 page errors (`twin/shots/stats.json`).
- [x] `frameFits` is true at 9:19.5, 3:4 and 16:9 (`stats.json` > `frameFits`). The fit is solved exactly from the projected box, so the tight axis lands on the 4% margin.
- [x] 20 shots committed: `twin/shots/<preset>__<state>.png`, 1179x2556. Overview idle has dark blue surroundings, polished concrete with worn bay lines, a rust velvet U couch, a fluted walnut media wall, brass pendant, rounded placeholder cars, and warm light pools. No default grey and no boxy furniture.
- [x] Every animation in the table has a clip or a shot (see the next table).
- [x] Cars load from `twin/cars/<model>.glb` when present and fall back to placeholders. Tested with a temporary test GLB: it replaced the placeholder in bay car_1, its `headlight` material lit, and its nose faced the back wall. With the file removed, all four bays used placeholders again.
- [x] Bridge v1 still works; `camera` and `mood` are implemented. Tested in headless Chrome: `ready` v1, `init` with states, edit-mode `place` gives `placed` on the new floor mesh, tapping gives `tap`, unknown types are ignored, and bad JSON is logged. `select`, `layer` and `anchors` (sent at most 30/s only while the camera or devices move) are also implemented. `tab` is stored only (see below).
- [x] This report, including the URL scheme request for the ios session.

### Animation coverage
| Animation | Evidence |
| --- | --- |
| Garage roll-up into drum + daylight wash | `motion/garage.webm`, `*__garage_open.png` |
| Welcome blink on opening | `motion/welcome_blink.webm` |
| CO 9-29 amber haze, then 30+ red haze + slow hazards | `motion/hazard.webm` (12 ppm, then 45 ppm), `*__co_alert.png` |
| Light on/off, color, brightness (0.6 s fade of fixture, light, pool) | `motion/light_change.webm` |
| LED strip patterns (rainbow, pulse, chase) | `motion/strip_effect.webm`, `*__party.png` |
| TV gradient + faint couch light | `motion/tv_on.webm`, `*__party.png` |
| Soundbar pulse with volume | `motion/tv_on.webm` (soundbar LED and floor glow) |
| Heat shimmer + warm tint | `*__night.png` (thermostat heating) |
| Motion ripple | `*__party.png`, `*__garage_open.png` |
| Camera scanning cone | `garage__*.png`, `motion/garage.webm` |
| Mood wave | `motion/mood_wave.webm` |
| Select / fly-to + rim highlight | `motion/fly_to.webm` |
| Idle drift | `motion/idle_drift.webm` (drift forced on) |
| Wall and roof fade | `motion/wall_fade.webm` |

## What changed
- `twin/model/build_warehouse.py`: a headless Blender script that rebuilds the whole scene from `layout.json` and `devices.json`:
  - Shell: beveled 0.2 m walls (`wall_front/back/left/right`, with their steel columns), trusses every 3 m, corrugated ceiling, and a roof that fades.
  - Floor: polished concrete with saw-cut joints and worn bay lines.
  - Garage door: 14 slats (`garage_slat_00..13`) and `garage_drum`.
  - Man cave and bathroom.
  - Devices: `fixture_<id>` and `anchor_<id>` for every device, plus `led_tv_stand`.
  - Placeholder cars: sedan, SUV and coupe.
  - Bake: Cycles AO plus a soft base light, written to a 2048 atlas on UV2 as the glTF occlusion texture.
  - Node, material and coordinate conventions are documented in the script header.
- `twin/model/compress.mjs`: gltf-transform dedup, prune, weld and meshopt, plus KTX2 (UASTC for normal maps, ETC1S for the rest). The model is 1.3 MB.
- `twin/src/`:
  - Folder build; `vite-plugin-singlefile` removed.
  - `render.ts`: selective bloom, AgX, SMAA, and adaptive quality (DPR cap 2, drops to 1.5 and turns off reflections after 2 s over 18 ms).
  - `scene/reflection.ts`: half-resolution planar floor reflection.
  - Lighting: at most 6 real lights and 2 shadow casters, the rest as floor light pools.
  - `camera.ts`: exact fit, presets, spring flights, touch limits, idle drift.
  - `scene/cars.ts`: CarRig `setLights` and `blink('welcome' | 'hazard', ms)`.
  - `scene/garage.ts`, `scene/devices.ts`, `scene/fx.ts`: the animations above.
  - `scenarios.ts`: idle, party, garage_open, co_alert, night, shared by the mock panel, `debug.setState` and shots.
  - `clock.ts`: the one clock everything runs on.
  - `window.__twin.debug`.
  - Mock panel: buttons for every state, camera presets, moods, fly-to, strip effects and light colors.
- `twin/scripts/`: `shots.mjs`, `record.mjs`, `verify.mjs`, `build-ios.mjs`, shared `lib.mjs`.
- `twin/README.md` updated.

## How to rerun the proof
```bash
cd twin && npm install && npx playwright install chromium
npm run verify            # typecheck, build, check:contracts, 20 shots + stats.json, budget checks
npm run record            # all 10 clips into shots/motion/ (about 20 s)
npm run model             # optional: rebuild the GLB with Blender (about 1 min; first run on a Mac compiles Metal kernels for a few minutes)
```

## Contract requests
None required.

## Blockers and questions for Aayush
1. **For the ios session: a custom URL scheme handler is needed.** `npm run build:ios` now copies a folder (index.html, `assets/`, `models/`, `env/`) into `ios/HomeDT/Resources/twin/`. Module scripts and `fetch` don't work from `file://`, so `TwinView.swift` must:
   - register a `WKURLSchemeHandler` for `homedt` and load `homedt://twin/index.html`;
   - serve files from `Resources/twin/` with the right `Content-Type`: `text/html`, `text/javascript` for `.js`, `text/css`, `application/wasm`, `model/gltf-binary` for `.glb`, `application/octet-stream` for `.hdr`;
   - keep the existing message handler.

   Until then the current `loadFileURL` path shows a blank twin.
2. **For the twin-cars session:** export `twin/cars/<model>.glb` in meters, Y up, nose toward +Z (standard glTF), with materials named `headlight`, `taillight` and `paint`. Meshopt and KTX2 are fine; the loader supports both. Cars are not scaled, only turned to face the back wall and centered on the bay.
3. Draw calls count the full frame, including shadow passes, the reflection pass (34) and bloom. iPhone 60 fps is unverified until Round 2 on device. The headless M1 renders don't say much about the phone.
4. `tab` is stored but doesn't change emphasis yet (Glow and Climate dimming is a Round 2 item). An `init` with a different `layout` moves the camera bounds but doesn't rebuild geometry; real measurements need `npm run model` and a rebuild.
5. KTX-Software isn't on Homebrew, so KTX2 encoding uses the `ktx2-encoder` npm package (basis_universal WASM). ffmpeg on this Mac is broken (an anaconda dylib), so clips are encoded with WebCodecs in Chrome instead.
6. Evidence adds about 30 MB to git: 16 MB of PNGs and 14 MB of WebM.
7. The `WarehouseDT-twin` worktree started with an empty working tree, and every file showed as a staged deletion. I restored it from HEAD with `git restore --staged` plus `git checkout-index` (no overwrites). Nothing else was touched; the other worktrees may have the same issue.
8. `CLAUDE.md` still describes `npm run build` as a single-file build. The lead may want to update that line.
