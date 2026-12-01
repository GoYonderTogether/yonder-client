#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
checks="$PWD"
native="$(cd ../../apps/desktop/apple && pwd)"
simulator=${1:?Pass the UUID of a disposable test simulator named YonderAppleConnectorTest}
bundle=dev.yonder.apple-action-ui-fixture
xcrun simctl list devices --json | jq -e --arg id "$simulator"     '[.devices[][] | select(.udid == $id and .name == "YonderAppleConnectorTest")] | length == 1' >/dev/null
if [[ $# -gt 1 ]]; then
    mkdir -p "$2"
    scratch="$(cd "$2" && pwd)"
else
    scratch=$(mktemp -d)
    trap 'rm -rf "$scratch"' EXIT
fi
cat > "$scratch/project.yml" <<YAML
name: AppleActionsUI
options:
  deploymentTarget:
    iOS: "18.0"
targets:
  AppleActionsFixture:
    type: application
    platform: iOS
    sources:
      - "$checks/AppleConnectorsCheck.mm"
      - "$checks/AppleActionsCheck.mm"
      - "$native/AppleContacts.mm"
      - "$native/AppleContactWrites.mm"
      - "$native/AppleReminders.mm"
      - "$native/ApplePhotos.mm"
    info:
      path: Fixture-Info.plist
      properties:
        NSContactsUsageDescription: Read the fixture contact for this simulator test.
        NSRemindersUsageDescription: Read the fixture reminder for this simulator test.
        NSRemindersFullAccessUsageDescription: Create fixture reminders for this simulator test.
        UIApplicationSceneManifest:
          UISceneConfigurations:
            UIWindowSceneSessionRoleApplication:
              - UISceneConfigurationName: Acceptance
                UISceneDelegateClassName: FixtureSceneDelegate
    settings:
      base:
        PRODUCT_BUNDLE_IDENTIFIER: $bundle
        CLANG_ENABLE_OBJC_ARC: YES
        CLANG_CXX_LANGUAGE_STANDARD: c++17
        GCC_PREPROCESSOR_DEFINITIONS: "YONDER_APPLE_ACTION_FIXTURE=1 YONDER_APPLE_ACTION_UI_FIXTURE=1"
    dependencies:
      - sdk: UIKit.framework
      - sdk: Contacts.framework
      - sdk: EventKit.framework
      - sdk: Photos.framework
      - sdk: Vision.framework
      - sdk: ImageIO.framework
      - sdk: UniformTypeIdentifiers.framework
  AppleActionsUITests:
    type: bundle.ui-testing
    platform: iOS
    sources: ["$checks/AppleActionsUITests.swift"]
    settings:
      base:
        PRODUCT_BUNDLE_IDENTIFIER: $bundle.tests
        GENERATE_INFOPLIST_FILE: YES
        TEST_TARGET_NAME: AppleActionsFixture
        SWIFT_VERSION: "5.0"
    dependencies:
      - target: AppleActionsFixture
schemes:
  AppleActionsUI:
    build:
      targets:
        AppleActionsFixture: all
        AppleActionsUITests: [test]
    test:
      targets: [AppleActionsUITests]
YAML
xcodegen generate --spec "$scratch/project.yml"
project="$scratch/AppleActionsUI.xcodeproj"
args=(-project "$project" -scheme AppleActionsUI -destination "id=$simulator"
    -derivedDataPath "$scratch/Derived" -parallel-testing-enabled NO)
xcrun simctl bootstatus "$simulator" -b
xcodebuild "${args[@]}" build-for-testing
if [[ ${YONDER_APPLE_UI_BUILD_ONLY:-0} == 1 ]]; then exit; fi
fixture="$scratch/Derived/Build/Products/Debug-iphonesimulator/AppleActionsFixture.app"
xcrun simctl install "$simulator" "$fixture"
xcrun simctl privacy "$simulator" grant contacts "$bundle"
xcrun simctl privacy "$simulator" grant reminders "$bundle"
data=$(xcrun simctl get_app_container "$simulator" "$bundle" data)
rm -f "$data/Documents/acceptance.json"
xcodebuild "${args[@]}" test-without-building
data=$(xcrun simctl get_app_container "$simulator" "$bundle" data)
for _ in {1..30}; do
    [[ -f "$data/Documents/acceptance.json" ]] && break
    sleep 1
done
jq . "$data/Documents/acceptance.json"
jq -e '.contacts.denied == 9 and .contacts.update == 0 and .contacts.stale == 8 and .contacts.label == 0
    and .contacts.labelMatches and .contacts.cleaned and .reminders.denied == 9 and .reminders.due
    and .reminders.update == 0 and .reminders.completed and .reminders.cleaned' "$data/Documents/acceptance.json"
