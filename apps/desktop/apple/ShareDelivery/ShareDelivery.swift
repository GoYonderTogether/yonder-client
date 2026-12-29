import Foundation
import Intents
import Security
#if YONDER_SHARE_HOST && canImport(UIKit)
import UIKit
#endif

struct ShareDestination: Decodable {
    let accountId, conversationId, botName, baseURL, accessToken: String
    var identifier: String { "\(accountId):\(conversationId)" }

    static func current() -> ShareDestination? {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "YonderShareKeychainGroup") as? String,
              let bundle = Bundle.main.bundleIdentifier else { return nil }
        let service = Bundle.main.bundleURL.pathExtension == "appex" ? bundle : bundle + ".share"
        let query: [CFString: Any] = [
            kSecClass: kSecClassGenericPassword, kSecAttrAccessGroup: group,
            kSecAttrService: service, kSecAttrAccount: "destination", kSecReturnData: true
        ]
        var value: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &value) == errSecSuccess,
              let data = value as? Data,
              let result = try? JSONDecoder().decode(Self.self, from: data),
              !result.accountId.isEmpty, !result.conversationId.isEmpty, !result.botName.isEmpty,
              let url = URL(string: result.baseURL), url.host != nil, url.scheme == "https",
              url.user == nil, url.password == nil, url.fragment == nil, url.query == nil else { return nil }
        return result
    }

    func donate() {
        let bot = INPerson(personHandle: INPersonHandle(value: conversationId, type: .unknown),
                           nameComponents: nil, displayName: botName, image: nil,
                           contactIdentifier: nil, customIdentifier: conversationId)
        let intent = INSendMessageIntent(recipients: [bot], outgoingMessageType: .outgoingMessageText,
            content: nil, speakableGroupName: nil, conversationIdentifier: identifier,
            serviceName: nil, sender: nil, attachments: nil)
        let interaction = INInteraction(intent: intent, response: nil)
        interaction.direction = .outgoing
        interaction.groupIdentifier = identifier
        interaction.donate(completion: nil)
    }
}

enum ShareFailure: Error { case sessionChanged, tooLarge, rejected, pending, invalid }

struct ShareFile: Codable {
    let name, mimeType: String
    let nonce: UUID
    let size: Int
}

struct ShareJob: Codable {
    let nonce: UUID
    let destination, baseURL, body: String
    let files: [ShareFile]

    func matches(_ target: ShareDestination?) -> Bool {
        destination == target?.identifier && baseURL == target?.baseURL
    }

    static func message(note: String, text: [String]) -> String {
        let instruction = note.trimmingCharacters(in: .whitespacesAndNewlines)
        let first = instruction.isEmpty ? "帮我看看这份分享。" : instruction
        let quote = text.joined(separator: "\n").components(separatedBy: .newlines).map { "> " + $0 }
        return first + "\n\n分享内容" + (text.isEmpty ? "（见附件）" : "\n\n" + quote.joined(separator: "\n"))
    }

    func received(_ response: [String: Any], from target: ShareDestination) -> Bool {
        guard let msg = response["message"] as? [String: Any],
              let id = msg["id"] as? String, id.hasPrefix("msg_") else { return false }
        return matches(target) && response["clientNonce"] as? String == nonce.uuidString
            && (msg["clientNonce"] as? String ?? nonce.uuidString) == nonce.uuidString
            && msg["senderKind"] as? String == "person" && msg["senderId"] as? String == target.accountId
            && msg["conversationId"] as? String == target.conversationId
    }
}

