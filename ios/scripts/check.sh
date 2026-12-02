#!/bin/zsh
# The Round 2, 3 and 4 checks. Exits non-zero if any fails; writes ios/shots/check.log.
#   1. clean build-for-testing of the app and both test targets: 0 errors, 0 warnings
#   2. every unit and UI test passes (RealHubTests and the garage-* MotionScenarios skip themselves unless run
#      against the dev hub by realhub.sh or record.sh)
#   3. no user-facing Swift string literal or .strings entry contains the app name or an em dash
#   4. AccessibilityTests walks every tab, card and Settings: no button or control without a label (part of 2)
#   ./scripts/check.sh
source "${0:A:h}/sim.sh"
cd "$IOS_DIR"
ensure_project
udid=$(sim_udid)
sim_prepare "$udid"
mkdir -p shots build
logfile="$IOS_DIR/shots/check.log"
: > "$logfile"
log() { echo "$@" | tee -a "$logfile"; }
fail=0

log "check.sh  $(date -u +%Y-%m-%dT%H:%M:%SZ)"
log "xcode:    $(xcodebuild -version | tr '\n' ' ')"
log "device:   $SIM_NAME ($(xcrun simctl list devices -j | jq -r --arg u "$udid" '.devices | to_entries[] | select(.value[].udid == $u) | .key' | sed 's/.*SimRuntime.//'))"
log ""

# 1. Build
result="$IOS_DIR/build/check-build.xcresult"
rm -rf "$result"
set +e
xcodebuild -project HomeDT.xcodeproj -scheme HomeDT -destination "id=$udid" -derivedDataPath "$DERIVED" \
  -resultBundlePath "$result" clean build-for-testing > "$IOS_DIR/build/check-build.log" 2>&1
code=$?
set -e
summary=$(xcrun xcresulttool get build-results --path "$result")
errors=$(echo "$summary" | jq -r .errorCount)
warnings=$(echo "$summary" | jq -r .warningCount)
if [[ $code -eq 0 && $errors -eq 0 && $warnings -eq 0 ]]; then
  log "PASS  build: clean build-for-testing, 0 errors, 0 warnings"
else
  log "FAIL  build: exit $code, $errors errors, $warnings warnings"
  echo "$summary" | jq -r '(.errors + .warnings)[] | "        \(.issueType): \(.message) \(.sourceURL // "")"' | tee -a "$logfile"
  fail=1
fi

# 2 and 4. Tests
result="$IOS_DIR/build/check-tests.xcresult"
rm -rf "$result"
set +e
xcodebuild -project HomeDT.xcodeproj -scheme HomeDT -destination "id=$udid" -derivedDataPath "$DERIVED" \
  -resultBundlePath "$result" test-without-building > "$IOS_DIR/build/check-tests.log" 2>&1
code=$?
set -e
# Failure messages can carry raw control characters, which jq rejects: drop them (JSON whitespace included).
counts=$(xcrun xcresulttool get test-results summary --path "$result" 2>/dev/null | tr -d '\000-\037')
passed=$(echo "$counts" | jq -r '.passedTests // 0')
failed=$(echo "$counts" | jq -r '.failedTests // 0')
skipped=$(echo "$counts" | jq -r '.skippedTests // 0')
if [[ $code -eq 0 && $failed -eq 0 && $passed -gt 0 ]]; then
  log "PASS  tests: $passed passed, $failed failed, $skipped skipped (unit, screenshots, motion scenarios, accessibility walk)"
else
  log "FAIL  tests: exit $code, $passed passed, $failed failed, $skipped skipped"
  grep -E "error: -\[|Test Case .*failed|✘" "$IOS_DIR/build/check-tests.log" | sed 's/^/        /' | tee -a "$logfile"
  fail=1
fi
if grep -q "Test Case '-\[HomeDTUITests.AccessibilityTests testEveryControlHasALabel\]' passed" "$IOS_DIR/build/check-tests.log"; then
  log "PASS  accessibility: every tab, card and Settings walked, no control without a label"
else
  log "FAIL  accessibility: see AccessibilityTests in build/check-tests.log"
  fail=1
fi

