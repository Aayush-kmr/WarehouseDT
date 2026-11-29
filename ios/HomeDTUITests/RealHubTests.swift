import XCTest

/// The app against the real dev hub, signed in by a person beforehand on the new sign-in screen
/// (two-factor needs them). Run through scripts/realhub.sh, which sets HOMEDT_REAL_HUB and does the outside
/// half of two checks when this test prints a step marker: toggling a light through the HA API, and Face ID.
@MainActor
final class RealHubTests: XCTestCase {
    func testSignedInAppAgainstDevHub() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["HOMEDT_REAL_HUB"] == "1", "run via scripts/realhub.sh")
        continueAfterFailure = false

        let app = XCUIApplication()
        app.launchArguments = ["-realhub"]
        app.launch()
        XCTAssertTrue(app.tabBars.buttons["Devices"].waitForExistence(timeout: 15), "not signed in: sign in on the simulator first")
        App.waitForTwin(app, settle: 2)

        // 1. Connected to the dev hub, greeted by the login username.
        app.buttons["Account and settings"].firstMatch.tap()
        XCTAssertTrue(App.containing(app, "Connected").waitForExistence(timeout: 15), "hub status never reached Connected")
        XCTAssertTrue(App.containing(app, "localhost:8123").exists)
        // Checked at the end so a session signed in before the username was stored still runs the rest.
        let showsUsername = App.containing(app, "homedt-test").exists
        App.settle()
        snap("realhub-settings")
        app.buttons["Close"].firstMatch.tap()
        App.settle()

        // 2. A pin opens its card with live state.
        App.dragSheet(app, toY: 608)
        App.settle(1.5)
        let pin = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'pin.' AND identifier != 'pin.cluster'")).firstMatch
        XCTAssertTrue(pin.waitForExistence(timeout: 10), "no pins over the model")
        pin.tap()
        XCTAssertTrue(app.buttons["card.close"].waitForExistence(timeout: 5), "pin didn't open a card")
        App.settle()
        snap("realhub-pin-card")
        app.buttons["card.close"].tap()
        App.settle()
        App.dragSheet(app, toY: 106)

        // 3. Live state: a change made outside the app shows up in it.
        let parking = app.switches["toggle.light.parking_left"]
        XCTAssertTrue(parking.waitForExistence(timeout: 10))
        let before = value(parking)
        step("external-toggle light.parking_left")
        XCTAssertTrue(App.waitFor(timeout: 30) { self.value(parking) != before }, "outside change never reached the app")
        flip(parking) // put it back, from the app this time
        XCTAssertTrue(App.waitFor(timeout: 10) { self.value(parking) == before })

        // 4. Toggle a light from the app and see the hub confirm it.
        let manCave = app.switches["toggle.light.man_cave"]
        let original = value(manCave)
        flip(manCave)
        XCTAssertTrue(App.waitFor(timeout: 10) { self.value(manCave) != original }, "light didn't change")
        App.settle()
        snap("realhub-lights")
        flip(manCave)
        XCTAssertTrue(App.waitFor(timeout: 10) { self.value(manCave) == original }, "light didn't change back")

        // 5. Garage: slide to open behind Face ID, then close from the accessory (no Face ID).
        let accessory = App.element(app, "garage.accessory")
        XCTAssertTrue(accessory.waitForExistence(timeout: 5))
        let garage = { "\(accessory.label) \(accessory.value as? String ?? "")" }
        XCTAssertTrue(garage().contains("Closed"), "garage should start closed: \(garage())")
        App.slideToOpen(app, app.buttons["garage.slide"])
        allowFaceIDIfAsked(app)
        step("face-id match")
        XCTAssertTrue(App.waitFor(timeout: 30) { garage().contains("Open") }, "Face ID or open_cover failed: \(garage())")
        XCTAssertTrue(App.waitFor(timeout: 90) { garage().contains("Open") && !garage().contains("Opening") }, "never finished opening: \(garage())")
        App.settle()
        snap("realhub-garage-open")
        app.buttons["garage.close"].tap()
        XCTAssertTrue(App.waitFor(timeout: 90) { garage().contains("Closed") }, "garage never closed: \(garage())")

        XCTAssertTrue(showsUsername, "Settings should show the login username: sign out and sign in again on this build")
    }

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

    private func value(_ s: XCUIElement) -> String { s.value as? String ?? "" }

    private func flip(_ toggle: XCUIElement) {
        let inner = toggle.switches.firstMatch
        (inner.exists ? inner : toggle).tap()
    }
}
