import Foundation

public struct ProcessingConditions: Sendable {
  let network: Bool
  let charging: Bool
  let earliest: Date?

  public init(network: Bool = false, charging: Bool = false, earliest: Date? = nil) {
    self.network = network
    self.charging = charging
    self.earliest = earliest
  }
}

protocol ProcessingWake: AnyObject {
  var expirationHandler: (() -> Void)? { get set }
  func setTaskCompleted(success: Bool)
}

@MainActor protocol ProcessingScheduler {
  func register(_ launch: @escaping @MainActor (ProcessingWake) -> Void) -> Bool
  func pending() async -> Bool
  func submit(_ conditions: ProcessingConditions) async throws
  func cancel()
}

/// One wake per work type. The business queue owns account selection, authorization,
/// checkpointing and retries. A step must be short, recheck permission and call
/// Task.checkCancellation() before committing. Return true only if more work is ready.
@MainActor public final class DeferredProcessing {
  public enum RequestError: Error { case unregistered, busy }
  private let scheduler: ProcessingScheduler
  private var registered = false
  private var submitting = false
  private var generation = 0
  private var cancelled = false
  private var running: Task<Bool, Never>?
  private let handled = NSHashTable<AnyObject>.weakObjects()

  init(scheduler: ProcessingScheduler) { self.scheduler = scheduler }

  /// Call once during application launch, before didFinishLaunching returns.
  public func register(step: @escaping @Sendable () async throws -> Bool) -> Bool {
    guard !registered else { return false }
    registered = scheduler.register { [self] wake in
      guard !handled.contains(wake) else { return }
      handled.add(wake)
      guard running == nil, !cancelled else {
        wake.setTaskCompleted(success: false)
        return
      }
      let job = Task {
        do {
          repeat { try Task.checkCancellation() } while try await step()
          return true
        } catch { return false }
      }
      running = job
      wake.expirationHandler = { job.cancel() }
      Task {
        let success = await job.value
        running = nil
        wake.setTaskCompleted(success: success && !job.isCancelled)
      }
    }
    return registered
  }

  /// Explicit one-shot request (including retries). Never overwrite a pending wake.
  /// False means an existing request keeps its original conditions.
  public func request(_ conditions: ProcessingConditions = .init()) async throws -> Bool {
    guard registered else { throw RequestError.unregistered }
    guard !submitting else { throw RequestError.busy }
    try Task.checkCancellation()
    submitting = true
    defer { submitting = false }
    let token = generation
    let pending = await scheduler.pending()
    guard token == generation else { throw CancellationError() }
    try Task.checkCancellation()
    if pending {
      guard !cancelled else { throw RequestError.busy }
      return false
    }
    try await scheduler.submit(conditions)
    guard token == generation, !Task.isCancelled else {
      scheduler.cancel()
      throw CancellationError()
    }
    cancelled = false
    return true
  }

  /// Cancel the entire type only after removing its work from the business queue.
  public func cancel() {
    generation += 1
    cancelled = true
    running?.cancel()
    scheduler.cancel()
  }
}

#if os(iOS)
import BackgroundTasks

extension BGProcessingTask: ProcessingWake {}

extension DeferredProcessing {
  /// The host opts in with UIBackgroundModes processing and
  /// BGTaskSchedulerPermittedIdentifiers containing net.yonder.local-analysis.
  public static let localAnalysis = DeferredProcessing(scheduler: AnalysisScheduler())
}

private struct AnalysisScheduler: ProcessingScheduler {
  private let id = "net.yonder.local-analysis"

  func register(_ launch: @escaping @MainActor (ProcessingWake) -> Void) -> Bool {
    BGTaskScheduler.shared.register(forTaskWithIdentifier: id, using: .main) { task in
      guard let processing = task as? BGProcessingTask else {
        task.setTaskCompleted(success: false)
        return
      }
      launch(processing)
    }
  }

  func pending() async -> Bool {
    await BGTaskScheduler.shared.pendingTaskRequests().contains { $0.identifier == id }
  }

  nonisolated func submit(_ conditions: ProcessingConditions) async throws {
    let request = BGProcessingTaskRequest(identifier: id)
    request.requiresNetworkConnectivity = conditions.network
    request.requiresExternalPower = conditions.charging
    request.earliestBeginDate = conditions.earliest
    #if compiler(>=6.4)
    if #available(iOS 27, *) {
      try await BGTaskScheduler.shared.submitTaskRequest(request)
    } else {
      try BGTaskScheduler.shared.submit(request)
    }
    #else
    try BGTaskScheduler.shared.submit(request)
    #endif
  }

  func cancel() { BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: id) }
}
#endif
