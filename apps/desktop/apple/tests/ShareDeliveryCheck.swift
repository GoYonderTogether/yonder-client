import Foundation

// Synthetic HTTP only. No access to keychain, shared containers or a live account.
final class Stub: URLProtocol {
    static var status = 200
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
        case "/v1/attachments":
            body = ["id": "att_test", "size": 4]
        case "/v1/conversations/main/messages":
            let nonce = request.value(forHTTPHeaderField: "idempotency-key")!
            body = ["clientNonce": nonce, "message": ["id": "msg_ok", "senderId": "owner",
                    "conversationId": "main", "senderKind": "person"]]
        default: fatalError("Unexpected path")
        }
        if Stub.status == 0 {
            client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
            return
        }
        let response = HTTPURLResponse(url: request.url!, statusCode: Stub.status, httpVersion: nil, headerFields: nil)!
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
        for status in [401, 503, 413, 0, 200, 200] {
            Stub.status = status
            Stub.requests = []
            do {
                _ = try await client.send(current: { target }, configuration: config)
                precondition(status == 200 && Stub.requests.count == 3)
                precondition(Stub.requests[1].value(forHTTPHeaderField: "idempotency-key") == file.nonce.uuidString)
                precondition(Stub.requests[2].value(forHTTPHeaderField: "idempotency-key") == job.nonce.uuidString)
            } catch ShareFailure.pending { precondition(status == 401 || status == 503) }
              catch ShareFailure.rejected { precondition(status == 413) }
              catch let error as URLError { precondition(error.code == .notConnectedToInternet && status == 0) }
        }
        precondition(!job.received(["clientNonce": job.nonce.uuidString, "message": ["id": "msg_ok",
            "senderKind": "person", "senderId": "other", "conversationId": "main"]], from: target))
        print("PASS share recipient, logout, receipt, quotes, attachment retry, offline, expired and rejected HTTP")
    }
}
