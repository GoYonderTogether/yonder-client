mod build_edge;

fn main() {
    build_edge::link();
    if std::env::var("CARGO_CFG_TARGET_VENDOR").as_deref() == Ok("apple") {
        println!("cargo:rerun-if-changed=src/edge_policy.m");
        println!("cargo:rustc-link-lib=framework=Network");
        if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
            println!("cargo:rustc-link-lib=framework=IOKit");
        }
        println!("cargo:rustc-link-lib=framework=Foundation");
        cc::Build::new()
            .file("src/edge_policy.m")
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .compile("edge_policy");
    }
    tauri_plugin::Builder::new(&[
        "edge_status",
        "edge_start",
        "edge_feed",
        "edge_stop",
        "edge_transcribe",
        "set_owner",
        "get_state",
        "start",
        "stop",
        "pause",
        "resume",
        "list_inputs",
        "set_input",
        "set_avatar",
        "read_avatar",
        "interrupt_for_restart",
        "read_audio",
        "read_preview_audio",
        "configure_upload",
        "get_upload_jobs",
        "queue_upload",
    ])
    .android_path("android")
    .ios_path("ios")
    .build();
}
