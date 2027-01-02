# Releases

Commit each verified change and push it to `main`. Confirm that the remote branch contains it. For an authorized release, set `VERIFIED_MAIN_SHA` to the full 40-character commit ID you tested. Dispatch from `main` with that exact SHA. If the remote tip moves, review and test the new candidate before retrying. The workflow pushes the version commit and tag atomically before publishing. Ordinary pushes do not publish. Production has only one public release channel; isolated internal builds live independently on `preview`.

```sh
gh workflow run release.yml --ref main -f expected_sha="$VERIFIED_MAIN_SHA"
```

## Release Rules & Constraints

The app name is 小未 in every locale. Keep the existing bundle identifiers and download keys. The macOS disk image contains `小未.app`. The release workflow maps the desktop installers and update archive to the existing `Yonder_*` and `Yonder.app.tar.gz` names so older clients can find updates.

- **Migrations**: must keep supported clients and the rollback backend compatible with the production database.
- **Retention**: Web executor keeps the newest 5 snapshots plus `current` and `previous`. `retain-native.yml` (OSS read/list/delete scoped to release bucket; preview with `apply` off) keeps 3 newest published releases (all 3 native installers), currently served update/Web versions, fixed URLs, and in-progress releases.
- **Approvals**: App Store publication and WeChat publication require separate approval.
- **Versions**: `0.<minor>.<YYMMDDNN>` (`minor` in root `package.json`). Android `versionCode` = `YYMMDDNN`. iOS keeps the same marketing version; TestFlight public build is `YYMMDDNN.1` (pinned via `bundle.iOS.bundleVersion`; `tauri ios build --build-number` appends rather than replaces).

## Flow & Workflows

`release.yml` requires the verified SHA to match both the dispatch and checkout of `main` and waits for source CI, bumps versions, updates `CHANGELOG.md`, builds Web, atomically pushes commit+tag, publishes the GitHub Latest release, dispatches tag CI, deploys Web to `/`, and dispatches native builds (`android-release.yml`, `desktop-release.yml`, `ios-release.yml`).

- `ci.yml`: aggregate `CI` check.
- `release.yml`: tag, changelog, GitHub Latest release, and platform dispatches.
- `desktop-release.yml` / `android-release.yml`: signed packages and production OSS manifests.
- `ios-release.yml`: TestFlight upload and public Beta App Review submission.
- `web-deploy.yml`: deploy production Web bundle to `/`.
- `retain-native.yml`: prune superseded native OSS files.
- `windows-install-check.yml`: Authenticode and clean Windows install/launch (`yonder-desktop.exe`, not `productName`).
- `auto-release.yml`: manual, no publication.

## TestFlight & Failure Recovery

- `ios-release.yml` builds `YYMMDDNN.1`, saves `testflight-upload.json`, and submits Beta App Review for the existing **公测** group (preserve existing public link and 100-person limit).
- Announce TestFlight only after the intended build is available and a non-team device can join and install (Apple may accept review while the public link refuses new testers). Never use a public Release IPA as fallback.
- **Check upload status before retrying**:

  ```sh
  gh workflow run testflight-status.yml --ref main -f bundle_id=net.yonderbot.app -f build_number=26121501.1
  ```
- **Interrupted before publish**: rerun same tag.
- **Published Android APK missing from OSS**: reuse existing GitHub asset (verifies SHA-256, signature, embedded version):

  ```sh
  gh workflow run android-release.yml --ref main -f version="$VERSION" -f expected_commit="$RELEASE_SHA" -f reuse_signed_apk=true
  ```
- **Changed source or already-published signed bytes**: publish a new release (TestFlight also requires a new build number after upload).

## Secrets & Repository Variables

Name / Used by / Scope

- `GITHUB_TOKEN` · Built-in; all workflows
- `ALIBABA_CLOUD_ACCESS_KEY_ID`, `ALIBABA_CLOUD_ACCESS_KEY_SECRET` · `desktop-release`, `android-release`, `retain-native` (Hangzhou OSS, V4 signing)
- `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` · `android-release`
- `YONDER_FIREBASE_ANDROID_CONFIG_BASE64` · Android client config (`net.yonderbot.app`); no service-account files
- `IOS_DISTRIBUTION_CERT_P12_BASE64`, `IOS_DISTRIBUTION_CERT_PASSWORD`, `IOS_PROVISIONING_PROFILE_BASE64`, `IOS_TEAM_ID` · `ios-release`
- `IOS_NOTIFICATION_PROVISIONING_PROFILE_BASE64` · `<bundle-id>.notifications` App Store profile
- `IOS_RECORDING_PROVISIONING_PROFILE_BASE64` · Optional `net.yonderbot.app.recording` profile (falls back to ASC automation)
- `MACOS_CERTIFICATE_P12_BASE64`, `MACOS_CERTIFICATE_PASSWORD`, `MACOS_SIGNING_IDENTITY` · `desktop-release` (Developer ID Application, team `D4UZU32UN9`)
- `MACOS_COMMUNICATION_PROFILE_BASE64` · `dev.yonder.desktop` Developer ID profile
- `ASC_API_ISSUER_ID`, `ASC_API_KEY_ID`, `ASC_API_PRIVATE_KEY_BASE64` · `ios-release`, `testflight-status`, `desktop-release`
- `TAURI_UPDATER_PUBKEY`, `TAURI_UPDATER_PRIVATE_KEY`, `TAURI_UPDATER_KEY_PASSWORD` · `desktop-release` (independent of OS signing)
- `DEPLOY_SSH_KEY` · `web-deploy` (restricted key; see `docs/operations/web-deploy.md`)
- `YONDER_MINI_SUBSCRIBE_TEMPLATE_ID` · WeChat one-time subscription (disabled unless set)

