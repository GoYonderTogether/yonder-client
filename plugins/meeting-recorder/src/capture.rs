use crate::model::{RecorderInput, RecorderInputs};
use crate::pcm::Pcm;
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, SampleFormat, SizedSample};
#[cfg(target_os = "macos")]
use std::sync::atomic::AtomicU32;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc, Arc,
};
use std::time::Duration;

pub enum InputStream {
    Hardware(cpal::Stream),
    #[cfg(test)]
    Fixture,
}

pub struct Capture {
    pub input_id: String,
    pub stream: InputStream,
    pub receiver: mpsc::Receiver<(Vec<i16>, Duration)>,
    pub failed: Arc<AtomicBool>,
    disconnected: Arc<AtomicBool>,
    accepting_samples: Arc<AtomicBool>,
    #[cfg(target_os = "macos")]
    observed_input_rate: Arc<AtomicU32>,
    #[cfg(target_os = "macos")]
    input_format: (u32, u16),
    #[cfg(target_os = "macos")]
    last_format_probe: Duration,
    pub sample_rate: u32,
    pub channels: u16,
}

// CPAL on CoreAudio reports Unknown even for Apple's integrated microphone.
// Match the stable hardware UID, never a user-editable display name or a headset jack.
#[cfg(target_os = "macos")]
fn built_in(device: &cpal::Device) -> bool {
    device
        .id()
        .is_ok_and(|id| id.1 == "BuiltInMicrophoneDevice")
}

#[cfg(windows)]
fn built_in(device: &cpal::Device) -> bool {
    // WASAPI must identify both the built-in bus and microphone form factor.
    // In particular a headset, an unknown endpoint or a USB mic is not a fallback.
    device.description().is_ok_and(|info| {
        info.interface_type() == cpal::InterfaceType::BuiltIn
            && info.device_type() == cpal::DeviceType::Microphone
    })
}

#[cfg(not(any(target_os = "macos", windows)))]
fn built_in(_: &cpal::Device) -> bool {
    false
}

fn built_in_device(host: &cpal::Host) -> Option<cpal::Device> {
    host.input_devices().ok()?.find(built_in)
}

fn recording_format(_rate: u32, _channels: u16) -> (u32, u16) {
    // Standard speech capture format: 16 kHz mono cuts upload & storage by 67%-82% without hurting ASR.
    (16_000, 1)
}

fn input<T>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    sender: mpsc::SyncSender<(Vec<i16>, Duration)>,
    failed: Arc<AtomicBool>,
    disconnected: Arc<AtomicBool>,
    accepting_samples: Arc<AtomicBool>,
    #[cfg(target_os = "macos")] observed_input_rate: Arc<AtomicU32>,
    output: (u32, u16),
) -> Result<cpal::Stream, String>
where
    T: SizedSample,
    i16: FromSample<T>,
{
    let error = failed.clone();
    let mut pcm = Pcm::new((config.sample_rate, config.channels), output);
    #[cfg(target_os = "macos")]
    let (mut previous, mut cadence) = (None, InputCadence::default());
    #[cfg(target_os = "macos")]
    let (rate, channels) = (config.sample_rate, config.channels as usize);
    device
        .build_input_stream(
            config,
            move |data: &[T], _info| {
                // Once a packet was lost, the queue must contain only the contiguous prefix.
                if !accepting_samples.load(Ordering::Acquire) || failed.load(Ordering::Acquire) {
                    return;
                }
                #[cfg(target_os = "macos")]
                {
                    if observed_input_rate.load(Ordering::Acquire) != 0 {
                        return;
                    }
                    let timestamp = _info.timestamp().callback;
                    if let Some((last, frames)) =
                        previous.replace((timestamp, data.len() / channels))
                    {
                        if let Some(interval) = timestamp.duration_since(&last) {
                            if let Some(observed) = cadence.changed_rate(interval, frames, rate) {
                                observed_input_rate.store(observed, Ordering::Release);
                                return;
                            }
                        }
                    }
                }
                let samples = pcm.convert(data);
                if !samples.is_empty()
                    && sender
                        .try_send((samples, crate::capture_clock::now()))
                        .is_err()
                {
                    failed.store(true, Ordering::Release);
                }
            },
            move |cause| {
                if matches!(cause, cpal::StreamError::DeviceNotAvailable) {
                    disconnected.store(true, Ordering::Release);
                }
                error.store(true, Ordering::Release);
            },
            None,
        )
        .map_err(|e| format!("meeting_microphone_unavailable: {e}"))
}

