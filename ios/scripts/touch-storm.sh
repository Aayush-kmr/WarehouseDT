#!/bin/zsh
# The touch abort repro: runs HomeDTUITests/TouchStormTests (fast taps, drags, pinches, twists and long presses over
# the model, pins, sheet, tab bar and garage slide, while the app switches tabs, detents, cards, Settings and banners
# and reloads the twin), then collects the app's touch probe log and any new HomeDT crash reports.
# Writes shots/device/touch-storm-<label>.log (phone) or shots/touch-storm-<label>.log (SIM=1).
#
#   SIM=1 ./scripts/touch-storm.sh [label] [rounds]                        # the "iPhone 17 Pro" simulator
#   DEVELOPMENT_TEAM=<team id> ./scripts/touch-storm.sh [label] [rounds]   # a connected iPhone (unlocked, Developer Mode)
#   ARGS="..."      the app's side: default "-touchStorm"; "" for gestures only; add "-stormNoReload"
#   PER_LAUNCH=10   rounds per app launch; GESTURES=24 gestures per round
#   KEEP_GOING=1    crash hunting: don't stop on hazards, run until the app dies
#   DEVICE=<udid>   pick the phone; SKIP_BUILD=1 reuses the last build
set -euo pipefail
cd "${0:A:h}/.."
label=${1:-storm}
rounds=${2:-200}
mkdir -p build

if [[ -n "${SIM:-}" ]]; then
  source "${0:A:h}/sim.sh"
  ensure_project
  udid=$(sim_udid)
  sim_prepare "$udid"
  DERIVED=build/DerivedData
  out=shots
  dest="id=$udid"
  if [[ -z "${SKIP_BUILD:-}" ]]; then
    echo "building Debug for the simulator..."
    xcodebuild build-for-testing -project HomeDT.xcodeproj -scheme HomeDT -destination "$dest" \
      -derivedDataPath "$DERIVED" > build/touch-storm-$label.build.log 2>&1 \
      || { grep -E "error:" build/touch-storm-$label.build.log | head; exit 1; }
  fi
  reports=~/Library/Logs/DiagnosticReports
  crashes() { ls "$reports" 2>/dev/null | grep -E '^HomeDT.*\.ips$' | sort -u || true; }
else
  DERIVED=build/device-debug
  out=shots/device
  udid=${DEVICE:-$(xcrun devicectl list devices --json-output /dev/stdout 2>/dev/null | python3 -c '
import json,sys
raw=sys.stdin.read(); d=json.loads(raw[raw.index("{"):])
for dev in d["result"]["devices"]:
    hw=dev.get("hardwareProperties",{}); cp=dev.get("connectionProperties",{})
    if hw.get("platform")=="iOS" and hw.get("reality")=="physical" and cp.get("tunnelState")=="connected":
        print(hw["udid"]); break')}
  [[ -n "$udid" ]] || { echo "no connected iPhone (plug it in, unlock it)"; exit 1; }
  dest="id=$udid"
  if [[ -z "${SKIP_BUILD:-}" ]]; then
    : ${DEVELOPMENT_TEAM:?set DEVELOPMENT_TEAM to your team ID}
    echo "building Debug for the phone..."
    xcodegen -q
    xcodebuild build-for-testing -project HomeDT.xcodeproj -scheme HomeDT -configuration Debug -destination "$dest" \
      -derivedDataPath "$DERIVED" DEVELOPMENT_TEAM="$DEVELOPMENT_TEAM" \
      -allowProvisioningUpdates -allowProvisioningDeviceRegistration > build/touch-storm-$label.build.log 2>&1 \
      || { grep -E "error:" build/touch-storm-$label.build.log | head; exit 1; }
  fi
  crashes() { xcrun devicectl device info files --device "$udid" --domain-type systemCrashLogs 2>/dev/null | grep -o 'HomeDT-[0-9-]*\.ips' | sort -u; }
fi
mkdir -p "$out"
log=build/touch-storm-$label.xcodebuild.log
xctestrun=$(ls -t "$DERIVED"/Build/Products/*.xctestrun | head -1)

before=$(crashes)
start=$(date +%s)
echo "running $rounds storm rounds (args: ${ARGS--touchStorm})..."
set +e
TEST_RUNNER_HOMEDT_STORM_ROUNDS=$rounds TEST_RUNNER_HOMEDT_STORM_PER_LAUNCH=${PER_LAUNCH:-10} \
TEST_RUNNER_HOMEDT_STORM_GESTURES=${GESTURES:-24} TEST_RUNNER_HOMEDT_STORM_KEEP_GOING=${KEEP_GOING:-} TEST_RUNNER_HOMEDT_STORM_ARGS="${ARGS--touchStorm}" \
  xcodebuild test-without-building -xctestrun "$xctestrun" -destination "$dest" \
  -only-testing:HomeDTUITests/TouchStormTests/testTouchStorm > "$log" 2>&1
code=$?
set -e
mins=$(( ($(date +%s) - start) / 60 ))

probe=build/touch-probe-$label.log
if [[ -n "${SIM:-}" ]]; then
  data=$(xcrun simctl get_app_container "$udid" "$BUNDLE_ID" data 2>/dev/null || true)
  [[ -n "$data" && -f "$data/Documents/touch-probe.log" ]] && cp "$data/Documents/touch-probe.log" "$probe" || true
  new=$(comm -13 <(echo "$before") <(crashes) || true)
else
  xcrun devicectl device copy from --device "$udid" --domain-type appDataContainer --domain-identifier com.aayushkumar.homedt \
    --source Documents/touch-probe.log --destination "$probe" > /dev/null 2>&1 || true
  new=$(comm -13 <(echo "$before") <(crashes) || true)
  for f in ${(f)new}; do
    xcrun devicectl device copy from --device "$udid" --domain-type systemCrashLogs --source "$f" --destination "build/$f" > /dev/null 2>&1 || true
  done
fi

{
  echo "touch-storm  $label  $(date -u +%Y-%m-%dT%H:%M:%SZ)  ${mins} min  ${SIM:+simulator }app args: ${ARGS--touchStorm}"
  echo "rounds clean (alive, no risky hazard): $(grep -c 'HOMEDT_STORM_ROUND .* alive=true risky=0 ' "$log" || true) of $rounds"
  echo "last round: $(grep -o 'HOMEDT_STORM_ROUND [0-9]* alive=[a-z]* risky=[-0-9]* hazards=[-0-9]* twin=[-0-9]*' "$log" | tail -1)"
  echo "test: $(grep -Eo "Test Case .*(passed|failed).*" "$log" | tail -1)"
  grep -E "error: -\[" "$log" | sed 's/^.*error: /  error: /' | cut -c1-400 | head -5 || true
  echo "new HomeDT crash reports: ${new:-none}"
  echo "twin hosting moves: $(grep -c '^twin hosted' "$probe" 2>/dev/null || echo 0), twin recognizers that left the window: $(grep -c '^twin recognizer left' "$probe" 2>/dev/null || echo 0)"
  echo "hazards (recognizers removed while holding a touch):"
  grep -E "^hazard|^uncaught" "$probe" 2>/dev/null | sed 's/^/  /' | cut -c1-260 | head -20 || true
} | tee "$out/touch-storm-$label.log"
exit $code
