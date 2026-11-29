# twin-play report (Round 3)
Date: 2026-11-28, follow-up 2026-11-29, speckle fix 2026-11-29
Branch: `twin/play` (commits on this branch only; nothing pushed); speckle fix on `twin/fix`

## Fix: colored speckles in WebKit (ios-play Blockers 1, branch `twin/fix`)
- [x] **Cause confirmed.** The twin uploaded `radialTexture()` from a 2D-canvas radial gradient. WebKit dithers that gradient per channel. When WebGL un-premultiplies the faint edge on upload, the dither turns into texels like `255,255,0,1`, `0,0,255,1` and `255,0,255,1`. Chromium reads the same texels back as `0,0,0,1`, so headless Chrome never showed the dots.
- [x] **No texture is drawn on a 2D canvas with transparency any more.** New helpers in `src/scene/fx.ts`:
  - `computedTexture(w, h, texel)` fills a `DataTexture` from a function. It uploads byte for byte, with linear filtering and mipmaps.
  - `softRectTexture(...)` computes a blurred rounded rectangle: coverage, then a separable Gaussian blur.
  - The alpha textures keep one color in every texel (white or black). Straight alpha then filters and mips exactly like premultiplied, with no fringe, and no material or shader had to change.
- [x] **Every canvas-made texture checked:**

  | Texture | Was | Now |
  | --- | --- | --- |
  | `radialTexture()` (`fx.ts`): lamp pool, floor light pools, car light pools and glow, diorama table, party sparkles | radial gradient to transparent (**the bug**) | `computedTexture`, same falloff curve |
  | `blobShadow()` (`fx.ts`): car contact shadows | canvas `filter: blur(14px)`, transparent | `softRectTexture`, one shared texture per strength (it used to make one per car) |
  | `shadowTexture()` (`eggs.ts`): diorama shadow | canvas `filter: blur(22px)`, transparent | `softRectTexture` |
  | `gradientTexture('wash' / 'apron')` (`garage.ts`): garage light wash, amber, apron | linear gradients to transparent plus a `destination-out` edge fade | `computedTexture`, same stops |
  | `gradientTexture('sky')` (`garage.ts`) | opaque gradient | `computedTexture` too, so the function has one path |
  | `backgroundTexture()` (`main.ts`) | opaque gradient | unchanged: it is opaque, so there is nothing to un-premultiply. The check below reads it back clean. |
- [x] **Chromium look unchanged.** All 32 shots, diffed against the previous commit: mean difference 0.004 to 0.032 levels, max 26 levels on a few edge pixels.
- [x] **Verified in WebKit:**
  - **New `npm run check:webkit`, also part of `npm run verify`.**
    - Lists every texture in the scene through the new `debug.textures()` hook. Uploads each one through WebKit's WebGL the way three.js does, reads it back, and fails on any faint texel (alpha 16 or less) with saturated color.
    - On the old code it fails: `radialTexture` has 5 speckle texels (`255,255,0,1 0,0,255,1 255,0,255,1`). On the new code, 8 textures read back with 0 speckles. The 34 KTX2 textures are skipped, since compressed data never goes through a canvas.
    - It writes `shots/webkit/textures.json` and `shots/webkit/preset-overview.png` (no page errors).
  - **Full-scene shots don't catch it:** Playwright's WebKit renders the old build without visible dots (it dithers far less than iOS Safari). The texture readback does catch it.
  - **iOS Simulator Safari** (iPhone 17 Pro, iOS 27.2), old and new builds side by side, same overview camera, mock panel hidden:
    - `shots/webkit/sim-before.png` and `sim-after.png` are the full screens.
    - `sim-lamp-before-after.png` (street lamp pool) and `sim-cars-before-after.png` (car pools and contact shadows; old on top) amplify color 10x. The red and green dots in the old build are gone in the new one.
- [x] **`npm run verify` passes:**
  - 80/80 tests.
  - WebKit textures clean.
  - Draw calls max 188 of 200 (184 with the party running).
  - Triangles max 950k.
  - `dist/` is 11.0 MB.
  - `shownMs` 1.11 s headless.
