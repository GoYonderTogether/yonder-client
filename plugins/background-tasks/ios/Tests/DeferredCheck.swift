import Foundation

private final class Wake: ProcessingWake {
  var expirationHandler: (() -> Void)?
  private var result: Bool?
  func setTaskCompleted(success: Bool) {
    precondition(result == nil)
    result = success
  }
  @MainActor func expect(_ success: Bool) async {
    while result == nil { await Task.yield() }
    precondition(result == success)
  }
}

@MainActor private final class Scheduler: ProcessingScheduler {
  var launch: (@MainActor (ProcessingWake) -> Void)!
  var requests = [ProcessingConditions]()
  var queued = false
  var pauseSubmit = false
  var resume: CheckedContinuation<Void, Never>?
  func register(_ launch: @escaping @MainActor (ProcessingWake) -> Void) -> Bool {
    precondition(self.launch == nil)
    self.launch = launch
    return true
  }
  func pending() async -> Bool { queued }
  func submit(_ conditions: ProcessingConditions) async throws {
    if pauseSubmit { await withCheckedContinuation { resume = $0 } }
    requests.append(conditions)
    queued = true
  }
  func cancel() { queued = false }
  func fire() -> Wake {
    queued = false
    let wake = Wake()
    launch(wake)
    return wake
  }
}

// Every chunk reloads its durable checkpoint, including after a failed wake.
@MainActor private final class Analysis {
  let file: URL
  let checkpoint: URL
  var authorized = true
  var pause = true
  var resume: CheckedContinuation<Void, Never>?
  init(_ directory: URL) throws {
    file = directory.appendingPathComponent("sample")
    checkpoint = directory.appendingPathComponent("checkpoint")
    try Data("one\n \ntwo\nthree\n\nfour".utf8).write(to: file)
    try Data([0, 0]).write(to: checkpoint)
  }
  func expect(_ index: UInt8, _ count: UInt8) throws {
    let saved = try Data(contentsOf: checkpoint)
    precondition(saved == Data([index, count]))
  }
  func step() async throws -> Bool {
    guard authorized else { throw CocoaError(.fileReadNoPermission) }
    var state = try Data(contentsOf: checkpoint)
    let index = Int(state[0])
    if index == 6 { return false }
    let lines = try String(contentsOf: file, encoding: .utf8).components(separatedBy: "\n")
    for line in lines[index..<(index + 2)] where !line.trimmingCharacters(in: .whitespaces).isEmpty {
      state[1] += 1
    }
    if pause && index == 2 {
      await withCheckedContinuation { resume = $0 }
      resume = nil
    }
    guard authorized else { throw CocoaError(.fileReadNoPermission) }
    try Task.checkCancellation()
    state[0] += 2
    try state.write(to: checkpoint, options: .atomic)
    return state[0] < 6
  }
}

@main struct DeferredCheck {
  @MainActor static func main() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false)
    defer { try? FileManager.default.removeItem(at: root) }
    let analysis = try Analysis(root)
    let scheduler = Scheduler()
    let work = DeferredProcessing(scheduler: scheduler)
    do { _ = try await work.request(); fatalError() } catch DeferredProcessing.RequestError.unregistered {}
    precondition(work.register { try await analysis.step() })
    precondition(!work.register { fatalError() })
    let created = try await work.request(.init(network: true, charging: true))
    let duplicate = try await work.request()
    precondition(created && !duplicate && scheduler.requests.count == 1)
    precondition(scheduler.requests[0].network && scheduler.requests[0].charging)
    for reason in ["expired", "cancelled", "revoked"] {
      let wake = scheduler.fire()
      while analysis.resume == nil { await Task.yield() }
      scheduler.launch(wake)
      await scheduler.fire().expect(false)
      switch reason {
      case "expired": wake.expirationHandler?(); wake.expirationHandler?()
      case "cancelled": work.cancel()
      default: analysis.authorized = false
      }
      analysis.resume!.resume()
      await wake.expect(false)
      scheduler.launch(wake)
      try analysis.expect(2, 1)
      precondition(!scheduler.queued)
      print("\(reason) stopped at line 2, checkpoint count 1, no automatic retry")
      analysis.authorized = true
      let retry = try await work.request()
      precondition(retry)
      wake.expirationHandler?()
      precondition(scheduler.queued)
    }
    analysis.pause = false
    await scheduler.fire().expect(true)
    try analysis.expect(6, 4)
    await scheduler.fire().expect(true)
    try analysis.expect(6, 4)
    precondition(!scheduler.queued && scheduler.requests.count == 4)
    print("recovered 4 nonblank lines, no repeated work on empty or duplicate wakes")
    try Data([0, 0]).write(to: analysis.checkpoint)
    try FileManager.default.removeItem(at: analysis.file)
    await scheduler.fire().expect(false)
    try analysis.expect(0, 0)
    precondition(!scheduler.queued)
    scheduler.pauseSubmit = true
    let stale = Task { try await work.request() }
    while scheduler.resume == nil { await Task.yield() }
    work.cancel()
    do { _ = try await work.request(); fatalError() } catch DeferredProcessing.RequestError.busy {}
    scheduler.resume!.resume()
    do { _ = try await stale.value; fatalError() } catch is CancellationError {}
    precondition(!scheduler.queued)
    await scheduler.fire().expect(false)
    scheduler.pauseSubmit = false
    let fresh = try await work.request()
    precondition(fresh && scheduler.queued)
    work.cancel()
    precondition(!scheduler.queued)
    print("PASS missing input, late submit, new request, pending cancellation")
  }
}
