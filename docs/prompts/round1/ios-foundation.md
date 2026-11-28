# Brief: ios-foundation (Round 1)

Branch `ios/foundation`, worktree `WarehouseDT-ios`. Read `docs/prompts/round1/README.md` first (shared rules), then `CLAUDE.md`, `ios/README.md`, `contracts/bridge-protocol.md`, and every file in `ios/HomeDT/`.

## Context

HomeDT is a SwiftUI app that signs in to Home Assistant, keeps a live websocket connection, and hosts a three.js 3D twin in a `WKWebView`. The Swift was written in a Linux session with **no compiler**, so expect errors. Round 2 completely redesigns the UI (Find My layout, Liquid Glass). Your job is the base that redesign needs: it compiles cleanly, runs without a hub, has a design system skeleton, serves the twin as a folder, and can screenshot and record itself.

Do not redesign screens. Keep the existing tabs working as they are; they get replaced in Round 2.

## 1. Build clean

1. `cd twin && npm install && npm run build:ios` (this is the current v1 twin; twin-scene is changing it in parallel, which is fine).
2. `brew install xcodegen` if needed, then `cd ios && xcodegen`.
3. In `project.yml`: deployment target **iOS 26.0**, `SWIFT_VERSION: 6.0`, strict concurrency complete. Set `DEVELOPMENT_TEAM` from Aayush's Xcode account if he gives it; otherwise leave blank and use the simulator.
4. Build for the iPhone 17 Pro simulator with `xcodebuild` and fix every error and every warning. Expect: actor isolation on `HAClient` callbacks, `Sendable` on closures crossing into URLSession callbacks, `WKScriptMessageHandler` isolation, `@Observable` with `didSet`, `JSONSerialization` `Any` values crossing actors. Prefer real fixes (isolating to `@MainActor`, `sending`, value types) over `@unchecked Sendable` or `nonisolated(unsafe)`; if you must use one, comment why.
5. Save the final build summary (errors 0, warnings 0) to `ios/shots/build.log` (summary lines only, not the full log).

## 2. HomeHub protocol and DemoHub

Introduce `protocol HomeHub: AnyObject, Observable` (MainActor) with:

```swift
var status: HubStatus { get }                  // idle, connecting, connected, failed(String)
var states: [String: HAEntityState] { get }
func start()
func stop()
@discardableResult func addListener(_ fn: @escaping (HubEvent) -> Void) -> UUID   // changed, removed, reset
func removeListener(_ id: UUID)
func callService(_ domain: String, _ service: String, entityId: String, data: [String: JSONValue]) async throws
```

- `HAClient` conforms (switch `data` to `[String: JSONValue]` so values are `Sendable`).
- `DemoHub` conforms with no network. It serves every device in the bundled `devices.json` (using real entity IDs, not dev overrides) with realistic states, applies service calls instantly with an animation-friendly delay (garage takes 6 s from opening to open, reporting `current_position` along the way), and runs a scripted timeline so screenshots and recordings have life: motion triggers every 45 s for 10 s, CO drifts between 0 and 4 ppm, the TV strip cycles an effect when on, the thermostat flips heating on and off every 2 minutes.
- `Session` holds `any HomeHub`. Launch argument `-demo` (and a hidden Settings toggle in DEBUG) selects `DemoHub` and skips login.
- Unit tests for DemoHub: a light toggles, the garage passes through opening to open with increasing position, the CO sensor stays in range.

## 3. Serve the twin as a folder

The twin is moving from one HTML file to a folder with models and decoders. Add a `WKURLSchemeHandler` for `homedt://twin/...` that serves files from `Resources/twin/` in the bundle with correct MIME types (html, js, css, json, glb, ktx2, wasm, png, jpg, hdr), and load `homedt://twin/index.html`. It must work with both the current single-file build and a folder build. Keep `allowingReadAccessTo` out of the picture.

## 4. DesignSystem skeleton

Create `ios/HomeDT/DesignSystem/` with placeholder values (the design session will replace them in Round 2; keep every value in one place):

- `Tokens.swift`: color tokens (canvas, surface, text primary/secondary, accent, good, warning, danger), type styles (display, title, body, caption, number using SF Pro Rounded), spacing scale (4, 8, 12, 16, 24, 32), radii.
- `Motion.swift`: `enum Motion { static let snappy, smooth, bouncy: Animation }` built from `.spring(response:dampingFraction:)`, plus a `reduceMotion` aware helper.
- `Haptics.swift`: light, medium, rigid, success, warning using `sensoryFeedback`-friendly values.
- `GlassCard.swift`: a container using `.glassEffect(.regular, in: .rect(cornerRadius:))` with padding from tokens.
- A `DesignSystemPreview` screen (DEBUG only, reachable from Settings) that shows every token and component, so screenshots can verify them.

## 5. Screenshot tests

- Add a UI test target `HomeDTUITests` (in `project.yml`). Tests launch with `-demo -uitest` and walk: Login (launched without `-demo`), each tab, each control card that exists today (light, garage, climate, media, camera), Settings, DesignSystemPreview.
- Save each screen as an `XCTAttachment` with lifetime `.keepAlways` and a stable name.
- `ios/scripts/shots.sh`: runs `xcodebuild test` on the iPhone 17 Pro simulator (iOS 26 or later), then exports attachments from the `.xcresult` with `xcrun xcresulttool` into `ios/shots/<name>.png`. Deterministic: fixed status bar (`xcrun simctl status_bar ... override` with 9:41, full battery), dark mode, fixed text size.

## 6. Motion capture

`ios/scripts/record.sh <name> [seconds]`: boots the simulator if needed, launches the app with `-demo`, records with `xcrun simctl io booted recordVideo` into `ios/shots/motion/<name>.mp4`, stops after the given seconds (default 8). Record at least: app launch, garage open in demo, a light toggle from the twin tap.

## 7. Real hub check (when the hub session is ready)

When Aayush tells you the dev hub is running with a test user: sign in with username, password and two-factor at `http://localhost:8123`, confirm live state updates, toggle a light, open and close the garage, tap a device in the twin. If the hub isn't ready by the time everything else passes, mark this item pending in your report and stop.

## Done when

- [ ] 0 errors and 0 warnings on iOS 26, Swift 6 strict concurrency (`ios/shots/build.log`).
- [ ] `-demo` runs the whole app with no hub, with the scripted timeline visible.
- [ ] DemoHub unit tests pass.
- [ ] Twin loads through `homedt://twin/`.
- [ ] `./scripts/shots.sh` produces a PNG for every listed screen, committed in `ios/shots/`.
- [ ] Three recordings committed in `ios/shots/motion/`.
- [ ] Dev hub sign-in with two-factor works, or marked pending with the reason.
- [ ] Report at `docs/reports/ios-foundation.md`.

Commit on `ios/foundation` only. Never push. Stop and report when done or blocked.
