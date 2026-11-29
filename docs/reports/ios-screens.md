# ios-screens report (Round 2)
Date: 2026-11-28
Branch: `ios/screens` (commits on top of `1838e7b`)

## Done-when checklist
- [x] `./scripts/check.sh` passes; `ios/shots/check.log` committed. RESULT PASS on 2026-11-29 03:53 UTC, rerun after the login label fix: clean `build-for-testing` with 0 errors and 0 warnings (Xcode 27.2, iPhone 17 Pro iOS 27.2); 52 tests passed, 0 failed, 1 skipped (`RealHubTests` skips itself unless run by `realhub.sh`); the accessibility walk across every tab, all 11 device cards and Settings found no control without a label; no Swift literal contains the app name or an em dash. The run before it failed `test_mood_wave` and `test_reduce_motion_pin_to_card` once: its recording shows the app leaving Moods for Devices at peek about 4 s after launch with no input from the test, which only a tab tap and a drag on the shared simulator do. Both passed alone, then in the full run above.
- [x] Every screenshot and recording exists. `ios/shots/`: all 41 PNGs named in the brief (`./scripts/shots.sh`, 14 tests, 0 failures, iPhone 17 Pro iOS 27.2 simulator, demo mode, frozen timeline and clock). `ios/shots/motion/`: all 13 clips (`./scripts/record.sh all`, each driven by a `MotionScenarios` test that passed): `sheet-drag`, `tab-switch`, `pin-to-card`, `toggle`, `brightness-drag`, `color-ripple`, `mood-wave`, `garage-open`, `thermostat-drag`, `co-level-change`, `offline-reconnect`, `login-connect`, `reduce-motion-pin-to-card`. Each starts once the model is on screen, at 440 x 960 H.264, 59 MB in total.
- [x] `login-remembered` shows `Welcome, ash`, the username typed at sign-in. `ScreenshotTests.testLogin` types `ash` on the sign-in screen, passes two-factor, relaunches and asserts the greeting label is exactly `Welcome, ash`. No screen shows an app name: `check.sh` scans every Swift literal for `HomeDT`, `SmarterHomes` and em dashes (0 hits), and the old wordmark, navigation titles and "Try the demo" button are gone.
- [ ] `realhub.sh` passes on the new UI. Run on 2026-11-29 (03:40 UTC) against the dev hub: everything passes except one check. Passing: Settings shows Connected to `localhost:8123`; a pin opens its card with live state; a light toggled through the HA API shows up in the app; a light toggled from the app comes back from the hub; the garage opens by sliding, behind Face ID, and closes from the accessory without it. New shots: `realhub-settings`, `realhub-pin-card`, `realhub-lights`, `realhub-garage-open`. Failing: Settings shows no username. The simulator is still on the Round 1 session: the dev hub's only app refresh token for `homedt-test` was created 2026-11-28 23:21 UTC, before this build, so nobody has signed in on the new screen and no username was ever stored. See Blockers.
- [x] Unit tests cover the dynamic accent, each mood against DemoHub, and the greeting from the stored login username. 24 tests in 6 suites pass (`HomeDTTests`): `AccentTests` (purple strip 100% + white light 100% stays within 15° of `#A259FF`'s hue; nothing on gives `#A259FF`; L 0.63 / 0.75), `MoodTests` (Party, Movie, Focus, Night, Away each asserted against DemoHub states; the active mood ends when a light is turned on by hand but not on timeline noise; a failed call marks the mood failed), `GreetingTests` (a sign-in typed as `Ash.K_01` stores and greets exactly that, never the hub's display name; a relaunch remembers it; sign out clears it), plus the Round 1 DemoHub and scheme handler tests and device copy.
- [ ] Device run on your iPhone with the frame rate gauge. No team ID yet (`DEVELOPMENT_TEAM` is blank), so not done.
- [x] `docs/reports/ios-screens.md` written.

## What changed
Everything under `ios/`. The v1 tabs (Warehouse, Lights, Scenes, Security), `DeviceControlSheet`, the stock `Form` login and Settings, `GlassCard` and the design-system preview are deleted.

