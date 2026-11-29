# ios-screens (Round 2)

Branch `ios/screens`, folder `WarehouseDT-ios`. Write only in `ios/` and `docs/reports/ios-screens.md`.

You turn the Round 1 foundation into the app in `docs/design.md`: a Find My style layout with the 3D warehouse always on screen, a draggable Liquid Glass sheet over it, glass pins on every device, and every animation in the motion table. The v1 screens (Lights, Scenes, Security tabs, stock forms) go away.

## Read first

`CLAUDE.md`, `docs/prompts/round2/README.md`, `docs/STATUS.md`, all of `docs/design.md`, `contracts/bridge-protocol.md` (1.2), `contracts/devices.json`, `docs/reports/ios-foundation.md`.

## Rules that matter most

- **No app name anywhere in the UI.** No wordmark, title, label or copy says "HomeDT". The greeting is `Welcome` on first sign-in and `Welcome, {username}` once a username is remembered. `{username}` is the Home Assistant login username exactly as typed at sign-in, never the display name, first name or last name. Store it on the device with the tokens; clear it on sign out.
- Every number, color, size, spring and string comes from `design.md`. No em dashes in copy.
- The Kidde note in Climate is always visible. The app shows CO but never claims to be the alarm.
- Opening the garage always asks for Face ID on a live hub. Closing does not. Demo mode may skip it (already the case).

## Steps

1. **Design system.** Fill `DesignSystem/` from design.md section 1: colors, type styles (Dynamic Type mapped), spacing, radii, the six glass variants with the Reduce Transparency fallback, named springs from the motion table, haptics. Implement the dynamic accent (1.1.1) with a unit test: purple strip at 100% plus a white light at 100% gives a purple accent; nothing on gives `#A259FF`.
2. **Shell.** System `TabView` with Devices, Glow, Moods, Climate (3.24), `tabViewBottomAccessory` for the garage (3.17), the twin full screen behind everything, and the custom sheet overlay with `peek`, `half`, `full` and card detents (2.2, 2.4; motions 1 and 2). Floating Recenter and 2D/3D buttons (2.1) send `camera` `overview` and `top`.
3. **Twin host.** Implement bridge 1.2 on the app side:
   - send `viewport` (`insetTop`, `insetBottom` in web view points) on every detent change, `tab` on every tab switch, `prefs` with Reduce Motion, `status` on hub connect and disconnect;
   - show a native loading state (canvas color with a quiet progress indicator, no app name) until the twin sends `shown`, then cross-fade 0.4 s. The twin on `main` is still Round 1 and doesn't send `shown` yet, so also accept `ready` plus 1.5 s, with an 8 s hard fallback;
   - ignore unknown messages.
4. **Pins.** Native glass pins from the `anchors` message (2.3, 3.1): idle, active with pulse, selected with label, alert, unavailable, clusters under 44 pt, per-tab pin sets (5.2), inside a `GlassEffectContainer`. Tap a pin or a row: `select`, the pin morphs into the card's icon tile, the sheet rises to the card (motions 6 to 9). Close reverses it.
5. **Devices tab.** StatusStrip, zone headers, device rows with QuickToggle, search at full height, copy from 6.2 (3.2 to 3.6). Toggle failure springs back and shakes (motion 13).
6. **Device cards.** Every variant in 3.7 with BrightnessPill, ColorTempSlider, ColorPicker, EffectChips, ThermostatDial, ModeSwitch, power and volume controls, garage card with GarageSlide, camera card with snapshot and Parking motion row, sensor and motion cards with sparklines (3.8 to 3.18).
7. **Glow tab.** Lights and LED strips by zone, strip with count, All off, All on (6.4). Hide "Match the TV".
8. **Moods tab.** Five MoodCards (3.16, 6.5). Each mood is a sequence of service calls on the devices in `devices.json`, run by the app (DECISIONS: moods live in the app). Track the active mood until one of its devices is changed by hand. Away asks first when the garage is open. Send `mood` with the mood color so the twin plays its wave. Unit test each mood against `DemoHub` and assert the resulting states.
9. **Climate tab.** ThermostatDial, ModeSwitch, AirRing with stats, the Kidde note, temperature and humidity sparklines (3.12 to 3.15, 6.6). Live hub: 24 h history from the HA history API. DemoHub: a generated 24 h series.
10. **Garage accessory.** Every state in 3.17 and 6.7, slide threshold 85%, Face ID on open (motions 24 to 31). VoiceOver custom actions Open and Close (7.1).
11. **Banners.** Offline, reconnecting, back online, CO elevated, CO danger (3.19, 6.10; motions 35, 37, 38).
12. **Login.** The three steps in 3.23 with the model as backdrop, CodeField with one-time-code autofill, errors (6.8), and the connecting hand-off (motion 41). No app name on this screen.
13. **Settings.** Opened from the profile button, shown in the sheet at full (3.22, 6.9). The Dev hub tile (debug builds only) now just points the app at `http://localhost:8123`: `devices.dev.json` overrides are empty.
14. **Remove v1.** Delete the old tabs and any stock `Form` or `List` screens. Remove "HomeDT" from every user-facing string.
15. **Accessibility.** VoiceOver labels, values and actions from 7.1; Dynamic Type through AX3 (7.2); Reduce Motion fallbacks (4.2); Reduce Transparency and Increase Contrast (7.4).
16. **Demo scenarios.** Add a launch option `-scenario <name>` that sets DemoHub into a known state so screenshots are repeatable: `co_elevated`, `co_danger`, `offline`, `garage_opening`, `garage_open`, `mood_movie`, `all_on`, `all_off`. Freeze the demo timeline in screenshot runs (`-uitest`) so shots match run to run.

