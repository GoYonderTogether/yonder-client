import Foundation
#if os(iOS)
import UIKit
#endif

// All mutation, including file access and delegate callbacks, runs on the same serial queue.
// The server owns the durable multipart receipt. A restarted caller requests only missing parts.
final class TransferQueue: NSObject, URLSessionDataDelegate, @unchecked Sendable {
  typealias Reply = (TransferStatus) -> Void
  typealias Progress = (_ active: Int, _ percent: Int?, _ chinese: Bool) -> Void
  private struct Batch {
    let reply: Reply
    let chinese: Bool
    let size: Int
    var tasks: [Int: URLSessionUploadTask] = [:]
    var received = 0
    var recording = false
    var response: Data?
  }
  private let queue = DispatchQueue(label: "net.yonder.transfer")
  private let root: URL
  private let destination: (String) -> URL?
  private let relayEndpoint: (URL) -> URL
  private let progress: TransferProgress
  private var batches: [String: Batch] = [:]
  private var staged: [String: [Int: Int]] = [:]
  private var session: URLSession!
  private var lastUpdate = Date.distantPast
  #if os(iOS)
  private var resignObserver: NSObjectProtocol?
  #endif

  static func oss(_ raw: String) -> URL? {
    guard let url = URL(string: raw), url.scheme == "https", url.port == nil,
          url.user == nil, url.password == nil, url.fragment == nil,
          let host = url.host?.lowercased(),
          host == "media.yonder.zethai.cn" || host.range(of: #"^[a-z0-9-]+\.oss(-[a-z0-9-]+)?\.aliyuncs\.com$"#, options: .regularExpression) != nil
    else { return nil }
    return url
  }

  init(root: URL, configuration: URLSessionConfiguration, destination: @escaping (String) -> URL? = oss,
       relayEndpoint: @escaping (URL) -> URL = { $0 }, progress: @escaping Progress) {
    self.root = root
    self.destination = destination
    self.relayEndpoint = relayEndpoint
    self.progress = TransferProgress(queue: queue, publish: progress)
    super.init()
    #if os(iOS)
    // The publisher can request a new activity while inactive, but not once in background.
    resignObserver = NotificationCenter.default.addObserver(
      forName: UIApplication.willResignActiveNotification, object: nil, queue: nil
    ) { [weak self] _ in
      self?.queue.async { [weak self] in self?.progress.showPending() }
    }
    #endif
    let callbacks = OperationQueue()
    callbacks.maxConcurrentOperationCount = 1
    callbacks.underlyingQueue = queue
    configuration.httpShouldSetCookies = false
    configuration.httpCookieStorage = nil
    configuration.urlCredentialStorage = nil
    configuration.urlCache = nil
    configuration.httpMaximumConnectionsPerHost = 3
    configuration.timeoutIntervalForResource = 20 * 60
    session = URLSession(configuration: configuration, delegate: self, delegateQueue: callbacks)
    // Never attach a previous login's background callbacks to a new user or a reused task ID.
    session.getAllTasks { [weak self] tasks in
      guard let self = self else { return }
      self.queue.async {
        for task in tasks where self.batches[task.taskDescription ?? ""]?.tasks[task.taskIdentifier] == nil {
          task.cancel()
        }
      }
    }
    queue.async {
      try? FileManager.default.removeItem(at: root)
      progress(0, 0, false)
    }
  }

  #if os(iOS)
  deinit {
    if let observer = resignObserver { NotificationCenter.default.removeObserver(observer) }
  }
  #endif

  private func valid(_ id: String) -> Bool {
    UUID(uuidString: id)?.uuidString.lowercased() == id
  }

  func stage(id: String, number: Int, base64: String, reply: @escaping Reply) {
    queue.async {
      guard self.valid(id), self.batches[id] == nil, (1...512).contains(number),
            base64.utf8.count <= 2_796_204, let bytes = Data(base64Encoded: base64),
            (1...2_097_152).contains(bytes.count) else { return reply(.failed) }
      let folder = self.root.appendingPathComponent(id)
      do {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try bytes.write(to: folder.appendingPathComponent(String(number)),
                        options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        self.staged[id, default: [:]][number] = bytes.count
        reply(.ok)
      } catch {
        self.clean(id)
        reply(.failed)
      }
    }
  }

  func run(_ plan: TransferPlan, reply: @escaping Reply) {
    queue.async {
      let id = plan.id
      guard let sizes = self.staged.removeValue(forKey: id) else { return reply(.failed) }
      var batch = Batch(reply: reply, chinese: plan.chinese, size: sizes.values.reduce(0, +))
      if let relay = plan.relay {
        guard var request = relay.request(size: batch.size), let target = request.url else {
          self.clean(id)
          return reply(.unsupported)
        }
        guard plan.parts.isEmpty, relay.count == sizes.count, Set(1...sizes.count) == Set(sizes.keys),
              let file = try? self.join(id, count: sizes.count) else {
          self.clean(id)
          return reply(.failed)
        }
        batch.recording = target.path != "/v1/attachments"
        request.url = self.relayEndpoint(target)
        let task = self.session.uploadTask(with: request, fromFile: file)
        task.taskDescription = id
        batch.response = Data()
        batch.tasks[task.taskIdentifier] = task
        self.batches[id] = batch
        if !batch.recording { self.update(force: true) }
        task.resume()
        return
      }
      guard !plan.parts.isEmpty, sizes.count == plan.parts.count,
            Set(sizes.keys) == Set(plan.parts.map(\.number)) else {
        self.clean(id)
        return reply(.failed)
      }
      let targets = plan.parts.compactMap { self.destination($0.url) }
      guard targets.count == sizes.count else {
        self.clean(id)
        return reply(.failed)
      }
      for (part, url) in zip(plan.parts, targets) {
        var request = URLRequest(url: url)
        request.httpMethod = "PUT"
        let file = self.root.appendingPathComponent(id).appendingPathComponent(String(part.number))
        let task = self.session.uploadTask(with: request, fromFile: file)
        task.taskDescription = id
        batch.tasks[task.taskIdentifier] = task
      }
      self.batches[id] = batch
      self.update(force: true)
      batch.tasks.values.forEach { $0.resume() }
    }
  }

  private func join(_ id: String, count: Int) throws -> URL {
    let folder = root.appendingPathComponent(id)
    let file = folder.appendingPathComponent("1")
    if count == 1 { return file }
    guard #available(iOS 13.4, *) else { throw CocoaError(.featureUnsupported) }
    let writer = try FileHandle(forWritingTo: file)
    defer { try? writer.close() }
    try writer.seekToEnd()
    for number in 2...count {
      let part = folder.appendingPathComponent(String(number))
      try writer.write(contentsOf: Data(contentsOf: part))
      try FileManager.default.removeItem(at: part)
    }
    return file
  }

  func cancel(id: String, reply: @escaping Reply) {
    queue.async {
      guard self.valid(id) else { return reply(.failed) }
      self.finish(id, .cancelled)
      reply(.ok)
    }
  }

  private func clean(_ id: String) {
    staged.removeValue(forKey: id)
    try? FileManager.default.removeItem(at: root.appendingPathComponent(id))
  }

  private func finish(_ id: String, _ status: TransferStatus) {
    let batch = batches.removeValue(forKey: id)
    batch?.tasks.values.forEach { $0.cancel() }
    clean(id)
    if batch?.recording == false { update(force: true) }
    batch?.reply(status)
  }

  private func update(force: Bool) {
    guard force || -lastUpdate.timeIntervalSinceNow > 1 else { return }
    lastUpdate = Date()
    let files = batches.values.filter { !$0.recording }
    guard let first = files.first else { return progress.update(count: 0, percent: 0, chinese: false) }
    let sent = first.received + first.tasks.values.reduce(0) { $0 + Int(max(0, $1.countOfBytesSent)) }
    progress.update(count: files.count, percent: sent * 100 / first.size, chinese: first.chinese)
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64,
                  totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
    guard let id = task.taskDescription, batches[id]?.recording == false else { return }
    update(force: false)
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                  newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
    completionHandler(nil)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    guard let id = dataTask.taskDescription, let size = batches[id]?.response?.count,
          batches[id]?.tasks[dataTask.taskIdentifier] != nil else { return }
    guard size + data.count <= 512 * 1024 else { return finish(id, .failed) }
    batches[id]?.response?.append(data)
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    guard let id = task.taskDescription, var batch = batches[id],
          batch.tasks.removeValue(forKey: task.taskIdentifier) != nil else { return }
    // Background sessions follow redirects without calling the delegate. Restrict hosts,
    // and never count a redirect as a receipt for the original signed endpoint.
    guard error == nil, let response = task.response as? HTTPURLResponse,
          response.url == task.originalRequest?.url else { return finish(id, .failed) }
    if let data = batch.response {
      guard let body = String(data: data, encoding: .utf8) else { return finish(id, .failed) }
      return finish(id, TransferStatus("ok", code: response.statusCode, body: body))
    }
    guard (200..<300).contains(response.statusCode) else {
      return finish(id, response.statusCode == 403 ? .expired : .failed)
    }
    batch.received += Int(max(0, task.countOfBytesSent))
    batches[id] = batch
    if batch.tasks.isEmpty { finish(id, .ok) } else { update(force: false) }
  }
}

// Confined to the transfer callback queue. An overlap makes a single percentage misleading
// until every file in the group has left, even if only one file remains at the end.
final class TransferProgress {
  private let queue: DispatchQueue
  private let publish: TransferQueue.Progress
  private let delay: TimeInterval
  private var pending: DispatchWorkItem?
  private var visible = false
  private var count = 0
  private var percent: Int? = 0
  private var chinese = false

  init(queue: DispatchQueue, delay: TimeInterval = 2, publish: @escaping TransferQueue.Progress) {
    self.queue = queue
    self.delay = delay
    self.publish = publish
  }

  func update(count: Int, percent: Int, chinese: Bool) {
    self.count = count
    self.chinese = chinese
    if count == 0 {
      pending?.cancel()
      pending = nil
      if visible { publish(0, nil, chinese) }
      visible = false
      self.percent = 0
      return
    }
    self.percent = count > 1 ? nil : self.percent.map { min(99, max($0, percent)) }
    if visible { return publish(count, self.percent, chinese) }
    guard pending == nil else { return }
    let work = DispatchWorkItem { [weak self] in self?.showPending() }
    pending = work
    queue.asyncAfter(deadline: .now() + delay, execute: work)
  }

  func showPending() {
    guard pending != nil, count > 0 else { return }
    pending?.cancel()
    pending = nil
    visible = true
    publish(count, percent, chinese)
  }
}
