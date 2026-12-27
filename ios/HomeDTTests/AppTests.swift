import Foundation
import Testing
@testable import HomeDT

// MARK: - Dynamic accent (design.md 1.1.1)

struct AccentTests {
    private static let purple = RGB(hex: 0xA259FF)

    private func hueDistance(_ a: RGB, _ b: RGB) -> Double {
        let d = abs(OKLCH(a).h - OKLCH(b).h).truncatingRemainder(dividingBy: 360)
        return min(d, 360 - d)
    }

    @Test func nothingOnGivesTheDefault() {
        #expect(AccentPalette.compute([]) == .default)
        #expect(AccentPalette.default.accent == RGB(hex: 0xA259FF))
        #expect(AccentPalette.compute([.init(color: Self.purple, brightness: 0, colorTempOnly: false)]) == .default)
    }

    @Test func purpleStripPlusWhiteLightStaysPurple() {
        let strip = AccentPalette.Input(color: RGB(hex: 0xAA3CFF), brightness: 1, colorTempOnly: false)
        let white = AccentPalette.Input(color: .colorTemp(4000), brightness: 1, colorTempOnly: true)
        let accent = AccentPalette.compute([strip, white])
        #expect(hueDistance(accent.accent, Self.purple) < 15, "hue \(OKLCH(accent.accent).h)")
        #expect(abs(OKLCH(accent.accent).l - 0.63) < 0.01)
        #expect(abs(OKLCH(accent.accentText).l - 0.75) < 0.01)
        #expect(OKLCH(accent.accent).c >= 0.13)
    }

    @Test func followsTheDominantColor() {
        let teal = AccentPalette.compute([.init(color: RGB(hex: 0x2DD4E0), brightness: 1, colorTempOnly: false)])
        #expect(hueDistance(teal.accent, RGB(hex: 0x2DD4E0)) < 5)
        // A dim purple loses to a bright teal.
        let mixed = AccentPalette.compute([
            .init(color: RGB(hex: 0x2DD4E0), brightness: 1, colorTempOnly: false),
            .init(color: Self.purple, brightness: 0.1, colorTempOnly: false),
        ])
        #expect(hueDistance(mixed.accent, RGB(hex: 0x2DD4E0)) < hueDistance(mixed.accent, Self.purple))
    }

    @Test func oklchRoundTrips() {
        for hex: UInt32 in [0xA259FF, 0x34D399, 0xFF4D5E, 0x0B0F1A] {
            let c = RGB(hex: hex)
            let back = OKLCH(c).rgb
            #expect(c.distance(to: back) < 0.01, "\(String(hex, radix: 16))")
        }
    }
}

// MARK: - What a light's card offers follows the hub

struct LightCapabilityTests {
    private func light(_ modes: [String], state: String = "on", _ extra: [String: JSONValue] = [:]) -> DeviceInfo {
        let device = Device(id: "l", name: "L", kind: "light", entityId: "light.l", zone: "man_cave", position: [0, 0, 0])
        var attributes = extra
        attributes["supported_color_modes"] = .array(modes.map { .string($0) })
        let entity = HAEntityState(entityId: "light.l", state: state, attributes: attributes, lastChanged: nil)
        return DeviceInfo(device: device, states: ["light.l": entity])
    }

    @Test func colorBulbGetsTheWheel() {
        let bulb = light(["color_temp", "hs"], state: "on", ["color_mode": "hs", "rgb_color": [255, 0, 0], "brightness": 128])
        #expect(bulb.supportsColor && bulb.supportsBrightness && bulb.hasWarmth)
        #expect(bulb.rowState == "Red, 50%")
    }

    @Test func whiteBulbDoesNot() {
        let bulb = light(["color_temp"])
        #expect(!bulb.supportsColor && bulb.supportsBrightness)
    }

    @Test func wallSwitchIsOnAndOffOnly() {
        #expect(!light(["onoff"]).supportsBrightness)
        #expect(light(["onoff"]).rowState == "On")
        #expect(light(["onoff"], state: "off").rowState == "Off")
    }
}

// MARK: - Moods against DemoHub (design.md 6.5)

@MainActor
struct MoodTests {
    let devices = Contracts.loadDevices(includeSaved: false)

    private func hub() -> DemoHub {
        let h = DemoHub(devices: devices, speed: 50, timeline: false)
        h.start()
        return h
    }

    private func ids(_ kind: String) -> [String] { devices.filter { $0.kind == kind }.map(\.entityId) }
    private func brightnessPct(_ hub: DemoHub, _ id: String) -> Int? {
        hub.states[id]?.attributes["brightness"]?.doubleValue.map { Int(($0 / 255 * 100).rounded()) }
    }

    private func run(_ mood: Mood, on hub: DemoHub) async -> MoodEngine {
        let engine = MoodEngine()
        await engine.apply(mood, hub: hub, devices: devices)
        return engine
    }

