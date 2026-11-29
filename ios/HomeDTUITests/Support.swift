import XCTest

/// Launch and navigation helpers shared by the screenshot, accessibility and motion tests.
@MainActor
enum App {
    /// Launches in demo mode with a frozen timeline (`-uitest`).
    static func launch(_ extra: [String] = [], demo: Bool = true) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = (demo ? ["-demo"] : []) + ["-uitest"] + extra
        app.launch()
        return app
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
