#!/bin/zsh
# Runs HomeDTUITests/RealHubTests against the dev hub (hub-safety's scripts on it). Sign in on the simulator first
# (two-factor needs a person). The test prints step markers and this script does the outside half (sim.sh run_steps):
# Face ID, the simulator's location inside or outside zone.warehouse, and the hub's auto-close timer.
# Then it checks the hub's own record of the refusal. Writes shots/realhub.log.
#   ./scripts/realhub.sh
#   ONLY=people ./scripts/realhub.sh   just the people pass (hub-people's people.sh; PEOPLE_SH=<path> before it is merged)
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
  test-without-building -only-testing:HomeDTUITests/RealHubTests${ONLY:+/testPeopleAgainstDevHub} >> "$log" 2>&1 &
test_pid=$!
run_steps "$udid" "$log" $test_pid | tee -a "$summary"
code=0; wait $test_pid || code=$?

{ grep -ao "HOMEDT_PEOPLE .*" "$log" || true; } | sed 's/HOMEDT_PEOPLE /  people: /' | tee -a "$summary"
if [[ -n "${ONLY:-}" ]]; then
  cat "$HUB_CHECKS" >> "$summary"; grep -q "^FAIL" "$HUB_CHECKS" && code=1
  { grep -E "Test Case .*(passed|failed|skipped)|error:" "$log" || true; } | grep -v "^ *export" | sed 's/^/  /' | tee -a "$summary"
  summary_only=1
fi
# The hub's own record (its logbook, as homedt-test): remote open, keep open, and the outside refusal with its reason.
[[ -n "${summary_only:-}" ]] || {
book=$(ha_get "/api/logbook/${start}Z" | jq -r '.[] | select(.name == "Garage") | .message // empty')
for want in "opened remotely by homedt-test" "kept open by homedt-test" "open refused for homedt-test (outside_zone)"; do
  if grep -qF "$want" <<<"$book"; then echo "PASS  hub logbook: $want" | tee -a "$summary"
  else echo "FAIL  hub logbook has no \"$want\" since ${start}Z" | tee -a "$summary"; code=1; fi
done
# Region events reached the hub through the app's own registration: its tracker left and came back.
trackers=$(ha_get /api/states/person.homedt_test | jq -r '.attributes.device_trackers[]' | grep -v homedt_test_phone | paste -sd, -)
moves=$(ha_get "/api/history/period/${start}Z?filter_entity_id=$trackers&minimal_response" | jq -r '.[][].state' | paste -sd' ' -)
if [[ " $moves " == *" not_home "* && " $moves " == *" Warehouse "* ]]; then
  echo "PASS  hub tracker of this phone ($trackers): left and arrived (update_location from region events)" | tee -a "$summary"
else
  echo "FAIL  hub tracker of this phone ($trackers) states: $moves" | tee -a "$summary"; code=1
fi
cat "$HUB_CHECKS" >> "$summary"
grep -q "^FAIL" "$HUB_CHECKS" && code=1

{
  grep -ao "HOMEDT_TIMING .*" "$log" | sed 's/HOMEDT_TIMING /  timing: /'
  grep -E "Test Case .*(passed|failed|skipped)|error:" "$log" | grep -v "^ *export" | sed 's/^/  /'
} | tee -a "$summary"
}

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
