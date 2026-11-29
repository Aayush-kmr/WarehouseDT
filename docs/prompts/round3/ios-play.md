# ios-play (Round 3)

Branch `ios/play`, folder `WarehouseDT-ios`. Write only in `ios/` and `docs/reports/ios-play.md`.

Make the app and the model feel like one surface: the model on top, the sheet that zooms it, live previews while you drag, haptics and shake for the easter eggs, and a premium motion pass. The model side is built in parallel by twin-play against bridge 1.3.

## Read first

`CLAUDE.md`, `docs/prompts/round3/README.md`, `docs/design.md` section 9 (all) plus 2 and 4, `contracts/bridge-protocol.md` (1.3), `docs/reports/ios-screens.md`.

## Steps

1. **Bundle the current twin.** `cd twin && npm install && npm run build:ios` from this worktree, so the app runs Round 2's model (cars nose out, framing in the band). Rebuild it whenever you pull twin changes; never commit the copied folder.
2. **Model on top** (9.1): launch at `peek`. Check that the model sits in the band above the sheet on every tab.
3. **Sheet drives zoom** (9.2): during a drag send `viewport` with `interactive: true` every frame (CADisplayLink or the gesture's change callback), and a final `interactive: false` on release. Include the rubber band below peek.
4. **Touches reach the model**: in the band above the sheet, one- and two-finger gestures, double taps and long presses go to the web view; pins and the sheet keep theirs. No gesture conflicts with the sheet drag or with system edge swipes.
5. **Recenter** shows only while the twin says `cameraMoved: true` (fade 0.2 s).
6. **Live previews** (9.5): send `preview` while dragging the garage slide (accessory and card: knob progress maps to 0 to 15% lift), brightness, color wheel and swatches, warmth, thermostat dial and volume; send `clear` on cancel or failure. The real `state` follows when HA confirms.
7. **Bridge 1.3 from the twin**: play `haptic` messages with the matching `.sensoryFeedback` or `UIImpactFeedbackGenerator` styles, `count` and `interval`; on `want {tilt: true}` start Core Motion and send `tilt` at 30 per second (relative to the attitude at start), stop on `false` and in the background; announce `egg` starts to VoiceOver ("Party mode", "Toy mode") and hide the grabber hint while `diorama` is active.
8. **Shake**: detect device shake (`motionEnded(.motionShake)`) anywhere in the main UI and send `shake`. Not on the login screen.
9. **Premium motion pass** (9.7): staggered pin pop (30 ms apart, spring (0.35, 0.6)) on first show and on every pin-set change; sheet glass tinted with the accent at 6%; the continuous login dolly (send `camera` `overview` as the card fades, timed with motion 41).
10. **Open item from Round 2:** `realhub.sh` still fails one check (Settings shows no username) because the simulator was signed in by the Round 1 build. Ask Aayush to sign out and sign in again on the new screen as `homedt-test`, then rerun `realhub.sh` until it fully passes.
11. **Demo hooks** for evidence: launch option `-egg <name>` that sends the twin the same input a real trigger would (`shake` for party; for the others, a debug message the twin's mock already supports, or a scripted touch sequence in the UI test).

## Evidence

**Recordings** (`./scripts/record.sh`, `ios/shots/motion/`): `model-on-top` (each tab at peek), `sheet-drives-zoom` (slow drag peek to full and back, then below peek), `model-gestures` (pan, pinch, rotate, double taps; Recenter appearing and hiding), `preview-garage-slide` (short release and full slide), `preview-brightness`, `preview-color`, `egg-car-rev`, `egg-couch`, `egg-party`, `egg-diorama`, `login-dolly`, `reduce-motion-sheet-zoom`.

**Screenshots** (`./scripts/shots.sh`): `peek-devices`, `peek-glow`, `peek-moods`, `peek-climate` (the model on top of each tab), `recenter-visible`.

**Tests** in `./scripts/check.sh`: build with 0 warnings; unit tests that a drag emits `viewport` with `interactive: true` then one `false`; that the garage slide emits `preview` values from 0 to 0.15 and a `clear` on short release; that `haptic` messages map to the right feedback; that `tilt` starts and stops with `want`; and that no easter egg or preview path calls `callService`.

**On your iPhone (needs Aayush):** install with Sideloadly or Xcode (team ID), then a 60 s screen recording on the phone: open the app, drag the sheet, play with the model, shake for party, try the car rev. If there's no team ID or device yet, say so and leave it unchecked.

## Done when

- [ ] `./scripts/check.sh` passes; `check.log` committed.
- [ ] Every recording and screenshot above exists and matches section 9.
- [ ] Gestures on the model never fight the sheet, pins or system gestures (shown in `model-gestures` and `sheet-drives-zoom`).
- [ ] No easter egg or preview changes a real device (tests prove it).
- [ ] iPhone recording, or a clear note that it waits on Aayush.
- [ ] `realhub.sh` fully passes, including the username in Settings.
- [ ] `docs/reports/ios-play.md` written.

Then stop and report. Commit on your branch only; never push; no AI attribution lines.
