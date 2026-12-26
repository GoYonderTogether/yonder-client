use tauri::Manager;

#[cfg(any(target_os = "ios", target_os = "macos"))]
mod apple_resources;

mod device_download;
mod web_navigation;
#[cfg(desktop)]
mod image_preview_download;
mod device_info;
#[cfg(desktop)]
mod device_model;
#[cfg(desktop)]
mod device_model_http;
#[cfg(desktop)]
mod device_model_sse;
#[cfg(desktop)]
mod local_model_commands;
#[cfg(desktop)]
mod local_model_config;

#[cfg(desktop)]
mod chatgpt_oauth;
#[cfg(desktop)]
mod chatgpt_inference;
#[cfg(desktop)]
mod chatgpt_provider;
#[cfg(desktop)]
mod chatgpt_provider_http;
#[cfg(desktop)]
mod chatgpt_provider_store;
#[cfg(desktop)]
mod chatgpt_relay;

#[cfg(desktop)]
mod desktop_credentials;
#[cfg(desktop)]
mod desktop_bot_mcp;
#[cfg(desktop)]
mod desktop_bot_mcp_check;
#[cfg(desktop)]
mod desktop_bot_mcp_http;
#[cfg(desktop)]
mod desktop_bot_mcp_tools;
#[cfg(desktop)]
mod host_bridge;
mod lan_direct;
mod native_file_viewer;

#[cfg(target_os = "ios")]
mod ios_chat_attachments;
#[cfg(target_os = "ios")]
mod ios_chat_microphone;
mod notifications;

#[cfg(target_os = "macos")]
mod mac_permissions;
#[cfg(target_os = "macos")]
mod qq_mail_macos;

#[cfg(desktop)]
mod contact_window;

#[cfg(desktop)]
mod desktop_tray;
#[cfg(desktop)]
mod desktop_update;

#[cfg(any(target_os = "macos", windows))]
mod external_preview;
#[cfg(any(target_os = "macos", windows))]
mod browser_skill;
#[cfg(any(target_os = "macos", windows))]
mod task_browser;
#[cfg(any(target_os = "macos", windows))]
mod task_browser_bsk;
#[cfg(any(target_os = "macos", windows))]
mod task_browser_commands;
#[cfg(any(target_os = "macos", windows))]
mod task_browser_platform;

#[cfg(desktop)]
mod connector_tools;
/// A connector package the owner's Bot wrote for this device (20261128-people-archive 03, 03b).
#[cfg(desktop)]
mod custom_connector_commands;
#[cfg(desktop)]
mod custom_connector_runner;
#[cfg(desktop)]
mod custom_connector_store;
#[cfg(desktop)]
mod custom_connectors;
#[cfg(desktop)]
mod desktop;
#[cfg(desktop)]
mod desktop_command;
#[cfg(target_os = "macos")]
mod desktop_macos;
#[cfg(windows)]
mod desktop_windows;
#[cfg(desktop)]
mod local_chat_copy;
#[cfg(desktop)]
mod local_files;
#[cfg(desktop)]
mod local_files_access;
#[cfg(desktop)]
mod local_files_grep;
#[cfg(desktop)]
mod local_files_grep_file;
#[cfg(desktop)]
mod local_files_mutations;
#[cfg(windows)]
mod local_files_mutations_windows;
#[cfg(desktop)]
mod local_files_operations;
#[cfg(desktop)]
mod local_files_read;
#[cfg(all(desktop, test))]
#[path = "local_files_read_test.rs"]
mod local_files_read_test;
#[cfg(desktop)]
mod local_files_scan;

#[cfg(desktop)]
mod provider_relay;
#[cfg(any(desktop, target_os = "ios"))]
mod local_files_store;
#[cfg(desktop)]
mod local_files_text;

