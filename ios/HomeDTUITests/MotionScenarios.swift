import XCTest

/// Scripted interactions for screen recordings. scripts/record.sh <name> runs `test_<name>` (dashes become
/// underscores) and starts recording when the scenario prints its start marker, once the model is on screen.
/// shots.sh skips this class.
@MainActor
final class MotionScenarios: XCTestCase {
    /// Tells record.sh to start the clip.
    private func start(_ app: XCUIApplication, settle: TimeInterval = 1.5) {
        App.waitForTwin(app, settle: settle)
        print("HOMEDT_RECORD_START")
        fflush(stdout)
        Thread.sleep(forTimeInterval: 1.2)
    }

    /// Motions 1 and 2: drag to full, down to peek, back to half.
    func test_sheet_drag() {
        let app = App.launch()
        start(app)
        App.dragSheet(app, toY: 106)
        App.settle(0.6)
        App.dragSheet(app, toY: 608)
        App.settle(0.6)
        App.dragSheet(app, toY: 335)
        App.settle(1)
    }

    /// Motions 4 and 5.
    func test_tab_switch() {
        let app = App.launch()
        start(app)
        for tab in ["Glow", "Moods", "Climate", "Devices"] {
            App.tab(tab, in: app)
            App.settle(0.8)
        }
    }

    /// Motions 6 to 9: a pin morphs into the card, then back.
    func test_pin_to_card() {
        pinToCard(App.launch(["-detent", "peek"]))
    }

    /// The same with Reduce Motion: cross-fades instead of the morph (4.2).
    func test_reduce_motion_pin_to_card() {
        pinToCard(App.launch(["-detent", "peek", "-reduceMotion"]))
    }

    private func pinToCard(_ app: XCUIApplication) {
        start(app)
        let pin = app.buttons["pin.parking_motion"].exists ? app.buttons["pin.parking_motion"] : app.buttons["pin.thermostat"]
        XCTAssertTrue(pin.waitForExistence(timeout: 5))
        pin.tap()
        XCTAssertTrue(app.buttons["card.close"].waitForExistence(timeout: 5))
        App.settle(2)
        app.buttons["card.close"].tap()
        App.settle(1.5)
    }

    /// Motion 12: quick toggles off and on.
    func test_toggle() {
        let app = App.launch()
        start(app)
        let toggle = app.switches["toggle.light.man_cave"]
        XCTAssertTrue(toggle.waitForExistence(timeout: 5))
        flip(toggle)
        App.settle(1.5)
        flip(toggle)
        App.settle(1.5)
    }

    /// Motions 14 and 15.
    func test_brightness_drag() {
        let app = App.launch(["-open", "man_cave_light"])
        start(app)
        let pill = App.element(app, "brightness")
        XCTAssertTrue(pill.waitForExistence(timeout: 5))
        let mid = pill.coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.5))
        mid.press(forDuration: 0.1, thenDragTo: pill.coordinate(withNormalizedOffset: CGVector(dx: 0.15, dy: 0.5)), withVelocity: .slow, thenHoldForDuration: 0.3)
        App.settle(0.6)
        pill.coordinate(withNormalizedOffset: CGVector(dx: 0.15, dy: 0.5))
            .press(forDuration: 0.1, thenDragTo: pill.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)), withVelocity: .slow, thenHoldForDuration: 0.3)
        App.settle(1.5)
    }

    /// Motions 16 and 17: swatches ripple across the card.
    func test_color_ripple() {
        let app = App.launch(["-open", "tv_stand_strip"])
        start(app)
        for name in ["Pink", "Teal", "Amber", "Purple"] {
            let swatch = app.buttons[name]
            XCTAssertTrue(swatch.waitForExistence(timeout: 5))
            swatch.tap()
            App.settle(1.2)
        }
    }

    /// Motions 22 and 23.
    func test_mood_wave() {
        let app = App.launch(["-tab", "moods"])
        start(app)
        let party = app.buttons["mood.party"]
        XCTAssertTrue(party.waitForExistence(timeout: 5))
        party.tap()
        App.settle(3)
        app.buttons["mood.movie"].tap()
        App.settle(3)
    }

    /// Motions 24 to 31: slide, (demo) Face ID, opening, open.
    func test_garage_open() {
        let app = App.launch()
        start(app)
        let slide = app.buttons["garage.slide"]
        XCTAssertTrue(slide.waitForExistence(timeout: 5))
        App.slideToOpen(app, slide)
        XCTAssertTrue(App.waitFor(timeout: 15) { App.containing(app, "Close").exists }, "garage never opened")
        App.settle(1.5)
    }

    /// Motion 32.
    func test_thermostat_drag() {
        let app = App.launch(["-open", "thermostat"])
        start(app)
        let dial = App.element(app, "thermostat.dial")
        XCTAssertTrue(dial.waitForExistence(timeout: 5))
        // From the knob around the arc toward 80°, then back down.
        let a = dial.coordinate(withNormalizedOffset: CGVector(dx: 0.15, dy: 0.3))
        let b = dial.coordinate(withNormalizedOffset: CGVector(dx: 0.75, dy: 0.08))
        let c = dial.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.1))
        a.press(forDuration: 0.1, thenDragTo: b, withVelocity: .slow, thenHoldForDuration: 0.3)
        App.settle(0.5)
        b.press(forDuration: 0.1, thenDragTo: c, withVelocity: .slow, thenHoldForDuration: 0.3)
        App.settle(2)
    }

    /// Motion 35: CO climbs to elevated and danger, then recovers.
    func test_co_level_change() {
        let app = App.launch(["-tab", "climate", "-scenario", "co_rise"])
        App.waitForTwin(app, settle: 0)
        print("HOMEDT_RECORD_START")
        fflush(stdout)
        App.settle(17)
    }

    /// Motions 37 and 38: the hub drops, the banner shows, then it reconnects.
    func test_offline_reconnect() {
        let app = App.launch(["-scenario", "offline_reconnect"])
        App.waitForTwin(app, settle: 0)
        print("HOMEDT_RECORD_START")
        fflush(stdout)
        App.settle(13)
    }

    /// Motions 39 to 41: sign in, two-factor, connecting, hand-off to the model.
    func test_login_connect() {
        let app = App.launch(["-demoAuth", "-resetUser"], demo: false)
        start(app, settle: 1)
        App.type("home.example.com", into: app.textFields["Hub address"])
        App.type("ash", into: app.textFields["Username"])
        App.type("secret", into: app.secureTextFields["Password"])
        app.buttons["Sign in"].tap()
        XCTAssertTrue(app.textFields["Two-factor code"].waitForExistence(timeout: 5))
        App.settle(0.8)
        app.typeText("123456")
        XCTAssertTrue(app.tabBars.buttons["Devices"].waitForExistence(timeout: 15), "never reached the app")
        App.settle(2)
    }

    /// iOS exposes the switch inside a Toggle as its own element; tap that.
    private func flip(_ toggle: XCUIElement) {
        let inner = toggle.switches.firstMatch
        (inner.exists ? inner : toggle).tap()
    }
}
