#!/bin/zsh
# Runs the screenshot UI tests on the iPhone 17 Pro simulator (iOS 26+) in demo mode and exports
# each named screenshot to ios/shots/<name>.png. Status bar, appearance and text size are pinned.
#   ./scripts/shots.sh            every screen
#   ./scripts/shots.sh testLogin  one ScreenshotTests method (or several: testPeople,testSettings)
#   SIM_DEVICE="iPhone 15 Pro" ./scripts/shots.sh testPeople   another size -> ios/shots/sizes/<device>/<name>.png
source "${0:A:h}/sim.sh"
cd "$IOS_DIR"
ensure_project
udid=$(sim_udid)
sim_prepare "$udid"

result="$IOS_DIR/build/shots.xcresult"
export_dir="$IOS_DIR/build/shots-export"
rm -rf "$result" "$export_dir"

only=(-only-testing:HomeDTUITests/ScreenshotTests)
if [[ -n "${1:-}" ]]; then only=(${(s:,:)1}); only=(${only/#/-only-testing:HomeDTUITests/ScreenshotTests/}); fi
set +e
xcodebuild -project HomeDT.xcodeproj -scheme HomeDT -destination "id=$udid" -derivedDataPath "$DERIVED" \
  -resultBundlePath "$result" test "${only[@]}" > "$IOS_DIR/build/shots.log" 2>&1
code=$?
set -e
grep -E "Test Case .*(passed|failed)|error:" "$IOS_DIR/build/shots.log" | sed 's/^/  /' || true

xcrun xcresulttool export attachments --path "$result" --output-path "$export_dir" >/dev/null
dest=shots
[[ -n "${SIM_DEVICE:-}" ]] && dest="shots/sizes/${${SIM_DEVICE// /-}:l}"
mkdir -p "$dest"
count=0
# The manifest maps exported files to the attachment names given in the tests.
while IFS=$'\t' read -r file name; do
  [[ $name =~ '^[a-z0-9-]+$' ]] || continue # skip Xcode's own failure attachments
  cp "$export_dir/$file" "$dest/$name.png"
  echo "  $dest/$name.png"
  count=$((count + 1))
done < <(jq -r '.[].attachments[] | [.exportedFileName, (.suggestedHumanReadableName | sub("_[0-9]+_[0-9A-F-]+\\.png$"; ""))] | @tsv' "$export_dir/manifest.json")

echo "$count screenshots, xcodebuild exit $code"
exit $code
