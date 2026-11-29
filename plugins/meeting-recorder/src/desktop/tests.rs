use super::*;

#[test]
fn capture_trims_the_last_wav_to_the_server_duration_limit() {
    let root = std::env::temp_dir().join(format!("yonder-recorder-limit-{}", std::process::id()));
    let store = Store::new(root.clone()).unwrap();
    let mut recording = store.create("owner", "Fixture", 44_100, 2).unwrap();
    recording.saved_duration_ms = 7_200_000 - 3;
    recording.segments.push(crate::Segment {
        index: 0,
        duration_ms: recording.saved_duration_ms,
        byte_length: 0,
    });
    let mut pending = vec![1; 1000];
    flush_pending(&store, &mut recording, &mut pending, false).unwrap();
    flush_pending(&store, &mut recording, &mut pending, true).unwrap();
    assert_eq!(recording.saved_duration_ms, 7_200_000);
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
