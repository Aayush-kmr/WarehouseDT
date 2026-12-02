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

## Round 3: passed (2026-11-29)

| Session | Done | Proof |
| --- | --- | --- |
| **twin-play** | Interactive viewport, orbit-only play locked on the building, tab camera moves, live previews, four easter eggs (car rev, comfy couch, shake for party, toy diorama), cozy surroundings (trees, hedge, driveway, street, lamp, mailbox, bike), cars nose out | 80 bridge tests, 32 shots, 19 clips; 188 draw calls, 950k triangles, 11 MB |
| **ios-play** | Model on top at peek, sheet drives zoom, touches reach the model, previews, haptics, tilt, shake, pin pop, sheet tint, login dolly; pin labels only when selected | `check.sh` PASS (77 tests); 12 recordings; `realhub.sh` passes with the username |
| **twin-fix** | WebKit speckles: canvas-gradient textures replaced by computed textures | WebKit texture readback test; simulator Safari before and after |

## Round 4: passed (2026-11-29)

| Session | Done | Proof |
| --- | --- | --- |
| **hub-safety** | `zone.warehouse` from secrets, `script.homedt_garage_open` (zone, accuracy, fix age, tracker sanity), remote open with notifications and 5 min auto-close, Keep open, watchdog, login alerts, IP ban, push relay (`hub/push/`, log and APNs modes), real hub guide | `verify-safety.sh` 45 checks as `homedt-test`; hub check 9 ms; `verify.sh` 37 checks |
| **ios-safety** | Near-only open decided before the tap, refusals, remote open with typed OPEN and countdown, `mobile_app` registration, push token, warehouse region, Cloudflare Access headers, two launch crashes fixed; installed on Aayush's iPhone 15 Pro (Personal Team) | `check.sh` PASS; 6 screenshots, 2 recordings; `realhub.sh` near, away, remote, outside |
| **twin-perf** | Render on demand, phone tier (dynamic resolution, one post pass, no shadow maps or reflection), car LODs about 60k, programs 120 to 60, draw calls 171 to 128, hidden-page pause, 10 Metal `pow()` fixes | iPhone Safari: idle asleep, orbit 58 to 60, sheet 60, party 60 |
| **ios perf** | Pins stay mounted, thinned sparkline, tilt dead band, relaxed GPS far away, twin reload when WebContent dies, `PerfProbe` and `device-perf.sh` | In the app, cool phone: idle 60 (twin asleep), orbit 54, sheet 50, party 40; thermal Nominal to Fair |

## Open issues

- **Crash:** `UIGestureRecognizer _delayTouchesForEvent` abort (`insertObject` nil) still happens occasionally; no app frames in the stack. Not the pins layer. Needs a repro test and a symbolicated stack (`docs/reports/ios-safety.md`, Still open).
- **Perf in the app:** orbit 54 and sheet 50 fps (target 60), party 40 (target 50+), a 555 ms frame at the start of a sheet drag, dynamic resolution dropping to 0.85x. Twin side: party cost, orbit overdraw, mesh merging.
- Static warehouse and man cave meshes not merged (egg shader patches per material).

## Round 5: polish (merged as it stands, 2026-12-02)

- **twin-polish** (merged): no runtime shader compiles, warm draws at load, cheaper lights and disco spots, 1.0x resolution floor that sheds bloom and yard detail first, 60 fps cap, 117 draw calls, tidy and README. On-phone numbers partial: about 56 to 60 fps moving, worst frame 41 ms, asleep idle.
- **ios-polish** (carried into ios-people): touch storm test and touch probe; lead finding: the recognizers that lose their view are the web view's own (text interaction and scroll), so the shared web view being re-hosted mid-touch is the likely crash cause. Fix, 120 Hz, layout on every size and tidy continue in Round 6.
- Still open: 200-run touch storm and 30 minute soak on the phone; full on-phone perf numbers.

## Round 6: people (next)

| Session | Branch | Brief | Goal |
| --- | --- | --- | --- |
| **twin-people** | `twin/people` | `docs/prompts/round6/twin-people.md` | Layout changes, Sims-like avatars for Aayush and Sid with animations and the activity brain, bridge 1.4 |
| **ios-people** | `ios/people` | `docs/prompts/round6/ios-people.md` | Finish the crash fix, Here now strip, person cards, activity picker, Ghost mode, PS5 row, Place devices, app icon |
| **hub-people** | `hub/people` | `docs/prompts/round6/hub-people.md` | Dev hub: Sid's account, people and fake phones, activity and ghost helpers, a simulated PS5 |

## Round 7: go live (after people)

| Session | Branch | Brief | Goal |
| --- | --- | --- | --- |
| **hub-live** | `hub/live` | `docs/prompts/round7/hub-live.md` | Real hub on a Raspberry Pi 5 (4 GB) or spare computer, at home first then the warehouse; real entity mapping; Cloudflare; APNs |
| **ios-live** | `ios/live` | `docs/prompts/round7/ios-live.md` | Paid developer account: push, TestFlight; real hub address and Access token; live checks |

## Later

- Real hub (HA Green or Pi 5), real entity IDs, Nabu Casa or Cloudflare Tunnel, second user account
- Measured warehouse dimensions and device positions (layout is still estimated)
- Live camera view (WebRTC via HA's go2rtc)
- Widgets, a garage Live Activity, Siri shortcuts
- Push notifications for the custom app (needs an APNs relay)
- Optional headset (Quest) view of the same mesh scene
