#!/bin/bash
# No args: deterministic macOS test. Pass an already booted simulator UDID for the OS probe.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
installed=false
cleanup() {
  if $installed; then xcrun simctl uninstall "$udid" "$id"; fi
  python3 -c 'import shutil,sys; shutil.rmtree(sys.argv[1])' "$tmp"
}
trap cleanup EXIT
if [[ $# == 0 ]]; then
  swiftc -warnings-as-errors Sources/DeferredProcessing.swift Tests/DeferredCheck.swift -o "$tmp/check"
  "$tmp/check"
  exit
fi

udid=$1
id=net.yonder.test.deferred-probe
app="$tmp/DeferredProbe.app"
mkdir "$app"
sdk=$(xcrun --sdk iphonesimulator --show-sdk-path)
version=$(xcrun --sdk iphonesimulator --show-sdk-version)
compile() {
  xcrun --sdk iphonesimulator swiftc -warnings-as-errors -sdk "$sdk" -target arm64-apple-ios13.0-simulator "$@"
}
compile -parse-as-library -emit-module -emit-object -module-name YonderBackgroundTasks \
  -emit-module-path "$tmp/YonderBackgroundTasks.swiftmodule" Sources/DeferredProcessing.swift -o "$tmp/work.o"
compile -parse-as-library -I "$tmp" Tests/DeferredProbe.swift "$tmp/work.o" -o "$app/DeferredProbe"
cat >"$app/Info.plist" <<EOF
{
  "CFBundleIdentifier":"$id", "CFBundleExecutable":"DeferredProbe", "CFBundleName":"DeferredProbe",
  "CFBundlePackageType":"APPL", "CFBundleVersion":"1", "CFBundleShortVersionString":"1.0",
  "CFBundleSupportedPlatforms":["iPhoneSimulator"], "MinimumOSVersion":"13.0",
  "DTPlatformName":"iphonesimulator", "DTSDKName":"iphonesimulator$version", "UIDeviceFamily":[1,2],
  "UIBackgroundModes":["processing"], "BGTaskSchedulerPermittedIdentifiers":["net.yonder.local-analysis"],
  "UILaunchScreen":{}, "UIApplicationSceneManifest":{
    "UIApplicationSupportsMultipleScenes":false,
    "UISceneConfigurations":{"UIWindowSceneSessionRoleApplication":[
      {"UISceneConfigurationName":"Default", "UISceneDelegateClassName":"DeferredScene"}
    ]}
  }
}
EOF
plutil -convert binary1 "$app/Info.plist"
codesign -s - "$app"
if [[ "$udid" == build-only ]]; then exit; fi
if xcrun simctl get_app_container "$udid" "$id" app >/dev/null 2>&1; then
  echo "Probe already installed, refusing to replace it"; exit 1
fi
xcrun simctl install "$udid" "$app"
installed=true
result="$(xcrun simctl get_app_container "$udid" "$id" data)/Documents/result"
xcrun simctl launch "$udid" "$id"
for n in {1..80}; do
  if grep -Eq '^(PASS|FAIL|UNAVAILABLE)' "$result" 2>/dev/null; then break; fi
  sleep .5
done
cat "$result"
if grep -q '^UNAVAILABLE' "$result"; then exit 77; fi
grep -q '^PASS' "$result"
