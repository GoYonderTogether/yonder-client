import ImageIO
import Intents
import MapKit
import UIKit
import UniformTypeIdentifiers

final class ShareViewController: UIViewController, UITableViewDataSource, UITableViewDelegate, UISearchBarDelegate {
    private let search = UISearchBar()
    private let chats = UITableView()
    private let nextButton = UIButton(type: .system)
    private let recipients = UITextView()
    private var all: [ShareRecipient] = []
    private var visible: [ShareRecipient] = []
    private var selected: [ShareRecipient] = []
    private var multiple = false
    private var confirming = false
    private var ready = false
    private var suggested: String?
    private var offline = false

    private let sender = UIButton(type: .custom)
    private let cancel = UIButton(type: .custom)
    private let heading = UILabel()
    private let status = UILabel()
    private let spacer = UIView()
    private let preview = UITextView()
    private lazy var previewHeight = preview.heightAnchor.constraint(equalToConstant: 48)
    private let note = UITextField()
    private let staging = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    private let target = ShareDestination.current()
    private var text: [String] = []
    private var files: [ShareFile] = []
    private var completed = false
    private var loading: Task<Void, Never>?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        preferredContentSize = CGSize(width: 420, height: 340)
        sender.setTitle("发送", for: .normal)
        sender.isEnabled = false
        sender.addTarget(self, action: #selector(action), for: .touchUpInside)
        cancel.setTitle("取消", for: .normal)
        cancel.addTarget(self, action: #selector(back), for: .touchUpInside)
        heading.textAlignment = .center
        heading.font = .preferredFont(forTextStyle: .headline)
        heading.text = "选择聊天"
        for button in [sender, cancel] {
            button.titleLabel?.font = .preferredFont(forTextStyle: .body)
            button.setContentCompressionResistancePriority(.required, for: .horizontal)
            button.setTitleColor(.label, for: .normal)
            button.setTitleColor(.secondaryLabel, for: .highlighted)
            button.setTitleColor(.tertiaryLabel, for: .disabled)
            button.widthAnchor.constraint(equalToConstant: 60).isActive = true
        }
        heading.setContentHuggingPriority(.defaultLow, for: .horizontal)
        sender.setTitleColor(.systemBlue, for: .normal)
        status.font = .preferredFont(forTextStyle: .body)
        status.textColor = .label
        status.numberOfLines = 0
        status.textAlignment = .center
        status.isHidden = true
        spacer.heightAnchor.constraint(greaterThanOrEqualToConstant: 0).isActive = true
        previewHeight.priority = UILayoutPriority(749)
        previewHeight.isActive = true
        preview.isScrollEnabled = true
        let row = UIStackView(arrangedSubviews: [cancel, heading, sender])
        row.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
        preview.isEditable = false
        preview.font = .preferredFont(forTextStyle: .body)
        preview.text = "正在读取分享内容…"
        preview.backgroundColor = .secondarySystemBackground
        preview.layer.cornerRadius = 14
        preview.textContainerInset = UIEdgeInsets(top: 12, left: 9, bottom: 12, right: 9)
        note.borderStyle = .roundedRect
        note.placeholder = "想让它做什么？（选填）"
        note.returnKeyType = .done
        note.addTarget(self, action: #selector(dismissKeyboard), for: .editingDidEndOnExit)
        let noteHeight = note.heightAnchor.constraint(greaterThanOrEqualToConstant: 44)
        noteHeight.priority = .defaultHigh
        noteHeight.isActive = true
        search.placeholder = "搜索聊天"
        search.searchBarStyle = .minimal
        search.delegate = self
        chats.dataSource = self
        chats.delegate = self
        chats.keyboardDismissMode = .onDrag
        chats.rowHeight = UITableView.automaticDimension
        nextButton.addTarget(self, action: #selector(confirm), for: .touchUpInside)
        recipients.isEditable = false
        recipients.font = .preferredFont(forTextStyle: .headline)
        recipients.heightAnchor.constraint(equalToConstant: 72).isActive = true
        let stack = UIStackView(arrangedSubviews: [row, status, search, chats, nextButton, recipients, preview, note, spacer])
        stack.axis = .vertical
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 8),
            stack.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -16),
            stack.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor, constant: -16)
        ])
        guard let target, YonderShareDelivery.root != nil else {
            finish("请先打开 Yonder 并登录，再重新分享。")
            return
        }
        suggested = (extensionContext?.intent as? INSendMessageIntent)?.conversationIdentifier
        render()
        status.text = "正在读取聊天…"
        status.isHidden = false
        let items = extensionContext?.inputItems as? [NSExtensionItem] ?? []
        loading = Task {
            do {
                try FileManager.default.createDirectory(at: staging, withIntermediateDirectories: true)
                for item in items {
                    if let value = item.attributedContentText?.string { add(value) }
                    for provider in item.attachments ?? [] {
                        try Task.checkCancellation()
                        switch try await SharedPart.read(provider, staging: staging) {
                        case .text(let value): add(value)
                        case .file(let file): files.append(file)
                        }
                    }
                }
                guard !text.isEmpty || !files.isEmpty else { throw ShareFailure.invalid }
                guard files.count <= 10 else { throw ShareFailure.tooLarge }
                preview.text = (text + files.map { "\($0.name) · \(ByteCountFormatter.string(fromByteCount: Int64($0.size), countStyle: .file))" }).joined(separator: "\n\n")
                view.setNeedsLayout()
                ready = true
                do {
                    all = try await ShareClient.recipients(target)
                } catch let error as URLError where [.notConnectedToInternet, .timedOut, .cannotFindHost, .networkConnectionLost].contains(error.code) && suggested == nil {
                    offline = true
                    all = [ShareRecipient(id: target.conversationId, name: target.botName, detail: "Bot", isBot: true)]
                } catch {
                    finish("无法读取聊天。请打开 Yonder 检查登录状态后重试。")
                    return
                }
                guard !Task.isCancelled, ShareDestination.current()?.identifier == target.identifier,
                      ShareDestination.current()?.baseURL == target.baseURL else {
                    finish("账号已变化，请重新分享。")
                    return
                }
                if let suggested {
                    guard let match = all.first(where: { "\(target.accountId):\($0.id)" == suggested }) else {
                        finish("这条分享建议已失效。请重新选择 Yonder。")
                        return
                    }
                    selected = [match]
                    confirm()
                } else {
                    visible = all
                    render()
                    chats.reloadData()
                }
            } catch ShareFailure.tooLarge {
                finish("每次最多分享 10 个文件，单个文件不能超过 50 MB。")
            } catch {
                finish("有内容无法读取。请改为分享链接、文字或文件。")
            }
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        guard !preview.isHidden, preview.bounds.width > 0 else { return }
        let fitting = preview.sizeThatFits(CGSize(width: preview.bounds.width, height: .greatestFiniteMagnitude))
        let height = min(300, max(48, ceil(fitting.height)))
        if height != previewHeight.constant { previewHeight.constant = height }
    }

    private func add(_ string: String) {
        let value = string.trimmingCharacters(in: .whitespacesAndNewlines)
        if !value.isEmpty && !text.contains(value) { text.append(value) }
    }

    @objc private func dismissKeyboard() { note.resignFirstResponder() }

    @objc private func close() {
        loading?.cancel()
        try? FileManager.default.removeItem(at: staging)
        if completed {
            extensionContext?.completeRequest(returningItems: nil)
        } else {
            extensionContext?.cancelRequest(withError: CocoaError(.userCancelled))
        }
    }

    private func finish(_ message: String) {
        preferredContentSize = CGSize(width: 420, height: 156)
        for child in [preview, search, chats, nextButton, recipients] { child.isHidden = true }
        spacer.isHidden = false
        confirming = false
        status.text = message
        status.isHidden = false
        heading.text = "Yonder"
        cancel.setTitle("关闭", for: .normal)
        cancel.isEnabled = true
        sender.isEnabled = false
        sender.alpha = 0
        note.isHidden = true
    }

    private func render() {
        preferredContentSize = CGSize(width: 420, height: confirming ? 420 : 620)
        heading.text = confirming ? "发送给" : "选择聊天"
        sender.setTitle(confirming ? "发送" : (multiple ? "取消" : "多选"), for: .normal)
        sender.isEnabled = ready && !all.isEmpty
        cancel.setTitle(confirming && suggested == nil ? "返回" : "关闭", for: .normal)
        search.isHidden = confirming
        chats.isHidden = confirming
        nextButton.isHidden = confirming || !multiple
        nextButton.setTitle("下一步（\(selected.count)）", for: .normal)
        nextButton.isEnabled = !selected.isEmpty
        for child in [recipients, preview, note, spacer] { child.isHidden = !confirming }
        status.text = offline ? "当前离线，仅显示上次确认的主 Bot。" : (visible.isEmpty && !confirming ? "没有可选的聊天" : nil)
        status.isHidden = status.text == nil
    }

    @objc private func action() {
        if confirming { send(); return }
        multiple.toggle()
        selected.removeAll()
        chats.reloadData()
        render()
    }

    @objc private func back() {
        guard confirming, suggested == nil else { close(); return }
        note.resignFirstResponder()
        confirming = false
        if !multiple { selected.removeAll() }
        render()
    }

    @objc private func confirm() {
        guard !selected.isEmpty else { return }
        search.resignFirstResponder()
        confirming = true
        recipients.text = selected.map { "\($0.name)（\($0.detail)）" }.joined(separator: "、")
        note.placeholder = selected.allSatisfy(\.isBot) ? "想让它做什么？（选填）" : "留言（选填）"
        render()
    }

    func searchBar(_ searchBar: UISearchBar, textDidChange searchText: String) {
        visible = all.filter { searchText.isEmpty || $0.name.localizedCaseInsensitiveContains(searchText)
            || $0.detail.localizedCaseInsensitiveContains(searchText) }
        chats.reloadData()
        render()
    }

    func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? {
        (search.text ?? "").isEmpty ? "最近聊天" : "搜索结果"
    }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { visible.count }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let item = visible[indexPath.row]
        let cell = tableView.dequeueReusableCell(withIdentifier: "chat") ?? UITableViewCell(style: .subtitle, reuseIdentifier: "chat")
        var row = cell.defaultContentConfiguration()
        row.text = item.name
        row.secondaryText = item.detail
        row.image = multiple ? UIImage(systemName: selected.contains(item) ? "checkmark.circle.fill" : "circle") : nil
        cell.contentConfiguration = row
        return cell
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: false)
        let item = visible[indexPath.row]
        if !multiple { selected = [item]; confirm(); return }
        if let index = selected.firstIndex(of: item) { selected.remove(at: index) } else { selected.append(item) }
        tableView.reloadRows(at: [indexPath], with: .none)
        render()
    }

    private func send() {
        guard sender.isEnabled, let target else { return }
        sender.isEnabled = false
        cancel.isEnabled = false
        note.isEnabled = false
        isModalInPresentation = true
        heading.text = "正在发送…"
        Task {
            var failed = [String]()
            var pending = [String]()
            var queued: [(ShareRecipient, ShareJob, URL)] = []
            // Persist every confirmed recipient before awaiting a network request.
            for chat in selected {
                let job = ShareJob.make(for: chat, target: target, note: note.text ?? "", text: text, files: files)
                do { queued.append((chat, job, try YonderShareDelivery.enqueue(job, staging: staging, originals: files))) }
                catch { failed.append(chat.name) }
            }
            for (chat, job, folder) in queued {
                do { try await YonderShareDelivery.deliver(job, folder: folder) }
                catch ShareFailure.pending { pending.append(chat.name) }
                catch { failed.append(chat.name) }
            }
            completed = !queued.isEmpty
            if failed.isEmpty && pending.isEmpty { close(); return }
            var messages = [String]()
            if !failed.isEmpty { messages.append("未发送：\(failed.joined(separator: "、"))。请核对聊天和内容后重新分享。") }
            if !pending.isEmpty { messages.append("尚未确认送达：\(pending.joined(separator: "、"))。联网后打开 Yonder 将自动续发。") }
            finish(messages.joined(separator: "\n"))
        }
    }
}