// The system share provider owns its URLs only during the load callback. No URL or
// credential is retained in the manifest. Files are copied locally before confirmation.
@objc(YonderShareDelivery)
final class YonderShareDelivery: NSObject {
    static var root: URL? {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "YonderShareGroup") as? String else { return nil }
        return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)?
            .appendingPathComponent("PendingShares", isDirectory: true)
    }

    static func enqueue(_ job: ShareJob, staging: URL) throws -> URL {
        guard let root, job.matches(ShareDestination.current()) else { throw ShareFailure.sessionChanged }
        guard job.body.utf16.count <= 64_000, job.files.count <= 10 else { throw ShareFailure.tooLarge }
        let manager = FileManager.default
        var folder = root
        try manager.createDirectory(at: folder, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try folder.setResourceValues(values)
        let target = root.appendingPathComponent(job.nonce.uuidString)
        try manager.createDirectory(at: target, withIntermediateDirectories: false)
        do {
            for file in job.files {
                let name = file.nonce.uuidString
                let copy = target.appendingPathComponent(name)
                try manager.copyItem(at: staging.appendingPathComponent(name), to: copy)
                try manager.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: copy.path)
            }
            guard job.matches(ShareDestination.current()) else { throw ShareFailure.sessionChanged }
            try JSONEncoder().encode(job).write(to: target.appendingPathComponent("job.json"),
                                               options: [.atomic, .completeFileProtection])
            return target
        } catch {
            try? manager.removeItem(at: target)
            throw error
        }
    }

    @objc(donateFor:conversation:) static func donate(for owner: String, conversation: String) {
        guard let target = ShareDestination.current(),
              target.accountId == owner, target.conversationId == conversation else { return }
        target.donate()
    }

    @objc static func clearPending() {
        if let root { try? FileManager.default.removeItem(at: root) }
    }

    @MainActor private static var resuming = false
    @available(iOSApplicationExtension, unavailable)
    @objc static func resumePending() {
        Task { @MainActor in
            guard !resuming, let root, let destination = ShareDestination.current(),
                  let folders = try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)
            else { return }
            resuming = true
            defer { resuming = false }
            var rejected = 0
            for folder in folders {
                guard let data = try? Data(contentsOf: folder.appendingPathComponent("job.json")),
                      let job = try? JSONDecoder().decode(ShareJob.self, from: data),
                      job.matches(destination), job.nonce.uuidString == folder.lastPathComponent else { continue }
                do { try await deliver(job, folder: folder) }
                catch ShareFailure.rejected { rejected += 1 }
                catch { continue }
            }
            #if YONDER_SHARE_HOST && canImport(UIKit)
            if rejected > 0, destination.identifier == ShareDestination.current()?.identifier,
               let window = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene })
                   .first(where: { $0.activationState == .foregroundActive })?.keyWindow,
               var presenter = window.rootViewController {
                while let top = presenter.presentedViewController { presenter = top }
                let alert = UIAlertController(title: "有 \(rejected) 条分享未能发送",
                    message: "请检查分享内容和可用空间后重新分享。", preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: "知道了", style: .default))
                presenter.present(alert, animated: true)
            }
            #endif
        }
    }

    static func deliver(_ job: ShareJob, folder: URL) async throws {
        let manifest = folder.appendingPathComponent("job.json")
        let fd = open(manifest.path, O_RDONLY)
        guard fd >= 0 else { throw ShareFailure.sessionChanged }
        defer { close(fd) }
        // The host may foreground while the extension is still sending.
        guard flock(fd, LOCK_EX | LOCK_NB) == 0 else { throw ShareFailure.pending }
        do {
            let client = ShareClient(job: job, folder: folder)
            let destination = try await client.send()
            try? FileManager.default.removeItem(at: folder)
            if job.matches(ShareDestination.current()) { destination.donate() }
        } catch ShareFailure.rejected {
            try? FileManager.default.removeItem(at: folder)
            throw ShareFailure.rejected
        } catch {
            guard job.matches(ShareDestination.current()), FileManager.default.fileExists(atPath: manifest.path)
            else { throw ShareFailure.sessionChanged }
            throw ShareFailure.pending
        }
    }
}

