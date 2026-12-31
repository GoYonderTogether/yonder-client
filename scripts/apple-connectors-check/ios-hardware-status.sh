#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
checks="$PWD"
native="$(cd ../../apps/desktop/apple && pwd)"
device=${1:?Pass the explicitly authorized CoreDevice identifier}
output=${2:?Pass the QA output directory}
bundle=dev.yonder.apple-connector-status-qa
mkdir -p "$output"
output="$(cd "$output" && pwd)"
desktop=/Applications/小未.app
[[ -d "$desktop" ]] || desktop=/Applications/Yonder.app
team="$(codesign -dv "$desktop" 2>&1 | awk -F= '$1=="TeamIdentifier"{print $2}')"
[[ "$team" =~ ^[A-Z0-9]{10}$ ]]
cat > "$output/project.yml" <<YAML
name: AppleStatusQA
options:
  deploymentTarget:
    iOS: "18.0"
targets:
  AppleStatusQA:
    type: application
    platform: iOS
    sources:
      - "$checks/HardwareStatus.mm"
      - "$native/AppleContacts.mm"
      - "$native/AppleCalendar.mm"
      - "$native/AppleReminders.mm"
      - "$native/ApplePhotos.mm"
      - "$native/AppleMusicIOS.mm"
    info:
      path: Info.plist
      properties:
        NSContactsUsageDescription: Verify Apple authorization status on this device.
        NSCalendarsFullAccessUsageDescription: Verify Apple authorization status on this device.
        NSRemindersFullAccessUsageDescription: Verify Apple authorization status on this device.
        NSPhotoLibraryUsageDescription: Verify Apple authorization status on this device.
        NSAppleMusicUsageDescription: Verify Apple authorization status on this device.
        UIApplicationSceneManifest:
          UISceneConfigurations:
            UIWindowSceneSessionRoleApplication:
              - UISceneConfigurationName: HardwareStatus
                UISceneDelegateClassName: AppleStatusScene
    settings:
      base:
        DEVELOPMENT_TEAM: $team
        CODE_SIGN_STYLE: Automatic
        PRODUCT_BUNDLE_IDENTIFIER: $bundle
        CLANG_ENABLE_OBJC_ARC: YES
        CLANG_CXX_LANGUAGE_STANDARD: c++17
    dependencies:
      - sdk: UIKit.framework
      - sdk: Contacts.framework
      - sdk: EventKit.framework
      - sdk: Photos.framework
      - sdk: Vision.framework
      - sdk: ImageIO.framework
      - sdk: MediaPlayer.framework
      - sdk: UniformTypeIdentifiers.framework
YAML
xcodegen generate --spec "$output/project.yml"
xcodebuild -project "$output/AppleStatusQA.xcodeproj" -scheme AppleStatusQA -destination 'generic/platform=iOS'     -derivedDataPath "$output/Derived" -configuration Debug "${@:3}"
app="$output/Derived/Build/Products/Debug-iphoneos/AppleStatusQA.app"
codesign --verify --strict "$app"
xcrun devicectl device install app --device "$device" "$app"
printf '%s\n' "$bundle"
