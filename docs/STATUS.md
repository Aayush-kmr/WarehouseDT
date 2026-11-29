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

## Round 2: passed (2026-11-28)

| Session | Done | Proof | Carried into Round 3 |
| --- | --- | --- | --- |
| **ios-screens** | The design.md app: Find My layout, glass sheet with detents, pins from anchors, all 4 tabs, 11 device cards, Moods run in the app, Climate with the Kidde note, garage accessory with Face ID, banners, new login with `Welcome, {username}`, Settings in the sheet, bridge 1.2, accessibility. Home screen name `SmarterHomes`; no app name in the UI | `ios/shots/check.log` PASS (0 warnings, 52 tests); 41 screenshots and 13 recordings; real hub: sign-in, live updates, lights, garage behind Face ID | `realhub.sh` username check needs a fresh sign-in on the new screen; iPhone recording waits on a team ID; app still bundles the Round 1 model until rebuilt |
| **twin-integration** | Four real cars, nose out, lit lamps and car rigs; framing in the band above the sheet (92% fill at every detent); bridge 1.2; tab and action looks; cozy man cave (couch, cushions, throw, rug, plants, string lights, lamp, print) | `npm run verify` PASS, 43 bridge tests; 25 shots, 8 clips; 189 draw calls, 935k triangles, 10.9 MB; first frame 1.0 to 1.5 s on the Mac | iPhone first-frame time not measured yet |

## Round 3: next

| Session | Branch | Brief | Goal |
| --- | --- | --- | --- |
| **ios-play** | `ios/play` | `docs/prompts/round3/ios-play.md` | Model on top, sheet drives zoom, touches reach the model, previews, haptics, tilt, shake, premium motion pass |
| **twin-play** | `twin/play` | `docs/prompts/round3/twin-play.md` | Interactive viewport, play gestures, tab camera moves, previews, four easter eggs, premium motion pass |

## Later

- Real hub (HA Green or Pi 5), real entity IDs, Nabu Casa or Cloudflare Tunnel, second user account
- Measured warehouse dimensions and device positions (layout is still estimated)
- Live camera view (WebRTC via HA's go2rtc)
- Widgets, a garage Live Activity, Siri shortcuts
- Push notifications for the custom app (needs an APNs relay)
- Optional headset (Quest) view of the same mesh scene
