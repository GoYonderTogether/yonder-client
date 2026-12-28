#!/bin/bash
# Check against the real SDK, then run the same sources with local, in-memory system doubles.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp="$(mktemp -d)"
trap 'rm "$tmp"/* && rmdir "$tmp"' EXIT
sources=(../../ios-activity/Sources/LiveActivityPublisher.swift Sources/{RecordingActivityAttributes,RecordingActivity}.swift)
xcrun --sdk iphoneos swiftc -sdk "$(xcrun --sdk iphoneos --show-sdk-path)" -target arm64-apple-ios13.0 \
  -swift-version 5 -warnings-as-errors -typecheck "${sources[@]}"

cat > "$tmp/UIKit.swift" <<'SWIFT'
public enum UIBackgroundTaskIdentifier { case invalid, granted }
@MainActor public final class UIApplication {
  public enum State { case active, inactive, background }
  public static let shared = UIApplication()
  public var applicationState = State.active
  public var grant = true
  public var begins = 0, ends = 0
  public var expire: (() -> Void)?
  public func beginBackgroundTask(withName: String, expirationHandler: @escaping () -> Void) -> UIBackgroundTaskIdentifier {
    begins += 1
    expire = expirationHandler
    return grant ? .granted : .invalid
  }
  public func endBackgroundTask(_ id: UIBackgroundTaskIdentifier) {
    precondition(id == .granted)
    ends += 1
  }
}
SWIFT

cat > "$tmp/ActivityKit.swift" <<'SWIFT'
import Foundation
public protocol ActivityAttributes { associatedtype ContentState }
public struct ActivityContent<S> {
  public let state: S, staleDate: Date?
  public init(state: S, staleDate: Date?) { self.state = state; self.staleDate = staleDate }
}
public struct ActivityAuthorizationInfo {
  public init() {}
  public static var enabled = true, reject = false
  public var areActivitiesEnabled: Bool { Self.enabled }
}
public enum Policy { case immediate }
private var all = [AnyObject]()
public final class Activity<A: ActivityAttributes> {
  public static var activities: [Activity] { all.compactMap { $0 as? Activity } }
  public let attributes: A
  public private(set) var history: [ActivityContent<A.ContentState>]
  init(_ attributes: A, _ content: ActivityContent<A.ContentState>) {
    self.attributes = attributes
    history = [content]
  }
  public static func request(attributes: A, content: ActivityContent<A.ContentState>, pushType: Int?) throws -> Activity {
    if ActivityAuthorizationInfo.reject { throw CancellationError() }
    let item = Activity(attributes, content)
    all.append(item)
    return item
  }
  public func update(_ content: ActivityContent<A.ContentState>) async {
    await Task.yield()
    precondition(Self.activities.contains { $0 === self })
    history.append(content)
  }
  public func end(_ content: ActivityContent<A.ContentState>?, dismissalPolicy: Policy) async {
    all.removeAll { $0 === self }
  }
}
SWIFT

for module in UIKit ActivityKit; do
  swiftc -emit-library -emit-module -module-name "$module" "$tmp/$module.swift" -o "$tmp/lib$module.dylib"
done
swiftc -I "$tmp" -L "$tmp" -lUIKit -lActivityKit "${sources[@]}" Tests/LiveActivityCheck.swift -o "$tmp/check"
"$tmp/check"
