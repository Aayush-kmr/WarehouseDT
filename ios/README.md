# ios

SwiftUI app (iOS 26+, Swift 6 strict concurrency) built to `docs/design.md`: the 3D warehouse full screen, a draggable Liquid Glass sheet over it, glass pins on every device, four tabs (Devices, Glow, Moods, Climate) and the garage in the tab bar accessory. Signs in to Home Assistant with the user's own account and keeps a live websocket. Runs with no hub in demo mode. The home screen name is "SmarterHomes"; inside the app no app name appears anywhere, only `Welcome, {username}`.

## Build

```bash
brew install xcodegen                         # once
xcodebuild -downloadPlatform iOS              # once, if no iOS 26+ simulator runtime is installed
cd twin && npm install && npm run build:ios   # bundles the twin into ios/HomeDT/Resources/twin
cd ../ios && xcodegen && open HomeDT.xcodeproj
```

Set your team under Signing & Capabilities (or `DEVELOPMENT_TEAM` in `project.yml`). Against the dev hub (`hub/dev`), turn on Settings > Dev hub (debug builds) or type `http://localhost:8123` as the hub address.

## Launch options

`-demo` runs on `DemoHub`: no network, no sign-in, every device in `contracts/devices.json`, and a scripted timeline (motion every 45 s, CO drifting 0 to 4 ppm, the TV strip cycling effects, heating flipping every 2 minutes).

| Option | Effect |
| --- | --- |
| `-uitest` | Ignore saved tokens, settings and positions; freeze the demo timeline and clock so shots match run to run |
| `-scenario <name>` | DemoHub state: `co_elevated`, `co_danger`, `offline`, `reconnecting`, `garage_opening`, `garage_open`, `garage_unavailable`, `mood_movie`, `all_on`, `all_off`, and for recordings `co_rise`, `offline_reconnect`. Garage safety: `garage_near` (the default spot), `garage_away`, `garage_refused`, `garage_remote`, `garage_no_permission`, `garage_checking` |
| `-realhub` | UI test markers with the saved session kept (`realhub.sh`) |
| `-perf` | Sample frame rate, hitches, memory, thermal state and the twin's frame rate and renderer stats once a second to `Documents/perf.jsonl` (`PerfProbe`, `device-perf.sh`). With it `-egg` and `-eggDelay` also work in Release |
| `-demoAuth` (Debug) | Sign-in talks to a fake hub: any address, password `wrong` fails, then a code (`000000` fails) |
| `-resetUser` (Debug) | Forget the remembered username first |
| `-tab`, `-detent`, `-open <device>`, `-settings`, `-search <text>` (Debug) | Start on a tab, sheet detent, device card, Settings or search |
| `-holdLoading`, `-holdFaceID`, `-holdChecking`, `-loginStep connecting` (Debug) | Hold a transient state for its screenshot |
| `-skipNearCheck` (Debug) | Turn off the app's own near check so an outside fix reaches the hub and its `outside_zone` refusal can be proven (`realhub.sh`). Face ID still runs |
| `-reduceMotion`, `-reduceTransparency` (Debug) | Force those fallbacks (the simulator has no command line switch) |
| `-focus <device>` (Debug) | Fly the twin camera to a device once it loads |

## Garage safety (design.md 10)

