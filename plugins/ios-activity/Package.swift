// swift-tools-version:5.5
import PackageDescription

let package = Package(
  name: "YonderActivity",
  platforms: [.iOS(.v13)],
  products: [.library(name: "YonderActivity", targets: ["YonderActivity"])],
  targets: [.target(name: "YonderActivity", path: "Sources")]
)
