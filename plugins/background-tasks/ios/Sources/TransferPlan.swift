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

    private static let origins = ["https://yonderbot.net", "https://yonder.zethai.cn"]
    private static let meeting = #"\A/v1/meetings/mtg_[0-9A-HJKMNP-TV-Z]{26}/"#
    private static let segment = meeting + #"(?:live/)?segments/[0-9]{1,4}\z"#
    private static let photo = meeting + #"live/photos/[-a-zA-Z0-9_]{1,128}\?elapsedMs=[0-9]{1,8}\z"#

    enum Payload {
      case attachment, audio, photo

      func accepts(_ type: String, size: Int) -> Bool {
        switch self {
        case .attachment:
          let prefix = "multipart/form-data; boundary="
          return type.hasPrefix(prefix) && type.count > prefix.count
        case .audio: return type == "audio/wav" && (1...4_194_304).contains(size)
        case .photo: return type == "image/jpeg" && (1...8_388_608).contains(size)
        }
      }
    }

    static func endpoint(_ raw: String) -> Payload? {
      guard let origin = origins.first(where: { raw.hasPrefix($0 + "/") }) else { return nil }
      // Match before URL normalization. Only a photo accepts one literal elapsedMs query.
      let path = String(raw.dropFirst(origin.count))
      if path == "/v1/attachments" { return .attachment }
      if path.range(of: segment, options: .regularExpression) != nil { return .audio }
      if path.range(of: photo, options: .regularExpression) != nil { return .photo }
      return nil
    }

    func request(size: Int) -> URLRequest? {
      guard let payload = Self.endpoint(url), let target = URL(string: url) else { return nil }
      var request = URLRequest(url: target)
      request.httpMethod = "POST"
      var seen = Set<String>()
      for (key, value) in headers {
        let name = key.lowercased()
        guard seen.insert(name).inserted, !value.isEmpty, value.utf8.count <= 8192,
              value.rangeOfCharacter(from: .controlCharacters) == nil else { return nil }
        switch name {
        case "authorization": guard value.hasPrefix("Bearer "), value.count > 7 else { return nil }
        case "content-type":
          guard payload.accepts(value.lowercased(), size: size) else { return nil }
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
