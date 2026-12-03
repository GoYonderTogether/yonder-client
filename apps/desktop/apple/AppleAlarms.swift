import AlarmKit
import Foundation
import SwiftUI

typealias PermissionReply = @convention(c) (UnsafeMutableRawPointer?, Int32) -> Void
typealias AlarmReply = @convention(c) (UnsafeMutableRawPointer?, Int32, UnsafePointer<UInt8>?, Int) -> Void
typealias AllowsWrite = @convention(c) (UnsafeMutableRawPointer?) -> Bool
private typealias ConfirmReply = @convention(c) (UnsafeMutableRawPointer?, Bool) -> Void

@_silgen_name("yonder_ios_alarm_confirm")
private func confirmAlarm(
    _ title: UnsafePointer<CChar>, _ message: UnsafePointer<CChar>, _ context: UnsafeMutableRawPointer,
    _ reply: ConfirmReply
)

private final class Confirmation {
    let continuation: CheckedContinuation<Bool, Never>
    init(_ continuation: CheckedContinuation<Bool, Never>) { self.continuation = continuation }
}

@MainActor
func confirm(title: String, message: String) async -> Bool {
    await withCheckedContinuation { continuation in
        let context = Unmanaged.passRetained(Confirmation(continuation)).toOpaque()
        title.withCString { heading in
            message.withCString { body in
                confirmAlarm(heading, body, context) { context, approved in
                    guard let context else { return }
                    Unmanaged<Confirmation>.fromOpaque(context).takeRetainedValue().continuation.resume(returning: approved)
                }
            }
        }
    }
}

@available(iOS 26.0, *)
struct YonderAlarmMetadata: AlarmMetadata {}

@available(iOS 26.0, *)
private func permission(_ state: AlarmManager.AuthorizationState) -> Int32 {
    switch state {
    case .notDetermined: 0
    case .authorized: 1
    case .denied: 3
    @unknown default: 6
    }
}

@_cdecl("yonder_apple_alarms_status")
func yonderAlarmStatus() -> Int32 {
    if #available(iOS 26.0, *) {
        return permission(AlarmManager.shared.authorizationState)
    }
    return 5
}

@_cdecl("yonder_apple_alarms_request")
func yonderAlarmRequest(_ context: UnsafeMutableRawPointer?, _ reply: PermissionReply) {
    guard #available(iOS 26.0, *) else { reply(context, 5); return }
    Task { @MainActor in
        do {
            reply(context, permission(try await AlarmManager.shared.requestAuthorization()))
        } catch {
            reply(context, 6)
        }
    }
}

func result(_ value: Any, context: UnsafeMutableRawPointer?, reply: AlarmReply) {
    guard let bytes = try? JSONSerialization.data(withJSONObject: value) else {
        reply(context, 4, nil, 0)
        return
    }
    bytes.withUnsafeBytes { buffer in
        reply(context, 0, buffer.bindMemory(to: UInt8.self).baseAddress, buffer.count)
    }
}

@MainActor private var pendingAlarmIDs = Set<String>()

private func scopeKey(_ account: String) -> String {
    "yonder.alarmKit.\(account)"
}

@available(iOS 26.0, *)
private func alarmRecord(_ alarm: Alarm, title: String) -> [String: Any]? {
    guard case .fixed(let date) = alarm.schedule else { return nil }
    return [
        "id": alarm.id.uuidString.lowercased(),
        "title": title,
        "atMs": Int64((date.timeIntervalSince1970 * 1000).rounded()),
        "state": String(describing: alarm.state),
    ]
}

@_cdecl("yonder_apple_alarms_list")
func yonderAlarmList(
    _ account: UnsafePointer<CChar>, _ context: UnsafeMutableRawPointer?, _ reply: AlarmReply
) {
    guard #available(iOS 26.0, *) else { reply(context, 5, nil, 0); return }
    let key = scopeKey(String(cString: account))
    Task { @MainActor in
        let manager = AlarmManager.shared
        guard manager.authorizationState == .authorized else { reply(context, 1, nil, 0); return }
        do {
            let titles = UserDefaults.standard.dictionary(forKey: key) as? [String: String] ?? [:]
            let all = try manager.alarms
            let record = all.compactMap { alarm -> [String: Any]? in
                guard let title = titles[alarm.id.uuidString.lowercased()] else { return nil }
                return alarmRecord(alarm, title: title)
            }.sorted { ($0["atMs"] as? Int64 ?? 0) < ($1["atMs"] as? Int64 ?? 0) }
            result(["alarms": Array(record.prefix(40)), "more": record.count > 40], context: context, reply: reply)
        } catch {
            reply(context, 4, nil, 0)
        }
    }
}

