#!/bin/zsh
# The touch abort repro on a connected iPhone (unlocked, Developer Mode on): builds Debug with your team, runs
# HomeDTUITests/TouchStormTests (fast taps, drags, pinches, twists and long presses over the model, pins, sheet,
# tab bar and garage slide, while the app switches tabs, detents, cards, Settings and banners and reloads the twin),
# then copies the app's touch probe log and any new HomeDT crash reports off the phone.
# Writes shots/device/touch-storm-<label>.log.
#
#   DEVELOPMENT_TEAM=<team id> ./scripts/touch-storm.sh [label] [rounds]
#   ARGS="..."      the app's side: default "-touchStorm"; "" for gestures only; add "-stormNoReload"
#   PER_LAUNCH=10   rounds per app launch; GESTURES=24 gestures per round
#   KEEP_GOING=1    crash hunting: don't stop on hazards, run until the app dies
#   DEVICE=<udid>   pick the phone; SKIP_BUILD=1 reuses build/device-debug
set -euo pipefail
cd "${0:A:h}/.."
label=${1:-storm}
rounds=${2:-200}
DERIVED=build/device-debug
out=shots/device
mkdir -p "$out" build
log=build/touch-storm-$label.xcodebuild.log

udid=${DEVICE:-$(xcrun devicectl list devices --json-output /dev/stdout 2>/dev/null | python3 -c '
import json,sys
raw=sys.stdin.read(); d=json.loads(raw[raw.index("{"):])
for dev in d["result"]["devices"]:
    hw=dev.get("hardwareProperties",{}); cp=dev.get("connectionProperties",{})
    if hw.get("platform")=="iOS" and hw.get("reality")=="physical" and cp.get("tunnelState")=="connected":
        print(hw["udid"]); break')}
[[ -n "$udid" ]] || { echo "no connected iPhone (plug it in, unlock it)"; exit 1; }

if [[ -z "${SKIP_BUILD:-}" ]]; then
  : ${DEVELOPMENT_TEAM:?set DEVELOPMENT_TEAM to your team ID}
  echo "building Debug for the phone..."
  xcodegen -q
  xcodebuild build-for-testing -project HomeDT.xcodeproj -scheme HomeDT -configuration Debug -destination "id=$udid" \
    -derivedDataPath "$DERIVED" DEVELOPMENT_TEAM="$DEVELOPMENT_TEAM" \
    -allowProvisioningUpdates -allowProvisioningDeviceRegistration > build/touch-storm-$label.build.log 2>&1 \
    || { grep -E "error:" build/touch-storm-$label.build.log | head; exit 1; }
fi
xctestrun=$(ls "$DERIVED"/Build/Products/*.xctestrun | head -1)

crashes() { xcrun devicectl device info files --device "$udid" --domain-type systemCrashLogs 2>/dev/null | grep -o 'HomeDT-[0-9-]*\.ips' | sort -u; }
before=$(crashes)
start=$(date +%s)
echo "running $rounds storm rounds on the phone (args: ${ARGS--touchStorm})..."
set +e
TEST_RUNNER_HOMEDT_STORM_ROUNDS=$rounds TEST_RUNNER_HOMEDT_STORM_PER_LAUNCH=${PER_LAUNCH:-10} \
TEST_RUNNER_HOMEDT_STORM_GESTURES=${GESTURES:-24} TEST_RUNNER_HOMEDT_STORM_KEEP_GOING=${KEEP_GOING:-} TEST_RUNNER_HOMEDT_STORM_ARGS="${ARGS--touchStorm}" \
  xcodebuild test-without-building -xctestrun "$xctestrun" -destination "id=$udid" \
  -only-testing:HomeDTUITests/TouchStormTests/testTouchStorm > "$log" 2>&1
code=$?
set -e
mins=$(( ($(date +%s) - start) / 60 ))

xcrun devicectl device copy from --device "$udid" --domain-type appDataContainer --domain-identifier com.aayushkumar.homedt \
  --source Documents/touch-probe.log --destination build/touch-probe-$label.log > /dev/null 2>&1 || true
new=$(comm -13 <(echo "$before") <(crashes) || true)
for f in ${(f)new}; do
  xcrun devicectl device copy from --device "$udid" --domain-type systemCrashLogs --source "$f" --destination "build/$f" > /dev/null 2>&1 || true
done

{
  echo "touch-storm  $label  $(date -u +%Y-%m-%dT%H:%M:%SZ)  ${mins} min  app args: ${ARGS--touchStorm}"
  echo "rounds clean (alive, no risky hazard): $(grep -c 'HOMEDT_STORM_ROUND .* alive=true risky=0 ' "$log" || true) of $rounds"
  echo "last round: $(grep -o 'HOMEDT_STORM_ROUND [0-9]* alive=[a-z]* risky=[-0-9]* hazards=[-0-9]*' "$log" | tail -1)"
  echo "test: $(grep -Eo "Test Case .*(passed|failed).*" "$log" | tail -1)"
  grep -E "error: -\[" "$log" | sed 's/^.*error: /  error: /' | cut -c1-400 | head -5
  echo "new HomeDT crash reports: ${new:-none}"
  echo "hazards (recognizers removed while holding a touch):"
  grep -E "^hazard|^uncaught" build/touch-probe-$label.log 2>/dev/null | sed 's/^/  /' | cut -c1-260 | head -20 || true
} | tee "$out/touch-storm-$label.log"
exit $code
