use std::path::PathBuf;
use std::process::Command;
use std::thread;
use std::time::{Duration, Instant};
use tauri_plugin_meeting_recorder::desktop::DesktopRecorder;
use tauri_plugin_meeting_recorder::system_audio::{supported, SystemAudioRecorder};

fn rms_of_wav(bytes: &[u8]) -> f64 {
    if bytes.len() <= 44 {
        return 0.0;
    }
    let pcm = &bytes[44..];
    let mut sum_sq = 0.0f64;
    let mut count = 0usize;
    for chunk in pcm.chunks_exact(2) {
        let s = i16::from_le_bytes([chunk[0], chunk[1]]) as f64 / 32768.0;
        sum_sq += s * s;
        count += 1;
    }
    if count == 0 {
        0.0
    } else {
        (sum_sq / count as f64).sqrt()
    }
}

fn peak_of_wav(bytes: &[u8]) -> f64 {
    if bytes.len() <= 44 {
        return 0.0;
    }
    let mut peak = 0.0f64;
    for chunk in bytes[44..].chunks_exact(2) {
        let s = (i16::from_le_bytes([chunk[0], chunk[1]]) as f64 / 32768.0).abs();
        if s > peak {
            peak = s;
        }
    }
    peak
}

fn main() {
    let out_dir = PathBuf::from(
        std::env::args()
            .nth(1)
            .unwrap_or_else(|| "/tmp/yonder-real-hw-probe".into()),
    );
    let _ = std::fs::remove_dir_all(&out_dir);
    std::fs::create_dir_all(&out_dir).unwrap();

    println!("SYSTEM_AUDIO_SUPPORTED={}", supported());

    let owner = "probe_owner".to_string();
    let mic = DesktopRecorder::new(out_dir.clone()).expect("init DesktopRecorder");
    mic.set_owner(Some(owner.clone())).expect("set_owner");
    let sys = SystemAudioRecorder::new(out_dir.clone()).expect("init SystemAudioRecorder");

    let mic_state = mic
        .start_for_conversation(
            owner.clone(),
            "Real Hardware Probe".into(),
            Some("conv_probe".into()),
            true,
            Some("live".into()),
            None,
        )
        .expect("start mic recording");
    let mic_id = mic_state.active_id.expect("mic active_id");
    println!("MIC_STARTED id={mic_id}");

    let sys_result = sys.start(
        owner.clone(),
        "mtg_probe".into(),
        "mls_sys_probe".into(),
        "Real System Audio Probe".into(),
        "conv_probe".into(),
        0,
    );
    let sys_id = match sys_result {
        Ok(st) => {
            println!("SYS_STARTED id={:?}", st.recording_id);
            st.recording_id
        }
        Err(err) => {
            println!("SYS_START_ERROR={err}");
            None
        }
    };

    // Play REAL Chinese speech through macOS audio output so Process Tap captures genuine system audio.
    let started = Instant::now();
    let speech = Command::new("say")
        .args([
            "-r",
            "175",
            "这是 Yonder 真实硬件测试。现在正在同时录制电脑麦克风和电脑内部系统声音，用于验证双轨分离和无损压缩效果。",
        ])
        .spawn();
    if let Err(e) = &speech {
        println!("SAY_SPAWN_ERROR={e}");
    }

    let mut preview_bytes_sys = 0usize;
    let mut preview_bytes_mic = 0usize;
    while started.elapsed() < Duration::from_secs(9) {
        let mp = mic
            .read_preview_audio(owner.clone(), mic_id.clone(), "probe_r".into(), false)
            .unwrap_or_default();
        preview_bytes_mic += mp.len().saturating_sub(4);
        if let Some(ref sid) = sys_id {
            let sp = sys
                .read_preview_audio(owner.clone(), sid.clone(), "probe_s".into(), false)
                .unwrap_or_default();
            preview_bytes_sys += sp.len().saturating_sub(4);
        }
        thread::sleep(Duration::from_millis(250));
    }
    if let Ok(mut child) = speech {
        let _ = child.wait();
    }

    let mic_end = mic.stop(owner.clone(), mic_id.clone()).expect("stop mic");
    let mic_rec = mic_end
        .recordings
        .iter()
        .find(|r| r.id == mic_id)
        .expect("mic recording");
    let mut mic_total_bytes = 0usize;
    let mut mic_max_rms = 0.0f64;
    let mut mic_max_peak = 0.0f64;
    for seg in &mic_rec.segments {
        let wav = mic
            .read_audio(owner.clone(), mic_id.clone(), seg.index)
            .expect("read mic wav");
        mic_total_bytes += wav.len();
        mic_max_rms = mic_max_rms.max(rms_of_wav(&wav));
        mic_max_peak = mic_max_peak.max(peak_of_wav(&wav));
    }
    println!(
        "MIC_RESULT segs={} dur_ms={} wav_bytes={} preview_bytes={} max_rms={:.5} max_peak={:.5}",
        mic_rec.segments.len(),
        mic_rec.saved_duration_ms,
        mic_total_bytes,
        preview_bytes_mic,
        mic_max_rms,
        mic_max_peak
    );

    if let Some(sid) = sys_id {
        let sys_end = sys.stop(owner.clone()).expect("stop sys");
        let mut sys_total_bytes = 0usize;
        let mut sys_max_rms = 0.0f64;
        let mut sys_max_peak = 0.0f64;
        for i in 0..sys_end.segment_count {
            let wav = sys
                .read_audio(owner.clone(), sid.clone(), i)
                .expect("read sys wav");
            sys_total_bytes += wav.len();
            sys_max_rms = sys_max_rms.max(rms_of_wav(&wav));
            sys_max_peak = sys_max_peak.max(peak_of_wav(&wav));
        }
        println!(
            "SYS_RESULT segs={} dur_ms={} wav_bytes={} preview_bytes={} max_rms={:.5} max_peak={:.5}",
            sys_end.segment_count,
            sys_end.duration_ms,
            sys_total_bytes,
            preview_bytes_sys,
            sys_max_rms,
            sys_max_peak
        );
        // Copy wav dirs for caller inspection before cleanup test if KEEP=1
        if std::env::var("KEEP").ok().as_deref() != Some("1") {
            let removed_sys = sys.remove_ended(owner.clone(), sid).expect("remove sys ended");
            println!("SYS_CLEANUP_REMOVED={removed_sys}");
        }
    }
    if std::env::var("KEEP").ok().as_deref() != Some("1") {
        let removed_mic = mic.remove_ended(owner.clone(), mic_id).expect("remove mic ended");
        println!("MIC_CLEANUP_REMOVED={removed_mic}");
    }
    println!("PROBE_OUT_DIR={}", out_dir.display());
}
