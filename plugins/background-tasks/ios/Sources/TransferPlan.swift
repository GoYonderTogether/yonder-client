import Foundation

struct TransferStatus: Encodable, Equatable {
  let status: String
  let code: Int?
  let body: String?

  init(_ status: String, code: Int? = nil, body: String? = nil) {
    self.status = status
    self.code = code
    self.body = body
  }

  static let unsupported = TransferStatus("unsupported")
  static let ok = TransferStatus("ok")
  static let expired = TransferStatus("expired")
  static let failed = TransferStatus("failed")
  static let cancelled = TransferStatus("cancelled")
}

struct TransferPlan: Decodable {
  struct Part: Decodable {
    let number: Int
    let url: String
  }

  struct Relay: Decodable {
    let url: String
    let headers: [String: String]
    let count: Int

    static func endpoint(_ raw: String) -> URL? {
      guard raw == "https://yonderbot.net/v1/attachments" ||
            raw == "https://yonder.zethai.cn/v1/attachments" else { return nil }
      return URL(string: raw)
    }

    func request(to target: URL) -> URLRequest? {
      var request = URLRequest(url: target)
      request.httpMethod = "POST"
      var seen = Set<String>()
      for (key, value) in headers {
        let name = key.lowercased()
        guard seen.insert(name).inserted, !value.isEmpty, value.utf8.count <= 8192,
              value.rangeOfCharacter(from: .controlCharacters) == nil else { return nil }
        switch name {
        case "authorization": guard value.hasPrefix("Bearer "), value.count > 7 else { return nil }
        case "content-type": guard value.lowercased().hasPrefix("multipart/form-data; boundary=") else { return nil }
        case "idempotency-key", "accept", "x-request-id", "x-client-version", "x-client-platform", "x-yonder-client": break
        default: return nil
        }
        request.setValue(value, forHTTPHeaderField: name)
      }
      return seen.isSuperset(of: ["authorization", "content-type"]) ? request : nil
    }
  }

  let id: String
  let parts: [Part]
  let chinese: Bool
  let relay: Relay?
}
