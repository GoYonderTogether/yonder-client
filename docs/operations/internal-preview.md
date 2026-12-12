# Yonder internal preview

Label previews with the exact build SHA. Keep unverified builds out of production feeds, TestFlight and production Web. Verify signing, notarization and the update path before claiming automatic updates.

[Open the successful main-push CI runs](https://github.com/GoYonderTogether/yonder-client/actions/workflows/ci.yml?query=branch%3Amain+event%3Apush+is%3Asuccess).
Open the newest successful run that has the **Yonder-…-macos-ad-hoc-…** artifact. On that run:

- Download **Yonder-…-macos-ad-hoc-…** for the Mac disk image, SHA-256 checksum, exact commit,
  app version, processor architecture, and CI attempt. Check the commit and architecture in
  `build-info.txt` and verify the image from the extracted artifact folder with
  `shasum -a 256 -c SHA256SUMS`.
- Download **web-dist** for the Web bundle from the same commit. It is a bundle for testing,
  not a deployed preview site.

The green **CI** badge is the verification gate. Individual artifacts from a red, canceled, or
still-running workflow are not verified previews. Historical runs created before this feature
do not contain the Mac artifact; a first new green run is required. A failed new candidate leaves
earlier green runs and downloads intact. The Mac artifact expires after 30 days at most; the
existing Web artifact expires after 7 days. This is not permanent archival. GitHub login
and repository read access are required to download artifacts. This is a public source repository;
any signed-in GitHub user with read access can download its Actions artifacts. Mac packaging is
therefore off by default: it only runs when the repository variable
`YONDER_PUBLIC_PREVIEW_ARTIFACTS` is explicitly set to `true`. Leave it unset for strictly private
previews. The existing Web artifact and CI queue policy don't depend on the variable.

## Scheduling and limits

A `main` push pins one commit for the full CI run. The active run is not canceled by later pushes;
GitHub Actions keeps at most one pending run per group and a later enqueued push replaces it.
Once a run starts, it may complete and become the newest verified candidate even when newer code
has arrived. Manual and PR runs have separate groups and do not produce a preview disk image.
The fixed Actions view is ordered by run creation, not by which old run finished most recently.
GitHub does not guarantee dispatch order or queue latency. Aim for 10–20 minutes from push to
verified preview, but don't interrupt an active run solely to meet that target.

The image contains the existing CI **ad-hoc signed, not notarized** app, and it has the same
application identity as the stable build. It is a test artifact, not a supported installer for
external users: macOS may block it, and it should not replace a stable installation. No production
keys, GitHub Release, version tag, OSS or updater manifest, TestFlight, or deployment is involved.

## Local debug builds using production

Use a verified source snapshot and build the Web assets with the ordinary same-origin configuration.
The debug build signs in with the standard product account flow. Keep build and sign-in credentials
out of the source and the bundle.

```sh
npm ci
env -u VITE_API_BASE -u VITE_INTERNAL_ERROR_BUILD -u VITE_INTERNAL_ERROR_ORIGIN npm run build
```

For frontend edits, start Vite on loopback in a separate browser profile. Changes to Web source are
reloaded as you work. Choose the production backend or a locally running backend when starting Vite.

```sh
YONDER_API_PROXY=https://yonderbot.net npm run dev -w @yonder/web -- --host 127.0.0.1 --port 4173 --strictPort
```

Open `http://127.0.0.1:4173/sign-in` and sign in with the product account. API and realtime use the
local Vite proxy. Before signing in, `/v1/health` should return 200 and `/v1/me` should return 401 on
that loopback origin. Use `YONDER_API_PROXY=http://127.0.0.1:8090` to debug with a local backend and
an isolated database. Use `npm run preview` in place of `npm run dev` to check the built Web assets.

For macOS, use a separate bundle and credential namespace. Build the same Web assets first and run
this without release signing or updater keys:

```sh
npm ci --prefix apps/desktop
cd apps/desktop
YONDER_LOCAL_DEBUG_PROFILE=1 APPLE_SIGNING_IDENTITY=- npm run tauri -- build --debug --bundles app \
  --config '{"productName":"Yonder Debug","identifier":"dev.yonder.desktop.local-debug"}'
```

Open `src-tauri/target/debug/bundle/macos/Yonder Debug.app` from the build folder. This app uses
production by default, gets its own device registration and Keychain entries, and uses `~/Yonder Debug`
for task files. Sign in normally and configure any local provider needed for testing on that device.
The ad-hoc app has no updater key. It stays separate from `/Applications/Yonder.app` and leaves the
release artifacts and both update channels untouched.
