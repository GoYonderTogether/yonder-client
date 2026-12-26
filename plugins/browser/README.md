# Yonder browser integration (local development)

Default Mac integration builds use the [official store extension](https://chromewebstore.google.com/detail/hhcmgoofomhgciiibhipgmgkgnoenaoi). Leave `YONDER_CHROME_EXTENSION_ID` unset. Chrome updates the extension. Stage both verified helpers with `node stage-macos.mjs aarch64-apple-darwin CURRENT_TGZ NEW_DIR PREVIOUS_TGZ` and pass the generated config to Tauri. Use CLI releases 0.7.1 and 0.7.0 respectively. Never install these globally. A compatible existing local service takes precedence. Only a Yonder-owned helper may be replaced on startup failure. Protocol 2.1 is verified. A mismatched protocol, another service occupying the port or a pairing failure is not permission to weaken authentication.

For a local regression, set `YONDER_TEST_BSK` to the absolute staged bsk path and run the ignored official tests. The existing Chrome check is read-only and requires the owner's consent. These checks exercise service selection, not Bot task execution.

## Optional separate Yonder extension

The extension and CLI use [BrowserSkill 0.7.1](https://github.com/Tencent/BrowserSkill/releases/tag/cli-v0.7.1). Keep its MIT notice with both artifacts. The extension uses the debugger permission. This is an opt-in integration build. No production store ID is configured.

- Run `node build.mjs SOURCE_TGZ NEW_DIR` with the source archive named in the script. The output is an unsigned store upload candidate. Never ask end users to enable developer mode.
- Run `node stage-macos.mjs aarch64-apple-darwin CLI_TGZ NEW_DIR` or use `x86_64-apple-darwin` for Intel. The script checks the release archive and stages the helper, license and an optional Tauri config overlay. Run `node verify.mjs NEW_DIR/bsk` with a local Rust toolchain and cached dependencies. This test uses a temporary identity, native messaging frames and the real helper on loopback. It does not install a browser extension.
- For a future signed Mac build, pass the generated overlay via Tauri's `--config` and set `YONDER_CHROME_EXTENSION_ID` at compile time to the actual Yonder store ID. Include the helper in nested code signing and verify the resulting application before distribution. Do not substitute the upstream ID. The native host is the desktop executable. Only the authorized computer-control grant can start its companion. Selecting a task browser or invoking browser tools still needs end-to-end integration.

No store upload, host registration in a personal profile, or release is part of these tests.
