#!/bin/bash
set -euo pipefail

source_dir=$(cd "$(dirname "$0")" && pwd)
cherri=${CHERRI:-cherri}
mkdir -p "$HOME/tmp"
output=$(mktemp -d "$HOME/tmp/yonder-clock-shortcuts.XXXXXX")
chmod 700 "$output"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT

cp "$source_dir/"*.cherri "$scratch/"
cd "$scratch"
for source in alarm.cherri timer.cherri stopwatch.cherri; do
    "$cherri" "$source" --skip-sign
done
for name in 'Yonder Clock Alarm' 'Yonder Clock Timer' 'Yonder Clock Stopwatch'; do
    /usr/bin/shortcuts sign --mode "${YONDER_SHORTCUT_SIGN_MODE:-anyone}" \
        --input "${name}_unsigned.shortcut" --output "$output/$name.shortcut"
done
printf '%s\n' "$output"
