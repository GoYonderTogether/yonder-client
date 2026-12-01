#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
python3 - <<'PY'
from xml.etree import ElementTree

def dictionary(app, path, expected):
    root = ElementTree.parse(path)
    for name, code in expected.items():
        assert any(node.attrib.get("name") == name and node.attrib.get("code") == code for node in root.iter()), (app, name, code)
    print(f"{app}: installed scripting dictionary matches {len(expected)} names and event codes")

dictionary("Notes", "/System/Applications/Notes.app/Contents/Resources/Notes.sdef", {
    "note": "note", "default account": "dfac", "default folder": "dfol", "body": "body",
})
dictionary("Mail", "/System/Applications/Mail.app/Contents/Resources/Mail.sdef", {
    "message": "mssg", "inbox": "inmb", "read status": "isrd", "flagged status": "isfl",
    "sender": "sndr", "subject": "subj", "content": "ctnt", "reply": "emalrpms",
    "reply to": "rpto", "drafts mailbox": "drmb",
})
dictionary("Music", "/System/Applications/Music.app/Contents/Resources/com.apple.Music.sdef", {
    "play": "hookPlay", "pause": "hookPaus", "current track": "pTrk", "player position": "pPos", "player state": "pPlS",
})
PY
xcrun clang++ -std=c++17 -fobjc-arc -framework Foundation NoteTextCheck.mm -o "$scratch/NoteTextCheck"
"$scratch/NoteTextCheck"
xcrun clang++ -std=c++17 -fobjc-arc -fsyntax-only ../../apps/desktop/apple/{SelectedNote,AppleMail,AppleMusic}.mm
printf '%s\n' "Notes/Mail/Music production Objective-C++ bridge syntax passed"
