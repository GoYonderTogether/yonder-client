// swift-tools-version:5.5
import PackageDescription

let package = Package(
  name: "tauri-plugin-meeting-recorder",
  platforms: [.iOS(.v13)],
  products: [.library(name: "tauri-plugin-meeting-recorder", type: .static, targets: ["MeetingRecorder"])],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api"),
    .package(name: "YonderActivity", path: "../../ios-activity")
  ],
  targets: [.target(name: "MeetingRecorder", dependencies: ["Tauri", "YonderActivity"], path: "Sources")]
)
