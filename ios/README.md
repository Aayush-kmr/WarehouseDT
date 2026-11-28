# ios

SwiftUI app (iOS 26+, Swift 6 strict concurrency). Signs in to Home Assistant with the user's own account, keeps a live websocket connection, and hosts the 3D twin in a `WKWebView`. Runs with no hub in demo mode.

## Build

```bash
brew install xcodegen                         # once
xcodebuild -downloadPlatform iOS              # once, if no iOS 26+ simulator runtime is installed
cd twin && npm install && npm run build:ios   # bundles the twin into ios/HomeDT/Resources/twin
cd ../ios && xcodegen && open HomeDT.xcodeproj
```

Set your team under Signing & Capabilities (or `DEVELOPMENT_TEAM` in `project.yml`), then run on the Simulator against the dev hub (`hub/dev`, `http://localhost:8123`; it serves the production entity IDs, so leave the "Dev hub" toggle off), or with no hub at all (below).

## Demo mode

Launch argument `-demo` (Scheme > Run > Arguments) runs the app on `DemoHub`: no network, no sign-in, every device in `contracts/devices.json` with believable states, and a scripted timeline (motion every 45 s, CO drifting 0 to 4 ppm, the TV strip cycling effects, heating flipping every 2 minutes). Debug builds also have a "Demo hub" toggle in Settings and a "Try the demo" button on the sign-in screen.

Other launch arguments: `-uitest` (ignore saved tokens, settings and device positions), `-realhub` (UI test markers with the saved session kept), and in Debug `-open <entity_id>` (open that control card at launch) and `-focus <device_id>` (fly the twin camera to a device).

## Scripts

All use an "iPhone 17 Pro" simulator on the newest installed iOS 26+ runtime, creating it if needed.

```bash
./scripts/build.sh                  # clean build of app and tests; summary to shots/build.log
./scripts/shots.sh                  # screenshot UI tests in demo mode -> shots/<name>.png
./scripts/record.sh launch          # screen recording -> shots/motion/<name>.mp4
./scripts/record.sh garage-open     # runs HomeDTUITests/MotionScenarios/test_<name> if it exists
./scripts/record.sh anything 8      # otherwise launches with -demo; optional seconds
./scripts/realhub.sh                # against the dev hub; sign in on the simulator first (see below)
```

`realhub.sh` runs `HomeDTUITests/RealHubTests` on the signed-in app: connection, twin tap, an outside change reaching the app (it toggles a light through the HA API with the token from Keychain service `homedt-ha-token`, never printed), a light toggled from the app, and the garage opened behind Face ID and closed. Sign in by hand first, because two-factor needs a person, and enroll Face ID on the simulator (`xcrun simctl spawn <udid> notifyutil -s com.apple.BiometricKit.enrollmentChanged 1` then `-p` the same name).

Unit tests: `xcodebuild test -scheme HomeDT -destination 'platform=iOS Simulator,name=iPhone 17 Pro' -only-testing:HomeDTTests`.

## Install on a phone (Sideloadly, until the developer account)

1. Product > Archive in Xcode, or build for "Any iOS Device".
2. Put `HomeDT.app` in a folder named `Payload`, zip it, rename to `HomeDT.ipa`.
3. Sideload with Sideloadly. A free Apple ID expires the install after 7 days.

## Layout

- `Core/HomeHub.swift`: the hub protocol every view reads from (`status`, `states`, listeners, `callService`).
- `Core/HAClient.swift`: the live hub. Websocket connection, live states, service calls.
- `Core/DemoHub.swift`: the no-network hub for `-demo`, tests, screenshots and recordings.
- `Core/HAAuth.swift`: HA login flow (username, password, two-factor) and token refresh.
- `Core/Session.swift`: signed-in state, which hub is active, Keychain, device map, dev entity overrides.
- `Core/LaunchOptions.swift`: launch arguments.
- `DesignSystem/`: tokens (color, type, spacing, radii), motion springs, haptics, `GlassCard`, and a Debug-only preview screen (Settings > Design system). Placeholder values until the Round 2 design lands; change them only here.
- `Views/TwinView.swift`: the twin host and bridge (`contracts/bridge-protocol.md`).
- `Views/TwinSchemeHandler.swift`: serves `Resources/twin/` at `homedt://twin/...` with real MIME types, so the twin can be one file or a folder of JS, models and decoders.
- `Views/DeviceControlSheet.swift`: control card per HA domain.
- `Views/Tabs.swift`: Lights, Scenes, Climate and air, Security, Settings.
- `HomeDTTests/`: DemoHub and scheme handler unit tests.
- `HomeDTUITests/`: `ScreenshotTests` (every screen), `MotionScenarios` (scripted recordings), `RealHubTests` (step 7, skipped unless run by `realhub.sh`).
- `shots/`: committed evidence: build summary, screenshots, recordings.
