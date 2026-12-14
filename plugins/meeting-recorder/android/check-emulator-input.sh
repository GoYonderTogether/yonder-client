#!/bin/sh
# First run :tauri-plugin-meeting-recorder:assembleDebugAndroidTest, then install its
# androidTest APK on a dedicated AVD launched with -noaudio -read-only -port PORT.
# Usage: sh android/check-emulator-input.sh emulator-PORT
set -eu
serial=${1:?Supply the serial of a dedicated no-audio emulator}
port=${serial#emulator-}
case "$port" in ''|*[!0-9]*) exit 1 ;; esac
test "$serial" = "emulator-$port"
# Require the exact host emulator process, not just an emulator-like serial.
ps -A -o args= | awk -v port="$port" '
  $1 ~ /\/qemu-system-/ {
    matchPort = muted = isolated = 0
    for (i = 2; i <= NF; i++) {
      if ($i == "-port" && $(i+1) == port) matchPort=1
      if ($i == "-noaudio" || $i == "-no-audio") muted=1
      if ($i == "-read-only") isolated=1
    }
    if (matchPort && muted && isolated) ok=1
  }
  END {exit !ok}
' || { echo "Expected a local -noaudio -read-only AVD with explicit -port" >&2; exit 1; }
device() { adb -s "$serial" shell "$@"; }
test "$(device getprop ro.kernel.qemu | tr -d '\r')" = 1
package=net.yonder.meetingrecorder.test
trap 'device pm revoke "$package" android.permission.RECORD_AUDIO' EXIT
device pm grant "$package" android.permission.RECORD_AUDIO
report=$(device am instrument -w -e capture isolated-no-audio-emulator "$package/net.yonder.meetingrecorder.RecordingStoreTest")
printf '%s\n' "$report"
printf '%s\n' "$report" | grep -q '^INSTRUMENTATION_CODE: -1'
