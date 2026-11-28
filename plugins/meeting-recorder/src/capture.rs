use crate::model::{RecorderInput, RecorderInputs};
use crate::pcm::Pcm;
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, SampleFormat, SizedSample};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc, Arc,
};
use std::time::Duration;

pub struct Capture {
    pub input_id: String,
    pub stream: cpal::Stream,
    pub receiver: mpsc::Receiver<(Vec<i16>, Duration)>,
    pub failed: Arc<AtomicBool>,
    disconnected: Arc<AtomicBool>,
    accepting_samples: Arc<AtomicBool>,
    pub sample_rate: u32,
    pub channels: u16,
}

fn input<T>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    sender: mpsc::SyncSender<(Vec<i16>, Duration)>,
    failed: Arc<AtomicBool>,
    disconnected: Arc<AtomicBool>,
    accepting_samples: Arc<AtomicBool>,
    output: (u32, u16),
) -> Result<cpal::Stream, String>
where
    T: SizedSample,
    i16: FromSample<T>,
{
    let error = failed.clone();
    let mut pcm = Pcm::new((config.sample_rate, config.channels), output);
    device
        .build_input_stream(
            config,
            move |data: &[T], _| {
                if !accepting_samples.load(Ordering::Acquire) {
                    return;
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
            None => host
                .default_input_device()
                .ok_or("meeting_microphone_unavailable")?,
        };
        let input_id = device
            .id()
            .map_err(|_| "meeting_microphone_unavailable")?
            .to_string();
        let supported = device.default_input_config().map_err(|e| e.to_string())?;
        let config = supported.config();
        let output = format.unwrap_or((config.sample_rate, config.channels));
        let (sender, receiver) = mpsc::sync_channel(64);
        let failed = Arc::new(AtomicBool::new(false));
        let disconnected = Arc::new(AtomicBool::new(false));
        let accepting_samples = Arc::new(AtomicBool::new(false));
        macro_rules! stream {
            ($sample:ty) => {
                input::<$sample>(
                    &device,
                    &config,
                    sender,
                    failed.clone(),
                    disconnected.clone(),
                    accepting_samples.clone(),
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
            stream,
            receiver,
            failed,
            disconnected,
            accepting_samples,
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

    pub fn play(&self) -> Result<(), String> {
        self.prepare()?;
        self.accept_samples();
        Ok(())
    }

    pub fn prepare(&self) -> Result<(), String> {
        self.stream
            .play()
            .map_err(|e| format!("meeting_microphone_unavailable: {e}"))
    }

    pub fn accept_samples(&self) {
        self.accepting_samples.store(true, Ordering::Release);
    }

    pub fn pause(&self) -> Result<(), String> {
        self.stream
            .pause()
            .map_err(|e| format!("meeting_microphone_unavailable: {e}"))?;
        self.accepting_samples.store(false, Ordering::Release);
        Ok(())
    }
}
