#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
app="$scratch/VoiceMemosRestart.app"
mkdir -p "$app/Contents/MacOS"
bundle="dev.yonder.voice-memos-restart-fixture"
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>$bundle</string>
<key>CFBundleExecutable</key><string>VoiceMemosRestart</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>
PLIST
export CFFIXED_USER_HOME="$scratch"
executable="$app/Contents/MacOS/VoiceMemosRestart"
xcrun clang++ -std=c++17 -fobjc-arc -DYONDER_VOICE_MEMOS_FIXTURE     -framework AppKit -framework AVFoundation -framework UniformTypeIdentifiers -lsqlite3     VoiceMemosRestart.mm ../../apps/desktop/apple/AppleVoiceMemos.mm -o "$executable"
codesign --force --sign - "$app"
recordings="$scratch/Recordings"
"$executable" prepare "$recordings"
"$executable" restore "$recordings"
"$executable" revoke "$recordings"
"$executable" verify-revoked "$recordings"
