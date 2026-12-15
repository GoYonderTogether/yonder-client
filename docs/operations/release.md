# Releases

Releases are dispatched from `main`. The normal release command publishes only to the beta
channel. Production keeps serving both channels from the same backend and database.

```sh
gh workflow run release.yml --ref main -f ref=main
gh workflow run promote-stable.yml --ref main -f tag=v0.3.26112813
```

Run the first command for day-to-day releases. Use the second for the exact candidate accepted
for public release. Its tag CI must be green, the signed macOS, Windows and Android artifacts must
exist, and the matching Web snapshot must still be on the server. Promotion reuses the exact
candidate bytes, advances stable updates and the public Web root, then changes GitHub's Latest.
Stable promotion can be retried with the same tag if a later step fails.

To prepare a release for the stable channel while preserving the current beta versions, pass
the verified full main SHA. The workflow creates a GitHub draft, stages the signed packages and
Web snapshot, and starts CI on the exact release tag. Once those runs pass, promote that tag.

```sh
gh workflow run release.yml --ref main -f stable_only=true -f expected_sha="$VERIFIED_MAIN_SHA"
gh workflow run promote-stable.yml --ref main -f tag="$RELEASE_TAG"
```

Operators grant **启用测试版** from the user's account detail with the dedicated beta operation
credential. The **接收测试版** switch in **检查更新** opts the account in to the newest available
stable or beta release. Turning off eligibility also clears the account's beta selection. This
affects release access on the existing account and leaves stored product data available. Backend
migrations must keep both supported clients and the rollback backend compatible with the production
database.

An installed stable build from before the channel setting needs the first-use Web entry
`/beta/me/about?beta-setup=1` or the signed beta installer. Once a build with the setting has been
promoted, eligible accounts can choose beta directly in stable **检查更新**.

The Web executor keeps the newest five snapshots plus both channels' current and previous
snapshots. Promote the accepted build while it is retained. An ordinary release distributes
iOS builds to internal testers only. Stable promotion requests TestFlight Beta App Review for
the matching iOS build. App Store publication and WeChat publication require separate approval.

## Flow

1. `release.yml` verifies the requested ref is in `main` and fast-forwards to the tip. Passing
   `require_ci=true` waits for CI. The default lets candidate publication and CI run together.
2. It increments the shared version, updates the changelog, builds Web, then atomically pushes
   the release commit and tag. The GitHub Release is a prerelease and never becomes Latest here.
3. It dispatches CI on the tagged commit and builds the candidate packages. It deploys the Web
   candidate to `/beta/` and advances the beta native update manifests after verification.
4. After stable promotion, verify the TestFlight result for the promoted tag. Apple may accept
   a submission while the public link still refuses new testers. Announce the invitation only
   after the intended build is available and a non-team device can join and install it.

## Workflows

| Workflow                    | Trigger                                                                | Result                                                                 |
| --------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `ci.yml`                    | Push, pull request, or dispatch                                        | Aggregate `CI` check                                                   |
| `release.yml`               | Manual dispatch                                                        | Tag, changelog, beta prerelease or stable candidate draft              |
| `desktop-release.yml`       | Release dispatch                                                       | Signed macOS and Windows packages, with beta updates for beta releases |
| `android-release.yml`       | Release dispatch                                                       | Signed APK, with beta updates for beta releases                        |
| `ios-release.yml`           | Beta release dispatch or dedicated iOS dispatch                        | TestFlight delivery                                                    |
| `web-deploy.yml`            | Release dispatch                                                       | Web snapshot staged for stable or deployed to beta                     |
| `promote-stable.yml`        | Manual dispatch for a verified candidate                               | Stable Web, OSS, GitHub Latest and TestFlight Beta App Review          |
| `retain-native.yml`         | Successful native publication, beta Web deployment or stable promotion | Prune superseded native release files from OSS                         |
| `windows-install-check.yml` | Manual dispatch for a tag                                              | Authenticode and clean Windows install/launch                          |
| `auto-release.yml`          | Manual dispatch                                                        | No publication                                                         |

### Removed

