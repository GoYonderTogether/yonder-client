import Foundation

func checkProgress() {
  let queue = DispatchQueue(label: "test.transfer-progress")
  let signal = DispatchSemaphore(value: 0)
  var seen: [(Int, Int?)] = []
  let progress = TransferProgress(queue: queue, delay: 0.02) { count, percent, _ in
    seen.append((count, percent))
    signal.signal()
  }
  queue.sync {
    progress.update(count: 1, percent: 55, chinese: true)
    progress.update(count: 0, percent: 0, chinese: true)
  }
  precondition(signal.wait(timeout: .now() + 0.1) == .timedOut)
  queue.sync {
    progress.update(count: 1, percent: 45, chinese: true)
    progress.update(count: 1, percent: 72, chinese: true)
  }
  precondition(signal.wait(timeout: .now() + 2) == .success)
  queue.sync {
    progress.update(count: 1, percent: 40, chinese: true)
    progress.update(count: 2, percent: 20, chinese: true)
    progress.update(count: 1, percent: 5, chinese: true)
    progress.update(count: 0, percent: 0, chinese: true)
    precondition(seen.map { $0.0 } == [1, 1, 2, 1, 0])
    precondition(seen.map { $0.1 } == [72, 72, nil, nil, nil])
  }
  let early = DispatchSemaphore(value: 0)
  let leaving = TransferProgress(queue: queue) { count, percent, _ in
    precondition(count == 1 && percent == 7)
    early.signal()
  }
  queue.sync {
    leaving.update(count: 1, percent: 7, chinese: true)
    leaving.showPending()
    leaving.showPending()
  }
  precondition(early.wait(timeout: .now()) == .success)
  precondition(early.wait(timeout: .now()) == .timedOut)
  print("PASS resigning active flushes the pending display once")
  print("PASS no late short task, monotonic progress, overlap stays count-only until idle")
}
