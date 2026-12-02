import XCTest

/// The app against the real dev hub with hub-safety's scripts, signed in by a person beforehand (two-factor needs
/// them). Run through scripts/realhub.sh, which sets HOMEDT_REAL_HUB and does the outside half of each step marker
/// (sim.sh run_steps): Face ID, the simulator's location, the hub's timer, toggling a light through the HA API.
@MainActor
final class RealHubTests: XCTestCase {
    private var steps = 0

    func testSignedInAppAgainstDevHub() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["HOMEDT_REAL_HUB"] == "1", "run via scripts/realhub.sh")
        continueAfterFailure = false

        var app = launch()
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
        App.dragSheet(app, toY: 608)

        // 5. Near (design.md 10.1, 10.6): inside zone.warehouse the slide shows; slide, Face ID, the hub's script opens.
        let accessory = App.element(app, "garage.accessory")
        let garage = { "\(accessory.label) \(accessory.value as? String ?? "")" }
        step("location near")
        XCTAssertTrue(app.buttons["garage.slide"].waitForExistence(timeout: 20), "no slide inside the zone: \(garage())")
        XCTAssertTrue(garage().contains("Closed"), "garage should start closed: \(garage())")
        App.settle(2) // a warm fix, as with the app open
        App.slideToOpen(app, app.buttons["garage.slide"])
        step("face-id near-open")
        XCTAssertTrue(App.waitFor(timeout: 30) { garage().contains("Open") }, "Face ID or the open script failed: \(garage())")
        reportTiming(app)
        XCTAssertTrue(App.waitFor(timeout: 90) { garage().contains("Open") && !garage().contains("Opening") }, "never finished opening: \(garage())")
        App.settle()
        snap("realhub-garage-open")
        app.buttons["garage.close"].tap()
        XCTAssertTrue(App.waitFor(timeout: 90) { garage().contains("Closed") }, "garage never closed: \(garage())")

        // 6. Away: outside the zone the slide gives way to Get closer to open and Remote open.
        step("location away")
        XCTAssertTrue(App.waitFor(timeout: 20) { garage().contains("Get closer to open") }, "no away state outside the zone: \(garage())")
        XCTAssertFalse(app.buttons["garage.slide"].exists)
        App.settle(1)
        snap("realhub-garage-away")

        // 7. Remote open (10.2): Face ID, type OPEN, the hub opens and starts its 5:00 timer; the ring follows it.
        app.buttons["garage.remote"].tap()
        step("face-id remote")
        let field = app.textFields["remote.field"]
        XCTAssertTrue(field.waitForExistence(timeout: 20), "no remote sheet after Face ID")
        field.typeText("OPEN")
        app.buttons["remote.open"].tap()
        let keepOpen = app.buttons["garage.keepopen"]
        XCTAssertTrue(keepOpen.waitForExistence(timeout: 20), "no countdown after the remote open")
        step("timer active")
        XCTAssertTrue(App.waitFor(timeout: 90) { garage().contains("Open") && !garage().contains("Opening") }, "remote open didn't open: \(garage())")
        App.settle(1)
        snap("realhub-garage-remote")
        // Someone at the warehouse keeps it open: the hub cancels the auto-close, and the ring goes with its timer.
        step("location near")
        App.settle(3)
        keepOpen.tap()
        XCTAssertTrue(App.waitFor(timeout: 15) { !keepOpen.exists }, "Keep open didn't stop the hub's countdown")
        step("timer idle")
        app.buttons["garage.close"].tap()
        XCTAssertTrue(App.waitFor(timeout: 90) { garage().contains("Closed") }, "garage never closed: \(garage())")

        // 8. Outside, past the app's own check (-skipNearCheck, debug only): the hub refuses with outside_zone.
        app.terminate()
        app = launch(["-skipNearCheck"])
        App.waitForTwin(app, settle: 2)
        step("location away")
        App.settle(3)
        XCTAssertTrue(app.buttons["garage.slide"].waitForExistence(timeout: 20))
        App.slideToOpen(app, app.buttons["garage.slide"])
        step("face-id outside")
        let refused = App.element(app, "garage.refused")
        XCTAssertTrue(refused.waitForExistence(timeout: 30), "the hub didn't refuse an outside fix")
        XCTAssertEqual(refused.value as? String, "outside_zone")
        XCTAssertTrue(App.containing(app, "The hub couldn't confirm you're at the warehouse.").exists)
        App.settle(0.5)
        snap("realhub-garage-refused")
        App.settle(3)
        XCTAssertTrue(garage().contains("Closed"), "the door moved after a refusal: \(garage())")
        step("location near")

        XCTAssertTrue(showsUsername, "Settings should show the login username: sign out and sign in again on this build")
    }

    /// Round 6 (design.md 11) against hub-people's dev hub: presence, Ghost mode and the PS5 from the hub reach the
    /// strip, cards and rows; only your own card has the picker, and its choice lands in your activity helper.
    /// scripts/realhub.sh runs hub/dev/people.sh for each `people` step.
    func testPeopleAgainstDevHub() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["HOMEDT_REAL_HUB"] == "1", "run via scripts/realhub.sh")
        continueAfterFailure = false
        step("people reset")
        let app = launch()
        XCTAssertTrue(app.tabBars.buttons["Devices"].waitForExistence(timeout: 15), "not signed in: sign in on the simulator first")
        App.waitForTwin(app, settle: 2)
        let aayush = App.element(app, "herenow.aayush"), sid = App.element(app, "herenow.sid")
        let line = { (e: XCUIElement) in e.value as? String ?? "" }
        XCTAssertTrue(sid.waitForExistence(timeout: 10), "no Here now strip")
        XCTAssertTrue(App.waitFor(timeout: 20) { line(sid).lowercased().contains("here") && line(aayush).lowercased().contains("here") },
                      "both should be here: \(line(aayush)) / \(line(sid))")
        XCTAssertTrue(App.element(app, "herenow.face.sid").exists)
        App.settle(1)
        snap("realhub-people-strip")

        // Sid leaves: Away. Aayush in Ghost mode: Away to anyone else.
        step("people out sid")
        XCTAssertTrue(App.waitFor(timeout: 30) { line(sid) == "Away" }, "Sid never showed away: \(line(sid))")
        step("people ghost aayush on")
        let mine = App.element(app, "activity.automatic")
        XCTAssertTrue(App.waitFor(timeout: 20) { line(aayush) == "Away" || line(aayush).hasPrefix("Ghost mode") }, "Ghost mode didn't reach the app: \(line(aayush))")
        App.settle(1)
        snap("realhub-people-away")
        step("people ghost aayush off")
        step("people in sid")
        XCTAssertTrue(App.waitFor(timeout: 30) { line(sid).lowercased().contains("here") }, "Sid never came back: \(line(sid))")

        // The PS5 from the hub: a read-only row and card with the game.
        step("people ps5 play") // Gran Turismo 7, people.sh's default
        let ps5 = App.element(app, "row.ps5")
        XCTAssertTrue(App.waitFor(timeout: 30) { (ps5.value as? String ?? "").contains("Gran Turismo 7") }, "PS5 row: \(ps5.value as? String ?? "")")
        App.dragSheet(app, toY: 106)
        ps5.tap()
        XCTAssertTrue(App.element(app, "card.console").waitForExistence(timeout: 5))
        App.settle(1)
        snap("realhub-ps5-card")
        app.buttons["card.close"].tap()
        App.settle(1)
        App.dragSheet(app, toY: 335)

        // Cards: the picker only on your own (the signed-in user's person, by user_id); its choice reaches the hub.
        var owners: [String] = []
        for (id, tile) in [("sid", sid), ("aayush", aayush)] {
            tile.tap()
            XCTAssertTrue(App.element(app, "person.\(id)").waitForExistence(timeout: 5))
            App.settle(1)
            if id == "sid" { snap("realhub-person-card-sid") }
            if mine.waitForExistence(timeout: 1.5) {
                owners.append(id)
                App.element(app, "activity.working").tap()
                step("state input_select.homedt_activity_\(id) working")
                App.element(app, "activity.automatic").tap()
                step("state input_select.homedt_activity_\(id) automatic")
            }
            app.buttons["card.close"].tap()
            App.settle(1)
        }
        XCTAssertLessThanOrEqual(owners.count, 1, "a picker showed on more than one card: \(owners)")
        print("HOMEDT_PEOPLE picker on: \(owners.first.map { "\($0)'s card only (signed in as \($0)), writes checked on the hub" } ?? "no card (signed in as someone without a person, homedt-test)")")
        step("people ps5 off")
        step("people reset")
    }

    private func launch(_ extra: [String] = []) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-realhub"] + extra
        app.launch()
        App.allowSystemPrompt()
        return app
    }

    /// Prints a numbered marker scripts/realhub.sh acts on, then gives it a moment.
    private func step(_ name: String) {
        steps += 1
        print("HOMEDT_STEP \(steps) \(name)")
        fflush(stdout)
        Thread.sleep(forTimeInterval: 1)
    }

    /// Release to the hub's reply for the open just made (10.6), for the report.
    private func reportTiming(_ app: XCUIApplication) {
        let marker = App.element(app, "garage.timing")
        if marker.waitForExistence(timeout: 5), let line = marker.value as? String {
            print("HOMEDT_TIMING \(line)")
            fflush(stdout)
        }
    }

    private func value(_ s: XCUIElement) -> String { s.value as? String ?? "" }

    private func flip(_ toggle: XCUIElement) {
        let inner = toggle.switches.firstMatch
        (inner.exists ? inner : toggle).tap()
    }
}