- **Setup change:** `npm run verify` now needs WebKit too: `npx playwright install chromium webkit` (README updated). `TWIN_BROWSER=webkit` switches the shared Playwright launcher in `scripts/lib.mjs` to WebKit.
- **Still visible but not this bug:** faint concentric rings in the lamp pool (8-bit alpha banding). They show in Chromium too, and are only noticeable with the 10x color boost.

## Follow-up from Aayush (2026-11-29)
- [x] **One-finger drag orbits; no panning.**
  - Drag across turns the azimuth; drag up and down sets the elevation (20 to 70 degrees, rubber band).
  - Momentum dies out in about 0.6 s.
  - On the first touch, the orbit target slides along the line of sight to the point nearest the building's center (room height), so the picture doesn't jump.
  - Pinch, the mouse wheel, zoom momentum and the zoom rubber band all scale about the building's center, which holds its exact place on screen (test: 0.0 pt).
  - Panning is gone: no one-finger pan, no two-finger pan in the 2D view, no pan momentum.
  - Two-finger twist still turns the azimuth.
  - Unchanged: double tap a zone to frame it (later orbits turn around that zone); double tap empty space to go back to the tab default; the rubber bands, the haptics (rigid at each zoom limit, light every 90 degrees) and `cameraMoved`.
  - New tests: the building center moves 3.3 pt during an orbit; the orbit target moves 0 m during a drag and its momentum; pinch keeps the center fixed.
- [x] **Surroundings** (`src/scene/surroundings.ts`), in the cozy style:
  - The ground: a grass yard, darkened softly along the walls; a concrete apron and short driveway from the garage door; a sidewalk and curb; a quiet street with lane dashes.
  - Eight round low-poly trees and ten bushes, all one instanced draw, plus instanced trunks.
  - A low rounded hedge around the lot, open at the driveway (112 instanced blocks, one draw).
  - A merged, vertex-colored mesh: the warm street lamp, a red mailbox at the end of the driveway, and a teal bike leaning on the front wall by the man cave. The lamp's glowing head and its light pool are two more draws.
  - The ground fades to nothing from 8 m to 24 m off the walls, so the building still reads as a diorama on the dark background.
  - Seven draw calls in all. Nothing casts or receives shadows or shows in the floor reflection.
  - It is left out of anchors, picking (device taps, car taps, long press) and the fly-to occluders. Tests: anchors cover exactly the 12 devices; taps on the driveway, two trees and the street send nothing; a double tap on the driveway recenters.
  - When the diorama lifts, the building rises off its lot and the yard stays on the canvas (`egg-diorama.webm`).
  - Disco spots now stop at the walls; before, they would have landed on the yard.
- [x] **Rerendered:** all 32 shots and all 19 clips (Round 2 and Round 3). The `gestures` clip now shows orbiting across and up and down, pinching toward the center, the twist and both double taps.
- [x] **`npm run verify` passes:**
  - 80/80 tests.
  - Draw calls: max 188 of 200 over all shots; 184 with the party running.
  - Triangles: max 950k of 1.2M.
  - `dist/` is 11.0 MB.
  - `shownMs` median is 1.05 s headless.
  - `shots.mjs` now closes its 3x shots page before timing loads. It was competing for the GPU and gave 9 s readings while the Mac was loaded (load average about 45).
- **Not verified on device:** how the orbit feels on the phone (speed: 0.006 rad per pt across, 0.004 up and down).

## Done-when checklist
- [x] **`npm run verify` passes with the new tests.**
  - Typecheck, build and contract check pass.
  - 80/80 bridge tests pass (43 from Round 2, 37 from Round 3 and the follow-up; `twin/shots/tests.json`).
  - All 32 shots render and every budget holds. Last run: `verify passed`.
- [x] **Every clip and shot exists and matches section 9.**
  - 11 new clips are in `twin/shots/motion/`: `sheet-drag-zoom`, `gestures`, `tab-cameras`, `preview-garage`, `preview-brightness-color`, `egg-car-rev` (each car from behind, then all four), `egg-comfy-couch`, `egg-party`, `egg-diorama` (with tilt sweeps), `login-dolly`, `reduce-motion-eggs`.
  - 7 new shots at 1206 x 2622 are in `twin/shots/`: `tab-camera-devices`, `tab-camera-glow`, `tab-camera-moods`, `tab-camera-climate`, `egg-party-peak`, `egg-diorama-float`, `preview-garage-15`.
  - I checked frames from every clip. Deviations and choices are listed below.
