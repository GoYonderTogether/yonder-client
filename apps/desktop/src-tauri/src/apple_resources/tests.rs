use super::*;

#[path = "calendar_write.rs"]
mod calendar_write;

#[test]
fn read_calendar_never_dispatches_writes() {
    for name in ["apple_calendar_create", "apple_calendar_update"] {
        assert!(operation::operation_kind(Source::AppleCalendar, name).is_err());
    }
}

#[test]
fn an_older_permission_check_cannot_restore_revoked_readiness() {
    let state = AppleResources::default();
    let context = Context {
        owner_id: "mem_a".into(),
        device_id: "dev_a".into(),
        session_id: "ses_a".into(),
    };
    let revision = Revision {
        id: "con_a".into(),
        revision: 1,
    };
    {
        let mut store = state.store.lock().unwrap();
        store.context = Some(context.clone());
        store.grants.push(Grant {
            owner_id: context.owner_id.clone(),
            device_id: context.device_id.clone(),
            connection_id: revision.id.clone(),
            connector_id: Source::AppleCalendar.id().into(),
            scope: "device".into(),
            root: PathBuf::new(),
            capabilities: Default::default(),
            revision: revision.revision,
        });
    }
    let earlier = state.invalidate_ready();
    let latest = state.invalidate_ready();
    assert!(state
        .complete_ready(&context, latest, &[], &[])
        .unwrap()
        .is_empty());
    assert_eq!(
        state.complete_ready(
            &context,
            earlier,
            &[(Source::AppleCalendar.id(), "full")],
            &[revision]
        ),
        Err("cancelled".into()),
    );
    assert!(state.store.lock().unwrap().allowed.is_empty());
}

#[test]
fn limited_access_mode_is_reported_on_ready_entry() {
    let state = AppleResources::default();
    let context = Context {
        owner_id: "mem_a".into(),
        device_id: "dev_a".into(),
        session_id: "ses_a".into(),
    };
    {
        let mut store = state.store.lock().unwrap();
        store.context = Some(context.clone());
        for (id, source) in [("con_photos", Source::ApplePhotos), ("con_cal", Source::AppleCalendar)] {
            store.grants.push(Grant {
                owner_id: context.owner_id.clone(),
                device_id: context.device_id.clone(),
                connection_id: id.into(),
                connector_id: source.id().into(),
                scope: "device".into(),
                root: PathBuf::new(),
                capabilities: Default::default(),
                revision: 1,
            });
        }
    }
    let epoch = state.invalidate_ready();
    let ready = state
        .complete_ready(
            &context,
            epoch,
            &[
                (Source::ApplePhotos.id(), "limited"),
                (Source::AppleCalendar.id(), "full"),
            ],
            &[
                Revision { id: "con_photos".into(), revision: 1 },
                Revision { id: "con_cal".into(), revision: 1 },
            ],
        )
        .unwrap();
    assert_eq!(ready.len(), 2);
    assert_eq!(ready[0]["id"], "con_photos");
    assert_eq!(ready[0]["accessMode"], "limited");
    assert_eq!(ready[1]["id"], "con_cal");
    assert!(ready[1].get("accessMode").is_none());
}

#[test]
fn location_only_accepts_an_on_demand_read_for_the_bound_device() {
    let source = Source::AppleLocation;
    assert!(source.supported());
    assert_eq!(tools_version(source.id()), 16);
    let read = operation::operation_kind(source, "apple_location_current").unwrap();
    assert_eq!(read, operation::Operation::Read);
    assert!(operation::operation_kind(source, "apple_location_history").is_err());
    assert!(operation::valid_args(source, read, &json!({})));
    assert!(operation::valid_args(source, read, &json!({"includeAddress":true})));
    assert!(!operation::valid_args(source, read, &json!({"deviceId":"other"})));

    let context = Context {
        owner_id: "member".into(),
        device_id: "mac".into(),
        session_id: "session".into(),
    };
    let state = AppleResources::default();
    {
        let mut store = state.store.lock().unwrap();
        store.context = Some(context.clone());
        store.grants.push(Grant {
            owner_id: context.owner_id.clone(),
            device_id: context.device_id.clone(),
            connection_id: "location".into(),
            connector_id: source.id().into(),
            scope: "device".into(),
            root: PathBuf::new(),
            capabilities: Default::default(),
            revision: 2,
        });
    }
    let refresh = |revision| {
        state.complete_ready(
            &context,
            state.invalidate_ready(),
            &[(source.id(), "limited")],
            &[Revision { id: "location".into(), revision }],
        ).unwrap()
    };
    assert!(refresh(1).is_empty());
    assert_eq!(refresh(2), vec![json!({
        "id": "location", "revision": 2, "toolsVersion": 16, "accessMode": "limited"
    })]);
    let store = state.store.lock().unwrap();
    assert!(store.grant_for(&context, "location").is_ok());
    for other in [
        Context { owner_id: "other".into(), ..context.clone() },
        Context { device_id: "phone".into(), ..context.clone() },
        Context { session_id: "old".into(), ..context.clone() },
    ] {
        assert!(store.grant_for(&other, "location").is_err());
    }
}

#[test]
fn platform_support_and_tools_version_match_target_os() {
    #[cfg(target_os = "macos")]
    {
        assert!(!Source::AppleAlarms.supported());
        assert!(!Source::AppleAlarmsWrite.supported());
        assert!(Source::AppleReminders.supported());
        assert!(Source::AppleNotes.supported());
        assert!(Source::AppleVoiceMemos.supported());
        assert_eq!(tools_version(Source::AppleAlarms.id()), TOOLS_VERSION);
    }
    #[cfg(target_os = "ios")]
    {
        assert!(Source::AppleAlarms.supported());
        assert!(Source::AppleReminders.supported());
        assert!(!Source::AppleNotes.supported());
        assert!(!Source::AppleVoiceMemos.supported());
        assert!(!Source::AppleMail.supported());
        assert_eq!(tools_version(Source::AppleAlarms.id()), CLOCK_TOOLS_VERSION);
    }
    assert_eq!(tools_version(Source::AppleReminders.id()), TOOLS_VERSION);
}
