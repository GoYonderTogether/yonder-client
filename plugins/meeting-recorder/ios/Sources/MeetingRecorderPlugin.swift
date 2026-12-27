import AVFoundation
import Foundation
import Tauri
import UIKit

private struct OwnerArgs: Decodable { let ownerId: String? }
private struct StartArgs: Decodable {
  let ownerId: String
  let title: String
  let conversationId: String?
  let separateSpeakers: Bool?
  let transportMode: String?
  let backup: BackupSource?
}
private struct StopArgs: Decodable { let ownerId: String; let recordingId: String }
private struct AvatarArgs: Decodable {
  let ownerId: String
  let recordingId: String
  let conversationId: String
  let avatar: [UInt8]
}
private struct InputArgs: Decodable { let ownerId: String; let recordingId: String; let inputId: String }
private struct ReadArgs: Decodable { let ownerId: String; let recordingId: String; let segmentIndex: Int }
private struct PreviewArgs: Decodable {
  let ownerId: String
  let recordingId: String
  let readerId: String
  let release: Bool
}

final class MeetingRecorderPlugin: Plugin {
  private let queue = DispatchQueue(label: "net.yonder.meeting-recorder")
  private let activity = RecordingActivity()
  private var owner: String?
  private var store: RecordingStore?
  private var cachedRecordings: [MeetingRecording]?
  private var interruptedRecording: (ownerId: String, recordingId: String)?
  private var engine: AVAudioEngine?
  private var active: MeetingRecording?
  private var portrait = RecordingPortrait()
  private var pending = Data()
  private var preview: PreviewPcm?
  private var previewTail: (recordingId: String, pcm: PreviewPcm)?
  private var audioLevel: Float = 0
  private var paused = false
  private var health = CaptureHealth()
  private var watchdog: DispatchSourceTimer?
  private var inputId: String?
  private var inputChange = InputChange()
  private var observers: [NSObjectProtocol] = []

