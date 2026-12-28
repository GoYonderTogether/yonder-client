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
    let value = context.state.percent.map { "\($0)%" } ?? "\(context.state.count)"
    return Text(context.isStale ? "…" : value).monospacedDigit().lineLimit(1)
  }

  @ViewBuilder private func bar(_ context: ActivityViewContext<TransferActivityAttributes>) -> some View {
    if !context.isStale {
      ProgressView(value: context.state.percent.map { Double($0) }, total: 100)
        .progressViewStyle(.linear)
        .tint(.cyan)
    }
  }

  var body: some WidgetConfiguration {
    ActivityConfiguration(for: TransferActivityAttributes.self) { context in
      VStack(spacing: 12) {
        HStack {
          mark(context.isStale)
          Text("Yonder").font(.headline)
          Text(title(context)).font(.subheadline).lineLimit(1).minimumScaleFactor(0.8)
          Spacer()
          if context.state.percent != nil { amount(context) }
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
