//! Independent system-audio track capture (`source_kind: "system_audio"`, `role: "separate_audio"`).
//! macOS 14.2+ uses Core Audio Process Tap (no virtual driver, no screen-recording permission).
//! Windows uses WASAPI loopback via `cpal`.

use crate::{
    model::{valid_key, BackupSource, Recording},
    pcm::Pcm,
    persistence::Store,
    preview_pcm::PreviewPcm,
};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::{
    atomic::{AtomicBool, AtomicU32, Ordering},
    mpsc, Arc, Mutex,
};
use std::time::Duration;

const OUTPUT_RATE: u32 = 16_000;
const OUTPUT_CHANNELS: u16 = 1;
const PART_SAMPLES: usize = OUTPUT_RATE as usize * 4;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemAudioState {
    pub supported: bool,
    pub active: bool,
    pub recording_id: Option<String>,
    pub meeting_id: Option<String>,
    pub source_id: Option<String>,
    pub audio_level: f32,
    pub duration_ms: u64,
    pub segment_count: usize,
    pub error: Option<String>,
}

struct ActiveSystemAudio {
    recording: Recording,
    meeting_id: String,
    source_id: String,
    pending: Vec<i16>,
    preview: PreviewPcm,
    audio_level: f32,
    receiver: mpsc::Receiver<Vec<i16>>,
    capture: Option<PlatformCapture>,
    stopped: Arc<AtomicBool>,
}

struct Inner {
    store: Store,
    active: Option<ActiveSystemAudio>,
    preview_tail: Option<(String, PreviewPcm)>,
    last_error: Option<String>,
    rms_bits: Arc<AtomicU32>,
}

#[derive(Clone)]
pub struct SystemAudioRecorder {
    inner: Arc<Mutex<Inner>>,
    wake: mpsc::SyncSender<()>,
}

#[cfg(target_os = "macos")]
pub fn supported() -> bool {
    extern "C" {
        fn yonder_system_audio_supported() -> bool;
    }
    unsafe { yonder_system_audio_supported() }
}

#[cfg(windows)]
pub fn supported() -> bool {
    use cpal::traits::HostTrait;
    cpal::default_host().default_output_device().is_some()
}

#[cfg(not(any(target_os = "macos", windows)))]
pub fn supported() -> bool {
    false
}

#[cfg(target_os = "macos")]
struct PlatformCapture {
    raw: *mut std::ffi::c_void,
    _cb_ctx: Box<CallbackCtx>,
}

#[cfg(target_os = "macos")]
unsafe impl Send for PlatformCapture {}

#[cfg(target_os = "macos")]
struct CallbackCtx {
    sender: mpsc::SyncSender<Vec<i16>>,
    pcm: Mutex<Option<(u32, u16, Pcm)>>,
    rms_bits: Arc<AtomicU32>,
    stopped: Arc<AtomicBool>,
}

#[cfg(target_os = "macos")]
extern "C" fn on_macos_audio(
    ctx: *mut std::ffi::c_void,
    samples: *const f32,
    frame_count: u32,
    sample_rate: u32,
    channels: u32,
) {
    if ctx.is_null() || samples.is_null() || frame_count == 0 || sample_rate == 0 || channels == 0 {
        return;
    }
    let ctx = unsafe { &*(ctx as *const CallbackCtx) };
    if ctx.stopped.load(Ordering::Acquire) {
        return;
    }
    let total = match (frame_count as usize).checked_mul(channels as usize) {
        Some(n) if n > 0 && n <= 16_384 * 8 => n,
        _ => return,
    };
    let slice = unsafe { std::slice::from_raw_parts(samples, total) };
    let mut sum_sq = 0.0f64;
    for &s in slice {
        let clamped = s.clamp(-1.0, 1.0) as f64;
        sum_sq += clamped * clamped;
    }
    let rms = (sum_sq / slice.len() as f64).sqrt() as f32;
    ctx.rms_bits.store(rms.to_bits(), Ordering::Release);

    let converted = {
        let Ok(mut guard) = ctx.pcm.lock() else {
            return;
        };
        let (_, _, pcm) = match guard.as_mut() {
            Some((r, c, _)) if *r == sample_rate && *c == channels as u16 => {
                guard.as_mut().unwrap()
            }
            _ => {
                *guard = Some((
                    sample_rate,
                    channels as u16,
                    Pcm::new(
                        (sample_rate, channels as u16),
                        (OUTPUT_RATE, OUTPUT_CHANNELS),
                    ),
                ));
                guard.as_mut().unwrap()
            }
        };
        pcm.convert(slice)
    };
    if !converted.is_empty() {
        let _ = ctx.sender.try_send(converted);
    }
}

