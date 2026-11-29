import Foundation

struct PreviewPcm {
  var readerId: String
  private var startMs: UInt32 = 0
  private var pcm = Data()

  init(readerId: String) { self.readerId = readerId }

  mutating func append(_ bytes: Data, at offset: Int) {
    guard !bytes.isEmpty else { return }
    let limit = 128_000
    if pcm.count + bytes.count > limit { pcm.removeAll(keepingCapacity: true) }
    let skip = max(0, bytes.count - limit)
    if pcm.isEmpty { startMs = UInt32(offset + skip / 32) }
    pcm.append(bytes.dropFirst(skip))
  }

  mutating func take() -> Data {
    guard !pcm.isEmpty else { return Data() }
    let count = min(16_000, pcm.count)
    var little = startMs.littleEndian
    var packet = withUnsafeBytes(of: &little) { Data($0) }
    packet.append(pcm.prefix(count))
    pcm.removeFirst(count)
    startMs += UInt32(count / 32)
    return packet
  }
}
