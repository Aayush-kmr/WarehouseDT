# ios-play report (Round 3)
Date: 2026-11-29
Branch: `ios/play` (commits on this branch only; nothing pushed)
Twin used for the evidence: `twin/play` at `b8cdb30` (twin-play's finished Round 3), built with `npm run build` and copied into `ios/HomeDT/Resources/twin` (gitignored). The `twin/` folder on this branch is untouched.

## Done-when checklist
- [x] `./scripts/check.sh` passes; `check.log` committed. RESULT PASS on 2026-11-29 06:46 UTC (Xcode 27.2, iPhone 17 Pro iOS 27.2): clean `build-for-testing` with 0 errors and 0 warnings; 77 tests passed, 0 failed, 1 skipped (`RealHubTests` skips itself unless run by `realhub.sh`); the accessibility walk passes; each Round 3 proof passes by name (drag viewport `true` then one `false`, garage preview 0 to 0.15 and a clear on a short release, haptic mapping, haptic count and interval, tilt with `want`, no `callService` from eggs or previews); the copy scan finds no app name or em dash. The run before it failed only the build check, on one warning in a DEBUG test helper (fixed).
- [x] **Every recording and screenshot exists and matches section 9.**
  - 12 clips in `ios/shots/motion/` (`./scripts/record.sh <name>`, each driven by a `MotionScenarios` test that passed, iPhone 17 Pro iOS 27.2 simulator): `model-on-top`, `sheet-drives-zoom`, `model-gestures`, `preview-garage-slide`, `preview-brightness`, `preview-color`, `egg-car-rev`, `egg-couch`, `egg-party`, `egg-diorama`, `login-dolly`, `reduce-motion-sheet-zoom`.
  - 5 shots in `ios/shots/` (`./scripts/shots.sh testPeek`, `testRecenterVisible`): `peek-devices`, `peek-glow`, `peek-moods`, `peek-climate`, `recenter-visible`.
  - I checked frames from each: the model sits in the band above the sheet at peek on every tab; dragging below peek zooms it in and it settles back; Recenter appears after an orbit and hides after Recenter or a double tap on empty space; the disco spots land on the building; the diorama lifts with its shadow and the grabber hint hidden; the login card fades while the camera dollies into the Devices framing.
  - The eggs fire from real input, and each scenario asserts the twin reported `egg` start: car rev from three real taps on each of the four cars, the couch from a real long press, the party from `shake`, the diorama through the twin's debug hook (see Choices), dropped with a real tap.
- [x] **Gestures on the model never fight the sheet, pins or system gestures.** `model-gestures` asserts the sheet top doesn't move during the orbit, pinch and twist; Recenter shows and hides with `cameraMoved`; the sheet still drags afterwards and a pin still opens its card. `sheet-drives-zoom` asserts the sheet settles back at peek after the rubber band. Pins keep their own touches (a drag that starts on a pin doesn't reach the model, by design). There are no edge-swipe gestures in the app (no navigation stack), and the band ends above the sheet, so nothing competes with the home indicator.
- [x] **No easter egg or preview changes a real device (tests prove it).** `NoServiceCallTests.eggsPreviewsAndPlayNeverCallTheHub` runs every preview, the garage slide, all four eggs from both directions (`-egg` hook and twin `egg` messages), haptics, `want`, `cameraMoved`, shake and a sheet drag against a hub that records service calls: 0 calls, hub states unchanged, and only `preview`, `shake`, `viewport`, `tilt` and `log` go to the twin.
- [ ] **iPhone recording.** Waits on you: no team ID yet (`DEVELOPMENT_TEAM` is blank in `project.yml`).
- [x] **`realhub.sh` fully passes, including the username in Settings.** After you signed out and in again as `homedt-test` (2026-11-29). Settings shows `homedt-test`, Connected to `localhost:8123`; a pin opens its card with live state; a light toggled through the HA API shows in the app; a light toggled in the app comes back from the hub; the garage opens by sliding behind Face ID and closes from the accessory without it. Shots: `realhub-settings`, `realhub-pin-card`, `realhub-lights`, `realhub-garage-open`. The first run stopped at the garage because a previous run had left the dev hub's door open; `realhub.sh` now closes it first.
- [x] This report.

