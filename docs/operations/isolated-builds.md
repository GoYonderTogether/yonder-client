# Isolated internal builds

Use an independent test service and synthetic accounts. Never point this path at a production alias, a production proxy or a tunnel to the production admin API. Check the actual backend and its storage before sharing a build. DNS and server ownership cannot be established by the local URL checks.

## Build and inspect

From the client root, set `VITE_API_BASE` per process. Replace the example with the isolated HTTPS origin. Loopback HTTP with an explicit port is for local testing only. Web must be served at the exact origin with the API and WebSocket routes on that origin.

```sh
VITE_API_BASE=https://lab.example.test node scripts/release/internal.mjs web --plan
VITE_API_BASE=https://lab.example.test node scripts/release/internal.mjs web
VITE_API_BASE=https://lab.example.test node scripts/release/internal-verify.mjs web "$OUTPUT_FOLDER"
```

Use the directory printed at the end of the build as OUTPUT_FOLDER. Web and mini use separate dist directories. Local manifests include the source revision, dirty flag, origin and SHA-256 file hashes. Verification detects missing, changed or extra files against that manifest. Keep a trusted copy of the receipt. Dirty builds are local experiments.

| Target  | Local boundary                                                                                                          |
| ------- | ----------------------------------------------------------------------------------------------------------------------- |
| web     | Same-origin static bundle. Deploy only on a separate test host.                                                         |
| mini    | Guest preview with subscriptions disabled. A real experience release requires an independent AppID and allowed domains. |
| macos   | Ad hoc signed Yonder Internal.app. No notarization or public distribution.                                              |
| windows | Portable build on Windows. Keep resources alongside the executable.                                                     |
| android | Isolated Android application ID and debug signature. Check the certificate before upgrading.                            |
| ios     | Simulator only. An installable device release requires separate signing, app groups and push configuration.             |

Native plans are available with the same target and `--plan`. A plan alone proves no installation. Desktop builds isolate the runtime and credential namespace and disable production updates, the shared host bridge and local MCP listener. Use synthetic files and a clean OS profile for device tests. A separate app identifier does not isolate all OS permissions or user files.

## Local refresh and rollback

```sh
VITE_API_BASE=https://lab.example.test node scripts/release/internal-watch.mjs web --once
```

Omit `--once` to poll locally every 30 seconds while the process runs. Supported targets are web, mini, macos and windows. The watcher builds clean main revisions and checks the revision again before switching the per-origin pointer under `.data/internal-watch`. A busy or dirty checkout waits. A failed build leaves the current pointer intact. Stop the watcher before switching manually. Verify the previous folder and its origin before restoring it. Keep local data compatible with the previous build.

This produces local candidates only. It never installs, publishes or updates a production channel. Check the installed identity, signed artifact, actual requests, offline failure, session isolation and a second install over the first before marking a target ready. Use [production releases](release.md) to rebuild accepted source for beta. Never promote an isolated artifact.