impl Capture {
    #[cfg(test)]
    pub fn fixture(id: &str, disconnected: bool, packets: Vec<Vec<i16>>) -> Self {
        let (sender, receiver) = mpsc::channel();
        for packet in packets {
            sender.send((packet, crate::capture_clock::now())).unwrap();
        }
        Self {
            input_id: id.into(),
            stream: InputStream::Fixture,
            receiver,
            failed: Arc::new(AtomicBool::new(disconnected)),
            disconnected: Arc::new(AtomicBool::new(disconnected)),
            accepting_samples: Arc::new(AtomicBool::new(true)),
            #[cfg(target_os = "macos")]
            observed_input_rate: Arc::new(AtomicU32::new(0)),
            #[cfg(target_os = "macos")]
            input_format: (8000, 1),
            #[cfg(target_os = "macos")]
            last_format_probe: Duration::ZERO,
            sample_rate: 8000,
            channels: 1,
        }
    }
    fn device(host: &cpal::Host, id: &str) -> Option<cpal::Device> {
        host.device_by_id(&id.parse().ok()?)
            .filter(DeviceTrait::supports_input)
    }

    pub fn inputs(current_id: Option<String>) -> Result<RecorderInputs, String> {
        let inputs: Vec<_> = cpal::default_host()
            .input_devices()
            .map_err(|_| "input_unavailable")?
            .filter_map(|device| {
                Some(RecorderInput {
                    id: device.id().ok()?.to_string(),
                    label: device.description().ok()?.name().into(),
                })
            })
            .collect();
        let current_id = current_id.filter(|id| inputs.iter().any(|input| input.id == *id));
        Ok(RecorderInputs { current_id, inputs })
    }

    pub fn new(input_id: Option<&str>, format: Option<(u32, u16)>) -> Result<Self, String> {
        let host = cpal::default_host();
        let device = match input_id {
            Some(id) => Self::device(&host, id).ok_or("input_unavailable")?,
            None => built_in_device(&host)
                .or_else(|| host.default_input_device())
                .ok_or("meeting_microphone_unavailable")?,
        };
        Self::open(device, format)
    }

    pub fn fallback(previous: &str, format: (u32, u16)) -> Option<Self> {
        let device = built_in_device(&cpal::default_host())?;
        if device.id().ok()?.to_string() == previous {
            return None;
        }
        let capture = Self::open(device, Some(format)).ok()?;
        capture.prepare().ok()?;
        Some(capture)
    }