## What changed (all in `ios/`)
- **Bridge 1.3** (`Views/Twin/TwinBridge.swift`, new `Views/Twin/TwinPlay.swift`):
  - `viewport` takes `interactive`: `true` on every frame of a sheet drag, then one `false` on release with the snap target. Unchanged insets are skipped; a plain update right after a drag still ends it; the replay after `ready` is always a plain viewport.
  - `preview` and `clear` per device; a clear is sent only for a device that has a preview.
  - `haptic` plays `count` times `interval` apart through `UIImpactFeedbackGenerator` (light, medium, heavy, soft, rigid) and `UINotificationFeedbackGenerator` (success, warning). Count is clamped to 1...10 and interval to 20...1000 ms. Unknown styles play nothing.
  - `want {tilt}` starts Core Motion device motion at 30 Hz, relative to the attitude when it started; samples are capped at 30 per second. It stops on `want false` and in the background, and resumes on return while still wanted.
  - `egg`: active eggs are tracked; starts are announced to VoiceOver ("Engine rev", "Comfy couch", "Party mode", "Toy mode"); the sheet's grabber hint hides while `diorama` is up.
  - `cameraMoved` drives Recenter. `ready` resets eggs, tilt, previews and `cameraMoved`.
  - `shake`: `motionEnded(.motionShake)` on the window posts a notification that only the main UI listens to, so the sign-in screen ignores it. Shake to Undo is turned off.
  - Twin -> app messages go through `handle(_:)`, so tests can drive them.
- **Model on top (9.1):** the app launches at `peek`.
- **Sheet drives zoom (9.2)** (`SheetOverlay`): `onDrag(top, interactive)` on every change of the drag, rubber band included, and once on release with the detent's top. Pins read the sheet top themselves, so a drag doesn't redraw the whole stage every frame.
- **Touches reach the model:** an injected page style turns off text selection, the touch callout and browser panning and zooming on the twin's page (`touch-action: none`). Link previews and the scroll view's pinch are off.
- **Recenter (9.3):** shown only while `cameraMoved` is true, fading 0.2 s. The button is inserted and removed rather than faded, because glass inside a `GlassEffectContainer` ignores opacity. Its slot stays, so 2D/3D doesn't jump.
- **Live previews (9.5):**
  - **Garage slide (accessory and card):** knob progress sends `current_position` 0 to 15. A short release or a cancelled drag sends `clear`. Past the threshold it holds at 15 until Face ID and the hub take over; a failed Face ID or a failed `open_cover` clears it.
  - **Brightness pill:** `brightness` 0 to 255 on every change, unthrottled. The hub calls keep their 150 ms throttle.
  - **Color wheel and swatches:** `rgb_color`.
  - **Warmth slider:** `color_temp_kelvin`.
  - **Thermostat dial and steppers:** `temperature`, sent at once; the hub still gets it 1 s after the last change.
  - **Volume pill:** `volume_level` 0 to 1.
  - Any failed call clears the device's preview.
  - Every drag now detects a cancelled gesture (the system took the touch) and clears its preview and the held accent. Before, a cancelled drag left the accent held.
- **Premium motion (9.7):**
  - **Pin pop:** pins pop in 30 ms apart on spring (0.35, 0.6) the first time the model shows and on each tab's pin set. With Reduce Motion they fade in over 0.2 s with no stagger.
  - **Sheet tint:** the sheet glass is tinted with the accent at 6%, in the solid Reduce Transparency fallback too.
  - **Login dolly:** as the sign-in card starts to fade, the app sends the peek insets and `camera overview`.
