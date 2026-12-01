use super::blocking;
use serde::Deserialize;
use std::ffi::c_void;
use tauri::async_runtime;

#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub(super) enum Source {
    AppleAlarms,
    AppleAlarmsWrite,
    AppleCalendar,
    AppleContacts,
    AppleContactsWrite,
    AppleReminders,
    AppleRemindersWrite,
    AppleMusic,
    AppleMusicWrite,
    AppleMail,
    AppleMailWrite,
    ApplePhotos,
    AppleNotes,
    AppleNotesWrite,
    AppleVoiceMemos,
}

impl Source {
    pub(super) const ALL: [Self; 15] = [
        Self::AppleAlarms,
        Self::AppleAlarmsWrite,
        Self::AppleCalendar,
        Self::AppleContacts,
        Self::AppleContactsWrite,
        Self::AppleReminders,
        Self::AppleRemindersWrite,
        Self::AppleMusic,
        Self::AppleMusicWrite,
        Self::AppleMail,
        Self::AppleMailWrite,
        Self::ApplePhotos,
        Self::AppleNotes,
        Self::AppleNotesWrite,
        Self::AppleVoiceMemos,
    ];

    fn automation(self) -> bool {
        matches!(
            self,
            Self::AppleMusic | Self::AppleMusicWrite | Self::AppleMail | Self::AppleMailWrite
        )
    }

    pub(super) fn id(self) -> &'static str {
        match self {
            Self::AppleAlarms => "apple-alarms",
            Self::AppleAlarmsWrite => "apple-alarms-write",
            Self::AppleCalendar => "apple-calendar",
            Self::AppleContacts => "apple-contacts",
            Self::AppleContactsWrite => "apple-contacts-write",
            Self::AppleReminders => "apple-reminders",
            Self::AppleRemindersWrite => "apple-reminders-write",
            Self::AppleMusic => "apple-music",
            Self::AppleMusicWrite => "apple-music-write",
            Self::AppleMail => "apple-mail",
            Self::AppleMailWrite => "apple-mail-write",
            Self::ApplePhotos => "apple-photos",
            Self::AppleNotes => "apple-notes",
            Self::AppleNotesWrite => "apple-notes-write",
            Self::AppleVoiceMemos => "apple-voice-memos",
        }
    }
}

type PermissionReply = extern "C" fn(*mut c_void, i32);

extern "C" {
    fn yonder_apple_calendar_status() -> i32;
    fn yonder_apple_contacts_status() -> i32;
    fn yonder_apple_contacts_request(context: *mut c_void, reply: PermissionReply);
    fn yonder_apple_reminders_status() -> i32;
    fn yonder_apple_reminders_request(context: *mut c_void, reply: PermissionReply);
    fn yonder_apple_photos_status() -> i32;
    fn yonder_apple_calendar_request(context: *mut c_void, reply: PermissionReply);
    fn yonder_apple_photos_request(context: *mut c_void, reply: PermissionReply);
    #[cfg(target_os = "ios")]
    fn yonder_ios_music_request(context: *mut c_void, reply: PermissionReply);
    #[cfg(target_os = "ios")]
    fn yonder_ios_open_apple_resource_settings(context: *mut c_void, reply: PermissionReply);
    #[cfg(target_os = "macos")]
    fn yonder_apple_open_resource_settings(resource: i32) -> bool;
    #[cfg(target_os = "macos")]
    fn yonder_voice_memos_status(existing_grant: bool) -> i32;
    #[cfg(target_os = "macos")]
    fn yonder_voice_memos_request(context: *mut c_void, reply: PermissionReply);
}

fn permission_name(status: i32) -> &'static str {
    match status {
        0 => "undetermined",
        1 => "granted",
        2 => "limited",
        3 => "denied",
        4 => "restricted",
        6 => "unavailable",
        _ => "unsupported",
    }
}

fn contacts_permission(source: Source, status: i32) -> &'static str {
    if source == Source::AppleContactsWrite && status == 2 {
        return "restricted";
    }
    permission_name(status)
}

pub(super) fn permission_status(source: Source) -> &'static str {
    match source {
        #[cfg(target_os = "ios")]
        Source::AppleAlarms | Source::AppleAlarmsWrite => {
            permission_name(unsafe { super::alarms::yonder_apple_alarms_status() })
        }
        #[cfg(not(target_os = "ios"))]
        Source::AppleAlarms | Source::AppleAlarmsWrite => "unsupported",
        Source::AppleCalendar => permission_name(unsafe { yonder_apple_calendar_status() }),
        Source::AppleContacts | Source::AppleContactsWrite => {
            contacts_permission(source, unsafe { yonder_apple_contacts_status() })
        }
        Source::AppleReminders | Source::AppleRemindersWrite => {
            permission_name(unsafe { yonder_apple_reminders_status() })
        }
        Source::AppleMusic | Source::AppleMusicWrite => {
            permission_name(super::mac_automation::status(source, false, false))
        }
        Source::AppleMail | Source::AppleMailWrite => {
            #[cfg(target_os = "macos")]
            return permission_name(super::mac_automation::status(source, false, false));
            #[cfg(not(target_os = "macos"))]
            return "unsupported";
        }
        Source::ApplePhotos => permission_name(unsafe { yonder_apple_photos_status() }),
        #[cfg(target_os = "macos")]
        Source::AppleNotes | Source::AppleNotesWrite => crate::selected_note::status(false),
        #[cfg(not(target_os = "macos"))]
        Source::AppleNotes | Source::AppleNotesWrite => "unsupported",
        #[cfg(target_os = "macos")]
        Source::AppleVoiceMemos => permission_name(unsafe { yonder_voice_memos_status(false) }),
        #[cfg(not(target_os = "macos"))]
        Source::AppleVoiceMemos => "unsupported",
    }
}