Repository variables:

- `YONDER_RELEASE_OSS_BUCKET`, `YONDER_RELEASE_OSS_ENDPOINT`: set together at cutover (physical bucket + direct HTTPS origin, no trailing slash). Default unset: `yonder-release` (Hangzhou). Public URLs stay `https://dl.zethai.cn`. Rollback: unset both and restore old OSS credentials.
- `DESKTOP_REQUIRE_OS_CODE_SIGNING=true`: set before public production distribution (fails desktop job before upload if OS signing fails).
- `WINDOWS_SIGNING_CERTIFICATE_THUMBPRINT` (40-hex in `Cert:\CurrentUser\My`), `WINDOWS_SIGNING_TIMESTAMP_URL` (RFC 3161, prefer HTTPS).
- `WINDOWS_SIGNING_RUNNER`: dedicated runner label inside an org runner group restricted to this repo and `GoYonderTogether/yonder-client/.github/workflows/desktop-release.yml@refs/heads/main`.

## Signing & Update Constraints

- **Tauri updater**: keep private key/password stable and never commit; shipped apps cannot verify a different public key. Local/CI builds without keys disable the updater.
- **Windows Authenticode**: use a new release version when migrating so existing versions keep artifact hashes. Verify clean install with `require_authenticode=true` (`expected_signer_thumbprint` for prior certs), plus browser download with Windows/360 SmartScreen.
- **Android updater**: `min_supported_version` (manual `android-release.yml` input on initial candidate; `<=` release version; default `null`, preserved by promotion) warns without blocking. User must allow app installs and confirm; refuses different signing certificate.
- **Web / iOS**: no in-app updater.

## Verification

Run `npm run check` and `node scripts/release/changelog.mjs --check`. Test a downloaded Mac installer and upgrade an existing Windows installation. Signing alone cannot establish installability. Without an updater key, report the update check as unavailable. Older builds require a manual installation of an updater-enabled release.

Match the receipt’s tag, commit, bundle ID, version and build before retrying review. Check tester membership and the latest invitation before changing access.

## Notification Acceptance

Record tag, build number, and installation. Separate OS permission, session registration, provider acceptance, and display. Exclude tokens, subscription URLs, device IDs, and personal messages from logs/screenshots.

- **Bot portraits**: check `com.apple.developer.usernotifications.communication`. iOS extension (`<bundle-id>.notifications`) uses bundled artwork only (no private downloads). Without signing support, verify ordinary delivery and mark portrait unavailable. Check hidden previews omit identifying details and taps open the intended conversation/task.
- **iOS Live Activities**: verify production APNs on app and `RecordingWidget.appex` in archive and IPA; audio capture must continue with Live Activities disabled.
- **iOS system sharing** requires a matching `<bundle-id>.share` provisioning profile in `IOS_SHARE_PROVISIONING_PROFILE_BASE64` for the main distribution app. Enable `group.<bundle-id>.share` on both targets and allow the team's `<bundle-id>.share-auth` keychain group. Check the archive and exported IPA for `ShareExtension.appex`. A build that omits the extension cannot accept system shares. On a signed phone, share a URL, a map pin and files from another app. Check the primary bot name, cancel without sending, then confirm once. Repeat offline and after token expiry. Reopen the app and check for one receipt in the original conversation. Verify sign-out clears pending content and suggestions for that account. iOS controls recipient suggestions and ordering.
- **Android / Web / Desktop / Connectors**: test Android with/without Google Play services (mark unverified if config missing); subscribe Web/iOS Home Screen via direct gesture (disable must persist across reconnect); test desktop background, blocked/restored permission, muted conversation, hidden preview; previously authorized device connectors must stop answering after disconnect or account switch.

## Ready Gates & Guards

- **macOS / Windows**: `https://dl.zethai.cn/desktop/{darwin,windows}.json` after signature + public byte verification; macOS checks notarization staples and `spctl -t open --context context:primary-signature` on the dmg.
- **Android**: `https://dl.zethai.cn/android/latest.json` (APK size, SHA-256, `apksigner verify --print-certs` release key, and fixed alias).
- **Web**: live origin `/version.json` and nginx `build-version.json` match version and commit.
- **iOS**: `Info.plist` requires `ITSAppUsesNonExemptEncryption=false`; ready only when confirmed in App Store Connect (processing, review, expiry) or installed via TestFlight by a member of the target group.
- **Code guards**: run `npm run check` (`changelog.mjs --check`); `CHANGELOG.md` required; keep `#[cfg_attr(mobile, tauri::mobile_entry_point)]` in `lib.rs`; Android `--rebuild` allows equal `versionCode` only (`--repair` requires identical digest); `windows-install-check.yml` needs `GH_REPO: ${{ github.repository }}`.

## 本机直装到 iPhone（不经过 TestFlight）

仅用于 TestFlight 异常时本机调试；**只用于自己这台设备**，无生产 APNs、不上传、不占用 Apple 构建号、不能替代 TestFlight 分发与验收。

```sh
scripts/dev/ios-install.sh                          # 查设备、已装版本、最新构建号
scripts/dev/ios-install.sh install                  # 构建并安装到默认真机
scripts/dev/ios-install.sh install --launch --device 17pro
```

前置条件：手机解锁信任本机并开启开发者模式；Xcode 登录团队 `D4UZU32UN9`；`rustup` 安装 `1.99.0` 工具链（Homebrew `cargo` 缺少 iOS std）。

`UPLOAD SUCCEEDED` 和 Delivery UUID 只证明上传成功。内测账号停在 `INVITED` 或外测审核未恢复时，不能宣称已可安装。直装走 `IOS_SIGNING_STYLE=development` 和 Apple Development 证书，仅验证开发构建。