  override init() {
    super.init()
    activity.end() // Remove an interrupted session after process death.
    let center = NotificationCenter.default
    observers.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: nil) { [weak self] note in
      guard let rawType = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
            let type = AVAudioSession.InterruptionType(rawValue: rawType) else { return }
      switch type {
      case .began:
        self?.handleInterruptionBegan()
      case .ended:
        let rawOptions = note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
        let options = AVAudioSession.InterruptionOptions(rawValue: rawOptions)
        self?.handleInterruptionEnded(shouldResume: options.contains(.shouldResume))
      @unknown default:
        break
      }
    })
    observers.append(center.addObserver(forName: .AVAudioEngineConfigurationChange, object: nil, queue: nil) { [weak self] note in
      self?.queue.async {
        guard let self = self, let engine = self.engine, (note.object as? AVAudioEngine) === engine else { return }
        try? self.reconcileInput()
      }
    })
    observers.append(center.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: nil) { [weak self] _ in
      self?.queue.async { try? self?.reconcileInput() }
    })
    observers.append(center.addObserver(forName: UIApplication.willTerminateNotification, object: nil, queue: nil) { [weak self] _ in
      self?.queue.sync { try? self?.finish(state: "interrupted", reason: "application_terminated") }
    })
  }

  private func storage() throws -> RecordingStore {
    if let store = store { return store }
    let directory = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
    let result = try RecordingStore(root: directory.appendingPathComponent("meeting-recorder", isDirectory: true))
    store = result
    return result
  }

  private func requireOwner(_ requested: String?) throws -> String {
    guard let requested = requested, owner == requested else { throw RecorderFailure.wrongOwner }
    return requested
  }

  private func state(_ requested: String?, restored: [MeetingRecording]? = nil) throws -> JsonObject {
    guard let requested = requested else { return ["supported": true, "activeId": NSNull(), "audioLevel": 0, "recordings": []] }
    _ = try requireOwner(requested)
    try reconcileInput()
    var records: [MeetingRecording]
    if active != nil, let cached = cachedRecordings {
      records = cached
    } else {
      let loaded = try restored ?? storage().list(owner: requested, recover: true, activeId: active?.id)
      cachedRecordings = active != nil ? loaded : nil
      records = loaded
    }
    if var current = active {
      current.durationMs = current.savedDurationMs + pending.count * 1000 / (current.sampleRate * 2)
      records = records.map { $0.id == current.id ? current : $0 }
    }
    let data = try JSONEncoder().encode(records)
    return ["supported": true, "activeId": active?.id as Any? ?? NSNull(), "audioLevel": active == nil ? 0 : audioLevel, "paused": paused, "pauseSupported": true,
      "inputRecovering": active != nil && !paused && inputChange.pending,
      "inputFallback": active != nil && health.fallback, "audioSilent": active != nil && !paused && health.silent,
      "inputSelectionSupported": active != nil || AVAudioSession.sharedInstance().availableInputs?.isEmpty == false,
      "recordings": try JSONSerialization.jsonObject(with: data)]
  }

  private func respond(_ invoke: Invoke, work: @escaping () throws -> JsonObject) {
    queue.async {
      do { invoke.resolve(try work()) }
      catch RecorderFailure.inputUnavailable { invoke.reject("input_unavailable") }
      catch { invoke.reject("meeting_recorder_\(error)") }
    }
  }

  @objc func setOwner(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(OwnerArgs.self)
    respond(invoke) {
      if args.ownerId != self.owner {
        try self.finish(state: "ended", reason: nil)
        self.previewTail = nil
        self.cachedRecordings = nil
        self.interruptedRecording = nil
        let restored = try args.ownerId.map { try self.storage().list(owner: $0, recover: true) }
        self.owner = args.ownerId
        return try self.state(args.ownerId, restored: restored)
      }
      return try self.state(args.ownerId)
    }
  }

  @objc func getState(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(OwnerArgs.self)
    respond(invoke) { try self.state(args.ownerId) }
  }

  @objc func listInputs(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(StopArgs.self)
    respond(invoke) {
      _ = try self.requireOwner(args.ownerId)
      if let active = self.active {
        guard active.id == args.recordingId else { throw RecorderFailure.missingRecording }
      } else {
        _ = try self.storage().resumable(owner: args.ownerId, id: args.recordingId)
      }
      let session = AVAudioSession.sharedInstance()
      let inputs = session.availableInputs ?? []
      let actual = session.currentRoute.inputs.first?.uid
      let current = self.paused ? self.inputId : (self.active != nil && !self.inputChange.pending ? actual : nil)
      return ["currentId": inputs.first(where: { $0.uid == current })?.uid as Any? ?? NSNull(),
        "inputs": inputs.map { ["id": $0.uid, "label": $0.portName] }]
    }
  }

  @objc func setAvatar(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(AvatarArgs.self)
    respond(invoke) {
      guard self.owner == args.ownerId,
            self.portrait.update(owner: args.ownerId, id: args.recordingId, conversation: args.conversationId,
                                 bytes: args.avatar, active: self.active) else { return ["accepted": false] }
      self.refreshActivity()
      return ["accepted": true]
    }
  }

  @objc func setInput(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(InputArgs.self)
    queue.async {
      do {
        _ = try self.requireOwner(args.ownerId)
        guard !self.inputChange.pending else { invoke.reject("recording_busy"); return }
        let session = AVAudioSession.sharedInstance()
        guard session.availableInputs?.contains(where: { $0.uid == args.inputId }) == true else {
          invoke.reject("input_unavailable"); return
        }
        guard let active = self.active else { try self.resumeInterrupted(args, invoke: invoke); return }
        guard active.id == args.recordingId else { throw RecorderFailure.missingRecording }
        if self.inputId == args.inputId && session.currentRoute.inputs.first?.uid == args.inputId && self.engine != nil {
          self.health.fallback = false
          self.refreshActivity()
          invoke.resolve(try self.state(args.ownerId)); return
        }
        self.changeInput(to: args.inputId, fallback: self.inputId, manual: true) { success in
          guard success else { invoke.reject("input_unavailable"); return }
          do { invoke.resolve(try self.state(args.ownerId)) } catch { invoke.reject("meeting_recorder_\(error)") }
        }
      } catch { invoke.reject("meeting_recorder_\(error)") }
    }
  }

  private func builtIn(_ session: AVAudioSession) -> AVAudioSessionPortDescription? {
    session.availableInputs?.first { $0.portType == .builtInMic }
  }

  private func selectDefaultInput(_ session: AVAudioSession) {
    if let local = builtIn(session), (try? session.setPreferredInput(local)) != nil {
      inputId = local.uid
      return
    }
    inputId = session.currentRoute.inputs.first?.uid
    if let port = session.availableInputs?.first(where: { $0.uid == inputId }) {
      try? session.setPreferredInput(port)
    }
  }

  private func refreshActivity() {
    guard let record = active else { return }
    let elapsed = record.savedDurationMs + pending.count * 1000 / (record.sampleRate * 2)
    activity.update(elapsedMs: elapsed, paused: paused, inputRecovering: inputChange.pending,
                    inputFallback: health.fallback, audioSilent: health.silent, avatar: portrait.jpeg)
  }

  private func armWatchdog() {
    health.arm(now: ProcessInfo.processInfo.systemUptime)
    guard watchdog == nil else { return }
    let timer = DispatchSource.makeTimerSource(queue: queue)
    timer.schedule(deadline: .now() + 1, repeating: 1, leeway: .milliseconds(100))
    timer.setEventHandler { [weak self] in
      guard let self = self, self.active != nil, !self.paused, !self.inputChange.pending else { return }
      switch self.health.check(now: ProcessInfo.processInfo.systemUptime) {
      case .wait: break
      case .rebuild: try? self.reconcileInput(stalled: true)
      case .interrupt: try? self.finish(state: "interrupted", reason: "meeting_audio_capture_interrupted")
      }
    }
    watchdog = timer
    timer.resume()
  }

  private func reconcileInput(stalled: Bool = false) throws {
    guard active != nil, !inputChange.pending else { return }
    let session = AVAudioSession.sharedInstance()
    if paused {
      if session.currentRoute.inputs.first?.uid != inputId { discardEngine() }
      return
    }
    guard session.recordPermission == .granted else {
      try finish(state: "interrupted", reason: "microphone_denied")
      return
    }
    if inputId == nil && engine?.isRunning == true { selectDefaultInput(session) }
    if let selected = inputId {
      if !stalled && session.currentRoute.inputs.first?.uid == selected && engine?.isRunning == true { return }
      let local = builtIn(session)?.uid
      let targets = CaptureHealth.recoveryInputs(pinned: selected,
        available: session.availableInputs?.map { $0.uid } ?? [], builtIn: local)
      changeInput(to: stalled ? local ?? selected : targets[0], fallback: targets.dropFirst().first) { _ in }
    } else if stalled || engine?.isRunning != true {
      try finish(state: "interrupted", reason: "audio_configuration_changed")
    }
  }

  private func requestInput(_ id: String, change: UUID, completion: @escaping (Bool) -> Void) {
    let session = AVAudioSession.sharedInstance()
    let deadline = DispatchTime.now() + .seconds(2)
    var requested = false
    func verifyRoute() {
      guard inputChange.accepts(change) else { completion(false); return }
      if !requested, let port = session.availableInputs?.first(where: { $0.uid == id }) {
        do { try session.setPreferredInput(port); requested = true } catch { }
      }
      if requested && session.currentRoute.inputs.first?.uid == id {
        completion(true)
      } else if DispatchTime.now() < deadline {
        queue.asyncAfter(deadline: .now() + .milliseconds(50), execute: DispatchWorkItem(block: verifyRoute))
      } else {
        completion(false)
      }
    }
    verifyRoute()
  }

  private func changeInput(to selected: String, fallback: String?, manual: Bool = false, completion: @escaping (Bool) -> Void) {
    let session = AVAudioSession.sharedInstance()
    let change = inputChange.begin()
    refreshActivity()
    discardEngine()
    audioLevel = 0

    func request(_ id: String, restoring: Bool) {
      func fail() {
        if !restoring, let fallback = fallback, fallback != id {
          request(fallback, restoring: true)
        } else {
          inputChange.cancel()
          if !paused { try? finish(state: "interrupted", reason: "input_disconnected") }
          completion(false)
        }
      }
      requestInput(id, change: change) { ready in
        guard self.inputChange.accepts(change), let record = self.active else { completion(false); return }
        guard session.recordPermission == .granted else {
          try? self.finish(state: "interrupted", reason: "microphone_denied")
          completion(false)
          return
        }
        guard ready else { fail(); return }
        do {
          try self.installCapture(AVAudioEngine(), record: record, start: !self.paused)
          guard session.currentRoute.inputs.first?.uid == id else { self.discardEngine(); fail(); return }
          if manual && !restoring { self.health.fallback = false }
          else if !manual && id != self.inputId { self.health.fallback = true }
          self.inputId = id
          self.inputChange.cancel()
          self.refreshActivity()
          completion(!restoring)
        } catch { fail() }
      }
    }
    request(selected, restoring: false)
  }

  @objc func start(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(StartArgs.self)
    AVAudioSession.sharedInstance().requestRecordPermission { granted in
      guard granted else { invoke.reject("microphone_denied"); return }
      self.respond(invoke) {
        _ = try self.requireOwner(args.ownerId)
        guard self.active == nil, !self.inputChange.pending else { throw RecorderFailure.invalidAudio }
        let session = AVAudioSession.sharedInstance()
        try self.activateAudio(session)
        var started = false
        defer {
          if !started {
            if self.active != nil { try? self.finish(state: "interrupted", reason: "capture_start_failed") }
            else { self.deactivateAudio() }
          }
        }
        self.selectDefaultInput(session)
        let engine = AVAudioEngine()
        let node = engine.inputNode
        let format = node.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { throw RecorderFailure.invalidAudio }
        let rate = 16_000
        let record = try self.storage().create(
          owner: args.ownerId, title: args.title, rate: rate,
          conversationId: args.conversationId, separateSpeakers: args.separateSpeakers == true,
          transportMode: args.transportMode, backup: args.backup)
        self.cachedRecordings = nil
        self.interruptedRecording = nil
        self.active = record
        self.preview = record.transportMode == "live" ? PreviewPcm(readerId: "") : nil
        self.audioLevel = 0
        try self.installCapture(engine, record: record, start: true)
        let result = try self.state(args.ownerId)
        started = true
        self.armWatchdog()
        self.refreshActivity()
        return result
      }
    }
  }

  private func activateAudio(_ session: AVAudioSession) throws {
    try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetoothHFP])
    try session.setActive(true)
  }

  private func installCapture(_ engine: AVAudioEngine, record: MeetingRecording, start: Bool) throws {
    let node = engine.inputNode
    let format = node.outputFormat(forBus: 0)
    guard format.sampleRate > 0, format.channelCount > 0 else { throw RecorderFailure.invalidAudio }
    let pcm = try CapturePCM(format: format, rate: record.sampleRate)
    let live = record.transportMode == "live"
    let previewPcm = live && record.sampleRate != 16_000 ? try? CapturePCM(format: format, rate: 16_000) : nil
    self.engine = engine
    node.installTap(onBus: 0, bufferSize: 2048, format: format) { [weak recorder = self, weak engine] buffer, _ in
      let result = try? pcm.encode(buffer)
      let liveBytes = live ? (record.sampleRate == 16_000 ? result?.bytes : (try? previewPcm?.encode(buffer))?.bytes) : nil
      recorder?.queue.async {
        guard let recorder = recorder, let engine = engine, recorder.engine === engine, !recorder.paused else { return }
        if let inputId = recorder.inputId, AVAudioSession.sharedInstance().currentRoute.inputs.first?.uid != inputId {
          try? recorder.reconcileInput()
          return
        }
        guard let result = result else {
          try? recorder.finish(state: "interrupted", reason: "unsupported_audio_format")
          return
        }
        recorder.received(result.bytes, liveBytes: liveBytes, level: result.peak, id: record.id)
      }
    }
    if start {
      do { try engine.start() } catch { discardEngine(); throw error }
    }
  }

  private func discardEngine() {
    engine?.inputNode.removeTap(onBus: 0)
    engine?.stop()
    engine = nil
  }

  private func deactivateAudio() {
    watchdog?.cancel()
    watchdog = nil
    health = CaptureHealth()
    inputId = nil
    inputChange.cancel()
    let session = AVAudioSession.sharedInstance()
    try? session.setPreferredInput(nil)
    try? session.setActive(false, options: .notifyOthersOnDeactivation)
  }

  private func received(_ bytes: Data, liveBytes: Data?, level: Float, id: String) {
    guard var record = active, record.id == id, !paused else { return }
    let wasSilent = health.silent
    health.received(frames: bytes.count / 2, rate: record.sampleRate, zero: level < 1 / Float(32767),
                    now: ProcessInfo.processInfo.systemUptime)
    if wasSilent != health.silent { refreshActivity() }
    audioLevel = level
    let accepted = bytes.prefix(max(0, record.bytesFor(ms: record.remainingMs) - pending.count))
    if let liveBytes = liveBytes, preview != nil {
      let at = record.savedDurationMs + pending.count * 1000 / (record.sampleRate * 2)
      let previewBytes = accepted.count == bytes.count ? liveBytes.count : accepted.count / 2 * 16_000 / record.sampleRate * 2
      preview?.append(liveBytes.prefix(previewBytes), at: at)
    }
    pending.append(accepted)
    do {
      while record.remainingMs > 0 {
        let size = record.bytesFor(ms: min(4_000, record.remainingMs))
        guard pending.count >= size else { break }
        let chunk = Data(pending.prefix(size))
        // Consume once: the WAV may be durable even if the following manifest update fails.
        pending.removeFirst(size)
        try storage().append(chunk, to: &record)
        active = record
      }
      if record.remainingMs == 0 { try finish(state: "ended", reason: nil) }
    } catch {
      if active != nil {
        active = record
        try? finish(state: "interrupted", reason: "audio_storage_failed")
      }
    }
  }

  private func finish(state: String, reason: String?) throws {
    guard var record = active else {
      if inputChange.pending { deactivateAudio() }
      return
    }
    defer { deactivateAudio() }
    discardEngine()
    activity.end()
    portrait = RecordingPortrait()
    active = nil
    if let preview = preview, !preview.readerId.isEmpty { previewTail = (record.id, preview) }
    preview = nil
    paused = false
    let remaining = pending
    pending.removeAll()
    do {
      if record.remainingMs > 0 && remaining.count >= record.bytesFor(ms: 1) {
        try storage().append(remaining, to: &record)
      }
      record.state = state
      record.endedAt = RecordingStore.now
      record.error = reason
      try storage().save(record)
      cachedRecordings = nil
    } catch {
      record.state = "interrupted"
      record.endedAt = RecordingStore.now
      record.error = "audio_storage_failed"
      try? storage().save(record)
      cachedRecordings = nil
      throw error
    }
  }

  private func handleInterruptionBegan() {
    queue.async {
      let resumable = (self.active != nil && !self.paused)
        ? self.active.map { (ownerId: $0.ownerId, recordingId: $0.id) }
        : nil
      try? self.finish(state: "interrupted", reason: "audio_interrupted")
      if let resumable = resumable {
        self.interruptedRecording = resumable
      }
    }
  }

  private func handleInterruptionEnded(shouldResume: Bool) {
    queue.async {
      let pendingResume = self.interruptedRecording
      self.interruptedRecording = nil
      guard shouldResume, let pendingResume = pendingResume,
            self.owner == pendingResume.ownerId,
            self.active == nil, !self.inputChange.pending else { return }
      guard let record = try? self.storage().resumable(owner: pendingResume.ownerId, id: pendingResume.recordingId) else { return }
      let session = AVAudioSession.sharedInstance()
      guard (try? self.activateAudio(session)) != nil else { return }
      self.selectDefaultInput(session)
      if (try? self.continueCapture(record)) == nil {
        self.deactivateAudio()
      }
    }
  }

  @objc func pause(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(StopArgs.self)
    respond(invoke) {
      _ = try self.requireOwner(args.ownerId)
      guard var record = self.active, record.id == args.recordingId, !self.paused,
        self.engine != nil || self.inputChange.pending else { throw RecorderFailure.missingRecording }
      self.inputChange.cancel()
      self.watchdog?.cancel()
      self.watchdog = nil
      self.engine?.pause()
      self.paused = true
      self.audioLevel = 0
      if self.pending.count >= record.bytesFor(ms: 1) {
        let remaining = self.pending
        self.pending.removeAll()
        do { try self.storage().append(remaining, to: &record); self.active = record }
        catch { try? self.finish(state: "interrupted", reason: "audio_storage_failed"); throw error }
      }
      if record.remainingMs == 0 { try self.finish(state: "ended", reason: nil) }
      else { self.refreshActivity() }
      return try self.state(args.ownerId)
    }
  }

  /// Continues an interrupted recording into the same record. Nothing is written until the engine runs.
  private func resumeInterrupted(_ args: StopArgs) throws -> JsonObject {
    _ = try requireOwner(args.ownerId)
    guard active == nil, !inputChange.pending else { throw RecorderFailure.invalidAudio }
    let record = try storage().resumable(owner: args.ownerId, id: args.recordingId)
    let session = AVAudioSession.sharedInstance()
    try activateAudio(session)
    var started = false
    defer { if !started { deactivateAudio() } }
    selectDefaultInput(session)
    try continueCapture(record)
    started = true
    return try state(args.ownerId)
  }

  private func resumeInterrupted(_ args: InputArgs, invoke: Invoke) throws {
    let record = try storage().resumable(owner: args.ownerId, id: args.recordingId)
    let session = AVAudioSession.sharedInstance()
    try activateAudio(session)
    let change = inputChange.begin()
    requestInput(args.inputId, change: change) { ready in
      guard self.inputChange.accepts(change) else { invoke.reject("input_unavailable"); return }
      self.inputChange.cancel()
      guard ready else { self.deactivateAudio(); invoke.reject("input_unavailable"); return }
      self.inputId = args.inputId
      do { try self.continueCapture(record) }
      catch RecorderFailure.inputUnavailable { self.deactivateAudio(); invoke.reject("input_unavailable"); return }
      catch { self.deactivateAudio(); invoke.reject("meeting_recorder_\(error)"); return }
      do { invoke.resolve(try self.state(args.ownerId)) } catch { invoke.reject("meeting_recorder_\(error)") }
    }
  }

  private func continueCapture(_ interrupted: MeetingRecording) throws {
    var record = interrupted
    record.state = "recording"
    record.endedAt = nil
    record.error = nil
    self.active = record
    self.preview = record.transportMode == "live" ? PreviewPcm(readerId: "") : nil
    self.audioLevel = 0
    do {
      try installCapture(AVAudioEngine(), record: record, start: true)
      if let inputId = inputId, AVAudioSession.sharedInstance().currentRoute.inputs.first?.uid != inputId {
        throw RecorderFailure.inputUnavailable
      }
      try storage().save(record)
      cachedRecordings = nil
      interruptedRecording = nil
      armWatchdog()
      refreshActivity()
    } catch {
      discardEngine()
      active = nil
      preview = nil
      throw error
    }
  }

  @objc func resume(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(StopArgs.self)
    respond(invoke) {
      if self.active == nil { return try self.resumeInterrupted(args) }
      _ = try self.requireOwner(args.ownerId)
      guard let record = self.active, record.id == args.recordingId, self.paused,
        !self.inputChange.pending else { throw RecorderFailure.missingRecording }
      let session = AVAudioSession.sharedInstance()
      guard session.recordPermission == .granted else { throw RecorderFailure.inputUnavailable }
      if let selected = self.inputId, session.currentRoute.inputs.first?.uid != selected {
        guard let local = self.builtIn(session), local.uid == session.currentRoute.inputs.first?.uid,
              session.availableInputs?.contains(where: { $0.uid == selected }) != true else {
          throw RecorderFailure.inputUnavailable
        }
        try session.setPreferredInput(local)
        self.inputId = local.uid
        self.health.fallback = true
      }
      self.discardEngine()
      try self.installCapture(AVAudioEngine(), record: record, start: true)
      self.paused = false
      self.armWatchdog()
      self.refreshActivity()
      return try self.state(args.ownerId)
    }
  }

  @objc func stop(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(StopArgs.self)
    respond(invoke) {
      _ = try self.requireOwner(args.ownerId)
      self.interruptedRecording = nil
      if self.active == nil {
        if self.inputChange.pending { self.deactivateAudio() }
        try self.storage().conclude(owner: args.ownerId, id: args.recordingId)
        self.cachedRecordings = nil
        return try self.state(args.ownerId)
      }
      if let active = self.active, active.id != args.recordingId { throw RecorderFailure.missingRecording }
      try self.finish(state: "ended", reason: nil)
      return try self.state(args.ownerId)
    }
  }

  @objc func removeLocalRecording(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(StopArgs.self)
    respond(invoke) {
      _ = try self.requireOwner(args.ownerId)
      guard self.active == nil else { return ["removed": false] }
      let removed = try self.storage().removeEnded(owner: args.ownerId, id: args.recordingId)
      if removed { self.cachedRecordings = nil }
      return ["removed": removed]
    }
  }

  @objc func readAudio(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(ReadArgs.self)
    respond(invoke) {
      _ = try self.requireOwner(args.ownerId)
      let bytes = try self.storage().read(owner: args.ownerId, id: args.recordingId, index: args.segmentIndex)
      return ["bytes": bytes.map { Int($0) }]
    }
  }

  @objc func readPreviewAudio(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(PreviewArgs.self)
    respond(invoke) {
      _ = try self.requireOwner(args.ownerId)
      if self.previewTail?.recordingId == args.recordingId, self.previewTail?.pcm.readerId == args.readerId {
        if !args.release { return ["bytes": Array(self.previewTail?.pcm.take() ?? Data()).map(Int.init)] }
        self.previewTail = nil
        return ["bytes": []]
      }
      if args.release {
        if self.preview?.readerId == args.readerId { self.preview = nil }
        return ["bytes": []]
      }
      guard let active = self.active, active.id == args.recordingId, active.transportMode == "live" else {
        return ["bytes": []]
      }
      if self.preview?.readerId != args.readerId {
        if self.paused { return ["bytes": []] }
        if self.preview?.readerId.isEmpty == true { self.preview?.readerId = args.readerId }
        else { self.preview = PreviewPcm(readerId: args.readerId) }
      }
      return ["bytes": Array(self.preview?.take() ?? Data()).map(Int.init)]
    }
  }
}

// `public` is load-bearing: Xcode 27's linker only exports an external `@_cdecl` symbol when the
// Swift declaration is public. Without it the Rust side's extern `init_plugin_meeting_recorder`
// is undefined at link time (2026-12-10, first iOS build on the xcode-27 runner).
@_cdecl("init_plugin_meeting_recorder")
public func initPlugin() -> Plugin { MeetingRecorderPlugin() }
