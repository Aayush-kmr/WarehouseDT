# twin-perf report
Date: 2026-11-29
Branch: `twin/perf` (one commit, nothing pushed)

## Result on the iPhone 15 Pro (Safari, `?perf=1&auto=1`, same Wi-Fi as the Mac)

Before is the iOS session's Release app run (`WarehouseDT-ios/ios/shots/device/perf-fixed.log`). After is Safari on the same phone, measured by the new on-screen readout, which posts every sample back to the dev server (`twin/shots/device/safari-perf.jsonl`, 426 lines, sessions `hwtq8r` and `hipm7o` phone tier, `f32bpz` full tier).

| | Before (app, full pipeline) | After, phone tier (Safari) | Target |
| --- | --- | --- | --- |
| Idle | 33 fps, GPU 87%, frames drawn all the time | **0 frames drawn** (asleep) | GPU near 0 |
| Orbit | 25 fps | **58 to 60 fps** | 60 |
| Sheet drag | 24 fps | **60 fps** | 60 |
| Party | 24 fps | **60 fps** | 50+ |
| Frame cost | 43 to 49 ms (frame interval) | **10 to 13 ms** submit to GPU done (fence), at 1.35x | 14 ms or less |
| Pixel ratio | 1.5 (adaptive dropped from 2) | 1.25 start, holds 1.35 to 1.45 | 1.0 to 1.25 start |
| Draw calls | 171 | 127 (131 in the party) | fewer |
| Triangles | 872k | 341k | cars ~60k each |
| Shader programs | 120 | 59 at load, 60 after every flow | fewer |

- **Same-run comparison on the phone, full tier** (desktop pipeline plus the new render on demand): 0 frames idle, orbit 57 to 60 fps, party 46 to 52 fps, frame cost 15 to 34 ms at 1.5x. So the phone tier, not render on demand alone, is what reaches 60 during the party.
- **Frame interval vs frame cost.** Safari runs `requestAnimationFrame` at 60 Hz, so the interval can't go under 16.7 ms. The readout's `gpu` value (and `stats().gpuMs`) is the real cost per frame: a WebGL fence after each third frame, polled until the GPU is done. It is accurate under budget and an upper bound over it.
- **Not measured: thermal state and GPU %.** Safari can't read either. The idle number that matters (no frames drawn) is measured. GPU % and thermal state after 5 minutes need an Instruments run of the app: see Contract requests.

## Headless numbers (`npm run perf`, `twin/shots/perf*.json`)
iPhone 15 Pro sized view (393 x 852 points), GPU-synced, headless Chrome on the M1 Pro. Compare these run to run, not with the phone.

| ms per frame | idle | orbit | sheet | party | climate | idle frames in 3 s |
| --- | --- | --- | --- | --- | --- | --- |
| Before, 2x (`perf-before-dpr2.json`) | 10.5 | 10.5 | 10.3 | 12.0 | 10.7 | 180 (32,760 draws) |
| Step 1, render on demand (`perf-step1.json`) | 10.3 | 9.1 | 9.2 | 11.8 | 9.6 | **0** |
| Step 2, phone tier (`perf-step2.json`) | 3.0 | 3.0 | 3.0 | 3.0 | 3.1 | 0 |
| Final, phone tier (`perf.json`) | 3.5 | 2.9 | 2.8 | 2.9 | 3.4 | 0 |
| Final, full tier (`perf.json`) | 10.5 | 10.8 | 9.8 | 12.6 | 13.4 | 0 |

(Step 2 used a first, more aggressive car LOD at 296k triangles; the final LOD keeps 341k because it looked wrong, see step 3.)

## What changed, in the order asked