private enum SharedPart {
    case text(String), file(ShareFile)

    static func read(_ provider: NSItemProvider, staging: URL) async throws -> SharedPart {
        let identifiers = provider.registeredTypeIdentifiers
        let types = identifiers.compactMap { UTType($0) }
        let isFile = identifiers.contains(UTType.fileURL.identifier)
        if !isFile, provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
            let url: URL? = await withCheckedContinuation { continuation in
                provider.loadItem(forTypeIdentifier: UTType.url.identifier, options: nil) { value, _ in
                    if let data = value as? Data {
                        continuation.resume(returning: URL(dataRepresentation: data, relativeTo: nil))
                    } else if let string = value as? String {
                        continuation.resume(returning: URL(string: string))
                    } else { continuation.resume(returning: value as? URL) }
                }
            }
            if let url, url.scheme != nil, !url.isFileURL { return .text(url.absoluteString) }
        }
        if identifiers.contains(MKMapItemTypeIdentifier) {
            let place: MKMapItem? = await withCheckedContinuation { continuation in
                provider.loadObject(ofClass: MKMapItem.self) { value, _ in continuation.resume(returning: value as? MKMapItem) }
            }
            if let place, CLLocationCoordinate2DIsValid(place.placemark.coordinate) {
                let coordinate = place.placemark.coordinate
                return .text("\(place.name ?? "地点")\nhttps://maps.apple.com/?ll=\(coordinate.latitude),\(coordinate.longitude)")
            }
        }
        // UIActivityViewController can expose one NSString twice (attributedContentText
        // and public.text). Read the string, not an archived object as a .txt attachment.
        // Preserve explicit file shares, including text files with a real filename.
        let namedFile = !(provider.suggestedName.map { ($0 as NSString).pathExtension } ?? "").isEmpty
        if !isFile, !namedFile, let type = types.first(where: { $0 == .text || $0.conforms(to: .plainText) }) {
            let value: String? = await withCheckedContinuation { continuation in
                provider.loadItem(forTypeIdentifier: type.identifier, options: nil) { object, _ in
                    if let string = object as? String { continuation.resume(returning: string) }
                    else if let text = object as? NSAttributedString { continuation.resume(returning: text.string) }
                    else if let data = object as? Data {
                        if data.starts(with: "bplist00".utf8), data.count <= 256 * 1024,
                           let string = try? NSKeyedUnarchiver.unarchivedObject(ofClass: NSString.self, from: data) {
                            continuation.resume(returning: string as String)
                        } else {
                            let encoding: String.Encoding = type == .utf16PlainText ? .utf16 : .utf8
                            continuation.resume(returning: String(data: data, encoding: encoding))
                        }
                    } else { continuation.resume(returning: nil) }
                }
            }
            if let value { return .text(value) }
            if provider.canLoadObject(ofClass: NSString.self) {
                let string: String? = await withCheckedContinuation { continuation in
                    provider.loadObject(ofClass: NSString.self) { value, _ in continuation.resume(returning: value as? String) }
                }
                if let string { return .text(string) }
            }
        }
        if !isFile, provider.canLoadObject(ofClass: NSURL.self) {
            let url: URL? = await withCheckedContinuation { continuation in
                provider.loadObject(ofClass: NSURL.self) { value, _ in continuation.resume(returning: value as? URL) }
            }
            if let url, !url.isFileURL { return .text(url.absoluteString) }
        }
        // public.file-url is a pointer. Its data/file representation contains the URL
        // bytes, not the shared document. Consume the system grant inside the callback.
        if isFile {
            return try await withCheckedThrowingContinuation { continuation in
                provider.loadItem(forTypeIdentifier: UTType.fileURL.identifier, options: nil) { value, _ in
                    do {
                        guard let url = value as? URL, url.isFileURL else { throw ShareFailure.invalid }
                        let scoped = url.startAccessingSecurityScopedResource()
                        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                        let type = UTType(filenameExtension: url.pathExtension) ?? .data
                        continuation.resume(returning: try copy(url, type: type, name: url.lastPathComponent, to: staging))
                    } catch { continuation.resume(throwing: error) }
                }
            }
        }
        let fileTypes = types.filter { $0.conforms(to: .data) && !$0.conforms(to: .url) }
        guard let type = fileTypes.first(where: { $0.preferredFilenameExtension != nil }) ?? fileTypes.first
        else { throw ShareFailure.invalid }
        let suggestedName = provider.suggestedName
        return try await withCheckedThrowingContinuation { continuation in
            provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
                do {
                    guard let url else { throw ShareFailure.invalid }
                    let actual = type == .data ? UTType(filenameExtension: url.pathExtension) ?? .data : type
                    continuation.resume(returning: try copy(url, type: actual, name: suggestedName ?? url.lastPathComponent, to: staging))
                } catch { continuation.resume(throwing: error) }
            }
        }
    }

    private static func copy(_ url: URL, type: UTType, name: String, to staging: URL) throws -> SharedPart {
        let values = try url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey, .isSymbolicLinkKey])
        guard values.isRegularFile == true, values.isSymbolicLink != true,
              let size = values.fileSize, size > 0 else { throw ShareFailure.invalid }
        guard size <= 50 * 1024 * 1024 else { throw ShareFailure.tooLarge }
        var filename = (name as NSString).lastPathComponent
        // The system image picker can vend an extensionless temporary file named
        // "Image". Read its format from the header without decoding the bitmap.
        var actual = type
        if (filename as NSString).pathExtension.isEmpty || type.conforms(to: .image),
           let source = CGImageSourceCreateWithURL(url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary),
           let identifier = CGImageSourceGetType(source), let detected = UTType(identifier as String),
           detected.conforms(to: .image) {
            actual = detected
        }
        if (filename as NSString).pathExtension.isEmpty, let ext = actual.preferredFilenameExtension { filename += "." + ext }
        let mime = filename.lowercased().hasSuffix(".eml") ? "message/rfc822" : actual.preferredMIMEType ?? "application/octet-stream"
        let file = ShareFile(name: filename, mimeType: mime, nonce: UUID(), size: size)
        try FileManager.default.copyItem(at: url, to: staging.appendingPathComponent(file.nonce.uuidString))
        return .file(file)
    }
}