- **Home screen name:** `CFBundleDisplayName` is `SmarterHomes` in `project.yml` (your extra for this round). Inside the app no name appears; the greeting is `Welcome` or `Welcome, {username}`. `MARKETING_VERSION` is `2.0`, and the Info.plist now takes the version from the build settings (it was stuck at 1.0).
- **Design system** (`DesignSystem/`): every color, spacing, radius and frame value from section 1 and 2.1; type styles scaled through Dynamic Type with the hero styles clamped at AX3; the six glass variants with the Reduce Transparency fallback (`canvasRaised` 96% plus a 0.5 pt `strokeStrong` edge) and the Increase Contrast edge; every spring and curve in the motion table by name; haptics; the dynamic accent in OKLCH, animated over 0.8 s and held while a control is dragged; shared buttons, chips, tiles and the shake (border flash with Reduce Motion).
- **Shell:** system `TabView` (Devices, Glow, Moods, Climate) with `tabViewBottomAccessory` for the garage and `.tabBarMinimizeBehavior(.never)`. Each tab is a stage: the twin, pins, floating Recenter and 2D/3D (`camera` `overview` / `top`), the banner and the custom sheet. One `WKWebView` is shared app-wide and re-hosted by whichever stage or login is showing, so the model never reloads.
- **Sheet:** `peek` / `half` / `full` and card heights from 2.2 and 2.4. It follows the finger 1:1 with the 0.35x rubber band and snaps from the projected position (top + velocity x 0.2) with a light haptic when the detent changes. Content drags move it at peek and half, and at full only from the scroll top. The header gets the `fill1` backdrop after 4 pt of scroll, and peek grows to fit the header and strip.
- **Twin host, bridge 1.2:** `viewport` on every sheet height change, `tab`, `prefs` (Reduce Motion), `status`, `select`, `camera`, `mood`, `focus`. Each is replayed after `ready`; unknown messages are ignored. A native loading state (canvas color, a small indicator) stays up until `shown`, or `ready` + 1.5 s, or 8 s, then cross-fades over 0.4 s. The web view's DOM is hidden from VoiceOver; the native pins are its accessible children.
- **Pins:** native glass pins from `anchors`, per-tab sets (5.2), idle, active pulse, selected (52 pt, label, 2 pt stem), CO alert (warn 1.6 s, danger 0.9 s), unavailable badge, clusters under 44 pt, all in a `GlassEffectContainer(spacing: 16)`, with VoiceOver order by zone then name. Tapping a pin or row selects the device; the pin glass morphs into the card's icon tile while the sheet rises to the card height.
- **Devices:** StatusStrip (Air, Inside, Garage; tap goes to Climate Air, Climate, the garage card; 2 + 1 from xxLarge), zones with on counts and "Last known" when offline, rows with QuickToggle (springs back, shakes and plays a warning on failure; a spinner after 1 s), and search at full with Cancel and the no-results line.
- **Cards:** LED strip (header toggle, color wheel and swatches with the ripple, BrightnessPill, EffectChips), light (value, pill, warmth slider on the man cave light only), thermostat (dial with ticks, current marker, 1 s debounce with dashed underline, plus and minus, ModeSwitch), TV and soundbar (power, input, now playing, volume steppers and pill, Mute), garage (door illustration, position, GarageSlide or Close door, Face ID footnote), camera (snapshot every 3 s, Live chip, full screen, Parking motion row), sensor and motion (big values and a 24 h sparkline). Each has the Updated line and the unavailable copy.
- **Glow:** lights and LED strips by zone, the `{n} on` cell with All off and All on, and "All lights are off". "Match the TV" is hidden (design.md 8).
- **Moods:** five MoodCards with pressed, applying, active (border, glow, On chip) and failed states. The app runs each mood as service calls on the devices in `devices.json`, one device in parallel with the next and each device's calls in order. It sends `mood` with the mood color, plays the screen wave from the card, and tracks the active mood until one of its devices stops matching what the mood set. Away asks first when the garage isn't closed.
- **Climate:** strip (Now, Set to, CO), dial, ModeSwitch, AirRing with bands and stats, the Kidde note (always shown), the elevated or danger line, and temperature and humidity sparklines with touch-and-hold scrubbing and an audio graph. The live hub uses `/api/history/period`; DemoHub generates a 24 h series.
- **Garage accessory:** closed (slide to open, 85% threshold, rigid haptic on crossing), confirming (Face ID), opening and closing (percent and progress line), open (Close), unavailable, Face ID failed (shake, warning). VoiceOver custom actions Open and Close; from AX1 the slide becomes an Open button. On a live hub, opening always asks for Face ID (`deviceOwnerAuthentication`) and closing never does. Demo shows the confirming state for 1 s and skips the prompt (Round 1 decision).
- **Banners:** offline (after 3 s, Retry), reconnecting, back online (1.5 s), CO elevated and CO danger, announced to VoiceOver (CO danger at high priority). CO danger outranks the connection banner, which outranks CO elevated.
- **Login:** the model as backdrop under the gradient, the greeting, the sign-in, two-factor and connecting steps, floating-label inputs with show and hide password, CodeField (one `.oneTimeCode` field, six boxes, submits on the sixth digit), the error copy from 6.8 with the card shake, and the hand-off (greeting rolls, card scales to 0.94 and fades, model fades up, success haptic).
- **Username:** stored in the Keychain next to the tokens (`AccountStore`), exactly as typed. Sign out clears it; a session the hub ends, or Change hub, keeps it so the sign-in screen can greet the user.
- **Settings** in the sheet at full: account card, hub card (status, address, ping latency, Change hub), the Dev hub tile in Debug builds (points sign-in at `http://localhost:8123`; `devices.dev.json` overrides are empty), Reset device positions and Sign out with their confirmations, and the version footer.
- **Accessibility:** labels, values and actions from 7.1, adjustable pill, slider, wheel, dial and volume, Dynamic Type through AX3, Reduce Motion fallbacks from 4.2, Reduce Transparency, Increase Contrast and the Large Content Viewer on pins and the accessory.
- **Demo:** `-scenario` with `co_elevated`, `co_danger`, `offline`, `garage_opening`, `garage_open`, `mood_movie`, `all_on`, `all_off`, plus `reconnecting`, `garage_unavailable`, `co_rise` and `offline_reconnect` for shots and clips. `-uitest` freezes the timeline and the clock (2:31 PM). `-demoAuth` makes the real sign-in screens talk to a fake hub.
- **HAClient:** ping latency, `retry()`, history and camera REST.
- **Tests and scripts:** `HomeDTTests/AppTests.swift`; `HomeDTUITests/ScreenshotTests`, `AccessibilityTests`, `MotionScenarios` and `RealHubTests` (rewritten for the new UI); `scripts/check.sh` (new); `record.sh` (starts at the scenario's marker so clips skip the cold load; `all`); `shots.sh` (skips Xcode's failure attachments). The v1 screenshots and clips are removed from `ios/shots/`.

