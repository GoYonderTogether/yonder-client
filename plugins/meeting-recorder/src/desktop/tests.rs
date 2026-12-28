use super::*;

#[test]
fn capture_trims_the_last_wav_to_the_server_duration_limit() {
    let root = std::env::temp_dir().join(format!("yonder-recorder-limit-{}", std::process::id()));
    let store = Store::new(root.clone()).unwrap();
    let mut recording = store.create("owner", "Fixture", 44_100, 2).unwrap();
    recording.saved_duration_ms = 21_600_000 - 3;
    recording.segments.push(crate::Segment {
        index: 0,
        duration_ms: recording.saved_duration_ms,
        byte_length: 0,
    });
    let mut pending = vec![1; 1000];
    flush_pending(&store, &mut recording, &mut pending, false).unwrap();
    flush_pending(&store, &mut recording, &mut pending, true).unwrap();
    assert_eq!(recording.saved_duration_ms, 21_600_000);
    assert_eq!(recording.segments.len(), 2);
    assert_eq!(recording.segments[1].duration_ms, 3);
    assert_eq!(recording.segments[1].byte_length, 44 + 133 * 2 * 2);
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn manifest_failure_does_not_duplicate_audio_when_finishing() {
    let root = std::env::temp_dir().join(format!("yonder-recorder-flush-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let store = Store::new(root.clone()).unwrap();
    let mut recording = store.create("owner", "Fixture", 8000, 1).unwrap();
    let blocked = root
        .join("owner")
        .join(&recording.id)
        .join("recording.pending");
    std::fs::create_dir(&blocked).unwrap();
    let mut pending = vec![111; 32_000];
    pending.extend(vec![222; 8000]);
    assert!(flush_pending(&store, &mut recording, &mut pending, false).is_err());
    assert_eq!(pending.len(), 8000);
    std::fs::remove_dir(blocked).unwrap();
    flush_pending(&store, &mut recording, &mut pending, true).unwrap();
    store
        .finish(&mut recording, Some("injected_manifest_failure".into()))
        .unwrap();
    assert_eq!(recording.saved_duration_ms, 5000);
    assert_eq!(recording.segments.len(), 2);
    assert_eq!(
        store.read_audio("owner", &recording.id, 0).unwrap().len(),
        64_044
    );
    assert_eq!(
        store.read_audio("owner", &recording.id, 1).unwrap().len(),
        16_044
    );
    assert_eq!(recording.state, "interrupted");
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn a_missing_pinned_microphone_never_reopens_on_the_system_default() {
    let root = std::env::temp_dir().join(format!("yonder-recorder-input-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let store = Store::new(root.clone()).unwrap();
    let mut recording = store.create("owner", "Fixture", 8000, 1).unwrap();
    recording.input_id = Some("missing-host:missing-device".into());
    store.append(&mut recording, &[123; 800]).unwrap();
    store
        .finish(&mut recording, Some("input_disconnected".into()))
        .unwrap();
    let id = recording.id.clone();

    let recorder = DesktopRecorder::new(root.clone()).unwrap();
    let state = recorder.set_owner(Some("owner".into())).unwrap();
    assert!(state.input_selection_supported);
    assert_eq!(
        recorder.resume("owner".into(), id.clone()).unwrap_err(),
        "input_unavailable"
    );
    assert_eq!(
        recorder
            .set_input(
                "owner".into(),
                id.clone(),
                "missing-host:other-device".into()
            )
            .unwrap_err(),
        "input_unavailable",
    );
    assert_eq!(
        store.list("owner", None).unwrap()[0].ended_at,
        recording.ended_at
    );
    assert_eq!(
        recorder.read_audio("owner".into(), id, 0).unwrap().len(),
        1_644
    );
    std::fs::remove_dir_all(root).unwrap();
}

fn fixture_worker(name: &str, capture: Capture) -> (Worker, PathBuf) {
    let root = std::env::temp_dir().join(format!("yonder-{name}-{}", std::process::id()));
    let store = Store::new(root.clone()).unwrap();
    let recording = store.create("owner", "Fixture", 8000, 1).unwrap();
    let worker = Worker {
        store,
        owner: Some("owner".into()),
        active: Some(Active {
            capture,
            recording,
            pending: Vec::new(),
            last_audio: crate::capture_clock::now(),
            audio_level: 0.0,
            zero_samples: 0,
            input_fallback: false,
            probed_gap: false,
            paused: false,
            preview: None,
        }),
        cached_recordings: None,
        preview_tail: None,
        restart: None,
        on_active: Box::new(|_| {}),
    };
    (worker, root)
}

#[test]
fn active_polls_only_skip_history_while_the_same_snapshot_is_current() {
    let capture = Capture::fixture("fixture", false, vec![vec![100; 40_000]]);
    let (mut worker, root) = fixture_worker("active-cache", capture);
    let mut saved = worker.store.create("owner", "Saved", 8000, 1).unwrap();
    worker.store.append(&mut saved, &[5; 800]).unwrap();
    worker.store.finish(&mut saved, None).unwrap();

    let full = worker.state().unwrap();
    let revision = full.history_revision;
    assert!(revision.is_some() && !full.active_only);
    assert_eq!(full.recordings.len(), 2);
    let id = full.active_id.unwrap();
    let known = |count: usize, input: Option<&str>| KnownActive {
        id: id.clone(),
        segment_count: count,
        input_id: input.map(str::to_owned),
    };
    assert!(worker
        .handle(Action::State(
            "other".into(),
            revision,
            Some(known(0, None))
        ))
        .is_err());
    let empty = worker.state_since(revision, Some(known(0, None))).unwrap();
    assert!(empty.active_duration_ms.is_none() && empty.recordings.len() == 1);
    worker
        .drain_with(|_, _| panic!("unexpected fallback"))
        .unwrap();
    let poll = worker.state_since(revision, None).unwrap();
    assert!(poll.active_only && poll.audio_level > 0.0);
    assert_eq!(poll.history_revision, revision);
    assert_eq!(poll.recordings.len(), 1);
    assert_eq!(poll.recordings[0].id, id);
    assert_eq!(poll.recordings[0].duration_ms, 5000);
    assert_eq!(poll.recordings[0].saved_duration_ms, 4000);
    assert_eq!(poll.recordings[0].segments.len(), 1);
    let wire = serde_json::to_value(poll).unwrap();
    assert_eq!(wire["activeOnly"], true);
    assert_eq!(wire["historyRevision"], revision.unwrap());
    assert!(wire.get("activeDurationMs").is_none());
    assert_eq!(worker.state().unwrap().recordings.len(), 2);

    let mut wrong = known(1, None);
    wrong.id = "different".into();
    assert_eq!(
        worker
            .state_since(revision, Some(wrong))
            .unwrap()
            .recordings
            .len(),
        2
    );
    let progress = worker.state_since(revision, Some(known(1, None))).unwrap();
    assert!(progress.active_only && progress.recordings.is_empty());
    assert_eq!(
        progress.audio_level,
        wire["audioLevel"].as_f64().unwrap() as f32
    );
    assert_eq!(
        serde_json::to_value(progress).unwrap()["activeDurationMs"],
        5000
    );

    // A route change between commits must update the input even at the same segment count.
    worker
        .active
        .as_mut()
        .unwrap()
        .switch(
            &worker.store,
            Capture::fixture("internal", false, vec![]),
            true,
        )
        .unwrap();
    let changed = worker.state_since(revision, Some(known(1, None))).unwrap();
    assert!(changed.input_fallback && changed.active_duration_ms.is_none());
    assert_eq!(changed.recordings[0].input_id.as_deref(), Some("internal"));
    assert_eq!(changed.recordings[0].segments.len(), 1);

    worker
        .handle(Action::Pause("owner".into(), id.clone()))
        .unwrap();
    let paused = worker
        .state_since(revision, Some(known(1, Some("internal"))))
        .unwrap();
    assert!(paused.active_only && paused.paused);
    assert_eq!(paused.recordings[0].saved_duration_ms, 5000);
    assert_eq!(paused.recordings[0].segments.len(), 2);
    let known = || Some(known(2, Some("internal")));
    let progress = worker.state_since(revision, known()).unwrap();
    assert!(progress.paused && progress.input_fallback && progress.recordings.is_empty());
    assert_eq!(progress.active_duration_ms, Some(5000));
    worker
        .handle(Action::Resume("owner".into(), id.clone()))
        .unwrap();
    // An upload reader can repopulate the invalidated cache before the next poll.
    worker
        .handle(Action::RemoveEnded("owner".into(), saved.id))
        .unwrap();
    worker.manifests().unwrap();
    let refreshed = worker.state_since(revision, known()).unwrap();
    assert!(!refreshed.active_only && !refreshed.paused);
    assert_ne!(refreshed.history_revision, revision);
    assert_eq!(refreshed.recordings.len(), 1);
    worker.finish(Some("input_disconnected".into())).unwrap();
    let stopped = worker
        .state_since(refreshed.history_revision, known())
        .unwrap();
    assert!(!stopped.active_only && stopped.history_revision.is_none());
    assert_eq!(stopped.recordings[0].state, "interrupted");
    assert_eq!(stopped.recordings[0].segments.len(), 2);
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn full_state_keeps_the_live_row_when_its_manifest_is_unreadable() {
    let (mut worker, root) =
        fixture_worker("active-gap", Capture::fixture("fixture", false, vec![]));
    let active = worker.active.as_mut().unwrap();
    active.pending = vec![1; 800];
    let id = active.recording.id.clone();
    let mut newer = worker.store.create("owner", "Newer", 8000, 1).unwrap();
    newer.started_at = active.recording.started_at + 1;
    worker.store.finish(&mut newer, None).unwrap();
    let file = root.join("owner").join(&id).join("recording.json");
    std::fs::rename(&file, file.with_extension("unavailable")).unwrap();

    let full = worker.state().unwrap();
    assert_eq!(full.recordings.len(), 2);
    assert_eq!(full.recordings[0].id, newer.id);
    assert_eq!(full.recordings[1].id, id);
    assert_eq!(full.recordings[1].duration_ms, 100);
    assert_eq!(worker.manifests().unwrap().len(), 1);
    assert!(!file.exists());
    worker.active.as_mut().unwrap().recording.owner_id = "other".into();
    assert_eq!(worker.state().unwrap_err(), "meeting_owner_mismatch");
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn idle_polls_share_one_snapshot_until_reload_recovery_or_owner_change() {
    let (mut worker, root) =
        fixture_worker("idle-cache", Capture::fixture("fixture", false, vec![]));
    worker.finish(None).unwrap();
    let initial = worker.manifests().unwrap();
    let folder = root.join("owner").join(&initial[0].id);
    let manifest = folder.join("recording.json");
    let unavailable = folder.join("unavailable");
    std::fs::rename(&manifest, &unavailable).unwrap();
    for _ in 0..20 {
        assert_eq!(worker.state().unwrap().recordings.len(), 1);
        assert!(Arc::ptr_eq(&initial, &worker.manifests().unwrap()));
    }
    // An explicit same-owner reload checks disk immediately. Skipped files are retried.
    worker.handle(Action::Owner(Some("owner".into()))).unwrap();
    assert!(worker.manifests().unwrap().is_empty());
    std::fs::rename(&unavailable, &manifest).unwrap();
    worker.cached_recordings.as_mut().unwrap().loaded -= Duration::from_secs(61);
    assert_eq!(worker.state().unwrap().recordings[0].id, initial[0].id);
    worker.handle(Action::Owner(Some("other".into()))).unwrap();
    assert!(worker.state().unwrap().recordings.is_empty());
    assert!(worker.handle(Action::Manifests("owner".into())).is_err());
    worker.handle(Action::Owner(None)).unwrap();
    assert!(worker.state().unwrap().recordings.is_empty());
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn live_progress_overlays_the_snapshot_and_interruption_and_stop_replace_it() {
    let (mut worker, root) = fixture_worker(
        "capture-cache",
        Capture::fixture("fixture", false, vec![vec![1; 8000]]),
    );
    let initial = worker.manifests().unwrap();
    let id = initial[0].id.clone();
    worker
        .handle(Action::Pause("owner".into(), id.clone()))
        .unwrap();
    assert_eq!(
        worker.state().unwrap().recordings[0].saved_duration_ms,
        1000
    );
    assert_eq!(initial[0].saved_duration_ms, 0);
    worker
        .handle(Action::Resume("owner".into(), id.clone()))
        .unwrap();
    worker.handle(Action::InterruptForRestart(false)).unwrap();
    assert_eq!(worker.manifests().unwrap()[0].state, "interrupted");
    assert_eq!(
        worker.manifests().unwrap()[0].error.as_deref(),
        Some("meeting_app_restarting_live")
    );
    assert!(worker.state().unwrap().input_selection_supported);
    worker.handle(Action::Stop("owner".into(), id)).unwrap();
    assert_eq!(worker.manifests().unwrap()[0].state, "ended");
    assert!(!worker.state().unwrap().input_selection_supported);
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn unplug_flushes_the_headset_tail_then_records_the_internal_mic_in_the_same_wav() {
    let headset = Capture::fixture("headset", true, vec![vec![111; 24_000]]);
    let (mut worker, root) = fixture_worker("input-fallback", headset);
    let id = worker.state().unwrap().active_id.unwrap();
    worker
        .drain_with(|previous, format| {
            assert_eq!((previous, format), ("headset", (8000, 1)));
            Some(Capture::fixture("internal", false, vec![vec![222; 16_000]]))
        })
        .unwrap();
    worker.drain_with(|_, _| panic!("second fallback")).unwrap();
    let state = worker.state().unwrap();
    assert_eq!(state.active_id.as_ref(), Some(&id));
    assert!(state.input_fallback);
    assert_eq!(state.recordings[0].input_id.as_deref(), Some("internal"));
    assert_eq!(state.recordings[0].duration_ms, 5000);
    worker.set_input(&id, "internal").unwrap();
    assert!(!worker.state().unwrap().input_fallback);
    worker.finish(None).unwrap();
    let first = worker.store.read_audio("owner", &id, 0).unwrap();
    let second = worker.store.read_audio("owner", &id, 1).unwrap();
    let mut before = vec![111; 24_000];
    before.extend(vec![222; 8_000]);
    assert_eq!(first, crate::wav::encode(&before, 8000, 1));
    assert_eq!(second, crate::wav::encode(&[222; 8_000], 8000, 1));
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn a_callback_stall_only_probes_once_until_new_samples_arrive() {
    let (mut worker, root) =
        fixture_worker("input-stall", Capture::fixture("headset", false, vec![]));
    let active = worker.active.as_mut().unwrap();
    let mut probes = 0;
    for ms in [0, 999, 1999, 2000, 2020, 4999] {
        active
            .recover_input(&worker.store, None, Duration::from_millis(ms), |_, _| {
                probes += 1;
                None
            })
            .unwrap();
        assert_eq!(probes, usize::from(ms >= 2000));
    }
    // A callback ends the dry spell and permits one new attempt on a later stall.
    active.capture = Capture::fixture("headset", false, vec![vec![100; 800]]);
    active
        .read_input(&worker.store, |_, _| panic!("audio is flowing"))
        .unwrap();
    active
        .recover_input(&worker.store, None, Duration::from_secs(2), |_, _| {
            Some(Capture::fixture("internal", false, vec![vec![200; 800]]))
        })
        .unwrap();
    assert!(active.input_fallback);
    active
        .recover_input(&worker.store, None, Duration::from_secs(3), |_, _| {
            panic!("loop")
        })
        .unwrap();
    worker.finish(None).unwrap();
    assert_eq!(worker.state().unwrap().recordings[0].saved_duration_ms, 200);
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn paused_or_ended_recordings_never_open_another_input() {
    let (mut worker, root) =
        fixture_worker("paused-input", Capture::fixture("headset", true, vec![]));
    worker.active.as_mut().unwrap().paused = true;
    worker.drain_with(|_, _| panic!("paused")).unwrap();
    worker.handle(Action::Owner(None)).unwrap();
    worker.drain_with(|_, _| panic!("signed out")).unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn missing_built_in_interrupts_safely_and_preserves_already_received_audio() {
    let (mut worker, root) = fixture_worker(
        "no-fallback",
        Capture::fixture("headset", true, vec![vec![321; 8000]]),
    );
    let error = worker.drain_with(|_, _| None).unwrap_err();
    assert_eq!(error, "input_disconnected");
    worker.finish(Some(error)).unwrap();
    let state = worker.state().unwrap();
    assert!(!state.input_fallback);
    assert_eq!(state.recordings[0].state, "interrupted");
    assert_eq!(state.recordings[0].saved_duration_ms, 1000);
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn ten_seconds_of_digital_zero_warns_without_switching_and_room_tone_clears_it() {
    let (mut worker, root) = fixture_worker(
        "input-silent",
        Capture::fixture("headset", false, vec![vec![0; 79_999]]),
    );
    worker
        .drain_with(|_, _| panic!("silence is not device loss"))
        .unwrap();
    assert!(!worker.state().unwrap().audio_silent);
    worker.active.as_mut().unwrap().capture = Capture::fixture("headset", false, vec![vec![0]]);
    worker
        .drain_with(|_, _| panic!("silence is not device loss"))
        .unwrap();
    assert!(worker.state().unwrap().audio_silent);
    worker.active.as_mut().unwrap().capture = Capture::fixture("headset", false, vec![vec![-1]]);
    worker.drain_with(|_, _| panic!("quiet input")).unwrap();
    assert!(!worker.state().unwrap().audio_silent);
    worker.finish(None).unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn mobile_health_survives_the_native_bridge_and_old_clients_default_to_normal() {
    let mut payload =
        serde_json::json!({"supported":true,"activeId":"recording","audioLevel":0,"recordings":[]});
    let old: RecorderState = serde_json::from_value(payload.clone()).unwrap();
    assert!(!old.input_recovering && !old.input_fallback && !old.audio_silent);
    for key in ["inputRecovering", "inputFallback", "audioSilent"] {
        payload[key] = true.into();
    }
    let new: RecorderState = serde_json::from_value(payload).unwrap();
    let serialized = serde_json::to_value(new).unwrap();
    assert!(serialized.get("activeOnly").is_none());
    assert!(serialized.get("historyRevision").is_none());
    assert!(serialized.get("activeDurationMs").is_none());
    for key in ["inputRecovering", "inputFallback", "audioSilent"] {
        assert_eq!(serialized[key], true);
    }
}

#[test]
fn primary_release_rechecks_backup_and_error_on_disk_before_removing_audio() {
    let root = std::env::temp_dir().join(format!("yonder-recorder-release-{}", std::process::id()));
    let store = Store::new(root.clone()).unwrap();
    let mut record = store.create("owner", "Fixture", 8000, 1).unwrap();
    store.append(&mut record, &[123; 800]).unwrap();
    store.finish(&mut record, None).unwrap();
    let recorder = DesktopRecorder::new(root.clone()).unwrap();
    recorder.set_owner(Some("owner".into())).unwrap();
    let id = record.id.clone();
    let release = || recorder.remove_ended("owner".into(), id.clone()).unwrap();
    record.backup = Some(crate::model::BackupSource {
        meeting_id: "meeting".into(),
        source_id: "source".into(),
        clock_offset_ms: 0,
        first_segment_index: 0,
    });
    store.save(&record).unwrap();
    assert!(!release());
    record.backup = None;
    record.error = Some("storage_failed".into());
    store.save(&record).unwrap();
    assert!(!release());
    assert!(store.read_audio("owner", &id, 0).is_ok());
    record.error = None;
    store.save(&record).unwrap();
    assert!(release());
    assert!(recorder
        .get_state("owner".into())
        .unwrap()
        .recordings
        .is_empty());
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn capture_interruption_preserves_only_queued_samples_before_the_gap() {
    let (mut worker, root) = fixture_worker(
        "capture-gap-tail",
        Capture::fixture("fixture", false, vec![]),
    );
    let active = worker.active.as_mut().unwrap();
    let id = active.recording.id.clone();
    active.last_audio = Duration::from_secs(1);
    active.pending = vec![10; 800];
    let (sender, receiver) = mpsc::channel();
    active.capture.receiver = receiver;
    sender
        .send((vec![11; 800], Duration::from_millis(1100)))
        .unwrap();
    sender
        .send((vec![20; 800], Duration::from_secs(8)))
        .unwrap();
    worker
        .finish(Some("meeting_audio_capture_interrupted".into()))
        .unwrap();
    let row = &worker.manifests().unwrap()[0];
    assert_eq!(row.state, "interrupted");
    assert_eq!(row.saved_duration_ms, 200);
    let mut expected = vec![10; 800];
    expected.extend(vec![11; 800]);
    assert_eq!(
        worker.store.read_audio("owner", &id, 0).unwrap(),
        crate::wav::encode(&expected, 8000, 1)
    );
    std::fs::remove_dir_all(root).unwrap();
}