@available(iOS 26.0, *)
func alarmPresentation(title: String, chinese: Bool) -> AlarmPresentation {
    let resource = LocalizedStringResource(stringLiteral: title)
    if #available(iOS 26.1, *) {
        return AlarmPresentation(alert: .init(title: resource))
    }
    let stop = AlarmButton(text: chinese ? "停止" : "Stop", textColor: .white, systemImageName: "stop.circle")
    return AlarmPresentation(alert: .init(title: resource, stopButton: stop))
}

@_cdecl("yonder_apple_alarms_write")
func yonderAlarmWrite(
    _ operation: UnsafePointer<CChar>, _ raw: UnsafePointer<CChar>, _ context: UnsafeMutableRawPointer?,
    _ allowed: AllowsWrite, _ reply: AlarmReply
) {
    guard #available(iOS 26.0, *) else { reply(context, 5, nil, 0); return }
    let name = String(cString: operation)
    let data = Data(String(cString: raw).utf8)
    guard let args = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
          let owner = args["_alarmAccount"] as? String, !owner.isEmpty else {
        reply(context, 4, nil, 0)
        return
    }
    Task { @MainActor in
        let manager = AlarmManager.shared
        // The stopwatch persists its own state and does not call AlarmKit. Rust still requires the Yonder grant.
        guard name.hasPrefix("apple_stopwatch_") || manager.authorizationState == .authorized else {
            reply(context, 1, nil, 0); return
        }
        guard allowed(context) else { reply(context, 9, nil, 0); return }
        let key = scopeKey(owner)
        let chinese = Locale.preferredLanguages.first?.hasPrefix("zh") == true
        do {
            switch name {
            case "apple_alarms_create":
                guard let title = args["title"] as? String, let atMs = args["atMs"] as? Int64 else {
                    reply(context, 4, nil, 0); return
                }
                let date = Date(timeIntervalSince1970: Double(atMs) / 1000)
                guard date.timeIntervalSinceNow > 0,
                      date.timeIntervalSinceNow <= 30 * 24 * 60 * 60 else {
                    reply(context, 4, nil, 0); return
                }
                let preview = "\(title)\n\(date.formatted(date: .abbreviated, time: .shortened))"
                guard await confirm(title: chinese ? "设置 Yonder 闹钟" : "Schedule Yonder alarm", message: preview),
                      allowed(context) else { reply(context, 9, nil, 0); return }
                guard date.timeIntervalSinceNow > 0 else { reply(context, 4, nil, 0); return }
                let id = UUID()
                let idKey = id.uuidString.lowercased()
                let attributes = AlarmAttributes(
                    presentation: alarmPresentation(title: title, chinese: chinese),
                    metadata: YonderAlarmMetadata(), tintColor: .blue
                )
                var titles = UserDefaults.standard.dictionary(forKey: key) as? [String: String] ?? [:]
                let active = Set(try manager.alarms.map { $0.id.uuidString.lowercased() })
                titles = titles.filter { active.contains($0.key) || pendingAlarmIDs.contains($0.key) }
                pendingAlarmIDs.insert(idKey)
                defer { pendingAlarmIDs.remove(idKey) }
                titles[idKey] = title
                UserDefaults.standard.set(titles, forKey: key)
                do {
                    let alarm = try await manager.schedule(id: id, configuration: .alarm(schedule: .fixed(date), attributes: attributes))
                    guard let record = alarmRecord(alarm, title: title) else {
                        reply(context, 4, nil, 0); return
                    }
                    result(record, context: context, reply: reply)
                } catch {
                    var current = UserDefaults.standard.dictionary(forKey: key) as? [String: String] ?? [:]
                    current.removeValue(forKey: idKey)
                    UserDefaults.standard.set(current, forKey: key)
                    throw error
                }
            case "apple_alarms_cancel":
                guard let rawId = args["id"] as? String, let id = UUID(uuidString: rawId),
                      let title = (UserDefaults.standard.dictionary(forKey: key)?[id.uuidString.lowercased()] as? String),
                      let alarm = try manager.alarms.first(where: { $0.id == id }),
                      case .fixed(let date) = alarm.schedule else { reply(context, 3, nil, 0); return }
                let preview = "\(title)\n\(date.formatted(date: .abbreviated, time: .shortened))"
                guard await confirm(title: chinese ? "取消 Yonder 闹钟" : "Cancel Yonder alarm", message: preview),
                      allowed(context) else { reply(context, 9, nil, 0); return }
                try manager.cancel(id: id)
                var titles = UserDefaults.standard.dictionary(forKey: key) as? [String: String] ?? [:]
                titles.removeValue(forKey: id.uuidString.lowercased())
                UserDefaults.standard.set(titles, forKey: key)
                result(["id": id.uuidString.lowercased(), "cancelled": true], context: context, reply: reply)
            default:
                try await writeClock(name, args: args, owner: owner, manager: manager, chinese: chinese,
                                     context: context, allowed: allowed, reply: reply)
            }
        } catch {
            reply(context, 4, nil, 0)
        }
    }
}
