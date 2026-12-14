import ActivityKit
import ImageIO
import SwiftUI
import WidgetKit

private struct RecordingAvatar: View {
  let data: Data?
  let size: CGFloat

  // Only decode a single bounded JPEG supplied by the host. The classic portrait
  // is in the signed extension so it remains available when the phone is locked.
  private func source() -> CGImageSource? {
    if let data, data.count <= 1_900,
       let image = CGImageSourceCreateWithData(data as CFData, nil),
       CGImageSourceGetType(image) as String? == "public.jpeg",
       CGImageSourceGetCount(image) == 1,
       let props = CGImageSourceCopyPropertiesAtIndex(image, 0, nil) as? [CFString: Any],
       let width = props[kCGImagePropertyPixelWidth] as? Int,
       (1...64).contains(width), width == props[kCGImagePropertyPixelHeight] as? Int {
      return image
    }
    guard let url = Bundle.main.url(forResource: "RecordingBot", withExtension: "png") else { return nil }
    return CGImageSourceCreateWithURL(url as CFURL, nil)
  }

  var body: some View {
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceThumbnailMaxPixelSize: Int(size * 3),
      kCGImageSourceCreateThumbnailWithTransform: true
    ]
    Group {
      if let source = source(), let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) {
        Image(decorative: image, scale: 3).resizable().scaledToFill()
      } else {
        Image("RecordingBot").resizable().scaledToFill()
      }
    }
    .frame(width: size, height: size)
    .clipShape(Circle())
    .overlay(Circle().strokeBorder(.white.opacity(0.32), lineWidth: 0.7))
    .accessibilityHidden(true)
  }
}

private struct RecordingTime: View {
  let state: RecordingActivityAttributes.ContentState

  var body: some View {
    Group {
      if let seconds = state.pausedSeconds {
        Text(Duration.seconds(seconds).formatted(.time(pattern: .hourMinuteSecond)))
      } else {
        Text(timerInterval: state.startedAt...state.startedAt.addingTimeInterval(7200), countsDown: false)
      }
    }
    .monospacedDigit()
    .lineLimit(1)
    .minimumScaleFactor(0.7)
  }
}

@main
struct RecordingWidget: Widget {
  private let url = URL(string: "\(Bundle.main.bundleIdentifier ?? "")://open")
  private func label(_ state: RecordingActivityAttributes.ContentState) -> String {
    let chinese = state.chinese ?? (Locale.preferredLanguages.first?.hasPrefix("zh") == true)
    if state.pausedSeconds != nil { return chinese ? "录音已暂停" : "Paused" }
    switch state.input {
    case .recovering: return chinese ? "正在恢复录音" : "Reconnecting mic"
    case .silent: return chinese ? "未检测到声音" : "No audio detected"
    case .fallback: return chinese ? "内置麦克风录音中" : "Built-in mic active"
    case nil: return chinese ? "录音中" : "Recording"
    }
  }

  private func mark(_ state: RecordingActivityAttributes.ContentState) -> some View {
    let icon: String
    let color: Color
    if state.pausedSeconds != nil {
      icon = "pause.fill"; color = .gray
    } else {
      switch state.input {
      case .recovering: icon = "arrow.clockwise"; color = .orange
      case .silent: icon = "mic.slash.fill"; color = .orange
      case .fallback: icon = "mic.fill"; color = .red
      case nil: icon = "waveform"; color = .red
      }
    }
    return Image(systemName: icon)
      .foregroundStyle(color)
      .accessibilityLabel(label(state))
  }

  var body: some WidgetConfiguration {
    ActivityConfiguration(for: RecordingActivityAttributes.self) { context in
      HStack(spacing: 12) {
        RecordingAvatar(data: context.state.avatar, size: 48)
        VStack(alignment: .leading, spacing: 4) {
          HStack(spacing: 8) {
            Text("Yonder").font(.headline)
            Text(label(context.state)).font(.subheadline).foregroundStyle(.white.opacity(0.85))
          }
          .lineLimit(1)
          .minimumScaleFactor(0.76)
          RecordingTime(state: context.state).font(.title3.weight(.medium))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        mark(context.state).font(.title2.weight(.semibold))
      }
      .padding()
      .foregroundStyle(.white)
      .activityBackgroundTint(.black)
      .activitySystemActionForegroundColor(.white)
      .widgetURL(url)
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          HStack(spacing: 5) {
            RecordingAvatar(data: context.state.avatar, size: 28)
            Text("Yonder").lineLimit(1).minimumScaleFactor(0.8)
          }
          .font(.subheadline.weight(.medium))
          .padding(.leading, 6)
        }
        DynamicIslandExpandedRegion(.trailing) {
          RecordingTime(state: context.state).multilineTextAlignment(.trailing).padding(.trailing, 6)
        }
        // Longer microphone messages use the full width below the camera cutout.
        DynamicIslandExpandedRegion(.bottom) {
          HStack(spacing: 8) {
            mark(context.state)
            Text(label(context.state)).font(.headline).lineLimit(1).minimumScaleFactor(0.8)
          }
          .padding(.vertical, 4)
        }
      } compactLeading: {
        HStack(spacing: 4) {
          RecordingAvatar(data: context.state.avatar, size: 20)
          mark(context.state).font(.caption.weight(.semibold))
        }
      } compactTrailing: {
        RecordingTime(state: context.state).font(.caption2).frame(width: 49)
      } minimal: {
        if context.state.pausedSeconds != nil || context.state.input != nil {
          mark(context.state)
        } else {
          RecordingAvatar(data: context.state.avatar, size: 20)
        }
      }
      .widgetURL(url)
    }
  }
}