#[cfg(target_os = "macos")]
impl PlatformCapture {
    fn start(
        sender: mpsc::SyncSender<Vec<i16>>,
        rms_bits: Arc<AtomicU32>,
        stopped: Arc<AtomicBool>,
    ) -> Result<Self, String> {
        extern "C" {
            fn yonder_system_audio_start(
                callback: extern "C" fn(*mut std::ffi::c_void, *const f32, u32, u32, u32),
                ctx: *mut std::ffi::c_void,
                err_buf: *mut std::ffi::c_char,
                err_cap: usize,
            ) -> *mut std::ffi::c_void;
        }
        let mut cb_ctx = Box::new(CallbackCtx {
            sender,
            pcm: Mutex::new(None),
            rms_bits,
            stopped,
        });
        let mut err_buf = [0u8; 128];
        let raw = unsafe {
            yonder_system_audio_start(
                on_macos_audio,
                (&mut *cb_ctx as *mut CallbackCtx).cast(),
                err_buf.as_mut_ptr().cast(),
                err_buf.len(),
            )
        };
        if raw.is_null() {
            let end = err_buf
                .iter()
                .position(|&b| b == 0)
                .unwrap_or(err_buf.len());
            let msg = std::str::from_utf8(&err_buf[..end])
                .unwrap_or("system_audio_failed")
                .to_string();
            return Err(msg);
        }
        Ok(Self {
            raw,
            _cb_ctx: cb_ctx,
        })
    }
}

#[cfg(target_os = "macos")]
impl Drop for PlatformCapture {
    fn drop(&mut self) {
        extern "C" {
            fn yonder_system_audio_stop(handle: *mut std::ffi::c_void);
        }
        if !self.raw.is_null() {
            unsafe { yonder_system_audio_stop(self.raw) };
            self.raw = std::ptr::null_mut();
        }
    }
}

#[cfg(windows)]
struct PlatformCapture {
    _stream: cpal::Stream,
}

