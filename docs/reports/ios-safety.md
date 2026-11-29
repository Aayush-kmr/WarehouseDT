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

## Blockers (need Aayush)
1. **Installed with a Personal Team (done 2026-11-29 20:44 UTC); still needed on the phone:**
   - What was done:
     - Built Debug for the iPhone 15 Pro with `DEVELOPMENT_TEAM=<your Personal Team ID>`, passed on the command line only. `project.yml` still has a blank team.
     - Signed "Apple Development" with "iOS Team Provisioning Profile: com.aayushkumar.homedt", installed with `devicectl`, and launched. It is running on the phone.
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
