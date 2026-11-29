# twin-integration report (Round 2)
Date: 2026-11-28
Branch: `twin/integration` (commits on this branch only; nothing pushed)

## Done-when checklist
- [x] `npm run verify` passes: typecheck, build, contract check, 43/43 bridge tests (`twin/shots/tests.json`), 25 shots, every budget. Last run: `verify passed`.
- [x] All four real cars sit in their bays with their own colors: M5 grey (car_1), X5 white (car_2), Taycan pastel blue (car_3), Revuelto orange (car_4). `debug.cars()` reports no placeholders. Lit lights work (`cars-welcome-blink`, `co-danger`, `garage-open-welcome.webm`, `co-hazard.webm`). Per Aayush's mid-round note, every car is parked nose out, facing the garage door, centered in its bay (`preset-top`, `preset-garage`, `preset-parking`).
- [x] Framing tests pass at all three detents. The fit is computed independently in `scripts/test.mjs`: the building sits inside the band with a 4% margin and fills 92.0% of the limiting dimension at peek, half and full (`stats.json` > `framing`). The building fills the visible band in `tab-devices`.
- [x] All 25 shots and 8 clips exist in `twin/shots/` and `twin/shots/motion/`. They match design.md section 5; deviations are listed below.
- [x] Budgets met with the cars: max 183 of 200 draw calls (full frame: shadows, reflection, bloom and post included; overview idle 177), max 935k of 1.2M triangles, `dist/` 10.9 MB of 40 MB. `shownMs` is recorded in headless Chrome on the M1 Pro: median 1.0 to 1.5 s across runs (samples 0.9 to 2.1 s; the Mac was shared with the dev hub). The iPhone 2 s target is not measured yet.
- [x] `npm run build:ios` still copies the folder (index.html, `assets/` with the basis transcoder and the four car `.glb`, `models/`, `env/`) into `ios/HomeDT/Resources/twin/` for `homedt://twin/`.
- [x] This report.

## Aayush's mid-round requests
- **Cozy art direction.** In `twin/model/build_warehouse.py` (rebuilt with `npm run model`):
  - Warmer palette: walls, floor and bathroom.
  - Brighter terracotta velvet couch with softer cushions.
  - Thicker cream rug with large rounded corners, and rounder TV stand and media wall.
  - Props: colored cushions, a knit throw over the couch arm, a mustard pouf, three potted plants, two strands of warm string lights, a side table with a glowing lamp, books and a mug, a framed print, and a warm cove glow under the couch.
  - Props share three vertex-colored materials plus one emissive `warm_glow`, so they cost about 5 draw calls.
  - The practical lights are warmer too: the parking lights went from 3800 K to 3000 K, and the idle LED strip is amber.
  - The print hangs on the right wall and fades with it.
- **Square light patches (fixed).** The blocky patches near the X5 and the garage door were floor reflections of the rectangular high-bay light lenses, not the light pools. The lenses now glow (bloom) but stay out of the reflection pass, so only the soft round pools light the floor. You can see it in `tab-devices`.
- **Black bars in front of the car noses (fixed).** These were the two ceiling-hung parking high bays (black bodies, 1.4 m long), seen from above once the roof fades. They are now visible from inside the building and fade out with the roof when the camera is above it; a selected one stays visible. Their light and soft floor pools are unchanged, and the man cave pendant is unchanged (`preset-top`, `tab-devices`, `co-danger`).
- **Cars nose out (done).** All four cars face the front wall. The headlight pools sit between each nose and the door (shortened for the front bays so they stay inside the building), and the taillights face the back wall. All shots and clips were re-rendered after this change.

## What changed (all in `twin/`)
- **Cars** (`src/scene/cars.ts`):
  - The four `.glb` load in parallel with the warehouse, using the meshopt and KTX2 decoders. The transcoder ships in `assets/`.
  - Each car is flattened to one mesh per material, since parked wheels never turn (17 primitives down to about 10 per car).
  - A merged low-poly proxy (the warehouse placeholder, scaled to the real car) draws only into shadow maps and the floor reflection. The proxy is what brought triangles from 1.92M down to 0.93M.
  - Lamps use `userData.emissive` and `emissiveIntensity` from the files.
  - `CarRig.setLights(head, tail)` and `blink('welcome' | 'hazard')`. Halos and floor pools for all cars draw as two instanced meshes.
  - The welcome blink runs when the garage starts opening; the hazard pulse runs during CO warn or danger.
- **Framing** (`src/camera.ts`):
  - New camera rig. A lens-shifted camera centers the visible band, and an exact closed-form fit places the building with a 4% margin.
  - Insets ease on a SwiftUI-equivalent spring (0.6, 0.9).
  - Fly-tos take 0.9 s on cubic-bezier(0.32, 0.72, 0, 1) and frame the device at 40% of the band height; clearing returns in 0.7 s.
  - The `top` preset is the 2D view. Default camera: FOV 40, azimuth 35, elevation 38.
  - Custom gestures replace OrbitControls.
- **Bridge 1.2** (`src/bridge.ts`, `src/main.ts`):
  - `viewport`.
  - `prefs.reduceMotion`: camera cuts behind a 0.25 s dissolve (a copy of the last frame faded over the new one).
  - `status`: offline desaturates 40% in post and holds device lights (states are stored and applied on reconnect).
  - `shown`: sent after the first presented frame with the warehouse and all four cars.
  - `anchors`: 0.9 m above each device, hidden off screen or inside the inset bands, sent once after `init`, then at most 30 per second while anything moves.
  - Everything loads in parallel, and shaders compile with `compileAsync` before the first frame.
