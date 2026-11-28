# Brief: twin-scene (Round 1)

Branch `twin/scene`, worktree `WarehouseDT-twin`. Read `docs/prompts/round1/README.md` first (shared rules), then `CLAUDE.md`, `contracts/layout.json`, `contracts/devices.json`, `contracts/bridge-protocol.md`, `twin/README.md` and the current `twin/src/`.

## Context

The twin is the 3D warehouse that fills the iPhone app's screen behind a Find My style sheet. Today it's a grey-box blockout and looks bad. Replace it with a detailed, art-directed **mesh** scene (no Gaussian splats) lit like an Apple product render, with an animation for every device change. The app hosts it in a `WKWebView` and talks to it only through the bridge.

You own `twin/` except `twin/cars/` (the twin-cars session builds the car models there in parallel). Use placeholder cars until real ones land.

## Target look

Moody, premium, clean. Dark blue-black surroundings, polished concrete that softly reflects the lights, warm practical lights, saturated LED glow, crisp silhouettes. Think a product shot of the whole room: no clutter, no noisy textures, everything readable at phone size.

## 1. Warehouse model (Blender, scripted)

Write `twin/model/build_warehouse.py`, run headless with `blender -b -P twin/model/build_warehouse.py -- --layout contracts/layout.json --out twin/public/models/warehouse.glb`. Install Blender with `brew install --cask blender` if missing. The script must rebuild the whole scene from `layout.json` so dimensions stay true when real measurements arrive.

- **Units and axes:** meters. Convert to glTF Y-up on export. Layout x stays x; layout z (toward the back) becomes glTF -Z, matching `twin/src/scene/coords.ts`.
- **Shell:** walls 0.2 m thick, beveled edges (2 cm). Exterior walls get a node name `wall_front`, `wall_back`, `wall_left`, `wall_right` so the app can fade them.
- **Roof:** steel trusses every 3 m and a corrugated metal ceiling, dark and low-detail.
- **Floor:** polished concrete, very subtle variation, roughness about 0.35, painted parking bay lines (white, slightly worn).
- **Garage door:** slatted roll-up door in the front opening from `openings`. Each slat a separate node `garage_slat_00`, `garage_slat_01`, ... under `garage_door`, plus a roll drum `garage_drum`. Slats about 0.3 m tall.
- **Man cave:** velvet U couch matching `furniture.u_couch` (open side toward the garage), rug, TV wall panel and TV stand from `tv_stand`, console on the stand, coffee table, speaker on a stand, LED channel under the stand (`led_tv_stand`).
- **Bathroom:** walls 2.6 m with a door on the warehouse side, simple and closed.
- **Wall lights and ceiling fixtures** at each light device position, as mesh fixtures named `fixture_<deviceId>`.
- **Device anchors:** an empty node `anchor_<deviceId>` at each device position from `devices.json`, so the app can pin glass pins to them.
- **Baking:** bake ambient occlusion and a soft base lightmap (Cycles, low samples with denoise, 1024 or 2048 atlas) into a second UV set for the static meshes. Dynamic lights stay real-time on top.
- **Compression:** `gltf-transform` (add `@gltf-transform/cli` as a devDependency): dedup, prune, weld, meshopt, and KTX2 textures (UASTC for normals, ETC1S for color). Keep `twin/model/README` style notes inside the script header, not a new doc.

## 2. Build as a folder, not one file

- Drop `vite-plugin-singlefile`. `npm run build` writes `dist/` (index.html plus assets including models, KTX2 transcoder and meshopt decoder, all local, no CDN).
- `npm run build:ios` copies `dist/` into `ios/HomeDT/Resources/twin/`. The app will serve it via a custom URL scheme (`homedt://twin/`); in your report, ask the ios session to add that handler under Contract requests or Blockers.
- Loaders: `GLTFLoader` with `KTX2Loader` and `MeshoptDecoder`, decoder files bundled in `dist/`.

## 3. Cars

- Read `contracts/layout.json` `parking[]`: each bay has `model` and optional `color`.
- If `twin/cars/<model>.glb` exists, load it; otherwise load a neutral placeholder car of the right footprint (a clean, rounded sedan or SUV silhouette you model in the Blender script, not a box).
- Expose `CarRig` per bay: `setLights({ head: 0..1, tail: 0..1 })`, `blink(pattern: 'welcome' | 'hazard', durationMs)`. Drive the `headlight` and `taillight` materials by name (the twin-cars session will use exactly those names).
- Place each car on its bay center, facing the back wall (nose toward +z), wheels on the floor.

## 4. Lighting and rendering

- `WebGLRenderer` with sRGB output, AgX or ACES filmic tone mapping, exposure tuned per state.
- Environment: a small CC0 studio HDRI (Poly Haven, 1k) prefiltered with PMREM, low intensity, for reflections on paint and floor.
- Real-time lights: at most 6 dynamic lights, no more than 2 casting shadows. Lights beyond that are faked with emissive fixtures plus floor light-pool decals (additive radial textures) whose color and strength follow the device.
- Selective bloom only on emissive things: LED strip, TV screen, car head and tail lights, pins, fixtures. Use the `postprocessing` library (pmndrs) with a selection, plus SMAA. Keep bloom subtle in idle and stronger in party.
- Floor reflections: try a low-resolution planar reflector or screen-space reflections at half resolution; drop it if it breaks the budget, and rely on the HDRI plus light pools.
- Adaptive quality: cap device pixel ratio at 2; if frame time stays above 18 ms for 2 seconds, drop to 1.5 and disable reflections.

