import ActivityKit
import SwiftUI
import WidgetKit

@main
struct YonderWidgets: WidgetBundle {
  var body: some Widget {
    RecordingWidget()
    TransferWidget()
  }
}

private struct TransferWidget: Widget {
  // A tap restores the app normally. Only the recording widget uses the recording URL.

  private func title(_ context: ActivityViewContext<TransferActivityAttributes>) -> String {
    let state = context.state
    if context.isStale { return state.chinese ? "打开查看最新进度" : "Open for current progress" }
    if state.chinese { return "正在上传 \(state.count) 个文件" }
    return state.count == 1 ? "Uploading 1 file" : "Uploading \(state.count) files"
  }

  private func mark(_ stale: Bool) -> some View {
    Image(systemName: stale ? "clock" : "arrow.up.circle.fill").foregroundStyle(.cyan)
  }

  private func amount(_ context: ActivityViewContext<TransferActivityAttributes>) -> some View {
    Text(context.isStale ? "…" : "\(context.state.percent)%").monospacedDigit().lineLimit(1)
  }

  private func bar(_ context: ActivityViewContext<TransferActivityAttributes>) -> some View {
    ProgressView(value: Double(context.state.percent), total: 100)
      .tint(context.isStale ? .gray : .cyan)
  }

  var body: some WidgetConfiguration {
    ActivityConfiguration(for: TransferActivityAttributes.self) { context in
      VStack(spacing: 12) {
        HStack {
          mark(context.isStale)
          Text("Yonder").font(.headline)
          Text(title(context)).font(.subheadline).lineLimit(1).minimumScaleFactor(0.8)
          Spacer()
          amount(context)
        }
        bar(context)
      }
      .padding()
      .foregroundStyle(.white)
      .activityBackgroundTint(.black)
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) { Label("Yonder", systemImage: "arrow.up.circle.fill") }
        DynamicIslandExpandedRegion(.trailing) { amount(context) }
        DynamicIslandExpandedRegion(.bottom) {
          VStack(spacing: 8) { Text(title(context)); bar(context) }.padding(.vertical, 4)
        }
      } compactLeading: {
        mark(context.isStale)
      } compactTrailing: {
        amount(context).font(.caption2)
      } minimal: {
        mark(context.isStale)
      }
    }
  }
}
