import ActivityKit
import Foundation

// Calls come from the recorder queue. Serialize asynchronous updates so a fast
// pause, resume or stop cannot be overtaken by an earlier ActivityKit request.
final class RecordingActivity {
  private var pending: Task<Void, Never>?
  private let enabled = Bundle.main.object(forInfoDictionaryKey: "NSSupportsLiveActivities") as? Bool == true

  func update(elapsedMs: Int, paused: Bool = false, inputRecovering: Bool = false,
              inputFallback: Bool = false, audioSilent: Bool = false) {
    guard enabled, #available(iOS 16.2, *) else { return }
    let start = Date().addingTimeInterval(-Double(elapsedMs) / 1000)
    let input: RecordingActivityAttributes.ContentState.Input?
    if paused { input = nil }
    else if inputRecovering { input = .recovering }
    else if audioSilent { input = .silent }
    else if inputFallback { input = .fallback }
    else { input = nil }
    let state = RecordingActivityAttributes.ContentState(
      startedAt: start, pausedSeconds: paused ? elapsedMs / 1000 : nil, input: input,
      chinese: Locale.preferredLanguages.first?.hasPrefix("zh"))
    let content = ActivityContent(state: state, staleDate: paused ? nil : start.addingTimeInterval(7200))
    pending = Task { [previous = pending] in
      await previous?.value
      if let activity = Activity<RecordingActivityAttributes>.activities.first {
        await activity.update(content)
      } else if !paused && ActivityAuthorizationInfo().areActivitiesEnabled {
        // Denied or unavailable Live Activities must not interrupt recording.
        _ = try? Activity.request(attributes: RecordingActivityAttributes(), content: content, pushType: nil)
      }
    }
  }

  func end() {
    guard enabled, #available(iOS 16.2, *) else { return }
    pending = Task { [previous = pending] in
      await previous?.value
      for activity in Activity<RecordingActivityAttributes>.activities {
        await activity.end(nil, dismissalPolicy: .immediate)
      }
    }
  }
}