- **Launch camera (bug found this round):** twin-play's twin starts in a high, wide pose for the sign-in backdrop and leaves it on its first `camera`. A launch that goes straight to the tabs (already signed in, or demo) never sent one, so the model stayed small and far away. The app now sends `camera overview` once after `ready` when the tabs open without a hand-off.
- **Twin labels:** the twin's own text labels (its `.labels` layer: "CO 2 ppm", "66.4° to 68° heating", "70.2°F · 41%") overlapped the pins. The app now hides that layer on every screen, not only the login. Pins already follow 2.3 and 3.1: clusters show only the count, and only the selected pin has a label.
- **Demo hooks** (`LaunchOptions`): `-egg <name>` (`-eggDelay <s>`, default 1.5) gives the twin the trigger once the model shows. `party` sends `shake`; `car_rev`, `comfy_couch` and `diorama` call the twin's own debug hook (`window.__twin.debug.egg`, which its mock panel uses). DEBUG only.
- **Test markers (DEBUG, UI tests only):**
  - `twin.targets`: screen points of the four cars, three couch points and an empty spot of parking floor, read from the twin's `screenOf` and `carScreen`.
  - `twin.eggs`: every egg the twin reported starting.
  - `twin.band`: an invisible element over the model band. It takes no touches; UI tests center pinches and twists on it so both fingers stay above the sheet.
- **Tests and scripts:**
  - `HomeDTTests/PlayTests.swift`: 11 tests in 5 suites.
  - `Session(hub:)` lets tests run on a recording hub.
  - UI tests: Round 2 tests still launch at half (`App.launch` adds `-detent half`); Round 3 tests launch the app's way (`appDefault: true`).
  - New: 12 `MotionScenarios`, 2 `ScreenshotTests`.
  - `check.sh` names each Round 3 proof in `check.log`.
  - `realhub.sh` closes the dev hub's garage before the test.

## Choices where the brief or design.md is silent
- **Preview attribute shapes:** Home Assistant's own (`current_position` 0 to 100, `brightness` 0 to 255, `rgb_color`, `color_temp_kelvin`, `temperature`, `volume_level` 0 to 1). The brief's "0 to 0.15" is the door lift as a fraction: `current_position / 100`. twin-play read the same names.
- **Recenter target:** the protocol says `overview` is also Recenter. twin-play treats it as the current tab's default framing, so the app sends `overview` on every tab.
- **Orbit, not pan:** twin-play's follow-up from you replaced one-finger pan with orbit. `model-gestures` shows orbit across and up and down, pinch, twist, Recenter, a double tap on a zone and one on empty space.
- **Egg announcements:** the brief gives "Party mode" and "Toy mode"; I used "Engine rev" and "Comfy couch" for the other two.
- **Couch clip on Glow:** at the Devices overview the couch is about 30 pt wide and under a cluster pin, so a long press there hits the pin. Glow frames the man cave (9.4), so `egg-couch` runs there.
- **Diorama clip:** XCUITest can pinch but can't hold the pinch, so `-egg diorama` lifts it through the twin's hook and a real tap drops it. The simulator has no Core Motion, so the toy floats without tilting, and parallax can't be shown. The tilt path is covered by `tiltStartsAndStopsWithWant`.
- **Two-finger vertical tilt:** XCUITest has no two-finger drag; twin-play's orbit moved elevation to one-finger up and down anyway.
- **Simulator timing:** the twin advances its clock at most 0.1 s per frame, so at the simulator's low frame rate it runs slower than real time. Scripted long presses hold 2 s, and the scenarios wait out camera flights before the next double tap. On a phone at 60 fps the 0.6 s long press is as designed.
- **Second sign-in in one app run:** the twin's high, wide pose is only on its first `init`, so the dolly plays once per launch.