    fn open(device: cpal::Device, format: Option<(u32, u16)>) -> Result<Self, String> {
        let input_id = device
            .id()
            .map_err(|_| "meeting_microphone_unavailable")?
            .to_string();
        let supported = device.default_input_config().map_err(|e| e.to_string())?;
        let config = supported.config();
        let output =
            format.unwrap_or_else(|| recording_format(config.sample_rate, config.channels));
        let (sender, receiver) = mpsc::sync_channel(64);
        let failed = Arc::new(AtomicBool::new(false));
        let disconnected = Arc::new(AtomicBool::new(false));
        let accepting_samples = Arc::new(AtomicBool::new(false));
        #[cfg(target_os = "macos")]
        let observed_input_rate = Arc::new(AtomicU32::new(0));
        macro_rules! stream {
            ($sample:ty) => {
                input::<$sample>(
                    &device,
                    &config,
                    sender,
                    failed.clone(),
                    disconnected.clone(),
                    accepting_samples.clone(),
                    #[cfg(target_os = "macos")]
                    observed_input_rate.clone(),
                    output,
                )
            };
        }
        let stream = match supported.sample_format() {
            SampleFormat::F32 => stream!(f32),
            SampleFormat::F64 => stream!(f64),
            SampleFormat::I8 => stream!(i8),
            SampleFormat::I16 => stream!(i16),
            SampleFormat::I24 => stream!(cpal::I24),
            SampleFormat::I32 => stream!(i32),
            SampleFormat::I64 => stream!(i64),
            SampleFormat::U8 => stream!(u8),
            SampleFormat::U16 => stream!(u16),
            SampleFormat::U24 => stream!(cpal::U24),
            SampleFormat::U32 => stream!(u32),
            SampleFormat::U64 => stream!(u64),
            other => Err(format!("meeting_audio_format_unsupported: {other}")),
        }?;
        Ok(Self {
            input_id,
            stream: InputStream::Hardware(stream),
            receiver,
            failed,
            disconnected,
            accepting_samples,
            #[cfg(target_os = "macos")]
            observed_input_rate,
            #[cfg(target_os = "macos")]
            input_format: (config.sample_rate, config.channels),
            #[cfg(target_os = "macos")]
            last_format_probe: Duration::ZERO,
            sample_rate: output.0,
            channels: output.1,
        })
    }

    pub fn interruption(&self) -> String {
        if self.disconnected.load(Ordering::Acquire)
            || Self::device(&cpal::default_host(), &self.input_id).is_none()
        {
            return "input_disconnected".into();
        }
        "meeting_audio_capture_interrupted".into()
    }

    #[cfg(target_os = "macos")]
    pub fn reconfigure(&mut self, last_audio: Duration) -> Result<Option<Self>, String> {
        let observed_rate = self.observed_input_rate.load(Ordering::Acquire);
        let now = crate::capture_clock::now();
        if observed_rate == 0 && !gap_probe_due(now, last_audio, self.last_format_probe) {
            return Ok(None);
        }
        self.last_format_probe = now;
        let current = Self::device(&cpal::default_host(), &self.input_id)
            .and_then(|device| device.default_input_config().ok());
        let Some(current) = current else {
            if observed_rate == 0 {
                return Ok(None);
            }
            return Err("audio_configuration_changed".into());
        };
        if (current.sample_rate(), current.channels()) == self.input_format {
            // A delayed callback can suggest a slower input without a hardware format change.
            if f64::from(observed_rate) > f64::from(self.input_format.0) * 1.125 {
                return Err("audio_configuration_changed".into());
            }
            self.observed_input_rate.store(0, Ordering::Release);
            return Ok(None);
        }
        let replacement = Self::new(
            Some(&self.input_id),
            Some((self.sample_rate, self.channels)),
        )
        .map_err(|_| "audio_configuration_changed")?;
        if replacement.input_format == self.input_format {
            return Err("audio_configuration_changed".into());
        }
        replacement
            .prepare()
            .map_err(|_| "audio_configuration_changed")?;
        Ok(Some(replacement))
    }

    pub fn play(&self) -> Result<(), String> {
        self.prepare()?;
        self.accept_samples();
        Ok(())
    }

    pub fn prepare(&self) -> Result<(), String> {
        let stream = match &self.stream {
            InputStream::Hardware(stream) => stream,
            #[cfg(test)]
            InputStream::Fixture => return Ok(()),
        };
        stream
            .play()
            .map_err(|e| format!("meeting_microphone_unavailable: {e}"))
    }

    pub fn accept_samples(&self) {
        self.accepting_samples.store(true, Ordering::Release);
    }

