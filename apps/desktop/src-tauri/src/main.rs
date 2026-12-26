// Desktop entry; mobile shells call `yonder_desktop_lib::run()` from the generated project.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(target_os = "macos")]
    if yonder_desktop_lib::browser_host::dispatch() {
        return;
    }
    // `<binary> env doctor|repair|list|paths` is the yonder-env command line: no window.
    if let Some(code) = yonder_desktop_lib::env_cli::dispatch(std::env::args_os().skip(1)) {
        std::process::exit(code);
    }
    yonder_desktop_lib::run()
}