- [x] **Budgets hold, including during the party egg.**
  - Draw calls: max 188 of 200 over all shots, surroundings included.
  - With the party running, measured with the ball down and the spots and chase at full (`stats.json` > `party`): max 184.
  - Triangles: max 950k of 1.2M.
  - `dist/` is 11.0 MB of 40 MB.
  - `shownMs` median is 1.05 s headless on the M1 Pro.
  - The diorama blur pass adds 1 draw call, and only while the toy is up.
- [x] **`npm run build:ios` still works.** It copies `dist/` into `ios/HomeDT/Resources/twin/`, which git ignores.
- [x] This report.

New tests (in `npm run verify`):
- **Brief items:**
  - An interactive viewport applies within one frame: the band and lens shift match the insets exactly on the next render.
  - `cameraMoved` turns true on a pan and back to false on a double tap on empty floor.
  - Every egg sends `egg` start and end and the listed haptic: heavy x3 at 90 ms (Taycan soft x2), soft, success, light on lift and rigid on landing.
  - A `preview` followed by a `state` hands over without a jump (light and garage).
  - During all eggs and previews, the only outbound types are `haptic`, `egg`, `want`, `cameraMoved`, `anchors` and `log`.
- **Extra coverage:**
  - Anchors arrive at about 30 per second during a real-time sheet drag.
  - Pulling below peek zooms in, stays at or under 1.15x, and settles.
  - The Glow tab camera, and the Moods drift.
  - Orbit momentum dies out in about 0.6 s, and the orbit target never moves (no panning).
  - One light haptic per 90 degrees of rotation.
  - Parallax moves anchors at most 4.8 pt (the limit is 6).
  - The car rev's 3 s cooldown.
  - Ending the party early with a second shake.
  - Rigid haptic once at the zoom limit.
  - Both ways to drop the diorama.
  - The garage preview stops at 15% and bounces back.
  - `want` tilt turns off and on with Reduce Motion.

## What changed (all in `twin/`)
- **Bridge 1.3** (`src/bridge.ts`, `src/main.ts`):
  - Handles `viewport.interactive`, `preview`, `tilt` and `shake`.
  - Sends `haptic`, `want`, `egg` and `cameraMoved`.
  - `debug.sent()` records every outbound message for the tests.
- **Sheet drives zoom (9.2)** (`src/camera.ts`):
  - Interactive insets snap in the same frame.
  - Below peek, the model zooms in up to 1.15x (tanh over about 70 pt).
  - The last message settles with spring (0.6, 0.9), or (0.3, 1.0) with Reduce Motion.
  - Anchors run on a fixed 30 per second cadence. Round 2 dropped to about 20 at 60 Hz.
- **Play gestures (9.3, revised in the follow-up)** (`Gestures` in `src/camera.ts`):
  - One-finger orbit, pinch toward the building's center and two-finger twist all have momentum that is gone in about 0.6 s. No panning.
  - Rubber bands: zoom past 6 m and past the diorama threshold, elevation past 20 to 70 degrees.
  - Haptics: rigid once at each zoom limit, light every 90 degrees.
  - Double tap a zone to frame it (light haptic); double tap empty floor or the background to go back to the tab default (light haptic).
  - Long press at 0.6 s; pinch out and hold 0.5 s for the diorama.
  - Gesture time is the animation clock, so `debug.touch` scripts touches that replay exactly.
- **Parallax:**
  - `want {tilt}` is on while the page is visible and Reduce Motion is off.
  - The camera turns up to 2 degrees, eased over about 0.3 s.
  - The angle is capped each frame so no visible pin moves more than 6 pt (80% of that, for margin).
- **Tab cameras (9.4)** (`CameraRig.tabView`):
  - Devices: overview.
  - Glow: the man cave box, 2.9 m high so the string lights fit.
  - Moods: overview pulled back 10%, drifting ±8 degrees on a 12 s loop. The drift is off with Reduce Motion.
  - Climate: the back-right corner between the thermostat and the air monitor, with the floor for the haze.
  - Every tab switch glides (0.9 s) to that tab's default.