#[cfg(desktop)]
mod shell;
#[cfg(desktop)]
mod shell_elevation;
#[cfg(windows)]
mod shell_elevation_windows;
#[cfg(desktop)]
mod shell_job;
#[cfg(desktop)]
mod shell_jobs;
#[cfg(desktop)]
mod shell_process;
#[cfg(windows)]
mod shell_process_windows;
#[cfg(desktop)]
mod shell_runner;
#[cfg(test)]
mod shell_test_support;

// yonder-env: the runtime (Python, Node, Playwright, LibreOffice, scripts) for document artifacts.
#[cfg(desktop)]
mod env_archive;
#[cfg(desktop)]
pub mod env_cli;
#[cfg(desktop)]
mod env_commands;
#[cfg(windows)]
mod env_console;
#[cfg(desktop)]
mod env_deb;
#[cfg(desktop)]
mod env_doctor;
#[cfg(desktop)]
mod env_download;
#[cfg(desktop)]
mod env_install;
#[cfg(desktop)]
mod env_manifest;
#[cfg(desktop)]
mod env_paths;
#[cfg(desktop)]
mod env_scripts;
#[cfg(desktop)]
mod env_shims;
#[cfg(desktop)]
mod env_store;
#[cfg(all(desktop, test))]
mod env_test_support;

#[cfg(target_os = "macos")]
mod selected_note;

#[cfg(target_os = "android")]
mod android_update;

#[cfg(feature = "internal-admin")]
mod internal_admin;
#[cfg(target_os = "ios")]
mod ios_keychain;
#[cfg(target_os = "ios")]
mod ios_liquid_glass;
#[cfg(target_os = "ios")]
mod keyboard_ios;

