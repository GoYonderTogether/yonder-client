# Releases

Commit each verified change and push it to `main`. Confirm that the remote branch contains it. For an authorized release, set `VERIFIED_MAIN_SHA` to the full 40-character commit ID you tested. Dispatch from `main` with that exact SHA. By default, if the remote tip moves, review and test the new candidate before retrying. For an explicitly fixed full beta, add `-f pinned_beta=true` with the original main SHA. This requires a first-parent main commit since the latest version and green CI on that exact SHA. The tag stays on the version commit based on the chosen source. The workflow merges the version changes into current main atomically with the tag, stopping on conflicts or an intervening release. The workflow pushes the version commit and tag atomically before publishing. Ordinary pushes do not publish. Build only from the pushed release commit and promote its verified artifacts. Default publishes **beta** only; production serves both channels from the same backend and database.

```sh
gh workflow run release.yml --ref main -f expected_sha="$VERIFIED_MAIN_SHA"                    # day-to-day beta
gh workflow run promote-stable.yml --ref main -f tag=v0.3.26112813                           # promote accepted candidate
gh workflow run release.yml --ref main -f stable_only=true -f expected_sha="$VERIFIED_MAIN_SHA" # stage stable without touching beta
gh workflow run promote-stable.yml --ref main -f tag="$RELEASE_TAG"                          # promote staged draft
```

## Channel Rules & Constraints

The app name is 小未 in every locale. Keep the existing bundle identifiers and download keys. The macOS disk image contains `小未.app`. The release workflow maps the desktop installers and update archive to the existing `Yonder_*` and `Yonder.app.tar.gz` names so older clients can find updates.

- **Promote requirements**: green tag CI, signed macOS/Windows/Android artifacts, matching Web snapshot still retained. Reuses exact candidate bytes, advances stable updates and public Web root, sets GitHub Latest, and requests TestFlight Beta App Review.
- **Android stable hotfix** requires a stable draft on main, green tag CI and a successful signed Android workflow on that tag. Run `gh workflow run promote-android-manifest.yml --ref main -f version="$VERSION"` with the version without `v`. Verify the release certificate and digest before dispatch. Check the fixed APK URL and stable manifest afterwards. The release stays a draft and other channels stay unchanged.
- **Stable-only draft**: stages signed packages and Web snapshot as a GitHub draft, starts CI on the exact tag; builds no iOS package and sends no invitations until promotion.
- **Migrations**: must keep supported clients and the rollback backend compatible with the production database.
- **Beta opt-in**: operators grant **启用测试版** in account detail using the dedicated beta credential. **接收测试版** in **检查更新** opts the account in; revoking eligibility clears beta selection without affecting stored product data. Pre-setting stable builds need `/beta/me/about?beta-setup=1` or the signed beta installer first.
- **Retention**: Web executor keeps the newest 5 snapshots plus current/previous for both channels. `retain-native.yml` (OSS read/list/delete scoped to release bucket; preview with `apply` off) keeps 3 newest stable releases (all 3 native installers), 2 newest native betas (from versioned manifests across all targets, including promoted candidates), currently served update/Web versions, fixed URLs, and in-progress releases.
- **Approvals**: App Store publication and WeChat publication require separate approval.
- **Versions**: `0.<minor>.<YYMMDDNN>` (`minor` in root `package.json`). Android `versionCode` = `YYMMDDNN`. iOS keeps the same marketing version; internal build is `YYMMDDNN`, stable-promoted external build is `YYMMDDNN.1` (pinned via `bundle.iOS.bundleVersion`; `tauri ios build --build-number` appends rather than replaces).

## Flow & Workflows

`release.yml` requires the verified SHA to match both the dispatch and checkout of `main` (beta waits for source CI, stable drafts can opt in with `require_ci=true`), bumps versions, updates `CHANGELOG.md`, builds Web, atomically pushes commit+tag (beta Release is prerelease, never Latest), dispatches tag CI, builds candidates, deploys `/beta/` Web, and updates beta manifests after verification.

