import ImageIO
import Intents
import UserNotifications

private let maxAvatarBytes = 512 * 1024
private let avatarTimeoutSeconds: TimeInterval = 2.5
private let avatarURLRegex: NSRegularExpression? = try? NSRegularExpression(
    pattern: #"^https://(?:(?:preview\.)?yonderbot\.net|(?:cdn\.)?yonder\.zethai\.cn)/files/avatars/[a-zA-Z0-9_-]{1,128}/[a-f0-9]{16}\.(?:png|jpg|webp)(?:\?v=[a-f0-9]{12})?$"#
)

private func allowedAvatarURL(_ raw: String) -> URL? {
    guard let regex = avatarURLRegex else { return nil }
    let range = NSRange(raw.startIndex..., in: raw)
    guard regex.firstMatch(in: raw, options: [], range: range) != nil,
          let url = URL(string: raw),
          url.scheme?.lowercased() == "https",
          url.user == nil,
          url.password == nil,
          url.port == nil,
          url.lastPathComponent != "9cc9461519bfa928.png",
          url.lastPathComponent != "83b642d9c7a14146.png" else {
        return nil
    }
    return url
}

private func isValidImage(_ data: Data) -> Bool {
    guard !data.isEmpty, data.count <= maxAvatarBytes,
          let source = CGImageSourceCreateWithData(data as CFData, nil),
          let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
          let width = properties[kCGImagePropertyPixelWidth] as? Int,
          let height = properties[kCGImagePropertyPixelHeight] as? Int else {
        return false
    }
    return width > 0 && height > 0 && width <= 2048 && height <= 2048
}

private final class AvatarDownloader: NSObject, URLSessionDataDelegate {
    private let lock = NSLock()
    private var buffer = Data()
    private var statusCode = 0
    private var completion: ((Data?) -> Void)?
    private var session: URLSession?
    private var task: URLSessionDataTask?
    private var cancelled = false

    func start(url: URL, completion: @escaping (Data?) -> Void) {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = avatarTimeoutSeconds
        config.timeoutIntervalForResource = avatarTimeoutSeconds
        config.httpCookieStorage = nil
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData

        let session = URLSession(configuration: config, delegate: self, delegateQueue: nil)
        let request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: avatarTimeoutSeconds)
        let task = session.dataTask(with: request)

        lock.lock()
        if cancelled {
            lock.unlock()
            session.invalidateAndCancel()
            completion(nil)
            return
        }
        self.completion = completion
        self.session = session
        self.task = task
        lock.unlock()

        task.resume()
    }

    func cancel() {
        lock.lock()
        cancelled = true
        let activeTask = task
        let activeSession = session
        let callback = completion
        completion = nil
        task = nil
        session = nil
        lock.unlock()

        activeTask?.cancel()
        activeSession?.invalidateAndCancel()
        callback?(nil)
    }

    private func complete(_ data: Data?) {
        lock.lock()
        let callback = completion
        let activeSession = session
        completion = nil
        task = nil
        session = nil
        lock.unlock()

        activeSession?.finishTasksAndInvalidate()
        callback?(data)
    }

    func urlSession(_ session: URLSession,
                    task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    func urlSession(_ session: URLSession,
                    dataTask: URLSessionDataTask,
                    didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode),
              response.expectedContentLength <= Int64(maxAvatarBytes) else {
            completionHandler(.cancel)
            return
        }
        lock.lock()
        statusCode = http.statusCode
        lock.unlock()
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        lock.lock()
        if buffer.count + data.count > maxAvatarBytes {
            lock.unlock()
            dataTask.cancel()
            return
        }
        buffer.append(data)
        lock.unlock()
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        lock.lock()
        let ok = error == nil && (200...299).contains(statusCode)
        let bytes = buffer
        buffer = Data()
        lock.unlock()
        complete(ok && isValidImage(bytes) ? bytes : nil)
    }
}

final class NotificationService: UNNotificationServiceExtension {
    private let lock = NSLock()
    private var pending: ((UNNotificationContent) -> Void)?
    private var original: UNNotificationContent?
    private var downloader: AvatarDownloader?

    override func didReceive(_ request: UNNotificationRequest,
                             withContentHandler handler: @escaping (UNNotificationContent) -> Void) {
        let content = request.content
        let data = content.userInfo
        guard data["senderKind"] as? String == "bot",
              let senderID = data["senderId"] as? String, !senderID.isEmpty,
              let owner = data["recipientMemberId"] as? String, !owner.isEmpty,
              let conversation = data["conversationId"] as? String, !conversation.isEmpty,
              !content.title.isEmpty else {
            handler(content)
            return
        }

        let fallbackImage = Bundle.main.url(forResource: "RecordingBot", withExtension: "png")
            .flatMap { try? Data(contentsOf: $0) }
        let remoteURL = (data["senderAvatarUrl"] as? String).flatMap(allowedAvatarURL)

        lock.lock()
        original = content
        pending = handler
        lock.unlock()

        if let remoteURL {
            let activeDownloader = AvatarDownloader()
            lock.lock()
            downloader = activeDownloader
            lock.unlock()
            activeDownloader.start(url: remoteURL) { [weak self] downloaded in
                guard let self else { return }
                self.lock.lock()
                self.downloader = nil
                self.lock.unlock()
                self.donate(content: content, senderID: senderID, owner: owner,
                            conversation: conversation, imageData: downloaded ?? fallbackImage)
            }
        } else {
            donate(content: content, senderID: senderID, owner: owner,
                   conversation: conversation, imageData: fallbackImage)
        }
    }

    private func donate(content: UNNotificationContent,
                        senderID: String,
                        owner: String,
                        conversation: String,
                        imageData: Data?) {
        guard let image = imageData, isValidImage(image) else {
            finish(nil)
            return
        }
        // Keep the server's complete title (including task context).
        let portrait = INImage(imageData: image)
        let identity = "\(owner):\(senderID)"
        let sender = INPerson(personHandle: INPersonHandle(value: identity, type: .unknown),
                              nameComponents: nil, displayName: content.title, image: portrait,
                              contactIdentifier: nil, customIdentifier: identity)
        let intent = INSendMessageIntent(recipients: nil, outgoingMessageType: .outgoingMessageText,
                                         content: nil, speakableGroupName: nil,
                                         conversationIdentifier: "\(owner):\(conversation)",
                                         serviceName: nil, sender: sender, attachments: nil)
        intent.setImage(portrait, forParameterNamed: \.sender)
        let interaction = INInteraction(intent: intent, response: nil)
        interaction.direction = .incoming
        interaction.donate { [weak self] error in
            self?.finish(error == nil ? try? content.updating(from: intent) : nil)
        }
    }

    override func serviceExtensionTimeWillExpire() {
        finish(nil)
    }

    private func finish(_ updated: UNNotificationContent?) {
        lock.lock()
        let handler = pending
        let content = updated ?? original
        let activeDownloader = downloader
        pending = nil
        original = nil
        downloader = nil
        lock.unlock()
        activeDownloader?.cancel()
        if let content { handler?(content) }
    }
}
