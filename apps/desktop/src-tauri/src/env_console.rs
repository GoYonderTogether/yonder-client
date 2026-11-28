//! Windows release builds are GUI-subsystem programs and start without a console. CLI mode
//! (`yonder-env`) attaches to the parent's console so its output is visible, and keeps the
//! handles when the caller redirected them.

use windows_sys::Win32::System::Console::{AttachConsole, GetStdHandle, SetStdHandle, STD_ERROR_HANDLE, STD_OUTPUT_HANDLE};

const ATTACH_PARENT_PROCESS: u32 = u32::MAX;

fn missing(handle: *mut core::ffi::c_void) -> bool {
    handle.is_null() || handle as isize == -1
}

pub fn attach() {
    use std::os::windows::io::AsRawHandle;
    unsafe {
        if AttachConsole(ATTACH_PARENT_PROCESS) == 0 {
            return;
        }
        for which in [STD_OUTPUT_HANDLE, STD_ERROR_HANDLE] {
            if missing(GetStdHandle(which)) {
                if let Ok(console) = std::fs::OpenOptions::new().write(true).open("CONOUT$") {
                    SetStdHandle(which, console.as_raw_handle() as _);
                    std::mem::forget(console);
                }
            }
        }
    }
}
