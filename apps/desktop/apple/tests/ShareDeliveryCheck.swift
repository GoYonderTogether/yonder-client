import Foundation

// Synthetic HTTP only. No access to keychain, shared containers or a live account.
final class Stub: URLProtocol {
    static var status = 200
    static var rejectTeamOnce = false
    static var requests: [URLRequest] = []

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        Stub.requests.append(request)
        precondition(request.url?.host == "share.invalid")
        let path = request.url!.path
        let body: [String: Any]
        switch path {
        case "/v1/me":
            body = ["member": ["id": "owner"]]
        case "/v1/conversations":
            let members = [["memberId":"owner", "kind":"person"], ["memberId":"bot", "kind":"bot","displayName":"小舟"]]
            body = ["items":[["id":"main","kind":"direct","members":members],
                             ["id":"team","kind":"group","title":"同事","members":members]]]
        case "/v1/attachments":
            body = ["id": "att_test", "size": 4]
        case "/v1/conversations/main/messages", "/v1/conversations/team/messages":
            let nonce = request.value(forHTTPHeaderField: "idempotency-key")!
            body = ["clientNonce": nonce, "message": ["id": "msg_ok", "senderId": "owner",
                    "conversationId": path.contains("/team/") ? "team" : "main", "senderKind": "person"]]
        default: fatalError("Unexpected path")
        }
        if Stub.status == 0 {
            client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
            return
        }
        let interrupted = Stub.rejectTeamOnce && path == "/v1/conversations/team/messages"
        if interrupted { Stub.rejectTeamOnce = false }
        let response = HTTPURLResponse(url: request.url!, statusCode: interrupted ? 503 : Stub.status,
                                       httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: try! JSONSerialization.data(withJSONObject: body))
        client?.urlProtocolDidFinishLoading(self)
    }
}

