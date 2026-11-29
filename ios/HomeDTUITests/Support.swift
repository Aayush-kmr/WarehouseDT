import XCTest

/// Launch and navigation helpers shared by the screenshot, accessibility and motion tests.
@MainActor
enum App {
    /// Launches in demo mode with a frozen timeline (`-uitest`). The Round 2 tests were written for a sheet that
    /// starts at half, so they get `-detent half`; `appDefault` launches the way the app does (peek, design.md 9.1).
    static func launch(_ extra: [String] = [], demo: Bool = true, appDefault: Bool = false) -> XCUIApplication {
        let app = XCUIApplication()
        let detent = appDefault || extra.contains("-detent") ? [] : ["-detent", "half"]
        app.launchArguments = (demo ? ["-demo"] : []) + ["-uitest"] + detent + extra
        app.launch()
        allowSystemPrompt()
        return app
    }

    /// A system prompt left over from an earlier run of the signed-in app (notifications, location) sits over
    /// every launch until answered. Answers it with Allow.
    static func allowSystemPrompt(timeout: TimeInterval = 1.5) {
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        for label in ["Allow", "Allow While Using App", "Change to Always Allow", "OK"] {
            let b = springboard.alerts.buttons[label]
            if b.waitForExistence(timeout: label == "Allow" ? timeout : 0.2) { b.tap(); Thread.sleep(forTimeInterval: 0.5) }
        }
    }

    /// A point in screen points (the band above the sheet is y 62 to the sheet top).
    static func point(_ app: XCUIApplication, _ x: CGFloat, _ y: CGFloat) -> XCUICoordinate {
        app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: x, dy: y))
    }

    /// One-finger drag on the model, released with `velocity` so the twin's momentum shows.
    static func pan(_ app: XCUIApplication, from a: CGPoint, to b: CGPoint, velocity: XCUIGestureVelocity = .default) {
        point(app, a.x, a.y).press(forDuration: 0.05, thenDragTo: point(app, b.x, b.y), withVelocity: velocity, thenHoldForDuration: 0)
    }

    /// Screen points of the cars (`car_1` ... `car_4`) and the couch, read from the twin by the app (DEBUG, `twin.targets`).
    static func twinTargets(_ app: XCUIApplication) -> [String: CGPoint] {
        let marker = app.staticTexts["twin.targets"]
        guard marker.waitForExistence(timeout: 10), let json = marker.value as? String,
              let raw = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: [Double]] else { return [:] }
        return raw.compactMapValues { $0.count == 2 ? CGPoint(x: $0[0], y: $0[1]) : nil }
    }

    /// `p`, moved out from under any pin (pins keep their own touches, 56 pt hit area) so a scripted touch lands on the model.
    static func clearOfPins(_ app: XCUIApplication, _ p: CGPoint) -> CGPoint {
        var q = p
        // One snapshot of the tree: pins show and hide as the camera moves, so reading them one by one can fail.
        var centers: [CGPoint] = []
        func walk(_ e: XCUIElementSnapshot) {
            if e.identifier.hasPrefix("pin.") { centers.append(CGPoint(x: e.frame.midX, y: e.frame.midY)) }
            e.children.forEach(walk)
        }
        if let root = try? app.snapshot() { walk(root) }
        for c in centers {
            let d = hypot(q.x - c.x, q.y - c.y)
            if d < 32 {
                let ux = d > 0.5 ? (q.x - c.x) / d : 0, uy = d > 0.5 ? (q.y - c.y) / d : 1
                q = CGPoint(x: c.x + ux * 32, y: c.y + uy * 32)
            }
        }
        return q
    }

    /// How many times the twin reported `egg` `name` starting (DEBUG marker `twin.eggs`).
    static func eggStarts(_ app: XCUIApplication, _ name: String) -> Int {
        let marker = app.staticTexts["twin.eggs"]
        guard marker.exists, let v = marker.value as? String else { return 0 }
        return v.split(separator: ",").filter { $0 == name }.count
    }

    /// The Recenter button exists for VoiceOver and taps only while the twin says the camera moved.
    static func recenterShown(_ app: XCUIApplication) -> Bool {
        let b = app.buttons["recenter"]
        return b.exists && b.isHittable
    }

    /// Waits for the twin's `ready`, then for the native loading state to fade, then lets frames render.
    static func waitForTwin(_ app: XCUIApplication, settle seconds: TimeInterval = 2.5) {
        XCTAssertTrue(app.staticTexts["twin.ready"].waitForExistence(timeout: 60), "twin never sent ready")
        XCTAssertTrue(app.staticTexts["twin.shown"].waitForExistence(timeout: 15), "loading state never ended")
        Thread.sleep(forTimeInterval: seconds)
    }

    static func tab(_ name: String, in app: XCUIApplication) {
        let tab = app.tabBars.buttons[name]
        XCTAssertTrue(tab.waitForExistence(timeout: 10), "no tab \(name)")
        tab.tap()
        settle(0.8)
    }

    /// Lets springs and fades finish so screenshots match run to run.
    static func settle(_ seconds: TimeInterval = 1.2) {
        Thread.sleep(forTimeInterval: seconds)
    }

    /// Drags the sheet by its header to a screen y (points). Detent tops: peek 608, half 335, full 106.
    static func dragSheet(_ app: XCUIApplication, toY y: CGFloat) {
        let header = app.staticTexts.matching(identifier: "sheet.title").firstMatch
        XCTAssertTrue(header.waitForExistence(timeout: 5), "no sheet header")
        let start = header.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        let origin = app.coordinate(withNormalizedOffset: .zero)
        let headerY = header.frame.midY
        let end = origin.withOffset(CGVector(dx: header.frame.midX, dy: y + (headerY - sheetTop(app))))
        start.press(forDuration: 0.1, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.1)
        settle(1)
    }

    /// The sheet's top edge: the header sits 14 pt below it.
    static func sheetTop(_ app: XCUIApplication) -> CGFloat {
        app.staticTexts.matching(identifier: "sheet.title").firstMatch.frame.minY - 20
    }

    static func element(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    static func containing(_ app: XCUIApplication, _ text: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", text, text)).firstMatch
    }

    static func waitFor(timeout: TimeInterval, _ condition: () -> Bool) -> Bool {
        let end = Date().addingTimeInterval(timeout)
        while Date() < end {
            if condition() { return true }
            Thread.sleep(forTimeInterval: 0.25)
        }
        return condition()
    }

    /// Drags the garage slide knob to the end of its track.
    static func slideToOpen(_ app: XCUIApplication, _ slide: XCUIElement) {
        let f = slide.frame
        let origin = app.coordinate(withNormalizedOffset: .zero)
        let knob = origin.withOffset(CGVector(dx: f.minX + f.height / 2, dy: f.midY))
        let end = origin.withOffset(CGVector(dx: f.maxX - 2, dy: f.midY))
        knob.press(forDuration: 0.15, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.2)
    }

    /// Types into a field by its accessibility label.
    static func type(_ text: String, into field: XCUIElement) {
        XCTAssertTrue(field.waitForExistence(timeout: 5), "no field \(field)")
        field.tap()
        field.typeText(text)
    }
}

extension XCTestCase {
    @MainActor
    func snap(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }
}
