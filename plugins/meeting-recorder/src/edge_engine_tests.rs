use super::*;

#[test]
fn gaps_cannot_be_joined_across_unrecorded_audio() {
    assert_eq!(media_start(9034, None).unwrap(), 9034 * 16);
    assert_eq!(media_start(9030, Some(9034 * 16)).unwrap(), 9030 * 16);
    assert!(media_start(9040, Some(9034 * 16)).is_err());
    assert!(media_start(8910, Some(9034 * 16)).is_err());
    assert!(media_start(u64::MAX, None).is_err());
}

#[test]
fn missing_weights_do_not_open_a_decoder() {
    let missing = Path::new("missing-asr-test-weights");
    assert!(Stream::load(missing).is_err());
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    assert!(transcribe(missing, &[0; 1600]).is_err());
}

#[test]
fn sentence_wire_format_keeps_the_original_time_and_commit_flag() {
    let line = Sentence {
        start_ms: 102_500,
        end_ms: 105_900,
        text: "test".into(),
        final_result: true,
    };
    assert_eq!(
        serde_json::to_value(line).unwrap(),
        serde_json::json!({
            "startMs": 102500, "endMs": 105900, "text": "test", "finalResult": true
        })
    );
}

#[cfg(edge_speech)]
#[test]
#[ignore = "requires the public X-ASR test archive, outside the release bundle"]
fn official_stream_fixture_keeps_time_and_flushes_once() {
    let model = std::env::var_os("XASR_TEST_DIR").expect("extract X-ASR and set XASR_TEST_DIR");
    let dir = Path::new(&model);
    let mut stream = Stream::load(dir).unwrap();
    let wav = std::fs::read(dir.join("test_wavs/0.wav")).unwrap();
    let index = wav.windows(4).position(|x| x == b"data").unwrap();
    let len = u32::from_le_bytes(wav[index + 4..index + 8].try_into().unwrap()) as usize;
    let pcm = wav[index + 8..index + 8 + len]
        .chunks_exact(2)
        .map(|p| i16::from_le_bytes([p[0], p[1]]))
        .collect::<Vec<_>>();
    let mut events = Vec::new();
    // Replay across a forced boundary, starting partway through a recording.
    let start = 5500;
    let mut frames = 0;
    for _ in 0..2 {
        for chunk in pcm.chunks(1600) {
            events.extend(stream.feed(start + frames / 16, chunk).unwrap());
            frames += chunk.len() as u64;
        }
    }
    events.extend(stream.finish().unwrap());
    assert!(stream.finish().unwrap().is_empty());
    assert!(events.iter().any(|e| !e.final_result));
    let committed: Vec<_> = events.iter().filter(|e| e.final_result).collect();
    assert!(committed.len() >= 2);
    let mut through = start;
    for sentence in committed {
        assert!(sentence.start_ms >= through);
        assert!(sentence.end_ms > sentence.start_ms);
        assert!(sentence.end_ms <= start + frames / 16);
        assert!(!sentence.text.is_empty());
        through = sentence.end_ms;
    }
}
