# twin-integration (Round 2)

Branch `twin/integration`, folder `WarehouseDT-twin`. Write only in `twin/` and `docs/reports/twin-integration.md`.

You finish the 3D model: the real cars in their bays, the building filling the visible part of a portrait phone, every 1.2 bridge message, and the per-tab and per-action looks from `docs/design.md` section 5.

## Read first

`CLAUDE.md`, `docs/prompts/round2/README.md`, `docs/STATUS.md`, `contracts/bridge-protocol.md` (1.2), `contracts/layout.json`, `docs/design.md` sections 2.2 to 2.4, 4 (motions 3, 5, 7, 8, 12, 15, 17, 23, 31 and table 4.2) and 5, `docs/reports/twin-scene.md`, `docs/reports/twin-cars.md`, `twin/cars/README.md`.

## Steps

1. **Cars.** Load the four committed car files (`twin/cars/<model>.glb`, ids from `layout.json` `parking[].model`) with meshopt and KTX2 decoders; bundle the basis transcoder into the folder build so it loads over `homedt://`. Place each at its bay center, facing the bay direction, on the floor. Drive `headlight` and `taillight` from the emissive values in `material.userData`. CarRig: `setLights(head, tail)` and `blink(pattern)`. Welcome blink on every car when the garage starts opening; hazard pulse on every car during CO warn or danger. Don't rerun `prep-car` (sources aren't in git).
2. **Framing.** Implement `viewport`: frame the building inside the band between `insetTop` and `insetBottom`, with the default camera from 5.1 (FOV 40, azimuth 35, elevation 38). In a 402 x 874 portrait view at every sheet detent (peek: insets 62 and 266; half: 62 and 539; full: 62 and 768) the building fits the band with a 4% margin and fills at least 80% of the band's limiting dimension. Changing insets eases the framing with spring (0.6, 0.9) (motion 3). Fly-to (`select`, `focus`) frames the device at about 40% of the band height (2.4) over 0.9 s cubic-bezier(0.32, 0.72, 0, 1); clearing returns over 0.7 s (motions 7 and 8).
3. **Bridge 1.2.**
   - `camera` adds `top`: a top-down orthographic view with the same anchors.
   - `prefs.reduceMotion`: use the fallbacks in 4.2 (cuts behind a 0.25 s dissolve, static rings and haze, no shimmer, no wave).
   - `status.online: false`: desaturate 40%, hold device lights at their last state.
   - `shown`: send once, after the first frame with the warehouse and all four cars has been presented, with `ms` since page load.
   - `anchors`: each device's point 0.9 m above its position, projected to web view points; `visible` false off screen or inside the inset bands; sent once after `init`, then at most 30 per second while anything moves.
4. **Tab looks** (5.2), cross-fading 0.6 s (motion 5): Devices baseline; Glow dims ambient and key to 35%, desaturates non-light surfaces 60% and darkens them 30%, bloom 0.9, light cones; Moods at 70% with the active mood palette drifting (two colored lights orbiting the man cave, 12 s loop); Climate at 80% with CO-tinted floor haze (6%, 14%, 24%) and heat shimmer over the heater while heating.
5. **Action looks** (5.3): every row of the table, including the selected device's 2 pt rim light with other objects darkened 15%, the camera frustum when the camera is selected, the motion floor ripple, the daylight wedge through the garage opening, and the mood wave from the man cave outward over 1.2 s (motion 23).
6. **Gestures** (5.1): one-finger pan, pinch zoom 6 to 40 m, two-finger rotate (azimuth only, elevation 20 to 70 degrees), double tap a zone to frame it. Gestures never fight a fly-to in progress.
7. **Mock panel.** Add controls for insets (peek, half, full), tab, reduce motion, online, camera `top`, and each mood, so every state can be reached in `npm run dev` and in the shot scripts.
8. **Performance.** Budgets with all four cars: 200 draw calls max (full frame, shadows and reflections included), 1.2M triangles max, folder 40 MB max. Measure `shown` in headless Chrome and record it; the iPhone target is 2 s. If cars push past a budget, use lower shadow cost for cars or merge static meshes before touching the car files.

## Evidence (commit all of it)

**Shots** from `npm run shots`, 1206 x 2622 (402 x 874 at 3x) with peek insets unless noted, into `twin/shots/`:

- `tab-devices`, `tab-glow`, `tab-moods`, `tab-climate`
- `inset-half`, `inset-full` (overview at those detents)
- `preset-overview`, `preset-man_cave`, `preset-garage`, `preset-parking`, `preset-top`
- `select-strip`, `select-light`, `select-garage`, `select-tv`, `select-thermostat`, `select-camera` (with frustum)
- `cars-lights-off`, `cars-welcome-blink`, `co-warn`, `co-danger` (hazard pulse and haze), `offline`
- `mood-party-mid`, `mood-movie-mid` (mid-wave frames), `reduce-motion-climate`

**Clips** from `npm run record`, into `twin/shots/motion/`: `tab-switch-all`, `inset-reframe` (peek to half to full), `fly-to-and-back`, `garage-open-welcome`, `co-hazard`, `mood-wave-party`, `offline-transition`, `glow-strip-sweep`.

**Stats** in `twin/shots/stats.json`: draw calls, triangles, folder bytes, `shownMs`, and the framing fill ratio at each detent.

**Tests** run by `npm run verify`:
- anchors: project three known devices (TV stand strip, garage door, thermostat) with an independent three.js projection and match the `anchors` message within 2 pt;
- viewport: at peek, half and full, the building's projected box sits inside the band with a 4% margin and fills at least 80% of the limiting dimension;
- every 1.2 message is handled and unknown messages are ignored.

## Done when

- [ ] `npm run verify` passes (typecheck, build, contract check, tests, shots).
- [ ] All four real cars sit in their bays with the right colors, lit lights work, and they show in the shots.
- [ ] Framing tests pass at all three detents; the building fills the visible band in `tab-devices`.
- [ ] Every shot and clip above exists and matches design.md section 5.
- [ ] Budgets met with cars; `shownMs` recorded.
- [ ] `npm run build:ios` still produces the folder the app serves over `homedt://`.
- [ ] `docs/reports/twin-integration.md` written.

Then stop and report. Commit on your branch only; never push; no AI attribution lines.
