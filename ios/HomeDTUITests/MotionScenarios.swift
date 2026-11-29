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

    // MARK: - Round 3 (design.md 9)

    /// 9.1: the app launches at peek and the model sits in the band above the sheet on every tab.
    func test_model_on_top() {
        let app = App.launch(appDefault: true)
        start(app)
        App.settle(1.5)
        for tab in ["Glow", "Moods", "Climate", "Devices"] {
            App.tab(tab, in: app)
            App.settle(1.8)
        }
    }

    /// 9.2: a slow drag peek to full and back, then a pull below peek (rubber band zoom), released.
    func test_sheet_drives_zoom() {
        sheetDrivesZoom(App.launch(appDefault: true))
    }

    /// 9.2 with Reduce Motion: the model follows the drag and settles with no overshoot.
    func test_reduce_motion_sheet_zoom() {
        sheetDrivesZoom(App.launch(["-reduceMotion"], appDefault: true))
    }

    private func sheetDrivesZoom(_ app: XCUIApplication) {
        start(app)
        let header = app.staticTexts.matching(identifier: "sheet.title").firstMatch
        XCTAssertTrue(header.waitForExistence(timeout: 5))
        let x = header.frame.midX
        let y = header.frame.midY
        // Peek to full, slowly, holding at the top; then back down to peek.
        App.point(app, x, y).press(forDuration: 0.2, thenDragTo: App.point(app, x, y - 500), withVelocity: XCUIGestureVelocity(120), thenHoldForDuration: 0.6)
        App.settle(1.2)
        let top = App.element(app, "sheet.title").frame.midY
        App.point(app, x, top).press(forDuration: 0.2, thenDragTo: App.point(app, x, top + 500), withVelocity: XCUIGestureVelocity(120), thenHoldForDuration: 0.6)
        App.settle(1.2)
        // Below peek: the rubber band pulls the model in, then it settles back.
        let peek = App.element(app, "sheet.title").frame.midY
        App.point(app, x, peek).press(forDuration: 0.2, thenDragTo: App.point(app, x, peek + 160), withVelocity: XCUIGestureVelocity(100), thenHoldForDuration: 0.8)
        App.settle(1.5)
        XCTAssertEqual(App.element(app, "sheet.title").frame.midY, peek, accuracy: 3, "the sheet didn't settle back at peek")
    }

    /// 9.3: pan, pinch, rotate and double taps on the model; Recenter shows while the camera is moved
    /// and hides after Recenter. The sheet, pins and tab bar keep their own touches throughout.
    func test_model_gestures() {
        let app = App.launch(appDefault: true)
        start(app)
        let sheetY = App.element(app, "sheet.title").frame.midY
        XCTAssertFalse(App.recenterShown(app), "Recenter showed before the camera moved")

        App.pan(app, from: CGPoint(x: 150, y: 300), to: CGPoint(x: 270, y: 340), velocity: .fast)
        App.settle(1.2)
        XCTAssertTrue(App.waitFor(timeout: 3) { App.recenterShown(app) }, "Recenter didn't show after a pan")
        XCTAssertEqual(App.element(app, "sheet.title").frame.midY, sheetY, accuracy: 2, "a pan on the model moved the sheet")

        let window = app.windows.firstMatch
        window.pinch(withScale: 1.8, velocity: 1.5)
        App.settle(1)
        window.pinch(withScale: 0.6, velocity: -1.5)
        App.settle(1)
        window.rotate(.pi / 2, withVelocity: 1.2)
        App.settle(1.2)
        XCTAssertEqual(App.element(app, "sheet.title").frame.midY, sheetY, accuracy: 2, "pinch or rotate moved the sheet")

        app.buttons["recenter"].tap()
        XCTAssertTrue(App.waitFor(timeout: 3) { !App.recenterShown(app) }, "Recenter didn't hide after recentering")
        App.settle(1)

        // Double tap a zone (the man cave, just below its light pin), then empty floor to go back.
        if let light = app.buttons.matching(identifier: "pin.man_cave_light").allElementsBoundByIndex.first, light.exists {
            App.point(app, light.frame.midX, light.frame.maxY + 40).doubleTap()
        } else {
            App.point(app, 260, 420).doubleTap()
        }
        App.settle(1.5)
        App.point(app, 200, 160).doubleTap()
        App.settle(1.5)

        // A double tap may land on a device, which opens its card: close it.
        if app.buttons["card.close"].exists { app.buttons["card.close"].tap(); App.settle(1) }

        // The sheet still drags and a pin still opens its card.
        App.dragSheet(app, toY: 335)
        App.dragSheet(app, toY: 608)
        let pin = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'pin.' AND identifier != 'pin.cluster'")).firstMatch
        if pin.waitForExistence(timeout: 3) {
            pin.tap()
            XCTAssertTrue(app.buttons["card.close"].waitForExistence(timeout: 5), "a pin didn't open its card after play")
            App.settle(1)
            app.buttons["card.close"].tap()
            App.settle(1)
        }
    }

    /// 9.5: the garage slide lifts the door up to 15% in the model as the knob moves; a short release
    /// drops it back; a full slide hands over to the real opening.
    func test_preview_garage_slide() {
        let app = App.launch(appDefault: true)
        start(app)
        let slide = app.buttons["garage.slide"]
        XCTAssertTrue(slide.waitForExistence(timeout: 5))
        let f = slide.frame
        let knob = App.point(app, f.minX + f.height / 2, f.midY)
        knob.press(forDuration: 0.15, thenDragTo: App.point(app, f.minX + f.width * 0.6, f.midY), withVelocity: XCUIGestureVelocity(60), thenHoldForDuration: 0.6)
        App.settle(1.5)
        App.slideToOpen(app, slide)
        XCTAssertTrue(App.waitFor(timeout: 15) { App.containing(app, "Close").exists }, "garage never opened")
        App.settle(1.5)
    }

    /// 9.5: the light in the model follows the pill with no throttle.
    func test_preview_brightness() {
        let app = App.launch(["-open", "man_cave_light"])
        start(app)
        let pill = App.element(app, "brightness")
        XCTAssertTrue(pill.waitForExistence(timeout: 5))
        pill.coordinate(withNormalizedOffset: CGVector(dx: 0.7, dy: 0.5))
            .press(forDuration: 0.1, thenDragTo: pill.coordinate(withNormalizedOffset: CGVector(dx: 0.08, dy: 0.5)), withVelocity: XCUIGestureVelocity(140), thenHoldForDuration: 0.5)
        App.settle(0.8)
        pill.coordinate(withNormalizedOffset: CGVector(dx: 0.08, dy: 0.5))
            .press(forDuration: 0.1, thenDragTo: pill.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.5)), withVelocity: XCUIGestureVelocity(140), thenHoldForDuration: 0.5)
        App.settle(1.5)
    }

    /// 9.5: the strip color follows the wheel thumb, then swatches.
    func test_preview_color() {
        let app = App.launch(["-open", "tv_stand_strip"])
        start(app)
        let wheel = App.element(app, "color.wheel")
        XCTAssertTrue(wheel.waitForExistence(timeout: 5))
        let ring: [CGVector] = [.init(dx: 0.95, dy: 0.5), .init(dx: 0.5, dy: 0.05), .init(dx: 0.05, dy: 0.5), .init(dx: 0.5, dy: 0.95), .init(dx: 0.9, dy: 0.7)]
        for (a, b) in zip(ring, ring.dropFirst()) {
            wheel.coordinate(withNormalizedOffset: a).press(forDuration: 0.05, thenDragTo: wheel.coordinate(withNormalizedOffset: b), withVelocity: XCUIGestureVelocity(160), thenHoldForDuration: 0.3)
            App.settle(0.4)
        }
        for name in ["Teal", "Pink"] {
            let swatch = app.buttons[name]
            XCTAssertTrue(swatch.waitForExistence(timeout: 5))
            swatch.tap()
            App.settle(1.2)
        }
    }

    /// 9.6 Shake for party: `-egg party` sends the twin `shake`, the same message a real shake sends.
    func test_egg_party() {
        let app = App.launch(["-egg", "party", "-eggDelay", "2.5"], appDefault: true)
        start(app)
        App.settle(11)
    }

    // The touch eggs are scripted touches at the Devices framing at peek on iPhone 17 Pro (402 x 874 pt).
    // If the twin's default framing changes, move these points with it.
    private static let cars: [CGPoint] = [CGPoint(x: 157, y: 343), CGPoint(x: 250, y: 320), CGPoint(x: 196, y: 268), CGPoint(x: 205, y: 395)]
    private static let couch = CGPoint(x: 336, y: 366)

    /// Three taps on the same spot inside 1.2 s.
    private func tripleTap(_ app: XCUIApplication, _ p: CGPoint) {
        let c = App.point(app, p.x, p.y)
        c.doubleTap()
        c.tap()
    }

    /// 9.6 Car rev: tap the same car 3 times within 1.2 s, for each car.
    func test_egg_car_rev() {
        let app = App.launch(appDefault: true)
        start(app)
        for car in Self.cars {
            tripleTap(app, car)
            App.settle(3.2)
            if app.buttons["card.close"].exists { app.buttons["card.close"].tap(); App.settle(0.8) }
        }
    }

    /// 9.6 Comfy couch: long press 0.6 s on the couch.
    func test_egg_couch() {
        let app = App.launch(appDefault: true)
        start(app)
        App.point(app, Self.couch.x, Self.couch.y).press(forDuration: 0.9)
        App.settle(4)
    }

    /// 9.6 Toy diorama: pinch out past the overview, then tap to drop it back.
    func test_egg_diorama() {
        let app = App.launch(appDefault: true)
        start(app)
        let window = app.windows.firstMatch
        window.pinch(withScale: 0.35, velocity: -0.5)
        App.settle(4)
        App.point(app, 200, 200).tap()
        App.settle(2.5)
    }

    /// 9.7: the sign-in hand-off as one shot, the camera dollying into the Devices framing as the card fades.
    func test_login_dolly() {
        let app = App.launch(["-demoAuth", "-resetUser"], demo: false, appDefault: true)
        start(app, settle: 1)
        App.type("home.example.com", into: app.textFields["Hub address"])
        App.type("ash", into: app.textFields["Username"])
        App.type("secret", into: app.secureTextFields["Password"])
        app.buttons["Sign in"].tap()
        XCTAssertTrue(app.textFields["Two-factor code"].waitForExistence(timeout: 5))
        App.settle(0.5)
        app.typeText("123456")
        XCTAssertTrue(app.tabBars.buttons["Devices"].waitForExistence(timeout: 15), "never reached the app")
        App.settle(3)
    }

    /// iOS exposes the switch inside a Toggle as its own element; tap that.
    private func flip(_ toggle: XCUIElement) {
        let inner = toggle.switches.firstMatch
        (inner.exists ? inner : toggle).tap()
    }
}
