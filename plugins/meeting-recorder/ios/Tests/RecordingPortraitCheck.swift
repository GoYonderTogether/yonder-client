import Foundation
import ImageIO
import CoreGraphics

@main
struct RecordingPortraitCheck {
  static func image(width: Int, height: Int, type: String = "public.jpeg") -> [UInt8] {
    let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    context.setFillColor(red: 0.12, green: 0.46, blue: 0.84, alpha: 1)
    context.fill(CGRect(x: 0, y: 0, width: width, height: height))
    let data = NSMutableData()
    let destination = CGImageDestinationCreateWithData(data, type as CFString, 1, nil)!
    CGImageDestinationAddImage(destination, context.makeImage()!, nil)
    precondition(CGImageDestinationFinalize(destination))
    return [UInt8](data as Data)
  }

  static func main() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = try RecordingStore(root: root)
    let recording = try store.create(owner: "owner", title: "probe", rate: 16000, conversationId: "bot")
    var portrait = RecordingPortrait()
    let sample = image(width: 56, height: 56)
    func accept(_ bytes: [UInt8], owner: String = "owner", conversation: String = "bot",
                active: MeetingRecording?) -> Bool {
      portrait.update(owner: owner, id: recording.id, conversation: conversation, bytes: bytes, active: active)
    }
    precondition(accept(sample, active: recording))
    precondition(portrait.jpeg == Data(sample))
    precondition(!accept([], owner: "other", active: recording))
    precondition(!accept([], conversation: "other", active: recording))
    precondition(!accept(sample, active: nil))
    var next = recording
    next.id = UUID().uuidString
    precondition(!accept(sample, active: next))
    next = recording
    next.state = "ended"
    precondition(!accept(sample, active: next))
    for invalid in [image(width: 65, height: 65), image(width: 56, height: 40),
                    image(width: 32, height: 32, type: "public.png"), [0xff, 0xd8, 0xff, 0xd9],
                    sample + [UInt8](repeating: 0, count: 1901)] {
      precondition(!accept(invalid, active: recording))
    }
    precondition(portrait.jpeg == Data(sample))
    precondition(accept([], active: recording) && portrait.jpeg == nil)
    print("PASS iOS JPEG validation, clear, stale recording and owner/conversation isolation")
  }
}