    pub fn pause(&self) -> Result<(), String> {
        match &self.stream {
            InputStream::Hardware(stream) => stream
                .pause()
                .map_err(|e| format!("meeting_microphone_unavailable: {e}"))?,
            #[cfg(test)]
            InputStream::Fixture => (),
        }
        self.accepting_samples.store(false, Ordering::Release);
        Ok(())
    }
}

#[cfg(test)]
#[test]
fn speech_compatible_recording_always_uses_16khz_mono() {
    assert_eq!(recording_format(16_000, 1), (16_000, 1));
    assert_eq!(recording_format(24_000, 1), (16_000, 1));
    assert_eq!(recording_format(44_100, 2), (16_000, 1));
    assert_eq!(recording_format(96_000, 1), (16_000, 1));
    assert_eq!(recording_format(192_000, 4), (16_000, 1));
}

#[cfg(target_os = "macos")]
fn gap_probe_due(now: Duration, last_audio: Duration, last_probe: Duration) -> bool {
    // CoreAudio can stop delivering callbacks entirely after a format change.
    let delay = Duration::from_millis(500);
    let gap = now.saturating_sub(last_audio);
    (delay..Duration::from_secs(5)).contains(&gap) && now.saturating_sub(last_probe) >= delay
}

#[cfg(target_os = "macos")]
#[derive(Default)]
struct InputCadence {
    elapsed: Duration,
    frames: usize,
}

#[cfg(target_os = "macos")]
impl InputCadence {
    fn changed_rate(&mut self, interval: Duration, frames: usize, rate: u32) -> Option<u32> {
        let buffer_seconds = frames as f64 / f64::from(rate);
        if frames == 0
            || interval.is_zero()
            || interval.as_secs_f64() > (buffer_seconds * 4.0).max(0.05)
        {
            *self = Self::default();
            return None;
        }
        self.elapsed += interval;
        self.frames += frames;
        if self.elapsed < Duration::from_millis(250) {
            return None;
        }
        let observed = self.frames as f64 / self.elapsed.as_secs_f64();
        *self = Self::default();
        // Average the hardware-timed callbacks to detect format changes without reacting to jitter.
        ((observed / f64::from(rate) - 1.0).abs() > 0.05).then_some(observed.round() as u32)
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn detects_input_format_changes_at_real_audio_rates() {
        for (configured, changed) in [
            (24_000, 48_000),
            (96_000, 48_000),
            (44_100, 48_000),
            (48_000, 44_100),
        ] {
            let mut cadence = InputCadence::default();
            let stable = Duration::from_secs_f64(480.0 / f64::from(configured));
            assert!((0..100).all(|_| cadence.changed_rate(stable, 480, configured).is_none()));
            let actual = Duration::from_secs_f64(480.0 / f64::from(changed));
            assert_eq!(
                (0..100)
                    .filter_map(|_| cadence.changed_rate(actual, 480, configured))
                    .last(),
                Some(changed),
            );
        }
    }

    #[test]
    fn ignores_callback_jitter_and_a_gap_at_the_same_input_rate() {
        let mut cadence = InputCadence::default();
        let intervals = [8, 12, 10, 8, 12].into_iter().cycle();
        for ms in intervals
            .clone()
            .take(20)
            .chain([120])
            .chain(intervals.take(40))
        {
            assert_eq!(
                cadence.changed_rate(Duration::from_millis(ms), 480, 48_000),
                None
            );
        }
    }

    #[test]
    fn probes_lost_callbacks_before_the_interruption_watchdog() {
        let ms = Duration::from_millis;
        assert!(!gap_probe_due(ms(499), ms(0), ms(0)));
        assert!(gap_probe_due(ms(500), ms(0), ms(0)));
        assert!(!gap_probe_due(ms(900), ms(0), ms(500)));
        assert!(gap_probe_due(ms(1000), ms(0), ms(500)));
        assert!(!gap_probe_due(ms(5000), ms(0), ms(500)));
    }
}
