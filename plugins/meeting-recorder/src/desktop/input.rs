use super::*;

impl Active {
    pub(super) fn switch(
        &mut self,
        store: &Store,
        replacement: Capture,
        fallback: bool,
    ) -> Result<(), String> {
        let mut updated = self.recording.clone();
        updated.input_id = Some(replacement.input_id.clone());
        store.save(&updated)?;
        self.recording = updated;
        self.replace_capture(replacement);
        self.input_fallback = fallback;
        Ok(())
    }

    pub(super) fn read_input(
        &mut self,
        store: &Store,
        fallback: impl FnOnce(&str, (u32, u16)) -> Option<Capture>,
    ) -> Result<(), String> {
        let fault = self.read_packets().err();
        let gap = crate::capture_clock::now().saturating_sub(self.last_audio);
        self.recover_input(store, fault, gap, fallback)
    }

    pub(super) fn recover_input(
        &mut self,
        store: &Store,
        fault: Option<String>,
        gap: Duration,
        fallback: impl FnOnce(&str, (u32, u16)) -> Option<Capture>,
    ) -> Result<(), String> {
        // A callback drought is different from callbacks containing silence.
        // Only a disconnected/invalid route or missing packets can switch inputs.
        let lost_route = matches!(
            fault.as_deref(),
            Some("input_disconnected" | "audio_configuration_changed")
        );
        let stalled = fault.is_none() && gap >= Duration::from_secs(2);
        if (lost_route || stalled) && !self.input_fallback && !self.probed_gap {
            self.probed_gap = true;
            let format = (self.recording.sample_rate, self.recording.channels);
            if let Some(replacement) = fallback(&self.capture.input_id, format) {
                return self.switch(store, replacement, true);
            }
        }
        if let Some(error) = fault {
            return Err(error);
        }
        if gap > Duration::from_secs(5) {
            return Err(self.capture.interruption());
        }
        Ok(())
    }

    fn read_packets(&mut self) -> Result<(), String> {
        if self.capture.failed.load(Ordering::Acquire) {
            return Err(self.capture.interruption());
        }
        #[cfg(target_os = "macos")]
        if let Some(replacement) = self.capture.reconfigure(self.last_audio)? {
            self.replace_capture(replacement);
        }
        while let Ok((samples, received_at)) = self.capture.receiver.try_recv() {
            if received_at.saturating_sub(self.last_audio) > Duration::from_secs(5) {
                return Err(self.capture.interruption());
            }
            let peak = samples
                .iter()
                .map(|sample| sample.unsigned_abs())
                .max()
                .unwrap_or(0);
            self.audio_level = peak as f32 / 32768.0;
            // Count captured samples, not UI polls or wall time. Room tone and
            // an intentional pause must never be treated as a broken route.
            self.zero_samples = if peak == 0 {
                self.zero_samples.saturating_add(samples.len() as u64)
            } else {
                samples
                    .iter()
                    .rev()
                    .take_while(|&&sample| sample == 0)
                    .count() as u64
            };
            self.append_samples(samples);
            self.last_audio = received_at;
            self.probed_gap = false;
        }
        Ok(())
    }
}