- **Tab looks** (`src/look.ts`), cross-fading over 0.6 s (0.3 s with Reduce Motion). Lit materials get a small shader patch that desaturates and darkens only non-emissive light.
  - Glow: ambient and key at 35%, 60% desaturation, 30% darker, bloom 0.9, light cones.
  - Moods: 70% light, with two mood-colored lights orbiting the man cave on a 12 s loop.
  - Climate: 80% light, CO-tinted 0.6 m haze (6%, 14%, 24%), and a screen-space heat shimmer over the projected heater area while heating.
- **Action looks** (`src/scene/devices.ts`, `fx.ts`, `garage.ts`):
  - Lights ramp 0.35 s ease-out on and 0.25 s ease-in off; brightness changes take 0.2 s linear.
  - A strip color change sweeps along the strip from the end nearest the camera.
  - The TV screen shows a cool blue gradient at 0.8; the soundbar is a steady emissive line.
  - The garage door reaches each reported position in 1 s, linear, with an amber wash while moving and a daylight wedge.
  - Motion shows a single #FFD166 ring over 1.2 s.
  - A selected camera shows a 20% white frustum.
  - A selected device gets a 2 pt outline plus a rim in its device color, and everything else darkens 15%.
  - The mood wave travels from the man cave over 1.2 s; devices change as it passes.
- **Mock panel** (`src/mock.ts`): rows for states, devices, tab, sheet (none, peek, half, full, Reduce Motion, online), camera (all five presets, select next, clear), and the five moods plus none. Every control goes through the bridge.
- **Scripts:**
  - `test.mjs` (new; `npm run test`): uses a fake native handler so the page behaves as in the app.
  - `shots.mjs`: the 25 named shots, plus `stats.json` with draw calls, triangles, folder bytes, `shownMs` and framing.
  - `record.mjs`: the 8 clips.
  - `verify.mjs`: adds the tests and the new checks.
- `vite.config.ts`: `optimizeDeps.exclude: ['three']`. Without it, `npm run dev` never got past loading: Vite's pre-bundling moved the KTX2 transcoder path and the dev server answered with `index.html`.
- Round 1 shots and clips were removed; the Round 2 set replaces them.

## Choices where design.md is silent or I deviated
1. **Azimuth 35** is measured from the front wall's outward normal toward the left (front-left corner). At peek the building is limited by width: it fills 92% of the width and about 56% of the band height.
2. **Pinch zoom** is 6 m to max(40 m, 1.1x the overview distance), in 40 degree lens meters. Fitting the building in the peek band needs about 69 m, so a hard 40 m cap would make the overview impossible to reach by pinching.
3. **Elevation control:** two-finger rotate turns azimuth only; a two-finger vertical drag tilts within 20 to 70 degrees (Maps style). Mouse: drag pans, wheel zooms, right-drag rotates.
4. **`top`** is a 1 degree lens from about 1.4 km straight down (orthographic within 0.4%). This keeps one camera through the whole post chain, and the switch is a smooth dolly zoom.
5. **Fly-to framing:**
   - Small devices are framed at least 1.2 m across, so a thermostat at 40% of the band still shows context.
   - The approach angle swings up to 80 degrees until no car or furniture blocks the device.
   - The garage door is framed from inside, over the front bays.
   - The camera is framed side-on, so its frustum reads.
6. **Fog** starts 25 m beyond the orbit target, not 25 m from the lens, so zoomed-out views don't fog the building.
7. The Round 1 **idle drift** is removed: it kept anchors streaming forever.
8. **Mood palettes** are two colors from the design tokens: Party pink and violet; Movie blue and violet; Focus light blue and `lightCool`; Night orange and `lightWarm`; Away grey and `idleCool`. A `mood` named `none` (or empty) clears the active mood.
9. **Bloom** follows 5.1: threshold 0.8, intensity 0.6 (0.9 in Glow).
10. **Reduce Motion** extras:
    - Car hazards hold steady amber instead of pulsing.
    - The welcome blink becomes one soft glow.
    - The garage door jumps between positions behind a 0.3 s dissolve.
11. **Known nit:** in `glow-strip-sweep.webm`, the TV screen briefly shows a lavender tint for about half a second during the first color sweep. It is not visible at rest in any shot, and I didn't find the cause.

## How to rerun the proof
```bash
cd twin && npm install && npx playwright install chromium
npm run verify      # typecheck, build, contracts, 43 tests, 25 shots, budgets (about 2 min)
npm run record      # 8 clips into shots/motion/ (about 30 s)
npm run model       # optional: rebuild the warehouse and props in Blender (about 1.5 min)
npm run build:ios   # folder for the app
```

## Contract requests
1. **`mood` clear** (`contracts/bridge-protocol.md`, App -> twin, `mood` row). The twin already accepts this. Proposed text: "`name: "none"` (or an empty name) clears the active mood; the Moods tab drift fades out." Today the protocol has no way to say "no mood active", and design 5.2 asks for a neutral look in that case.
2. **No layout change needed for the cozy look.** The props live in `twin/model`, and the 12 x 18 m building reads fine. If props should later be movable data rather than model geometry, a follow-up could add `furniture` types `plant`, `side_table` and `pouf` to `layout.schema.json`.

## Blockers and questions for Aayush
1. **iPhone timing.** `shown` takes 1.0 to 1.5 s headless on the M1 Pro with about 6 MB of cars; the 2 s iPhone target needs a device run in the app.
2. **The ios session** can use the new messages as specified. The twin draws pins at `anchors` only; it does not draw its own pins. The mock panel's sheet insets (62/266, 62/539, 62/768) assume the 402 x 874 frame from design 2.1 and 2.2.
3. Evidence adds about 32 MB to git: 25 PNGs at 1206 x 2622 (about 20 MB) and 8 WebM clips (about 12 MB).
