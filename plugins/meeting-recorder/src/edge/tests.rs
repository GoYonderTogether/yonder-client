use super::*;

#[test]
fn account_change_fences_in_flight_results_even_with_reused_reader() {
    let mut state = State::default();
    state.change_owner(Some("a".into()));
    let first = Arc::new(Mutex::new(None));
    state.reader = Some(Reader {
        id: "reader".into(),
        slot: first.clone(),
    });
    assert!(state.current("a", "reader", &first));
    assert!(state.reader("b", "reader").is_err());
    assert!(state.reader("a", "different").is_err());
    let generation = state.generation;
    state.change_owner(Some("a".into()));
    assert_eq!(state.generation, generation);
    state.change_owner(None);
    assert!(state.reader("a", "reader").is_err());
    state.change_owner(Some("a".into()));
    state.reader = Some(Reader {
        id: "reader".into(),
        slot: Arc::new(Mutex::new(None)),
    });
    assert_ne!(state.generation, generation);
    assert!(!state.current("a", "reader", &first));
}

#[test]
fn pcm_is_bounded_little_endian_and_requires_full_samples() {
    assert_eq!(samples(&[255, 255, 1, 0], 4).unwrap(), vec![-1, 1]);
    for invalid in [&[][..], &[1], &[1, 2, 3], &[1, 2, 3, 4, 5, 6]] {
        assert!(samples(invalid, 4).is_err());
    }
}

#[test]
fn failures_park_until_connectivity_foreground_or_owner_changes() {
    let mut state = State::default();
    state.change_owner(Some("owner".into()));
    let now = Instant::now();
    let flags = LIVE | FETCH;
    for i in 0..4 {
        let t = now + Duration::from_secs(i * 600);
        assert!(state.may_retry(flags, t));
        state.failed(t);
        assert!(!state.may_retry(flags, t));
    }
    let later = now + Duration::from_secs(3600);
    assert!(!state.may_retry(flags, later));
    assert!(state.may_retry(LIVE, later));
    assert!(state.may_retry(flags, later));
    state.failed(later);
    state.wake();
    assert!(state.may_retry(flags, later));
    state.failed(later);
    state.change_owner(None);
    assert!(state.may_retry(flags, later));
}

#[test]
fn installed_models_work_offline_but_stop_under_pressure() {
    assert!(!routes(0, LIVE | BATCH | FETCH, true).streaming);
    assert!(routes(LIVE, LIVE, true).streaming);
    assert!(!routes(LIVE | BATCH, 0, true).streaming);
    assert!(!routes(BATCH, BATCH, false).batch);
    assert!(routes(BATCH, BATCH, true).batch);
    assert!(!routes(LIVE | BATCH, LIVE, true).batch);
}