final class ShareClient: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    let job: ShareJob
    let folder: URL
    init(job: ShareJob, folder: URL) { self.job = job; self.folder = folder }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    func send(current: () -> ShareDestination? = ShareDestination.current,
              configuration: URLSessionConfiguration = .ephemeral) async throws -> ShareDestination {
        guard let destination = current(), job.matches(destination),
              let base = URL(string: destination.baseURL) else { throw ShareFailure.sessionChanged }
        guard !destination.accessToken.isEmpty else { throw ShareFailure.pending }
        configuration.timeoutIntervalForRequest = 15
        configuration.timeoutIntervalForResource = 60
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        let session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        func request(_ path: String, nonce: UUID? = nil, file: ShareFile? = nil,
                     message: [String: Any]? = nil) async throws -> [String: Any] {
            var req = URLRequest(url: base.appendingPathComponent(path))
            req.setValue("Bearer " + destination.accessToken, forHTTPHeaderField: "Authorization")
            req.setValue("shell", forHTTPHeaderField: "x-yonder-client")
            req.setValue("desktop", forHTTPHeaderField: "x-client-platform")
            req.setValue(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String,
                         forHTTPHeaderField: "x-client-version")
            req.setValue(nonce?.uuidString, forHTTPHeaderField: "idempotency-key")
            req.httpMethod = nonce == nil ? "GET" : "POST"
            var multipart: URL?
            defer { if let multipart { try? FileManager.default.removeItem(at: multipart) } }
            if let file {
                let boundary = UUID().uuidString
                req.setValue("multipart/form-data; boundary=" + boundary, forHTTPHeaderField: "Content-Type")
                let temp = FileManager.default.temporaryDirectory.appendingPathComponent(boundary)
                multipart = temp
                try writeMultipart(file, to: temp, boundary: boundary)
            } else if let message {
                req.setValue("application/json", forHTTPHeaderField: "Content-Type")
                req.httpBody = try JSONSerialization.data(withJSONObject: message)
            }
            guard let current = current(), job.matches(current),
                  current.accessToken == destination.accessToken else { throw ShareFailure.sessionChanged }
            let (data, response): (Data, URLResponse)
            if let multipart {
                (data, response) = try await session.upload(for: req, fromFile: multipart)
            } else {
                (data, response) = try await session.data(for: req)
            }
            guard let status = (response as? HTTPURLResponse)?.statusCode else { throw ShareFailure.pending }
            if [400, 403, 404, 413, 415, 422].contains(status) { throw ShareFailure.rejected }
            guard (200...299).contains(status),
                  let object = try JSONSerialization.jsonObject(with: data) as? [String: Any]
            else { throw ShareFailure.pending }
            return object
        }
        let me = try await request("v1/me")
        guard (me["member"] as? [String: Any])?["id"] as? String == destination.accountId
        else { throw ShareFailure.sessionChanged }
        var ids: [String] = []
        for file in job.files {
            let result = try await request("v1/attachments", nonce: file.nonce, file: file)
            guard let id = result["id"] as? String, id.hasPrefix("att_"), result["size"] as? Int == file.size
            else { throw ShareFailure.pending }
            ids.append(id)
        }
        let result = try await request("v1/conversations/\(destination.conversationId)/messages", nonce: job.nonce,
            message: ["type": "text", "body": job.body, "clientNonce": job.nonce.uuidString, "attachmentIds": ids])
        guard job.received(result, from: destination) else { throw ShareFailure.pending }
        return destination
    }

    private func writeMultipart(_ file: ShareFile, to url: URL, boundary: String) throws {
        let name = file.name.replacingOccurrences(of: #"[\p{Cc}"\\/]"#, with: "_", options: .regularExpression)
        let header = "--\(boundary)\r\nContent-Disposition: form-data; name=\"clientNonce\"\r\n\r\n\(file.nonce.uuidString)\r\n"
            + "--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(name)\"\r\n"
            + "Content-Type: \(file.mimeType)\r\n\r\n"
        try Data(header.utf8).write(to: url, options: .completeFileProtection)
        let out = try FileHandle(forWritingTo: url)
        defer { try? out.close() }
        try out.seekToEnd()
        let input = try FileHandle(forReadingFrom: folder.appendingPathComponent(file.nonce.uuidString))
        defer { try? input.close() }
        while let data = try input.read(upToCount: 128 * 1024), !data.isEmpty { try out.write(contentsOf: data) }
        try out.write(contentsOf: Data("\r\n--\(boundary)--\r\n".utf8))
    }
}
