#!/bin/zsh
# Shared helpers for the iOS scripts. Source it: `source "${0:A:h}/sim.sh"`.
# Picks (or creates) an "iPhone 17 Pro" simulator on the newest installed iOS 26+ runtime.
set -euo pipefail

IOS_DIR="${0:A:h:h}"
DERIVED="${DERIVED_DATA:-$IOS_DIR/build/DerivedData}"
SIM_NAME="${SIM_DEVICE:-iPhone 17 Pro}"
BUNDLE_ID="com.aayushkumar.homedt"

sim_udid() { # sim_udid [device name], default $SIM_NAME ("iPhone 17 Pro")
  local name=${1:-$SIM_NAME} runtime udid devtype
  devtype="com.apple.CoreSimulator.SimDeviceType.${name// /-}"
  # The newest iOS 26+ runtime that runs this device type (a device-specific runtime may list none).
  runtime=$(xcrun simctl list runtimes -j | jq -r --arg dt "$devtype" '
    [.runtimes[] | select(.platform == "iOS" and .isAvailable and (.version | split(".")[0] | tonumber) >= 26)
      | select([.supportedDeviceTypes[]?.identifier] | index($dt))]
    | sort_by(.version | split(".") | map(tonumber)) | last | .identifier // empty')
  if [[ -z "$runtime" ]]; then
    echo "error: no iOS 26+ simulator runtime for $name. Install one: xcodebuild -downloadPlatform iOS" >&2
    return 1
  fi
  udid=$(xcrun simctl list devices -j | jq -r --arg rt "$runtime" --arg name "$name" '
    .devices[$rt][]? | select(.name == $name and .isAvailable) | .udid' | head -1)
  if [[ -z "$udid" ]]; then
    udid=$(xcrun simctl create "$name" "$devtype" "$runtime")
  fi
  echo "$udid"
}

# Boots the simulator and pins everything that changes pixels: 9:41, full battery, dark mode, default text size.
sim_prepare() {
  local udid=$1
  xcrun simctl bootstatus "$udid" -b >/dev/null
  xcrun simctl status_bar "$udid" override --time "9:41" --dataNetwork wifi --wifiMode active --wifiBars 3 \
    --cellularMode active --cellularBars 4 --operatorName "" --batteryState charged --batteryLevel 100
  xcrun simctl ui "$udid" appearance dark
  xcrun simctl ui "$udid" content_size large
}

# Makes sure the twin is bundled and the xcodeproj is current.
ensure_project() {
  if [[ ! -f "$IOS_DIR/HomeDT/Resources/twin/index.html" ]]; then
    (cd "$IOS_DIR/../twin" && npm install --no-audit --no-fund && npm run build:ios)
    touch "$IOS_DIR/HomeDT/Resources/twin/.gitkeep"
  fi
  (cd "$IOS_DIR" && xcodegen -q)
}

# --- Dev hub helpers (realhub.sh, record.sh garage-*). The HA token comes from the Keychain and is never printed.
HUB=${HUB:-http://localhost:8123}
HUB_CHECKS="$IOS_DIR/build/hub-checks.txt"
ha_token() { [[ -n "${HA_TOKEN:-}" ]] || HA_TOKEN=$(security find-generic-password -s "${HA_TOKEN_SERVICE:-homedt-ha-token}" -w); }
ha_get() { # ha_get <path>; token via stdin so it never shows in ps
  ha_token; printf 'Authorization: Bearer %s' "$HA_TOKEN" | curl -s --max-time 10 -H @- "$HUB$1"
}
ha_post() { # ha_post <path> <json> -> HTTP status
  ha_token; printf 'Authorization: Bearer %s' "$HA_TOKEN" | curl -s -o /dev/null -w "%{http_code}" --max-time 10 \
    -H @- -H "Content-Type: application/json" -X POST "$HUB$1" -d "$2"
}
garage_state() { ha_get /api/states/cover.garage_door | jq -r .state; }
# Closes the dev hub's door if a run left it open.
garage_closed() {
  [[ $(garage_state) == closed ]] && return
  echo "  garage is $(garage_state): closing it (HTTP $(ha_post /api/services/cover/close_cover '{"entity_id":"cover.garage_door"}'))"
  for _ in {1..60}; do [[ $(garage_state) == closed ]] && break; sleep 2; done
}
# Simulator location: near = zone.warehouse's center, away = 3 km north of it. Coordinates are never printed.
sim_location() { # sim_location <udid> near|away
  local zone lat lon
  zone=$(ha_get /api/states/zone.warehouse)
  lat=$(jq -r .attributes.latitude <<<"$zone"); lon=$(jq -r .attributes.longitude <<<"$zone")
  [[ $2 == away ]] && lat=$(python3 -c "print($lat + 0.027)")
  xcrun simctl location "$1" set "$lat,$lon"
}
check() { # check <PASS|FAIL> <text>
  echo "$1  $2" | tee -a "$HUB_CHECKS"
}
# Acts on the "HOMEDT_STEP <n> <step> <arg>" lines a UI test prints, until the test process exits:
#   face-id <why>             the simulator's matching face (offered for about 4 s)
#   location near|away        moves the simulator
#   timer active|idle         checks the hub's timer.homedt_garage_auto_close
#   external-toggle <entity>  toggles it through the HA REST API
#   people <args>             hub/dev/people.sh <args> (in/out, ghost, activity, ps5, reset)
#   state <entity> <value>    checks an entity's state on the hub
run_steps() { # run_steps <udid> <log> <pid>
  local udid=$1 log=$2 pid=$3 handled="" n step arg state
  while kill -0 "$pid" 2>/dev/null; do
    while read -r _ n step arg; do
      [[ "$handled" == *"|$n|"* ]] && continue
      handled+="|$n|"
      case $step in
        face-id)
          # The Face ID sheet can take 2 s to come up the first time (its service starts cold): offer the face
          # a few times. A match with no prompt up does nothing.
          ( for d in 0.6 0.9 1.2 1.5; do sleep $d; xcrun simctl spawn "$udid" notifyutil -p com.apple.BiometricKit_Sim.pearl.match; done ) &
          echo "  face id ($arg): matching face" ;;
        location)
          sim_location "$udid" "$arg"
          echo "  location: $arg" ;;
        timer)
          state=$(ha_get /api/states/timer.homedt_garage_auto_close | jq -r .state)
          if [[ $state == "$arg" ]]; then check PASS "hub timer.homedt_garage_auto_close is $state"
          else check FAIL "hub timer.homedt_garage_auto_close is $state, expected $arg"; fi ;;
        people)
          # hub/dev/people.sh (hub-people); PEOPLE_SH points at it before hub/people is merged.
          ha_token
          if HA_TOKEN=$HA_TOKEN "${PEOPLE_SH:-$IOS_DIR/../hub/dev/people.sh}" ${=arg} > /dev/null 2>&1; then echo "  people $arg"
          else check FAIL "people.sh $arg"; fi ;;
        state)
          state=$(ha_get "/api/states/${arg%% *}" | jq -r .state)
          if [[ $state == "${arg#* }" ]]; then check PASS "hub ${arg%% *} is $state"
          else check FAIL "hub ${arg%% *} is $state, expected ${arg#* }"; fi ;;
        external-toggle)
          echo "  external toggle $arg: HTTP $(ha_post "/api/services/${arg%%.*}/toggle" "{\"entity_id\":\"$arg\"}")" ;;
      esac
    done < <(grep -ao "HOMEDT_STEP .*" "$log" 2>/dev/null)
    sleep 0.3
  done
}
# Face ID enrolled and Always location granted, so opening never falls back to the passcode or a prompt.
sim_safety_ready() {
  xcrun simctl spawn "$1" notifyutil -s com.apple.BiometricKit.enrollmentChanged 1
  xcrun simctl spawn "$1" notifyutil -p com.apple.BiometricKit.enrollmentChanged
  xcrun simctl privacy "$1" grant location-always "$BUNDLE_ID" 2>/dev/null || true
}
