#!/bin/zsh
# Shared helpers for the iOS scripts. Source it: `source "${0:A:h}/sim.sh"`.
# Picks (or creates) an "iPhone 17 Pro" simulator on the newest installed iOS 26+ runtime.
set -euo pipefail

IOS_DIR="${0:A:h:h}"
DERIVED="$IOS_DIR/build/DerivedData"
SIM_NAME="iPhone 17 Pro"
BUNDLE_ID="com.aayushkumar.homedt"

sim_udid() {
  local runtime udid
  runtime=$(xcrun simctl list runtimes -j | jq -r '
    [.runtimes[] | select(.platform == "iOS" and .isAvailable and (.version | split(".")[0] | tonumber) >= 26)]
    | sort_by(.version | split(".") | map(tonumber)) | last | .identifier // empty')
  if [[ -z "$runtime" ]]; then
    echo "error: no iOS 26+ simulator runtime. Install one: xcodebuild -downloadPlatform iOS" >&2
    return 1
  fi
  udid=$(xcrun simctl list devices -j | jq -r --arg rt "$runtime" --arg name "$SIM_NAME" '
    .devices[$rt][]? | select(.name == $name and .isAvailable) | .udid' | head -1)
  if [[ -z "$udid" ]]; then
    udid=$(xcrun simctl create "$SIM_NAME" com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro "$runtime")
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
