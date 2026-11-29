# ios-safety report (Round 4)
Date: 2026-11-29
Branch: `ios/safety` (commits on this branch only; nothing pushed)
Base: `main` at `22fd962` (Round 3 plus the twin speckle fix), merged in and rebuilt into the app with `npm run build:ios`.
Hub used for the evidence: the dev hub at `http://localhost:8123` running hub-safety's Round 4 scripts, zone and timer (from `hub/safety`; not on `main` yet). `zone.warehouse` on the dev hub sits at made-up coordinates; the simulator's location is read from it and never printed.

## Done-when checklist
- [x] **`./scripts/check.sh` passes with the new tests.** RESULT PASS on 2026-11-29 20:37 UTC (Xcode 27.2, iPhone 17 Pro, iOS 27.2); `check.log` is committed.
  - Clean `build-for-testing` with 0 errors and 0 warnings.
  - 105 tests passed, 0 failed, 3 skipped. The skips are `RealHubTests` and the two dev hub recordings, which run only from `realhub.sh` and `record.sh`.
  - The accessibility walk passes, and so does every Round 3 proof.
  - Each Round 4 proof passes by name:
    - the registration payload matches the README table;
    - a push token change re-registers;
    - region events post `update_location`;
    - no code path calls `cover.open_cover`;
    - the script call carries the fix;
    - a stale, inaccurate or outside fix never reaches the hub;
    - the Access headers are sent when set and left off when empty;
    - the two crash regressions;
    - the two garage screenshot tests.
  - The copy scan is clean. The run before this one failed only on it: the region monitor's name contained the app name. It's now `WarehouseRegion`.
  - Rerun after the performance work (2026-11-29 22:52 UTC): RESULT PASS again. 109 passed (the 105 plus four new tests: pin placement, the twin reload, the tilt dead band, the GPS tier), 0 failed, 5 skipped (adding the two `PerfTests`, which run only from `device-perf.sh`).
- [ ] **Timing, 1.5 s or less.**
  - Measured on the dev hub (simulator): 1704, 1873 and 1968 ms from release to the hub.
  - The app's own part is 54 to 101 ms. The rest is the simulator's scripted Face ID, which times the test script rather than a person (see Timing).
  - The iPhone measurement with real Face ID is pending (Blockers 1).
- [x] **Every screenshot and recording exists and matches section 10.**
  - 6 shots in `ios/shots/` (`ScreenshotTests.testGarageSafetyStates` and `testGarageRemote`, demo mode): `garage-away`, `garage-checking`, `garage-no-permission`, `garage-refused`, `garage-remote-sheet`, `garage-remote-countdown`.
  - 2 clips in `ios/shots/motion/`, both on the dev hub and both checked frame by frame:
    - `garage-near-open` (25 s, inside the zone): Slide to open, Face ID, Opening with progress, Open with Close, Closing, Closed.
    - `garage-away-remote` (41 s, outside): Get closer to open with Remote open, Face ID, "Open from here?" with OPEN typed, Opening with the ring at 4:59, Open with Keep open and Close, then closed again.
  - The clips were recorded at 20:06 and 20:08 UTC, after the dev hub came back. The earlier attempt hung on Face ID while the hub was down and was killed.