### 1. Render on demand (`src/clock.ts`, `src/main.ts`)
- [x] `clock.wake(until)` keeps frames coming until a clock time, then a 0.25 s tail, then nothing. Every `Fade`, `ColorFade` and `Spring` wakes the clock for its own duration, so almost every transition in the twin is covered without extra code.
- [x] Long-running animations report `busy`: the camera rig (flight, finger down, momentum, rubber bands, inset and pull springs, parallax easing), eggs, the garage door (travel and preview), car blinks, hazards and revs, device one-offs (motion ring, volume pop), the mood wave, a dissolve, a CO alert's haze and the Climate heat shimmer. As a safety net, a camera that moved since the last frame always counts.
- [x] Every inbound message wakes it, and so do state changes, gestures, resize and the page becoming visible.
- [x] **Decor loops sleep with it.** Status LED breathing, the camera scan sweep, the TV picture, strip effects, the haze drift and the Moods tab drift now run on `clock.ambient`, which stands still while the twin sleeps. They hold their pose and resume without a jump. Without this the idle twin would never sleep: the camera scan alone moves every frame. The CO alert stays a signal and keeps animating.
- [x] Tilt: samples within 0.006 rad (about 0.1 pt of parallax) of the eased tilt are dropped. The app sends 30 samples a second of sensor noise while the phone is held, which would otherwise keep the twin awake.
- [x] In shots mode (clock paused), a frame is drawn only after a new wake, so scripted shots are unchanged.
- Debug: `__twin.debug.awakeReasons()` says what keeps it awake; `stats().frames` counts frames drawn.

### 2. Phone quality tier (`src/quality.ts`, `src/render.ts`)
Auto on iOS (any browser), other WebKit browsers (desktop Safari included) and mobile GPUs (Apple GPU, Mali, Adreno, PowerVR). Desktop Chrome stays `full`.

- [x] **Dynamic resolution:** starts at 1.25x and moves between 0.85x and 1.5x. Every half second of continuous frames it steps down when frames miss 60 Hz or cost more than 16 ms, and steps back up 0.1 after calm seconds under 10 ms. It ignores the first 3 s (texture uploads). On the phone it settled at 1.35x to 1.45x.
- [x] **Post: one full-screen pass.** Threshold bloom at half resolution, the look (offline desaturation, shimmer) and AgX are merged into one pass. 4x MSAA replaces SMAA's three passes. The tilt-shift pass only runs while the diorama is up.
  - The Kawase blur replaces the mipmap blur, because postprocessing 6.39's mipmap blur renders black when the composer uses MSAA.
  - Bloom starts at HDR luminance 2.6, so only emissive things glow (lenses, LEDs, screens, lamps), not white paint under a spot.
- [x] **No shadow maps, no floor reflection.** Cars keep their soft contact shadows, and the couch its baked AO. Car shadow proxies aren't built on this tier.
- [x] **Lights:** hemisphere, key and the three fixture spots stay real. The TV and garage daylight area lights and the strip point light are off (their glow is the existing emissive and floor pools). The two Moods lights become two drifting floor pools in the mood colors.
- [x] URL overrides for on-device experiments: `tier`, `shadows`, `reflection`, `lod`, `bloom`, `aa`, `lights`, `dpr`.

### 3. Draw calls and programs
- [x] **Programs 120 → 59 (phone) and 66 (full).**
  - Every material used to compile twice: `compileAsync` targeted the screen (sRGB), but the scene renders into the post chain's linear buffer. `Renderer.compile` now targets the right buffer.
  - It also compiles hidden things (disco ball, haze, rims, cones, rings, daylight), plus the transparent variants of materials that fade (walls, roof, fixtures, door slats).
  - Before, each of those compiled on first show. On the phone that was a 640 ms frame when the sheet drag started (wall fade) and 430 ms when the party started (disco ball). After: 59 programs at load, 60 after the sheet, party, select, Climate, diorama and top flows.
- [x] **Cars: about 60k triangles each** (`npm run car-lods` → `twin/cars/lod/*.glb`, 0.7 to 1.2 MB each). Meshoptimizer weighs in normals. Body panels (paint, glass, chrome, lamps) stay within 1.5 mm per meter with their borders locked; interior and trim give up the most.
  - Result: M5 72k, X5 78k, Revuelto 74k, Taycan 59k. The error bounds stop the BMWs and the Revuelto above 60k.
  - A first pass that reached 60k on every car opened panel gaps and let trim poke through the paint (visible speckles at 1.25x), so I traded those last triangles for the look.
- [x] Cars share identical materials (glass and anything else with the same values and textures). Paint and lamps stay per car.
- [x] Draw calls 171 (device) → 127. Shadow passes, the reflection pass, the bloom selection pass and the SMAA passes are gone.
- [ ] **Not done: merging the warehouse and man cave meshes into a few batches.** Their materials carry the egg shader patches (couch bounce, cushion hop, plant wiggle, string light twinkle, selected per material by name), the Look patch and the long-press test. Merging them needs one material with per-vertex roughness and metalness and new patch plumbing. The gain is about 10 draws, and at 60 fps with 10 to 13 ms frames it isn't the limit now.
  - The surroundings were already 7 draws with instanced trees.

