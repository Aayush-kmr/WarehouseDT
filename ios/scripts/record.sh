#!/bin/zsh
# Records the simulator to ios/shots/motion/<name>.mp4.
# If HomeDTUITests/MotionScenarios has test_<name> (dashes become underscores), that test drives the app;
# the clip starts when the test prints HOMEDT_RECORD_START (model on screen) and runs until it finishes.
# Otherwise the app just launches with -demo and the clip starts at launch.
#   ./scripts/record.sh all       every scenario in MotionScenarios, one clip each
# [seconds] stops the clip after that many seconds instead (default 8 when there is no scenario).
# Clips are re-encoded to about 1 pixel per point (440x960 H.264) to keep the repo light; FULL_RES=1 keeps the raw capture.
#   ./scripts/record.sh sheet-drag
#   ./scripts/record.sh garage-open
source "${0:A:h}/sim.sh"
name=${1:?usage: record.sh <name>|all [seconds]}
if [[ $name == all ]]; then
  failed=0
  for n in $(grep -o 'func test_[a-z_]*' "${0:A:h:h}/HomeDTUITests/MotionScenarios.swift" | sed 's/func test_//; s/_/-/g'); do
    "$0" "$n" || failed=1
  done
  exit $failed
fi
seconds=${2:-}
cd "$IOS_DIR"
ensure_project
udid=$(sim_udid)
sim_prepare "$udid"
mkdir -p shots/motion
out="$IOS_DIR/shots/motion/$name.mp4"
test_name="test_${name//-/_}"
log="$IOS_DIR/build/record-$name.log"

xcrun simctl terminate "$udid" "$BUNDLE_ID" 2>/dev/null || true
xcodebuild -project HomeDT.xcodeproj -scheme HomeDT -destination "id=$udid" -derivedDataPath "$DERIVED" \
  build-for-testing > "$log" 2>&1

scenario=false
grep -q "func $test_name()" HomeDTUITests/MotionScenarios.swift && scenario=true

# garage-* clips run against the dev hub (signed in as homedt-test): Face ID enrolled, Always location, door closed.
realhub=false
[[ $name == garage-near-open || $name == garage-away-remote ]] && realhub=true
if $realhub; then
  sim_safety_ready "$udid"
  garage_closed
  sim_location "$udid" near
fi

if $scenario; then
  TEST_RUNNER_HOMEDT_REAL_HUB=$($realhub && echo 1 || echo 0) xcodebuild -project HomeDT.xcodeproj -scheme HomeDT -destination "id=$udid" -derivedDataPath "$DERIVED" \
    test-without-building -only-testing:"HomeDTUITests/MotionScenarios/$test_name" >> "$log" 2>&1 &
  test_pid=$!
  $realhub && { run_steps "$udid" "$log" $test_pid & }
  # Start recording when the scenario says the model is on screen (HOMEDT_RECORD_START), so clips skip the cold load.
  for _ in {1..480}; do
    grep -aq "HOMEDT_RECORD_START" "$log" 2>/dev/null && break
    kill -0 $test_pid 2>/dev/null || break
    sleep 0.25
  done
else
  app=$(ls -d "$DERIVED"/Build/Products/Debug-iphonesimulator/HomeDT.app)
  xcrun simctl install "$udid" "$app"
fi

xcrun simctl io "$udid" recordVideo --codec h264 --force "$out" > /dev/null 2>&1 &
rec_pid=$!
$scenario || { sleep 0.5; xcrun simctl launch "$udid" "$BUNDLE_ID" -demo > /dev/null; }
code=0
if [[ -z "$seconds" ]] && $scenario; then
  wait $test_pid || code=$?
else
  sleep "${seconds:-8}"
fi
kill -INT $rec_pid
wait $rec_pid 2>/dev/null || true
if [[ -z "${FULL_RES:-}" ]]; then
  avconvert -s "$out" -o "$out.small.mp4" -p Preset960x540 --replace > /dev/null 2>&1 && mv "$out.small.mp4" "$out"
fi

if $scenario; then
  [[ -n "$seconds" ]] && { wait $test_pid || code=$?; }
  grep -E "Test Case .*(passed|failed)|error:" "$log" | sed 's/^/  /' || true
fi
$realhub && { grep -ao "HOMEDT_STEP .*" "$log" | sed 's/^/  /'; garage_closed; sim_location "$udid" near; }
grep -q "skipped" <(grep -E "Test Case .*$test_name" "$log") && code=1
echo "recorded $out, test exit $code"
exit $code
