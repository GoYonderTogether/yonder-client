import ActivityKit
import Foundation
import UIKit

// Run with bash Tests/LiveActivityCheck.sh. No device or user data is involved.
@main
struct LiveActivityCheck {
  struct Transfer: ActivityAttributes {
    typealias ContentState = Int
    let id: Int
  }

  @MainActor static func main() async {
    let app = UIApplication.shared
    let publisher = LiveActivityPublisher(enabled: true)
    let recorder = RecordingActivity(publisher: publisher)
    typealias Recording = Activity<RecordingActivityAttributes>
    let disabled = LiveActivityPublisher(enabled: false)
    RecordingActivity(publisher: disabled).update(elapsedMs: 0)
    precondition(disabled.pending == nil)
    recorder.end()
    recorder.update(elapsedMs: 0, paused: true)
    await publisher.pending?.value
    precondition(Recording.activities.isEmpty && app.begins == 0)

    ActivityAuthorizationInfo.enabled = false
    recorder.update(elapsedMs: 0)
    await publisher.pending?.value
    precondition(Recording.activities.isEmpty)
    ActivityAuthorizationInfo.enabled = true
    ActivityAuthorizationInfo.reject = true
    recorder.update(elapsedMs: 0)
    await publisher.pending?.value
    precondition(Recording.activities.isEmpty)
    ActivityAuthorizationInfo.reject = false
    app.applicationState = .background
    recorder.update(elapsedMs: 0)
    await publisher.pending?.value
    precondition(Recording.activities.isEmpty)
    print("PASS no start on pause, denial or background, no idle assertion")

    app.applicationState = .inactive // e.g. returning from microphone authorization
    let portrait = Data([1, 2, 3])
    recorder.update(elapsedMs: 1000, avatar: portrait)
    await publisher.pending?.value
    let recording = Recording.activities[0]
    let first = recording.history[0]
    precondition(first.state.avatar == portrait && first.staleDate == first.state.startedAt.addingTimeInterval(21600))
    app.applicationState = .background
    recorder.update(elapsedMs: 2500, paused: true, inputRecovering: true)
    recorder.update(elapsedMs: 2500, inputFallback: true, avatar: Data(repeating: 1, count: 1901))
    recorder.update(elapsedMs: 3000, inputFallback: true, audioSilent: true)
    recorder.end()
    await publisher.pending?.value
    let history = recording.history
    precondition(history.map { $0.state.input } == [nil, nil, .fallback, .silent])
    precondition(history[1].state.pausedSeconds == 2 && history[1].staleDate == nil)
    precondition(history[2].state.pausedSeconds == nil && history[2].state.avatar == nil)
    precondition(Recording.activities.isEmpty && app.begins == 1 && app.ends == 1)
    app.expire?()
    precondition(app.ends == 1)
    print("PASS inactive foreground start, recording state, avatar limit, background pause/resume/stop ordering and late expiry")

    app.applicationState = .active
    let transfers = LiveActivityPublisher(enabled: true)
    for id in [1, 2, 2] {
      transfers.publish(Transfer(id: id), matching: { $0.id == id },
                        content: ActivityContent(state: id, staleDate: nil), allowStart: true)
    }
    await transfers.pending?.value
    let items = Activity<Transfer>.activities
    precondition(items.map { $0.history.count } == [1, 2])
    recorder.update(elapsedMs: 0)
    await publisher.pending?.value
    app.grant = false
    transfers.end(Transfer.self, matching: { $0.id == 2 })
    await transfers.pending?.value
    precondition(Activity<Transfer>.activities.map { $0.attributes.id } == [1])
    precondition(Recording.activities.count == 1 && app.begins == 2 && app.ends == 1)
    let relaunched = LiveActivityPublisher(enabled: true)
    RecordingActivity(publisher: relaunched).end()
    await relaunched.pending?.value
    precondition(Recording.activities.isEmpty && Activity<Transfer>.activities.count == 1 && app.ends == 1)
    print("PASS scoped update/end, active foreground start, recording relaunch cleanup and denied background time")

    app.grant = true
    await BackgroundFinish.perform(name: "test") {
      app.expire?()
      precondition(app.ends == 2)
      await Task.yield()
    }
    precondition(app.ends == 2)
    print("PASS immediate expiration releases once before work returns")
  }
}