/// Bring up the shell window. The window is declared in `tauri.conf.json` and loads the bundled
/// web build (apps/web/dist); there is nothing to resolve at runtime.
///
/// `mobile_entry_point` is what the generated iOS/Android projects link against: without it the
/// staticlib has no `main` for the mobile runtime and the Xcode "Build Rust Code" phase fails with
/// "does not include required runtime symbols". It is a no-op on desktop, where `src/main.rs`
/// calls `run()` directly.
///
/// On desktop the refresh token is kept in the OS credential store; see
/// apps/web/src/lib/keychain.ts for what the mobile shells do instead.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    let meeting_recorder = tauri_plugin_meeting_recorder::init_with_host_tray(desktop_tray::TRAY);
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let meeting_recorder = tauri_plugin_meeting_recorder::init();
    let builder = tauri::Builder::default()
        .plugin(meeting_recorder)
        .plugin(device_info::init());
    #[cfg(any(target_os = "ios", target_os = "macos"))]
    let builder = builder.plugin(apple_resources::init());
    #[cfg(target_os = "ios")]
    let builder = builder
        .plugin(ios_chat_attachments::init())
        .plugin(ios_keychain::init())
        .plugin(ios_liquid_glass::init())
        .invoke_handler(tauri::generate_handler![
            #[cfg(feature = "internal-admin")]
            internal_admin::internal_admin,
            web_navigation::open_external_preview_in_browser,
            ios_chat_microphone::prepare_chat_microphone,
            ios_chat_microphone::chat_recording_haptics,
            lan_direct::lan_direct_start,
            lan_direct::lan_direct_stop,
            lan_direct::lan_direct_probe_peers,
            lan_direct::lan_direct_fetch_file_preview,
            native_file_viewer::native_open_remote_media,
            native_file_viewer::native_open_remote_quicklook,
            native_file_viewer::native_open_verified_preview,
            native_file_viewer::native_file_viewer_clear_cache
        ]);
    #[cfg(target_os = "macos")]
    let builder = builder.plugin(mac_permissions::init());
    #[cfg(desktop)]
    let builder = builder.plugin(image_preview_download::init());
    #[cfg(target_os = "android")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        #[cfg(feature = "internal-admin")]
        internal_admin::internal_admin,
        web_navigation::open_external_preview_in_browser,
        lan_direct::lan_direct_start,
        lan_direct::lan_direct_stop,
        lan_direct::lan_direct_probe_peers,
        lan_direct::lan_direct_fetch_file_preview,
        native_file_viewer::native_open_remote_media,
        native_file_viewer::native_open_remote_quicklook,
        native_file_viewer::native_file_viewer_clear_cache
    ]);
    #[cfg(target_os = "android")]
    let builder = builder.plugin(android_update::init()).plugin(
        tauri::plugin::Builder::<tauri::Wry, ()>::new("yonder-android-resources")
            .setup(|_, api| {
                api.register_android_plugin("net.yonderbot.app", "YonderAndroidResourcesPlugin")?;
                Ok(())
            })
            .build(),
    );
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_haptics::init());
    #[cfg(desktop)]
    let builder = builder
        .on_window_event(contact_window::on_window_event)
        .on_window_event(desktop_bot_mcp::on_window_event)
        .on_window_event(host_bridge::on_window_event)
        .on_window_event(desktop_tray::on_window_event)
        .on_window_event(|window, event| {
            #[cfg(any(target_os = "macos", windows))]
            {
                external_preview::on_window_event(window, event);
                if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                    task_browser::clear();
                }
            }
            #[cfg(not(any(target_os = "macos", windows)))]
            let _ = (window, event);
        })
        .manage(desktop_tray::TrayState::default())
        .invoke_handler(tauri::generate_handler![
            #[cfg(feature = "internal-admin")]
            internal_admin::internal_admin,
            #[cfg(target_os = "macos")]
            qq_mail_macos::qq_mail_field_place,
            #[cfg(target_os = "macos")]
            qq_mail_macos::qq_mail_field_clear,
            #[cfg(target_os = "macos")]
            qq_mail_macos::qq_mail_verify,
            #[cfg(any(target_os = "macos", windows))]
            external_preview::open_external_preview,
            #[cfg(any(target_os = "macos", windows))]
            external_preview::set_external_preview_bounds,
            #[cfg(any(target_os = "macos", windows))]
            external_preview::close_external_preview,
            web_navigation::open_external_preview_in_browser,
            #[cfg(any(target_os = "macos", windows))]
            external_preview::standalone::open_external_preview_window,
            #[cfg(any(target_os = "macos", windows))]
            task_browser_commands::task_browser_execute,
            #[cfg(any(target_os = "macos", windows))]
            task_browser_commands::task_browser_cancel,
            #[cfg(any(target_os = "macos", windows))]
            task_browser_commands::task_browser_state,
            #[cfg(any(target_os = "macos", windows))]
            task_browser_commands::task_browser_present,
            #[cfg(any(target_os = "macos", windows))]
            task_browser_commands::task_browser_set_control,
            #[cfg(any(target_os = "macos", windows))]
            task_browser_commands::task_browser_approve_origin,
            #[cfg(any(target_os = "macos", windows))]
            task_browser_commands::task_browser_navigate,
            #[cfg(any(target_os = "macos", windows))]
            task_browser_commands::task_browser_history,
            #[cfg(any(target_os = "macos", windows))]
            task_browser_commands::task_browser_open_in_browser,
            #[cfg(any(target_os = "macos", windows))]
            task_browser_commands::task_browser_stop,
            #[cfg(any(target_os = "macos", windows))]
            task_browser::assist::task_browser_handoff,
            #[cfg(any(target_os = "macos", windows))]
            browser_skill::setup::task_browser_engines,
            #[cfg(any(target_os = "macos", windows))]
            browser_skill::setup::task_browser_connect,
            #[cfg(any(target_os = "macos", windows))]
            browser_skill::setup::task_browser_select_engine,
            desktop_tray::get_desktop_close_behavior,
            desktop_tray::set_desktop_close_behavior,
            desktop_tray::tray_get_activity,
            desktop_tray::tray_publish_activity,
            desktop_tray::tray_panel_action,
            desktop_update::restore_channel_update,
            contact_window::open_add_contacts,
            contact_window::request_main_session,
            contact_window::provide_contacts_session,
            contact_window::contact_added,
            contact_window::close_add_contacts,
            local_files::local_files_activate,
            local_files::local_files_reset,
            local_files::local_files_authorize,
            local_files::local_files_cancel,
            local_files::local_files_revoke,
            local_files::local_files_ready,
            local_files::local_files_execute,
            #[cfg(target_os = "macos")]
            local_files::quicklook::local_files_quicklook,
            #[cfg(target_os = "macos")]
            local_files::quicklook::local_files_preview_large,
            local_chat_copy::local_chat_copy,
            custom_connector_commands::custom_connector_confirm,
            custom_connector_commands::custom_connector_execute,
            custom_connector_commands::custom_connector_cancel,
            custom_connector_commands::custom_connector_poll,
            custom_connector_commands::custom_connector_collect,
            custom_connector_commands::custom_connector_ack,
                        shell::shell_execute,
            shell::shell_cancel,
            env_commands::env_status,
            env_commands::env_ensure,
            env_commands::env_repair,
            desktop_command::desktop_execute,
            provider_relay::provider_relay_bind,
            provider_relay::provider_relay_cancel,
            provider_relay::provider_relay_execute,
            device_model::device_model_activate,
            device_model::device_model_reset,
            desktop_credentials::get_desktop_refresh_token,
            desktop_credentials::set_desktop_refresh_token,
            desktop_bot_mcp::desktop_bot_mcp_start,
            desktop_bot_mcp::desktop_bot_mcp_status,
            desktop_bot_mcp::desktop_bot_mcp_set_account,
            desktop_bot_mcp::desktop_bot_mcp_wants_start,
            desktop_bot_mcp::desktop_bot_mcp_copy,
            desktop_bot_mcp::desktop_bot_mcp_stop,
            desktop_bot_mcp::desktop_bot_mcp_forget,
            desktop_bot_mcp::desktop_bot_mcp_begin_send,
            desktop_bot_mcp::desktop_bot_mcp_finish,
            host_bridge::host_bridge_start,
            host_bridge::host_bridge_stop,
            host_bridge::host_bridge_accept_challenge,
            host_bridge::host_bridge_allow_focus,
            host_bridge::host_bridge_focus_main,
            lan_direct::lan_direct_start,
            lan_direct::lan_direct_stop,
            lan_direct::lan_direct_probe_peers,
            lan_direct::lan_direct_fetch_file_preview,
            native_file_viewer::native_open_remote_media,
            native_file_viewer::native_open_remote_quicklook,
            native_file_viewer::native_file_viewer_clear_cache,
            device_model::device_model_register,
            device_model::device_model_set_key,
            device_model::device_model_ready,
            device_model::device_model_execute,
            device_model::device_model_cancel,
            chatgpt_provider::chatgpt_provider_read,
            chatgpt_provider::chatgpt_provider_authorize,
            chatgpt_provider::chatgpt_provider_cancel,
            chatgpt_provider::chatgpt_provider_save,
            chatgpt_provider::chatgpt_provider_set_effort,
            chatgpt_relay::chatgpt_provider_share,
            chatgpt_relay::device_model_subscriptions,
            chatgpt_provider::chatgpt_provider_disconnect,
            chatgpt_provider::chatgpt_provider_delete,
            chatgpt_provider::chatgpt_provider_quota,
            chatgpt_provider::chatgpt_provider_models,
            chatgpt_inference::chatgpt_provider_test,
            chatgpt_inference::chatgpt_provider_run,
            chatgpt_inference::chatgpt_provider_stop,
            local_model_commands::local_model_status,
            local_model_commands::local_model_endpoints,
            local_model_commands::local_model_reload,
            local_model_commands::local_model_scaffold,
            local_model_commands::local_model_watch
        ])
        .manage(local_files_store::LocalFilesState::default())
        .manage(custom_connectors::CustomConnectorState::default())
        .manage(device_model::DeviceModelState::default())
        .manage(chatgpt_provider_store::ProviderState::default())
        .manage(chatgpt_inference::ChatGptInferenceState::default())
        .manage(desktop_bot_mcp::McpState::default())
        .manage(host_bridge::HostBridgeState::default())
        .manage(local_model_commands::LocalModelState::default())
        .plugin(provider_relay::init())
        .plugin(tauri_plugin_process::init());
    // The shared notification plugin is a desktop dependency. Android uses the Firebase
    // plugin, and iOS registers its own UNUserNotificationCenter delegate.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_notification::init());
    #[cfg(any(target_os = "macos", windows))]
    let builder = builder.manage(browser_skill::BrowserSkillState::default());
    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();
    #[cfg(any(target_os = "macos", windows))]
    external_preview::defer_main_window(&mut context);
    #[cfg(not(any(target_os = "macos", windows)))]
    let builder = builder.plugin(web_navigation::guard());
    let app = builder
        .on_window_event(lan_direct::on_window_event)
        .manage(lan_direct::LanDirectState::default())
        .manage(native_file_viewer::NativeFileViewerState::default())
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(device_download::init())
        .plugin(notifications::init())
        .setup(|app| {
            #[cfg(desktop)]
            if (env_paths::INTERNAL || app.config().identifier.starts_with("dev.yonder.desktop.internal."))
                && (!env_paths::INTERNAL || app.config().identifier != env_paths::IDENTIFIER
                    || !env_paths::IDENTIFIER.starts_with("dev.yonder.desktop.internal.")
                    || app.config().plugins.0.contains_key("updater"))
            {
                return Err("invalid internal desktop configuration".into());
            }
            // Local/CI builds have no updater key. Release builds inject the real public key;
            // without it we leave the plugin unregistered rather than trust a placeholder.
            #[cfg(desktop)]
            if app.config().plugins.0.get("updater")
                .and_then(|config| config.get("pubkey"))
                .and_then(|key| key.as_str())
                .is_some_and(|key| !key.trim().is_empty())
            {
                app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            #[cfg(any(target_os = "macos", windows))]
            let window = external_preview::build_main(app)?;
            #[cfg(not(any(target_os = "macos", windows)))]
            let window = app
                .get_webview_window("main")
                .ok_or("tauri.conf.json declares no window labelled \"main\"")?;
            window.show()?;
            #[cfg(target_os = "ios")]
            {
                keyboard_ios::follow(&window);
                ios_liquid_glass::attach(&window);
            }
            #[cfg(desktop)]
            desktop_tray::setup(app.handle());
            // Terminal jobs are device state: read the records back, re-adopt a process that still
            // runs, and start the watcher that reports each finish to the webview once.
            #[cfg(desktop)]
            {
                let runner = shell::init(app.handle())?;
                app.manage(shell::ShellState(std::sync::Arc::new(runner)));
                shell::resume(app.handle());
                shell::watch(app.handle().clone());
                env_commands::setup(app.handle());
            }
            Ok(())
        })
        .build(context)
        .expect("failed to run Yonder");
    #[cfg(target_os = "ios")]
    notifications::install_ios_delegate();
    app.run(|app, event| {
        #[cfg(target_os = "ios")]
        if let tauri::RunEvent::Opened { ref urls } = event {
            let target = format!("{}.recording://open", app.config().identifier);
            if urls.iter().any(|url| url.as_str() == target) {
                if let Some(main) = app.get_webview_window("main") {
                    let _ = main.eval("window.dispatchEvent(new Event('yonder-open-recording'))");
                }
            }
        }
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { has_visible_windows: false, .. } = event {
            let _ = desktop_tray::show_main(app);
        }
        let _ = (app, event);
    });
}
