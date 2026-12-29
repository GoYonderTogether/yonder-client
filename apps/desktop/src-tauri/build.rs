mod build_alarms;

#[cfg(feature = "internal-admin")]
fn internal_admin() {
    use sha2::{Digest, Sha256};
    use std::env::var;
    for key in ["TAURI_YONDER_INTERNAL_ORIGIN", "TAURI_YONDER_INTERNAL_ID", "YONDER_INTERNAL_DESKTOP_ID"] {
        println!("cargo:rerun-if-env-changed={key}");
    }
    let origin = var("TAURI_YONDER_INTERNAL_ORIGIN").expect("missing isolated origin");
    let authority = origin.strip_prefix("https://").expect("HTTPS required");
    let (host, port) = authority.split_once(':').unwrap_or((authority, "443"));
    assert!(port.parse::<u16>().is_ok_and(|p| p > 0));
    assert!(host.contains('.') && host.bytes().any(|b| b.is_ascii_lowercase()));
    assert!(host.split('.').all(|part| !part.is_empty() &&
        part.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')));
    for domain in ["yonderbot.net", "zethai.cn"] {
        assert!(host != domain && !host.ends_with(&format!(".{domain}")));
    }
    let platform = var("CARGO_CFG_TARGET_OS").unwrap();
    let prefix = match platform.as_str() {
        "android" => "net.yonderbot.app",
        "ios" => "dev.yonder.ios",
        "macos" | "windows" => "dev.yonder.desktop",
        _ => panic!("unsupported internal platform"),
    };
    let scope = format!("{:x}", Sha256::digest(origin.as_bytes()));
    let id = format!("{prefix}.internal.x{}", &scope[..16]);
    assert_eq!(var("TAURI_YONDER_INTERNAL_ID").as_deref(), Ok(id.as_str()));
    if platform != "android" {
        assert_eq!(var("YONDER_INTERNAL_DESKTOP_ID").as_deref(), Ok(id.as_str()));
    }
    println!("cargo:rustc-env=INTERNAL_APP_ID={id}");
    println!("cargo:rustc-env=INTERNAL_API_ORIGIN={origin}");
}

fn main() {
    println!("cargo:rustc-check-cfg=cfg(wechat_sdk)");
    // Only the configured platform project includes the SDK and callback entry points.
    let bridge = match std::env::var("CARGO_CFG_TARGET_OS").as_deref() {
        Ok("android") => Some("gen/android/app/src/main/java/net/yonderbot/app/YonderWechatPlugin.kt"),
        Ok("ios") => Some("gen/apple/Sources/YonderWechat.mm"),
        _ => None,
    };
    if let Some(path) = bridge {
        println!("cargo:rerun-if-changed={path}");
        if std::path::Path::new(path).is_file() {
            println!("cargo:rustc-cfg=wechat_sdk");
        }
    }
    #[cfg(feature = "internal-admin")]
    internal_admin();
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("android") {
        // Fail at link time instead of crashing when Android loads the app library.
        println!("cargo:rustc-link-arg-cdylib=-Wl,--no-undefined");
    }
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=../apple/MacQuickLook.mm");
        println!("cargo:rustc-link-lib=framework=Quartz");
        println!("cargo:rerun-if-changed=../apple/MacPermissions.mm");
        println!("cargo:rerun-if-changed=../apple/QQMailSecureField.mm");
        println!("cargo:rerun-if-changed=../apple/SelectedNote.mm");
        println!("cargo:rerun-if-changed=../apple/AppleNoteText.h");
        println!("cargo:rerun-if-changed=../apple/AppleMusic.mm");
        println!("cargo:rerun-if-changed=../apple/AppleMail.mm");
        println!("cargo:rerun-if-changed=../apple/AppleMailAttachments.h");
        println!("cargo:rerun-if-changed=../apple/AppleMailDraftText.h");
        println!("cargo:rerun-if-changed=../apple/MacConnectorEvents.h");
        println!("cargo:rerun-if-changed=../apple/AppleVoiceMemos.mm");
        println!("cargo:rerun-if-changed=../apple/VoiceMemosAccess.h");
        println!("cargo:rerun-if-changed=../apple/AppleResourceAttachment.h");
        println!("cargo:rerun-if-changed=../apple/DesktopControl.mm");
        println!("cargo:rustc-link-lib=framework=AVFoundation");
        println!("cargo:rustc-link-lib=framework=CoreServices");
        println!("cargo:rustc-link-lib=framework=ServiceManagement");
        println!("cargo:rustc-link-lib=framework=UniformTypeIdentifiers");
        println!("cargo:rustc-link-lib=framework=CoreGraphics");
        println!("cargo:rustc-link-lib=framework=ApplicationServices");
        println!("cargo:rustc-link-lib=framework=ImageIO");
        println!("cargo:rustc-link-lib=sqlite3");
        cc::Build::new()
            .cpp(true)
            .flag("-fobjc-arc")
            .file("../apple/MacQuickLook.mm")
            .file("../apple/MacPermissions.mm")
            .file("../apple/QQMailSecureField.mm")
            .file("../apple/SelectedNote.mm")
            .file("../apple/AppleMusic.mm")
            .define("YONDER_MAIL_ATTACHMENTS", "1")
            .file("../apple/AppleMail.mm")
            .file("../apple/AppleVoiceMemos.mm")
            .file("../apple/DesktopControl.mm")
            .compile("yonder_macos");
    }
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("ios") {
        build_alarms::build();
        println!("cargo:rerun-if-changed=../apple/AppleSelectedDirectory.mm");
        println!("cargo:rerun-if-changed=../apple/AppleSelectedDirectory.h");
        println!("cargo:rerun-if-changed=../apple/AppleResourceAttachment.h");
        cc::Build::new().cpp(true).flag("-std=c++17").flag("-fobjc-arc")
            .file("../apple/AppleSelectedDirectory.mm").compile("yonder_ios_directory");
        println!("cargo:rerun-if-changed=../apple/DeviceDownload.mm");
        println!("cargo:rerun-if-changed=../apple/KeyboardFollow.mm");
        println!("cargo:rerun-if-changed=../apple/AppleMusicIOS.mm");
        println!("cargo:rerun-if-changed=../apple/AppleMusicIdentity.h");
        println!("cargo:rustc-link-lib=framework=MediaPlayer");
        println!("cargo:rerun-if-changed=../apple/ChatAttachmentPicker.mm");
        println!("cargo:rerun-if-changed=../apple/LocationSamples.mm");
        println!("cargo:rerun-if-changed=../apple/ChatPhotoFit.h");
        println!("cargo:rerun-if-changed=../apple/ChatMicrophone.mm");
        println!("cargo:rustc-link-lib=framework=AudioToolbox");
        println!("cargo:rustc-link-lib=framework=Intents");
        println!("cargo:rerun-if-changed=../apple/IosKeychain.mm");
        println!("cargo:rerun-if-changed=../apple/LiquidGlassIOS.mm");
        println!("cargo:rerun-if-changed=../apple/ApplePhotoCopyUploader.mm");
        println!("cargo:rerun-if-changed=../apple/NativeFileViewer.mm");
        println!("cargo:rustc-link-lib=framework=AVFoundation");
        println!("cargo:rustc-link-lib=framework=AVKit");
        println!("cargo:rustc-link-lib=framework=QuickLook");
        println!("cargo:rustc-link-lib=framework=PhotosUI");
        println!("cargo:rustc-link-lib=framework=ImageIO");
        println!("cargo:rustc-link-lib=framework=Security");
        println!("cargo:rustc-link-lib=framework=UniformTypeIdentifiers");
        println!("cargo:rustc-link-lib=framework=BackgroundTasks");
        cc::Build::new()
            .cpp(true)
            .flag("-fobjc-arc")
            .file("../apple/DeviceDownload.mm")
            .file("../apple/KeyboardFollow.mm")
            .file("../apple/AppleMusicIOS.mm")
            .file("../apple/ChatAttachmentPicker.mm")
            .file("../apple/LocationSamples.mm")
            .file("../apple/ChatMicrophone.mm")
            .file("../apple/IosKeychain.mm")
            .file("../apple/LiquidGlassIOS.mm")
            .file("../apple/ApplePhotoCopyUploader.mm")
            .file("../apple/NativeFileViewer.mm")
            .compile("yonder_iphone_ui");
    }
    if matches!(
        std::env::var("CARGO_CFG_TARGET_OS").as_deref(),
        Ok("ios" | "macos")
    ) {
        println!("cargo:rerun-if-changed=../apple/ApplePlaceSearch.mm");
        println!("cargo:rerun-if-changed=../apple/PlaceReminder.mm");
        println!("cargo:rustc-link-lib=framework=MapKit");
        println!("cargo:rustc-link-lib=framework=CoreLocation");
        println!("cargo:rerun-if-changed=../apple/Notifications.mm");
        println!("cargo:rerun-if-changed=../apple/DeviceName.mm");
        println!("cargo:rerun-if-changed=../apple/CredentialPaste.mm");
        println!("cargo:rerun-if-changed=../apple/AppleCalendar.mm");
        println!("cargo:rerun-if-changed=../apple/AppleContacts.mm");
        println!("cargo:rerun-if-changed=../apple/AppleReminders.mm");
        println!("cargo:rerun-if-changed=../apple/AppleReminderCreate.h");
        println!("cargo:rerun-if-changed=../apple/AppleMusicLibrary.h");
        println!("cargo:rerun-if-changed=../apple/AppleMusicLibrary.mm");
        println!("cargo:rerun-if-changed=../apple/AppleContactWrites.mm");
        println!("cargo:rerun-if-changed=../apple/AppleContactFields.h");
        println!("cargo:rerun-if-changed=../apple/AppleWriteConfirm.h");
        println!("cargo:rerun-if-changed=../apple/WebMediaText.mm");
        println!("cargo:rerun-if-changed=../apple/ApplePhotos.mm");
        println!("cargo:rerun-if-changed=../apple/ApplePhotoContext.h");
        println!("cargo:rerun-if-changed=../apple/ApplePhotoDeltaState.h");
        println!("cargo:rerun-if-changed=../apple/AppleResourceBridge.h");
        println!("cargo:rustc-link-lib=framework=EventKit");
        println!("cargo:rustc-link-lib=framework=Contacts");
        println!("cargo:rustc-link-lib=framework=Photos");
        println!("cargo:rustc-link-lib=framework=Vision");
        println!("cargo:rustc-link-lib=framework=UserNotifications");
        if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
            println!("cargo:rustc-link-lib=framework=SystemConfiguration");
            println!("cargo:rustc-link-lib=framework=CFNetwork");
            println!("cargo:rerun-if-changed=../apple/WebProviderRoute.mm");
            cc::Build::new()
                .cpp(true)
                .flag("-fobjc-arc")
                .file("../apple/WebProviderRoute.mm")
                .compile("yonder_web_provider_route");
            println!("cargo:rustc-link-lib=framework=Intents");
            println!("cargo:rustc-link-lib=framework=Security");
            println!("cargo:rustc-link-lib=framework=ImageIO");
        }
        cc::Build::new()
            .cpp(true)
            .flag("-fobjc-arc")
            .file("../apple/ApplePlaceSearch.mm")
            .file("../apple/PlaceReminder.mm")
            .file("../apple/Notifications.mm")
            .file("../apple/DeviceName.mm")
            .file("../apple/CredentialPaste.mm")
            .file("../apple/AppleCalendar.mm")
            .file("../apple/AppleContacts.mm")
            .define("YONDER_CONFIGURED_REMINDERS", "1")
            .file("../apple/AppleReminders.mm")
            .file("../apple/AppleMusicLibrary.mm")
            .file("../apple/AppleContactWrites.mm")
            .file("../apple/WebMediaText.mm")
            .file("../apple/ApplePhotos.mm")
            .compile("yonder_apple");
    }
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .plugin(
                "android-update",
                tauri_build::InlinedPlugin::new()
                    .commands(&["latest", "versionCode", "downloadAndInstall", "download", "install"])
                    .default_permission(tauri_build::DefaultPermissionRule::AllowAllCommands),
            )
            .plugin(
                "yonder-android-resources",
                tauri_build::InlinedPlugin::new()
                    .commands(&[
                        "statuses",
                        "prepare",
                        "openSettings",
                        "authorize",
                        "revoke",
                        "ready",
                        "execute",
                        "cancel",
                        "locationSamples",
                        "configurePhotoCopySync",
                        "syncPhotoCopies",
                        "photoCopySyncStatus",
                        "clearPhotoCopySync",
                    ])
                    .default_permission(tauri_build::DefaultPermissionRule::AllowAllCommands),
            )
            .plugin(
                "yonder-mac-permissions",
                tauri_build::InlinedPlugin::new()
                    .commands(&[
                        "permission_status",
                        "open_settings",
                        "request_microphone",
                        "login_item_status",
                        "set_login_item",
                    ])
                    .default_permission(tauri_build::DefaultPermissionRule::AllowAllCommands),
            )
            .plugin(
                "yonder-apple-resources",
                tauri_build::InlinedPlugin::new()
                    .commands(&[
                        "statuses",
                        "request_permission",
                        "open_settings",
                        "activate",
                        "reset",
                        "authorize",
                        "revoke",
                        "ready",
                        "execute",
                        "execute_attachment",
                        "cancel",
                        "configure_photo_copy_sync",
                        "sync_photo_copies",
                        "photo_copy_sync_status",
                        "clear_photo_copy_sync",
                    ])
                    .default_permission(tauri_build::DefaultPermissionRule::AllowAllCommands),
            )
            .plugin(
                "yonder-device-info",
                tauri_build::InlinedPlugin::new()
                    .commands(&["system_name", "installation_id"])
                    .default_permission(tauri_build::DefaultPermissionRule::AllowAllCommands),
            )
            .plugin(
                "yonder-wechat",
                tauri_build::InlinedPlugin::new().commands(&["available", "share", "auth_app_id", "authorize", "pay_app_id", "pay"]),
            )
            .plugin(
                "yonder-system-share",
                tauri_build::InlinedPlugin::new().commands(&["share_text"]),
            )
            .plugin(
                "yonder-web-media",
                tauri_build::InlinedPlugin::new()
                    .commands(&[
                        "ready",
                        "fetch_public",
                        "process_media",
                        "export_media",
                        "cancel",
                        "clear_media",
                    ])
                    .default_permission(tauri_build::DefaultPermissionRule::AllowAllCommands),
            )
            .plugin(
                "yonder-device-download",
                tauri_build::InlinedPlugin::new().commands(&["open", "share", "copy"]),
            )
            .plugin(
                "yonder-image-preview-download",
                tauri_build::InlinedPlugin::new().commands(&["save", "check"]),
            )
            .plugin(
                "yonder-ios-chat-attachments",
                tauri_build::InlinedPlugin::new()
                    .commands(&[
                        "photo_access",
                        "photo_albums",
                        "photo_page",
                        "photo_thumbnail",
                        "manage_photo_access",
                        "pick",
                        "take",
                        "release",
                    ])
                    .default_permission(tauri_build::DefaultPermissionRule::AllowAllCommands),
            )
            .plugin(
                "yonder-notifications",
                tauri_build::InlinedPlugin::new()
                    .commands(&[
                        "request_permission",
                        "permission_status",
                        "push_registration",
                        "open_settings",
                        "set_badge_count",
                        "set_active_conversation",
                        "take_open",
                        "show_desktop",
                        "dismiss_desktop",
                        "prepare_place_reminder",
                        "schedule_place_reminder",
                        "place_reminder_pending",
                        "cancel_place_reminder",
                        "prepare_location",
                        "current_location",
                        "location_samples",
                        "search_places",
                        "registerListener",
                        "removeListener",
                    ])
                    .default_permission(tauri_build::DefaultPermissionRule::AllowAllCommands),
            )
            .plugin(
                "yonder-ios-keychain",
                tauri_build::InlinedPlugin::new()
                    .commands(&[
                        "get_refresh_token",
                        "set_refresh_token",
                        "set_share_destination",
                        "donate_share_recipient",
                    ])
                    .default_permission(tauri_build::DefaultPermissionRule::AllowAllCommands),
            )
            .plugin(
                "yonder-ios-glass",
                tauri_build::InlinedPlugin::new()
                    .commands(&["sync_tab_bar"])
                    .default_permission(tauri_build::DefaultPermissionRule::AllowAllCommands),
            ),
    )
    .expect("failed to run tauri-build")
}
