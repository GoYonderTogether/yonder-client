import AlarmKit
import Foundation
import SwiftUI

private func read<T: Decodable>(_ key: String, default fallback: T) -> T {
    guard let data = UserDefaults.standard.data(forKey: key) else { return fallback }
    return (try? JSONDecoder().decode(T.self, from: data)) ?? fallback
}

private func save<T: Encodable>(_ value: T, key: String) throws {
    UserDefaults.standard.set(try JSONEncoder().encode(value), forKey: key)
}

@MainActor private var pendingTimerIDs = Set<String>()

private func timerKey(_ account: String) -> String { "yonder.clock.timers.\(account)" }
private func stopwatchKey(_ account: String) -> String { "yonder.clock.stopwatch.\(account)" }

@available(iOS 26.0, *)
@MainActor private func listTimers(_ manager: AlarmManager, key: String) throws -> [[String: Any]] {
    let active = Dictionary(uniqueKeysWithValues: try manager.alarms.map { ($0.id, $0.state) })
    let saved = read(key, default: [String: ClockTimer]())
    let current = saved.filter { id, timer in
        timer.alarmID.map { active[$0] != nil || pendingTimerIDs.contains(id) } ?? true
    }
    if current.count != saved.count { try save(current, key: key) }
    return current.sorted {
        let left = $0.value.endsAtMs ?? Int64.max
        let right = $1.value.endsAtMs ?? Int64.max
        return left == right ? $0.key < $1.key : left < right
    }.compactMap { id, timer in
        if pendingTimerIDs.contains(id) { return nil }
        return timer.snapshot(id: id, alerting: timer.alarmID.flatMap { active[$0] } == .alerting)
    }
}

@_cdecl("yonder_apple_clock_read")
func yonderClockRead(
    _ operation: UnsafePointer<CChar>, _ account: UnsafePointer<CChar>,
    _ context: UnsafeMutableRawPointer?, _ reply: AlarmReply
) {
    guard #available(iOS 26.0, *) else { reply(context, 5, nil, 0); return }
    let name = String(cString: operation)
    let owner = String(cString: account)
    Task { @MainActor in
        let manager = AlarmManager.shared
        guard name == "apple_stopwatch_read" || manager.authorizationState == .authorized else {
            reply(context, 1, nil, 0); return
        }
        do {
            switch name {
            case "apple_timers_list":
                let timers = try listTimers(manager, key: timerKey(owner))
                result(["kind": name, "timers": Array(timers.prefix(40)), "more": timers.count > 40],
                       context: context, reply: reply)
            case "apple_stopwatch_read":
                let key = stopwatchKey(owner)
                let now = StopwatchClock.nowMs()
                var stopwatch = read(key, default: Stopwatch())
                if stopwatch.recoverAfterBoot(at: now) { try save(stopwatch, key: key) }
                result(stopwatch.snapshot(name, now: now), context: context, reply: reply)
            default:
                reply(context, 4, nil, 0)
            }
        } catch {
            reply(context, 4, nil, 0)
        }
    }
}

@available(iOS 26.0, *)
@MainActor private func scheduleTimer(
    _ previous: ClockTimer, id: String, key: String, manager: AlarmManager, chinese: Bool
) async throws -> [String: Any] {
    let endsAt = epochMs() + previous.remainingMs
    let alarmID = UUID()
    var timer = previous
    timer.alarmID = alarmID
    timer.endsAtMs = endsAt
    var timers = read(key, default: [String: ClockTimer]())
    let old = timers.updateValue(timer, forKey: id)
    pendingTimerIDs.insert(id)
    defer { pendingTimerIDs.remove(id) }
    try save(timers, key: key)
    let attributes = AlarmAttributes(presentation: alarmPresentation(title: timer.title, chinese: chinese),
                                     metadata: YonderAlarmMetadata(), tintColor: .blue)
    // The deadline uses the system's alert-only configuration. A custom Lock Screen countdown needs a widget.
    do {
        let date = Date(timeIntervalSince1970: Double(endsAt) / 1000)
        let alarm = try await manager.schedule(id: alarmID, configuration: .alarm(schedule: .fixed(date), attributes: attributes))
        return timer.snapshot(id: id, alerting: alarm.state == .alerting)
    } catch {
        var current = read(key, default: [String: ClockTimer]())
        current[id] = old
        try save(current, key: key)
        throw error
    }
}

