#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
mode=${1:?Pass build, status, authorize, notes or music}
qaDir=${YONDER_APPLE_QA_DIR:-/tmp/yonder-apple-real-apps}
bundle="$qaDir/Yonder Apple Connector QA.app"
case "$mode" in
build)
    mkdir -p "$bundle/Contents/MacOS"
    cat > "$bundle/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>dev.yonder.apple-connector-real-apps-qa</string>
<key>CFBundleName</key><string>Yonder Apple Connector QA</string>
<key>CFBundleExecutable</key><string>AppleConnectorQA</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSUIElement</key><true/>
<key>NSAppleEventsUsageDescription</key><string>Verify a uniquely named test note and a generated test audio track using the Yonder Notes and Music bridges.</string>
</dict></plist>
PLIST
    xcrun clang++ -std=c++17 -fobjc-arc -DYONDER_APPLE_ACTION_FIXTURE \
        -I../../apps/desktop/apple -framework Foundation -framework AppKit -framework CoreServices \
        -framework UniformTypeIdentifiers -framework Carbon -framework ApplicationServices \
        ../../apps/desktop/apple/{SelectedNote,AppleMusic}.mm MacNotesRealCheck.mm \
        -o "$bundle/Contents/MacOS/AppleConnectorQA"
    codesign --force --sign "${YONDER_APPLE_QA_SIGNING_IDENTITY:--}" "$bundle"
    ;;
status|authorize|notes|music|cleanup-music|check-music|ui-state|notes-probe)
    args=("$mode")
    if [[ "$mode" == notes-probe ]]; then args+=("${2:?Pass the known QA note ID}"); fi
    if [[ "$mode" == cleanup-music || "$mode" == check-music ]]; then args+=("${2:?Pass the exact QA track name}"); fi
    if [[ "$mode" == music ]]; then
        # A locally generated 40s low-amplitude tone. No user audio is used.
        wave="$qaDir/YONDER-QA-40s.wav"
        python3 - "$wave" <<'PY'
import math, struct, sys, wave
with wave.open(sys.argv[1], "wb") as output:
    output.setparams((1, 2, 44100, 0, "NONE", "not compressed"))
    output.writeframes(struct.pack("<44100h", *(int(100 * math.sin(2 * math.pi * 440 * t / 44100)) for t in range(44100))) * 40)
PY
        args+=("$wave")
    fi
    log="$qaDir/$mode.log"
    : > "$log"
    : > "$log.stderr"
    open -gnW --stdout "$log" --stderr "$log.stderr" -a "$bundle" --args "${args[@]}"
    cat "$log" "$log.stderr"
    if [[ "$mode" == notes || "$mode" == music || "$mode" == cleanup-* || "$mode" == check-music ]]; then
        grep -qx 'fixture outcome=0' "$log"
    fi
    ;;
*) exit 2 ;;
esac