extern "C" fn permission_reply(context: *mut c_void, status: i32) {
    let sender = unsafe { Box::from_raw(context.cast::<async_runtime::Sender<i32>>()) };
    let _ = sender.try_send(status);
}

pub(super) async fn request_permission(connector_id: Source) -> Result<&'static str, String> {
    #[cfg(target_os = "macos")]
    if connector_id.automation() {
        return blocking(move || {
            Ok(permission_name(super::mac_automation::status(
                connector_id,
                true,
                true,
            )))
        })
        .await;
    }
    #[cfg(target_os = "ios")]
    if matches!(connector_id, Source::AppleMail | Source::AppleMailWrite) {
        return Ok("unsupported");
    }
    if matches!(connector_id, Source::AppleNotes | Source::AppleNotesWrite) {
        #[cfg(target_os = "macos")]
        return blocking(|| Ok(crate::selected_note::status(true))).await;
        #[cfg(not(target_os = "macos"))]
        return Ok("unsupported");
    }
    #[cfg(not(target_os = "macos"))]
    if connector_id == Source::AppleVoiceMemos {
        return Ok("unsupported");
    }
    #[cfg(not(target_os = "ios"))]
    if matches!(connector_id, Source::AppleAlarms | Source::AppleAlarmsWrite) {
        return Ok("unsupported");
    }
    let (sender, mut receiver) = async_runtime::channel(1);
    let context = Box::into_raw(Box::new(sender)).cast();
    unsafe {
        match connector_id {
            #[cfg(target_os = "ios")]
            Source::AppleAlarms | Source::AppleAlarmsWrite => {
                super::alarms::yonder_apple_alarms_request(context, permission_reply)
            }
            Source::AppleCalendar => yonder_apple_calendar_request(context, permission_reply),
            Source::AppleContacts | Source::AppleContactsWrite => {
                yonder_apple_contacts_request(context, permission_reply)
            }
            Source::AppleReminders | Source::AppleRemindersWrite => {
                yonder_apple_reminders_request(context, permission_reply)
            }
            #[cfg(target_os = "ios")]
            Source::AppleMusic | Source::AppleMusicWrite => {
                yonder_ios_music_request(context, permission_reply)
            }
            Source::ApplePhotos => yonder_apple_photos_request(context, permission_reply),
            #[cfg(target_os = "macos")]
            Source::AppleVoiceMemos => yonder_voice_memos_request(context, permission_reply),
            _ => unreachable!(),
        }
    }
    Ok(contacts_permission(
        connector_id,
        receiver.recv().await.ok_or("operation_failed")?,
    ))
}

pub(super) async fn open_settings(connector_id: Source) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let opened = blocking(move || {
        let resource = match connector_id {
            Source::AppleAlarms | Source::AppleAlarmsWrite => return Err("unsupported".into()),
            Source::AppleCalendar => 0,
            Source::ApplePhotos => 1,
            Source::AppleNotes | Source::AppleNotesWrite => 2,
            Source::AppleVoiceMemos => 3,
            Source::AppleContacts | Source::AppleContactsWrite => 4,
            Source::AppleReminders | Source::AppleRemindersWrite => 5,
            Source::AppleMusic
            | Source::AppleMusicWrite
            | Source::AppleMail
            | Source::AppleMailWrite => 6,
        };
        Ok(unsafe { yonder_apple_open_resource_settings(resource) })
    })
    .await?;
    #[cfg(target_os = "ios")]
    let opened = {
        if matches!(connector_id, Source::AppleMail | Source::AppleMailWrite)
            || matches!(
                connector_id,
                Source::AppleNotes | Source::AppleNotesWrite | Source::AppleVoiceMemos
            )
        {
            return Err("unsupported".into());
        }
        let (sender, mut receiver) = async_runtime::channel(1);
        let context = Box::into_raw(Box::new(sender)).cast();
        unsafe { yonder_ios_open_apple_resource_settings(context, permission_reply) };
        receiver.recv().await == Some(1)
    };
    opened
        .then_some(())
        .ok_or_else(|| "open_settings_failed".into())
}

pub(super) fn can_read(source: Source) -> bool {
    matches!(permission_status(source), "granted" | "limited")
}

pub(super) fn can_read_granted(source: Source) -> bool {
    #[cfg(target_os = "macos")]
    if source.automation() {
        return super::mac_automation::status(source, false, true) == 1;
    }
    #[cfg(target_os = "macos")]
    if matches!(source, Source::AppleNotes | Source::AppleNotesWrite) {
        return crate::selected_note::status_for_grant() == "granted";
    }
    #[cfg(target_os = "macos")]
    if source == Source::AppleVoiceMemos {
        return permission_name(unsafe { yonder_voice_memos_status(true) }) == "granted";
    }
    can_read(source)
}
