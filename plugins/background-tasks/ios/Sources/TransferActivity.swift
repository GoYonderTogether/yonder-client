import ActivityKit
import Foundation
#if canImport(YonderActivity)
import YonderActivity
#endif

final class TransferActivity {
  private let activity = LiveActivityPublisher()

  func update(_ count: Int, _ percent: Int?, _ chinese: Bool) {
    guard #available(iOS 16.2, *) else { return }
    if count == 0 {
      activity.end(TransferActivityAttributes.self, matching: { _ in true })
    } else {
      let state = TransferActivityAttributes.ContentState(count: count, percent: percent, chinese: chinese)
      let content = ActivityContent(state: state, staleDate: Date().addingTimeInterval(90), relevanceScore: 0)
      activity.publish(TransferActivityAttributes(), matching: { _ in true }, content: content, allowStart: true)
    }
  }
}