## 5. Animations (each must be visible in a shot or clip)

| Trigger | Animation | Feel |
| --- | --- | --- |
| Garage opening/closing or position change | Slats roll up into the drum one after another, following the real position; a cool daylight wash spills across the floor from the opening as it rises | 4 to 6 s full travel, smooth |
| Garage starts opening | All cars blink head and tail lights twice (welcome) | 1.2 s |
| CO at 30 ppm or more | Cars pulse hazards slowly; red haze rises over the floor | loops while active |
| CO 9 to 29 ppm | Amber haze, no hazards | fades in over 1 s |
| Light on/off, color or brightness change | Fixture glow, real light and floor pool fade to the new color | 0.6 s |
| LED strip effect | Pattern travels along the strip (rainbow, pulse, chase) | continuous |
| TV on | Screen shows a slow moving gradient and lights the couch faintly | continuous |
| Soundbar on | Subtle pulse with volume | continuous |
| Heating | Heat shimmer over the floor near the thermostat, warm tint | continuous |
| Motion detected | Ripple ring on the floor under the sensor | 1.5 s per ring while on |
| Camera | Faint scanning cone sweeping a few degrees | continuous, very subtle |
| Mood (bridge `mood`) | Color wave rolls from the man cave across the floor, then lights settle to the mood | 2 s |
| Select / focus | Camera flies to the device on a smooth curve; device gets a soft rim highlight | 1.2 s |
| Idle | Very slow orbit drift after 20 s without touch | barely noticeable |
| Wall between camera and target | Wall fades to 15% opacity | 0.3 s |

Animations must be time-driven by one clock so shots can freeze time (see Shots).

## 6. Camera

- Fit the whole building into any aspect ratio with a 4% margin (compute from the building's projected bounding box, not a fixed distance).
- Presets: `overview` (3/4 view from the front right, high), `man_cave`, `garage` (from inside looking at the door), `parking`. Smooth spring-like transitions.
- Touch: one-finger orbit, pinch zoom, two-finger pan, with sensible limits (never under the floor or through the roof).

## 7. Keep working

- Bridge v1 behavior keeps working (init, state, states, mode, place, focus, tap, placed, ready). v1.1 messages (`tab`, `camera`, `select`, `mood`, `layer`, `anchors`) may be stubs, but implement `camera` and `mood` since you need them for shots.
- The browser mock panel keeps working and gains buttons for every state used in shots.
- Edit-mode placement keeps working on the new floor mesh.

## 8. Debug hooks

`window.__twin.debug` with:
- `stats()`: draw calls, triangles, textures, geometries, programs (from `renderer.info`), plus current frame time.
- `frameFits()`: true if the building's projected bounds sit inside the view with the 4% margin.
- `setTime(seconds)` and `pause()`: freeze the animation clock for deterministic shots.
- `setState(name)`: apply a named scenario (`idle`, `party`, `garage_open`, `co_alert`, `night`).

## 9. Shots, clips, verify

- `npm run shots`: Playwright with headless Chrome renders presets `overview`, `man_cave`, `garage`, `parking` x states `idle`, `party`, `garage_open`, `co_alert`, `night` at 1179x2556 (device scale 3) into `twin/shots/<preset>__<state>.png`, with time frozen at a fixed value per state.
- Writes `twin/shots/stats.json`: draw calls, triangles, folder bytes of `dist/`, gzip bytes, `frameFits` at 9:19.5, 3:4 and 16:9, and per-shot render time.
- `npm run record -- <animation>`: 4 to 6 s WebM clips into `twin/shots/motion/` for garage, welcome blink, hazard, light change, strip effect, mood wave, fly-to.
- `npm run verify`: typecheck, build, `check:contracts`, shots. Exit non-zero on any budget breach.

## Budgets

| Metric | Budget |
| --- | --- |
| Draw calls (overview, idle) | 200 max |
| Triangles (with placeholder cars) | 1.2M max |
| `dist/` folder | 40 MB max |
| Shot render, headless | under 10 s each |
| iPhone frame rate | 60 fps (verified in Round 2 on device) |

## Done when

- [ ] `npm run verify` passes with no budget breach.
- [ ] `frameFits` is true at 9:19.5, 3:4 and 16:9.
- [ ] 20 shots committed; overview idle looks like a product render (no default grey, no boxy furniture, readable at phone size).
- [ ] Every animation in the table has a clip or a shot that shows it.
- [ ] Cars load from `twin/cars/` when present and fall back to placeholders.
- [ ] Bridge v1 still works; `camera` and `mood` implemented.
- [ ] Report at `docs/reports/twin-scene.md`, including the custom URL scheme request for the ios session.

Commit on `twin/scene` only. Never push. Stop and report when done or blocked.
