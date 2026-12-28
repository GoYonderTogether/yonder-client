use super::blocking;
use serde::Deserialize;
use std::ffi::c_void;
use tauri::async_runtime;

#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub(super) enum Source {
    AppleAlarms,
    AppleAlarmsWrite,
    AppleFiles,
    AppleCalendar,
    AppleContacts,
    AppleContactsWrite,
    AppleReminders,
    AppleRemindersWrite,
    AppleMusic,
    AppleMusicWrite,
    AppleMail,
    AppleMailWrite,
    AppleLocation,
    ApplePhotos,
    AppleNotes,
    AppleNotesWrite,
    AppleVoiceMemos,
}

impl Source {
    pub(super) const ALL: [Self; 17] = [
        Self::AppleAlarms,
        Self::AppleAlarmsWrite,
        Self::AppleFiles,
        Self::AppleCalendar,
        Self::AppleContacts,
        Self::AppleContactsWrite,
        Self::AppleReminders,
        Self::AppleRemindersWrite,
        Self::AppleMusic,
        Self::AppleMusicWrite,
        Self::AppleMail,
        Self::AppleMailWrite,
        Self::AppleLocation,
        Self::ApplePhotos,
        Self::AppleNotes,
        Self::AppleNotesWrite,
        Self::AppleVoiceMemos,
    ];

    #[cfg(target_os = "macos")]
    fn automation(self) -> bool {
        matches!(
            self,
            Self::AppleMusic | Self::AppleMusicWrite | Self::AppleMail | Self::AppleMailWrite
        )
    }

    pub(super) fn supported(self) -> bool {
        #[cfg(target_os = "macos")]
        {
            !matches!(
                self,
                Self::AppleAlarms | Self::AppleAlarmsWrite | Self::AppleFiles | Self::AppleLocation
            )
        }
        #[cfg(target_os = "ios")]
        {
            !matches!(
                self,
                Self::AppleMail
                    | Self::AppleMailWrite
                    | Self::AppleNotes
                    | Self::AppleNotesWrite
                    | Self::AppleVoiceMemos
            )
        }
        #[cfg(not(any(target_os = "macos", target_os = "ios")))]
        {
            let _ = self;
            false
        }
    }

    pub(super) fn id(self) -> &'static str {
        match self {
            Self::AppleAlarms => "apple-alarms",
            Self::AppleAlarmsWrite => "apple-alarms-write",
            Self::AppleFiles => "apple-files",
            Self::AppleCalendar => "apple-calendar",
            Self::AppleContacts => "apple-contacts",
            Self::AppleContactsWrite => "apple-contacts-write",
            Self::AppleReminders => "apple-reminders",
            Self::AppleRemindersWrite => "apple-reminders-write",
            Self::AppleMusic => "apple-music",
            Self::AppleMusicWrite => "apple-music-write",
            Self::AppleMail => "apple-mail",
            Self::AppleMailWrite => "apple-mail-write",
            Self::AppleLocation => "apple-location",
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
    fn yonder_voice_memos_status(probe: bool) -> i32;
    #[cfg(target_os = "macos")]
    fn yonder_voice_memos_request() -> i32;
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
    if !source.supported() {
        return "unsupported";
    }
    match source {
        #[cfg(target_os = "ios")]
        Source::AppleAlarms | Source::AppleAlarmsWrite => {
            permission_name(unsafe { super::alarms::yonder_apple_alarms_status() })
        }
        #[cfg(target_os = "ios")]
        Source::AppleFiles => "undetermined",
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
        #[cfg(target_os = "macos")]
        Source::AppleMail | Source::AppleMailWrite => {
            permission_name(super::mac_automation::status(source, false, false))
        }
        #[cfg(target_os = "ios")]
        Source::AppleLocation => permission_name(super::location::status()),
        Source::ApplePhotos => permission_name(unsafe { yonder_apple_photos_status() }),
        #[cfg(target_os = "macos")]
        Source::AppleNotes | Source::AppleNotesWrite => crate::selected_note::status(false),
        #[cfg(target_os = "macos")]
        Source::AppleVoiceMemos => permission_name(unsafe { yonder_voice_memos_status(false) }),
        _ => "unsupported",
    }
}

extern "C" fn permission_reply(context: *mut c_void, status: i32) {
    let sender = unsafe { Box::from_raw(context.cast::<async_runtime::Sender<i32>>()) };
    let _ = sender.try_send(status);
}

pub(super) async fn request_permission(connector_id: Source) -> Result<&'static str, String> {
    if !connector_id.supported() {
        return Ok("unsupported");
    }
    if connector_id == Source::AppleLocation {
        return blocking(move || Ok(permission_status(connector_id))).await;
    }
    #[cfg(target_os = "macos")]
    {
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
        if matches!(connector_id, Source::AppleNotes | Source::AppleNotesWrite) {
            return blocking(|| Ok(crate::selected_note::status(true))).await;
        }
        if connector_id == Source::AppleVoiceMemos {
            return blocking(|| Ok(permission_name(unsafe { yonder_voice_memos_request() })))
                .await;
        }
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
            _ => unreachable!(),
        }
    }
    Ok(contacts_permission(
        connector_id,
        receiver.recv().await.ok_or("operation_failed")?,
    ))
}

pub(super) async fn open_settings(connector_id: Source) -> Result<(), String> {
    if !connector_id.supported() {
        return Err("unsupported".into());
    }
    #[cfg(target_os = "macos")]
    let opened = blocking(move || {
        let resource = match connector_id {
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
            _ => return Err("unsupported".into()),
        };
        Ok(unsafe { yonder_apple_open_resource_settings(resource) })
    })
    .await?;
    #[cfg(target_os = "ios")]
    let opened = {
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

pub(super) fn read_access_mode_granted(source: Source) -> Option<&'static str> {
    #[cfg(target_os = "macos")]
    if source.automation() {
        return (super::mac_automation::status(source, false, true) == 1).then_some("full");
    }
    #[cfg(target_os = "macos")]
    if matches!(source, Source::AppleNotes | Source::AppleNotesWrite) {
        return (crate::selected_note::status_for_grant() == "granted").then_some("full");
    }
    #[cfg(target_os = "macos")]
    if source == Source::AppleVoiceMemos {
        return (permission_name(unsafe { yonder_voice_memos_status(true) }) == "granted")
            .then_some("full");
    }
    match permission_status(source) {
        "granted" => Some("full"),
        "limited" => Some("limited"),
        _ => None,
    }
}

pub(super) fn can_read_granted(source: Source) -> bool {
    read_access_mode_granted(source).is_some()
}
