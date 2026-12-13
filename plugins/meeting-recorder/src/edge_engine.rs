//! Inference on the preview copy only. Audio capture never runs on this worker.
use std::path::Path;

const UNAVAILABLE: &str = "edge_unavailable";
const SAMPLES_PER_MS: u64 = 16;
const MAX_UTTERANCE: u64 = 12_000 * SAMPLES_PER_MS;

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sentence {
    pub start_ms: u64,
    pub end_ms: u64,
    pub text: String,
    pub final_result: bool,
}

pub fn available() -> bool {
    cfg!(edge_speech)
}

pub struct Stream {
    decoder: native::Decoder,
    start: u64,
    through: Option<u64>,
    partial: String,
}

fn media_start(start_ms: u64, through: Option<u64>) -> Result<u64, String> {
    let start = start_ms.checked_mul(SAMPLES_PER_MS).ok_or(UNAVAILABLE)?;
    if through.is_some_and(|end| start.abs_diff(end) > 5 * SAMPLES_PER_MS) {
        return Err("edge_preview_gap".into());
    }
    Ok(start)
}

impl Stream {
    pub fn load(dir: &Path) -> Result<Self, String> {
        Ok(Self {
            decoder: native::Decoder::load(dir)?,
            start: 0,
            through: None,
            partial: String::new(),
        })
    }

    pub fn feed(&mut self, start_ms: u64, samples: &[i16]) -> Result<Vec<Sentence>, String> {
        let start = media_start(start_ms, self.through)?;
        let mut results = Vec::new();
        if self.through.is_none() {
            self.start = start;
        }
        let mut cursor = start;
        // Limit look-ahead at an endpoint, even if the bridge delivers a backlog.
        for block in samples.chunks(1600) {
            cursor = cursor.checked_add(block.len() as u64).ok_or(UNAVAILABLE)?;
            self.through = Some(cursor);
            let force = cursor.saturating_sub(self.start) >= MAX_UTTERANCE;
            self.decode(block, force, &mut results)?;
        }
        Ok(results)
    }

    pub fn finish(&mut self) -> Result<Vec<Sentence>, String> {
        let mut results = Vec::new();
        if self.through.is_some_and(|n| n > self.start) {
            self.decode(&[], true, &mut results)?;
        }
        Ok(results)
    }

    fn decode(
        &mut self,
        audio: &[i16],
        force: bool,
        out: &mut Vec<Sentence>,
    ) -> Result<(), String> {
        let end = self.through.ok_or(UNAVAILABLE)?;
        let (text, commit) = self.decoder.step(audio, force)?;
        let start_ms = self.start / SAMPLES_PER_MS;
        let end_ms = end / SAMPLES_PER_MS;
        if !text.is_empty() && (commit || self.partial != text) && end_ms > start_ms {
            out.push(Sentence {
                start_ms,
                end_ms,
                text: text.clone(),
                final_result: commit,
            });
        }
        if commit {
            self.start = end;
            self.partial.clear();
        } else {
            self.partial = text;
        }
        Ok(())
    }
}

#[cfg(not(any(target_os = "ios", target_os = "android")))]
pub use native::transcribe;

#[cfg(not(edge_speech))]
mod native {
    use super::*;
    pub struct Decoder;
    impl Decoder {
        pub fn load(_: &Path) -> Result<Self, String> {
            Err(UNAVAILABLE.into())
        }
        pub fn step(&mut self, _: &[i16], _: bool) -> Result<(String, bool), String> {
            Err(UNAVAILABLE.into())
        }
    }
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    pub fn transcribe(_: &Path, _: &[i16]) -> Result<String, String> {
        Err(UNAVAILABLE.into())
    }
}

#[cfg(edge_speech)]
mod native {
    use super::*;
    use std::ffi::{c_char, c_int, c_void, CStr, CString};
    use std::ptr::NonNull;

