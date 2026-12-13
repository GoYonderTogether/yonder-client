import ActivityKit
import Foundation

// Only timing and capture state may appear on a locked device.
@available(iOS 16.2, *)
struct RecordingActivityAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    let startedAt: Date
    let pausedSeconds: Int?
  }
}