### 4. Hidden page or background app
- [x] Nothing is drawn while `document.visibilityState` is hidden (WKWebView reports that when the app goes to the background), and decor time stands still. Test: a state change while hidden draws 0 frames, and 26 frames once visible again.

### Shader fixes found on the way
- [x] Ten GLSL `pow()` calls could get a negative base, which is undefined on Metal (NaN in practice): the camera scan cone, the garage daylight wedge, the motion ring, the mood wave, the selection rim's fresnel, the light cones and the strip pool. MSAA shades edge pixels with extrapolated attributes, so those NaNs showed up and the bloom spread them into black blocks.
  - They are now squares or clamped. Identical wherever the old code was defined: the full-tier shots are pixel-identical.

## Look: before and after (`twin/shots/compare/`)
Left: the shot as committed before this branch (full tier, what the phone used to run). Right: phone tier at its own 1.25x, upscaled to 1206 x 2622 like on the device.

- Mean difference 0.7 to 1.7 levels of 255 on 11 of the 12 compared shots. The garage preset is highest at 2.9 (`diff.json`).
- **Main visible difference: the polished floor no longer mirrors the cars and lines** (`preset-garage.png`).
- Cars under the high bays read a little brighter. Without shadow maps their shadow proxies don't darken them; the M5 used to look nearly black from its own proxy.
- String light glows are slightly rounder (Kawase blur).
- The image is a little softer at 1.25x to 1.45x than at 2x.
- Everything else (lights, pools, moods, party spots, CO haze, selection) matches.
- **Full tier:** all 32 shots are pixel-identical to before (mean difference 0.0).

## Tests and budgets (`npm run verify` passes)
- 87/87 tests. New:
  - no frames while idle
  - a state change draws, then the twin sleeps
  - tilt noise in the dead zone stays asleep, a real tilt wakes the parallax
  - nothing drawn while hidden
  - Chrome on a Mac picks `full`
  - an iPhone user agent picks `phone` at 1.25x with light cars
- **Phone tier budgets** (`TIER=phone npm run shots` → `twin/shots/phone/stats.json`):
  - draw calls max 133 (budget 140)
  - triangles max 341k (budget 400k)
  - programs 61 (budget 70)
- **`npm run perf` budgets:** both tiers draw nothing while idle and sleep after a state change, and the phone tier costs at most 60% of the full tier in every scenario.
- Existing budgets hold: full tier draw calls 188 of 200, triangles 950k, `dist/` 14.8 MB (the LOD cars add 3.7 MB), `shownMs` 0.69 s phone and 0.88 s full (headless).
- WebKit texture check clean.

## How to measure on the phone again
`cd twin && npm run dev -- --host`, then on the iPhone open `http://<Mac IP>:5173/?perf=1&auto=1`. Keep Safari in front for about 45 s.

- The readout shows frames drawn, frame interval, frame cost, pixel ratio, draw calls, triangles and programs.
- The scripted run (idle, orbit, sheet, party, after) ends with a per-phase summary.
- Every sample lands in `twin/shots/device/safari-perf.jsonl`.
- Add `&tier=full` (or any override above) to compare.

## Contract requests
- None: the bridge protocol is unchanged.

## Blockers and follow-ups
- **ios session:**
  - Run `npm run build:ios` on this branch and `scripts/device-perf.sh` in Release for the in-app numbers, GPU %, and thermal state after 5 minutes (Safari can't read those).
  - The app's `stats.frameMs` is the frame interval: expect it near 16.7 ms while animating and frozen while idle. Read `gpuMs` for the frame cost, and `frames` to see that nothing is drawn at idle.
- **ios session, background:** WKWebView already reports the page hidden in the background, and the twin stops drawing then. If the app wants to pause the twin while a full-screen sheet covers it, a `visible: false` message would be a small bridge addition. Not needed for this pass.
- **Possible next steps if the phone needs more headroom:**
  - Merge the man cave and warehouse materials (see 3).
  - A cheap fake floor reflection (a blurred, flipped car silhouette) if the glossy floor is missed.
