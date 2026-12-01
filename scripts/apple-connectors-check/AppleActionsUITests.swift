import XCTest

final class AppleActionsUITests: XCTestCase {
    func testApproveAndRejectNativeWrites() {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "dev.yonder.apple-action-ui-fixture")
        app.launchArguments = ["-AppleLanguages", "(en)"]
        app.launch()

        func respond(to title: String, contains text: String, with button: String) {
            let alert = app.alerts[title]
            XCTAssertTrue(alert.waitForExistence(timeout: 20), "Expected \(title)")
            XCTAssertTrue(alert.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", text)).firstMatch.exists)
            XCTAssertTrue(alert.buttons[button].isHittable)
            alert.buttons[button].tap()
        }

        respond(to: "Create contact", contains: "+15550101011", with: "Cancel")
        respond(to: "Create contact", contains: "+15550101011", with: "Confirm")
        respond(to: "Update contact", contains: "Updated Orchard", with: "Confirm")
        respond(to: "Change phone label", contains: "Orchard desk", with: "Confirm")
        respond(to: "Create reminder", contains: "YonderFixture", with: "Cancel")
        respond(to: "Create reminder", contains: "YonderFixture", with: "Confirm")
        respond(to: "Update reminder", contains: "Mark complete", with: "Confirm")
    }
}