# Round 3 (bridge 1.3): each proof the brief names, by test
round3=(
  "dragSendsInteractiveViewportsThenOneFalse|a sheet drag sends viewport interactive true every frame, then one false"
  "garageSlidePreviewsUpToFifteenPercentAndClearsOnShortRelease|the garage slide previews 0 to 0.15 and clears on a short release"
  "hapticStylesMapToFeedback|each haptic style maps to its UIKit feedback"
  "hapticPlaysCountTimesIntervalApart|haptic count and interval are honored"
  "tiltStartsAndStopsWithWant|tilt starts and stops with want, stops in the background, 30 per second max"
  "eggsPreviewsAndPlayNeverCallTheHub|no easter egg, preview or play path calls callService"
)
for entry in "${round3[@]}"; do
  name=${entry%%|*}; what=${entry#*|}
  if grep -q "Test $name() passed" "$IOS_DIR/build/check-tests.log"; then
    log "PASS  round 3: $what"
  else
    log "FAIL  round 3: $what ($name)"
    fail=1
  fi
done

# Round 4 (garage safety, design.md 10): each proof the brief names, by test
round4=(
  "registrationPayloadMatchesTheReadmeTable|the mobile_app registration payload matches the README table (app_id, push_token, push_url)"
  "pushTokenChangesTriggerReRegistration|a push token change re-registers (update_registration), the same token sends nothing"
  "regionEventsPostUpdateLocation|arriving and leaving the warehouse region post update_location"
  "noCodePathCallsOpenCover|no code path calls cover.open_cover (every garage path on a recording hub, and a source scan)"
  "theScriptCallCarriesTheFix|script.homedt_garage_open carries latitude, longitude, accuracy and fix_age"
  "aStaleOrInaccurateFixNeverReachesTheHub|a stale, inaccurate or outside fix never reaches the hub"
  "accessHeadersAreAttachedWhenSetAndAbsentWhenEmpty|Cloudflare Access headers on REST, websocket and webhooks when set, absent when empty"
  "theDemoSourceSettlesWithoutLooping|regression: the demo location loop that crashed launch"
  "theRealMonitorStartsAndKeepsOneInstance|regression: the region monitor name Core Location rejected"
)
for entry in "${round4[@]}"; do
  name=${entry%%|*}; what=${entry#*|}
  if grep -q "Test $name() passed" "$IOS_DIR/build/check-tests.log"; then
    log "PASS  round 4: $what"
  else
    log "FAIL  round 4: $what ($name)"
    fail=1
  fi
done
for entry in "testGarageSafetyStates|away, checking, no permission and refused screenshots" "testGarageRemote|remote sheet and countdown screenshots"; do
  t=${entry%%|*}; what=${entry#*|}
  if grep -q "Test Case '-\[HomeDTUITests.ScreenshotTests $t\]' passed" "$IOS_DIR/build/check-tests.log"; then
    log "PASS  round 4: $what ($t)"
  else
    log "FAIL  round 4: $t"
    fail=1
  fi
done

# Round 6 (people, design.md 11): each proof the brief names, by test
round6=(
  "presenceIsThePersonEntityInTheWarehouseZone|presence: the person entity in zone.warehouse, nothing else shared"
  "theSignedInUserIsMappedByUserId|the signed-in user is their person by user_id"
  "peopleIsSentOnEveryChange|bridge people after init and on every presence, ghost and override change"
  "youCanOnlySetYourOwnActivityAndGhostMode|own-avatar-only overrides and Ghost mode (nothing reaches the hub for someone else)"
  "ghostModeShowsYouAsAwayToEveryone|Ghost mode shows you as away"
  "thePS5RowIsReadOnlyOnOffAndTheGame|PS5 row and card: read-only, On or Off and the game"
  "placedFromTheTwinSavesAndPlacingSendsEditModeAndPlace|Place devices: mode edit, place, placed saved, reset"
)
for entry in "${round6[@]}"; do
  name=${entry%%|*}; what=${entry#*|}
  if grep -q "Test $name() passed" "$IOS_DIR/build/check-tests.log"; then
    log "PASS  round 6: $what"
  else
    log "FAIL  round 6: $what ($name)"
    fail=1
  fi
done
for entry in "TouchStormTests testTouchStorm|touch storm (2 rounds here; SIM=1 touch-storm.sh for more)" "ScreenshotTests testPeople|Here now, Sid's card, your card with the picker" "ScreenshotTests testGhostMode|Ghost mode" "ScreenshotTests testPS5Card|PS5 card" "ScreenshotTests testPlaceDevices|Place devices"; do
  t=${entry%%|*}; what=${entry#*|}
  if grep -q "Test Case '-\[HomeDTUITests.${t% *} ${t#* }\]' passed" "$IOS_DIR/build/check-tests.log"; then
    log "PASS  round 6: $what"
  else
    log "FAIL  round 6: $what (${t})"
    fail=1
  fi
done

# 3. Copy: app name or em dash in user-facing strings
copy=$(python3 - "$IOS_DIR/HomeDT" <<'PY'
import pathlib, re, sys
root = pathlib.Path(sys.argv[1])
banned = ["HomeDT", "SmarterHomes", "—"]
literal = re.compile(r'"(?:[^"\\\n]|\\.)*"')
hits = []
for f in sorted(root.rglob("*.swift")) + sorted(root.rglob("*.strings")) + sorted(root.rglob("*.xcstrings")):
    for n, line in enumerate(f.read_text(encoding="utf-8").splitlines(), 1):
        code = line.split("//")[0] if f.suffix == ".swift" else line
        for m in literal.finditer(code):
            if any(b in m.group(0) for b in banned):
                hits.append(f"{f.relative_to(root.parent)}:{n}: {m.group(0)}")
print("\n".join(hits))
PY
)
if [[ -z "$copy" ]]; then
  log "PASS  copy: no Swift string literal or .strings entry contains the app name or an em dash"
else
  log "FAIL  copy:"
  echo "$copy" | sed 's/^/        /' | tee -a "$logfile"
  fail=1
fi

log ""
log "RESULT  $([[ $fail -eq 0 ]] && echo PASS || echo FAIL)"
exit $fail
