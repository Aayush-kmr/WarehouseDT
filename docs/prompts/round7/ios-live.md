# ios-live (Round 7)

Branch `ios/live`, folder `WarehouseDT-ios`. Write only in `ios/` and `docs/reports/ios-live.md`.

Turn the app into the real thing on Aayush's and his friend's phones: the paid developer account, push, TestFlight, an app icon, the real hub address, and placing devices where they really are.

## Read first

`CLAUDE.md`, `docs/prompts/round7/README.md`, `docs/reports/ios-safety.md`, `docs/design.md` sections 3.22, 6.9 and 10.

## Steps

1. **Account.** Ask Aayush for his Team ID once his Apple Developer Program membership is active. Set `DEVELOPMENT_TEAM` in `project.yml` (the Team ID isn't a secret), bundle ID `com.aayushkumar.homedt`, display name `SmarterHomes`. Add the Push Notifications capability (`aps-environment`), Background Modes (remote notifications, location updates for the region monitor only) and keep `NSAllowsLocalNetworking`.
2. **App icon** was picked in Round 6; check it in the archive.
3. **App Store Connect.** Guide Aayush to create the app record (name SmarterHomes, private, not for sale). Archive and upload with `xcodebuild` and `-allowProvisioningUpdates`. TestFlight: internal testing for Aayush; for his friend, ask whether to add them as an internal tester (an App Store Connect user) or use external testing (needs Apple's beta review). Add export compliance (standard encryption only).
4. **Real hub.** Sign-in defaults: no prefilled address; the Access service token entered once in Advanced (from the Keychain items hub-live prepared, typed by Aayush, never in git). Check sign-in, live states and push on the real hub through `https://home.<domain>` on cellular.
5. **Push end to end.** With hub-live's relay in APNs mode: a test notification, the remote-open notification with Keep open, and the watchdog's Close action, each delivered on the phone with the app closed. Sandbox for Xcode builds, production for TestFlight.
6. **Place devices** was built in Round 6; use it at the warehouse to move every pin to its real spot.
7. **Real device list.** When hub-live's Contract request lands on `main`, the app must handle devices it doesn't know and missing ones without crashing (rows and pins only for devices in the contract that exist on the hub).
8. **Smoke test** `scripts/livehub.sh` against the real hub: read-only checks (sign-in token valid, every contract entity present, push registration present). No service calls unless Aayush approves one light toggle.

## Done when

- [ ] Signed with the paid team; push capability on; `check.sh` passes.
- [ ] TestFlight build installed on Aayush's iPhone; his friend invited (or a clear note of what's pending).
- [ ] Sign-in and live states over `https://home.<domain>` on cellular.
- [ ] The three push cases delivered with the app closed.
- [ ] `livehub.sh` passes.
- [ ] `docs/reports/ios-live.md` written (no secrets).

Then stop and report. Commit on your branch only; never push; no AI attribution lines.
