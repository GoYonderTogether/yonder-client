import Foundation

/// One recording, independent of WebView polling. Elapsed time is monotonic and silence
/// is measured in PCM frames, so a slow callback cannot be mistaken for quiet audio.
struct CaptureHealth {
  enum Action { case wait, rebuild, interrupt }
  private var progressAt: TimeInterval?
  private var retried = false
  private var zeroFrames = 0
  private(set) var silent = false
  var fallback = false

  static func recoveryInputs(pinned: String, available: [String], builtIn: String?) -> [String] {
    guard let local = builtIn, local != pinned else { return [pinned] }
    return available.contains(pinned) ? [pinned, local] : [local]
  }

  mutating func arm(now: TimeInterval) {
    progressAt = now
    zeroFrames = 0
    silent = false
    retried = false
  }

  mutating func received(frames: Int, rate: Int, zero: Bool, now: TimeInterval) {
    guard frames > 0 else { return }
    progressAt = now
    retried = false
    zeroFrames = zero ? zeroFrames + frames : 0
    silent = zeroFrames >= 10 * rate
  }

  mutating func check(now: TimeInterval) -> Action {
    guard let last = progressAt, now - last >= 5 else { return .wait }
    if retried { return .interrupt }
    progressAt = now
    retried = true
    return .rebuild
  }
}

/// An asynchronous system route confirmation belongs to just one switch request.
/// A pause, stop, disconnect failure or replacement must invalidate the old callback.
struct InputChange {
  private var current: UUID?
  var pending: Bool { current != nil }

  mutating func begin() -> UUID {
    let token = UUID()
    current = token
    return token
  }

  func accepts(_ token: UUID) -> Bool { current == token }
  mutating func cancel() { current = nil }
}
