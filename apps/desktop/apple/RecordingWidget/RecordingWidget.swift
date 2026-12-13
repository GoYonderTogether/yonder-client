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
  private let chinese = Locale.preferredLanguages.first?.hasPrefix("zh") == true

  private func label(_ state: RecordingActivityAttributes.ContentState) -> String {
    if state.pausedSeconds != nil { return chinese ? "录音已暂停" : "Paused" }
    return chinese ? "录音中" : "Recording"
  }

  private func mark(_ state: RecordingActivityAttributes.ContentState) -> some View {
    Image(systemName: state.pausedSeconds == nil ? "waveform" : "pause.fill")
      .foregroundStyle(state.pausedSeconds == nil ? Color.red : Color.gray)
      .accessibilityLabel(label(state))
  }

  var body: some WidgetConfiguration {
    ActivityConfiguration(for: RecordingActivityAttributes.self) { context in
      HStack(spacing: 12) {
        mark(context.state).font(.title2)
        Text(label(context.state)).font(.headline)
        Spacer()
        RecordingTime(state: context.state).font(.title2).multilineTextAlignment(.trailing)
      }
      .padding()
      .widgetURL(url)
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          HStack { mark(context.state); Text(label(context.state)) }.padding(.leading)
        }
        DynamicIslandExpandedRegion(.trailing) {
          RecordingTime(state: context.state).multilineTextAlignment(.trailing).padding(.trailing)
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