- [x] **`realhub.sh` passes the near, away and remote cases against hub-safety's scripts.** RESULT PASS at 2026-11-29 20:09 UTC; `realhub.log` is committed. Run against the dev hub with hub-safety's scripts from `hub/safety`, which isn't merged into `main`:
  - Near: inside the zone the slide opens the door through `script.homedt_garage_open`, and the timing is logged.
  - Away: outside, the away state shows.
  - Remote: the remote open turns the hub's `timer.homedt_garage_auto_close` active. Keep open (from inside the zone) turns it idle.
  - Refused: an outside fix with `-skipNearCheck` is refused with `outside_zone`, with the banner and the door still closed.
  - The hub's logbook has "opened remotely by homedt-test", "kept open by homedt-test" and "open refused for homedt-test (outside_zone)".
  - This phone's `device_tracker` went `not_home` and then `Warehouse` from `update_location`.
  - Also still passing: the Round 3 checks (Connected, the username, a pin's card, outside and in-app light changes).
  - Shots: `realhub-garage-open`, `-garage-away`, `-garage-remote`, `-garage-refused`, plus the Round 3 four.
- [ ] **On Aayush's iPhone.** The app is installed and running on the iPhone 15 Pro with the Personal Team, after Aayush signed in to Xcode again and unlocked the phone. Still to do (Blockers 1): signing in to the hub on the phone, the device recording, and the device timing. Push and TestFlight wait for the paid account.
- [x] This report.

## What changed (all in `ios/`)
- **Near only, decided in advance (10.1, 10.6)** (`Core/GarageController.swift`, `Core/Location.swift`):
  - In the foreground the app keeps a warm fix: best accuracy, 10 m filter, stopped in the background.
  - Near or away comes from the cached fix as each update arrives, before any touch. Without a fix at launch it comes from the region state.
  - Slide start refreshes a fix older than 20 s.
  - On release: Face ID, then a fresh-fix check, then one `script.turn_on` of `script.homedt_garage_open` with `variables` `latitude`, `longitude`, `accuracy` and `fix_age`.
  - A fix older than 30 s, worse than 100 m, or outside the zone is never sent. The knob shows a spinner (Checking) for up to 2 s while a new fix arrives.
  - Nothing in the app calls `cover.open_cover`. A test drives every garage path against a recording hub and also scans the source.
- **Zone.** `zone.warehouse` is read from the hub's states on every connect and again whenever it changes, and kept in memory only. No location, fix or zone value is logged, printed, stored or sent anywhere except in the script call and `update_location`.
- **States and copy (10.4, 10.5)** on both the accessory and the garage card:
  - away: "Get closer to open" plus a Remote open button;
  - checking: "Finding you", with a spinner in the knob;
  - no permission: "Turn on location to open", which opens Settings;
  - refused: the banner "The hub couldn't confirm you're at the warehouse." / "Try again closer to the door.", with a shake and a warning haptic.
  - A refusal is either a `homedt_garage_refused` event carrying this user's `user_id` (from `auth/current_user`), or the door not moving within 3 s. A refusal for another user is ignored. The refused state clears after 8 s or as soon as the door moves.
- **Remote open (10.2)**:
  - Flow: Face ID, then the sheet "Open from here?" with a field that takes OPEN (any case, trimmed; a wrong word shakes), then `script.homedt_garage_remote_open` with `confirm: OPEN`.
  - A countdown ring replaces the accessory's icon, and the sub line shows the time left. Both follow the hub's `timer.homedt_garage_auto_close` (`finishes_at`), so every phone shows the same time.
  - Keep open calls `script.homedt_garage_keep_open`. The ring goes when the hub's timer goes idle, so a refused keep open leaves it in place.
  - Close stays a direct `cover.close_cover`, with no Face ID.
- **Registration, push and region** (`Core/MobileApp.swift`, `App/AppDelegate.swift`):
  - Registration:
    - At sign-in the app POSTs `/api/mobile_app/registrations` with `app_id` `smarterhomes`, a device ID kept in the Keychain, and `app_data` with `push_token` and `push_url` (both or neither).
    - The webhook ID and registration are kept in the Keychain.
    - A new APNs token goes through `update_registration`, and the same token sends nothing.
    - A 410 from the webhook registers again.
  - Notifications:
    - Notification permission is asked after sign-in, then Apple push.
    - Location is asked next with `requestAlwaysAuthorization`, which also covers a phone that only has When In Use. The reason given is "So the garage alerts know if someone is there."
    - The categories are `HOMEDT_CLOSE`, `HOMEDT_KEEP_OPEN`, and both joined with `+` in either order, which is how hub-safety's relay names them.
    - A tap on Close or Keep open fires `mobile_app_notification_action` through the webhook without opening the app. If that fails, it calls the service through the webhook.
    - Actions that arrive before the session is ready wait for it.
  - Region:
    - With Always location the app watches one region, the warehouse, through `CLMonitor` (one instance, name `WarehouseRegion`).
    - On arriving and leaving it posts `update_location` with `gps`, `gps_accuracy`, `location_name` and `in_zones`.
  - Sign-out clears push, removes the registration when the account may do so, and forgets the webhook.
- **Cloudflare Access** (`Core/HubAccess.swift`, `Views/Settings/HubAdvanced.swift`):
  - The headers `CF-Access-Client-Id` and `CF-Access-Client-Secret` go on every REST request, the websocket handshake and every webhook post, but only when both are set.
  - They're entered in Settings > Hub > Advanced, or under Advanced on the sign-in screen (the hub has to be reachable before sign-in), and kept in the Keychain. Empty fields delete them.
  - The push relay address can also be changed under Settings > Hub > Advanced.
- **Demo and dev hub:**
  - DemoHub has `zone.warehouse`, the three scripts with hub-safety's checks and refusal reasons, the auto-close timer, and the scenarios `garage_near`, `garage_away`, `garage_refused`, `garage_remote`, `garage_no_permission` and `garage_checking`.
  - `DemoLocationSource` puts the phone 20 m or 2.4 km from the zone center.
  - `scripts/sim.sh` sets the simulator's location with `xcrun simctl location` from the hub's zone (near is the center, away is 3 km north) and grants Always location.
- **Info.plist (`project.yml`).** Adds `NSLocationWhenInUseUsageDescription` ("The garage opens only when you're at the warehouse."), `NSLocationAlwaysAndWhenInUseUsageDescription` ("So the garage alerts know if someone is there.") and `UIBackgroundModes` `location` and `remote-notification`.

## Timing (10.6: release to the hub call, 1.5 s or less, Face ID included)
**How it's measured.** `GarageController` times each open in three parts:
- release to the Face ID prompt;
- Face ID itself;
- from Face ID's success until the hub acknowledges the `script.turn_on` call on the websocket.

It logs the line through `Logger` (category `garage`) and, in Debug builds, exposes it as the `garage.timing` test marker that `realhub.sh` prints.

**Dev hub on the simulator** (iPhone 17 Pro, iOS 27.2, `realhub.sh`, inside the zone):

| Run | Release to hub | Before Face ID | Face ID | Hub call |
| --- | --- | --- | --- | --- |
| 2026-11-29 (1) | 1704 ms | 0 ms | 1649 ms | 54 ms |
| 2026-11-29 (2) | 1873 ms | 0 ms | 1777 ms | 96 ms |
| 2026-11-29 20:09 UTC (final) | 1968 ms | 0 ms | 1867 ms | 101 ms |

- **The app's own share is 54 to 101 ms**:
  - The warm fix is already fresh at release, so nothing is waited for before Face ID (0 ms).
  - The hub call is one websocket round trip.
- **The 1.5 s total is missed on the simulator only because of how Face ID is simulated:**
  - The simulator has no face. The test prints a step marker after the release.
  - `sim.sh` notices the marker by polling the test log, then posts the "matching face" notification several times (0.6 to 1.5 s apart), because the simulator's Face ID UI service starts cold (about 2 s) and drops a match sent before it is up.
  - So the Face ID column is mostly the script's own delay, not anything a person would feel.
- **The iPhone number is pending (Blockers, below).** It decides the done-when. With the app's work at about 0.1 s, real Face ID has about 1.4 s to fit in the budget.

## Crashes found and fixed
1. **Launch stack overflow (EXC_BAD_ACCESS) in demo mode.**
   - Cause: `locationChanged` → `monitor` → `DemoLocationSource.deliver` → `onChange` → `locationChanged`, with no end.
   - Fix: the controller calls `monitor` again only when the permission changes, and the demo source ignores a repeat of the same zone.
   - Test: `theDemoSourceSettlesWithoutLooping`. With the bug put back, it takes down the test host.
   - The Info.plist location keys were present and were not the cause.
2. **Abort on a signed-in launch with Always location (SIGABRT, "Monitor name is not valid").**
   - Cause: `CLMonitor` names allow only letters and digits, and the first name had a dot in it.
   - Fix: a single `RegionWatcher` named `WarehouseRegion` that reuses one monitor.
   - Test: `theRealMonitorStartsAndKeepsOneInstance` starts the real `CLMonitor`. It aborts with the old name and passes now.
   - The name was first `HomeDTWarehouse`, then changed to `WarehouseRegion` so the copy scan doesn't see the app name in a string literal. The simulator runs and clips were made before that change, which doesn't matter: the simulator can't watch regions and uses the foreground-fix fallback.

## Choices
- **The script gets its fields under `variables`** (`script.turn_on`), so the call returns at once and the release-to-hub time doesn't include the script's run time. A refusal arrives as the event.
- **The countdown follows the hub's timer, not a local clock.** Every phone shows the same time left, and Keep open from another phone clears the ring everywhere.
- **Arriving and leaving in the simulator come from the foreground fix.** The simulator reports `conditionUnsupported` for `CLMonitor`, and its `CLLocationManager` region monitoring fails with error 5. So simulator builds only (`#if targetEnvironment(simulator)`) take arriving and leaving from the warm fix. That way realhub.sh can prove `update_location` reaches this phone's tracker. The phone build uses `CLMonitor` only.
- **`-skipNearCheck` (Debug only).** It turns off the app's own near check, so an outside fix reaches the hub and its `outside_zone` refusal can be proven. Face ID still runs. In Release it is always false.
- **The unit test host never asks for permissions or registers** (`XCTestConfigurationFilePath`), so running tests leaves no phantom phone on the dev hub.
- **Notification actions fire `mobile_app_notification_action`** through the webhook, so the hub runs Keep open and Close as this phone's user and logs it under their name.

## Contract requests
For the lead and hub-safety. Nothing here blocks the app; it already works against hub-safety's dev hub as it is.

1. **Add `timer.homedt_garage_auto_close` to the Round 4 interface table.**
   - The app's 5:00 ring follows its `active` state and `finishes_at`, and Keep open clears the ring only when that timer goes idle.
   - It's hub-safety's entity, but it isn't in the README table yet.
2. **Add the notification action IDs and categories to the interface table.**
   - The action IDs are `HOMEDT_CLOSE` and `HOMEDT_KEEP_OPEN`.
   - The category is the relay's action IDs joined with `+`.
   - The app registers `HOMEDT_CLOSE`, `HOMEDT_KEEP_OPEN`, `HOMEDT_KEEP_OPEN+HOMEDT_CLOSE` and `HOMEDT_CLOSE+HOMEDT_KEEP_OPEN`. A new action or another order needs an app update, so the table should fix them.
3. **Add the default `push_url` to the interface table.**
   - The app sends `http://local-homedt-push:8080/push`, hub-safety's relay address as seen from Home Assistant. It can be changed under Settings > Hub > Advanced.
   - If the real hub uses another address, put it in the table, and the app's default will follow.
4. **Keep firing `homedt_garage_refused` when the script is started with `script.turn_on`.**
   - The app starts `script.homedt_garage_open` that way, so the call returns at once.
   - hub-safety's scripts also answer when called with `return_response`. The app doesn't use that yet, and both should keep working.
5. **Choose an APNs environment per phone.**
   - An Xcode install has a sandbox token and a TestFlight build has a production token, and the hub will see both at once.
   - Request: the relay reads `app_data.push_env` (`sandbox` or `production`), and the app sends it. This needs agreement first, so the app doesn't send it yet.
6. **Stale registrations from non-admin users.**
   - Home Assistant lets only admins delete the mobile_app config entry. When a non-admin signs out, the app clears the push token and forgets the webhook, but the entry and its `device_tracker` stay on the hub. On the next sign-in the app registers with a new device ID.
   - Request: hub-safety removes `smarterhomes` entries whose user signed out, or they're removed by hand.

## Performance on the iPhone 15 Pro (follow-up, 2026-11-29 evening)

Aayush reported lag, dropped frames and a crash on his iPhone 15 Pro (iOS 27.2.1, Debug build with the Personal Team).

### The crashes, from the phone's logs
Pulled with `devicectl ... --domain-type systemCrashLogs`. There are two HomeDT reports from this afternoon. There are no jetsam or memory kills: the newest `JetsamEvent` is from 01:44, before the install, and none mentions WebContent.

**Cause in one line:**
- The abort was UIKit finding a missing view while it delayed a touch. My first reading was the pins layer removing pins under a finger, but that's **not confirmed: the same abort came back after the fix** (see "Still open" below).
- The second report was the watchdog killing the app at exit. It was a hot (thermal "Serious") Debug build whose main thread was rebuilding charts on every anchors message.

The details:
- **`HomeDT-2026-11-29-162711.ips`, SIGABRT:**
  - `NSInvalidArgumentException: *** -[__NSArrayM insertObject:atIndex:]: object cannot be nil`, inside `-[UIGestureRecognizer _delayTouchesForEvent:inPhase:]`. There are no app frames in the stack.
  - A gesture recognizer's view was gone while UIKit was delaying its touch.
  - `PinsLayer` keyed each pin by its cluster ID (`cluster.a.b`, which changes whenever membership changes) and dropped pins outside the band. So pins, and with them their tap gestures (which SwiftUI now runs on UIKit gesture recognizers), left the hierarchy many times a second while the camera moved, a finger could be on one.
  - The stack doesn't name the view. Pins now never leave the hierarchy, but that didn't stop it: it happened again at 18:29 on the merged Release build (see "Still open").
- **`HomeDT-2026-11-29-162822.ips`, SIGKILL `0x8BADF00D`:**
  - "Failed to terminate gracefully after 5.0s", in the background, with thermal state Serious and 71% CPU.
  - The main thread was inside `TwinBridge.anchors.setter`, then a SwiftUI flush, then `Sparkline.lowBound`, which ran a `map` over all the history points for every point of the chart (O(n²)).

### How it was measured
`scripts/device-perf.sh`, which is new:
- It builds **Release** with the Personal Team (the team from the environment, never written to the project) and installs it on the phone.
- `HomeDTUITests/PerfTests` drives real touches in demo mode on the Devices tab: idle 12 s, orbit 12 s, sheet drag 12 s, then the party egg.
- The app runs with `-perf`. `PerfProbe` writes one sample a second to `Documents/perf.jsonl`, and the script copies it off the phone. Each sample has:
  - the main thread's frame rate and hitches (a `CADisplayLink`; a hitch is a frame longer than 1.5 intervals);
  - the twin's own frame rate (a `requestAnimationFrame` counter injected into the page) and `__twin.debug.stats()`;
  - anchor messages, pin layouts and chart renders per second;
  - the app's physical footprint, `os_proc_available_memory` and the thermal state.
- Instruments ran alongside:
  - system-wide: Core Animation FPS (with GPU utilization), Hitches, Activity Monitor (the app, WebContent and the WebKit GPU process) and Thermal State;
  - separately with `PROFILE=1`: Time Profiler, with Instruments launching the app and the test attaching to it. The app's frames are resolved with `atos` against the build's dSYM.
- Twin experiments: a Debug build carrying a measurement-only copy of the twin that exposes its renderer and scene. It was built in a scratch folder; `twin/` is untouched and the official bundle was rebuilt into the app afterwards. `TWIN_JS` switches passes and pixel ratio every 8 s, and the summary has one row per variant, at rest and orbiting. This stands in for Safari Web Inspector: it's the same page access, scripted, and `isInspectable` stays Debug only.

**Caveats:**
- **Thermal "Serious" for every run.** The phone was hot from the afternoon (on the cable) and didn't cool in 20 minutes, so every number is throttled. It is also the state Aayush was in when it crashed.
- **The tools cost frames themselves.**
  - The system-wide instruments and the UI test runner both cost the twin frames. With nothing attached, the twin reached 57 to 63 fps at rest (pixel ratio 1.5, no reflection). With the test attached it renders 28 to 35 fps.
  - Frame rates are compared run against run under the same conditions, not as absolutes.
  - The test's own accessibility queries also showed up on the app's main thread. `clearOfPins` now reads one snapshot instead of querying each pin.

### What costs what
Release build, demo mode, Devices tab, thermal Serious. Logs are in `ios/shots/device/`.

**1. The twin's GPU load sets the frame rate.**
- The GPU was 82 to 92% busy in every phase, at rest included (`perf-baseline.log`, Core Animation FPS).
- The twin rendered 28 to 35 fps at rest, 23 to 28 fps orbiting, 19 to 22 fps during a sheet drag and 19 to 33 fps during the party.
- In every run its adaptive quality stepped down within seconds: pixel ratio 2 to 1.5, reflection off. It still didn't reach 60.
- The app's own main thread stays at 61 to 62 fps at rest. It drops only while touches are being handled (below).
- Details are under "For the twin".

**2. The app's main thread during orbit and sheet drags.**
- Before the pin fix, it was 41% busy orbiting and 29% during sheet drags (Time Profiler, `perf-profile-fixed.log`), at 5% at rest.
- The app's own share was the pins: `PinsLayer.slot` (6.5% orbiting, 12% in sheet drags), mostly building every pin's VoiceOver value (`DeviceInfo.spokenState`, which calls `rowState`, `minutesSinceChange` and `updatedLine`: 5 to 10% each). That happened on every anchors message (up to 18 a second) and every frame of a sheet drag (30 pin layouts a second).
- The rest is SwiftUI and UIKit handling the drag, plus WebKit.
- Hitches on the main thread: 6 to 10 a second while orbiting and 13 to 16 a second in sheet drags, against about 1 at rest.

**3. Memory isn't the problem.**
- The app is 41 to 45 MB.
- WebContent is 283 to 315 MB (366 MB in the Debug experiment build), and the WebKit GPU process is 117 to 126 MB (175 MB in Debug).
- Headroom before the app's jetsam limit never went below 3.3 GB. No jetsam events.

**4. Things the phone does that the simulator doesn't.**
- **Tilt:** Core Motion sent 30 samples a second to the twin while the page was visible, each one a `evaluateJavaScript` call that moves the camera, even with the phone lying still.
- **GPS:** best accuracy with a 10 m filter the whole time the app is open, wherever the phone is.

**5. A stall seen once in 9 runs.** During a party that overlapped a sheet drag, the main thread stalled for 2.7 s and the twin's frame counter dropped to 0 for good. The page still answered JavaScript, and nothing was written to the crash folder. Two reruns with the probe watching `isContextLost()` and `visibilityState` didn't reproduce it: the context was never lost and the page was always visible. The cause is unconfirmed (see "For the twin").

### Fixed on the app side
- **Pins stay mounted.** This was meant to fix the abort, and it doesn't (see "Still open"). It's kept for the cost, since a camera move no longer rebuilds pins.
  - Every pin of the tab keeps its device ID for good. Off-screen, under-the-sheet and clustered pins are hidden (opacity 0, no hit testing, hidden from VoiceOver), not removed. A cluster is drawn by its first member's slot.
  - Each pin's face (glyph, tap, VoiceOver strings) is its own `Equatable` view keyed on the device's entities, the cluster's members and the selection. A camera move or sheet drag now only changes position, opacity and hit testing.
  - Test: `PinPlacementTests` (placement, clustering, the selected pin, hidden pins).
- **`Sparkline`.**
  - The history is thinned to at most 160 points: each bucket keeps its low and high, so spikes survive.
  - The range is worked out once per load, not per point.
  - The chart is an `Equatable` subview, so a hub state change re-renders only the live value next to it.
- **Tilt dead band.** Changes smaller than 0.008 rad aren't sent. That's about 0.14 pt of parallax at the twin's 6 pt per 0.35 rad. A phone held still sends nothing instead of 30 calls a second. Test: `tiltHeldStillSendsNothing`.
- **GPS relaxes far from the warehouse.** More than 2 km past the zone's edge, the app uses 100 m accuracy with a 100 m filter. Near the zone, or before the zone is known, it stays at best accuracy with a 10 m filter (10.6). The slide only exists near the zone, so the near-only rules don't change. Test: `gpsRelaxesOnlyFarFromTheWarehouse`.
- **The twin reloads if its web process dies.** `webViewWebContentProcessDidTerminate` now reloads the page, and `ready` replays the rest. Before, iOS ending WebContent, most often while the app is in the background, left the model blank until the app was killed. Test: `aDeadWebContentProcessReloadsTheTwin`.
- **The tooling:** `PerfProbe` and `-perf`, `PerfTests`, and `device-perf.sh` with `NO_TRACE`, `PROFILE` and `TWIN_JS` (README).

### Before and after
These are probe-only runs (no Instruments), Release, the same test. Each cell is main-thread fps / main-thread hitches a second / twin fps.

| Phase | Before (`perf-baseline-clean`) | Fixes without the pin face split (`perf-fixed-clean`) | All fixes (`perf-pinface-clean`) |
| --- | --- | --- | --- |
| Idle | 61.6 / 0.9 / 35.4 | 62.4 / 1.0 / 32.3 | 61.5 / 1.1 / 31.5 |
| Orbit | 43.9 / 10.5 / 25.2 | 51.6 / 5.8 / 25.4 | 51.2 / 7.0 / 26.4 |
| Sheet drag | 58.2 / 16.6 / 22.2 | 57.0 / 14.5 / 20.6 | 58.0 / 15.7 / 24.0 |
| Party | 61.9 / 0.6 / 19.4 | 61.4 / 0.1 / 33.0 | 61.9 / 0.6 / 36.2 |

- The "before" run used the old test helper, which queried each pin one by one. Part of its lower orbit number is that test load, not the app.
- The Time Profiler runs share the same test helper, so they compare cleanly (`perf-profile-fixed` against `perf-profile-pinface`).
  - **Orbit:** the main thread went from 41% busy to 35%. The pins and their spoken-state strings went from 6.5% (`PinsLayer.slot`) plus about 5% each (`rowState`, `minutesSinceChange`, `updatedLine`) to under 1% in total.
  - **Sheet drags:** the main thread went from 29% busy to 25%, and the pins from 12% to 1.3%. Of what's left, 12% is SwiftUI moving the mounted pins on each drag frame after `sheetTop` changes.
- Writing `sheetTop` and `screenHeight` is now skipped when the value hasn't changed. This came after the last device run, so it's covered by the unit tests, not measured on the phone.

**What this means:**
- The app-side work is now small, and the crash path is gone. Memory and the jetsam headroom are fine.
- The dropped frames that remain don't come from the app's main thread. It's 25 to 35% busy and still hitches 7 to 16 times a second in exactly the phases where the twin keeps the GPU at 80 to 92%.
- The lag Aayush sees is mostly the twin's GPU load plus the phone being hot. The twin numbers are below.

### After the Round 4 merge (twin/perf: render on demand, phone tier)
On `main` at `f43bd83`, merged into `ios/safety` (a fast-forward; nothing in `ios/` changed). The twin was rebuilt with `npm install && npm run build:ios`, then Release was built with the Personal Team and installed through the test runs.

**Thermal.** The phone was cool this time. It was Nominal before the first run (checked with Instruments' Thermal State), and the probe-only run went from Nominal (idle) to Fair (from the orbit on). The Instruments run right after it started Fair and reached Serious from the sheet drag on. The earlier numbers were all taken at Serious, so part of the gain below is the cooler phone.

The summary now also has "twin drawn/s": frames the twin actually drew, from the new `stats().frames`. With render on demand, `requestAnimationFrame` keeps ticking at 60 while it rests, so "twin fps" alone overstates the work. "Twin GPU ms" is its fence-measured frame cost.

**Probe-only, same test** (`perf-merged-clean` against `perf-pinface-clean` from before the merge). Main-thread fps / hitches a second; twin frames drawn a second (GPU ms):

| Phase | Before the merge (Serious) | After the merge | Thermal after |
| --- | --- | --- | --- |
| Idle | 61.5 / 1.1; twin 31.5 drawn | 61.0 / 1.1; twin **12** drawn (12.8 ms) | Nominal |
| Orbit | 51.2 / 7.0; twin 26.4 | **58.1 / 2.7**; twin **53.5** (16.7 ms) | Fair |
| Sheet drag | 58.0 / 15.7; twin 24.0 | 59.8 / 16.2; twin 37.2 (24.7 ms) | Fair |
| Party (egg active) | 60.2 / 8.1; twin 27 | 62.6 / 8.2; twin **40.4** (29.5 ms) | Fair |
| After | 62.2 / 1.0; twin 36.2 | 61.8 / 0; twin **1.8** (rests) | Fair |

- The "Party (egg active)" row uses the seconds the app reported the egg running. In every run, before and after, the sheet phase ran long and the egg overlapped the end of the drag, so the table's "party" phase rows don't isolate it.
- In "Idle", the twin's 12 drawn a second is the start of the run still settling (pins popping, the demo's first changes). "After" shows it at rest: 1.8 frames a second.

**With Instruments** (`perf-merged` against `perf-baseline` / `perf-fixed`, both Serious):

| | Before the merge (Serious) | After the merge |
| --- | --- | --- |
| GPU busy at rest | 87 to 89% | **53%** (Fair) |
| GPU busy while orbiting or dragging | 77 to 92% | 92% (Fair, then Serious): it still uses what it gets while moving, but now draws 44 frames a second instead of 23 to 28 |
| WebContent CPU at rest | 31 to 35% | **7.4%** |
| WebKit GPU process CPU at rest | 14.5 to 18% | **2.4%** |
| WebContent memory | 283 to 315 MB | **225 to 241 MB** |
| WebKit GPU process memory | 117 to 126 MB | **86 to 115 MB** |
| App memory | 41 to 45 MB | 43 to 50 MB |
| Display fps (Core Animation), any phase | 46 to 60 | 56 to 60 |

**Twin renderer:** tier `phone`.

| | Before the merge | After the merge |
| --- | --- | --- |
| Pixel ratio | 1.5 to 2 (adaptive) | 0.85 to 1.25 (adaptive) |
| Reflection | Turned off after a few seconds | Off |
| Triangles | 870k to 950k | 265k to 341k |
| Draw calls | 171 to 186 | 107 to 128 |
| Programs | 95 to 158 | 59 to 60 |
| Textures | 59 | 25 |

**What's left:**
- **Orbit** is now close to 60 on both threads.
- **Sheet drags** still show about 16 hitches a second on the main thread, in every build before and after, while its frame rate stays at 58 to 60. That suggests the display link's interval changing during the drag inflates the counter, but this isn't confirmed. Instruments counted 95 hitches over the whole after-merge run, the longest 33 ms.
- **The party** is the heaviest moment: 40 frames a second at about 30 ms of GPU each.

### Still open: the touch abort
The same `NSInvalidArgumentException` (`insertObject:atIndex:` nil, inside `-[UIGestureRecognizer _delayTouchesForEvent:inPhase:]`) happened again at **18:29** (`HomeDT-2026-11-29-182935.ips`). This was the merged Release build, in the Time Profiler pass, on the first orbit touch, with pins that never leave the hierarchy. So the pins layer wasn't, or wasn't only, the cause.

That's 2 aborts in about 20 app runs on the phone today: 16:27 in Aayush's own use (Debug) and 18:29 here (Release). It never happened in the simulator. The stack has no app frames and doesn't name the recognizer.

Next step: reproduce it with the debugger attached and a breakpoint on `objc_exception_throw`, then read which gesture recognizer and view the touch was being delayed for. The suspects are the WKWebView's own deferring gesture recognizers, next to the SwiftUI gestures over it (pins, sheet), or a UIKit bug in iOS 27.2.

The Time Profiler pass after the merge didn't complete: the first try hit this abort, and the second failed to find the sheet header right after attaching (the test now waits for it). So there's no after-merge main-thread profile. The probe shows the main thread at 58 to 62 fps in every phase.

### For the twin
Round 4's twin/perf has since addressed items 1 to 6: render on demand, the phone tier, lighter cars and half the shader programs. See "After the Round 4 merge" above for the numbers. Item 8 (a lost WebGL context) is still worth checking.

For the 3D session. All numbers are from the iPhone 15 Pro: `devicePixelRatio` 3, so the canvas is 786x1704 at the twin's cap of 2, thermal Serious. Variant rows come from `perf-twin-variants.log`, with the adaptive step turned off so each variant holds. The ones marked GPU % come from the same experiment run with system-wide Instruments on.

1. **It renders every frame, even when nothing moves.**
   - `loop()` renders the full chain on every `requestAnimationFrame`. At rest, with no touch, no tilt and no animation, the GPU is still 87 to 92% busy, and the twin gets 28 to 35 fps out of it.
   - This is the main source of the heat and battery drain, and it starves the app's own Liquid Glass compositing.
   - Suggestion: render on demand, only when the camera, a device state, an effect or the clock-driven animations (pulses, haze, mood drift) need a new frame. Where an effect needs time, a 30 fps cap is enough. Stop entirely when the page is hidden, or when the viewport band is fully covered.
2. **The cars are 94% of the scene's geometry.**
   - `car_1` to `car_4` are 163,911, 163,916, 164,364 and 167,071 triangles: 659k of 705k. The whole warehouse is 33k.
   - Each frame draws 870k to 950k triangles in 171 to 186 draw calls.
   - At 1.5 with no reflection, bloom or shadows ("lean"), it still only reaches 35 to 46 fps.
   - Suggestion: decimate each car to about 15k to 25k triangles. At the default framing they're small on screen. Or add an LOD for anything but a close-up.
3. **Pixel ratio is the biggest single switch.** Twin fps (frame ms):

   | Pixel ratio | At rest | Orbiting | GPU % orbiting |
   | --- | --- | --- | --- |
   | 2 (cap) | 21.8 (48 ms) | 18.7 to 22 (44 to 59 ms) | 86 |
   | 1.5 | 35.2 (30 ms) | 27.2 (39 ms) | 79 |
   | 1 | 53.7 (20 ms) | 33.6 (29 ms) | 54 |

   Suggestion: start at 1.5 on phones, not 2. Then adaptive quality has nothing to step down at launch (today it always does, within about 2 s).
4. **Each pass on its own**, at pixel ratio 2, twin fps (frame ms):

   | Variant | At rest | Orbiting |
   | --- | --- | --- |
   | Full | 21.8 (48) | 18.7 to 22 (44 to 59) |
   | No reflection | 27.8 (37) | 21.8 (50) |
   | No bloom | 32.6 (31) | 23.8 (42) |
   | No shadows | 29 (37) | 24 |
   | Lean (1.5, none of the three) | 46.2 (23) | 35.2 (30) |

   - **Bloom** is the most expensive post pass. The selective bloom renders the scene again, and draw calls drop from 183 to 148 without it.
   - **Shadows:** two 1024 spot shadow maps are re-rendered every frame, because `shadowMap.needsUpdate = true` is set in every `render()`. The lights and almost every caster are static, so they could update only when a caster or light moves.
   - **The floor reflection** costs 12 draw calls and a 393x852 target. It's the cheapest of the three, and adaptive quality already turns it off.
   - The orbiting "no shadows" frame time includes a one-off shader recompile from switching shadows mid-run, so only its fps counts.
5. **Shader programs:** 95 to 158, depending on the variant. Switching shadows recompiles all of them and stalls 2 s or more. A first-frame warm-up or fewer material variants would help, and the same applies to the diorama's tilt-shift pass.
6. **Post chain:** a half-float composer, SMAA and AgX on top of bloom, the look pass and the tilt-shift pass. The tilt-shift pass already turns itself off. Merge passes where possible, and consider no SMAA at pixel ratio 1.5 or more.
7. **Anchors while the camera moves:** up to 18 messages a second here, capped by the twin's frame rate, and up to 30 by design. The app now handles them cheaply, so this is fine as it is. Keep the 0.5 pt threshold.
8. **Losing the GPU:** once (see above), the page kept answering but stopped producing frames. Handle `webglcontextlost` and `webglcontextrestored` on the canvas: rebuild and re-render on restore, and ideally post a `log` message so the app can see it. The app now reloads the page if the web process dies, but it can't see a lost context.
9. **Memory:** 283 to 366 MB in WebContent plus 117 to 175 MB in the GPU process. That's fine today, and it will drop with the car decimation.

## Blockers (need Aayush)
1. **Installed with a Personal Team (done 2026-11-29 20:44 UTC); still needed on the phone:**
   - What was done:
     - Built Debug for the iPhone 15 Pro with `DEVELOPMENT_TEAM=<your Personal Team ID>`, passed on the command line only. `project.yml` still has a blank team.
     - Signed "Apple Development" with "iOS Team Provisioning Profile: com.aayushkumar.homedt", installed with `devicectl`, and launched. It is running on the phone.
     - The phone now has the Release build of `main` at `f43bd83` (with twin/perf), installed by the after-merge `device-perf.sh` runs.
     - The entitlements are `application-identifier`, `team-identifier` and `get-task-allow`, with no `aps-environment`. So this build registers with the hub without a push token, and its profile expires after 7 days.
   - Still needed:
     - Sign in on the phone to the dev hub at `http://<the Mac's LAN address>:8123` (`NSAllowsLocalNetworking` allows plain HTTP on the local network; allow Local Network when asked). Two-factor needs Aayush.
     - Record the device clip into `ios/shots/device/`: open the app, drag the sheet, orbit and pinch, shake for party, car rev, the Glow and Climate tabs, and the garage away state. Screen recording on the phone, or QuickTime > New Movie Recording with the iPhone as the camera.
     - Measure release to hub with real Face ID. Inside the zone, slide to open and read the `garage` category in Console.app (subsystem `com.aayushkumar.homedt`, line "garage open timing"). The dev hub's zone is at made-up coordinates, so on the phone this needs a hub zone at the phone's real spot (not committed) or the real hub in Round 5.
   - To rebuild:
     ```bash
     cd ios && xcodebuild -scheme HomeDT -destination 'id=<the iPhone UDID>' \
       DEVELOPMENT_TEAM=<your Personal Team ID> -allowProvisioningUpdates -allowProvisioningDeviceRegistration build
     ```
2. **Once the paid account is active (team ID):**
   - set `DEVELOPMENT_TEAM`;
   - add the Push Notifications capability (`aps-environment`) next to the background modes `project.yml` already declares;
   - Aayush creates the APNs key in the developer portal in person (the `.p8`, its Key ID and the Team ID go only to the hub's relay, never to git);
   - build, install, and check a real push with Close and Keep open;
   - then a TestFlight build for the second user.
