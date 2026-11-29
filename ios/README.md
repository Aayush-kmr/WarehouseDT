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
| `-scenario <name>` | DemoHub state: `co_elevated`, `co_danger`, `offline`, `reconnecting`, `garage_opening`, `garage_open`, `garage_unavailable`, `mood_movie`, `all_on`, `all_off`, and for recordings `co_rise`, `offline_reconnect` |
| `-realhub` | UI test markers with the saved session kept (`realhub.sh`) |
| `-demoAuth` (Debug) | Sign-in talks to a fake hub: any address, password `wrong` fails, then a code (`000000` fails) |
| `-resetUser` (Debug) | Forget the remembered username first |
| `-tab`, `-detent`, `-open <device>`, `-settings`, `-search <text>` (Debug) | Start on a tab, sheet detent, device card, Settings or search |
| `-holdLoading`, `-holdFaceID`, `-loginStep connecting` (Debug) | Hold a transient state for its screenshot |
| `-reduceMotion`, `-reduceTransparency` (Debug) | Force those fallbacks (the simulator has no command line switch) |
| `-focus <device>` (Debug) | Fly the twin camera to a device once it loads |

## Scripts

All use an "iPhone 17 Pro" simulator on the newest installed iOS 26+ runtime, creating it if needed, with the status bar, appearance and text size pinned.

```bash
./scripts/check.sh              # build (0 errors, 0 warnings), every test, copy scan, accessibility walk -> shots/check.log
./scripts/shots.sh              # ScreenshotTests in demo mode -> shots/<name>.png
./scripts/record.sh all         # every MotionScenarios clip -> shots/motion/<name>.mp4
./scripts/record.sh sheet-drag  # one clip
./scripts/build.sh              # clean build summary -> shots/build.log
./scripts/realhub.sh            # against the dev hub; sign in on the simulator first (below)
```

`realhub.sh` runs `HomeDTUITests/RealHubTests` on the signed-in app: Settings shows Connected and the login username, a pin opens its card, an outside change reaches the app (it toggles a light through the HA API with the token from Keychain service `homedt-ha-token`, never printed), a light toggled from the app, and the garage opened by sliding behind Face ID and closed. Sign in by hand first on the new sign-in screen (two-factor needs a person) and enroll Face ID on the simulator (`xcrun simctl spawn <udid> notifyutil -s com.apple.BiometricKit.enrollmentChanged 1` then `-p` the same name).

Clips start when the scenario prints `HOMEDT_RECORD_START`, after the model is on screen, and are re-encoded to about 1 px per point; `FULL_RES=1` keeps the raw capture.

## Layout

- `App/HomeDTApp.swift`: app root; sign-in until a session exists and its hand-off has played, then the tabs.
- `Core/`: `HomeHub` (protocol), `HAClient` (live websocket, ping latency, history and camera REST), `DemoHub` (no network, scenarios), `HAAuth`, `Session` (tokens, remembered username, hub choice, device map), `AppModel` (tab, sheet detent, open card, banners, dynamic accent), `DeviceInfo` (names, zones, colors, symbols, copy per device), `DeviceActions` (service calls), `MoodEngine` (the five moods as service calls, active mood tracking), `Demo` (frozen clock, scenarios, demo sign-in), `Keychain` (store and `AccountStore`).
- `DesignSystem/`: tokens (colors, spacing, radii, frame), type styles mapped to Dynamic Type, the six glass variants with the Reduce Transparency fallback, named springs from the motion table, haptics, the dynamic accent (OKLCH), shared buttons, chips and tiles.
- `Views/Shell/`: `TabView` with the garage accessory, per-tab stage (twin, pins, floating buttons, banner, sheet), the custom sheet, banners, garage accessory and slide.
- `Views/Twin/`: `TwinBridge` (bridge protocol 1.2, the one shared `WKWebView`, loading state), `TwinSchemeHandler` (`homedt://twin/`), `PinsLayer`.
- `Views/Devices`, `Glow`, `Moods`, `Climate`, `Cards`, `Settings`, `Login`: one folder per screen.
- `HomeDTTests/`: DemoHub, scheme handler, dynamic accent, moods against DemoHub, greeting from the stored username, device copy.
- `HomeDTUITests/`: `ScreenshotTests`, `AccessibilityTests` (empty labels), `MotionScenarios` (recordings), `RealHubTests`.
- `shots/`: committed evidence.
