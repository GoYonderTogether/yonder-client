use super::Source;
use serde_json::Value;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Operation {
    List,
    Read,
    MusicRead,
    Confirmed(&'static str),
    ClockRead(&'static str),
    Image,
    Attachment,
    Transcribe,
    Write(&'static str),
}

impl Operation {
    pub(super) fn binary(self) -> bool {
        matches!(
            self,
            Self::Image
                | Self::Attachment
                | Self::Transcribe
                | Self::Confirmed("apple_mail_attachment_read" | "apple_files_read")
        )
    }
}

pub(super) fn operation_kind(source: Source, operation: &str) -> Result<Operation, String> {
    use Source::*;
    match (source, operation) {
        #[cfg(target_os = "ios")]
        (AppleLocation, super::location::OPERATION) => Ok(Operation::Read),
        #[cfg(target_os = "ios")]
        (AppleFiles, "apple_files_read") => Ok(Operation::Confirmed("apple_files_read")),
        #[cfg(target_os = "ios")]
        (AppleFiles, "apple_files_list") => Ok(Operation::Confirmed("apple_files_list")),
        (AppleRemindersWrite, "apple_reminders_create_configured") => {
            Ok(Operation::Confirmed("apple_reminders_create_configured"))
        }
        (AppleMusic, "apple_music_library_current") => {
            Ok(Operation::Confirmed("apple_music_library_current"))
        }
        (AppleMusic, "apple_music_library_search") => {
            Ok(Operation::Confirmed("apple_music_library_search"))
        }
        (AppleMusicWrite, "apple_music_library_play") => {
            Ok(Operation::Confirmed("apple_music_library_play"))
        }
        #[cfg(target_os = "macos")]
        (AppleMail, "apple_mail_attachments_list") => {
            Ok(Operation::Confirmed("apple_mail_attachments_list"))
        }
        #[cfg(target_os = "macos")]
        (AppleMail, "apple_mail_attachment_read") => {
            Ok(Operation::Confirmed("apple_mail_attachment_read"))
        }
        (AppleAlarms, "apple_alarms_list") => Ok(Operation::List),
        (AppleAlarms, "apple_timers_list") => Ok(Operation::ClockRead("apple_timers_list")),
        (AppleAlarms, "apple_stopwatch_read") => Ok(Operation::ClockRead("apple_stopwatch_read")),
        (AppleAlarmsWrite, "apple_timers_create") => Ok(Operation::Write("apple_timers_create")),
        (AppleAlarmsWrite, "apple_timers_pause") => Ok(Operation::Write("apple_timers_pause")),
        (AppleAlarmsWrite, "apple_timers_resume") => Ok(Operation::Write("apple_timers_resume")),
        (AppleAlarmsWrite, "apple_timers_cancel") => Ok(Operation::Write("apple_timers_cancel")),
        (AppleAlarmsWrite, "apple_stopwatch_start") => {
            Ok(Operation::Write("apple_stopwatch_start"))
        }
        (AppleAlarmsWrite, "apple_stopwatch_pause") => {
            Ok(Operation::Write("apple_stopwatch_pause"))
        }
        (AppleAlarmsWrite, "apple_stopwatch_resume") => {
            Ok(Operation::Write("apple_stopwatch_resume"))
        }
        (AppleAlarmsWrite, "apple_stopwatch_lap") => Ok(Operation::Write("apple_stopwatch_lap")),
        (AppleAlarmsWrite, "apple_stopwatch_reset") => {
            Ok(Operation::Write("apple_stopwatch_reset"))
        }
        (AppleAlarmsWrite, "apple_alarms_create") => Ok(Operation::Write("apple_alarms_create")),
        (AppleAlarmsWrite, "apple_alarms_cancel") => Ok(Operation::Write("apple_alarms_cancel")),
        (AppleCalendar, "apple_calendar_list")
        | (AppleContacts, "apple_contacts_list")
        | (AppleMail, "apple_mail_list")
        | (AppleReminders, "apple_reminders_list")
        | (ApplePhotos, "apple_photos_list")
        | (AppleNotes, "apple_notes_list")
        | (AppleVoiceMemos, "apple_voice_memos_list") => Ok(Operation::List),
        (AppleCalendar, "apple_calendar_read")
        | (AppleContacts, "apple_contacts_read")
        | (AppleMail, "apple_mail_read")
        | (AppleReminders, "apple_reminders_read")
        | (ApplePhotos, "apple_photos_read")
        | (AppleNotes, "apple_notes_read") => Ok(Operation::Read),
        (AppleMusic, "apple_music_read") => Ok(Operation::MusicRead),
        (AppleMusicWrite, "apple_music_playback") => Ok(Operation::Write("apple_music_playback")),
        (AppleMailWrite, "apple_mail_reply_draft") => {
            Ok(Operation::Write("apple_mail_reply_draft"))
        }
        (AppleMailWrite, "apple_mail_update") => Ok(Operation::Write("apple_mail_update")),
        (AppleNotesWrite, "apple_notes_create") => Ok(Operation::Write("apple_notes_create")),
        (AppleNotesWrite, "apple_notes_append") => Ok(Operation::Write("apple_notes_append")),
        (AppleRemindersWrite, "apple_reminders_create") => {
            Ok(Operation::Write("apple_reminders_create"))
        }
        (AppleNotesWrite, "apple_notes_replace") => Ok(Operation::Write("apple_notes_replace")),
        (AppleRemindersWrite, "apple_reminders_update") => {
            Ok(Operation::Write("apple_reminders_update"))
        }
        (ApplePhotos, "apple_photos_image") => Ok(Operation::Image),
        (AppleContactsWrite, "apple_contacts_create") => {
            Ok(Operation::Write("apple_contacts_create"))
        }
        (AppleContactsWrite, "apple_contacts_update") => {
            Ok(Operation::Write("apple_contacts_update"))
        }
        (AppleContactsWrite, "apple_contacts_label") => {
            Ok(Operation::Write("apple_contacts_label"))
        }
        (AppleNotes, "apple_notes_attachment_read")
        | (AppleVoiceMemos, "apple_voice_memos_read") => Ok(Operation::Attachment),
        (AppleVoiceMemos, "apple_voice_memos_transcribe") => Ok(Operation::Transcribe),
        _ => Err("unsupported_file".into()),
    }
}

pub(super) fn valid_args(source: Source, operation: Operation, args: &Value) -> bool {
    let Some(args) = args.as_object() else {
        return false;
    };
    if let Operation::Confirmed(name) = operation {
        return super::confirmed::valid(source, name, args);
    }
    if source == Source::AppleLocation {
        return operation == Operation::Read
            && (args.is_empty() || (args.len() == 1 && args.get("includeAddress") == Some(&Value::Bool(true))));
    }
    if operation == Operation::MusicRead {
        return args.is_empty();
    }
    if source == Source::AppleAlarms {
        return args.is_empty();
    }
    if let Operation::Write(name) = operation {
        return match source {
            #[cfg(target_os = "ios")]
            Source::AppleAlarmsWrite => super::alarms::valid_write_args(name, args),
            Source::AppleContactsWrite => super::contacts::valid_write_args(name, args),
            Source::AppleRemindersWrite => super::reminders::valid_write_args(name, args),
            #[cfg(target_os = "macos")]
            Source::AppleNotesWrite => super::note_writes::valid_write_args(name, args),
            Source::AppleMusicWrite | Source::AppleMailWrite => {
                super::mac_automation::valid_write_args(source, name, args)
            }
            _ => false,
        };
    }
    if operation != Operation::List {
        let valid_id = |key: &str| {
            args.get(key).and_then(Value::as_str).is_some_and(|id| {
                !id.is_empty() && id.len() <= 2048 && !id.chars().any(char::is_control)
            })
        };
        if source == Source::AppleMail {
            #[cfg(target_os = "macos")]
            return args.len() == 1
                && args
                    .get("id")
                    .and_then(Value::as_str)
                    .is_some_and(super::mac_automation::valid_mail_id);
            #[cfg(not(target_os = "macos"))]
            return false;
        }
        return valid_id("id")
            && match (source, operation) {
                (Source::AppleNotes, Operation::Attachment) => {
                    args.len() == 2 && valid_id("attachmentId")
                }
                (Source::AppleNotes, Operation::Read) if args.len() == 2 => args
                    .get("offset")
                    .and_then(Value::as_u64)
                    .is_some_and(|offset| offset <= 5000),
                // A picture names the edge the server wants; 512 (a batch) to 1280 (one photo).
                (Source::ApplePhotos, Operation::Image) if args.len() == 2 => args
                    .get("edge")
                    .and_then(Value::as_u64)
                    .is_some_and(|edge| (512..=1280).contains(&edge)),
                // V4 transfers PCM for one recognizer; the old two-argument form is still readable.
                (Source::AppleVoiceMemos, Operation::Transcribe) if args.len() == 3 => {
                    args.get("startMs")
                        .and_then(Value::as_u64)
                        .is_some_and(|start| start <= 2 * 60 * 60 * 1000 && start % 120_000 == 0)
                        && args.get("streamingPcm").and_then(Value::as_bool) == Some(true)
                }
                (Source::AppleVoiceMemos, Operation::Transcribe) if args.len() == 2 => args
                    .get("startMs")
                    .and_then(Value::as_u64)
                    .is_some_and(|start| start <= 24 * 60 * 60 * 1000),
                _ => args.len() == 1,
            };
    }
    if source == Source::AppleCalendar
        && !(args.contains_key("dateFrom") && args.contains_key("dateTo"))
    {
        return false;
    }
    if source == Source::AppleMail && !args.contains_key("query") {
        return false;
    }
    args.iter().all(|(key, value)| match key.as_str() {
        "limit" => value.as_u64().is_some_and(|n| (1..=50).contains(&n)),
        "photoOffset" if source == Source::ApplePhotos => {
            value.as_u64().is_some_and(|n| n <= 10_000_000)
        }
        "offset" => value.as_u64().is_some_and(|n| n <= 5000),
        "dateFrom" | "dateTo" if matches!(source, Source::AppleCalendar | Source::ApplePhotos) => {
            value
                .as_str()
                .is_some_and(|date| date.len() == 10 && date.is_ascii())
        }
        "query"
            if matches!(
                source,
                Source::AppleCalendar
                    | Source::AppleContacts
                    | Source::AppleReminders
                    | Source::AppleMail
            ) =>
        {
            value.as_str().is_some_and(|query| {
                !query.trim().is_empty()
                    && query.encode_utf16().count() <= 200
                    && !query.contains('\0')
            })
        }
        _ => false,
    })
}
