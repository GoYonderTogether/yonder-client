import Foundation
import Tauri

private struct Stage: Decodable {
  let id: String
  let number: Int
  let data: String
}

private struct Cancel: Decodable { let id: String }

final class BackgroundTasksPlugin: Plugin {
  private let media = DeviceMedia()

  @objc func deviceMedia(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(MediaRequest.self) else { return invoke.resolve(TransferStatus.failed) }
    DispatchQueue.main.async {
      self.media.run(args, presenter: self.manager.viewController) { invoke.resolve($0) }
    }
  }

  private let transfers: TransferQueue

  override init() {
    let activity = TransferActivity()
    let configuration = URLSessionConfiguration.background(
      withIdentifier: (Bundle.main.bundleIdentifier ?? "yonder") + ".attachment-transfer")
    // Let the OS finish while suspended. The app reconciles on resume, never on a silent relaunch.
    configuration.sessionSendsLaunchEvents = false
    configuration.isDiscretionary = false
    let root = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("attachment-transfer")
    transfers = TransferQueue(root: root, configuration: configuration, progress: activity.update)
    super.init()
  }

  @objc func stage(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(Stage.self) else { return invoke.resolve(TransferStatus.failed) }
    transfers.stage(id: args.id, number: args.number, base64: args.data) { invoke.resolve($0) }
  }

  @objc func run(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(TransferPlan.self) else { return invoke.resolve(TransferStatus.failed) }
    transfers.run(args) { invoke.resolve($0) }
  }

  @objc func cancel(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(Cancel.self) else { return invoke.resolve(TransferStatus.failed) }
    transfers.cancel(id: args.id) { invoke.resolve($0) }
  }
}

@_cdecl("init_plugin_background_tasks")
public func initBackgroundTasksPlugin() -> Plugin { BackgroundTasksPlugin() }