    @Test func party() async throws {
        let hub = hub()
        let engine = await run(.party, on: hub)
        #expect(engine.active == .party)
        for id in ids("light_strip") {
            #expect(hub.states[id]?.state == "on")
            #expect(RGB(ha: hub.states[id]?.attributes["rgb_color"]) == RGB(ha: RGB(hex: 0xFF3DA6).ha))
            #expect(hub.states[id]?.attributes["effect"]?.stringValue == "Rainbow")
        }
        for id in ids("light") {
            #expect(hub.states[id]?.state == "on")
            #expect(brightnessPct(hub, id) == 60)
        }
        for id in ids("soundbar") {
            #expect(hub.states[id]?.state != "off")
            #expect(hub.states[id]?.attributes["volume_level"]?.doubleValue == 0.6)
        }
    }

    @Test func movie() async throws {
        let hub = hub()
        for id in ids("tv") { try await hub.callService("media_player", "turn_off", entityId: id) }
        let engine = await run(.movie, on: hub)
        #expect(engine.active == .movie)
        for id in ids("light") { #expect(hub.states[id]?.state == "off") }
        for id in ids("light_strip") {
            #expect(hub.states[id]?.state == "on")
            #expect(brightnessPct(hub, id) == 20)
            #expect(RGB(ha: hub.states[id]?.attributes["rgb_color"]) == RGB(ha: RGB(hex: 0xA259FF).ha))
            #expect(hub.states[id]?.attributes["effect"]?.stringValue == "None")
        }
        for id in ids("tv") { #expect(hub.states[id]?.state != "off") }
    }

    @Test func focus() async throws {
        let hub = hub()
        let engine = await run(.focus, on: hub)
        #expect(engine.active == .focus)
        for id in ids("light") {
            #expect(hub.states[id]?.state == "on")
            #expect(brightnessPct(hub, id) == 100)
            #expect(hub.states[id]?.attributes["color_temp_kelvin"]?.doubleValue == 6500)
        }
        for id in ids("light_strip") + ids("tv") { #expect(hub.states[id]?.state == "off") }
    }

    @Test func night() async throws {
        let hub = hub()
        let engine = await run(.night, on: hub)
        #expect(engine.active == .night)
        for id in ids("light") {
            #expect(hub.states[id]?.state == "on")
            #expect(brightnessPct(hub, id) == 10)
            #expect(hub.states[id]?.attributes["color_temp_kelvin"]?.doubleValue == 2700)
        }
        for id in ids("light_strip") + ids("tv") + ids("soundbar") { #expect(hub.states[id]?.state == "off") }
    }

    @Test func awayClosesTheGarageAndSetsHeatTo55() async throws {
        let hub = hub()
        let garage = try #require(ids("garage_door").first)
        try await hub.callService("cover", "open_cover", entityId: garage)
        for _ in 0..<100 where hub.states[garage]?.state != "open" { try await Task.sleep(for: .milliseconds(20)) }
        #expect(hub.states[garage]?.state == "open")

        let engine = await run(.away, on: hub)
        #expect(engine.active == .away)
        for _ in 0..<100 where hub.states[garage]?.state != "closed" { try await Task.sleep(for: .milliseconds(20)) }
        #expect(hub.states[garage]?.state == "closed")
        for id in ids("light") + ids("light_strip") + ids("tv") + ids("soundbar") { #expect(hub.states[id]?.state == "off") }
        for id in ids("thermostat") { #expect(hub.states[id]?.attributes["temperature"]?.doubleValue == 55) }
    }

    @Test func activeMoodEndsWhenADeviceIsChangedByHand() async throws {
        let hub = hub()
        let engine = MoodEngine()
        hub.addListener { engine.observe($0) }
        await engine.apply(.movie, hub: hub, devices: devices)
        #expect(engine.active == .movie)
        // Timeline-style attribute noise on a mood device doesn't end it.
        hub.advance(seconds: 30)
        #expect(engine.active == .movie)
        // Turning a light back on by hand does.
        let light = try #require(ids("light").first)
        try await hub.callService("light", "turn_on", entityId: light)
        #expect(engine.active == nil)
    }

    @Test func failedCallMarksTheMoodFailed() async throws {
        let hub = hub()
        hub.setOffline(true)
        let engine = await run(.focus, on: hub)
        #expect(engine.active == nil)
        #expect(engine.failed == .focus)
    }
}

// MARK: - Greeting from the stored login username (design.md 3.23, 6.8)

@MainActor
struct GreetingTests {
    @Test func greetingCopy() {
        #expect(AccountStore.greeting(for: nil) == "Welcome")
        #expect(AccountStore.greeting(for: "") == "Welcome")
        #expect(AccountStore.greeting(for: "ash") == "Welcome, ash")
    }

    @Test func storeRemembersAndForgets() {
        let store = MemoryStore()
        let account = AccountStore(store: store)
        #expect(account.username == nil)
        account.remember("Ash.K_01")
        #expect(AccountStore(store: store).username == "Ash.K_01")
        account.forget()
        #expect(account.username == nil)
    }

    @Test func signInStoresTheUsernameExactlyAsTyped() async throws {
        let store = MemoryStore()
        let session = Session(store: store, demoAuth: true, fresh: true)
        #expect(session.greeting == "Welcome")

        let url = URL(string: "https://home.example.com")!
        let typed = "Ash.K_01" // the hub's display name for this user is DemoAuth.displayName
        guard case .needsMFA(let flow) = try await session.signIn(baseURL: url, username: typed, password: "secret") else {
            Issue.record("expected two-factor"); return
        }
        #expect(session.username == nil, "the username is stored only once sign-in succeeds")
        _ = try await session.submitMFA(baseURL: url, flowId: flow, code: "123456")
        #expect(session.isSignedIn)
        #expect(session.username == typed)
        #expect(session.greeting == "Welcome, Ash.K_01")
        #expect(!session.greeting.contains(DemoAuth.displayName))

        // A new launch remembers it on the sign-in screen.
        let relaunch = Session(store: store, demoAuth: true, fresh: true)
        #expect(!relaunch.isSignedIn)
        #expect(relaunch.greeting == "Welcome, Ash.K_01")

        // Signing out clears it.
        await session.signOut()
        #expect(session.username == nil)
        #expect(Session(store: store, demoAuth: true, fresh: true).greeting == "Welcome")
    }

    @Test func wrongPasswordAndCodeAreRejected() async throws {
        let session = Session(store: MemoryStore(), demoAuth: true, fresh: true)
        let url = URL(string: "https://home.example.com")!
        await #expect(throws: HAAuthError.self) { _ = try await session.signIn(baseURL: url, username: "ash", password: "wrong") }
        await #expect(throws: HAAuthError.self) { _ = try await session.submitMFA(baseURL: url, flowId: "x", code: "000000") }
        #expect(session.username == nil)
    }
}

// MARK: - Device copy (design.md 6.2)

@MainActor
struct DeviceCopyTests {
    let devices = Contracts.loadDevices(includeSaved: false)

    @Test func rowStatesAndNames() throws {
        let hub = DemoHub(devices: devices, timeline: false)
        hub.start()
        let info = { (id: String) in DeviceInfo(device: self.devices.first { $0.id == id }!, states: hub.states) }
        #expect(info("parking_light_left").name == "Parking light 1")
        #expect(info("parking_light_left").rowState == "Off")
        #expect(info("man_cave_light").rowState == "Warm, 70%")
        #expect(info("tv").rowState == "Playing Monday Night Football")
        #expect(info("thermostat").rowState == "66° now, heating")
        #expect(info("air_monitor").rowState.hasPrefix("CO "))
        #expect(info("garage_door").zone == .parking)
        #expect(info("thermostat").zone == .whole)
        #expect(COLevel(ppm: 8.9) == .good)
        #expect(COLevel(ppm: 9) == .elevated)
        #expect(COLevel(ppm: 30) == .danger)
    }
}

// MARK: - Pins (crash on the iPhone: views removed under a finger)

@MainActor
struct PinPlacementTests {
    let devices = Contracts.loadDevices(includeSaved: false)

    @Test func clustersAreDrawnByTheirFirstMemberAndHiddenPinsAreLeftOut() {
        let hub = DemoHub(devices: devices, timeline: false)
        hub.start()
        let infos = ["parking_light_left", "parking_light_right", "man_cave_light", "tv"].map { id in
            DeviceInfo(device: devices.first { $0.id == id }!, states: hub.states)
        }
        let anchors: [String: PinAnchor] = [
            "parking_light_left": PinAnchor(x: 100, y: 300, visible: true),
            "parking_light_right": PinAnchor(x: 120, y: 300, visible: true), // 20 pt away: clusters
            "man_cave_light": PinAnchor(x: 300, y: 300, visible: false),     // off screen
            "tv": PinAnchor(x: 300, y: 700, visible: true),                  // under the sheet
        ]
        let placed = PinsLayer.place(infos, anchors: anchors, band: 80...560, selection: nil)
        #expect(Set(placed.keys) == ["parking_light_left"])
        #expect(placed["parking_light_left"]?.members.map(\.id) == ["parking_light_left", "parking_light_right"])
        #expect(placed["parking_light_left"]?.x == 110)

        // The selected pin never clusters: both get their own slot.
        let selected = PinsLayer.place(infos, anchors: anchors, band: 80...560, selection: "parking_light_right")
        #expect(Set(selected.keys) == ["parking_light_left", "parking_light_right"])
    }
}
