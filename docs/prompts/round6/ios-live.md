# ios-live (Round 6)

Branch `ios/live`, folder `WarehouseDT-ios`. Write only in `ios/` and `docs/reports/ios-live.md`.

Turn the app into the real thing on Aayush's and his friend's phones: the paid developer account, push, TestFlight, an app icon, the real hub address, and placing devices where they really are.

## Read first

`CLAUDE.md`, `docs/prompts/round6/README.md`, `docs/reports/ios-safety.md`, `docs/design.md` sections 3.22, 6.9 and 10.

## Steps

1. **Account.** Ask Aayush for his Team ID once his Apple Developer Program membership is active. Set `DEVELOPMENT_TEAM` in `project.yml` (the Team ID isn't a secret), bundle ID `com.aayushkumar.homedt`, display name `SmarterHomes`. Add the Push Notifications capability (`aps-environment`), Background Modes (remote notifications, location updates for the region monitor only) and keep `NSAllowsLocalNetworking`.
2. **App icon.** Make a 1024 x 1024 icon in the app's style: dark canvas, a small warm-lit warehouse or garage door with a soft glow in the accent purple, no text, no app name. Generate it with a script (vector, reproducible) and show Aayush two or three variants before picking one. Include dark and tinted variants for iOS 26.
3. **App Store Connect.** Guide Aayush to create the app record (name SmarterHomes, private, not for sale). Archive and upload with `xcodebuild` and `-allowProvisioningUpdates`. TestFlight: internal testing for Aayush; for his friend, ask whether to add them as an internal tester (an App Store Connect user) or use external testing (needs Apple's beta review). Add export compliance (standard encryption only).
4. **Real hub.** Sign-in defaults: no prefilled address; the Access service token entered once in Advanced (from the Keychain items hub-live prepared, typed by Aayush, never in git). Check sign-in, live states and push on the real hub through `https://home.<domain>` on cellular.
5. **Push end to end.** With hub-live's relay in APNs mode: a test notification, the remote-open notification with Keep open, and the watchdog's Close action, each delivered on the phone with the app closed. Sandbox for Xcode builds, production for TestFlight.
6. **Place devices.** Settings gets **Place devices** (owner only is fine): it puts the twin in edit mode (`mode: edit`), lists devices, and `place` moves the selected one to the next floor tap; `placed` saves positions on the device. "Reset device positions" restores the contract defaults. Save positions on the phone for now (sharing between phones is backlog).
7. **Real device list.** When hub-live's Contract request lands on `main`, the app must handle devices it doesn't know and missing ones without crashing (rows and pins only for devices in the contract that exist on the hub).
8. **Smoke test** `scripts/livehub.sh` against the real hub: read-only checks (sign-in token valid, every contract entity present, push registration present). No service calls unless Aayush approves one light toggle.

## Done when

- [ ] Signed with the paid team; push capability on; `check.sh` passes.
- [ ] Icon picked by Aayush and in the app.
- [ ] TestFlight build installed on Aayush's iPhone; his friend invited (or a clear note of what's pending).
- [ ] Sign-in and live states over `https://home.<domain>` on cellular.
- [ ] The three push cases delivered with the app closed.
- [ ] Place devices works and survives relaunch.
- [ ] `livehub.sh` passes.
- [ ] `docs/reports/ios-live.md` written (no secrets).

Then stop and report. Commit on your branch only; never push; no AI attribution lines.