- **Near only.** The accessory and the garage card decide near or away from the cached fix before any touch (`GarageController`, `Location.swift`): a warm fix while the app is in the foreground (best accuracy, 10 m filter, stopped in the background), the warehouse region at launch. Slide, Face ID, then one call to `script.homedt_garage_open` with `latitude`, `longitude`, `accuracy` and `fix_age`. A fix older than 30 s or worse than 100 m is never sent: the knob holds with a spinner for up to 2 s while a new one arrives. The app never calls `cover.open_cover`.
- **Zone.** `zone.warehouse` is read from the hub's states on every connect and kept in memory only. No location is logged or stored.
- **Refused.** `homedt_garage_refused` with this user's `user_id`, or the door not moving within 3 s: banner, shake, warning haptic.
- **Remote open.** Face ID, the sheet with OPEN typed, `script.homedt_garage_remote_open`, then the 5:00 ring that follows the hub's `timer.homedt_garage_auto_close`, and Keep open (`script.homedt_garage_keep_open`).
- **Registration** (`MobileApp.swift`): at sign-in the app registers itself with `/api/mobile_app/registrations` (`app_id` `smarterhomes`, `app_data` with the APNs `push_token` and the hub's relay `push_url`). The webhook ID is in the Keychain. A new push token goes through `update_registration`; sign-out clears push and forgets the webhook.
- **Region.** With Always location the app watches only the warehouse region (`CLMonitor`) and posts `update_location` on arriving and leaving. The simulator can't watch regions, so simulator builds take arriving and leaving from the foreground fix instead.
- **Notifications.** Categories `HOMEDT_CLOSE`, `HOMEDT_KEEP_OPEN` and both joined with `+` (what the relay sets). A tap fires `mobile_app_notification_action` through the webhook in the background; the hub runs it as this phone's user.
- **Cloudflare Access.** Settings > Hub > Advanced (and Advanced on the sign-in screen): `CF-Access-Client-Id` and `CF-Access-Client-Secret`, kept in the Keychain, sent on every REST, websocket and webhook request when both are set. The push relay address can be changed there too.

## Scripts

All use an "iPhone 17 Pro" simulator on the newest installed iOS 26+ runtime, creating it if needed, with the status bar, appearance and text size pinned.

```bash
./scripts/check.sh              # build (0 errors, 0 warnings), every test, copy scan, accessibility walk -> shots/check.log
./scripts/shots.sh              # ScreenshotTests in demo mode -> shots/<name>.png
./scripts/record.sh all         # every MotionScenarios clip -> shots/motion/<name>.mp4
./scripts/record.sh sheet-drag  # one clip
./scripts/build.sh              # clean build summary -> shots/build.log
./scripts/realhub.sh            # against the dev hub; sign in on the simulator first (below)
./scripts/record.sh garage-near-open     # dev hub, simulator inside zone.warehouse
./scripts/record.sh garage-away-remote   # dev hub, outside, the full remote flow
DEVELOPMENT_TEAM=<team> ./scripts/device-perf.sh [label]   # on a connected iPhone: Release, idle/orbit/sheet/party with Instruments -> shots/device/perf-<label>.log
```

`realhub.sh` runs `HomeDTUITests/RealHubTests` on the signed-in app: Settings shows Connected and the login username, a pin opens its card, an outside change reaches the app (it toggles a light through the HA API with the token from Keychain service `homedt-ha-token`, never printed), a light toggled from the app. Then the garage against hub-safety's scripts: inside the zone the slide opens it (timing logged); outside, the away state; remote open with the hub's timer active, Keep open from inside the zone and the timer idle; an outside fix refused with `outside_zone` (`-skipNearCheck`). It checks the hub's logbook and this phone's tracker afterwards and writes `shots/realhub.log`. The test prints numbered `HOMEDT_STEP` markers and `sim.sh` (`run_steps`) does the outside half: Face ID, the simulator's location (zone center or 3 km north, read from the hub, never printed), the timer state. Sign in by hand first on the new sign-in screen (two-factor needs a person) and enroll Face ID on the simulator (`xcrun simctl spawn <udid> notifyutil -s com.apple.BiometricKit.enrollmentChanged 1` then `-p` the same name).

`device-perf.sh` builds Release with your team (from the environment, never written to the project), runs `HomeDTUITests/PerfTests` on the phone in demo mode with `-perf` and records Instruments alongside: Core Animation FPS (with GPU utilization), Hitches, Activity Monitor (the app, WebContent and the WebKit GPU process) and Thermal State system-wide, and Time Profiler attached to the app. It prints one row per phase. With `TWIN_JS=<file>` on a Debug build it runs `testTwinVariants` instead: the script switches the twin's passes and pixel ratio every 8 s and the summary has one row per variant, at rest and orbiting.

Clips start when the scenario prints `HOMEDT_RECORD_START`, after the model is on screen, and are re-encoded to about 1 px per point; `FULL_RES=1` keeps the raw capture.

## Layout

- `App/HomeDTApp.swift`: app root; sign-in until a session exists and its hand-off has played, then the tabs.
- `Core/`: `HomeHub` (protocol), `HAClient` (live websocket, ping latency, history and camera REST, `homedt_garage_refused`), `DemoHub` (no network, scenarios, the garage scripts and zone), `HAAuth`, `HubAccess` (Cloudflare Access headers), `Location` (zone, fix, Core Location and demo sources, the region monitor), `GarageController` (design.md 10), `MobileApp` (registration, push token, webhook), `Session` (tokens, remembered username, hub choice, device map), `AppModel` (tab, sheet detent, open card, banners, dynamic accent), `DeviceInfo` (names, zones, colors, symbols, copy per device), `DeviceActions` (service calls), `MoodEngine` (the five moods as service calls, active mood tracking), `Demo` (frozen clock, scenarios, demo sign-in), `Keychain` (store and `AccountStore`).
- `DesignSystem/`: tokens (colors, spacing, radii, frame), type styles mapped to Dynamic Type, the six glass variants with the Reduce Transparency fallback, named springs from the motion table, haptics, the dynamic accent (OKLCH), shared buttons, chips and tiles.
- `Views/Shell/`: `TabView` with the garage accessory, per-tab stage (twin, pins, floating buttons, banner, sheet), the custom sheet, banners, garage accessory and slide.
- `Views/Twin/`: `TwinBridge` (bridge protocol 1.2, the one shared `WKWebView`, loading state), `TwinSchemeHandler` (`homedt://twin/`), `PinsLayer`.
- `Views/Devices`, `Glow`, `Moods`, `Climate`, `Cards`, `Settings`, `Login`: one folder per screen.
- `App/AppDelegate.swift`: APNs token, notification categories and background actions (`PushCenter`).
- `HomeDTTests/`: `SafetyTests` (Round 4), DemoHub, scheme handler, dynamic accent, moods against DemoHub, greeting from the stored username, device copy.
- `HomeDTUITests/`: `ScreenshotTests`, `AccessibilityTests` (empty labels), `MotionScenarios` (recordings), `RealHubTests`.
- `shots/`: committed evidence.
