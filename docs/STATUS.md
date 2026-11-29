# Status

The lead updates this between rounds from `docs/reports/`. Newest information wins; keep rows short.

## Round 1: passed (2026-11-28)

| Workstream | Done | Proof | Carried into Round 2 |
| --- | --- | --- | --- |
| **design** | Find My style mockups (Claude Design) and `docs/design.md`: tokens, layout, 24 components, 44-row motion table, 3D behavior per tab and action, final copy, accessibility. Naming rule: no app name in the UI, greeting `Welcome, {username}` | `docs/design.md` | Mockups still show the old wordmark; the spec wins |
| **hub** | Dev hub = HA 2026.11 + Mosquitto + Python MQTT simulator serving the production entity IDs from `devices.json`; universal media players; `verify.sh`; demo integration dropped; test user `homedt-test` with TOTP | `hub/dev/verify.log` PASS (37 checks); `check_config.log` clean; CO, motion-while-away and garage-left-open automations each fired once (`docs/reports/hub.md`) | Dev hub adds helper entities (power switches, volume numbers, CO spike button); the app ignores entities outside `devices.json` |
| **twin-scene** | Blender-built warehouse from `layout.json`, product-render lighting (AgX, selective bloom, planar reflections), animations for every device, camera fit at any ratio, bridge 1.1 (tab stored only), folder build | `twin/shots/` (20 shots, 10 clips), `stats.json`: 174 / 200 draw calls, 303k triangles, 4.7 MB, frameFits true at 9:19.5, 3:4, 16:9 | Building fills only about a third of portrait height; cars are placeholders; `tab` changes nothing yet |
| **twin-cars** | `prep-car` pipeline; BMW M5 (grey, red calipers), BMW X5 (white), Porsche Taycan (pastel blue, free older-generation model), Lamborghini Revuelto (orange); named light materials, wheel pivots, lit head and taillights | `twin/cars/shots/` (32 shots), `stats.json`: 145k to 149k triangles and 1.1 to 1.7 MB per car, length within 0.4% of spec | Taycan source is 7.4% wide and 4.8% tall for its length (kept uniform). BMWs have no separate `chrome` material |
| **ios-foundation** | Clean build (0 errors, 0 warnings, iOS 26 target, Swift 6 strict), `HomeHub` protocol + `DemoHub`, `homedt://twin/` scheme handler, DesignSystem skeleton, screenshot and record scripts, real dev hub test | `ios/shots/` (14 demo screens + realhub shots, 3 recordings), `build.log`; `RealHubTests` pass: 2FA sign-in, live updates, lights, garage behind Face ID | UI is still v1 (Lights, Scenes, Security tabs); twin takes 3 to 6 s to first frame with a black web view |

## Round 2: in progress

| Session | Branch | Brief | Goal |
| --- | --- | --- | --- |
| **ios-screens** | `ios/screens` | `docs/prompts/round2/ios-screens.md` | The design.md app: Find My layout, sheet, pins, cards, Moods, Climate, Garage accessory, login with `Welcome, {username}`, every motion |
| **twin-integration** | `twin/integration` | `docs/prompts/round2/twin-integration.md` | Real cars in the scene, portrait framing in the visible band, bridge 1.2, tab and mood looks from design.md section 5, first frame under 2 s |

Contracts changed by the lead for Round 2: `layout.json` parking colors; `devices.dev.json` overrides emptied; bridge protocol 1.2 (`viewport`, `prefs`, `status`, `top` preset, `shown`).

## Later

- Real hub (HA Green or Pi 5), real entity IDs, Nabu Casa or Cloudflare Tunnel, second user account
- Measured warehouse dimensions and device positions (layout is still estimated)
- Live camera view (WebRTC via HA's go2rtc)
- Widgets, a garage Live Activity, Siri shortcuts
- Push notifications for the custom app (needs an APNs relay)
- Optional headset (Quest) view of the same mesh scene
