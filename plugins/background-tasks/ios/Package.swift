// swift-tools-version:5.5
import PackageDescription

let package = Package(
  name: "tauri-plugin-background-tasks",
  platforms: [.iOS(.v13)],
  products: [.library(name: "tauri-plugin-background-tasks", type: .static, targets: ["YonderBackgroundTasks"])],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api"),
    .package(name: "YonderActivity", path: "../../ios-activity")
  ],
  targets: [.target(name: "YonderBackgroundTasks", dependencies: ["Tauri", "YonderActivity"], path: "Sources")]
)