## Choices where design.md is silent (or disagrees with itself)
- **Accent lightness:** 1.1.1 says L 0.63 for fills and 7.4 says 0.68. I used 1.1.1, since `#A259FF` itself is L 0.63.
- **Accent hue:** the circular mean also weights each hue by its chroma. Without that, a white light at full pulls a purple strip toward pink, and the test in the brief fails. Chroma is the plain brightness-weighted mean.
- **Tab switch (motion 4):** the system `TabView` swaps content at once. I hold the selection change for 0.09 s so the old content can fade out and up before the new one fades in. Reduce Motion skips the hold.
- **Pin to card:** the pin glass morphs into the card tile, then the selected pin (52 pt with its label) appears at the device. The spec describes both a morph and a selected pin, so the selected pin is a new view, not the morphing one.
- **Cluster tap:** the protocol has no zoom message, so a cluster in one zone sends that zone's `camera` preset, and a mixed cluster sends `focus` to its first device.
- **Pins behind native UI:** the app also hides pins under the sheet or the status bar, because the Round 1 twin ignores `viewport`.
- **Sensor row:** state `41% humidity`, trailing `70°` (3.4 and 6.2 differ).
- **Light card:** a power toggle next to "Brightness", since an off light otherwise has no way back on from its card.
- **Garage card:** "Close door" also shows while opening; it is disabled while closing.
- **Motion card:** the two values are Status and Last motion, and the sparkline shows detections over 24 h.
- **Plain `-demo`:** there is no sign-in, so Settings and the profile show `demo` and the hub shows "Demo hub".
- **Moods:**
  - Party: the strip at `#FF3DA6` 100% with the first effect HA offers, every light at 60%, the soundbar on at 60% volume.
  - Movie: lights off, the strip `#A259FF` at 20% with effect None, TV on.
  - Focus: every light 6500 K at 100%, strip and TV off.
  - Night: every light 2700 K at 10%, strip, TV and soundbar off.
  - Away: all lights, the strip and media off, the garage closed, the thermostat to 55.
