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
  private var backgrounds = 0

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
    backgrounds += 1
    report("background \(backgrounds)")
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
  let origin = "https://yonderbot.net"
  let attachment = origin + "/v1/attachments"
  let meeting = "/v1/meetings/mtg_01ARZ3NDEKTSV4RRFFQ69G5FAV"
  let segment = origin + meeting + "/segments/1"
  let live = "https://yonder.zethai.cn" + meeting + "/live/segments/1234"
  let multipartType = "multipart/form-data; boundary=probe"
  func relay(_ url: String, _ type: String, _ count: Int = 1) -> TransferPlan.Relay {
    TransferPlan.Relay(url: url, headers: ["content-type": type, "authorization": "Bearer probe"], count: count)
  }
  precondition(TransferPlan.Relay(url: attachment, headers: [
    "authorization": "Bearer probe", "content-type": multipartType, "cookie": "forbidden"
  ], count: 1).request(size: 100) == nil)
  precondition(relay(attachment, "audio/wav").request(size: 100) == nil)
  precondition(relay(segment, multipartType).request(size: 100) == nil)
  precondition(relay(segment, "audio/wav").request(size: 4_194_304)?.httpMethod == "POST")
  precondition(relay(segment, "audio/wav").request(size: 4_194_305) == nil)
  for bad in [live + "5", segment + "?source=backup", segment + "#a", segment + "/", segment + "\n",
              segment.replacingOccurrences(of: "mtg_0", with: "mtg_I"),
              segment.replacingOccurrences(of: "/1", with: "/%31"),
              segment.replacingOccurrences(of: origin, with: origin + ".example"),
              segment.replacingOccurrences(of: origin, with: origin + ":443")] {
    precondition(relay(bad, "audio/wav").request(size: 100) == nil)
  }
  let photoPath = origin + meeting + "/live/photos/"
  let photo = photoPath + "img_1-x?elapsedMs=450"
  precondition(relay(photo, "image/jpeg").request(size: 8_388_608)?.httpMethod == "POST")
  precondition(relay(photo, "image/jpeg").request(size: 8_388_609) == nil)
  precondition(relay(photo, "audio/wav").request(size: 200) == nil)
  precondition(relay(segment, "image/jpeg").request(size: 200) == nil)
  precondition(relay(attachment, "image/jpeg").request(size: 200) == nil)
  for bad in [photo + "&source=x", photo + "&elapsedMs=1", photo + "#abc", photoPath + "key",
              photoPath + "key?elapsedMs=123456789", photoPath + "x%2Fx?elapsedMs=0",
              photoPath + "?elapsedMs=0", photoPath + String(repeating: "a", count: 129) + "?elapsedMs=0"] {
    precondition(relay(bad, "image/jpeg").request(size: 200) == nil)
  }
  #if os(iOS)
  let jpg = try! Data(contentsOf: Bundle.main.url(forResource: "meeting-check-photo", withExtension: "jpg")!)
  #else
  let jpg = try! Data(contentsOf: URL(fileURLWithPath: "../../../e2e/fixtures/meeting-check-photo.jpg"))
  #endif
  // 96 seconds of silent mono 16 kHz PCM, crossing the 2 MiB staging boundary.
  let wav = Data([82,73,70,70,36,224,46,0,87,65,86,69,102,109,116,32,16,0,0,0,1,0,1,0,128,62,0,0,0,125,0,0,2,0,16,0,100,97,116,97,0,224,46,0]) + Data(count: 3_072_000)
  report("PASS URL, size, content-type and header restrictions")
  #if !os(iOS)
  checkProgress()
  #endif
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
                            relayEndpoint: { URL(string: base + $0.path + ($0.query.map { "?" + $0 } ?? ""))! }) { active, percent, _ in
    if let percent { precondition(percent >= 0 && percent < 100) }
    #if os(iOS)
    activity.update(active, percent, true)
    #endif
    if active > 0 { report("run") }
  }
  for path in [live, photo, attachment, segment, "/direct", "/expired", "/cancel"] {
    let id = UUID().uuidString.lowercased()
    let audio = path == segment || path == live
    let parts = path == photo ? [1] : (audio || path == attachment ? [1, 2] : [3])
    let body = path == photo ? jpg : (audio ? wav : multipart)
    for number in parts {
      let data = number == 3 ? Data(repeating: 65, count: 1048576) :
        number == 1 ? body.prefix(2_097_152) : body.dropFirst(2_097_152)
      let result = await withCheckedContinuation { continuation in
        queue.stage(id: id, number: number, base64: data.base64EncodedString()) { continuation.resume(returning: $0) }
      }
      precondition(result == .ok)
    }
    let message: TransferPlan.Relay?
    if audio { message = relay(path, "audio/wav", 2) }
    else if path == photo { message = relay(path, "image/jpeg") }
    else if path == attachment { message = relay(path, multipartType, 2) }
    else { message = nil }
    let plan = TransferPlan(id: id, parts: message != nil ? [] : [.init(number: 3, url: path)],
                            chinese: false, relay: message)
    let status = await withCheckedContinuation { continuation in
      queue.run(plan) { continuation.resume(returning: $0) }
      if path == "/cancel" { queue.cancel(id: id) { _ in } }
    }
    report("\(path) \(status.status) \(status.code ?? 0)")
    let expected: TransferStatus = message != nil ? TransferStatus("ok", code: 201, body: "received") :
      path == "/expired" ? .expired : path == "/cancel" ? .cancelled : .ok
    precondition(status == expected)
    #if os(iOS)
    // Start the next foreground transfer only after the user has reopened the app.
    if path == live || path == attachment {
      while await MainActor.run(body: { UIApplication.shared.applicationState != .active }) {
        try? await Task.sleep(nanoseconds: 100_000_000)
      }
    }
    #endif
    precondition(!FileManager.default.fileExists(atPath: root.appendingPathComponent(id).path))
  }
  report("PASS")
}
