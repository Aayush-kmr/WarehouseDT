# ios-safety (Round 4)

Branch `ios/safety`, folder `WarehouseDT-ios`. Write only in `ios/` and `docs/reports/ios-safety.md`.

Build the app half of the garage safety rules (`docs/design.md` section 10): near-only open, the remote emergency flow, the app's own Home Assistant registration, push notifications and warehouse-region location, Cloudflare Access headers, and the copy and motion for each state. Then get the app onto Aayush's iPhone with his paid Apple developer account. The app does everything itself: no Home Assistant companion app.

## Read first

`CLAUDE.md`, `docs/prompts/round4/README.md` (the interface table is your contract), `docs/design.md` section 10 and 3.17, `docs/reports/ios-play.md`.

## Steps

1. **Fast open, decided in advance** (10.6). Keep a warm fix while the app is in the foreground (best accuracy, 10 m filter; stop in the background). Show the slide or the away state from the cached fix (or the region monitor at launch) before any touch. Refresh on slide start if the fix is older than 20 s. On release: Face ID, then one call to `script.homedt_garage_open` with `latitude`, `longitude`, `accuracy`, `fix_age`. Target: release to the call reaching the hub in 1.5 s or less, Face ID included. Never call `cover.open_cover` for opening anywhere in the app.
2. **Zone.** Read `zone.warehouse` from the hub's states (and on every reconnect). Near or away is computed on device from the cached fix each time it updates. The location stays in memory only; never log it or store it.
3. **States and copy** from 10.4: away (Get closer to open, Remote open button), checking, no permission (opens Settings), hub refused (listen for `homedt_garage_refused` with your own `user_id`). Motion from 10.5.
4. **Remote open** (10.2): Face ID, the sheet with the typed `OPEN` field, `script.homedt_garage_remote_open`, then a 5:00 countdown ring on the accessory and a Keep open button that calls `script.homedt_garage_keep_open`.
5. **Registration, push and region.** At sign-in, register with `/api/mobile_app/registrations` (README table), store the webhook ID in the Keychain, re-register when the push token changes. Ask for notification permission after sign-in. Ask for Always location with a clear reason ("So the garage alerts know if someone is there"); if granted, monitor only the warehouse region and post `update_location` on arrive and leave. Handle the Close and Keep open notification actions in the background. Unregister on sign out.
6. **Demo and dev hub.** DemoHub gains a zone and a simulated location (`-scenario garage_away`, `garage_near`, `garage_refused`, `garage_remote`). On the dev hub, set the simulator location with `xcrun simctl location`.
7. **Cloudflare Access.** Optional `CF-Access-Client-Id` and `CF-Access-Client-Secret` headers on every REST, websocket and webhook request, entered once in Settings > Hub (advanced) and stored in the Keychain. Empty means no headers (dev hub).
8. **On Aayush's iPhone.** Aayush is getting the paid Apple developer account. Once he sends the team ID: set `DEVELOPMENT_TEAM`, add the Push Notifications and Background Modes (location, remote notifications) capabilities, have him create the APNs key in the developer portal (in-person step; the key goes only to the hub), build and install on his iPhone. Then a TestFlight build for the second user. Until the account is active, build with a Personal Team and leave push and TestFlight pending. Then record on the phone: open the app, drag the sheet, orbit and pinch the model, shake for party, car rev, Glow and Climate tabs, and the garage away state. 

## Evidence

- Screenshots (`./scripts/shots.sh`): `garage-away`, `garage-checking`, `garage-no-permission`, `garage-refused`, `garage-remote-sheet`, `garage-remote-countdown`.
- Recordings: `garage-near-open` (dev hub, location inside the zone), `garage-away-remote` (outside, the full remote flow).
- Unit tests: registration payload matches the README table; push token changes trigger re-registration; region events post `update_location`; no code path calls `cover.open_cover`; the script call carries the fix; a stale or inaccurate fix never reaches the hub; Access headers are attached when set and absent when empty.
- `./scripts/realhub.sh` extended: inside the zone opens; outside is refused with `outside_zone`; remote open runs and Keep open cancels the auto-close.
- From the iPhone: the recording above, saved to `ios/shots/device/`.

## Done when

- [ ] `./scripts/check.sh` passes with the new tests.
- [ ] Timing: release to the hub call measured on the dev hub (simulator) and on the iPhone, 1.5 s or less, logged in the report.
- [ ] Every screenshot and recording exists and matches section 10.
- [ ] `realhub.sh` passes the near, away and remote cases against hub-safety's scripts (merge-free: if their scripts aren't on `main` yet, test against DemoHub and say so).
- [ ] The app runs on Aayush's iPhone, with the device recording, or a clear note of what's blocking it.
- [ ] `docs/reports/ios-safety.md` written.

Then stop and report. Commit on your branch only; never push; no AI attribution lines.
