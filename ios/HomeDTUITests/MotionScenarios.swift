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

    /// Design 11: Sid arrives (the Here now faces appear at peek), a tap on his face opens his card.
    func test_people_arrive_tap_card() {
        let app = App.launch(["-scenario", "sid_arrives"], appDefault: true)
        start(app, settle: 0.5)
        let face = App.element(app, "herenow.face.sid")
        XCTAssertTrue(face.waitForExistence(timeout: 15), "Sid never arrived")
        App.settle(1.5)
        face.tap()
        XCTAssertTrue(App.element(app, "person.sid").waitForExistence(timeout: 5))
        App.settle(2.5)
        app.buttons["card.close"].tap()
        App.settle(1.2)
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
        // Here now sits above the rooms (design.md 11.5): at half the light can be below the fold.
        if !toggle.isHittable {
            App.dragSheet(app, toY: 106)
            App.settle(0.8)
        }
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

    /// 9.3: orbit (one-finger drag across and up and down), pinch, twist and double taps on the model; Recenter
    /// shows while the camera is moved and hides after Recenter or a double tap on empty space. The sheet, pins
    /// and tab bar keep their own touches throughout.
    func test_model_gestures() {
        let app = App.launch(appDefault: true)
        start(app)
        let sheetY = App.element(app, "sheet.title").frame.midY
        XCTAssertFalse(App.recenterShown(app), "Recenter showed before the camera moved")

        // Orbit across, released fast for momentum. Drags start on empty space: pins keep their own touches.
        App.pan(app, from: CGPoint(x: 40, y: 450), to: CGPoint(x: 300, y: 470), velocity: .fast)
        App.settle(1.2)
        XCTAssertTrue(App.waitFor(timeout: 3) { App.recenterShown(app) }, "Recenter didn't show after an orbit")
        XCTAssertEqual(App.element(app, "sheet.title").frame.midY, sheetY, accuracy: 2, "a drag on the model moved the sheet")
        app.buttons["recenter"].tap()
        XCTAssertTrue(App.waitFor(timeout: 3) { !App.recenterShown(app) }, "Recenter didn't hide after recentering")
        App.settle(1)

        // Orbit up and down (elevation), pinch in and out, twist.
        App.pan(app, from: CGPoint(x: 40, y: 220), to: CGPoint(x: 45, y: 430))
        App.settle(1)
        let band = App.element(app, "twin.band")
        XCTAssertTrue(band.exists, "no model band marker")
        band.pinch(withScale: 1.8, velocity: 1.5)
        App.settle(1)
        band.pinch(withScale: 0.6, velocity: -1.5)
        App.settle(1)
        band.rotate(.pi / 2, withVelocity: 1.2)
        App.settle(1.2)
        XCTAssertEqual(App.element(app, "sheet.title").frame.midY, sheetY, accuracy: 2, "pinch or twist moved the sheet")
        XCTAssertTrue(App.recenterShown(app), "Recenter hid while the camera was still moved")

        // Double tap a zone (the parking floor between the bays) to frame it, then empty space to go back.
        if let floor = App.twinTargets(app)["floor"] {
            let q = App.clearOfPins(app, floor)
            App.point(app, q.x, q.y).doubleTap()
        }
        // Let the zone flight finish (the twin ignores double taps mid-flight; its clock runs slow on the simulator).
        App.settle(3.5)
        App.point(app, 60, 140).doubleTap()
        if !App.waitFor(timeout: 3, { !App.recenterShown(app) }) {
            App.settle(2)
            App.point(app, 60, 140).doubleTap()
        }
        XCTAssertTrue(App.waitFor(timeout: 4) { !App.recenterShown(app) }, "a double tap on empty space didn't go back")
        App.settle(1)
        if app.buttons["card.close"].exists { app.buttons["card.close"].tap(); App.settle(1) }

        // The sheet still drags and a pin still opens its card.
        App.dragSheet(app, toY: 335)
        App.dragSheet(app, toY: 608)
        let single = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'pin.' AND identifier != 'pin.cluster'")).firstMatch
        if !single.waitForExistence(timeout: 2) {
            // Every pin is clustered at this framing: a cluster tap zooms in until they separate (2.3).
            let cluster = app.buttons["pin.cluster"].firstMatch
            XCTAssertTrue(cluster.exists, "no pins after play")
            cluster.tap()
            App.settle(1.5)
        }
        XCTAssertTrue(single.waitForExistence(timeout: 3), "no pin after play")
        single.tap()
        XCTAssertTrue(app.buttons["card.close"].waitForExistence(timeout: 5), "a pin didn't open its card after play")
        App.settle(1)
        app.buttons["card.close"].tap()
        App.settle(1)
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
        XCTAssertTrue(App.waitFor(timeout: 6) { App.eggStarts(app, "party") == 1 }, "shake didn't start the party")
        App.settle(10)
    }

    /// Three taps on the same spot inside 1.2 s.
    private func tripleTap(_ app: XCUIApplication, _ p: CGPoint) {
        let q = App.clearOfPins(app, p)
        let c = App.point(app, q.x, q.y)
        c.doubleTap()
        c.tap()
    }

    /// 9.6 Car rev: tap the same car 3 times within 1.2 s, for each car. Real touches at each car's screen point,
    /// which the app reads from the twin (`twin.targets`).
    func test_egg_car_rev() {
        let app = App.launch(appDefault: true)
        start(app)
        let targets = App.twinTargets(app)
        let cars = ["car_1", "car_2", "car_3", "car_4"].compactMap { targets[$0] }
        XCTAssertEqual(cars.count, 4, "no car positions from the twin: \(targets)")
        for (i, car) in cars.enumerated() {
            tripleTap(app, car)
            XCTAssertTrue(App.waitFor(timeout: 2) { App.eggStarts(app, "car_rev") == i + 1 }, "car \(i + 1) didn't rev")
            App.settle(3.2)
            if app.buttons["card.close"].exists { app.buttons["card.close"].tap(); App.settle(0.8) }
        }
    }

    /// 9.6 Comfy couch: long press 0.6 s on the couch, on the Glow tab.
    func test_egg_couch() {
        // On Glow the camera frames the man cave (9.4); at the Devices overview the couch is ~30 pt under a cluster pin.
        let app = App.launch(["-tab", "glow"], appDefault: true)
        start(app)
        App.settle(2)
        let targets = App.twinTargets(app)
        let points = ["couch", "couch_2", "couch_3"].compactMap { targets[$0] }
        XCTAssertFalse(points.isEmpty, "no couch position from the twin")
        // Seat, then either arm: whichever the camera sees unblocked.
        for p in points where App.eggStarts(app, "comfy_couch") == 0 {
            let q = App.clearOfPins(app, p)
            // The twin's clock caps each frame at 0.1 s, so at the simulator's low frame rate it runs slow: hold longer
            // than the 0.6 s a phone needs.
            App.point(app, q.x, q.y).press(forDuration: 2.0)
            _ = App.waitFor(timeout: 1.5) { App.eggStarts(app, "comfy_couch") == 1 }
        }
        XCTAssertEqual(App.eggStarts(app, "comfy_couch"), 1, "the couch didn't play")
        App.settle(4)
    }

    /// 9.6 Toy diorama: `-egg diorama` lifts it through the twin's debug hook (XCUITest can't pinch and hold),
    /// then a real tap drops it back. The simulator has no Core Motion, so it floats without tilting here.
    func test_egg_diorama() {
        let app = App.launch(["-egg", "diorama", "-eggDelay", "1.5"], appDefault: true)
        start(app)
        XCTAssertTrue(App.waitFor(timeout: 6) { App.eggStarts(app, "diorama") == 1 }, "the diorama didn't lift")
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

    // MARK: Garage safety on the dev hub (design.md 10). record.sh runs these with HOMEDT_REAL_HUB and does the
    // outside half of each step (Face ID, the simulator's location); check.sh skips them.

    /// Inside zone.warehouse: the slide is already there, slide, Face ID, the hub's script opens, then close.
    func test_garage_near_open() throws {
        let app = try realHub()
        step("location near")
        XCTAssertTrue(app.buttons["garage.slide"].waitForExistence(timeout: 20), "no slide inside the zone")
        start(app, settle: 2)
        let accessory = App.element(app, "garage.accessory")
        let garage = { "\(accessory.label) \(accessory.value as? String ?? "")" }
        App.slideToOpen(app, app.buttons["garage.slide"])
        step("face-id near")
        XCTAssertTrue(App.waitFor(timeout: 30) { garage().contains("Open") }, "never opened: \(garage())")
        XCTAssertTrue(App.waitFor(timeout: 90) { garage().contains("Open") && !garage().contains("Opening") })
        App.settle(1.5)
        app.buttons["garage.close"].tap()
        XCTAssertTrue(App.waitFor(timeout: 90) { garage().contains("Closed") }, "never closed: \(garage())")
        App.settle(1)
    }

    /// Outside the zone: the away state, Remote open, Face ID, type OPEN, the 5:00 ring; someone arrives and keeps it open.
    func test_garage_away_remote() throws {
        let app = try realHub()
        step("location away")
        let accessory = App.element(app, "garage.accessory")
        let garage = { "\(accessory.label) \(accessory.value as? String ?? "")" }
        XCTAssertTrue(App.waitFor(timeout: 20) { garage().contains("Get closer to open") }, "no away state")
        start(app, settle: 2)
        App.settle(1)
        app.buttons["garage.remote"].tap()
        step("face-id remote")
        let field = app.textFields["remote.field"]
        XCTAssertTrue(field.waitForExistence(timeout: 20), "no remote sheet")
        App.settle(0.6)
        for c in "OPEN" { field.typeText(String(c)); Thread.sleep(forTimeInterval: 0.25) }
        App.settle(0.6)
        app.buttons["remote.open"].tap()
        let keepOpen = app.buttons["garage.keepopen"]
        XCTAssertTrue(keepOpen.waitForExistence(timeout: 20), "no countdown")
        XCTAssertTrue(App.waitFor(timeout: 90) { garage().contains("Open") && !garage().contains("Opening") })
        App.settle(3)
        step("location near")
        App.settle(2)
        keepOpen.tap()
        XCTAssertTrue(App.waitFor(timeout: 15) { !keepOpen.exists }, "Keep open didn't stop the countdown")
        App.settle(1.5)
        app.buttons["garage.close"].tap()
        App.settle(3)
    }

    private var steps = 0

    private func realHub() throws -> XCUIApplication {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["HOMEDT_REAL_HUB"] == "1", "run via scripts/record.sh against the dev hub")
        let app = XCUIApplication()
        app.launchArguments = ["-realhub"]
        app.launch()
        App.allowSystemPrompt()
        XCTAssertTrue(app.tabBars.buttons["Devices"].waitForExistence(timeout: 15), "not signed in to the dev hub")
        App.waitForTwin(app, settle: 1)
        App.dragSheet(app, toY: 608)
        return app
    }

    private func step(_ name: String) {
        steps += 1
        print("HOMEDT_STEP \(steps) \(name)")
        fflush(stdout)
        Thread.sleep(forTimeInterval: 1)
    }

    /// iOS exposes the switch inside a Toggle as its own element; tap that.
    private func flip(_ toggle: XCUIElement) {
        let inner = toggle.switches.firstMatch
        (inner.exists ? inner : toggle).tap()
    }
}