- **Live previews (9.5)** (`src/scene/devices.ts`, `src/scene/garage.ts`):
  - Lights: brightness, color and warmth follow at once (0.05 s smoothing, no throttle).
  - Strip color: follows the thumb, then a bright band runs along the strip when Home Assistant confirms (motion 17's sweep, see choice 6).
  - Thermostat: `temperature` drives the heater glow and the Climate shimmer.
  - Volume: `volume_level` on the soundbar or the TV pulses the soundbar line.
  - Garage: `current_position` lifts the door up to 15%, with more daylight leaking under it. On clear it drops back on spring (0.32, 0.55) and bounces about 2% off the floor. A real position takes over from wherever the door is.
  - Clearing any preview returns to the last real state in 0.3 s (motion 13).
- **Easter eggs (9.6)** (`src/eggs.ts`, `src/scene/cars.ts`):
  - **Car rev:**
    - Three taps on the same car within 1.2 s; 3 s cooldown per car.
    - Headlights flash twice and the taillights glow.
    - The body squats 2 degrees about the rear axle and rebounds on spring (0.42, 0.42).
    - Grey exhaust puffs drift back and up.
    - Flavors: the BMWs double flash twice, the Revuelto spits a flickering orange flame from its center outlet, and the Taycan has no exhaust and sweeps a blue band along its light bar (shader on its taillight).
    - The particles are two instanced draws, drawn only during a rev.
  - **Comfy couch:**
    - Long press 0.6 s on the couch.
    - The 8 seat cushions and the pouf squash, and the 7 throw pillows hop, one after another along the U with a 60 ms stagger, on spring (0.35, 0.5).
    - The three plants wiggle, the string lights twinkle in a wave, and 22 warm sparkles rise.
    - All of it except the sparkles is vertex and fragment shader work on the existing merged meshes (pieces are found by connected components at load), so it adds no draw calls.
  - **Party:**
    - Starts on `shake`.
    - A faceted mirror ball on a rod lowers 1.2 s over the man cave and spins.
    - Its spots land on every lit surface (walls, floor, couch, car paint) through the Look shader patch, with no extra draws.
    - Device lights and the strip run a rainbow chase for 8 s, then the ball rises.
    - A second shake ends it early from wherever the ball is.
  - **Toy diorama:**
    - The building lifts 2.6 m on a spring, floats, and tilts up to 8 degrees with `tilt`.
    - A soft shadow and a faint lit pool appear on the canvas, and a tilt-shift blur pass softens the top and bottom.
    - A tap anywhere, or a pinch to zoom back in, drops it with a bounce.
    - It is done by moving the camera and the ground by the inverse model pose, so the model, the reflection and the pins stay consistent.
  - **Reduce Motion:**
    - Car rev: lights flash only.
    - Comfy couch: twinkle only.
    - Party: the ball fades in and out, the spots don't move, and the light hues are static.
    - Diorama: lifts without float or tilt.
- **Premium motion (9.7):**
  - Every flight now eases in: the 0.9 s curve multiplied by a 0.2 s smoothstep, with no overshoot.
  - The first `init` puts the camera in a high, wide login pose. The first `camera` message (`overview` after sign-in) is one 1.7 s ease-in-out dolly into the Devices framing (`login-dolly.webm`).
  - Light ramps already reach bloom and floor pools; the new previews and the party use the same ramps.
  - Anchors stay stable: rounded and only sent on change.
- **Bug fix (from Round 2):** device picking also hit the big invisible floor light pools and cones, so a tap on the floor or a car under a light sent `tap` for that light. Taps now pick only hitboxes and fixtures.
- **Mock panel** (`src/mock.ts`):
  - A sheet drag slider (insets every input, snaps to a detent on release) and a Sweep button.
  - Preview sliders: garage knob (releasing past 85% opens the mock door), brightness, warmth, strip color, thermostat and volume, plus Fail (clear all).
  - Pitch and roll tilt sliders, and Level.
  - Shake, Rev per car, Couch and Diorama buttons.
- **Scripts:**
  - `test.mjs`: the Round 3 section.
  - `shots.mjs`: the 7 shots and `stats.json` > `party`.
  - `record.mjs`: the 11 clips, built from per-frame message tracks and scripted touches.
  - `verify.mjs`: the party budget checks.
  - `lib.mjs`: `stage` resets eggs and tilt and supports `tabCamera` and `login`.

## Choices where design.md is silent or I deviated
1. **`camera overview` is Recenter to the current tab's default** (9.4). On Devices that is the overview. During the login pose it plays the login dolly. See Contract requests.
2. **The diorama threshold is the outer zoom limit,** 1.15x the overview distance. It was 1.1x in Round 2, and Moods' pulled-back default (1.1x) has to sit inside it. "Pinch in to drop it back" is read as pinching to zoom back in (fingers apart), since the lift came from zooming out.
3. **Peek for the pull** is the smallest settled bottom inset the app has sent. Until one arrives it is 266 pt on the 874 frame.
4. **`cameraMoved` ignores app-driven fly-tos.** While a card's fly-to is up, it reports the framing the camera will return to, so Recenter doesn't flash during the card flow. App presets other than the tab default count as moved; the login pose and the diorama do not.
5. **Rotation haptics** count quarter turns from where the play started, not from north.
6. **Strip color confirm:** the strip already shows the new color, so the sweep plays as a bright band travelling from the end nearest the camera. It doesn't jump back to the old color and sweep again. If the preview is cleared first, the normal motion 17 sweep plays when the state arrives.
7. **Car rev:**
   - "BMWs get a double flash" means two double flashes.
   - The Taycan's red tail glow is held at 30% during its rev so the blue sweep reads (at full red it blends to pink).
8. **Couch backrests** are welded together in the model, so they squash slightly as one piece. Only the seats, the pouf and the pillows bounce one after another.
9. **A double tap on a car does nothing.** Its taps count toward the rev instead of framing the parking.
10. **Spots and bounce stay out of shadows and reflections.** The squat and the couch bounce don't move shadow maps or the floor reflection, and the lamp halos don't follow the 2 degree squat. None of this is visible at this scale.
11. **The diorama blur pass** compiles on the first frame, so the first lift doesn't stall.

## How to rerun the proof
```bash
cd twin && npm install && npx playwright install chromium webkit
npm run verify      # typecheck, build, contracts, 80 tests, WebKit textures, 32 shots, budgets incl. the party (about 2.5 min)
npm run record      # all 19 clips (Round 2 and 3) into shots/motion/ (about 1.5 min)
npm run record -- egg-party gestures   # one or more clips by name
npm run build:ios   # folder for the app
npm run dev         # mock panel: Sheet drag, Preview, Tilt and Eggs rows
```

## Contract requests
1. **`camera`** (`contracts/bridge-protocol.md`, App -> twin):
   - Proposed text: "`overview` is also Recenter: the current tab's default camera (design 9.4), which is the overview on Devices."
   - This is how the twin behaves now.
2. **`preview` attributes:** list the fields the twin reads, so ios-play sends the same shapes.
   - Lights: `brightness` (0 to 255), `rgb_color`, `hs_color`, `color_temp_kelvin` or `color_temp`.
   - Garage: `current_position` (0 to 100; the twin caps the lift at 15).
   - Thermostat: `temperature`.
   - `soundbar` or `tv`: `volume_level` (0 to 1).
3. **Login (9.7):**
   - Proposed text: "After the first `init` the twin holds a high, wide login pose until the first `camera`, `focus` or `select`. Send `camera overview` after sign-in, and right after `init` when already signed in."
   - A `tab` message during the login pose only records the tab.
4. **Round 2's `mood` clear request** is still open. The twin still accepts `name: "none"`.

## Blockers and questions for Aayush
1. **Needs your iPhone with the ios-play build** to judge on the device:
   - tilt parallax and diorama tilt from Core Motion (the signs of pitch and roll may need flipping);
   - shake detection;
   - haptic timing;
   - the 2 s first-frame target, which is still not measured on the phone.

   Headless runs can't show any of these.
2. **Evidence weighs about 40 MB in git:** 45 MB of clips at 2x across both rounds, plus the re-rendered PNGs. Say if you'd rather keep the clips out of git.
3. **The couch bounce is subtle from the overview.** It reads best in the man cave framing (`egg-comfy-couch.webm`). Say if you want it bigger.