| workflow             | why                                                                                                                                                                                                                         |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ci-windows.yml`     | it installed the old product with `scripts/install.ps1` and verified the installed CLI. That CLI does not exist any more, and the shell's Windows artifact is the Tauri nsis installer, which `desktop-release.yml` builds. |
| `windows-native.yml` | it built `packages/sdk/native/*` — the old product's Node native addon. Nothing in the shell has native Node code.                                                                                                          |

## Notification acceptance

Record the tag, build number and installation used for each check. Separate OS permission,
registration on the current session, provider acceptance and actual display. Keep tokens,
subscription URLs, device identifiers and personal messages out of logs and screenshots.

- For Bot portraits, check the signed app for
  `com.apple.developer.usernotifications.communication`. On iOS the main distribution
  profile must allow it. Supply a matching App Store profile for the notification service
  extension (`<bundle-id>.notifications`) in `IOS_NOTIFICATION_PROVISIONING_PROFILE_BASE64`.
  Verify the extension in the exported IPA, then send a full-preview Bot message to a
  background test installation. The extension uses bundled Bot artwork and does not
  download private profile images. On macOS use a Developer ID provisioning profile
  for `dev.yonder.desktop` in `MACOS_COMMUNICATION_PROFILE_BASE64`. Check the profile
  and entitlement in the signed app. Without the required signing support, verify
  ordinary delivery with the app icon and record portrait support as unavailable.
- Compare a Bot reply with a task icon, a reply without one and a hidden preview.
  Check the sender image on the left, the task icon in the title when present, and
  no attachment on the right. Hidden previews must omit identifying details.
  Check that tapping the alert still opens the intended conversation or task.
- For the current iOS app, verify production APNs on the exported app and the signed
  `RecordingWidget.appex` in both archive and IPA. A matching distribution profile for
  `net.yonderbot.app.recording` can be supplied in `IOS_RECORDING_PROVISIONING_PROFILE_BASE64`.
  Otherwise the workflow uses the existing App Store Connect automation identity to match
  the signing certificate and provision the extension. On a supported iPhone start a recording,
  lock the screen, pause, resume, open it and finish. Repeat with Live Activities disabled.
  Audio capture must continue without the activity.
- For Android, configure `YONDER_FIREBASE_ANDROID_CONFIG_BASE64` with the base64-encoded
  Android client configuration for `net.yonderbot.app`. Keep service-account files out of
  the client build. Verify the APK and test with Google Play services available and unavailable.
  Mark background push unverified when the build lacks configuration.
- On the Web, subscribe through a direct gesture. Test the current subscription, then close
  all tabs and verify a new notification opens its original conversation. On iOS use the
  Home Screen app. Disable notifications and verify reconnecting preserves that choice.
- On macOS and Windows, keep the installed app running in the background. Check a local
  notification, block it in system settings and return. Verify the status after restoring
  access. Test a message in a muted conversation and a hidden preview separately.
- For each device connector, check cancellation, limited access where available, revocation
  during use, restoration in system settings and disconnect. A previously authorized device
  must stop answering after disconnect or account switch.

The archived WeChat build keeps one-time subscription requests disabled unless the operator
sets `YONDER_MINI_SUBSCRIBE_TEMPLATE_ID` for an approved template. Check accept, reject,
settings and retry in WeChat. Consent to one request provides no evidence of delivery.

## Version scheme

`0.<minor>.<YYMMDDNN>` — for example `0.3.26111201` (minor 3, 2026-11-12, sequence 01). `minor` is
read from the root `package.json`; the date and sequence come from `scripts/release/version.mjs`.

`release.yml` keeps these in step:

- every workspace manifest (`package.json`, `apps/web`, `packages/protocol`) —
  `scripts/release/bump-versions.mjs`
- `apps/desktop/package.json`, `apps/desktop/src-tauri/tauri.conf.json`,
  `apps/desktop/src-tauri/Cargo.toml` — `scripts/release/sync-desktop-version.mjs`, because
  `apps/desktop` is not an npm workspace

`android-release.yml` uses `YYMMDDNN` for `versionCode`. iOS keeps the same marketing version
for the internal and external builds. Their TestFlight build numbers differ.

## TestFlight distribution

| Release action                     | iOS build          | Distribution                                |
| ---------------------------------- | ------------------ | ------------------------------------------- |
| Regular beta tag                   | `YYMMDDNN`         | TestFlight Internal Only, internal team     |
| Prepare a stable-only draft        | None at this stage | No invitations                              |
| Promote either candidate to stable | `YYMMDDNN.1`       | Beta App Review for the existing 公测 group |

[Apple restricts internal-only uploads to internal groups](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers/).
Promotion builds the eligible iOS package from the promoted commit. The workflow saves
`testflight-upload.json` on that release after upload. Match the tag, commit, bundle, version
and build before acting. Keep the existing public link and 100-person limit. Check the
[Apple review limits](https://developer.apple.com/help/app-store-connect/test-a-beta-version/invite-external-testers/)
when scheduling multiple promotions.

If the review job fails, rerun just that job after correcting the reported issue. Reuse the
upload receipt. If upload status is uncertain, inspect the exact build before any new upload.
For example, to check the external candidate for `v0.3.26121501` without changing distribution:

```sh
gh workflow run testflight-status.yml --ref main -f bundle_id=net.yonderbot.app -f build_number=26121501.1
```

An accepted review submission can be waiting or in review. For a tester who sees a removal
message, check the specific build, tester membership, and newest invitation email before
changing any access. A team role alone does not establish that a device accepted an invitation.

## Secrets

| secret                                                                                 | used by                                                                        |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `GITHUB_TOKEN` (built in)                                                              | every workflow                                                                 |
| `ALIBABA_CLOUD_ACCESS_KEY_ID`, `ALIBABA_CLOUD_ACCESS_KEY_SECRET`                       | desktop-release, android-release, promote-stable, retain-native (Hangzhou OSS) |
| `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`            | android-release                                                                |
| `IOS_DISTRIBUTION_CERT_P12_BASE64`, `IOS_DISTRIBUTION_CERT_PASSWORD`                   | ios-release                                                                    |
| `IOS_PROVISIONING_PROFILE_BASE64`, `IOS_TEAM_ID`                                       | ios-release                                                                    |
| `MACOS_CERTIFICATE_P12_BASE64`, `MACOS_CERTIFICATE_PASSWORD`, `MACOS_SIGNING_IDENTITY` | desktop-release (Developer ID Application for team `D4UZU32UN9`)               |
| `ASC_API_ISSUER_ID`, `ASC_API_KEY_ID`, `ASC_API_PRIVATE_KEY_BASE64`                    | ios-release, promote-stable, testflight-status, desktop-release                |
| `TAURI_UPDATER_PUBKEY`                                                                 | desktop-release (contents of the updater `.pub` file)                          |
| `TAURI_UPDATER_PRIVATE_KEY`, `TAURI_UPDATER_KEY_PASSWORD`                              | desktop-release (Tauri updater artifact signatures)                            |
| `DEPLOY_SSH_KEY`                                                                       | web-deploy (restricted key, see `docs/operations/web-deploy.md`)               |

`DEPLOY_SSH_KEY` is used by `web-deploy.yml`, which `release.yml` dispatches after creating a stable
draft or publishing a beta Release. See `docs/operations/web-deploy.md`.

The release workflows sign OSS requests with V4. Set repository variables
`YONDER_RELEASE_OSS_BUCKET` and `YONDER_RELEASE_OSS_ENDPOINT` together at cutover. Use the
physical bucket name and its direct HTTPS OSS custom origin (no trailing slash), respectively.
With both variables unset the workflows use `yonder-release` and its standard Hangzhou endpoint.
The public manifests and packages still use `https://dl.zethai.cn`. Unset both variables and
restore the corresponding OSS credentials if rolling back to the old bucket.

## Desktop operating system signing

During the development phase, the workflow reports when a Windows build is unsigned or a macOS
build has an ad-hoc signature without notarization. When both signing paths are provisioned,
set the repository variable `DESKTOP_REQUIRE_OS_CODE_SIGNING=true` before public production
distribution. In this mode the corresponding desktop job fails before upload if OS signing is
missing or fails. macOS Developer ID signing uses the App Store Connect API credentials above
for Apple notarization.

Windows signing uses the certificate linked to the approved signing provider in
`Cert:\CurrentUser\My` of the Windows x64 build runner. Set
`WINDOWS_SIGNING_CERTIFICATE_THUMBPRINT` to the certificate's 40-digit hexadecimal fingerprint
and `WINDOWS_SIGNING_TIMESTAMP_URL` to the provider's RFC 3161 endpoint. Prefer HTTPS where the
provider offers it. The certificate private key stays with the signing provider. Tauri signs
the app payload, installer and uninstaller. The NSIS build checks the app and uninstaller
signatures and timestamps before bundling completes. The workflow checks the final installer's
signature, timestamp and certificate fingerprint before generating the Tauri updater signature.

For a dedicated release runner, set `WINDOWS_SIGNING_RUNNER` to its unique runner label. Use an
organization runner group restricted to the repository and to
`GoYonderTogether/yonder-client/.github/workflows/desktop-release.yml@refs/heads/main` under
**Selected workflows**. This limits exposure of the signing identity on the public repository.
Provision PowerShell 7, Git, GitHub CLI, the Visual Studio C++ build tools and the Windows SDK.
The signer's key provider must work non-interactively for the runner account.
If those workflow restrictions are unavailable, the GitHub-hosted runner needs the approved
provider's bootstrap to install its key provider and make the certificate available to SignTool.
Desktop release dispatches run on `main` and build the SHA pinned to the release tag.
[Runner group access](https://docs.github.com/en/actions/how-tos/manage-runners/self-hosted-runners/manage-access)

Use a clean Windows runner for the signed candidate's installation check. Set
`require_authenticode=true` to verify the installer, installed app and uninstaller before
enabling the signed-only release policy, then test the app update from an existing build.
Set `expected_signer_thumbprint` if verifying a release signed with a previous certificate.
Test the browser download separately with Windows and 360 protections enabled to exercise the
SmartScreen flow. Use a new release version when migrating to Authenticode so an existing
version keeps its original artifact hashes.

## App updates

Desktop updates use Tauri's updater signature, which is independent of Apple code signing,
notarization, and Windows code signing. Before the first updater-enabled release, the operator
generates a Tauri signing key pair (for example with `tauri signer generate --write-keys <secure-path>`) and
sets the three updater secrets above. Keep the private key and its password private and stable: apps
already shipped with one public key cannot verify releases signed by a different key. Never commit
the private key or password. The release workflow requires all three values; it writes the public
key to a temporary config overlay via `scripts/release/tauri-updater-config.mjs` and passes that
overlay to `tauri build`. Local/CI builds without a key do not register the updater, and update
checks report an error rather than claiming to be current.

The desktop workflow signs the updater artifact with `tauri signer sign --app-version`, then
`scripts/release/desktop.mjs` verifies the artifact, signature, public key and version before
uploading the versioned artifact and finally its static JSON manifest. The current build matrix
publishes `beta/desktop/darwin.json` for Apple Silicon and `beta/desktop/windows.json` for Windows x64 at
`https://dl.zethai.cn/`. The macOS updater archive contains the same signed app as the dmg; Apple
notarization still depends on the Apple secrets described above. Users of builds made before the
updater was included need to install an updater-enabled build first.

Android publishes `beta/android/latest.json` only after its versioned APK. The publisher reads the
actual APK `versionCode` and `versionName` with Android build-tools `aapt`, checks them against the
release version, and records the APK SHA-256. `minSupportedVersion` is `null` by default; the
optional `min_supported_version` input on a manually dispatched `android-release.yml` run sets it
to a valid version no newer than the release. To set a minimum, pass it on the initial candidate publication. Promotion preserves that manifest. Existing apps below
that version are told an update is required but are not blocked. After the user chooses to download, the app verifies the hash and
opens Android's package installer; the user may need to allow installs from this app in system
settings and must confirm installation. Android refuses to replace an app signed with a different
certificate. The web and iOS apps have no in-app updater.

## Rebuilding a release that failed

A signed Android APK that already exists on GitHub can be published to OSS without building or
signing it again. After the updated workflow is on `main`, dispatch:

```sh
gh workflow run android-release.yml --ref main -f version=<version> -f reuse_signed_apk=true
```

The workflow checks the GitHub asset SHA-256, APK signature and embedded version. Recovery
accepts the same bytes for that exact candidate. The stable aliases are changed only by promotion.

Rerun an interrupted workflow with the same tag to repair a transient failure before its
artifact is published. If a fix changes source or already-published signed bytes, publish a
new beta. TestFlight also requires a new build number after a successful upload.

## What the first release of the shell cost, and why

`v0.3.26111301` was the first release of the rebuilt repo. Five things broke; each is now guarded:

| failure                                                                  | cause                                                                                                  | guard now                                                                                   |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `ENOENT: CHANGELOG.md`                                                   | the rebuild deleted the file `release.yml` writes a section into                                       | file restored; `changelog.mjs --check` runs in CI                                           |
| iOS + Android: `does not include required runtime symbols`               | `lib.rs` lost `#[cfg_attr(mobile, tauri::mobile_entry_point)]` in the rebuild                          | the attribute is back, with a comment saying why                                            |
| iOS: `CFBundleVersion [0.3.26111301.26111301] … no longer than 18 chars` | `tauri ios build --build-number` **appends** to the app version instead of replacing `CFBundleVersion` | `bundle.iOS.bundleVersion` pins it to `YYMMDDNN`; the archive step prints both plist values |
| Android: OSS publish rejected the manifest                               | the rebuild path used `--repair`, which requires an identical APK digest                               | `--rebuild` allows an equal `versionCode` only                                              |
| Windows install check: `gh` could not find the repository                | the workflow never checks out the repo, so `gh` had no remote to infer                                 | `GH_REPO: ${{ github.repository }}`                                                         |

Two habits would have caught most of these before a release: run `npm run check` (it now includes
the changelog check), and exercise the platform workflows against a throwaway tag or via
`workflow_dispatch` with `expected_commit` empty before cutting the version you intend to ship.

## Verifying an artifact

A green build job proves the bundle was produced, not that it installs. What each artifact was
actually checked against for `v0.3.26111301`:

| platform | how it was checked                                                                                                                                                                                                                                              |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| macOS    | downloaded the dmg from the Release, mounted it, copied `Yonder.app` to a temp folder, launched it, read the version from the window, quit, detached, deleted. `codesign --verify --deep --strict` passes. Gatekeeper **rejects** this historical ad-hoc build. |
| Windows  | `windows-install-check.yml`: installs the nsis silently, checks the exe's `FileVersion`, requires the process to survive 20 s, screenshots, uninstalls and asserts the directory is gone.                                                                       |
| Android  | installed the Release APK on the `yonder-36` emulator (`-no-window -memory 2048 -no-snapshot-save`), launched it, screenshotted with `adb exec-out screencap -p`. Start the emulator only when no local Rust build is running.                                  |
| iOS      | the `上传 TestFlight` step reports `UPLOAD SUCCEEDED` and a Delivery UUID; the archive step prints the `CFBundleShortVersionString` / `CFBundleVersion` it is about to upload.                                                                                  |

For new Developer ID builds, `desktop-release.yml` verifies the signed dmg and the app mounted from
it, including both notarization staples and Gatekeeper's disk-image and app assessments. Gatekeeper
must accept the downloaded production installer. The workflow also reports the
`spctl -t install` result, but uses `-t open --context
context:primary-signature` for the dmg because the install policy is for installer packages. These
checks do not replace testing an actual downloaded release on a Mac. The iOS archive check reads the
app's `Info.plist` and requires `ITSAppUsesNonExemptEncryption=false`.

`apksigner verify --print-certs` in `android-release.yml` prints the signing certificate; the APK
must be signed with the release key, not the debug key.

For the Windows check, the installed executable is named after the Cargo package
(`apps/desktop/src-tauri/Cargo.toml` → `yonder-desktop.exe`), **not** after `productName`.

## Which update sources can say “ready”

- **macOS Apple silicon / Windows x64:** use the existing Tauri manifests
  `https://dl.zethai.cn/desktop/darwin.json` and
  `https://dl.zethai.cn/desktop/windows.json` through the signed updater. Beta inserts
  `/beta` before `/desktop`. The publisher
  verifies the exact version signature and then compares the bytes served by the public
  download endpoint before advancing the manifest. GitHub tag/Release creation and the
  separate installer upload do not count.
- **Android:** use `https://dl.zethai.cn/android/latest.json` for stable or
  `https://dl.zethai.cn/beta/android/latest.json` for beta. The release verifies the public
  versioned APK size and SHA-256. Stable promotion additionally verifies the fixed download alias.
- **Web:** use the live origin's `/version.json` or `/beta/version.json`. The executor checks the
  exact version and commit through nginx at the corresponding `build-version.json`.
- **iOS:** an IPA asset or `altool` upload receipt only proves submission. Confirm the
  marketing version and build number against the workflow, then verify the exact build
  under the Yonder iOS app in App Store Connect, available for testing by the intended
  TestFlight group. Check Apple processing, review where required, and expiry; a build
  ready to be assigned is not proof that the intended group can install it. An authorized
  reviewer can instead verify the exact version/build is offered for installation in
  TestFlight as a member of that group. Until one of those checks succeeds, leave the iOS
  update unannounced. Never use a public Release IPA as the fallback install path.

OSS keeps the three newest published stable versions and the two newest native beta versions.
Stable history comes from published GitHub Releases with the three native installer assets. Beta
history comes from versioned update manifests for all three targets, including candidates later
promoted to stable. A platform-only beta stays available while its update manifest points to it.
Versions in either group share the same package objects. The cleanup also preserves currently
served update and Web versions, fixed download URLs, and packages whose platform release is still
publishing. To preview a cleanup, run `retain-native.yml` manually with `apply` left off. Its OSS
credentials need read, list, and delete access scoped to the configured release bucket. GitHub Release assets are
available separately for older installers.

Apple references: [build status](https://developer.apple.com/help/app-store-connect/test-a-beta-version/view-build-status-and-metrics/),
[internal groups](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers/),
and [external testers](https://developer.apple.com/help/app-store-connect/test-a-beta-version/invite-external-testers/).

## 本机直装到 iPhone（不经过 TestFlight）

TestFlight 只装 Apple 已处理完、分组正常的构建。内测账号卡在 `INVITED` 或外测审核未恢复时
（2026-11/12 的账号级故障），上传的包在自己手机上不可用。这时用本机脚本直装开发签名包：

```sh
scripts/dev/ios-install.sh               # 查设备、已装版本、最新构建号
scripts/dev/ios-install.sh install       # 构建并安装到默认真机
scripts/dev/ios-install.sh install --launch --device 17pro
```

它做什么：`tauri ios init` → `IOS_SIGNING_STYLE=development node prepare-ios.mjs`（Xcode 自动
管理签名、`Apple Development` 证书）→ `tauri ios build --export-method debugging` →
`devicectl device install` → 可选 `process launch`。产物是
`apps/desktop/src-tauri/gen/apple/build/arm64/last.ipa`。脚本会自己跑 Web 构建，构建号取
`tauri.conf.json` 的 `version` 最后一段，与发版同量纲。

与发版的边界：**只用于自己这台设备**。开发签名包没有生产 APNs、不能代替 TestFlight 分发，
也不上传、不占用 Apple 的构建号。发版验证仍以 App Store Connect 上目标分组能否安装为准。

前置条件（一次性）：手机解锁并信任本机、打开开发者模式；Xcode → Settings → Accounts 已登录
团队 `D4UZU32UN9`；`rustup` 有 `1.99.0` 工具链（Homebrew 的 `cargo` 没有 iOS std）。
