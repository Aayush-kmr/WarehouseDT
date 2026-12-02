# ios-people (Round 6)

Branch `ios/people` (made from `ios/polish` with `main` merged in), folder `WarehouseDT-ios`. Write only in `ios/` and `docs/reports/ios-people.md`.

## Read first

`CLAUDE.md`, `docs/prompts/round6/README.md`, `docs/design.md` section 11, `contracts/people.json`, `contracts/bridge-protocol.md` (1.4), `docs/prompts/round5/ios-polish.md` and your own uncommitted polish work (now committed on `ios/polish`).

## Steps

1. **Finish the crash fix first.** The touch storm found that the recognizers losing their view are the web view's own (UITextInteraction loupe and taps, UIScrollView pan and delayed-touches). Fix the cause: never move or remove the web view while a touch is active (one permanent host, or defer re-hosting until no touches are active), and turn off text interaction in the twin's web view (`WKPreferences.isTextInteractionEnabled = false`, `user-select: none`, no long-press menu). Prove it with the touch storm in the Simulator. The 200-run and soak on the phone can wait for a phone session; list what it needs.
2. **People in the app** (11.5): read `people.json`; subscribe to each `person_entity`, `activity_entity` and `ghost_entity`; send bridge `people` on every change; show the Here now strip, the person card on `personTap` or a strip tap, and the activity picker on `personLongPress` for your own avatar only (writes your `activity_entity`). Ghost mode toggle in Settings for yourself. Map the signed-in user to their person by the person entity's `user_id`.
3. **PS5:** a row and a read-only card (On or Off, the game playing from `media_title`).
4. **Place devices:** Settings > Place devices puts the twin in edit mode (`mode: edit`), lists devices, and `place` moves the selected one to the next floor tap; `placed` saves positions on the phone. "Reset device positions" restores the contract defaults.
5. **App icon:** a 1024 x 1024 icon in the app's style (dark canvas, a small warm-lit warehouse or garage door with a soft glow in the accent purple, no text). Make it with a script, show Aayush two or three variants, use his pick, with dark and tinted variants. The home screen name stays `SmarterHomes`.
6. **Layout check** on iPhone 15 Pro, 15 Pro Max, 17 Pro, 17 Pro Max and 18 Pro (and 18 Pro Max if available): Devices with the Here now strip, a person card, Settings. Fix anything clipped.
7. **Evidence:** screenshots `people-strip`, `person-card-sid`, `person-card-me-picker`, `ghost-mode`, `ps5-card`, `place-devices`, `icon-variants`; recording `people-arrive-tap-card`; unit tests for presence mapping, own-avatar-only overrides and Ghost mode; `check.sh` passes; `realhub.sh` against the dev hub with hub-people's people set up.

## Done when

- [ ] Crash cause fixed; touch storm clean in the Simulator.
- [ ] People strip, cards, picker and Ghost mode work against DemoHub and the dev hub.
- [ ] PS5 row and card; Place devices; icon picked by Aayush.
- [ ] Screenshots on every target size, clean.
- [ ] `check.sh` passes; `docs/reports/ios-people.md` written.

Then stop and report. Commit on your branch only; never push; no AI attribution lines.
