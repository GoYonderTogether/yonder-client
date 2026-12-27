use super::*;

fn directory() -> PathBuf {
    let path = std::env::temp_dir().join(format!(
        "yonder-recorder-test-{}-{}",
        std::process::id(),
        NEXT_ID.fetch_add(1, Ordering::Relaxed)
    ));
    let _ = fs::remove_dir_all(&path);
    path
}

#[test]
fn recover_committed_audio_even_if_manifest_was_not_updated() {
    let root = directory();
    let store = Store::new(root.clone()).unwrap();
    let mut recording = store
        .create_bound(
            "owner_a",
            "Meeting",
            8000,
            1,
            None,
            true,
            Some("live".into()),
            None,
            None,
        )
        .unwrap();
    store.append(&mut recording, &vec![1200; 32_000]).unwrap();
    // Second WAV was durably renamed, but the process died before saving its manifest entry.
    let path = store.recording_path("owner_a", &recording.id).unwrap();
    wav::atomic_write(
        &path.join("00000001.wav"),
        &wav::encode(&vec![-1200; 16_000], 8000, 1),
    )
    .unwrap();
    let items = store.list("owner_a", None).unwrap();
    assert_eq!(items[0].state, "interrupted");
    assert!(items[0].separate_speakers);
    assert_eq!(items[0].transport_mode.as_deref(), Some("live"));
    assert_eq!(items[0].saved_duration_ms, 6000);
    assert_eq!(items[0].segments.len(), 2);
    assert_eq!(
        store.read_audio("owner_a", &recording.id, 1).unwrap().len(),
        32_044
    );
    assert!(store.read_audio("owner_b", &recording.id, 0).is_err());
    assert!(store.list("../owner_a", None).is_err());
    let mut old = items[0].clone();
    assert!(store.append(&mut old, &[1, 2, 3]).is_err());
    assert_ne!(
        store.create("owner_a", "New", 8000, 1).unwrap().id,
        recording.id
    );
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn incomplete_tail_never_invalidates_committed_segments() {
    let root = directory();
    let store = Store::new(root.clone()).unwrap();
    let mut recording = store.create("owner_a", "Meeting", 8000, 1).unwrap();
    store.append(&mut recording, &vec![7; 32_000]).unwrap();
    let path = store.recording_path("owner_a", &recording.id).unwrap();
    fs::write(path.join("00000001.pending"), b"RIFF partial").unwrap();
    let items = store.list("owner_a", None).unwrap();
    assert_eq!(items[0].segments.len(), 1);
    assert!(!items[0].separate_speakers);
    assert!(serde_json::to_value(&items[0])
        .unwrap()
        .get("separateSpeakers")
        .is_none());
    assert_eq!(items[0].saved_duration_ms, 4000);
    assert_eq!(
        store.read_audio("owner_a", &recording.id, 0).unwrap().len(),
        64_044
    );
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn persistent_manifest_write_failure_still_returns_stopped_state_and_audio() {
    let root = directory();
    let store = Store::new(root.clone()).unwrap();
    let mut recording = store.create("owner_a", "Meeting", 8000, 1).unwrap();
    let path = store.recording_path("owner_a", &recording.id).unwrap();
    fs::create_dir(path.join("recording.pending")).unwrap();
    assert!(store.append(&mut recording, &vec![11; 32_000]).is_err());
    let items = store.list("owner_a", None).unwrap();
    assert_eq!(items[0].state, "interrupted");
    assert_eq!(items[0].saved_duration_ms, 4000);
    assert!(items[0]
        .error
        .as_ref()
        .unwrap()
        .contains("meeting_storage_unavailable"));
    assert_eq!(
        store.read_audio("owner_a", &recording.id, 0).unwrap().len(),
        64_044
    );
    // The write failure is deliberately still present on the second status read.
    assert_eq!(store.list("owner_a", None).unwrap()[0].state, "interrupted");
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn interrupted_recording_continues_into_the_same_recording_inside_the_window() {
    let root = directory();
    let store = Store::new(root.clone()).unwrap();
    let mut recording = store.create("owner_a", "Meeting", 8000, 1).unwrap();
    store.append(&mut recording, &vec![9; 32_000]).unwrap();
    store
        .finish(
            &mut recording,
            Some("meeting_audio_capture_interrupted".into()),
        )
        .unwrap();
    let mut reopened = store
        .reopen_with_input(
            "owner_a",
            &recording.id,
            Some("coreaudio:replacement".into()),
        )
        .unwrap();
    assert_eq!(
        (
            reopened.state.as_str(),
            reopened.ended_at,
            reopened.segments.len()
        ),
        ("recording", None, 1)
    );
    store.append(&mut reopened, &vec![9; 16_000]).unwrap();
    assert_eq!(reopened.segments.len(), 2);
    assert_eq!(reopened.segments[1].index, 1);
    assert_eq!(reopened.saved_duration_ms, 6000);
    let saved = store.list("owner_a", Some(&recording.id)).unwrap();
    assert_eq!(saved[0].input_id.as_deref(), Some("coreaudio:replacement"));
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn recording_cannot_continue_after_ten_minutes_or_after_a_storage_failure() {
    let root = directory();
    let store = Store::new(root.clone()).unwrap();
    let mut old = store.create("owner_a", "Old", 8000, 1).unwrap();
    store.append(&mut old, &vec![9; 32_000]).unwrap();
    store
        .finish(&mut old, Some("meeting_recording_interrupted".into()))
        .unwrap();
    old.ended_at = Some(now_ms() - crate::model::RESUME_WINDOW_MS - 1);
    store.save(&old).unwrap();
    assert_eq!(
        store.reopen("owner_a", &old.id).unwrap_err(),
        "meeting_resume_expired"
    );
    assert!(crate::model::upload_ready(&old, now_ms()));

    let mut broken = store.create("owner_a", "Broken", 8000, 1).unwrap();
    store.append(&mut broken, &vec![9; 32_000]).unwrap();
    store
        .finish(&mut broken, Some("meeting_audio_corrupt".into()))
        .unwrap();
    assert_eq!(
        store.reopen("owner_a", &broken.id).unwrap_err(),
        "meeting_not_resumable"
    );
    assert!(crate::model::upload_ready(&broken, now_ms()));
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn interrupted_recording_waits_for_the_window_and_ending_it_releases_it() {
    let root = directory();
    let store = Store::new(root.clone()).unwrap();
    let mut recording = store.create("owner_a", "Meeting", 8000, 1).unwrap();
    store.append(&mut recording, &vec![9; 32_000]).unwrap();
    store
        .finish(&mut recording, Some("meeting_recording_interrupted".into()))
        .unwrap();
    assert!(!crate::model::upload_ready(&recording, now_ms()));
    store.conclude("owner_a", &recording.id).unwrap();
    let ended = store.list("owner_a", None).unwrap().remove(0);
    assert_eq!(ended.state, "ended");
    assert!(ended.error.is_none());
    assert!(crate::model::upload_ready(&ended, now_ms()));
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn targeted_recovery_leaves_other_recordings_untouched() {
    let root = directory();
    let store = Store::new(root.clone()).unwrap();
    let mut other = store.create("owner_a", "Other", 8000, 1).unwrap();
    store.append(&mut other, &[7; 800]).unwrap();
    let other_manifest = root.join("owner_a").join(&other.id).join("recording.json");
    let original = fs::read(&other_manifest).unwrap();
    let target = store.create("owner_a", "Target", 8000, 1).unwrap();
    let path = root.join("owner_a").join(&target.id);
    let audio = wav::encode(&[9; 800], 8000, 1);
    // The WAV reached disk before the manifest update.
    fs::write(path.join("00000000.wav"), &audio).unwrap();
    let recovered = store.resumable("owner_a", &target.id).unwrap();
    assert_eq!(recovered.saved_duration_ms, 100);
    assert_eq!(fs::read(&other_manifest).unwrap(), original);

    store.reopen("owner_a", &target.id).unwrap();
    fs::write(path.join("00000001.wav"), &audio).unwrap();
    store.conclude("owner_a", &target.id).unwrap();
    let items = store.list("owner_a", Some(&other.id)).unwrap();
    let ended = items.iter().find(|r| r.id == target.id).unwrap();
    assert_eq!(ended.state, "ended");
    assert_eq!(ended.saved_duration_ms, 200);
    assert_eq!(store.read_audio("owner_a", &target.id, 1).unwrap(), audio);
    assert_eq!(fs::read(&other_manifest).unwrap(), original);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn targeted_lookup_rejects_inaccessible_recordings_before_recovery() {
    let root = directory();
    let store = Store::new(root.clone()).unwrap();
    let target = store.create("owner_a", "Target", 8000, 1).unwrap();
    let path = root.join("owner_a").join(&target.id);
    let manifest = path.join("recording.json");
    let rejected = |owner: &str, id: &str| {
        let before = fs::read(&manifest).unwrap();
        let missing = "meeting_audio_not_found";
        assert_eq!(store.resumable(owner, id).unwrap_err(), missing);
        assert_eq!(store.conclude(owner, id).unwrap_err(), missing);
        assert_eq!(fs::read(&manifest).unwrap(), before);
    };
    rejected("owner_b", &target.id);
    rejected("owner_a", &format!("../owner_a/{}", target.id));
    let mut wrong = target.clone();
    wrong.owner_id = "owner_b".into();
    fs::write(&manifest, serde_json::to_vec(&wrong).unwrap()).unwrap();
    rejected("owner_a", &target.id);
    wrong.owner_id = "owner_a".into();
    wrong.id = "other".into();
    fs::write(&manifest, serde_json::to_vec(&wrong).unwrap()).unwrap();
    rejected("owner_a", &target.id);
    fs::write(&manifest, b"{").unwrap();
    rejected("owner_a", &target.id);
    store.save(&target).unwrap();
    fs::write(path.join("audio-released"), b"1").unwrap();
    rejected("owner_a", &target.id);
    fs::remove_dir_all(root).unwrap();
}

#[cfg(unix)]
#[test]
fn targeted_recovery_never_follows_directory_or_manifest_links() {
    use std::os::unix::fs::symlink;
    let root = directory();
    let store = Store::new(root.clone()).unwrap();
    let target = store.create("owner_a", "Target", 8000, 1).unwrap();
    let path = root.join("owner_a").join(&target.id);
    let original = fs::read(path.join("recording.json")).unwrap();
    for entry in [
        path.join("recording.json"),
        path.clone(),
        root.join("owner_a"),
    ] {
        let moved = root.join("moved");
        fs::rename(&entry, &moved).unwrap();
        symlink(&moved, &entry).unwrap();
        assert!(store.resumable("owner_a", &target.id).is_err());
        assert!(store.conclude("owner_a", &target.id).is_err());
        assert!(store.list("owner_a", None).unwrap().is_empty());
        assert_eq!(fs::read(path.join("recording.json")).unwrap(), original);
        fs::remove_file(&entry).unwrap();
        fs::rename(moved, &entry).unwrap();
    }
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn corrupt_manifest_or_stray_directory_does_not_block_other_recordings() {
    let root = directory();
    let store = Store::new(root.clone()).unwrap();
    let mut valid = store.create("owner_a", "Valid", 8000, 1).unwrap();
    store.append(&mut valid, &vec![5; 16_000]).unwrap();
    store.finish(&mut valid, None).unwrap();

    let corrupt_dir = root.join("owner_a").join("r_corrupt_1");
    fs::create_dir_all(&corrupt_dir).unwrap();
    fs::write(corrupt_dir.join("recording.json"), b"{not valid json").unwrap();

    let stray_dir = root.join("owner_a").join(".stray folder");
    fs::create_dir_all(&stray_dir).unwrap();

    let items = store.list("owner_a", None).unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0].id, valid.id);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn remove_ended_deletes_only_ended_recordings_and_protects_active_or_interrupted() {
    let root = directory();
    let store = Store::new(root.clone()).unwrap();

    let mut active = store.create("owner_a", "Active", 16000, 1).unwrap();
    store.append(&mut active, &vec![1; 16_000]).unwrap();
    assert!(!store.remove_ended("owner_a", &active.id).unwrap());
    assert!(root.join("owner_a").join(&active.id).join("00000000.wav").exists());

    let mut interrupted = store.create("owner_a", "Interrupted", 16000, 1).unwrap();
    store.append(&mut interrupted, &vec![2; 16_000]).unwrap();
    store
        .finish(&mut interrupted, Some("meeting_recording_interrupted".into()))
        .unwrap();
    assert!(!store.remove_ended("owner_a", &interrupted.id).unwrap());
    assert!(root.join("owner_a").join(&interrupted.id).join("00000000.wav").exists());

    let mut ended = store.create("owner_a", "Ended", 16000, 1).unwrap();
    store.append(&mut ended, &vec![3; 16_000]).unwrap();
    store.finish(&mut ended, None).unwrap();
    let folder = root.join("owner_a").join(&ended.id);
    fs::write(folder.join("00000001.wav"), b"unconfirmed").unwrap();
    assert!(store.remove_ended("owner_a", &ended.id).is_err());
    assert!(folder.join("00000000.wav").exists());
    fs::remove_file(folder.join("00000001.wav")).unwrap();
    assert!(store.remove_ended("owner_a", &ended.id).unwrap());
    assert!(!store.list("owner_a", Some(&active.id)).unwrap().iter().any(|r| r.id == ended.id));
    assert!(!root.join("owner_a").join(&ended.id).join("00000000.wav").exists());
    assert!(root.join("owner_a").join(&ended.id).join("recording.json").exists());
    assert!(!store.remove_ended("owner_a", &ended.id).unwrap());

    fs::remove_dir_all(root).unwrap();
}