@available(iOS 26.0, *)
@MainActor func writeClock(
    _ name: String, args: [String: Any], owner: String, manager: AlarmManager, chinese: Bool,
    context: UnsafeMutableRawPointer?, allowed: AllowsWrite, reply: AlarmReply
) async throws {
    func approved(_ title: String, _ preview: String) async -> Bool {
        guard await confirm(title: title, message: preview), allowed(context) else {
            reply(context, 9, nil, 0)
            return false
        }
        guard name.hasPrefix("apple_stopwatch_") || manager.authorizationState == .authorized else {
            reply(context, 1, nil, 0)
            return false
        }
        return true
    }

    let headings: [String: (String, String)] = [
        "apple_timers_create": ("开始 Yonder 倒计时", "Start Yonder timer"),
        "apple_timers_pause": ("暂停 Yonder 倒计时", "Pause Yonder timer"),
        "apple_timers_resume": ("继续 Yonder 倒计时", "Resume Yonder timer"),
        "apple_timers_cancel": ("取消 Yonder 倒计时", "Cancel Yonder timer"),
        "apple_stopwatch_start": ("开始 Yonder 秒表", "Start Yonder stopwatch"),
        "apple_stopwatch_pause": ("暂停 Yonder 秒表", "Pause Yonder stopwatch"),
        "apple_stopwatch_resume": ("继续 Yonder 秒表", "Resume Yonder stopwatch"),
        "apple_stopwatch_lap": ("记录 Yonder 秒表计圈", "Record Yonder stopwatch lap"),
        "apple_stopwatch_reset": ("复位 Yonder 秒表", "Reset Yonder stopwatch"),
    ]
    guard let labels = headings[name] else { reply(context, 4, nil, 0); return }
    let heading = chinese ? labels.0 : labels.1
    if name.hasPrefix("apple_stopwatch_") {
        let key = stopwatchKey(owner)
        guard await approved(heading, chinese ? "这台设备上的秒表" : "Stopwatch on this device") else { return }
        var stopwatch = read(key, default: Stopwatch())
        let now = StopwatchClock.nowMs()
        let recovered = stopwatch.recoverAfterBoot(at: now)
        guard stopwatch.apply(name, at: now) else {
            if recovered { try save(stopwatch, key: key) }
            reply(context, 8, nil, 0)
            return
        }
        try save(stopwatch, key: key)
        result(stopwatch.snapshot(name, now: now), context: context, reply: reply)
        return
    }

    let key = timerKey(owner)
    let id: String
    let payload: [String: Any]
    if name == "apple_timers_create" {
        guard let title = args["title"] as? String, let duration = args["durationSeconds"] as? Int,
              (1...86_400).contains(duration) else { reply(context, 4, nil, 0); return }
        let preview = chinese ? "\(title)\n\(duration) 秒" : "\(title)\n\(duration) seconds"
        guard await approved(heading, preview) else { return }
        id = UUID().uuidString.lowercased()
        let timer = ClockTimer(title: title, durationSeconds: duration, remainingMs: Int64(duration) * 1000)
        payload = try await scheduleTimer(timer, id: id, key: key, manager: manager, chinese: chinese)
    } else {
        guard let rawID = args["id"] as? String, let uuid = UUID(uuidString: rawID) else {
            reply(context, 4, nil, 0); return
        }
        id = uuid.uuidString.lowercased()
        guard let selected = read(key, default: [String: ClockTimer]())[id] else { reply(context, 3, nil, 0); return }
        guard await approved(heading, selected.title) else { return }
        var timers = read(key, default: [String: ClockTimer]())
        guard var timer = timers[id], !pendingTimerIDs.contains(id) else { reply(context, 8, nil, 0); return }
        switch name {
        case "apple_timers_pause":
            guard let alarmID = timer.alarmID, let endsAt = timer.endsAtMs,
                  try manager.alarms.contains(where: { $0.id == alarmID && $0.state == .scheduled }) else {
                reply(context, 8, nil, 0); return
            }
            let remaining = min(timer.remainingMs, endsAt - epochMs())
            guard remaining > 0 else { reply(context, 8, nil, 0); return }
            try manager.cancel(id: alarmID)
            timer.remainingMs = remaining
            timer.alarmID = nil
            timer.endsAtMs = nil
            timers[id] = timer
            try save(timers, key: key)
            payload = timer.snapshot(id: id)
        case "apple_timers_resume":
            guard timer.alarmID == nil, timer.remainingMs > 0 else { reply(context, 8, nil, 0); return }
            payload = try await scheduleTimer(timer, id: id, key: key, manager: manager, chinese: chinese)
        case "apple_timers_cancel":
            if let alarmID = timer.alarmID, try manager.alarms.contains(where: { $0.id == alarmID }) {
                try manager.cancel(id: alarmID)
            }
            timers.removeValue(forKey: id)
            try save(timers, key: key)
            payload = ["id": id, "cancelled": true]
        default:
            reply(context, 4, nil, 0); return
        }
    }
    var response = payload
    response["kind"] = name
    result(response, context: context, reply: reply)
}
