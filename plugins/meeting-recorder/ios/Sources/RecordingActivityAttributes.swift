import ActivityKit
import Foundation

// Never include conversation identifiers, names, or transcript text on a locked device.
@available(iOS 16.2, *)
struct RecordingActivityAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    enum Input: String, Codable { case recovering, silent, fallback }
    let startedAt: Date
    let pausedSeconds: Int?
    var input: Input?
    // Use the host's language even if the extension has a different system default.
    var chinese: Bool?
    var avatar: Data?
  }
}
