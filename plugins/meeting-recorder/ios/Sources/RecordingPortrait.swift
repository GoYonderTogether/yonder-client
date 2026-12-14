import Foundation
import ImageIO

/// Volatile ActivityKit thumbnail, never a property of a stored recording.
struct RecordingPortrait {
  private(set) var jpeg: Data?

  mutating func update(owner: String, id: String, conversation: String, bytes: [UInt8],
                       active: MeetingRecording?) -> Bool {
    guard let record = active, record.state == "recording", record.backup == nil,
          record.ownerId == owner, record.id == id, record.conversationId == conversation else { return false }
    if bytes.isEmpty { jpeg = nil; return true }
    guard bytes.count <= 1900, bytes.starts(with: [0xff, 0xd8, 0xff]), bytes.suffix(2).elementsEqual([0xff, 0xd9])
      else { return false }
    let data = Data(bytes)
    guard let source = CGImageSourceCreateWithData(data as CFData, nil),
          (CGImageSourceGetType(source) as String?) == "public.jpeg", CGImageSourceGetCount(source) == 1,
          let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
          let width = info[kCGImagePropertyPixelWidth] as? Int, (1...64).contains(width),
          info[kCGImagePropertyPixelHeight] as? Int == width,
          CGImageSourceCreateImageAtIndex(source, 0, nil) != nil,
          CGImageSourceGetStatusAtIndex(source, 0) == .statusComplete else { return false }
    jpeg = data
    return true
  }
}
