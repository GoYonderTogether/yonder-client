use cpal::{FromSample, SizedSample};

pub struct Pcm {
    input_rate: i64,
    output_rate: i64,
    input_channels: usize,
    output_channels: usize,
    phase: i64,
    previous: Vec<i16>,
    current: Vec<i16>,
}

impl Pcm {
    pub fn new(input: (u32, u16), output: (u32, u16)) -> Self {
        Self {
            input_rate: input.0.into(),
            output_rate: output.0.into(),
            input_channels: input.1.into(),
            output_channels: output.1.into(),
            phase: 0,
            previous: Vec::with_capacity(output.1.into()),
            current: Vec::with_capacity(output.1.into()),
        }
    }

    pub fn convert<T: SizedSample>(&mut self, samples: &[T]) -> Vec<i16>
    where
        i16: FromSample<T>,
    {
        if self.input_rate == self.output_rate && self.input_channels == self.output_channels {
            return samples.iter().map(|sample| sample.to_sample()).collect();
        }
        let frames = samples.chunks_exact(self.input_channels);
        let capacity = (frames.len() as i64 * self.output_rate / self.input_rate + 1) as usize;
        let mut output = Vec::with_capacity(capacity * self.output_channels);
        for frame in frames {
            self.current.clear();
            if self.input_channels == self.output_channels {
                self.current
                    .extend(frame.iter().map(|sample| sample.to_sample::<i16>()));
            } else {
                let mono = frame
                    .iter()
                    .map(|sample| i32::from(sample.to_sample::<i16>()))
                    .sum::<i32>()
                    / self.input_channels as i32;
                self.current.resize(self.output_channels, mono as i16);
            }
            if self.input_rate == self.output_rate {
                output.extend(&self.current);
            } else if !self.previous.is_empty() {
                // Keep the fractional position and last frame across callback boundaries.
                while self.phase < self.output_rate {
                    output.extend(self.previous.iter().zip(&self.current).map(
                        |(&left, &right)| {
                            (i64::from(left)
                                + (i64::from(right) - i64::from(left)) * self.phase
                                    / self.output_rate) as i16
                        },
                    ));
                    self.phase += self.input_rate;
                }
                self.phase -= self.output_rate;
            }
            std::mem::swap(&mut self.previous, &mut self.current);
        }
        output
    }
}

#[cfg(test)]
mod tests {
    use super::Pcm;

    #[test]
    fn converting_a_replacement_keeps_the_recordings_rate_and_channels() {
        let mut pcm = Pcm::new((16_000, 1), (48_000, 2));
        let mut samples = pcm.convert(&[0i16, 300]);
        samples.extend(pcm.convert(&[600i16]));
        assert_eq!(
            samples,
            [0, 0, 100, 100, 200, 200, 300, 300, 400, 400, 500, 500]
        );

        let mut pcm = Pcm::new((48_000, 2), (16_000, 1));
        assert_eq!(pcm.convert(&[0i16, 2, 2, 4]), [1]);
        assert_eq!(pcm.convert(&[4i16, 6, 6, 8, 8, 10]), [7]);
    }
}
