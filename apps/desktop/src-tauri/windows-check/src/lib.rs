//! Compile-only harness: points at the real sources so `cargo check --target x86_64-pc-windows-msvc`
//! proves the Windows backend compiles. Nothing here runs; the `mod`s are the whole crate.
#[path = "../../src/desktop.rs"]
pub mod desktop;
#[cfg(windows)]
#[path = "../../src/desktop_windows.rs"]
pub mod desktop_windows;

// Unified Windows process launch, PowerShell wrapper, and terminal/elevation execution.
#[path = "../../src/windows_process.rs"]
pub mod windows_process;
#[path = "../../src/shell_process.rs"]
pub mod shell_process;
#[cfg(windows)]
#[path = "../../src/shell_process_windows.rs"]
pub mod shell_process_windows;
#[cfg(windows)]
#[path = "../../src/shell_elevation_windows.rs"]
pub mod shell_elevation_windows;

// yonder-env: the parts of the runtime installer that have Windows-specific code or paths.
// The download/install/command modules need reqwest (ring) and Tauri, which this crate avoids.
#[path = "../../src/env_manifest.rs"]
pub mod env_manifest;
#[path = "../../src/env_paths.rs"]
pub mod env_paths;
#[path = "../../src/env_store.rs"]
pub mod env_store;
#[path = "../../src/env_shims.rs"]
pub mod env_shims;
#[path = "../../src/env_scripts.rs"]
pub mod env_scripts;
#[path = "../../src/env_deb.rs"]
pub mod env_deb;
#[path = "../../src/env_archive.rs"]
pub mod env_archive;
#[path = "../../src/env_doctor.rs"]
pub mod env_doctor;
#[cfg(windows)]
#[path = "../../src/env_console.rs"]
pub mod env_console;