## How to rerun
```bash
# the twin: twin-play's build (until twin/play is merged, build it outside this worktree)
git archive twin/play twin contracts | tar -x -C /tmp/twinplay && cd /tmp/twinplay/twin && npm install && npm run build
rm -rf ios/HomeDT/Resources/twin/{assets,env,models,index.html} && cp -R /tmp/twinplay/twin/dist/ ios/HomeDT/Resources/twin/
# after the merge: cd twin && npm install && npm run build:ios
cd ios
./scripts/check.sh                          # -> shots/check.log
./scripts/shots.sh testPeek                 # -> shots/peek-*.png
./scripts/shots.sh testRecenterVisible      # -> shots/recenter-visible.png
for n in model-on-top sheet-drives-zoom model-gestures preview-garage-slide preview-brightness preview-color \
         egg-car-rev egg-couch egg-party egg-diorama login-dolly reduce-motion-sheet-zoom; do ./scripts/record.sh $n; done
./scripts/realhub.sh                        # dev hub running, simulator signed in as homedt-test
```

## Contract requests
1. **Twin labels:** the app hides the twin's `.labels` layer with an injected style rule, since the bridge has no message for it. If the class changes, the labels come back over the pins. Proposal: the twin hides its labels when `isNative()`, or `prefs` gains `labels: false`.
2. **First `camera` leaves the login pose:** not in the protocol text. A client that opens straight to the tabs must send a `camera` or the model stays in the high, wide pose. Proposal: add a line to `camera` ("the first `camera` after `init` dollies from the sign-in pose; send `overview` if there is no sign-in").
3. **Preview attributes:** write the names above into the `preview` row, so neither side has to guess.
4. **`window.__twin.debug`** ships in the twin's production build. The app uses it only in DEBUG (`-egg`, test markers). Either document it as a debug-only surface or gate it on the mock build.

## Blockers and questions for Aayush
1. **Colored speckles (for twin-play; not in the app).** The red, green and blue dots are drawn by the twin, not the app.
   - **Same dots without the app:** the twin page in Safari on the same simulator, with no app code at all, shows them. So does the Round 2 shot.
   - **Narrowed down:** they stay with the floor reflection off, with the post chain off, and with the background off; hiding the ground plane removed them.
   - **Cause:** `radialTexture()` in `twin/src/scene/fx.ts` draws its falloff with a 2D-canvas radial gradient. WebKit dithers canvas gradients per color channel. When WebGL un-premultiplies the near-transparent edge on upload, that dither becomes saturated dots. Chromium doesn't dither, which is why the twin's own shots are clean.
   - **Still visible in this round's clips:** with twin-play's lot the big ground is gone, but the texture is still used by the street lamp pool, the diorama's contact shadow, floor light pools and car effects.
   - **Fix, verified in simulator Safari:** build the texture from raw pixels:
     ```ts
     export function radialTexture(): THREE.Texture {
       if (radial) return radial;
       const size = 128;
       const data = new Uint8Array(size * size * 4);
       for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
         const t = Math.min(1, Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) / (size / 2));
         const a = Math.pow(1 - t, 2.2) * (1 - t * 0.2);
         const i = (y * size + x) * 4;
         data[i] = data[i + 1] = data[i + 2] = 255;
         data[i + 3] = Math.round(a * 255);
       }
       radial = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
       radial.magFilter = radial.minFilter = THREE.LinearFilter;
       radial.colorSpace = THREE.NoColorSpace;
       radial.needsUpdate = true;
       return radial;
     }
     ```
   - **Other canvas gradients:** `backgroundTexture()` in `main.ts` is opaque, so it isn't affected. Any other canvas gradient with transparent stops is worth the same change.
2. **iPhone recording:** send your Apple team ID (or set `DEVELOPMENT_TEAM`), then I can install it for the 60 s run: open the app, drag the sheet, play with the model, shake for party, rev a car.
3. **On the phone, please check:** the orbit speed, the long press at 0.6 s, and the haptic patterns (car rev heavy x3 at 90 ms). The simulator can't play haptics or tilt.