## Evidence (commit all of it)

**Screenshots** from `./scripts/shots.sh`, iPhone 17 Pro simulator, demo mode, into `ios/shots/`. One PNG each, named as listed:

- `login-first`, `login-remembered` (shows `Welcome, {username}`), `login-2fa`, `login-error`, `login-connecting`, `loading`
- `devices-peek`, `devices-half`, `devices-full`, `devices-search`
- `card-strip`, `card-light`, `card-light-temp`, `card-thermostat`, `card-tv`, `card-soundbar`, `card-garage`, `card-camera`, `card-sensor`, `card-motion`
- `glow-half`, `moods-half`, `moods-active`, `climate-half`, `climate-full`, `climate-co-elevated`, `climate-co-danger`
- `garage-closed`, `garage-confirming`, `garage-opening`, `garage-open`, `garage-unavailable`
- `banner-offline`, `banner-reconnecting`, `banner-co-danger`
- `pins-selected`, `pins-cluster`, `settings`
- `ax3-devices`, `ax3-card-thermostat` (Dynamic Type AX3), `reduce-transparency-devices`

**Recordings** from `./scripts/record.sh`, into `ios/shots/motion/`: `sheet-drag`, `tab-switch`, `pin-to-card`, `toggle`, `brightness-drag`, `color-ripple`, `mood-wave`, `garage-open`, `thermostat-drag`, `co-level-change`, `offline-reconnect`, `login-connect`, `reduce-motion-pin-to-card`.

**Live hub:** rerun `./scripts/realhub.sh` against the dev hub with the new UI (sign-in as `homedt-test` with two-factor, live update, light toggle, garage behind Face ID). Ask Aayush for the code when needed.

**Checks script:** `./scripts/check.sh` that exits non-zero if any of these fail, and writes `ios/shots/check.log`:
- build for testing with 0 errors and 0 warnings;
- all unit and UI tests pass;
- no user-facing Swift string literal or `.strings` entry contains `HomeDT` or an em dash;
- a UI test walks every tab, card and the settings sheet and finds no button or control with an empty accessibility label.

## Done when

- [ ] `./scripts/check.sh` passes; `check.log` committed.
- [ ] Every screenshot and recording above exists and matches design.md (layout, copy, colors). The lead compares them one by one.
- [ ] `login-remembered` shows `Welcome, <login username>` (for the demo, the username typed at sign-in), and no screen shows the app name.
- [ ] `realhub.sh` passes on the new UI.
- [ ] Unit tests cover the dynamic accent, each mood against DemoHub, and the greeting using the stored login username.
- [ ] Device run (needs Aayush): a 30 s recording of the Devices tab on his iPhone with Xcode's frame rate gauge. If there is no team ID yet, say so in the report and leave it unchecked.
- [ ] `docs/reports/ios-screens.md` written.

Then stop and report. Commit on your branch only; never push; no AI attribution lines.
