import ActivityKit
import Foundation
import UIKit

// One publisher per logical activity, called from its owner's serial queue.
// Look up matching activities at execution time, after any preceding request.
public final class LiveActivityPublisher {
  public let enabled: Bool
  private(set) var pending: Task<Void, Never>?

  public init(enabled: Bool = Bundle.main.object(forInfoDictionaryKey: "NSSupportsLiveActivities") as? Bool == true) {
    self.enabled = enabled
  }

  private func enqueue(_ work: @escaping @MainActor () async -> Void) {
    guard enabled else { return }
    pending = Task { @MainActor [previous = pending] in
      await previous?.value
      await work()
    }
  }

  @available(iOS 16.2, *)
  public func publish<A: ActivityAttributes & Sendable>(_ attributes: A, matching: @escaping (A) -> Bool,
                                                 content: ActivityContent<A.ContentState>, allowStart: Bool) {
    enqueue {
      if let current = Activity<A>.activities.first(where: { matching($0.attributes) }) {
        await current.update(content)
      } else if allowStart, UIApplication.shared.applicationState != .background,
                ActivityAuthorizationInfo().areActivitiesEnabled {
        // A rejected request must not affect the underlying work.
        _ = try? Activity.request(attributes: attributes, content: content, pushType: nil)
      }
    }
  }

  @available(iOS 16.2, *)
  public func end<A: ActivityAttributes & Sendable>(_ type: A.Type, matching: @escaping (A) -> Bool) {
    enqueue {
      let current = Activity<A>.activities.filter { matching($0.attributes) }
      guard !current.isEmpty else { return }
      await BackgroundFinish.perform(name: "End Live Activity") {
        for activity in current {
          await activity.end(nil, dismissalPolicy: .immediate)
        }
      }
    }
  }
}

// Best effort for short cleanup only. Expiration releases the assertion without
// cancelling business work or treating a suspended app as a completed task.
@MainActor
final class BackgroundFinish {
  private init() {}
  private var id: UIBackgroundTaskIdentifier = .invalid

  static func perform(name: String, _ work: () async -> Void) async {
    let task = BackgroundFinish()
    task.id = UIApplication.shared.beginBackgroundTask(withName: name) { task.finish() }
    defer { task.finish() }
    await work()
  }

  private func finish() {
    guard id != .invalid else { return }
    let active = id
    id = .invalid
    UIApplication.shared.endBackgroundTask(active)
  }
}
