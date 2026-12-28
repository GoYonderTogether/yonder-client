fn main() {
    tauri_plugin::Builder::new(&["stage", "run", "cancel"])
        .android_path("android")
        .ios_path("ios")
        .build();
}
