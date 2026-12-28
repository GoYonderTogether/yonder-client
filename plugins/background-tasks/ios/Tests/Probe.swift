import Foundation
#if os(iOS)
import UIKit
import ActivityKit
private let activity = TransferActivity()
@main final class Probe: UIResponder, UIApplicationDelegate {}

@objc(ProbeScene)
final class ProbeScene: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?
  private var started = false

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
    guard let scene = scene as? UIWindowScene else { return }
    let window = UIWindow(windowScene: scene)
    window.rootViewController = UIViewController()
    self.window = window
    window.makeKeyAndVisible()
    report("scene")
  }

  func sceneDidBecomeActive(_ scene: UIScene) {
    guard !started else { return }
    started = true
    Task {
      try? await Task.sleep(nanoseconds: 1_000_000_000)
      await runProbe()
    }
  }

  func sceneDidEnterBackground(_ scene: UIScene) {
    report("background")
  }
}
private let logLock = NSLock()
#else
@main struct Probe {
  static func main() async { await runProbe() }
}
#endif

private func report(_ line: String) {
  #if os(iOS)
  logLock.lock()
  defer { logLock.unlock() }
  let file = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("result")
  let text = (try? String(contentsOf: file, encoding: .utf8)) ?? ""
  try! (text + line + "\n").write(to: file, atomically: true, encoding: .utf8)
  #else
  print(line)
  #endif
}

private func runProbe() async {
  let base = "http://127.0.0.1:\(CommandLine.arguments[1])"
  precondition(TransferQueue.oss(base) == nil)
  precondition(TransferQueue.oss("https://host.oss-cn-example.aliyuncs.com/path") != nil)
  precondition(TransferQueue.oss("https://evil.example/path") == nil)
  precondition(TransferQueue.oss("https://host.oss-cn-example.aliyuncs.com:443/path") == nil)
  precondition(TransferQueue.oss("https://media.yonder.zethai.cn/part#fragment") == nil)
  precondition(TransferPlan.Relay.endpoint(base) == nil)
  let forbidden = TransferPlan.Relay(url: "/relay", headers: [
    "authorization": "Bearer probe", "content-type": "multipart/form-data; boundary=probe", "cookie": "forbidden"
  ], count: 1)
  precondition(forbidden.request(to: URL(string: base)!) == nil)
  let prefix = "--probe\r\nContent-Disposition: form-data; name=\"file\"; filename=\"notes.txt\"\r\n"
    + "Content-Type: text/plain\r\n\r\n"
  let multipart = Data(prefix.utf8) + Data(repeating: 65, count: 2_097_152) + Data("\r\n--probe--\r\n".utf8)
  #if os(iOS)
  let configuration = URLSessionConfiguration.background(withIdentifier: "net.yonder.test.probe")
  configuration.sessionSendsLaunchEvents = false
  configuration.isDiscretionary = false
  #else
  let configuration = URLSessionConfiguration.ephemeral
  #endif
  let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  defer { try? FileManager.default.removeItem(at: root) }
  let loopback: (String) -> URL? = { URL(string: base + $0) }
  let queue = TransferQueue(root: root, configuration: configuration, destination: loopback,
                            relayEndpoint: loopback) { active, percent, _ in
    precondition(percent >= 0 && percent < 100)
    #if os(iOS)
    activity.update(active, percent, true)
    #endif
    if active > 0 { report("run") }
  }
  for path in ["/relay", "/direct", "/expired", "/cancel"] {
    let id = UUID().uuidString.lowercased()
    let parts = path == "/relay" ? [1, 2] : [3]
    for number in parts {
      let data = number == 3 ? Data(repeating: 65, count: 1048576) :
        number == 1 ? multipart.prefix(2_097_152) : multipart.dropFirst(2_097_152)
      let result = await withCheckedContinuation { continuation in
        queue.stage(id: id, number: number, base64: data.base64EncodedString()) { continuation.resume(returning: $0) }
      }
      precondition(result == .ok)
    }
    let relay = TransferPlan.Relay(url: path, headers: [
      "content-type": "multipart/form-data; boundary=probe", "authorization": "Bearer probe"
    ], count: 2)
    let plan = TransferPlan(id: id, parts: path == "/relay" ? [] : [.init(number: 3, url: path)],
                            chinese: false, relay: path == "/relay" ? relay : nil)
    let status = await withCheckedContinuation { continuation in
      queue.run(plan) { continuation.resume(returning: $0) }
      if path == "/cancel" { queue.cancel(id: id) { _ in } }
    }
    report("\(path) \(status.status) \(status.code ?? 0)")
    let expected: TransferStatus = path == "/relay" ? TransferStatus("ok", code: 201, body: "received") :
      path == "/expired" ? .expired : path == "/cancel" ? .cancelled : .ok
    precondition(status == expected)
    precondition(!FileManager.default.fileExists(atPath: root.appendingPathComponent(id).path))
  }
  report("PASS")
}
