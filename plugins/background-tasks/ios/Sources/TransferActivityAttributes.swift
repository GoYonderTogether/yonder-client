import ActivityKit

// No account, attachment or conversation metadata on the lock screen.
@available(iOS 16.2, *)
struct TransferActivityAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    let count: Int
    let percent: Int?
    let chinese: Bool
  }
}
