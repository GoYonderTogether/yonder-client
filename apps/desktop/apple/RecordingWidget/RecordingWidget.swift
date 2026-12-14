import ActivityKit
import SwiftUI
import WidgetKit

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
        mark(context.state).font(.title2)
        Text(label(context.state)).font(.headline).lineLimit(1).minimumScaleFactor(0.8)
        Spacer()
        RecordingTime(state: context.state).font(.title2).multilineTextAlignment(.trailing)
      }
      .padding()
      .widgetURL(url)
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          HStack(spacing: 5) {
            mark(context.state)
            if context.state.input == nil {
              Text(label(context.state)).lineLimit(1).minimumScaleFactor(0.75)
            }
          }
          .font(.subheadline.weight(.medium))
          .padding(.leading, 6)
        }
        DynamicIslandExpandedRegion(.trailing) {
          RecordingTime(state: context.state).multilineTextAlignment(.trailing).padding(.trailing, 6)
        }
        // Longer microphone messages use the full width below the camera cutout.
        DynamicIslandExpandedRegion(.bottom) {
          if context.state.input != nil {
            Text(label(context.state)).font(.headline).lineLimit(1).minimumScaleFactor(0.8)
          }
        }
      } compactLeading: {
        mark(context.state)
      } compactTrailing: {
        RecordingTime(state: context.state).font(.caption2).frame(width: 49)
      } minimal: {
        mark(context.state)
      }
      .widgetURL(url)
    }
  }
}
