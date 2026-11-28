import AVFoundation

@main
struct CapturePCMCheck {
  static func main() throws {
    for (inputRate, recordingRate) in [(48000, 16000), (16000, 48000), (44100, 48000), (48000, 48000)] {
      let format = AVAudioFormat(standardFormatWithSampleRate: Double(inputRate), channels: 2)!
      let source = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(inputRate / 100))!
      source.frameLength = source.frameCapacity
      for frame in 0..<Int(source.frameLength) {
        source.floatChannelData![0][frame] = 0.25
        source.floatChannelData![1][frame] = 0.75
      }
      let encoder = try CapturePCM(format: format, rate: recordingRate)
      var frames = 0
      for part in 0..<100 {
        let chunk = try encoder.encode(source)
        frames += chunk.bytes.count / 2
        if part > 1 { assert(abs(chunk.peak - 0.5) < 0.01, "converted audio must preserve the mono level") }
      }
      assert(abs(frames - recordingRate) <= recordingRate / 500, "one second must remain one second at the recording rate")
    }
    print("PASS: iOS route format changes preserve PCM level and recording duration")
  }
}