#[cfg(windows)]
impl PlatformCapture {
    fn start(
        sender: mpsc::SyncSender<Vec<i16>>,
        rms_bits: Arc<AtomicU32>,
        stopped: Arc<AtomicBool>,
    ) -> Result<Self, String> {
        use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
        use cpal::{FromSample, SampleFormat, SizedSample};

        let host = cpal::default_host();
        let device = host
            .default_output_device()
            .ok_or("system_audio_unavailable")?;
        let supported = device
            .default_output_config()
            .map_err(|_| "system_audio_format_unavailable")?;
        let config = supported.config();
        let mut pcm = Pcm::new(
            (config.sample_rate, config.channels),
            (OUTPUT_RATE, OUTPUT_CHANNELS),
        );
        fn build<T: SizedSample>(
            device: &cpal::Device,
            config: &cpal::StreamConfig,
            mut pcm: Pcm,
            sender: mpsc::SyncSender<Vec<i16>>,
            rms_bits: Arc<AtomicU32>,
            stopped: Arc<AtomicBool>,
        ) -> Result<cpal::Stream, String>
        where
            i16: FromSample<T>,
            f32: FromSample<T>,
        {
            device
                .build_input_stream(
                    config,
                    move |data: &[T], _| {
                        if stopped.load(Ordering::Acquire) {
                            return;
                        }
                        let mut sum_sq = 0.0f64;
                        for &s in data {
                            let v: f32 = s.to_sample();
                            sum_sq += (v as f64) * (v as f64);
                        }
                        if !data.is_empty() {
                            rms_bits.store(
                                ((sum_sq / data.len() as f64).sqrt() as f32).to_bits(),
                                Ordering::Release,
                            );
                        }
                        let converted = pcm.convert(data);
                        if !converted.is_empty() {
                            let _ = sender.try_send(converted);
                        }
                    },
                    |_| {},
                    None,
                )
                .map_err(|e| format!("system_audio_start_failed: {e}"))
        }
        let stream = match supported.sample_format() {
            SampleFormat::F32 => build::<f32>(&device, &config, pcm, sender, rms_bits, stopped)?,
            SampleFormat::I16 => build::<i16>(&device, &config, pcm, sender, rms_bits, stopped)?,
            _ => return Err("system_audio_format_unavailable".into()),
        };
        stream
            .play()
            .map_err(|_| "system_audio_start_failed".to_string())?;
        Ok(Self { _stream: stream })
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
struct PlatformCapture;

#[cfg(not(any(target_os = "macos", windows)))]
impl PlatformCapture {
    fn start(
        _sender: mpsc::SyncSender<Vec<i16>>,
        _rms_bits: Arc<AtomicU32>,
        _stopped: Arc<AtomicBool>,
    ) -> Result<Self, String> {
        Err("system_audio_unsupported".into())
    }
}

fn drain_active(
    store: &Store,
    active: &mut ActiveSystemAudio,
    flush_partial: bool,
) -> Result<(), String> {
    while let Ok(samples) = active.receiver.try_recv() {
        let rate = active.recording.sample_rate as usize;
        let start_ms =
            active.recording.saved_duration_ms + (active.pending.len() * 1000 / rate) as u64;
        active.preview.push(start_ms as u32, &samples);
        let peak = samples.iter().map(|s| s.unsigned_abs()).max().unwrap_or(0);
        active.audio_level = peak as f32 / 32768.0;
        active.pending.extend(samples);
    }
    while active.recording.remaining_ms() > 0 {
        let size = PART_SAMPLES.min(active.pending.len());
        if size < (OUTPUT_RATE / 1000) as usize || (size < PART_SAMPLES && !flush_partial) {
            break;
        }
        let rest = active.pending.split_off(size);
        let chunk = std::mem::replace(&mut active.pending, rest);
        store.append(&mut active.recording, &chunk)?;
    }
    Ok(())
}

impl SystemAudioRecorder {
    pub fn new(root: PathBuf) -> Result<Self, String> {
        let store = Store::new(root.join("system-audio"))?;
        let (wake, started) = mpsc::sync_channel(1);
        let recorder = Self {
            inner: Arc::new(Mutex::new(Inner {
                store,
                active: None,
                preview_tail: None,
                last_error: None,
                rms_bits: Arc::new(AtomicU32::new(0)),
            })),
            wake,
        };
        let bg = Arc::downgrade(&recorder.inner);
        std::thread::Builder::new()
            .name("system-audio-drain".into())
            .spawn(move || {
                // Sleep indefinitely between captures, including on unsupported desktops.
                while started.recv().is_ok() {
                    while let Some(state) = bg.upgrade() {
                        let Ok(mut guard) = state.lock() else { return };
                        let inner = &mut *guard;
                        let Some(active) = inner.active.as_mut() else {
                            break;
                        };
                        if let Err(err) = drain_active(&inner.store, active, false) {
                            inner.last_error = Some(err);
                        }
                        drop(guard);
                        std::thread::sleep(Duration::from_millis(40));
                    }
                }
            })
            .map_err(|e| e.to_string())?;
        Ok(recorder)
    }

    pub fn current_rms(&self) -> f32 {
        self.inner
            .lock()
            .map(|g| f32::from_bits(g.rms_bits.load(Ordering::Acquire)))
            .unwrap_or(0.0)
    }

    pub fn start(
        &self,
        owner: String,
        meeting_id: String,
        source_id: String,
        title: String,
        conversation_id: String,
        first_segment_index: usize,
    ) -> Result<SystemAudioState, String> {
        valid_key(&owner)?;
        valid_key(&meeting_id)?;
        valid_key(&source_id)?;
        valid_key(&conversation_id)?;
        if !supported() {
            return Err("system_audio_unsupported".into());
        }
        let mut guard = self.inner.lock().map_err(|_| "system_audio_unavailable")?;
        if guard.active.is_some() {
            return Err("system_audio_already_active".into());
        }
        let recording = guard.store.create_bound(
            &owner,
            &title,
            OUTPUT_RATE,
            OUTPUT_CHANNELS,
            Some(conversation_id),
            true,
            Some("live".into()),
            None,
            Some(BackupSource {
                meeting_id: meeting_id.clone(),
                source_id: source_id.clone(),
                clock_offset_ms: 0,
                first_segment_index,
            }),
        )?;
        let (sender, receiver) = mpsc::sync_channel(128);
        let stopped = Arc::new(AtomicBool::new(false));
        guard.rms_bits.store(0, Ordering::Release);
        let capture = match PlatformCapture::start(sender, guard.rms_bits.clone(), stopped.clone())
        {
            Ok(c) => c,
            Err(err) => {
                let mut rec = recording;
                let _ = guard.store.finish(&mut rec, None);
                let _ = guard.store.remove_ended(&owner, &rec.id);
                guard.last_error = Some(err.clone());
                return Err(err);
            }
        };
        guard.last_error = None;
        guard.preview_tail = None;
        guard.active = Some(ActiveSystemAudio {
            recording,
            meeting_id,
            source_id,
            pending: Vec::new(),
            preview: PreviewPcm::new(String::new(), (OUTPUT_RATE, OUTPUT_CHANNELS)),
            audio_level: 0.0,
            receiver,
            capture: Some(capture),
            stopped,
        });
        let _ = self.wake.try_send(());
        Ok(self.build_state(&guard, &owner))
    }

    pub fn stop(&self, owner: String) -> Result<SystemAudioState, String> {
        valid_key(&owner)?;
        let mut guard = self.inner.lock().map_err(|_| "system_audio_unavailable")?;
        if let Some(mut active) = guard.active.take() {
            if active.recording.owner_id != owner {
                guard.active = Some(active);
                return Err("meeting_owner_mismatch".into());
            }
            active.stopped.store(true, Ordering::Release);
            // Stop callbacks before committing the tail and reporting the final segment count.
            drop(active.capture.take());
            if let Err(err) = drain_active(&guard.store, &mut active, true) {
                guard.last_error = Some(err);
            }
            if !active.preview.reader().is_empty() {
                guard.preview_tail = Some((active.recording.id.clone(), active.preview));
            }
            guard.rms_bits.store(0, Ordering::Release);
            guard
                .store
                .finish(&mut active.recording, guard.last_error.clone())?;
            return Ok(SystemAudioState {
                supported: supported(),
                active: false,
                recording_id: Some(active.recording.id),
                meeting_id: Some(active.meeting_id),
                source_id: Some(active.source_id),
                audio_level: 0.0,
                duration_ms: active.recording.saved_duration_ms,
                segment_count: active.recording.segments.len(),
                error: guard.last_error.clone(),
            });
        }
        Ok(self.build_state(&guard, &owner))
    }

    pub fn state(&self, owner: String) -> Result<SystemAudioState, String> {
        valid_key(&owner)?;
        let guard = self.inner.lock().map_err(|_| "system_audio_unavailable")?;
        Ok(self.build_state(&guard, &owner))
    }

    fn build_state(&self, guard: &Inner, owner: &str) -> SystemAudioState {
        if let Some(active) = guard
            .active
            .as_ref()
            .filter(|a| a.recording.owner_id == owner)
        {
            return SystemAudioState {
                supported: supported(),
                active: true,
                recording_id: Some(active.recording.id.clone()),
                meeting_id: Some(active.meeting_id.clone()),
                source_id: Some(active.source_id.clone()),
                audio_level: active.audio_level,
                duration_ms: active.recording.saved_duration_ms
                    + (active.pending.len() * 1000 / OUTPUT_RATE as usize) as u64,
                segment_count: active.recording.segments.len(),
                error: guard.last_error.clone(),
            };
        }
        SystemAudioState {
            supported: supported(),
            active: false,
            recording_id: None,
            meeting_id: None,
            source_id: None,
            audio_level: 0.0,
            duration_ms: 0,
            segment_count: 0,
            error: guard.last_error.clone(),
        }
    }

    pub fn read_audio(&self, owner: String, id: String, index: usize) -> Result<Vec<u8>, String> {
        valid_key(&owner)?;
        valid_key(&id)?;
        let guard = self.inner.lock().map_err(|_| "system_audio_unavailable")?;
        guard.store.read_audio(&owner, &id, index)
    }

    pub fn remove_ended(&self, owner: String, id: String) -> Result<bool, String> {
        valid_key(&owner)?;
        valid_key(&id)?;
        let guard = self.inner.lock().map_err(|_| "system_audio_unavailable")?;
        if guard
            .active
            .as_ref()
            .is_some_and(|active| active.recording.id == id)
        {
            return Ok(false);
        }
        guard.store.remove_ended(&owner, &id)
    }

    pub fn read_preview_audio(
        &self,
        owner: String,
        id: String,
        reader: String,
        release: bool,
    ) -> Result<Vec<u8>, String> {
        valid_key(&owner)?;
        valid_key(&id)?;
        let mut guard = self.inner.lock().map_err(|_| "system_audio_unavailable")?;
        if let Some((rec_id, preview)) = &mut guard.preview_tail {
            if rec_id == &id && preview.reader() == reader {
                if !release {
                    return Ok(preview.take());
                }
                guard.preview_tail = None;
                return Ok(Vec::new());
            }
        }
        let Some(active) = guard
            .active
            .as_mut()
            .filter(|a| a.recording.owner_id == owner && a.recording.id == id)
        else {
            return Ok(Vec::new());
        };
        if release {
            if active.preview.reader() == reader {
                active.preview.bind(String::new());
            }
            return Ok(Vec::new());
        }
        if active.preview.reader().is_empty() {
            active.preview.bind(reader);
        } else if active.preview.reader() != reader {
            return Ok(Vec::new());
        }
        Ok(active.preview.take())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn worker_waits_for_start_and_reports_an_uncommitted_tail() {
        let root = std::env::temp_dir().join(format!(
            "yonder-system-audio-{}-{}",
            std::process::id(),
            crate::model::now_ms()
        ));
        let recorder = SystemAudioRecorder::new(root.clone()).unwrap();
        let (samples, receiver) = mpsc::channel();
        let recording_id = {
            let mut guard = recorder.inner.lock().unwrap();
            let recording = guard
                .store
                .create("owner", "Test", OUTPUT_RATE, OUTPUT_CHANNELS)
                .unwrap();
            let id = recording.id.clone();
            guard.active = Some(ActiveSystemAudio {
                recording,
                meeting_id: "meeting".into(),
                source_id: "system".into(),
                pending: vec![],
                preview: PreviewPcm::new(String::new(), (OUTPUT_RATE, OUTPUT_CHANNELS)),
                audio_level: 0.0,
                receiver,
                capture: None,
                stopped: Arc::new(AtomicBool::new(false)),
            });
            id
        };
        let folder = root.join("system-audio").join("owner").join(&recording_id);
        samples.send(vec![1; PART_SAMPLES + 160]).unwrap();
        std::thread::sleep(Duration::from_millis(100));
        let first = folder.join("00000000.wav");
        assert!(!first.exists());
        recorder.wake.try_send(()).unwrap();
        for _ in 0..200 {
            if first.exists() {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(first.exists());
        // An unindexed segment must neither be overwritten nor authorize release.
        let tail = folder.join("00000001.wav");
        std::fs::write(&tail, b"preserve").unwrap();
        let stopped = recorder.stop("owner".into()).unwrap();
        assert_eq!(stopped.segment_count, 1);
        assert_eq!(
            stopped.error.as_deref(),
            Some("meeting_segment_already_saved")
        );
        assert!(!recorder.remove_ended("owner".into(), recording_id).unwrap());
        assert!(first.exists());
        assert_eq!(std::fs::read(tail).unwrap(), b"preserve");
        std::fs::remove_dir_all(root).unwrap();
    }
}
