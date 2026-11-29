use wry::WebView;

#[cfg(target_os = "macos")]
pub mod macos {
    use super::WebView;
    use std::ffi::{c_char, c_void, CStr};
    use wry::WebViewExtMacOS;

    type Check = extern "C" fn(*mut c_void, *const c_char, bool) -> bool;
    type Failure = extern "C" fn(*mut c_void, *const c_char);
    struct Callbacks {
        permit: Box<dyn Fn(&str) -> bool>,
        failed: Box<dyn Fn()>,
    }

    extern "C" {
        fn yonder_set_preview_navigation(
            view: *mut c_void,
            context: *mut c_void,
            check: Option<Check>,
            failure: Option<Failure>,
            free: extern "C" fn(*mut c_void),
        );
        fn yonder_remove_preview_navigation(view: *mut c_void);
        fn yonder_task_browser_interactive(view: *mut c_void, enabled: bool);
        fn yonder_task_browser_history(view: *mut c_void, direction: i32) -> i32;
    }

    extern "C" fn permit(context: *mut c_void, url: *const c_char, main_frame: bool) -> bool {
        if !main_frame {
            return true;
        }
        if url.is_null() {
            return false;
        }
        // The same event-loop delegate owns the callbacks and supplies a borrowed UTF-8 URL.
        let callbacks = unsafe { &*context.cast::<Callbacks>() };
        unsafe { CStr::from_ptr(url) }
            .to_str()
            .is_ok_and(|url| (callbacks.permit)(url))
    }

    extern "C" fn failed(context: *mut c_void, _: *const c_char) {
        let callbacks = unsafe { &*context.cast::<Callbacks>() };
        (callbacks.failed)();
    }

    extern "C" fn free(context: *mut c_void) {
        drop(unsafe { Box::from_raw(context.cast::<Callbacks>()) });
    }

    pub fn observe(
        view: &WebView,
        check: impl Fn(&str) -> bool + 'static,
        failure: impl Fn() + 'static,
    ) {
        let callbacks = Box::new(Callbacks {
            permit: Box::new(check),
            failed: Box::new(failure),
        });
        let native = view.webview();
        unsafe {
            yonder_set_preview_navigation(
                &*native as *const _ as *mut c_void,
                Box::into_raw(callbacks).cast(),
                Some(permit),
                Some(failed),
                free,
            )
        };
    }

    pub fn detach(view: &WebView) {
        let native = view.webview();
        unsafe { yonder_remove_preview_navigation(&*native as *const _ as *mut c_void) };
    }

    pub fn interactive(view: &WebView, enabled: bool) {
        let native = view.webview();
        unsafe { yonder_task_browser_interactive(&*native as *const _ as *mut c_void, enabled) };
    }

    pub fn history(view: &WebView, direction: i32) -> (bool, bool) {
        let native = view.webview();
        let flags =
            unsafe { yonder_task_browser_history(&*native as *const _ as *mut c_void, direction) };
        (flags & 1 != 0, flags & 2 != 0)
    }
}

#[cfg(target_os = "macos")]
pub use macos::{history, interactive};

#[cfg(windows)]
pub mod windows {
    use super::WebView;
    use webview2_com::{take_pwstr, NavigationCompletedEventHandler};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::EnableWindow;
    use wry::WebViewExtWindows;

    pub fn observe(
        view: &WebView,
        finished: impl Fn(String, bool) + 'static,
    ) -> Result<(), String> {
        let handler = NavigationCompletedEventHandler::create(Box::new(move |view, args| {
            let (Some(view), Some(args)) = (view, args) else {
                return Ok(());
            };
            let mut source = Default::default();
            let mut success = Default::default();
            unsafe {
                view.Source(&mut source)?;
                args.IsSuccess(&mut success)?;
            }
            finished(take_pwstr(source), success.as_bool());
            Ok(())
        }));
        unsafe { view.webview().add_NavigationCompleted(&handler, &mut 0) }
            .map_err(|_| "operation_failed".into())
    }

    pub fn interactive(view: &WebView, enabled: bool) {
        unsafe {
            EnableWindow(view.hwnd().0.cast(), i32::from(enabled));
        }
    }

    pub fn history(view: &WebView, direction: i32) -> (bool, bool) {
        let view = view.webview();
        let mut back = Default::default();
        let mut forward = Default::default();
        unsafe {
            let _ = view.CanGoBack(&mut back);
            let _ = view.CanGoForward(&mut forward);
            if direction == -1 && back.as_bool() {
                let _ = view.GoBack();
            }
            if direction == 1 && forward.as_bool() {
                let _ = view.GoForward();
            }
        }
        (back.as_bool(), forward.as_bool())
    }
}

#[cfg(windows)]
pub use windows::{history, interactive};