@main struct ShareDeliveryCheck {
    static func main() async throws {
        precondition(NSClassFromString("YonderShareDelivery") != nil)
        let target = ShareDestination(accountId: "owner", conversationId: "main", botName: "Bot",
                                      baseURL: "https://share.invalid", accessToken: "fixture")
        let file = ShareFile(name: "photo.png", mimeType: "image/png", nonce: UUID(), size: 4)
        let text = ShareJob.message(note: "检查", text: ["外部文字\n下一行", "https://example.org"])
        precondition(text == "检查\n\n分享内容\n\n> 外部文字\n> 下一行\n> https://example.org")
        let job = ShareJob(nonce: UUID(), destination: target.identifier, baseURL: target.baseURL, body: text, files: [file])
        let data = try JSONEncoder().encode(job)
        precondition(!String(decoding: data, as: UTF8.self).contains(target.accessToken))
        let restored = try JSONDecoder().decode(ShareJob.self, from: data)
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        try Data("file".utf8).write(to: folder.appendingPathComponent(file.nonce.uuidString))
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [Stub.self]
        let client = ShareClient(job: restored, folder: folder)
        for key in ["accountId", "conversationId", "baseURL"] {
            let other = ShareDestination(accountId: key == "accountId" ? "other" : target.accountId,
                conversationId: key == "conversationId" ? "other" : target.conversationId,
                botName: target.botName, baseURL: key == "baseURL" ? "https://other.invalid" : target.baseURL,
                accessToken: target.accessToken)
            do { _ = try await client.send(current: { other }, configuration: config); fatalError() }
            catch ShareFailure.sessionChanged {}
        }
        precondition(Stub.requests.isEmpty)
        var count = 0
        do {
            _ = try await client.send(current: { count += 1; return count > 2 ? nil : target }, configuration: config)
            fatalError()
        } catch ShareFailure.sessionChanged {}
        precondition(Stub.requests.count == 1)
        var uploaded = false
        for status in [401, 503, 413, 0, 200, 200] {
            Stub.status = status
            Stub.requests = []
            do {
                _ = try await client.send(current: { target }, configuration: config)
                precondition(status == 200 && Stub.requests.count == (uploaded ? 3 : 4))
                if !uploaded {
                    precondition(Stub.requests[2].value(forHTTPHeaderField: "idempotency-key") == file.nonce.uuidString)
                }
                precondition(Stub.requests.last?.value(forHTTPHeaderField: "idempotency-key") == job.nonce.uuidString)
                uploaded = true
            } catch ShareFailure.pending { precondition(status == 401 || status == 503) }
              catch ShareFailure.rejected { precondition(status == 413) }
              catch let error as URLError { precondition(error.code == .notConnectedToInternet && status == 0) }
        }
        precondition(!job.received(["clientNonce": job.nonce.uuidString, "message": ["id": "msg_ok",
            "senderKind": "person", "senderId": "other", "conversationId": "main"]], from: target))
        let peers = [["memberId":"owner", "kind":"person"], ["memberId":"friend","kind":"person","displayName":"小林"]]
        let chat: [String: Any] = ["id":"friend", "kind":"direct","members":peers]
        let invalid: [[String: Any]] = [["hiddenFromMessages":true], ["closedReason":"removed"], ["kind":"system"],
            ["visit":["role":"host","state":"open"]], ["visit":["role":"visitor","state":"denied"]],
            ["visit":["role":"visitor","state":"pending"]], ["visit":["role":"visitor","state":"capped"]]]
        let items = invalid.map { chat.merging($0) { _, new in new } } + [chat]
        let chats = try ShareRecipient.available(["items":items], owner:"owner")
        precondition(chats.count == 1 && chats[0].name == "小林" && !chats[0].isBot)
        let other = try ShareRecipient.available(["items":items], owner:"another")
        precondition(other.isEmpty)
        let assistant: [String: Any] = ["memberId":"a", "kind":"bot", "displayName":"小舟", "handle":"zhou"]
        let mine: [String: Any] = ["id":"own", "kind":"direct", "members":[peers[0], assistant]]
        let visit: [String: Any] = ["id":"visit", "kind":"direct", "members":[peers[0], assistant],
                                   "visit":["role":"visitor","state":"open"]]
        var unknown = assistant
        unknown["botOwner"] = NSNull()
        let external: [String: Any] = ["id":"external", "kind":"direct", "members":[peers[0], unknown]]
        let assistants = try ShareRecipient.available(["items":[mine, visit, external]], owner:"owner")
        precondition(assistants.map(\.detail) == ["我的助理 · @zhou", "AI 助理 · @zhou", "AI 助理 · @zhou"])
        precondition(assistants.allSatisfy { $0.isBot && $0.name == "小舟" })
        let group = ShareRecipient(id: "team", name: "同事", detail: "群聊", isBot: false)
        var multi = ShareJob.make(for: group, target: target, note: "请查收", text: ["资料"], files: [file])
        let friend = ShareJob.make(for: chats[0], target: target, note: "", text: ["资料"], files: [file])
        precondition(multi.body == "请查收\n\n资料" && friend.body == "资料")
        precondition(multi.files[0].nonce != friend.files[0].nonce && multi.nonce != friend.nonce)
        precondition(multi.files[0].nonce != file.nonce)
        try Data("file".utf8).write(to: folder.appendingPathComponent(multi.files[0].nonce.uuidString))
        Stub.requests = []
        Stub.rejectTeamOnce = true
        do {
            _ = try await ShareClient(job: multi, folder: folder).send(current: { target }, configuration: config)
            fatalError("503 counted as success")
        } catch ShareFailure.pending {}
        let resumed = try JSONDecoder().decode(ShareJob.self, from: JSONEncoder().encode(multi))
        _ = try await ShareClient(job: resumed, folder: folder).send(current: { target }, configuration: config)
        let uploads = Stub.requests.filter { $0.url?.path == "/v1/attachments" }
        precondition(uploads.count == 1 && uploads[0].value(forHTTPHeaderField: "idempotency-key") == multi.files[0].nonce.uuidString)
        let messages = Stub.requests.filter { $0.url?.path.hasSuffix("/messages") == true }
        precondition(messages.count == 2 && messages.allSatisfy {
            $0.url?.path == "/v1/conversations/team/messages" &&
                $0.value(forHTTPHeaderField: "idempotency-key") == multi.nonce.uuidString
        })
        multi.recipientID = "removed"
        Stub.requests = []
        do {
            _ = try await ShareClient(job: multi, folder: folder).send(current:{target},configuration:config)
            fatalError("removed recipient accepted")
        } catch ShareFailure.rejected {}
        precondition(Stub.requests.allSatisfy { $0.httpMethod == "GET" })
        print("PASS recipient selection, separate uploads per recipient, interrupted team retry without reupload, logout, receipt, quotes, attachment retry, offline, expired and rejected HTTP")
    }
}
