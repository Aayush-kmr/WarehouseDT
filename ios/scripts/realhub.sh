#!/bin/zsh
# Runs HomeDTUITests/RealHubTests against the dev hub (hub-safety's scripts on it). Sign in on the simulator first
# (two-factor needs a person). The test prints step markers and this script does the outside half (sim.sh run_steps):
# Face ID, the simulator's location inside or outside zone.warehouse, and the hub's auto-close timer.
# Then it checks the hub's own record of the refusal. Writes shots/realhub.log.
#   ./scripts/realhub.sh
source "${0:A:h}/sim.sh"
cd "$IOS_DIR"
ensure_project
udid=$(sim_udid)
sim_prepare "$udid"
sim_safety_ready "$udid"
: > "$HUB_CHECKS"
summary="$IOS_DIR/shots/realhub.log"
{
  echo "realhub.sh  $(date -u +%Y-%m-%dT%H:%M:%SZ)  hub $HUB"
  for s in zone.warehouse script.homedt_garage_open script.homedt_garage_remote_open script.homedt_garage_keep_open timer.homedt_garage_auto_close; do
    echo "  $s: $(ha_get /api/states/$s | jq -r '.state // "MISSING"')"
  done
} | tee "$summary"
garage_closed
sim_location "$udid" near
start=$(date -u +%Y-%m-%dT%H:%M:%S)

result="$IOS_DIR/build/realhub.xcresult"
log="$IOS_DIR/build/realhub.log"
rm -rf "$result" "$IOS_DIR/build/realhub-export"
xcodebuild -project HomeDT.xcodeproj -scheme HomeDT -destination "id=$udid" -derivedDataPath "$DERIVED" \
  build-for-testing > "$log" 2>&1
TEST_RUNNER_HOMEDT_REAL_HUB=1 xcodebuild -project HomeDT.xcodeproj -scheme HomeDT -destination "id=$udid" \
  -derivedDataPath "$DERIVED" -resultBundlePath "$result" \
  test-without-building -only-testing:HomeDTUITests/RealHubTests >> "$log" 2>&1 &
test_pid=$!
run_steps "$udid" "$log" $test_pid | tee -a "$summary"
code=0; wait $test_pid || code=$?

# The hub's side of the outside case: its logbook has the refusal with the reason.
book=$(ha_get "/api/logbook/${start}" | jq -r '.[] | select(.name == "Garage") | .message // empty')
if grep -q "open refused for .*(outside_zone)" <<<"$book"; then echo "PASS  hub logbook: open refused, outside_zone" | tee -a "$summary"
else echo "FAIL  hub logbook has no outside_zone refusal since $start" | tee -a "$summary"; code=1; fi
cat "$HUB_CHECKS" >> "$summary"
grep -q "^FAIL" "$HUB_CHECKS" && code=1

{
  grep -ao "HOMEDT_TIMING .*" "$log" | sed 's/HOMEDT_TIMING /  timing: /'
  grep -E "Test Case .*(passed|failed|skipped)|error:" "$log" | grep -v "^ *export" | sed 's/^/  /'
} | tee -a "$summary"

xcrun xcresulttool export attachments --path "$result" --output-path "$IOS_DIR/build/realhub-export" >/dev/null 2>&1 || true
if [[ -f "$IOS_DIR/build/realhub-export/manifest.json" ]]; then
  while IFS=$'\t' read -r file name; do
    [[ $name =~ '^[a-z0-9-]+$' ]] || continue # skip Xcode's own failure attachments
    cp "$IOS_DIR/build/realhub-export/$file" "shots/$name.png" && echo "  shots/$name.png"
  done < <(jq -r '.[].attachments[] | [.exportedFileName, (.suggestedHumanReadableName | sub("_[0-9]+_[0-9A-F-]+\\.png$"; ""))] | @tsv' "$IOS_DIR/build/realhub-export/manifest.json")
fi
garage_closed
echo "RESULT  $([[ $code -eq 0 ]] && echo PASS || echo FAIL)  (test exit $code)" | tee -a "$summary"
exit $code
