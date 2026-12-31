import AVFoundation
import UIKit

struct MediaRequest: Decodable {
  let action, id: String
  let source, output, name, audio: String?
  let start, end: Double?
}

private typealias Reply = (TransferStatus) -> Void

// All lifecycle state lives on the main queue. No persistent background mode.
final class DeviceMedia: NSObject, UIDocumentPickerDelegate {
  private var leases: [String: UIBackgroundTaskIdentifier] = [:]
  private var encoders: [String: AVAssetExportSession] = [:]
  private var saving: (String, URL, UIDocumentPickerViewController, Reply)?

  private func finish(_ id: String) {
    if let (owner, _, picker, _) = saving, id == owner {
      picker.dismiss(animated: false)
      saved(.cancelled)
    }
    encoders.removeValue(forKey: id)?.cancelExport()
    if let lease = leases.removeValue(forKey: id), lease != .invalid {
      UIApplication.shared.endBackgroundTask(lease)
    }
  }

  private func file(_ path: String?) -> URL? {
    guard let path, let root = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else { return nil }
    let url = URL(fileURLWithPath: path).resolvingSymlinksInPath()
    return url.path.hasPrefix(root.resolvingSymlinksInPath().appendingPathComponent("link-media-v1").path + "/") ? url : nil
  }

  func run(_ request: MediaRequest, presenter: UIViewController?, reply: @escaping (TransferStatus) -> Void) {
    let id = request.id
    switch request.action {
    case "begin":
      let lease = UIApplication.shared.beginBackgroundTask(withName: "Yonder media") { [weak self] in
        self?.finish(id)
      }
      leases[id] = lease
      return reply(.ok)
    case "active": return reply(leases[id] == nil ? .expired : .ok)
    case "finish": finish(id); return reply(.ok)
    default: break
    }
    guard let source = file(request.source) else { return reply(.failed) }
    if request.action == "export" {
      guard leases[id] != nil, let name = request.name,
            name.hasPrefix("小未-") || name.hasPrefix("Yonder-"), !name.contains("/"),
            saving == nil, let presenter, presenter.viewIfLoaded?.window != nil,
            presenter.presentedViewController == nil, UIApplication.shared.applicationState == .active
      else { return reply(.failed) }
      let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
      let copy = folder.appendingPathComponent(name)
      do {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        try FileManager.default.linkItem(at: source, to: copy)
      } catch {
        try? FileManager.default.removeItem(at: folder)
        return reply(.failed)
      }
      let picker: UIDocumentPickerViewController
      if #available(iOS 14, *) {
        picker = UIDocumentPickerViewController(forExporting: [copy], asCopy: true)
      } else {
        picker = UIDocumentPickerViewController(url: copy, in: .exportToService)
      }
      saving = (id, folder, picker, reply)
      picker.delegate = self
      presenter.present(picker, animated: true)
      return
    }
    guard leases[id] != nil, let output = file(request.output), let start = request.start, let end = request.end,
          start >= 0, start < end, end <= 86400, request.audio == nil else { return reply(.unsupported) }
    let asset = AVURLAsset(url: source)
    let from = CMTime(seconds: start, preferredTimescale: 600)
    if request.action == "frame" {
      DispatchQueue.global(qos: .userInitiated).async {
        let frame = AVAssetImageGenerator(asset: asset)
        frame.appliesPreferredTrackTransform = true
        frame.maximumSize = CGSize(width: 2048, height: 2048)
        frame.requestedTimeToleranceBefore = .zero
        frame.requestedTimeToleranceAfter = CMTime(seconds: 0.1, preferredTimescale: 600)
        let image = try? frame.copyCGImage(at: from, actualTime: nil)
        let data = image.flatMap { UIImage(cgImage: $0).jpegData(compressionQuality: 0.92) }
        DispatchQueue.main.async {
          guard self.leases[id] != nil, let data else { return reply(.failed) }
          do { try data.write(to: output, options: .atomic); reply(.ok) } catch { reply(.failed) }
        }
      }
      return
    }
    let audio = request.action == "audio"
    guard audio || request.action == "clip",
          let encoder = AVAssetExportSession(asset: asset, presetName: audio ? AVAssetExportPresetAppleM4A : AVAssetExportPreset1280x720)
    else { return reply(.unsupported) }
    if !audio {
      encoder.timeRange = CMTimeRange(start: from, duration: CMTime(seconds: end-start, preferredTimescale: 600))
    }
    encoder.outputFileType = audio ? .m4a : .mp4
    encoder.outputURL = output
    encoders[id] = encoder
    encoder.exportAsynchronously {
      DispatchQueue.main.async {
        self.encoders.removeValue(forKey: id)
        reply(encoder.status == .completed && self.leases[id] != nil ? .ok : .failed)
      }
    }
  }

  private func saved(_ status: TransferStatus) {
    guard let (_, folder, _, reply) = saving else { return }
    saving = nil
    try? FileManager.default.removeItem(at: folder)
    reply(status)
  }
  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { saved(.cancelled) }
  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    guard let url = urls.first else { return saved(.cancelled) }
    saved(TransferStatus("ok", body: url.lastPathComponent))
  }
}
