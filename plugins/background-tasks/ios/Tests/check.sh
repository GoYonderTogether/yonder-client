#!/bin/bash
# macOS loopback by default, or a dedicated probe on an already booted simulator.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
if [[ $# -gt 0 ]]; then export PROBE_SIM=1; fi
python3 -u Tests/receiver.py >"$tmp/receiver" &
server=$!
installed=false
log="$tmp/probe"
cleanup() {
  local result=$?
  if [[ $result -ne 0 ]]; then
    cat "$log" "$tmp/receiver" 2>/dev/null || true
    if $installed; then
      xcrun simctl spawn "$udid" log show --last 90s --predicate 'process == "Probe" OR process == "RecordingWidget"' --style compact 2>&1 | tail -40 || true
    fi
  fi
  if $installed; then xcrun simctl uninstall "$udid" "$id" || true; fi
  kill "$server" 2>/dev/null || true
  wait "$server" 2>/dev/null || true
  rm -rf "$tmp"
}
trap cleanup EXIT
while ! test -s "$tmp/receiver"; do kill -0 "$server"; sleep .1; done
port=$(head -1 "$tmp/receiver")
sources=(Sources/{TransferPlan,TransferQueue}.swift Tests/Probe.swift Tests/ProgressCheck.swift)
if [[ $# -eq 0 ]]; then
  swiftc -warnings-as-errors "${sources[@]}" -o "$tmp/check"
  "$tmp/check" "$port"
else
  udid=$1
  id=net.yonder.test.transfer-probe
  # Build an app-extension target, with the same simulator entitlements and linker metadata
  # as the shipping widget. Merely codesigning a swiftc executable can crash ExtensionKit.
  app="${PROBE_APP:-}"
  if [[ -z "$app" ]]; then
    export PROBE_SOURCE="$PWD"
    cp Tests/Probe.yml "$tmp/project.yml"
    cp ../../../brand/assets/png/yonder-tile-ink-1024.png "$tmp/RecordingBot.png"
    (cd "$tmp" && xcodegen generate && xcodebuild -quiet -jobs 2 -project Probe.xcodeproj \
      -scheme Probe -configuration Debug -derivedDataPath "$tmp/build" \
      -destination "generic/platform=iOS Simulator" ARCHS=arm64 build)
    app="$tmp/build/Build/Products/Debug-iphonesimulator/Probe.app"
  fi
  test "$(plutil -extract CFBundleIdentifier raw "$app/Info.plist")" = "$id"
  test "$(plutil -extract DTPlatformName raw "$app/Info.plist")" = iphonesimulator
  if [[ "$udid" == build-only ]]; then exit 0; fi
  xcrun simctl install "$udid" "$app"
  installed=true
  container=$(xcrun simctl get_app_container "$udid" "$id" data)
  log="$container/Documents/result"
  rm -f "$log"
  capture_settings() {
    xcrun simctl launch "$udid" com.apple.Preferences
    sleep 4
    if [[ -n "$1" ]]; then xcrun simctl io "$udid" screenshot "$1"; fi
  }
  if [[ -n "${PROBE_SCREENSHOT:-}" ]]; then
    capture_settings "$(dirname "$PROBE_SCREENSHOT")/ios-before.png"
  fi
  xcrun simctl launch "$udid" "$id" "$port"
  wait_for() {
    local file="${2:-$log}"
    for i in {1..80}; do
      if grep -q "$1" "$file" 2>/dev/null; then return; fi
      sleep .5
    done
    echo "timeout waiting for $1"; exit 1
  }
  # No file activity should appear for a recording segment. Require the server's
  # byte check and response before reopening, as the OS can defer application callbacks.
  wait_for "live WAV started" "$tmp/receiver"
  capture_settings ""
  wait_for "background 1"
  wait_for "201 sent .*/live/segments/" "$tmp/receiver"
  if grep -qx "run" "$log"; then echo "unexpected activity during WAV upload"; exit 1; fi
  xcrun simctl launch "$udid" "$id"
  wait_for "/live/segments/1234 ok 201"
  wait_for "relay started" "$tmp/receiver"
  if [[ "${PROBE_EARLY:-0}" != 1 ]]; then sleep 3; fi
  capture_settings "${PROBE_SCREENSHOT:-}"
  wait_for "background 2"
  wait_for "201 sent /v1/attachments" "$tmp/receiver"
  xcrun simctl launch "$udid" "$id"
  wait_for "^PASS$"
  cat "$log"
  grep -q "background" "$log"
  if [[ -n "${PROBE_SCREENSHOT:-}" ]]; then
    capture_settings "$(dirname "$PROBE_SCREENSHOT")/ios-after.png"
  fi
fi
cat "$tmp/receiver"
grep -q "PUT OK" "$tmp/receiver"
grep -q "POST OK" "$tmp/receiver"
test "$(grep -c 'raw WAV verified' "$tmp/receiver")" = 2
grep -q "raw JPEG verified" "$tmp/receiver"
