import Foundation

@main enum AppleClockStateCheck {
    static func main() throws {
        var stopwatch = Stopwatch()
        precondition(stopwatch.snapshot("read", now: 1000)["state"] as? String == "idle")
        precondition(stopwatch.apply("apple_stopwatch_start", at: 1000))
        precondition(stopwatch.apply("apple_stopwatch_lap", at: 1600))
        precondition(stopwatch.apply("apple_stopwatch_pause", at: 2000))
        let saved = try JSONEncoder().encode(stopwatch)
        stopwatch = try JSONDecoder().decode(Stopwatch.self, from: saved)
        precondition(stopwatch.elapsed(at: 5000) == 1000)
        precondition(stopwatch.apply("apple_stopwatch_resume", at: 5000))
        precondition(stopwatch.apply("apple_stopwatch_lap", at: 5500))
        precondition(stopwatch.laps == [["elapsedMs": 600, "lapMs": 600], ["elapsedMs": 1500, "lapMs": 900]])
        precondition(stopwatch.apply("apple_stopwatch_reset", at: 6000))
        precondition(stopwatch.elapsed(at: 7000) == 0 && stopwatch.laps.isEmpty)

        precondition(stopwatch.apply("apple_stopwatch_start", at: 10, bootSessionID: "first-boot"))
        precondition(stopwatch.apply("apple_stopwatch_lap", at: 800, bootSessionID: "first-boot"))
        precondition(stopwatch.recoverAfterBoot(at: 1500, bootSessionID: "second-boot"))
        precondition(stopwatch.snapshot("read", now: 1500)["state"] as? String == "paused")
        precondition(stopwatch.elapsed(at: 2000) == 790)
        precondition(stopwatch.apply("apple_stopwatch_resume", at: 2000, bootSessionID: nil))
        precondition(stopwatch.recoverAfterBoot(at: 100, bootSessionID: nil))
        precondition(stopwatch.elapsed(at: 100) == 790)
        precondition(StopwatchClock.nowMs() >= 0)

        let active = ClockTimer(title: "QA", durationSeconds: 10, remainingMs: 8000, endsAtMs: 12000, alarmID: UUID())
        precondition(active.snapshot(id: "timer", now: 7000)["remainingMs"] as? Int64 == 5000)
        precondition(active.snapshot(id: "timer", alerting: true)["state"] as? String == "alerting")
        let paused = ClockTimer(title: "QA", durationSeconds: 10, remainingMs: 3000)
        precondition(paused.snapshot(id: "timer", now: 15000)["state"] as? String == "paused")
        precondition(paused.snapshot(id: "timer", now: 15000)["remainingMs"] as? Int64 == 3000)
        print("clock state: timer deadline and pause plus stopwatch persistence, laps, resume, reset and reboot recovery passed")
    }
}
