#!/bin/zsh
# Step 7: runs HomeDTUITests/RealHubTests against the dev hub. Sign in on the simulator first
# (two-factor needs a person). Does the outside half of two checks when the test asks:
#   external-toggle <entity>  toggles it through the HA REST API (proves live updates reach the app)
#   face-id match             sends the simulator's "matching face" event
# The HA token is read from Keychain (service $HA_TOKEN_SERVICE, default homedt-ha-token) and never printed.
#   ./scripts/realhub.sh
source "${0:A:h}/sim.sh"
cd "$IOS_DIR"
ensure_project
udid=$(sim_udid)
sim_prepare "$udid"
# Enroll Face ID, or opening the garage falls back to the passcode prompt and the "matching face" event does nothing.
xcrun simctl spawn "$udid" notifyutil -s com.apple.BiometricKit.enrollmentChanged 1
xcrun simctl spawn "$udid" notifyutil -p com.apple.BiometricKit.enrollmentChanged
HUB=${HUB:-http://localhost:8123}
HA_TOKEN=$(security find-generic-password -s "${HA_TOKEN_SERVICE:-homedt-ha-token}" -w)

ha_post() { # ha_post <path> <json>, token via stdin so it never shows in ps
  printf 'Authorization: Bearer %s' "$HA_TOKEN" | curl -s -o /dev/null -w "%{http_code}" --max-time 10 \
    -H @- -H "Content-Type: application/json" -X POST "$HUB$1" -d "$2"
}

# The garage check starts from closed: close the dev hub's simulated door if an earlier run left it open.
garage_state() {
  printf 'Authorization: Bearer %s' "$HA_TOKEN" | curl -s --max-time 10 -H @- "$HUB/api/states/cover.garage_door" | jq -r .state
}
if [[ $(garage_state) != closed ]]; then
  echo "  garage is $(garage_state): closing it first (HTTP $(ha_post /api/services/cover/close_cover '{"entity_id":"cover.garage_door"}'))"
  for _ in {1..60}; do [[ $(garage_state) == closed ]] && break; sleep 2; done
  echo "  garage is $(garage_state)"
fi

result="$IOS_DIR/build/realhub.xcresult"
log="$IOS_DIR/build/realhub.log"
rm -rf "$result" "$IOS_DIR/build/realhub-export"
xcodebuild -project HomeDT.xcodeproj -scheme HomeDT -destination "id=$udid" -derivedDataPath "$DERIVED" \
  build-for-testing > "$log" 2>&1
TEST_RUNNER_HOMEDT_REAL_HUB=1 xcodebuild -project HomeDT.xcodeproj -scheme HomeDT -destination "id=$udid" \
  -derivedDataPath "$DERIVED" -resultBundlePath "$result" \
  test-without-building -only-testing:HomeDTUITests/RealHubTests >> "$log" 2>&1 &
test_pid=$!

handled=""
while kill -0 $test_pid 2>/dev/null; do
  while read -r _ step arg rest; do
    [[ "$handled" == *"|$step $arg|"* ]] && continue
    handled+="|$step $arg|"
    case $step in
      external-toggle)
        domain=${arg%%.*}
        echo "  external toggle $arg: HTTP $(ha_post "/api/services/$domain/toggle" "{\"entity_id\":\"$arg\"}")" ;;
      face-id)
        sleep 1
        xcrun simctl spawn "$udid" notifyutil -p com.apple.BiometricKit_Sim.pearl.match
        echo "  face id: sent matching face" ;;
    esac
  done < <(grep -ao "HOMEDT_STEP .*" "$log" 2>/dev/null)
  sleep 0.5
done
code=0; wait $test_pid || code=$?
grep -E "Test Case .*(passed|failed|skipped)|error:|XCTAssert" "$log" | grep -v "^ *export" | sed 's/^/  /'

xcrun xcresulttool export attachments --path "$result" --output-path "$IOS_DIR/build/realhub-export" >/dev/null 2>&1 || true
if [[ -f "$IOS_DIR/build/realhub-export/manifest.json" ]]; then
  while IFS=$'\t' read -r file name; do
    [[ $name =~ '^[a-z0-9-]+$' ]] || continue # skip Xcode's own failure attachments
    cp "$IOS_DIR/build/realhub-export/$file" "shots/$name.png" && echo "  shots/$name.png"
  done < <(jq -r '.[].attachments[] | [.exportedFileName, (.suggestedHumanReadableName | sub("_[0-9]+_[0-9A-F-]+\\.png$"; ""))] | @tsv' "$IOS_DIR/build/realhub-export/manifest.json")
fi
echo "realhub test exit $code"
exit $code
