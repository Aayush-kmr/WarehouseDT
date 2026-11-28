#!/bin/zsh
# Clean build of the app and test targets for the iPhone 17 Pro simulator.
# Writes the summary (errors, warnings, settings) to ios/shots/build.log.
#   ./scripts/build.sh
source "${0:A:h}/sim.sh"
cd "$IOS_DIR"
ensure_project
udid=$(sim_udid)
result="$IOS_DIR/build/build.xcresult"
rm -rf "$result"
mkdir -p shots

set +e
xcodebuild -project HomeDT.xcodeproj -scheme HomeDT -destination "id=$udid" -derivedDataPath "$DERIVED" \
  -resultBundlePath "$result" clean build-for-testing > "$IOS_DIR/build/build-full.log" 2>&1
code=$?
set -e

summary=$(xcrun xcresulttool get build-results --path "$result")
settings=$(xcodebuild -project HomeDT.xcodeproj -target HomeDT -showBuildSettings 2>/dev/null)
setting() { echo "$settings" | awk -v k="$1" '$1 == k { print $3; exit }'; }
runtime=$(xcrun simctl list devices -j | jq -r --arg u "$udid" '.devices | to_entries[] | select(.value[].udid == $u) | .key' | sed 's/.*SimRuntime.//')

{
  echo "HomeDT build summary"
  echo "date:        $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "xcode:       $(xcodebuild -version | tr '\n' ' ')"
  echo "destination: $SIM_NAME ($runtime)"
  echo "action:      clean build-for-testing (HomeDT, HomeDTTests, HomeDTUITests)"
  echo "deployment:  iOS $(setting IPHONEOS_DEPLOYMENT_TARGET)"
  echo "swift:       $(setting SWIFT_VERSION), strict concurrency $(setting SWIFT_STRICT_CONCURRENCY)"
  echo "status:      $(echo "$summary" | jq -r .status)"
  echo "errors:      $(echo "$summary" | jq -r .errorCount)"
  echo "warnings:    $(echo "$summary" | jq -r .warningCount)"
  echo "analyzer:    $(echo "$summary" | jq -r .analyzerWarningCount)"
  echo "$summary" | jq -r '(.errors + .warnings)[] | "  \(.issueType): \(.message) \(.sourceURL // "")"'
} | tee shots/build.log

exit $code