- **Garage accessory at large text:** the accessory slot is a fixed 48 pt, so its text stops growing at AX1 and the Large Content Viewer shows it larger. The ModeSwitch stops at xxxLarge.
- **No pins on the login backdrop (3.23):** the native pins were never on the login, but the twin draws its own text labels (`Air`, `Thermostat`) in a `.labels` layer, and they showed through. The bridge has no message for this, so while the login is up the app sets a class on the twin page that hides that layer (`TwinBridge.twinLabelsHidden`), reapplied after `ready`, and clears it when the login goes away. The five `login-*` shots are reshot (`./scripts/shots.sh testLogin`; `shots.sh` now takes one test name).
- **realhub.sh:** enrolls Face ID on the simulator itself (without it iOS falls back to the passcode prompt and the matching face event does nothing), skips Xcode's own attachments when copying shots, and `RealHubTests` checks the username last so one run still covers everything else.
- **Accessibility walk:** iOS 26 puts an unlabelled system switch inside every SwiftUI `Toggle`. VoiceOver reads the labelled toggle, so the walk treats a control nested in a labelled control as covered.

## How to rerun the proof
```bash
cd twin && npm install && npm run build:ios && cd ../ios   # the bundled twin must include anchors (see notes)
./scripts/check.sh            # -> shots/check.log
./scripts/shots.sh            # -> shots/*.png (41)
./scripts/record.sh all       # -> shots/motion/*.mp4 (13)
# realhub: sign in on the simulator as homedt-test first (new sign-in screen); the script enrolls Face ID
./scripts/realhub.sh          # -> shots/realhub-*.png
xcodebuild test -project HomeDT.xcodeproj -scheme HomeDT -destination 'platform=iOS Simulator,name=iPhone 17 Pro' -only-testing:HomeDTTests
```

## Contract requests
None. The app implements 1.2 as written.

## Notes for twin-integration (no contract change)
- In the app the twin still draws its own text labels next to devices ("CO 2 ppm", "66.4° to 68° heating", "Air", "Thermostat"), which now duplicate the native pins and labels. Suggest hiding them when `isNative()`. Until then the app hides the `.labels` layer on the login only; if the class name changes, the labels come back on the login backdrop.
- The current twin folder build (cars, environment map) takes over 10 s to its first frame on the simulator. The 8 s fallback can fire before the model draws, so the app holds the canvas color a little longer than it should. A `shown` message fixes this on the app side with no other change.
- `ios/HomeDT/Resources/twin` on this branch had a stale single-file build without `anchors`. I rebuilt it from `twin/` (`npm run build:ios`, gitignored output). Rebuild after merging twin-integration.

## Blockers and questions for Aayush
1. **Live hub username check (needs you):** the app on the simulator is still on its Round 1 session (hub token from 2026-11-28 23:21 UTC), so it has no stored username. In the app: Settings, Sign out, then sign in on the new screen with `http://localhost:8123`, `homedt-test`, your password and the authenticator code. Then `./scripts/realhub.sh` should pass in full; the other checks already pass.
2. **Device run:** send your Apple team ID (or set `DEVELOPMENT_TEAM`) for the 30 s Devices recording with the frame rate gauge.
3. **To confirm:** Change hub keeps the username (it's not a sign out), and the Dev hub toggle signs you out of a different hub so you can sign in to the local one.
