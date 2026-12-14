import Foundation

@main
struct CaptureHealthCheck {
  static func main() {
    var change = InputChange()
    var restarts = 0
    func lateCallback(_ token: UUID) {
      guard change.accepts(token) else { return }
      restarts += 1
    }
    let stopped = change.begin()
    change.cancel()
    lateCallback(stopped)
    let disconnected = change.begin()
    let newer = change.begin()
    lateCallback(disconnected)
    precondition(restarts == 0 && change.pending)
    lateCallback(newer)
    change.cancel()
    lateCallback(newer)
    precondition(restarts == 1 && !change.pending)
    print("PASS expired callback after stop, replacement and completion")
    var health = CaptureHealth()
    health.arm(now: 0)
    let local = "phone"
    let headset = "bt"
    let connected = [headset, local]
    var pinned = headset
    precondition(CaptureHealth.recoveryInputs(pinned: pinned, available: connected, builtIn: local) == [headset, local])
    for cycle in 1...100 {
      pinned = CaptureHealth.recoveryInputs(pinned: pinned, available: [local], builtIn: local)[0]
      precondition(pinned == local)
      precondition(CaptureHealth.recoveryInputs(pinned: pinned, available: connected, builtIn: local) == [local])
      health.received(frames: 1600, rate: 16000, zero: true, now: Double(cycle) / 10)
      precondition(health.silent == (cycle == 100))
    }
    health.received(frames: 1600, rate: 16000, zero: false, now: 11)
    precondition(!health.silent)
    precondition(health.check(now: 15.99) == .wait)
    precondition(health.check(now: 16) == .rebuild)
    health.received(frames: 0, rate: 16000, zero: true, now: 19)
    precondition(health.check(now: 21) == .interrupt)
    health.arm(now: 100)
    precondition(health.check(now: 105) == .rebuild)
    health.received(frames: 100, rate: 48000, zero: false, now: 106)
    precondition(health.check(now: 111) == .rebuild)
    precondition(CaptureHealth.recoveryInputs(pinned: headset, available: [], builtIn: nil) == [headset])
    print("PASS 100 detach/reconnect decisions, PCM silence and recovery, lost-callback retry and stop")
  }
}
