# ios-foundation report
Date: 2026-11-28
Branch / last commit: `ios/foundation` / `37e8f27` (code and evidence; this report is the commit after it)

## Done-when checklist
- [x] 0 errors and 0 warnings on iOS 26, Swift 6 strict concurrency. `ios/shots/build.log`: clean `build-for-testing` of app and both test targets, Xcode 27.2, iPhone 17 Pro (iOS 27.2), deployment iOS 26.0, Swift 6.0, strict concurrency complete, errors 0, warnings 0.
- [x] `-demo` runs the whole app with no hub, with the scripted timeline visible. Every screenshot in `ios/shots/` is from demo mode. The timeline shows up as the MOTION tag on the camera stand-in (`tab-security.png`), CO moving 2 to 3 ppm between shots, and the TV strip changing color in `motion/light-twin-tap.mp4`.
- [x] DemoHub unit tests pass. 8 tests in 2 suites: light toggles, garage goes opening to open with strictly increasing `current_position` (and takes `6 s / speed`), CO stays in 0...4 ppm over 900 s and drifts, motion and heating follow the timeline, unknown services throw, scheme handler path and MIME rules.
- [x] Twin loads through `homedt://twin/`. `testWarehouseTabLoadsTwinOverCustomScheme` asserts the twin's `ready` came from a `homedt://twin/` URL. It passes with the current single-file build and with a multi-file folder build (`index.html` + `assets/*.js` module + `assets/*.css`); `ios/shots/twin-folder-build.png` is the folder run.
- [x] `./scripts/shots.sh` produces a PNG for every listed screen: `login`, `tab-warehouse`, `tab-lights`, `tab-scenes`, `tab-climate`, `tab-security`, `card-light`, `card-garage`, `card-climate`, `card-media`, `card-camera`, `settings`, `design-system`, `design-system-components` (14, all in `ios/shots/`).
- [x] Three recordings in `ios/shots/motion/`: `launch.mp4`, `garage-open.mp4` (tap the door in the twin, Open, door rolls up), `light-twin-tap.mp4` (tap the light in the twin, off, then on again).
- [ ] Dev hub sign-in with two-factor. **Pending**: I haven't been told the dev hub is running or given a test user. Nothing else is blocked on it.
- [x] Report at `docs/reports/ios-foundation.md`.

## What changed
- `ios/project.yml`: iOS 26.0, Swift 6.0, `SWIFT_STRICT_CONCURRENCY: complete`, `HomeDTTests` and `HomeDTUITests` targets, shared `HomeDT` scheme. `DEVELOPMENT_TEAM` left blank (simulator only).
- `Core/HomeHub.swift` (new): `@MainActor protocol HomeHub: AnyObject, Observable` as specified, plus `HubStatus` and `HubEvent`.
- `Core/HAClient.swift`: conforms to `HomeHub`. Service data and websocket payloads are now `[String: JSONValue]` encoded with `JSONEncoder`, replacing `[String: Any]`/`JSONSerialization`. Fixed a strong self capture in the send callback.
- `Core/DemoHub.swift` (new): no-network hub. Real entity IDs from `devices.json`, 0.3 s service delay, garage takes 6 s with `current_position` every half second, deterministic timeline (`advance(seconds:)` steps it in tests), `speed` multiplier for tests, drawn camera stand-in that shows the door position.
- `Core/Session.swift`: holds `any HomeHub`. `-demo`, a Debug "Demo hub" toggle in Settings, or a Debug "Try the demo" button on sign-in selects DemoHub and skips login. `hubGeneration` rebuilds the tab tree when the hub swaps. `didSet` replaced with `setUseDevEntityMap` / `setDemoMode`. In demo, "Sign out" becomes "Leave demo".
- `Core/LaunchOptions.swift` (new): `-demo`, `-uitest` (ignore saved tokens, settings, positions), Debug `-open <entity>`, Debug `-focus <device>`.
- `Core/JSONValue.swift`, `Core/Contracts.swift`: `Sendable`, JSON literals, `loadDevices(includeSaved:)`.
- `Views/TwinSchemeHandler.swift` (new): `WKURLSchemeHandler` for `homedt://twin/...` serving `Resources/twin/`. Reads files off the main actor (`@concurrent`), sets MIME types (html, js, css, json, glb, gltf, ktx2, wasm, png, jpg, webp, svg, hdr), returns 404s, blocks paths outside the folder, and never answers a stopped task. `loadFileURL`/`allowingReadAccessTo` are gone.
- `Views/TwinView.swift`: loads `homedt://twin/index.html`, listens on `session.hub`, forwards `ready` (for the UI test marker), honors `-open` and `-focus`, labels the gear button "Settings".
- `Views/*`: `session.client` became `session.hub`, and service data uses `JSONValue`. The garage card skips Face ID in demo mode (no real door; iOS 27 simulators fall back to a passcode prompt). The camera card uses the demo stand-in.
- `DesignSystem/` (new): `Tokens.swift` (colors, type with SF Pro Rounded for display and number, spacing 4 to 32, radii), `Motion.swift` (snappy, smooth, bouncy springs; Reduce Motion aware `.motion(_:value:)`), `Haptics.swift`, `GlassCard.swift` (`.glassEffect(.regular, in: .rect(cornerRadius:))`), `DesignSystemPreview.swift` (Debug only, Settings > Debug > Design system).
- `HomeDTTests/DemoHubTests.swift`, `HomeDTUITests/ScreenshotTests.swift`, `HomeDTUITests/MotionScenarios.swift` (new).
- `scripts/sim.sh` (shared: find or create "iPhone 17 Pro" on the newest iOS 26+ runtime; pin status bar 9:41, full battery, dark mode, default text size), `build.sh`, `shots.sh`, `record.sh` (new).
- `ios/README.md`: updated for all of the above.

