import Darwin
import Foundation

func epochMs(_ date: Date = Date()) -> Int64 {
    Int64((date.timeIntervalSince1970 * 1000).rounded())
}

struct ClockTimer: Codable {
    let title: String
    let durationSeconds: Int
    var remainingMs: Int64
    var endsAtMs: Int64?
    var alarmID: UUID?

    func snapshot(id: String, alerting: Bool = false, now: Int64 = epochMs()) -> [String: Any] {
        var value: [String: Any] = [
            "id": id, "title": title, "durationSeconds": durationSeconds,
            "state": alerting ? "alerting" : endsAtMs == nil ? "paused" : "countdown",
            "remainingMs": alerting ? 0 : endsAtMs.map { min(remainingMs, max(0, $0 - now)) } ?? remainingMs,
        ]
        if let endsAtMs { value["endsAtMs"] = endsAtMs }
        return value
    }
}

enum StopwatchClock {
    static func nowMs() -> Int64 {
        Int64(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW) / 1_000_000)
    }

    static let bootSessionID: String? = {
        var size = 0
        guard sysctlbyname("kern.bootsessionuuid", nil, &size, nil, 0) == 0, (2...64).contains(size) else {
            return nil
        }
        var buffer = [CChar](repeating: 0, count: size)
        guard sysctlbyname("kern.bootsessionuuid", &buffer, &size, nil, 0) == 0 else { return nil }
        return buffer.withUnsafeBufferPointer { $0.baseAddress.flatMap(String.init(validatingUTF8:)) }
    }()
}

struct Stopwatch: Codable {
    var startedAtMs: Int64? = nil
    var startedBootSessionID: String? = nil
    var elapsedMs: Int64 = 0
    var paused = false
    var laps: [[String: Int64]] = []

    func elapsed(at now: Int64) -> Int64 {
        let current = elapsedMs + (startedAtMs.map { max(0, now - $0) } ?? 0)
        return max(current, laps.last?["elapsedMs"] ?? 0)
    }

    // A monotonic start cannot cross a device reboot. Keep the previously accumulated time and laps.
    mutating func recoverAfterBoot(at now: Int64, bootSessionID: String? = StopwatchClock.bootSessionID) -> Bool {
        guard let startedAtMs else { return false }
        let changedBoot = startedBootSessionID != nil && bootSessionID != nil && startedBootSessionID != bootSessionID
        guard changedBoot || now < startedAtMs else { return false }
        elapsedMs = max(elapsedMs, laps.last?["elapsedMs"] ?? 0)
        self.startedAtMs = nil
        startedBootSessionID = nil
        paused = true
        return true
    }

    func snapshot(_ operation: String, now: Int64 = StopwatchClock.nowMs()) -> [String: Any] {
        ["kind": operation, "state": startedAtMs != nil ? "running" : paused ? "paused" : "idle",
         "elapsedMs": elapsed(at: now), "laps": laps]
    }

    mutating func apply(
        _ operation: String, at now: Int64, bootSessionID: String? = StopwatchClock.bootSessionID
    ) -> Bool {
        switch operation {
        case "apple_stopwatch_start":
            guard startedAtMs == nil else { return true }
            startedAtMs = now
            startedBootSessionID = bootSessionID
        case "apple_stopwatch_resume":
            guard paused, startedAtMs == nil else { return false }
            startedAtMs = now
            startedBootSessionID = bootSessionID
        case "apple_stopwatch_pause":
            guard startedAtMs != nil else { return false }
            elapsedMs = elapsed(at: now)
            startedAtMs = nil
            startedBootSessionID = nil
            paused = true
        case "apple_stopwatch_lap":
            guard startedAtMs != nil, laps.count < 100 else { return false }
            let total = max(laps.last?["elapsedMs"] ?? 0, elapsed(at: now))
            laps.append(["elapsedMs": total, "lapMs": total - (laps.last?["elapsedMs"] ?? 0)])
        case "apple_stopwatch_reset":
            self = Stopwatch()
        default:
            return false
        }
        return true
    }
}
