import XCTest

/// Step 7: the app against the real dev hub, signed in by a person beforehand (two-factor needs them).
/// Run through scripts/realhub.sh, which sets HOMEDT_REAL_HUB and does the outside half of two checks
/// when this test prints a step marker: toggling a light through the HA API, and matching Face ID.
@MainActor
final class RealHubTests: XCTestCase {
    func testSignedInAppAgainstDevHub() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["HOMEDT_REAL_HUB"] == "1", "run via scripts/realhub.sh")
        continueAfterFailure = false

        let app = XCUIApplication()
        app.launchArguments = ["-realhub", "-focus", "man_cave_light"]
        app.launch()
        XCTAssertFalse(app.buttons["Sign in"].waitForExistence(timeout: 3), "not signed in: sign in on the simulator first")

        // 1. Connected to the dev hub.
        HomeDTApp.waitForTwin(app, settle: 2)
        app.buttons["Settings"].tap()
        XCTAssertTrue(element(in: app, containing: "Connected").waitForExistence(timeout: 15), "hub status never reached Connected")
        XCTAssertTrue(element(in: app, containing: "localhost:8123").exists)
        snap("realhub-settings")
        app.buttons["Done"].tap()

        // 2. Tap a device in the twin: its card opens with live state.
        Thread.sleep(forTimeInterval: 1)
        app.webViews.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertTrue(app.navigationBars["Man cave light"].waitForExistence(timeout: 5), "twin tap didn't open the light card")
        XCTAssertTrue(app.switches["On"].exists)
        HomeDTApp.settle()
        snap("realhub-twin-tap")
        dismissSheet(app, title: "Man cave light")

        // 3. Live state: a change made outside the app shows up in it.
        HomeDTApp.openTab("Lights", in: app)
        let parking = app.switches["toggle.light.parking_left"]
        XCTAssertTrue(parking.waitForExistence(timeout: 10))
        let before = switchValue(parking)
        step("external-toggle light.parking_left")
        XCTAssertTrue(waitFor(timeout: 30) { self.switchValue(parking) != before }, "outside change never reached the app")
        flip(parking) // put it back, from the app this time
        XCTAssertTrue(waitFor(timeout: 10) { self.switchValue(parking) == before })

        // 4. Toggle a light from the app and see the hub confirm it.
        let manCave = app.switches["toggle.light.man_cave"]
        let original = switchValue(manCave)
        flip(manCave)
        XCTAssertTrue(waitFor(timeout: 10) { self.switchValue(manCave) != original }, "light didn't change")
        HomeDTApp.settle()
        snap("realhub-lights")
        flip(manCave)
        XCTAssertTrue(waitFor(timeout: 10) { self.switchValue(manCave) == original }, "light didn't change back")

        // 5. Garage: open behind Face ID, then close.
        HomeDTApp.openTab("Security", in: app)
        let row = HomeDTApp.button(startingWith: "Garage door", in: app)
        XCTAssertTrue(row.waitForExistence(timeout: 10))
        row.tap()
        let status = app.descendants(matching: .any)["garage.status"]
        XCTAssertTrue(status.waitForExistence(timeout: 5))
        let garage = { "\(status.label) \(status.value as? String ?? "")" }
        let isOpen = { garage().contains("Open") && !garage().contains("Opening") }
        XCTAssertTrue(garage().contains("Closed"), "garage should start closed: \(garage())")
        app.buttons["Open"].tap()
        allowFaceIDIfAsked(app)
        step("face-id match")
        XCTAssertTrue(waitFor(timeout: 30) { garage().contains("Open") }, "Face ID or open_cover failed: \(garage())")
        XCTAssertTrue(waitFor(timeout: 90, isOpen), "garage never finished opening: \(garage())")
        HomeDTApp.settle()
        snap("realhub-garage-open")
        app.buttons["Close"].tap()
        XCTAssertTrue(waitFor(timeout: 90) { garage().contains("Closed") }, "garage never closed: \(garage())")
    }

    // MARK: - Helpers

    /// Prints a marker scripts/realhub.sh acts on, then gives it a moment.
    private func step(_ name: String) {
        print("HOMEDT_STEP \(name)")
        fflush(stdout)
        Thread.sleep(forTimeInterval: 1)
    }

    /// First use of Face ID asks for permission; the alert can belong to the app or SpringBoard.
    private func allowFaceIDIfAsked(_ app: XCUIApplication) {
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        for alerts in [app.alerts, springboard.alerts] {
            let ok = alerts.buttons["OK"]
            if ok.waitForExistence(timeout: 3) { ok.tap(); return }
        }
    }

    private func element(in app: XCUIApplication, containing text: String) -> XCUIElement {
        app.descendants(matching: .any)
            .matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", text, text)).firstMatch
    }

    private func switchValue(_ s: XCUIElement) -> String { s.value as? String ?? "" }

    private func flip(_ toggle: XCUIElement) {
        let inner = toggle.switches.firstMatch
        (inner.exists ? inner : toggle).tap()
    }

    private func waitFor(timeout: TimeInterval, _ condition: () -> Bool) -> Bool {
        let end = Date().addingTimeInterval(timeout)
        while Date() < end {
            if condition() { return true }
            Thread.sleep(forTimeInterval: 0.25)
        }
        return condition()
    }

    private func dismissSheet(_ app: XCUIApplication, title: String) {
        let bar = app.navigationBars[title]
        guard bar.exists else { return }
        bar.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 1.0)))
        _ = bar.waitForNonExistence(timeout: 3)
    }

    private func snap(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }
}