## How to rerun the proof
```bash
cd twin && npm install && npm run build:ios && cd ../ios
./scripts/build.sh                    # -> shots/build.log
xcodebuild test -project HomeDT.xcodeproj -scheme HomeDT \
  -destination 'platform=iOS Simulator,name=iPhone 17 Pro' -only-testing:HomeDTTests
./scripts/shots.sh                    # -> shots/*.png (14)
./scripts/record.sh launch            # -> shots/motion/launch.mp4
./scripts/record.sh garage-open
./scripts/record.sh light-twin-tap
```
Needs `xcodegen`, `jq` and an iOS 26+ simulator runtime (`xcodebuild -downloadPlatform iOS`). A scenario clip runs until its UI test ends; `record.sh <name> <seconds>` caps it. Clips are re-encoded to 440x960 H.264 (about 1 px per point) to keep the repo light; `FULL_RES=1` keeps the raw capture.

Folder-build check (not scripted, since the twin build config belongs to twin-scene): from `twin/`, run Vite's `build()` with `configFile: false, base: './'` into `../ios/HomeDT/Resources/twin`, then `-only-testing:HomeDTUITests/ScreenshotTests/testWarehouseTabLoadsTwinOverCustomScheme`.

## Contract requests
None.

## Blockers and questions for Aayush
- **Real hub check (item 7)**: waiting on you to say the dev hub is up, with a test user that has two-factor. Note that on iOS 27 simulators the garage's Face ID check falls back to a passcode prompt; enroll Face ID in the simulator (Features > Face ID) before testing the garage against the real hub.
- **Signing**: `DEVELOPMENT_TEAM` is blank. Send your team ID if you want device builds from `project.yml`.
- **Mac changes**: installed the iOS 27.2 simulator runtime (8.3 GB; only iOS 18 runtimes were present) and created an "iPhone 17 Pro" simulator.
- **Decision to confirm**: the garage skips Face ID in demo mode only. The live hub still always asks.
- **For twin-scene**: the folder build already works in the app. `vite-plugin-singlefile` can go whenever they're ready; keep `base: './'`. Module scripts with `crossorigin` load fine over `homedt://`.
- **For Round 2**: the twin takes about 3 to 6 s to show its first frame after launch on the simulator, and the web view is black until then (see `launch.mp4`). A native loading state or a faster first frame would help.
- **Screenshots aren't pixel-identical run to run**: the demo timeline keeps running (CO, motion, strip color), as the brief asks. Status bar, appearance, text size and initial states are fixed.
- The worktree started empty (every file staged as deleted); I restored it from HEAD with your OK.
