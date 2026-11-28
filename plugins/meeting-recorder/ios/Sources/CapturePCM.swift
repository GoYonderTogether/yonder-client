import AVFoundation
import Foundation

final class CapturePCM {
  private let format: AVAudioFormat
  private let converter: AVAudioConverter?

  init(format: AVAudioFormat, rate: Int) throws {
    self.format = format
    if format.sampleRate == Double(rate) {
      converter = nil
    } else {
      guard let output = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: Double(rate),
        channels: format.channelCount, interleaved: false), let converter = AVAudioConverter(from: format, to: output) else {
        throw RecorderFailure.invalidAudio
      }
      self.converter = converter
    }
  }

  func encode(_ source: AVAudioPCMBuffer) throws -> (bytes: Data, peak: Float) {
    guard source.format == format else { throw RecorderFailure.invalidAudio }
    let buffer: AVAudioPCMBuffer
    if let converter = converter {
      let ratio = converter.outputFormat.sampleRate / source.format.sampleRate
      let capacity = AVAudioFrameCount(ceil(Double(source.frameLength) * ratio)) + 32
      guard let output = AVAudioPCMBuffer(pcmFormat: converter.outputFormat, frameCapacity: capacity) else { throw RecorderFailure.invalidAudio }
      var supplied = false
      var error: NSError?
      let result = converter.convert(to: output, error: &error) { _, status in
        if supplied { status.pointee = .noDataNow; return nil }
        supplied = true
        status.pointee = .haveData
        return source
      }
      guard result != .error else { throw RecorderFailure.invalidAudio }
      buffer = output
    } else {
      buffer = source
    }
    guard let samples = buffer.floatChannelData else { throw RecorderFailure.invalidAudio }
    let frames = Int(buffer.frameLength)
    let channels = Int(buffer.format.channelCount)
    let stride = buffer.stride
    var pcm = Data(capacity: frames * 2)
    var peak: Float = 0
    for frame in 0..<frames {
      var value: Float = 0
      for channel in 0..<channels { value += samples[channel][frame * stride] }
      value = max(-1, min(1, value / Float(channels)))
      peak = max(peak, abs(value))
      var little = Int16(value * 32767).littleEndian
      withUnsafeBytes(of: &little) { pcm.append(contentsOf: $0) }
    }
    return (pcm, peak)
  }
}
