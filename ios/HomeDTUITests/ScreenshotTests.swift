import XCTest

/// Every screen in docs/prompts/round2/ios-screens.md, in demo mode, with stable names.
/// scripts/shots.sh runs these and exports each attachment to ios/shots/<name>.png.
@MainActor
final class ScreenshotTests: XCTestCase {
    // MARK: Login

    /// Sign-in through the demo hub (`-demoAuth`): first visit, wrong password, two-factor, connecting,
    /// then a relaunch greets the username typed at sign-in.
    func testLogin() {
        var app = App.launch(["-demoAuth", "-resetUser", "-loginStep", "connecting"], demo: false)
        let greeting = App.element(app, "login.greeting")
        XCTAssertTrue(greeting.waitForExistence(timeout: 15))
        XCTAssertEqual(greeting.label, "Welcome")
        App.waitForTwin(app)
        snap("login-first")

        App.type("home.example.com", into: app.textFields["Hub address"])
        App.type("ash", into: app.textFields["Username"])
        App.type("wrong", into: app.secureTextFields["Password"])
        app.buttons["Sign in"].tap()
        XCTAssertTrue(App.containing(app, "Wrong username or password.").waitForExistence(timeout: 5))
        App.settle(0.8)
        snap("login-error")

        let password = app.secureTextFields["Password"]
        password.tap()
        password.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 5) + "secret")
        app.buttons["Sign in"].tap()
        let code = app.textFields["Two-factor code"]
        XCTAssertTrue(code.waitForExistence(timeout: 5), "two-factor step didn't show")
        App.settle(1)
        app.typeText("123")
        App.settle(0.4)
        snap("login-2fa")

        app.typeText("456")
        XCTAssertTrue(App.element(app, "login.connecting").waitForExistence(timeout: 8), "connecting step didn't show")
        XCTAssertTrue(App.waitFor(timeout: 5) { greeting.label == "Welcome, ash" }, "greeting is \(greeting.label)")
        App.settle(2.5)
        snap("login-connecting")

        // Relaunch: the username typed at sign-in is remembered on the device.
        app.terminate()
        app = App.launch(["-demoAuth"], demo: false)
        let remembered = App.element(app, "login.greeting")
        XCTAssertTrue(remembered.waitForExistence(timeout: 15))
        XCTAssertEqual(remembered.label, "Welcome, ash")
        App.waitForTwin(app)
        snap("login-remembered")
    }

    func testLoading() {
        let app = App.launch(["-holdLoading"])
        XCTAssertTrue(app.tabBars.buttons["Devices"].waitForExistence(timeout: 15))
        App.settle(2)
        snap("loading")
    }

    func testTwinLoadsOverCustomScheme() {
        let app = App.launch()
        App.waitForTwin(app, settle: 0)
        let url = app.staticTexts["twin.ready"].value as? String ?? ""
        XCTAssertTrue(url.hasPrefix("homedt://twin/"), "twin loaded from \(url)")
    }

    // MARK: Devices

    func testDevices() {
        let app = App.launch()
        App.waitForTwin(app)
        snap("devices-half")
        snap("garage-closed")

        App.dragSheet(app, toY: 106)
        XCTAssertTrue(app.textFields["Search devices"].waitForExistence(timeout: 3), "search didn't appear at full")
        snap("devices-full")

        App.type("light", into: app.textFields["Search devices"])
        App.settle(0.8)
        snap("devices-search")
        app.buttons["Cancel"].tap()
        App.settle(0.6)

        App.dragSheet(app, toY: 608)
        App.settle(1.5)
        snap("devices-peek")
        XCTAssertTrue(App.element(app, "pin.cluster").exists, "no cluster pin on screen")
        snap("pins-cluster")
    }

    func testPinSelected() {
        let app = App.launch(["-detent", "peek"])
        App.waitForTwin(app)
        let pin = app.buttons["pin.parking_motion"].exists ? app.buttons["pin.parking_motion"] : app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'pin.' AND identifier != 'pin.cluster'")).firstMatch
        XCTAssertTrue(pin.waitForExistence(timeout: 5), "no pin to tap")
        pin.tap()
        XCTAssertTrue(app.buttons["card.close"].waitForExistence(timeout: 5))
        App.settle(1.5)
        snap("pins-selected")
    }

    // MARK: Cards

    func testCards() {
        let cards: [(shot: String, device: String, extra: [String])] = [
            ("card-strip", "tv_stand_strip", []),
            ("card-light", "parking_light_left", ["-scenario", "all_on"]),
            ("card-light-temp", "man_cave_light", []),
            ("card-thermostat", "thermostat", []),
            ("card-tv", "tv", []),
            ("card-soundbar", "soundbar", []),
            ("card-garage", "garage_door", []),
            ("card-camera", "garage_camera", []),
            ("card-sensor", "tv_stand_sensor", []),
            ("card-motion", "parking_motion", []),
        ]
        for card in cards {
            XCTContext.runActivity(named: card.shot) { _ in
                let app = App.launch(["-open", card.device] + card.extra)
                App.waitForTwin(app)
                XCTAssertTrue(app.buttons["card.close"].waitForExistence(timeout: 5), "\(card.device) card didn't open")
                App.settle(1)
                snap(card.shot)
                app.terminate()
            }
        }
    }

    // MARK: Tabs

    func testTabs() {
        let app = App.launch()
        App.waitForTwin(app)
        App.tab("Glow", in: app)
        snap("glow-half")
        App.tab("Moods", in: app)
        snap("moods-half")
        App.tab("Climate", in: app)
        App.settle(0.6)
        snap("climate-half")
        App.dragSheet(app, toY: 106)
        App.settle(0.8)
        snap("climate-full")
    }

    func testMoodActive() {
        let app = App.launch(["-tab", "moods", "-scenario", "mood_movie"])
        App.waitForTwin(app)
        XCTAssertTrue(App.containing(app, "Active").waitForExistence(timeout: 10), "Movie never became active")
        App.settle(1.5)
        snap("moods-active")
    }

    func testCO() {
        var app = App.launch(["-tab", "climate", "-scenario", "co_elevated"])
        App.waitForTwin(app)
        XCTAssertTrue(App.element(app, "banner").waitForExistence(timeout: 5))
        snap("climate-co-elevated")
        app.terminate()

        app = App.launch(["-tab", "climate", "-scenario", "co_danger"])
        App.waitForTwin(app)
        XCTAssertTrue(App.containing(app, "CO is high").waitForExistence(timeout: 5))
        snap("climate-co-danger")
        app.terminate()

        app = App.launch(["-scenario", "co_danger"])
        App.waitForTwin(app)
        XCTAssertTrue(App.containing(app, "CO is high").waitForExistence(timeout: 5))
        snap("banner-co-danger")
    }

    // MARK: Garage

    func testGarage() {
        var app = App.launch(["-holdFaceID"])
        App.waitForTwin(app)
        let slide = app.buttons["garage.slide"]
        XCTAssertTrue(slide.waitForExistence(timeout: 5))
        App.slideToOpen(app, slide)
        XCTAssertTrue(App.containing(app, "Confirm with Face ID").waitForExistence(timeout: 3), "no confirming state")
        App.settle(0.6)
        snap("garage-confirming")
        app.terminate()

        for (shot, scenario, word) in [("garage-opening", "garage_opening", "Opening"), ("garage-open", "garage_open", "Open"), ("garage-unavailable", "garage_unavailable", "Unavailable")] {
            app = App.launch(["-scenario", scenario])
            App.waitForTwin(app)
            XCTAssertTrue(App.containing(app, word).waitForExistence(timeout: 5), "\(shot): no \(word)")
            snap(shot)
            app.terminate()
        }
    }

    // MARK: Garage safety (design.md 10, Round 4)

    /// Away, checking, no permission and refused, each from its DemoHub scenario.
    func testGarageSafetyStates() {
        var app = App.launch(["-scenario", "garage_away"], appDefault: true)
        App.waitForTwin(app)
        XCTAssertTrue(App.containing(app, "Get closer to open").waitForExistence(timeout: 5), "no away state")
        XCTAssertTrue(app.buttons["garage.remote"].exists, "no Remote open")
        XCTAssertFalse(app.buttons["garage.slide"].exists, "the slide shows while away")
        App.settle(0.6)
        snap("garage-away")
        app.terminate()

        app = App.launch(["-scenario", "garage_no_permission"], appDefault: true)
        App.waitForTwin(app)
        XCTAssertTrue(App.containing(app, "Turn on location to open").waitForExistence(timeout: 5), "no permission state")
        XCTAssertTrue(app.buttons["garage.permission"].exists)
        App.settle(0.6)
        snap("garage-no-permission")
        app.terminate()

        // No fix ever arrives: released past the threshold, the knob holds with a spinner (10.5).
        app = App.launch(["-scenario", "garage_checking", "-holdChecking"], appDefault: true)
        App.waitForTwin(app)
        XCTAssertTrue(App.containing(app, "Finding you").waitForExistence(timeout: 5))
        App.slideToOpen(app, app.buttons["garage.slide"])
        XCTAssertTrue(App.element(app, "garage.checking").waitForExistence(timeout: 3), "no checking spinner")
        App.settle(0.5)
        snap("garage-checking")
        app.terminate()

        // Inside the zone, but the hub refuses: banner, shake, the door stays closed.
        app = App.launch(["-scenario", "garage_refused"], appDefault: true)
        App.waitForTwin(app)
        App.slideToOpen(app, app.buttons["garage.slide"])
        XCTAssertTrue(App.containing(app, "The hub couldn't confirm you're at the warehouse.").waitForExistence(timeout: 8), "no refusal")
        App.settle(0.8)
        snap("garage-refused")
        XCTAssertTrue(App.containing(app, "Closed").exists)
    }

    /// Remote open: Face ID (demo), the sheet with OPEN typed, then the countdown with Keep open.
    func testGarageRemote() {
        let app = App.launch(["-scenario", "garage_remote"], appDefault: true)
        App.waitForTwin(app)
        let remote = app.buttons["garage.remote"]
        XCTAssertTrue(remote.waitForExistence(timeout: 5))
        remote.tap()
        let field = app.textFields["remote.field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5), "no remote sheet")
        XCTAssertTrue(App.containing(app, "Open from here?").exists)
        field.typeText("OPEN")
        App.settle(0.8)
        snap("garage-remote-sheet")
        app.buttons["remote.open"].tap()
        XCTAssertTrue(app.buttons["garage.keepopen"].waitForExistence(timeout: 15), "no Keep open after the remote open")
        App.settle(1)
        snap("garage-remote-countdown")
    }

    // MARK: Banners

    func testBanners() {
        var app = App.launch(["-scenario", "offline"])
        App.waitForTwin(app)
        XCTAssertTrue(App.containing(app, "Hub offline").waitForExistence(timeout: 8), "no offline banner")
        App.settle(0.8)
        snap("banner-offline")
        app.terminate()

        app = App.launch(["-scenario", "reconnecting"])
        App.waitForTwin(app)
        XCTAssertTrue(App.containing(app, "Reconnecting").waitForExistence(timeout: 8), "no reconnecting banner")
        App.settle(0.8)
        snap("banner-reconnecting")
    }

    // MARK: Settings and accessibility

    func testSettings() {
        let app = App.launch(["-settings"])
        App.waitForTwin(app)
        XCTAssertTrue(app.buttons["Sign out"].waitForExistence(timeout: 5))
        App.settle(0.8)
        snap("settings")
    }

    func testDynamicTypeAX3() {
        let ax3 = ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        var app = App.launch(ax3)
        App.waitForTwin(app)
        snap("ax3-devices")
        app.terminate()

        app = App.launch(ax3 + ["-open", "thermostat"])
        App.waitForTwin(app)
        XCTAssertTrue(app.buttons["card.close"].waitForExistence(timeout: 5))
        App.settle(1)
        snap("ax3-card-thermostat")
    }

    func testReduceTransparency() {
        let app = App.launch(["-reduceTransparency"])
        App.waitForTwin(app)
        snap("reduce-transparency-devices")
    }

    // MARK: Round 3 (design.md 9)

    /// 9.1: the model on top of each tab at peek, the way the app launches.
    func testPeek() {
        let app = App.launch(appDefault: true)
        App.waitForTwin(app, settle: 3)
        snap("peek-devices")
        for (tab, shot) in [("Glow", "peek-glow"), ("Moods", "peek-moods"), ("Climate", "peek-climate")] {
            App.tab(tab, in: app)
            App.settle(1.6)
            snap(shot)
        }
    }

    /// 9.3: Recenter shows once the camera has left the default framing.
    func testRecenterVisible() {
        let app = App.launch(appDefault: true)
        App.waitForTwin(app)
        XCTAssertFalse(App.recenterShown(app), "Recenter showed before the camera moved")
        App.pan(app, from: CGPoint(x: 40, y: 450), to: CGPoint(x: 240, y: 460))
        XCTAssertTrue(App.waitFor(timeout: 4) { App.recenterShown(app) }, "Recenter didn't show after an orbit")
        App.settle(1.5)
        snap("recenter-visible")
    }

    // MARK: Round 6 (design.md 11)

    /// The Here now strip, Sid's card (no picker for Aayush) and Aayush's own card with the picker.
    func testPeople() {
        let app = App.launch()
        App.waitForTwin(app)
        let sid = App.element(app, "herenow.sid")
        XCTAssertTrue(sid.waitForExistence(timeout: 5), "no Here now strip")
        XCTAssertTrue(App.element(app, "herenow.face.sid").exists, "no faces next to the title while people are here")
        snap("people-strip")

        sid.tap()
        XCTAssertTrue(App.element(app, "person.sid").waitForExistence(timeout: 5), "Sid's card didn't open")
        XCTAssertFalse(App.element(app, "activity.automatic").exists, "Aayush can't set Sid's activity")
        App.settle(1)
        snap("person-card-sid")

        app.buttons["card.close"].tap()
        App.settle(0.8)
        App.element(app, "herenow.aayush").tap()
        XCTAssertTrue(App.element(app, "activity.automatic").waitForExistence(timeout: 15), "no picker on your own card")
        App.element(app, "activity.coding").tap()
        XCTAssertTrue(App.waitFor(timeout: 5) { App.element(app, "activity.coding").isSelected }, "Coding didn't stick")
        App.settle(1)
        snap("person-card-me-picker")
    }

    /// Ghost mode on in Settings: everyone else sees you as away.
    func testGhostMode() {
        let app = App.launch(["-settings"])
        App.waitForTwin(app)
        let toggle = app.switches["ghost.toggle"]
        XCTAssertTrue(toggle.waitForExistence(timeout: 5), "no Ghost mode in Settings")
        XCTAssertEqual(toggle.value as? String, "0")
        toggle.tap()
        XCTAssertTrue(App.waitFor(timeout: 5) { toggle.value as? String == "1" }, "Ghost mode didn't turn on")
        App.settle(1)
        snap("ghost-mode")
    }

    /// The PS5's read-only card while a game plays.
    func testPS5Card() {
        let app = App.launch(["-open", "ps5", "-scenario", "ps5_playing"])
        App.waitForTwin(app)
        XCTAssertTrue(App.element(app, "card.console").waitForExistence(timeout: 5))
        XCTAssertTrue(App.containing(app, "Gran Turismo 7").exists)
        snap("ps5-card")
    }

    /// Settings > Place devices: edit mode, a device picked, waiting for a floor tap.
    func testPlaceDevices() {
        let app = App.launch(["-settings"])
        App.waitForTwin(app)
        let place = app.buttons["Place devices"]
        XCTAssertTrue(place.waitForExistence(timeout: 5))
        place.tap()
        App.settle(1.5)
        let row = App.element(app, "place.thermostat")
        XCTAssertTrue(row.waitForExistence(timeout: 5), "no device list in Place devices")
        row.tap()
        XCTAssertTrue(App.waitFor(timeout: 3) { (App.element(app, "placing.hint").label).contains("Thermostat") })
        App.settle(1)
        snap("place-devices")
    }
}
