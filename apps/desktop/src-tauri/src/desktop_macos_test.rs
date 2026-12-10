//! The permission gate's order. The native calls themselves cannot be tested — raising a real
//! dialog needs a process the owner has never answered for — so what is covered here is the rule
//! that decides when they run: never when the permission is already there, always before a refusal.

use crate::desktop::Failure;
use crate::desktop_macos::{gate, parse};
use std::cell::Cell;

#[test]
fn a_granted_permission_passes_without_raising_a_dialog() {
    let prompted = Cell::new(0);
    assert!(gate(true, "accessibility", || prompted.set(prompted.get() + 1)).is_ok());
    assert_eq!(prompted.get(), 0);
}

#[test]
fn a_missing_permission_raises_the_dialog_then_names_itself_in_the_refusal() {
    let prompted = Cell::new(0);
    let failure = gate(false, "screen_recording", || prompted.set(prompted.get() + 1)).unwrap_err();
    assert_eq!(prompted.get(), 1, "the dialog must be raised before the refusal");
    assert_eq!(failure, Failure::permission("screen_recording"));
}

#[test]
fn native_timeout_error_preserves_timeout_code() {
    let failure = parse(r#"{"error":"timeout"}"#.to_owned()).unwrap_err();
    assert_eq!(failure, Failure::new("timeout"));
}
