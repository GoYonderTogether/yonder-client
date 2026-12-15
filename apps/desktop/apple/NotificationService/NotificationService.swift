import Intents
import UserNotifications

final class NotificationService: UNNotificationServiceExtension {
    private let lock = NSLock()
    private var pending: ((UNNotificationContent) -> Void)?
    private var original: UNNotificationContent?

    override func didReceive(_ request: UNNotificationRequest,
                             withContentHandler handler: @escaping (UNNotificationContent) -> Void) {
        let content = request.content
        let data = content.userInfo
        guard data["preview"] as? String == "full", data["senderKind"] as? String == "bot",
              let senderID = data["senderId"] as? String, !senderID.isEmpty,
              let owner = data["recipientMemberId"] as? String, !owner.isEmpty,
              let conversation = data["conversationId"] as? String, !conversation.isEmpty,
              !content.title.isEmpty,
              let url = Bundle.main.url(forResource: "RecordingBot", withExtension: "png"),
              let image = try? Data(contentsOf: url) else {
            handler(content)
            return
        }

        // Keep the server's complete title (including task context) and never fetch private files.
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
        lock.lock()
        original = content
        pending = handler
        lock.unlock()
        interaction.donate { error in
            self.finish(error == nil ? try? content.updating(from: intent) : nil)
        }
    }

    override func serviceExtensionTimeWillExpire() {
        finish(nil)
    }

    private func finish(_ updated: UNNotificationContent?) {
        lock.lock()
        let handler = pending
        let content = updated ?? original
        pending = nil
        original = nil
        lock.unlock()
        if let content { handler?(content) }
    }
}
