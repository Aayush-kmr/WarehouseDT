# twin-play (Round 3)

Branch `twin/play`, folder `WarehouseDT-twin`. Write only in `twin/` and `docs/reports/twin-play.md`.

Make the model a premium toy: it follows the sheet, plays with your fingers, glides per tab, previews changes live, and hides four easter eggs.

## Read first

`CLAUDE.md`, `docs/prompts/round3/README.md`, `docs/design.md` section 9 (all) plus 4 and 5, `contracts/bridge-protocol.md` (1.3), `docs/reports/twin-integration.md`.

## Steps

1. **Interactive viewport** (9.2): apply `viewport` with `interactive: true` immediately, no easing; rubber-band zoom up to 1.15x when the bottom inset drops below peek; settle with spring (0.6, 0.9) on the final message. Anchors keep up at 30 per second during the drag.
2. **Play gestures** (9.3): momentum on pan, pinch and rotate; soft bounds; rubber band at zoom limits with `haptic` `rigid` once per limit; light haptic every 90 degrees of rotation; double tap on a zone or empty floor; `cameraMoved` sent whenever the camera leaves or returns to the tab default. Parallax from `tilt` (±2 degrees, eased 0.3 s, anchors move 6 pt max); send `want {tilt: true}` while the page is visible and Reduce Motion is off.
3. **Tab camera moves** (9.4) together with the 5.2 looks, including the Moods drift loop. Returning to a tab restores its default.
4. **Live previews** (9.5): handle `preview` for the garage (lift up to 15% with light leaking under, bounce back on clear), lights (intensity, color, warmth with no throttle), thermostat (heater glow and shimmer), soundbar (pulse). A real `state` for the device replaces the preview.
5. **Easter eggs** (9.6), exactly as specified: car rev (with each car's flavor and cooldown), comfy couch, shake for party (disco ball with moving spots on walls, floor and car paint; rainbow chase on model lights only), toy diorama (lift, contact shadow, tilt-shift blur, float and tilt from `tilt`, tap to land). Send `egg` start and end, and the haptics listed. Reduce Motion versions as listed.
6. **Premium motion pass** (9.7): eased camera starts and settles, light ramps applied to bloom and floor pools, the continuous login dolly (the app sends `camera` `overview` after sign-in; start the shot from a high wide pose the first time `init` arrives), staggered pin appearance is the app's job but keep anchors stable during it.
7. **Mock panel**: controls for interactive viewport (a slider that sends insets every frame), each preview, `tilt` (two sliders), `shake`, and buttons that run each egg, so every state is reachable in `npm run dev` and the scripts.
8. Budgets still hold with the disco ball, particles and blur. Check the draw calls with the party egg running.

## Evidence

**Clips** (`npm run record`, `twin/shots/motion/`): `sheet-drag-zoom` (insets swept peek to full and back, then a drag below peek), `gestures` (pan, pinch to a limit, rotate, double taps), `tab-cameras` (all four tabs in a row), `preview-garage` (lift, bounce back), `preview-brightness-color`, `egg-car-rev` (all four cars), `egg-comfy-couch`, `egg-party`, `egg-diorama` (with tilt sweeps), `login-dolly`, plus `reduce-motion-eggs`.

**Shots** (`npm run shots`, 1206 x 2622): `tab-camera-devices`, `tab-camera-glow`, `tab-camera-moods`, `tab-camera-climate`, `egg-party-peak`, `egg-diorama-float`, `preview-garage-15`.

**Tests** in `npm run verify`: interactive viewport applies within one frame; `cameraMoved` flips on pan and back on double tap empty floor; each egg sends `egg` start and end and the listed `haptic`; `preview` then `state` hands over; no egg or preview posts anything other than `haptic`, `egg`, `want`, `cameraMoved`, `anchors` or `log` (no service intent ever leaves the twin). `stats.json` adds draw calls and triangles during the party egg.

## Done when

- [ ] `npm run verify` passes with the new tests.
- [ ] Every clip and shot above exists and matches section 9.
- [ ] Budgets hold, including during the party egg.
- [ ] `npm run build:ios` still works.
- [ ] `docs/reports/twin-play.md` written.

Then stop and report. Commit on your branch only; never push; no AI attribution lines.
