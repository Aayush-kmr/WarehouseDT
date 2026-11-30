# ios-polish (Round 5)

Branch `ios/polish`, folder `WarehouseDT-ios`. Write only in `ios/` and `docs/reports/ios-polish.md`.

## Read first

`CLAUDE.md`, `docs/prompts/round5/README.md` (targets), `docs/STATUS.md` (Open issues), `docs/reports/ios-safety.md` (Performance, Still open).

## Steps

1. **The touch crash.** `NSInvalidArgumentException: insertObject:atIndex: object cannot be nil` inside `-[UIGestureRecognizer _delayTouchesForEvent:inPhase:]`, no app frames. It's not the pins layer. Write a UI test that reproduces it on the iPhone (many fast taps, drags, pinches and long presses over the model, pins, sheet, tab bar and garage slide at once, plus tab switches and sheet detent changes mid-gesture). Get the real stack (last-exception backtrace, an exception breakpoint, or a symbolic breakpoint on `-[UIGestureRecognizer _delayTouchesForEvent:inPhase:]` logging the recognizer and its view). Suspects: SwiftUI gestures layered over the `WKWebView`'s own recognizers, recognizers with `delaysTouchesBegan`, views removed during a gesture (tab or sheet changes, the loading layer, the banner), the twin reload on WebContent death. Fix the cause, not the symptom. Then run the repro 200 times clean on the phone.
2. **Soak test.** A 30 minute `-perf` stress run on the phone (scripted taps, orbits, sheet drags, tab switches, eggs, state changes from DemoHub). Zero crashes, memory flat.
3. **Hitches on the main thread.** Sheet drags (13 to 16 hitches a second) and orbits (5 to 10): profile with Time Profiler (symbolicated) and fix. Likely: work per `viewport` and `anchors` message, SwiftUI invalidation of the whole stage, VoiceOver strings, pin layout. Anchors and pin moves should cost almost nothing when the visible set doesn't change.
4. **120 Hz.** Turn on ProMotion for the native UI (`CADisableMinimumFrameDurationOnPhone`), make sure springs and the sheet run at 120 Hz, and keep the web view at its own rate.
5. **Every target phone.** Screenshots of the main screens on iPhone 15 Pro, 15 Pro Max, 17 Pro, 17 Pro Max and 18 Pro (and 18 Pro Max if the Simulator has it): Devices at peek, half and full, a device card, Climate, Moods, the garage away state, login and Settings. Nothing clipped, overlapping or misaligned on any size; the model sits in the band above the sheet on each. Fix what's off.
6. **Tidy.** Dead code and files from v1 and earlier rounds, unused assets, debug-only paths behind `#if DEBUG`, consistent names, `ios/README.md` up to date with every script.
7. **Re-measure** on the 15 Pro with `device-perf.sh` against the README targets, phone cool, and record thermal after 10 minutes.

## Done when

- [ ] Crash cause found and fixed; repro test runs 200 times clean on the phone.
- [ ] 30 minute soak with no crash.
- [ ] Main thread meets the targets (no hitch over 1 frame during sheet drags; 120 Hz on).
- [ ] Screenshots on every target size, all clean.
- [ ] `check.sh` passes; README current; dead code gone.
- [ ] `docs/reports/ios-polish.md` with before and after numbers.

Then stop and report. Commit on your branch only; never push; no AI attribution lines.
