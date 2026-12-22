# Apple Clock shortcuts

Run `./build-and-sign.sh` on macOS with Cherri `76c00d89dcc156b40da8b4ced5d206365b30762a`. Inspect and import `Yonder Clock Alarm`, `Yonder Clock Timer` and `Yonder Clock Stopwatch` unchanged for URL callbacks.

Apple signed all three. iOS 27.2 simulator imports showed no actions and Clock was unavailable. Verify results on iPhone because opening a URL proves only handoff. Stopwatch targets iPhone/iPad. Yonder’s own timers are independent.
