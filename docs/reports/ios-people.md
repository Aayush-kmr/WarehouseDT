# ios-people report (Round 6)
Date: 2026-12-01
Branch: `ios/people` (from `ios/polish` with `main` merged; commits on this branch only, nothing pushed)
Hub used for the evidence: DemoHub, and the dev hub at `http://localhost:8123` with hub-people's people, helpers and PS5 (`hub/people`, not on `main` yet; `people.sh` run from the `WarehouseDT-hub` worktree through `PEOPLE_SH`).
Twin in the app: the `main` twin bundled with `npm run build:ios`. It doesn't speak bridge 1.4 yet (twin-people is building the avatars now), so no avatar shows in the 3D model in these shots; everything native is driven by the hub, and `personTap`, `personLongPress` and `personActivity` are covered by unit tests through `TwinBridge.handle`.

## Done-when checklist
- [x] **Crash cause fixed; the touch storm is clean in the Simulator.** 30 of 30 rounds, no crash, no recognizer that delays touches removed under a finger (`ios/shots/touch-storm-sim.log`). Section 1 has the causes. Still to do on the phone: the 200-run and the 30 minute soak (last section).
- [ ] **People strip, cards, picker and Ghost mode work against DemoHub and the dev hub.** DemoHub: done (shots, recording, unit tests). Dev hub: **not run.** `realhub.sh` needs the simulator signed in to the dev hub by a person (two-factor), and Aayush chose to skip that this round. The people pass is written and ready (`ONLY=people ./scripts/realhub.sh`, see Blockers 1). The dev hub itself is ready: hub-people's `person.aayush`, `person.sid`, both helpers and `media_player.ps5` are there.
- [x] **PS5 row and card; Place devices; icon picked by Aayush.** Aayush picked the garage door; it is installed with dark and tinted versions.
- [x] **Screenshots on every target size, clean.** iPhone 15 Pro, 15 Pro Max, 17 Pro, 17 Pro Max, 18 Pro and 18 Pro Max (section 6).
- [x] **`check.sh` passes; this report.** RESULT PASS at 2026-12-02 13:06 UTC (Xcode 27.2, iPhone 17 Pro, iOS 27.2): clean build with 0 errors and 0 warnings; 128 tests passed, 0 failed, 6 skipped (the real hub and dev hub tests, which run only from `realhub.sh` and `record.sh`); the accessibility walk; every Round 3, 4 and 6 proof by name; the copy scan. The 2-round touch storm is part of it, so the storm also ran on the final build.
  - The run before it failed one test: `MotionScenarios.test_egg_car_rev` (cars 2 to 4 "didn't rev"). The cause is test timing, not the app. The egg needs three taps on a car within 1.2 s, and in that full run XCTest took 1.4 to 2.8 s between its double tap and the third tap, waiting for the app to go idle (the model always animates). The same test passed 4 of 4 times on its own and passes in the final run. It is an older test and can flake again on a loaded Mac; a sturdier version would trigger the third tap without XCTest's idle wait.

## 1. The touch abort
**Fixed; the touch storm runs 30 of 30 rounds clean in the Simulator** (`ios/shots/touch-storm-sim.log`, iPhone 17 Pro, iOS 27.2, 36 minutes, 6 launches, 24 gestures a round while the app switches tabs, detents, device and person cards and 2D, flips the banner and reloads the twin every 6 to 12 s). No crash report, no recognizer that delays touches removed while holding one. The only hazards left are SwiftUI's own `UIKitResponderGestureRecognizer` (it never delays touches, so UIKit can't abort on it).

The Simulator reproduced the abort itself, which made each step checkable (`ios/shots/touch-storm-sim-step*.log`, `build/touch-probe-*.log` for the stacks). What lost the delayed-touch dispatcher, and the fix for each:

1. **The web view left the window under a finger.** Each tab had its own slot; a tab switch took the old tab's view out of the window with the web view still in it, and every re-host started with `removeFromSuperview()`. Now the web view never leaves the window: it moves between slots with `addSubview` only (same window, recognizers stay registered), and a slot about to leave the window (`willMove(toWindow: nil)`) hands it to the newest active slot, or to a parking view behind the root view until the next one appears (`TwinHostView` in `TwinBridge.swift`). In the storm the web view moved 184 times in the last launch with none of its scroll view recognizers leaving.
2. **Text interaction.** Off in the web view: `WKPreferences.isTextInteractionEnabled = false`, `user-select: none` and `-webkit-touch-callout: none` on everything, and a `WKUIDelegate` that returns no long-press menu. WebKit still installs its text recognizers (they're how it hides the keyboard), so this alone wasn't enough:
3. **The twin reload.** Committing a page (the reload after a WebContent death) makes WebKit tear down and reinstall those text recognizers (`_didCommitLoadForMainFrame` > `_elementDidBlur` > `setUpTextSelectionAssistant`). With a finger down that is the abort: step 1 crashed in round 1 with `UIPanGestureRecognizer "Scroll axis locking"`, and steps 2 and 3 caught `UITapAndAHalfRecognizer` (delays touches ended) removed under a touch. Now the reload waits until no finger has been down for 0.7 s (`TouchTracker`, a recognizer on the window that never recognizes, delays or cancels), and the web view takes no touches from the reload until the page finishes. The 0.7 s matters: step 3 showed the finger already lifted (tracker 0, web view not taking touches) while the double-tap and tap-and-a-half recognizers still held the event, waiting for a second tap.
4. **The sheet.** Tab, card and Settings were three different sheet views, so opening a card under a finger on the list destroyed that scroll view mid-touch. It is one sheet now whose content changes (the scroll view stays).

Debug only: `-touchProbe` logs every recognizer removed while it holds a touch (with the stack, the finger count and whether the web view takes touches), recognizers added to and removed from the twin, and the twin's hosting moves; `-touchStorm` also opens person cards now. `SIM=1 ./scripts/touch-storm.sh <label> <rounds>` runs it on the Simulator.

Not done here (needs the phone, see the end): the 200-run on the iPhone and the 30 minute soak.

## 2. People (design.md 11.5)
- **Contract.** `contracts/people.json` and `layout.json` are bundled. `Core/People.swift` decodes them: people, spots, activities, and the picker list per person (only activities whose `who` includes them, in the design's order: Aayush gets Coding, Working, Gaming, Watching TV, Chilling; Sid gets Working, Gaming, Watching TV, Fixing car, Chilling).
- **Presence.** A person is here when their `person_entity`'s state is `zone.warehouse`'s name (read from the hub, `Warehouse` by default). Any other zone is away: only here or not is used. `since` is the person entity's `last_changed` while here.
- **Who you are.** The signed-in user is the person whose entity's `user_id` is the hub's `auth/current_user` id. In demo mode that is Aayush.
- **Bridge 1.4.** `PeopleModel` subscribes (through the hub listener) to every `person_entity`, `activity_entity` and `ghost_entity` and `zone.warehouse`. It sends `people` (`id`, `present`, `ghost`, `override`, `since`) after `init` (replayed after every `ready`) and on every change. `override` is null for `automatic`, unknown values, and activities that person can't do. The app takes `personActivity` (shown on the card and strip), `personTap` (the card) and `personLongPress` (the card; yours has the picker). Unknown ids are ignored.
- **Here now.** At the top of the Devices list: a tile per person with a round face in their marker color, a green dot while here, faded and desaturated while away, and the status line. On the peek strip, small faces next to the Devices title whenever someone is here (not in Ghost mode). A tap opens the card.
- **Person card.** Face, name ("Aayush (you)" on yours), status ("Fixing the M5 · here since 2:14 PM", "Gaming with Sid", "Playing Gran Turismo 7 · ...", "Away"). On your own card, the picker: Automatic plus your activities, "Only you can change what you're doing." It writes `input_select.select_option` on your `activity_entity`, so both phones agree. Someone else's card has no picker.
- **Ghost mode.** Settings, for yourself only: `input_boolean.turn_on` or `turn_off` on your `ghost_entity`. Everyone else sees you as Away; your own card says "Ghost mode".
- **Own only.** `PeopleModel.setOverride` and `setGhost` refuse any person but the signed-in one (`PeopleError.notYours`) before anything reaches the hub.

## 3. PS5
`game_console` rows show a chip (On or Off) and "Playing {media_title}", "On" or "Off"; no toggle. The card is read-only: Status (On or Off) and Playing (the game). DemoHub has the PS5 off, and `-scenario ps5_playing` plays Gran Turismo 7.

## 4. Place devices
Settings > Place devices closes Settings to a "Place devices" sheet at half height with every device. Picking a row (or its pin, or the device in the model) sends `select` and `place`; the next floor tap moves it in the twin, and its `placed` saves the position on the phone. "Done" (or dragging the sheet down) sends `mode: view`. Saved positions are now an overlay of positions only (`Application Support/devices.json`, version 2), so devices added to the contract later (the PS5) still appear for a phone that saved positions before; the Round 5 file format is still read. "Reset device positions" clears them and sends the contract defaults to the twin in a fresh `init`.

## 5. App icon
`scripts/icon.py` draws three variants as SVG (rendered with `rsvg-convert`): a pitched-roof garage with its door half up and warm light pouring out, a wide arched warehouse with a glowing roller door, and an isometric block like the app's model. All on the dark canvas with the purple accent. `shots/icon-variants.png` is the contact sheet. **Aayush picked the garage door.** `python3 scripts/icon.py --install door` wrote `Assets.xcassets/AppIcon` with light, dark (transparent background) and tinted (grayscale on black) 1024 x 1024 images. The home screen name stays `SmarterHomes`.

## 6. Layout check
`SIM_DEVICE="<name>" ./scripts/shots.sh testPeople,testSettings` on iPhone 15 Pro, 15 Pro Max, 17 Pro Max, 18 Pro and 18 Pro Max (`ios/shots/sizes/<device>/`: `people-strip`, `person-card-sid`, `person-card-me-picker`, `settings`), and the 17 Pro in `ios/shots/`. All tests passed on every size and every shot was checked by eye: nothing clipped or overlapping, the model sits in the band above the sheet. Two fixes came out of it:
- The Here now tiles cut "Here since 2:14 PM" to "Here since..." on the 15 Pro; the status now wraps to two lines.
- The own card had a band of empty glass under the picker; it is 360 pt tall now (Sid's is 200).
On the 15 Pro and 18 Pro, Settings now scrolls to reach Reset device positions and Sign out (one more tile and one more button than before). That is the sheet's normal scroll at full height, not clipping.

## 7. Evidence
All in `ios/shots/` (17 Pro, demo mode, `ScreenshotTests`):
- `people-strip`: Devices at half with the faces next to the title and Here now (both here).
- `person-card-sid`: Sid's card as Aayush sees it, no picker, "Only Sid can change what they're doing."
- `person-card-me-picker`: Aayush's own card with Coding picked ("Coding · here since 2:14 PM").
- `ghost-mode`: Settings with Ghost mode on.
- `ps5-card`: the PS5 card playing Gran Turismo 7 (and its pin label in the model).
- `place-devices`: Place devices with the thermostat picked ("Tap the floor").
- `icon-variants`: the three icon variants.
- `motion/people-arrive-tap-card.mp4` (10.7 s): Sid arrives (his face joins Aayush's at peek), a tap opens his card ("Here since 2:31 PM"), close.
- `touch-storm-sim.log` (30 of 30 clean) and the three step logs that show the abort and each fix.
- Unit tests in `HomeDTTests/PeopleTests.swift` (13, all pass): presence mapping (zone name from the hub, other zones away, `since` only while here), override parsing per person, Ghost mode, `user_id` mapping, the `people` message on every change, own-avatar-only overrides and Ghost mode (nothing reaches the hub for Sid), avatar taps and the picker only on your own card, status lines from `personActivity` and Ghost mode, the PS5 row, saved positions over the contract, and Place devices (`mode`, `place`, `placed`, reset).
- `check.sh`: see the checklist. It now also lists the Round 6 proofs by name.
- `realhub.sh` against the dev hub: **not run**, see Blockers.

## What the phone session needs (step 1)
- The iPhone unlocked, plugged in and trusted, Developer Mode on, and **Settings > Developer > Enable UI Automation** on (the Round 5 phone run stopped with "Not authorized for performing UI testing actions").
- `DEVELOPMENT_TEAM=<team id> ./scripts/touch-storm.sh phone 200` (about 70 to 90 minutes; it keeps the screen awake). Passes when `shots/device/touch-storm-phone.log` says 200 of 200 clean and no new crash report.
- The 30 minute soak: there is no soak script yet. The closest is one long storm launch: `PER_LAUNCH=100 ARGS="-touchStorm -perf" DEVELOPMENT_TEAM=<team id> ./scripts/touch-storm.sh soak 100` (one launch for most of the run, about 30 to 40 minutes on the phone), then copy `Documents/perf.jsonl` off the phone for memory over time. If Round 7 wants a proper soak, it is a small addition to `device-perf.sh`.
- Someone at the Mac for the signing prompt the first time.

## Contract requests
None. Everything is built against `people.json`, `layout.json`, `devices.json` and bridge 1.4 as written.

## Blockers and notes
1. **Dev hub people pass not run** (the one open Done-when item). To run it: sign the app in on the iPhone 17 Pro simulator at `http://localhost:8123`, ideally with Aayush's owner account (linked to `person.aayush`), so the picker and its writes to `input_select.homedt_activity_aayush` are checked too. Then run `ONLY=people PEOPLE_SH=/Volumes/Work/GitHub/WarehouseDT-hub/hub/dev/people.sh ./scripts/realhub.sh` (drop `PEOPLE_SH` once `hub/people` is merged). It runs `people.sh` reset, Sid out, Aayush ghost on and off, Sid in and PS5 play, and checks each in the strip, the cards and the PS5 row and card. It confirms at most one card has a picker and that the picker's choice lands on the hub, then shots `realhub-people-*`, `realhub-ps5-card` and `realhub-person-card-sid`. I couldn't find a Simulator app in this Xcode 27 install; the sign-in has to happen through whatever window Aayush used in Round 4.
2. **The twin in the app doesn't speak bridge 1.4 yet,** so no avatars show in 3D and nothing sends `personTap`, `personLongPress` or `personActivity`. The app side is covered by unit tests through `TwinBridge.handle`. Once twin-people merges and `npm run build:ios` runs, it should work without app changes, since both sides follow the protocol text.
3. **Hub helpers vs `who`.** Both `input_select`s accept every activity id (hub-people note 1). The app writes only ids from the person's `who` and reads anything else as automatic, so a stray value can't show the wrong thing. Hub-people's automation resets an override when the person leaves; the app follows the helper, so both phones agree.
4. **Saved positions changed format** (version 2, positions only). The Round 5 full-file format is still read, so a phone that had moved pins keeps them and gains the PS5.
5. **The storm in the log ran one build before the final one.** After it I added one small hosting change: the slot keeps the web view sized to itself in `layoutSubviews`. The final `check.sh` includes the 2-round storm, which passed.
6. **Existing quirk, not fixed:** `.accessibilityIdentifier` on a plain SwiftUI container overrides its children's (Settings' `settings` hides `signout` and `placeDevices`), so UI tests find those buttons by label. My new containers use `.accessibilityElement(children: .contain)` to avoid it.
7. **Tooling added:** `SIM=1` for `touch-storm.sh`; `SIM_DEVICE` and comma-separated tests for `shots.sh`; `sim_udid` picks a runtime that supports the device (the old one picked a device-only runtime and failed); `DERIVED_DATA` for a second build folder; and `people` and `state` steps in `sim.sh`.
