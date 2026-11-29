use crate::pcm::Pcm;

const RATE: u32 = 16_000;
const MAX_FRAMES: usize = RATE as usize / 2;
const BACKLOG_FRAMES: usize = RATE as usize * 4;

/// One bounded reader on the active microphone. The durable writer never depends on it.
pub struct PreviewPcm {
    reader: String,
    converter: Pcm,
    start_ms: u32,
    samples: Vec<i16>,
}

impl PreviewPcm {
    pub fn new(reader: String, input: (u32, u16)) -> Self {
        Self {
            reader,
            converter: Pcm::new(input, (RATE, 1)),
            start_ms: 0,
            samples: Vec::new(),
        }
    }

    pub fn reader(&self) -> &str {
        &self.reader
    }

    pub fn bind(&mut self, reader: String) {
        self.reader = reader;
    }

    pub fn push(&mut self, start_ms: u32, input: &[i16]) {
        let samples = self.converter.convert(input);
        if samples.is_empty() {
            return;
        }
        if self.samples.len() + samples.len() > BACKLOG_FRAMES {
            // A late reader follows the current microphone instead of replaying a growing backlog.
            self.samples.clear();
        }
        let shifted = samples.len().saturating_sub(BACKLOG_FRAMES);
        if self.samples.is_empty() {
            self.start_ms = start_ms + (shifted as u32 * 1000 / RATE);
        }
        self.samples.extend(&samples[shifted..]);
    }

    pub fn take(&mut self) -> Vec<u8> {
        if self.samples.is_empty() {
            return Vec::new();
        }
        let count = self.samples.len().min(MAX_FRAMES);
        let mut packet = Vec::with_capacity(4 + count * 2);
        packet.extend(self.start_ms.to_le_bytes());
        packet.extend(self.samples.drain(..count).flat_map(i16::to_le_bytes));
        self.start_ms += count as u32 * 1000 / RATE;
        packet
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn packet_carries_little_endian_media_time_and_drops_old_backlog() {
        let mut stream = PreviewPcm::new("listener".into(), (RATE, 1));
        stream.push(121, &[0x1234, 0x5678]);
        assert_eq!(stream.take(), [121, 0, 0, 0, 0x34, 0x12, 0x78, 0x56]);
        assert!(stream.take().is_empty());
        stream.push(220, &[1; BACKLOG_FRAMES]);
        stream.push(720, &[2, 3]);
        assert_eq!(stream.take(), [208, 2, 0, 0, 2, 0, 3, 0]);
    }
}