    extern "C" {
        fn yonder_asr_open(paths: *const *const c_char) -> *mut c_void;
        fn yonder_asr_close(decoder: *mut c_void);
        fn yonder_asr_step(
            decoder: *mut c_void,
            input: *const f32,
            count: c_int,
            finish: c_int,
            text: *mut c_char,
            capacity: usize,
        ) -> c_int;
        #[cfg(not(any(target_os = "ios", target_os = "android")))]
        fn yonder_asr_batch(
            paths: *const *const c_char,
            input: *const f32,
            count: c_int,
            text: *mut c_char,
            capacity: usize,
        ) -> c_int;
    }

    fn paths(dir: &Path, names: [&str; 4]) -> Result<[CString; 4], String> {
        let mut paths = std::array::from_fn(|_| CString::default());
        for (dst, name) in paths.iter_mut().zip(names) {
            let p = dir.join(name);
            if !p.exists() {
                return Err(UNAVAILABLE.into());
            }
            *dst = CString::new(p.to_str().ok_or(UNAVAILABLE)?).map_err(|_| UNAVAILABLE)?;
        }
        Ok(paths)
    }
    fn input(audio: &[i16]) -> Vec<f32> {
        audio.iter().map(|s| f32::from(*s) / 32768.0).collect()
    }
    fn output(text: &[u8]) -> Result<String, String> {
        CStr::from_bytes_until_nul(text)
            .ok()
            .and_then(|s| s.to_str().ok())
            .map(|s| s.trim().to_string())
            .ok_or_else(|| UNAVAILABLE.into())
    }

    pub struct Decoder {
        ptr: NonNull<c_void>,
        text: Vec<u8>,
    }
    // The recognizer owns all model/stream state. It has no thread affinity;
    // the command layer serializes access, and step requires an exclusive borrow.
    unsafe impl Send for Decoder {}
    impl Drop for Decoder {
        fn drop(&mut self) {
            // SAFETY: This unique owner is created only by yonder_asr_open.
            unsafe { yonder_asr_close(self.ptr.as_ptr()) }
        }
    }

    impl Decoder {
        pub fn load(dir: &Path) -> Result<Self, String> {
            let filenames = paths(
                dir,
                [
                    "encoder.int8.onnx",
                    "decoder.onnx",
                    "joiner.int8.onnx",
                    "tokens.txt",
                ],
            )?;
            let raw = filenames.each_ref().map(|p| p.as_ptr());
            // SAFETY: the four path strings are alive for the synchronous call.
            let ptr = NonNull::new(unsafe { yonder_asr_open(raw.as_ptr()) }).ok_or(UNAVAILABLE)?;
            Ok(Self {
                ptr,
                text: vec![0; 16384],
            })
        }
        pub fn step(&mut self, audio: &[i16], finish: bool) -> Result<(String, bool), String> {
            let samples = input(audio);
            // SAFETY: input is bounded to 100 ms and the output capacity is exact.
            let code = unsafe {
                yonder_asr_step(
                    self.ptr.as_ptr(),
                    samples.as_ptr(),
                    samples.len() as c_int,
                    finish.into(),
                    self.text.as_mut_ptr().cast(),
                    self.text.len(),
                )
            };
            if code < 0 {
                return Err(UNAVAILABLE.into());
            }
            Ok((output(&self.text)?, code == 1))
        }
    }
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    pub fn transcribe(dir: &Path, audio: &[i16]) -> Result<String, String> {
        if audio.is_empty() || audio.len() > 30 * 16000 {
            return Err("edge_invalid_audio".into());
        }
        let filenames = paths(
            dir,
            [
                "conv_frontend.onnx",
                "encoder.int8.onnx",
                "decoder.int8.onnx",
                "tokenizer",
            ],
        )?;
        let raw = filenames.each_ref().map(|p| p.as_ptr());
        let samples = input(audio);
        let mut text = vec![0u8; 65536];
        // SAFETY: all four paths, PCM and output storage outlive this synchronous call.
        let code = unsafe {
            yonder_asr_batch(
                raw.as_ptr(),
                samples.as_ptr(),
                samples.len() as c_int,
                text.as_mut_ptr().cast(),
                text.len(),
            )
        };
        if code != 0 {
            return Err(UNAVAILABLE.into());
        }
        output(&text)
    }
}

#[cfg(test)]
#[path = "edge_engine_tests.rs"]
mod tests;
