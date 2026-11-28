import XCTest

/// Scripted interactions for screen recordings. scripts/record.sh <name> records the simulator from the
/// moment `test_<name>` (dashes become underscores) launches the app. shots.sh skips this class.
@MainActor
final class MotionScenarios: XCTestCase {
    func test_launch() {
        let app = HomeDTApp.launch()
        HomeDTApp.waitForTwin(app, settle: 5)
    }

    /// Tap the garage door in the twin, open it from its card, then watch the door roll up.
    func test_garage_open() {
        let app = HomeDTApp.launch(["-focus", "garage_door"])
        HomeDTApp.waitForTwin(app, settle: 1.5)
        tapTwinCenter(app)
        let open = app.buttons["Open"]
        XCTAssertTrue(open.waitForExistence(timeout: 5), "garage card didn't open from the twin tap")
        Thread.sleep(forTimeInterval: 0.8)
        open.tap()
        let opening = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label CONTAINS 'Opening' OR value CONTAINS 'Opening'")).firstMatch
        XCTAssertTrue(opening.waitForExistence(timeout: 3), "garage didn't start opening")
        Thread.sleep(forTimeInterval: 0.4)
        dismissSheet(app, title: "Garage door")
        Thread.sleep(forTimeInterval: 8)
    }

    /// Tap a light in the twin, switch it off from its card, then watch the twin go dark.
    func test_light_twin_tap() {
        let app = HomeDTApp.launch(["-focus", "man_cave_light"])
        HomeDTApp.waitForTwin(app, settle: 1.5)
        tapTwinCenter(app)
        let toggle = app.switches["On"]
        XCTAssertTrue(toggle.waitForExistence(timeout: 5), "light card didn't open from the twin tap")
        Thread.sleep(forTimeInterval: 0.8)
        flip(toggle)
        Thread.sleep(forTimeInterval: 0.8)
        dismissSheet(app, title: "Man cave light")
        Thread.sleep(forTimeInterval: 2.5)
        // And back on, from the twin again.
        tapTwinCenter(app)
        XCTAssertTrue(toggle.waitForExistence(timeout: 5))
        Thread.sleep(forTimeInterval: 0.6)
        flip(toggle)
        Thread.sleep(forTimeInterval: 0.8)
        dismissSheet(app, title: "Man cave light")
        Thread.sleep(forTimeInterval: 2.5)
    }

    /// iOS exposes the switch inside a Toggle row as its own element; tap that, not the label.
    private func flip(_ toggle: XCUIElement) {
        let inner = toggle.switches.firstMatch
        (inner.exists ? inner : toggle).tap()
    }

    /// `-focus` puts the device at the center of the web view.
    private func tapTwinCenter(_ app: XCUIApplication) {
        let web = app.webViews.firstMatch
        XCTAssertTrue(web.waitForExistence(timeout: 5))
        web.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    }

    private func dismissSheet(_ app: XCUIApplication, title: String) {
        let bar = app.navigationBars[title]
        guard bar.exists else { return }
        bar.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 1.0)))
        _ = bar.waitForNonExistence(timeout: 3)
    }
}
