use super::*;
use serde_json::json;

#[test]
fn agent_commands_keep_source_operation_and_arguments_bounded() {
    let command: Command = serde_json::from_value(json!({
        "id": "cmd_a", "connectionId": "conn_a", "connectorId": "apple-calendar",
        "deviceId": "dev_a", "revision": 2, "operation": "apple_calendar_list",
        "args": {"dateFrom": "2026-11-21", "dateTo": "2026-11-24", "limit": 50, "offset": 5000},
        "expiresAtMs": 1_795_312_200_000u64
    }))
    .unwrap();
    assert!(matches!(command.connector_id, Source::AppleCalendar));
    assert_eq!(command.revision, 2);
    assert_eq!(
        operation_kind(command.connector_id, &command.operation),
        Ok(Operation::List)
    );
    assert!(valid_args(
        command.connector_id,
        Operation::List,
        &command.args
    ));
    assert!(operation_kind(Source::ApplePhotos, &command.operation).is_err());
    assert!(!valid_args(
        Source::ApplePhotos,
        Operation::List,
        &json!({"limit": 51})
    ));
    assert!(!valid_args(
        Source::ApplePhotos,
        Operation::Read,
        &json!({"id": "a", "path": "/elsewhere"})
    ));
    let download = operation_kind(Source::AppleNotes, "apple_notes_attachment_read").unwrap();
    assert!(download.binary());
    assert!(valid_args(
        Source::AppleNotes,
        download,
        &json!({"id":"note", "attachmentId":"att"})
    ));
    assert!(!valid_args(
        Source::AppleNotes,
        download,
        &json!({"id":"note", "attachmentId":"att", "path":"/elsewhere"})
    ));
    assert!(
        operation_kind(Source::AppleVoiceMemos, "apple_voice_memos_transcribe")
            .unwrap()
            .binary()
    );
    assert!(valid_args(
        Source::AppleNotes,
        Operation::Read,
        &json!({"id":"note", "offset":20})
    ));
    assert!(!valid_args(
        Source::AppleNotes,
        Operation::Read,
        &json!({"id":"note", "offset":5001})
    ));
    // A long voice memo transcribes one two-minute window at a time, positioned by startMs.
    let transcribe =
        operation_kind(Source::AppleVoiceMemos, "apple_voice_memos_transcribe").unwrap();
    assert!(valid_args(
        Source::AppleVoiceMemos,
        transcribe,
        &json!({"id":"memo", "startMs": 600_000})
    ));
    assert!(!valid_args(
        Source::AppleVoiceMemos,
        transcribe,
        &json!({"id":"memo", "startMs": 86_400_001})
    ));
    assert!(!valid_args(
        Source::AppleVoiceMemos,
        transcribe,
        &json!({"id":"memo", "startMs": 0, "path": "/elsewhere"})
    ));
}

#[test]
fn a_photo_picture_is_an_image_command_with_an_edge() {
    // The server asks for a picture, not a text read, and names the size it wants.
    let image = operation_kind(Source::ApplePhotos, "apple_photos_image").unwrap();
    assert_eq!(image, Operation::Image);
    assert!(image.binary());
    assert!(valid_args(
        Source::ApplePhotos,
        image,
        &json!({"id": "asset-a", "edge": 512})
    ));
    assert!(!valid_args(
        Source::ApplePhotos,
        image,
        &json!({"edge": 512})
    ));
    assert!(!valid_args(
        Source::ApplePhotos,
        image,
        &json!({"id": "asset-a", "path": "/elsewhere"})
    ));
    // A read is still a text read: the picture operation cannot be reached through it.
    assert_ne!(
        operation_kind(Source::ApplePhotos, "apple_photos_read").unwrap(),
        Operation::Image
    );
}

#[test]
fn native_statuses_name_the_real_reason_a_photo_is_missing() {
    // Matches `enum YonderAppleResult` in `apps/desktop/apple/AppleResourceBridge.h`.
    // 7 is AppleICloudOnly and 5 is AppleUnavailable: both must reach the server as themselves.
    assert_eq!(native_error(7), "icloud_only");
    assert_eq!(native_error(5), "unavailable");
    assert_eq!(native_error(1), "permission_denied");
    assert_eq!(native_error(2), "read_failed");
    assert_eq!(native_error(3), "not_found");
    assert_eq!(native_error(4), "operation_failed");
    assert_eq!(native_error(6), "too_large");
    assert_eq!(native_error(8), "conflict");
    assert_eq!(native_error(9), "cancelled");
    assert_eq!(native_error(10), "unsupported_file");
    assert_eq!(native_error(99), "read_failed");
}

#[test]
fn a_contacts_command_only_accepts_its_own_connector_and_arguments() {
    let list = operation_kind(Source::AppleContacts, "apple_contacts_list").unwrap();
    assert!(valid_args(
        Source::AppleContacts,
        list,
        &json!({"query":"王", "limit":1})
    ));
    assert!(!valid_args(
        Source::AppleContacts,
        list,
        &json!({"query":"", "limit":1})
    ));
    assert!(operation_kind(Source::AppleCalendar, "apple_contacts_list").is_err());
    assert!(operation_kind(Source::AppleContacts, "apple_photos_image").is_err());
}