- `ci.yml`: aggregate `CI` check.
- `release.yml`: tag, changelog, beta prerelease or stable candidate draft.
- `desktop-release.yml` / `android-release.yml`: signed packages (+ beta manifests on beta).
- `ios-release.yml`: TestFlight delivery.
- `web-deploy.yml`: stage Web snapshot for stable or deploy `/beta/`.
- `promote-stable.yml`: stable Web, OSS, GitHub Latest, TestFlight Beta App Review.
- `retain-native.yml`: prune superseded native OSS files.
- `windows-install-check.yml`: Authenticode and clean Windows install/launch (`yonder-desktop.exe`, not `productName`).
- `auto-release.yml`: manual, no publication.

## TestFlight & Failure Recovery

- Regular beta uploads Internal Only (`YYMMDDNN`). Promotion builds `YYMMDDNN.1` from promoted commit, saves `testflight-upload.json`, and submits Beta App Review for existing **公测** group (preserve existing public link and 100-person limit).
- Announce TestFlight only after the intended build is available and a non-team device can join and install (Apple may accept review while the public link refuses new testers). Never use a public Release IPA as fallback.
- **Retry `promote-stable.yml`**: safe to rerun with the same tag if a later step fails.
- **Review job failed**: rerun only that job using `testflight-upload.json`. If upload status is uncertain, check before re-uploading:

  ```sh
  gh workflow run testflight-status.yml --ref main -f bundle_id=net.yonderbot.app -f build_number=26121501.1
  ```
- **Interrupted before publish**: rerun same tag.
- **Published Android APK missing from OSS**: reuse existing GitHub asset (verifies SHA-256, signature, embedded version):

  ```sh
  gh workflow run android-release.yml --ref main -f version="$VERSION" -f expected_commit="$RELEASE_SHA" -f reuse_signed_apk=true
  ```
- **Changed source or already-published signed bytes**: publish a new beta (TestFlight also requires a new build number after upload).

## Secrets & Repository Variables

Name / Used by / Scope

- `GITHUB_TOKEN` · Built-in; all workflows
- `ALIBABA_CLOUD_ACCESS_KEY_ID`, `ALIBABA_CLOUD_ACCESS_KEY_SECRET` · `desktop-release`, `android-release`, `promote-stable`, `retain-native` (Hangzhou OSS, V4 signing)
- `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` · `android-release`
- `YONDER_FIREBASE_ANDROID_CONFIG_BASE64` · Android client config (`net.yonderbot.app`); no service-account files
- `IOS_DISTRIBUTION_CERT_P12_BASE64`, `IOS_DISTRIBUTION_CERT_PASSWORD`, `IOS_PROVISIONING_PROFILE_BASE64`, `IOS_TEAM_ID` · `ios-release`
- `IOS_NOTIFICATION_PROVISIONING_PROFILE_BASE64` · `<bundle-id>.notifications` App Store profile
- `IOS_RECORDING_PROVISIONING_PROFILE_BASE64` · Optional `net.yonderbot.app.recording` profile (falls back to ASC automation)
- `MACOS_CERTIFICATE_P12_BASE64`, `MACOS_CERTIFICATE_PASSWORD`, `MACOS_SIGNING_IDENTITY` · `desktop-release` (Developer ID Application, team `D4UZU32UN9`)
- `MACOS_COMMUNICATION_PROFILE_BASE64` · `dev.yonder.desktop` Developer ID profile
- `ASC_API_ISSUER_ID`, `ASC_API_KEY_ID`, `ASC_API_PRIVATE_KEY_BASE64` · `ios-release`, `promote-stable`, `testflight-status`, `desktop-release`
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

- **macOS / Windows**: `https://dl.zethai.cn/[beta/]desktop/{darwin,windows}.json` after signature + public byte verification; macOS checks notarization staples and `spctl -t open --context context:primary-signature` on the dmg.
- **Android**: `https://dl.zethai.cn/[beta/]android/latest.json` (APK size, SHA-256, `apksigner verify --print-certs` release key; stable also checks fixed alias).
- **Web**: live origin `/[beta/]version.json` and nginx `build-version.json` match version and commit.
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
