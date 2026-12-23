use super::super::operation::{operation_kind, valid_args};
use super::*;
use serde_json::json;

#[test]
fn configured_creation_needs_the_write_grant_and_never_defaults() {
    let name = "apple_reminders_create_configured";
    let source = Source::AppleRemindersWrite;
    assert!(operation_kind(Source::AppleReminders, name).is_err());
    let action = operation_kind(source, name).unwrap();
    assert!(!action.binary());
    for recurrence in ["daily", "weekly", "monthly", "yearly"] {
        let args = json!({"title":"测试","calendar":"清单","dueAt":"2026-12-25T08:00:00Z","recurrence":recurrence});
        assert!(valid_args(source, action, &args));
        assert!(!valid_args(
            source,
            operation_kind(source, "apple_reminders_create").unwrap(),
            &args
        ));
    }
    for args in [
        json!({"title":"a"}),
        json!({"title":"a","calendar":"","recurrence":"daily"}),
        json!({"title":"a","calendar":"b","recurrence":"daily"}),
        json!({"title":"a","calendar":"b","calendarId":"x"}),
    ] {
        assert!(!valid_args(source, action, &args));
    }
}

#[test]
fn confirmation_pins_the_resolved_target_and_cancellation_blocks_the_reply() {
    let (sender, mut receiver) = async_runtime::channel(1);
    let cancelled = Arc::new(AtomicBool::new(false));
    let ctx = Box::into_raw(Box::new(Pending {
        cancelled: cancelled.clone(),
        expires: u64::MAX,
        calendar: Mutex::new(None),
        binary: false,
        sender,
    }))
    .cast();
    assert!(target_allowed(ctx, std::ptr::null()));
    assert!(target_allowed(ctx, c"first".as_ptr()));
    assert!(!target_allowed(ctx, c"second".as_ptr()));
    assert!(!target_allowed(ctx, std::ptr::null()));
    cancelled.store(true, Ordering::SeqCst);
    assert!(!target_allowed(ctx, c"first".as_ptr()));
    reply(ctx, 0, b"{}".as_ptr(), 2);
    assert_eq!(receiver.try_recv().unwrap(), Err("cancelled".into()));
}

#[test]
fn music_search_is_read_only_and_playback_requires_a_target() {
    let list = operation_kind(Source::AppleMusic, "apple_music_library_search").unwrap();
    assert!(valid_args(
        Source::AppleMusic,
        list,
        &json!({"title":"a","limit":1})
    ));
    assert!(!valid_args(
        Source::AppleMusic,
        list,
        &json!({"title":"a","action":"play"})
    ));
    let name = "apple_music_library_play";
    assert!(operation_kind(Source::AppleMusic, name).is_err());
    let play = operation_kind(Source::AppleMusicWrite, name).unwrap();
    assert!(!valid_args(
        Source::AppleMusicWrite,
        play,
        &json!({"action":"next"})
    ));
    assert!(valid_args(
        Source::AppleMusicWrite,
        play,
        &json!({"action":"next","id":"song"})
    ));
    assert!(!supported("apple-calendar"));
}

#[cfg(target_os = "macos")]
#[test]
fn mail_binary_requires_version_and_explicit_attachment() {
    let op = operation_kind(Source::AppleMail, "apple_mail_attachment_read").unwrap();
    assert!(op.binary());
    let reference = format!("{}:first", "b".repeat(64));
    assert!(valid_args(
        Source::AppleMail,
        op,
        &json!({"id":"12","expectedHash":"a".repeat(64),"attachmentId":reference})
    ));
    assert!(!valid_args(
        Source::AppleMail,
        op,
        &json!({"id":"12","attachmentId":reference})
    ));
    assert!(operation_kind(Source::AppleFiles, "apple_files_list").is_err());
    assert!(!supported("apple-files"));
}

#[cfg(target_os = "ios")]
#[test]
fn ios_only_accepts_relative_files_on_the_separate_grant() {
    let source = Source::AppleFiles;
    let list = operation_kind(source, "apple_files_list").unwrap();
    let read = operation_kind(source, "apple_files_read").unwrap();
    assert!(read.binary());
    assert!(!list.binary());
    assert!(valid_args(
        source,
        list,
        &json!({"path":"","query":"报告","limit":50})
    ));
    assert!(valid_args(source, read, &json!({"path":"a/b"})));
    for path in ["", "/a", "../x", "a//x", "a/./x", "a\\b", "a\0b"] {
        assert!(!valid_args(source, read, &json!({"path":path})));
    }
    assert!(!valid_args(
        source,
        list,
        &json!({"path":"","bookmark":"other"})
    ));
    assert!(!supported("apple-mail"));
}
