import BackgroundTasks
import UIKit
import YonderBackgroundTasks

@objc(DeferredScene) final class DeferredScene: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?
  func scene(_ scene: UIScene, willConnectTo session: UISceneSession,
             options connectionOptions: UIScene.ConnectionOptions) {
    guard let scene = scene as? UIWindowScene else { return }
    let window = UIWindow(windowScene: scene)
    window.rootViewController = UIViewController()
    self.window = window
    window.makeKeyAndVisible()
  }
}

@main final class DeferredProbe: UIResponder, UIApplicationDelegate {
  private let work = DeferredProcessing.localAnalysis
  private var log = ""

  func application(_ application: UIApplication,
                   didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
    guard work.register(step: { false }), !work.register(step: { false }) else {
      report("FAIL registration")
      return true
    }
    report("registered, duplicate blocked")
    Task { await verify() }
    return true
  }

  private func report(_ message: String) {
    log += message + "\n"
    let url = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    try? Data(log.utf8).write(to: url.appendingPathComponent("result"), options: .atomic)
  }

  private func pending() async -> [BGTaskRequest] {
    await BGTaskScheduler.shared.pendingTaskRequests().filter { $0.identifier == "net.yonder.local-analysis" }
  }

  private func verify() async {
    let earliest = Date(timeIntervalSinceNow: 3600)
    do {
      guard try await work.request(.init(network: true, charging: true, earliest: earliest)),
            try await !work.request() else {
        work.cancel()
        return report("FAIL duplicate")
      }
      let queued = await pending()
      work.cancel()
      guard queued.count == 1, let request = queued.first as? BGProcessingTaskRequest,
            request.requiresNetworkConnectivity, request.requiresExternalPower,
            let date = request.earliestBeginDate, abs(date.timeIntervalSince(earliest)) < 2,
            await pending().isEmpty else { return report("FAIL conditions or cancellation") }
      report("PASS submitted and read one pending network + charging request, cancelled and read zero")
    } catch {
      work.cancel()
      let e = error as NSError
      let reason = "\(e.domain) \(e.code)"
      if e.domain == BGTaskScheduler.errorDomain,
         e.code == BGTaskScheduler.Error.Code.unavailable.rawValue, await pending().isEmpty {
        report("UNAVAILABLE \(reason), cancel called and zero pending, no scheduled task verified")
      } else { report("FAIL \(reason)") }
    }
  }
}
