import XCTest

/// Walks every screen in demo mode and attaches a screenshot of each with a stable name.
/// scripts/shots.sh runs these and exports the attachments to ios/shots/<name>.png.
@MainActor
final class ScreenshotTests: XCTestCase {
    func testLogin() {
        let app = HomeDTApp.launch(demo: false)
        XCTAssertTrue(app.buttons["Sign in"].waitForExistence(timeout: 10))
        snap("login")
    }

    func testWarehouseTabLoadsTwinOverCustomScheme() {
        let app = HomeDTApp.launch()
        HomeDTApp.waitForTwin(app)
        let url = app.staticTexts["twin.ready"].value as? String ?? ""
        XCTAssertTrue(url.hasPrefix("homedt://twin/"), "twin loaded from \(url)")
        snap("tab-warehouse")
    }

    func testLightsTabAndLightCard() {
        let app = HomeDTApp.launch()
        HomeDTApp.openTab("Lights", in: app)
        let light = app.buttons["Man cave light"]
        XCTAssertTrue(light.waitForExistence(timeout: 10))
        snap("tab-lights")
        light.tap()
        XCTAssertTrue(app.navigationBars["Man cave light"].waitForExistence(timeout: 5))
        HomeDTApp.settle()
        snap("card-light")
    }

    func testScenesTab() {
        let app = HomeDTApp.launch()
        HomeDTApp.openTab("Scenes", in: app)
        XCTAssertTrue(app.switches.firstMatch.waitForExistence(timeout: 10))
        snap("tab-scenes")
    }

    func testClimateTabAndClimateCard() {
        let app = HomeDTApp.launch()
        HomeDTApp.openTab("Climate", in: app)
        let row = HomeDTApp.button(startingWith: "Thermostat", in: app)
        XCTAssertTrue(row.waitForExistence(timeout: 10))
        snap("tab-climate")
        row.tap()
        XCTAssertTrue(app.navigationBars["Thermostat"].waitForExistence(timeout: 5))
        HomeDTApp.settle()
        snap("card-climate")
    }

    func testSecurityTabAndGarageCard() {
        let app = HomeDTApp.launch()
        HomeDTApp.openTab("Security", in: app)
        let row = HomeDTApp.button(startingWith: "Garage door", in: app)
        XCTAssertTrue(row.waitForExistence(timeout: 10))
        HomeDTApp.settle()
        snap("tab-security")
        row.tap()
        XCTAssertTrue(app.navigationBars["Garage door"].waitForExistence(timeout: 5))
        HomeDTApp.settle()
        snap("card-garage")
    }

    /// The TV and camera cards only open from a twin tap, so these use `-open`.
    func testMediaCard() {
        let app = HomeDTApp.launch(["-open", "media_player.samsung_tv"])
        XCTAssertTrue(app.navigationBars["TV"].waitForExistence(timeout: 10))
        HomeDTApp.settle()
        snap("card-media")
    }

    func testCameraCard() {
        let app = HomeDTApp.launch(["-open", "camera.garage"])
        XCTAssertTrue(app.navigationBars["Garage camera"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.images.firstMatch.waitForExistence(timeout: 5))
        HomeDTApp.settle()
        snap("card-camera")
    }

    func testSettingsAndDesignSystem() {
        let app = HomeDTApp.launch()
        let gear = app.buttons["Settings"]
        XCTAssertTrue(gear.waitForExistence(timeout: 10))
        gear.tap()
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 5))
        HomeDTApp.settle()
        snap("settings")

        let link = app.buttons["Design system"]
        for _ in 0..<4 where !link.isHittable { app.swipeUp() }
        link.tap()
        XCTAssertTrue(app.navigationBars["Design system"].waitForExistence(timeout: 5))
        HomeDTApp.settle()
        snap("design-system")
        app.swipeUp()
        app.swipeUp()
        HomeDTApp.settle()
        snap("design-system-components")
    }

    private func snap(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }
}

/// Launch and navigation helpers shared by the screenshot and motion tests.
@MainActor
enum HomeDTApp {
    static func launch(_ extra: [String] = [], demo: Bool = true) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = (demo ? ["-demo"] : []) + ["-uitest"] + extra
        app.launch()
        return app
    }

    /// Waits for the twin's `ready` message, then lets the first frames render.
    static func waitForTwin(_ app: XCUIApplication, settle seconds: TimeInterval = 2.5) {
        XCTAssertTrue(app.staticTexts["twin.ready"].waitForExistence(timeout: 20), "twin never sent ready")
        Thread.sleep(forTimeInterval: seconds)
    }

    static func openTab(_ name: String, in app: XCUIApplication) {
        let tab = app.tabBars.buttons[name].exists ? app.tabBars.buttons[name] : app.buttons[name]
        XCTAssertTrue(tab.waitForExistence(timeout: 10), "no tab \(name)")
        tab.tap()
    }

    static func button(startingWith label: String, in app: XCUIApplication) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", label)).firstMatch
    }

    /// Lets sheet and tab animations finish so screenshots are repeatable.
    static func settle(_ seconds: TimeInterval = 1.2) {
        Thread.sleep(forTimeInterval: seconds)
    }
}
