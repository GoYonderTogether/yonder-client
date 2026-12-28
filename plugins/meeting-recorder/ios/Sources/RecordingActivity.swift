#if canImport(YonderActivity)
import YonderActivity
#endif
import ActivityKit
import Foundation

final class RecordingActivity {
  private let publisher: LiveActivityPublisher

  init(publisher: LiveActivityPublisher = LiveActivityPublisher()) {
    self.publisher = publisher
  }

  func update(elapsedMs: Int, paused: Bool = false, inputRecovering: Bool = false,
              inputFallback: Bool = false, audioSilent: Bool = false, avatar: Data? = nil) {
    guard publisher.enabled, #available(iOS 16.2, *) else { return }
    let start = Date().addingTimeInterval(-Double(elapsedMs) / 1000)
    let input: RecordingActivityAttributes.ContentState.Input?
    if paused { input = nil }
    else if inputRecovering { input = .recovering }
    else if audioSilent { input = .silent }
    else if inputFallback { input = .fallback }
    else { input = nil }
    var state = RecordingActivityAttributes.ContentState(
      startedAt: start, pausedSeconds: paused ? elapsedMs / 1000 : nil, input: input,
      chinese: Locale.preferredLanguages.first?.hasPrefix("zh"))
    // Keep headroom below ActivityKit's 4 KB limit, including base64 and JSON escaping.
    if let avatar, avatar.count <= 1_900 {
      state.avatar = avatar
      if (try? JSONEncoder().encode(state).count) ?? Int.max > 3_800 { state.avatar = nil }
    }
    let content = ActivityContent(state: state, staleDate: paused ? nil : state.timerInterval.upperBound)
    // The recorder owns a single activity, including any left after process death.
    publisher.publish(RecordingActivityAttributes(), matching: { _ in true }, content: content, allowStart: !paused)
  }

  func end() {
    guard #available(iOS 16.2, *) else { return }
    publisher.end(RecordingActivityAttributes.self, matching: { _ in true })
  }
}
