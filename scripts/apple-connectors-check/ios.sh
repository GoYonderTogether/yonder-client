#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
simulator=${1:?Pass the UUID of a disposable test simulator named YonderAppleConnectorTest}
bundle=dev.yonder.apple-connectors-fixture
action_sources=()
if [[ ${2:-} == actions ]]; then
    bundle=dev.yonder.apple-actions-fixture
    action_sources=(-DYONDER_APPLE_ACTION_FIXTURE -framework EventKit AppleActionsCheck.mm
        ../../apps/desktop/apple/Apple{ContactWrites,Reminders}.mm)
elif [[ ${2:-} == music ]]; then
    bundle=dev.yonder.apple-music-fixture
    action_sources=(-DYONDER_APPLE_MUSIC_FIXTURE -framework MediaPlayer ../../apps/desktop/apple/AppleMusicIOS.mm)
fi
xcrun simctl list devices --json | jq -e --arg id "$simulator"     '[.devices[][] | select(.udid == $id and .name == "YonderAppleConnectorTest")] | length == 1' >/dev/null
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
app="$scratch/AppleConnectorsFixture.app"
mkdir "$app"
cat > "$app/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>$bundle</string>
<key>CFBundleExecutable</key><string>AppleConnectorsFixture</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleName</key><string>Yonder Apple Connectors Fixture</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>LSRequiresIPhoneOS</key><true/>
<key>UIApplicationSceneManifest</key><dict>
<key>UISceneConfigurations</key><dict><key>UIWindowSceneSessionRoleApplication</key><array><dict>
<key>UISceneConfigurationName</key><string>Acceptance</string>
<key>UISceneDelegateClassName</key><string>FixtureSceneDelegate</string>
</dict></array></dict></dict>
<key>NSPhotoLibraryUsageDescription</key><string>Read local fixture imagery in the test simulator.</string>
<key>NSPhotoLibraryAddUsageDescription</key><string>Add local fixture imagery in the test simulator.</string>
<key>NSRemindersUsageDescription</key><string>Verify reminder fixtures in this simulator.</string>
<key>NSRemindersFullAccessUsageDescription</key><string>Verify reminder fixtures in this simulator.</string>
<key>NSAppleMusicUsageDescription</key><string>Verify player status in this simulator.</string>
<key>NSContactsUsageDescription</key><string>Verify local fixture access in a disposable simulator.</string>
</dict></plist>
PLIST
sdk=$(xcrun --sdk iphonesimulator --show-sdk-path)
xcrun --sdk iphonesimulator clang++ -isysroot "$sdk" -target "$(uname -m)-apple-ios18.0-simulator" \
    -std=c++17 -fobjc-arc -framework Contacts -framework UIKit -framework Photos \
    -framework Vision -framework ImageIO -framework UniformTypeIdentifiers \
    AppleConnectorsCheck.mm ../../apps/desktop/apple/Apple{Contacts,Photos}.mm ${action_sources[@]+"${action_sources[@]}"} -o "$app/AppleConnectorsFixture"
codesign --force --sign - "$app"
xcrun simctl bootstatus "$simulator" -b
xcrun simctl install "$simulator" "$app"
xcrun simctl privacy "$simulator" grant contacts "$bundle"
xcrun simctl privacy "$simulator" grant photos "$bundle"
if [[ ${2:-} == actions ]]; then xcrun simctl privacy "$simulator" grant reminders "$bundle"; fi
if [[ ${2:-} == music ]]; then xcrun simctl privacy "$simulator" grant media-library "$bundle"; fi
data=$(xcrun simctl get_app_container "$simulator" "$bundle" data)
rm -f "$data/Documents/acceptance.json" "$data/Documents/vision-fixture.jpg"
xcrun simctl launch --terminate-running-process "$simulator" "$bundle"
for _ in {1..60}; do
    [[ -f "$data/Documents/acceptance.json" ]] && break
    sleep 1
done
if [[ ${2:-} == actions ]]; then
    jq . "$data/Documents/acceptance.json"
    jq -e '.contacts.denied == 9 and .contacts.preview == true and .contacts.update == 0
        and .contacts.stale == 8 and .contacts.label == 0 and .contacts.labelMatches == true
        and .contacts.cleaned == true and .reminders.denied == 9 and .reminders.due == true and .reminders.update == 0
        and .reminders.completed == true and .reminders.cleaned == true' "$data/Documents/acceptance.json"
    exit
fi
if [[ ${2:-} == music ]]; then
    jq . "$data/Documents/acceptance.json"
    jq -e '.permission == 1 and .read == 3' "$data/Documents/acceptance.json"
    exit
fi
jq -e '.permission == 1 and .page.status == 0 and .detail.status == 0
    and .page.value.kind == "apple_contacts_list"
    and (.page.value.contacts | length) == 1
    and .detail.value.contact.organization == "Test Orchard"
    and .detail.value.contact.phones == ["+15550101010"]
    and .detail.value.contact.emails == ["orchard@example.test"] and .cleanedUp == true
    and .ocr.status == 0 and (.ocr.value.text | contains("ORCHARD 714"))
    and .ocr.value.source == "local" and .photo.status == 0 and .photo.mimeType == "image/jpeg"
    and .photo.saved == true and .photo.decodedWidth > 0 and .photo.decodedHeight > 0' "$data/Documents/acceptance.json"
printf "%s\n" "$data/Documents/vision-fixture.jpg"
