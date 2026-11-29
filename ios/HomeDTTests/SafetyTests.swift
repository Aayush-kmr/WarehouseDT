import Foundation
import CoreLocation
import Testing
@testable import HomeDT

// Round 4: garage safety on the app side (design.md 10, docs/prompts/round4/README.md interface table).

/// A location source the test moves by hand.
@MainActor
final class FakeLocation: LocationSource {
    var auth: LocationAuth = .whenInUse
    var latest: LocationFix?
    var region: RegionState = .unknown
    var onChange: (() -> Void)?
    var onRegionEvent: ((Bool, LocationFix?) -> Void)?
    private(set) var running = false
    private(set) var refreshes = 0
    private(set) var monitored: WarehouseZone?
    /// What a refresh delivers, if anything.
    var onRefresh: (() -> LocationFix?)?

    func requestAlways() {}
    func startUpdates() { running = true }
    func stopUpdates() { running = false }
    func refresh() {
        refreshes += 1
        if let fix = onRefresh?() { set(fix) }
    }
    func monitor(_ zone: WarehouseZone?) { monitored = zone }
    func set(_ fix: LocationFix?) { latest = fix; onChange?() }
    func setRegion(_ r: RegionState) { region = r; onChange?() }
}

/// Canned hub replies; the registrar keeps the requests it sent.
struct FakeTransport: HubTransport {
    var respond: @Sendable (URLRequest) -> (Data, Int) = { req in
        req.url?.path.hasSuffix("/api/mobile_app/registrations") == true
            ? (Data(#"{"webhook_id":"hook123","secret":null,"cloudhook_url":null,"remote_ui_url":null}"#.utf8), 201)
            : (Data("{}".utf8), 200)
    }
    func send(_ request: URLRequest) async throws -> (Data, Int) { respond(request) }
}

private let hubURL = URL(string: "http://hub.test:8123")!
private let testTokens = HATokens(baseURL: hubURL, accessToken: "token-abc", refreshToken: "r", expiresAt: .distantFuture)
private let identity = MobileAppIdentity(deviceId: "dev1", deviceName: "Test iPhone", model: "iPhone18,1", osVersion: "26.0",
                                         appVersion: "2.0 (1)", appName: "Home")

@MainActor
private func registrar(_ store: SecureStore = MemoryStore(), transport: FakeTransport = FakeTransport(),
                       access: HubAccess = HubAccess()) -> MobileAppRegistrar {
    MobileAppRegistrar(store: store, transport: transport, access: access, identity: { id in
        var i = identity
        i.deviceId = id
        return i
    })
}

private func body(_ req: URLRequest) -> JSONValue? {
    req.httpBody.flatMap { try? JSONDecoder().decode(JSONValue.self, from: $0) }
}

/// A signed-in demo session on a recording hub, with a hand-moved location.
@MainActor
private func garageRig(fix: LocationFix? = nil) async -> (AppModel, Session, SpyHub, FakeLocation) {
    let devices = Contracts.loadDevices(includeSaved: false)
    let hub = SpyHub(devices: devices)
    let session = Session(store: MemoryStore(), demoAuth: false, fresh: true, hub: hub, transport: FakeTransport())
    let model = AppModel()
    model.bind(session)
    let location = FakeLocation()
    model.garage.bind(session, location: location)
    model.garage.authenticate = { _ in true }
    model.garage.movementTimeout = .milliseconds(600)
    model.garage.fixWait = .milliseconds(300)
    location.set(fix)
    return (model, session, hub, location)
}

/// A fix `meters` north of the demo zone's center.
@MainActor
private func fix(north meters: Double, accuracy: Double = 8, age: TimeInterval = 2) -> LocationFix {
    LocationFix(latitude: DemoHub.zoneCenter.latitude + meters / 111_000, longitude: DemoHub.zoneCenter.longitude,
                accuracy: accuracy, timestamp: Date().addingTimeInterval(-age))
}

@MainActor
private func scriptCalls(_ hub: SpyHub, _ script: String) -> [[String: JSONValue]] {
    zip(hub.calls, hub.payloads).filter { $0.0 == "script.turn_on \(script)" }.map(\.1)
}

@MainActor
private func waitUntil(_ timeout: Double = 3, _ condition: @MainActor () -> Bool) async {
    let end = Date().addingTimeInterval(timeout)
    while !condition(), Date() < end { try? await Task.sleep(for: .milliseconds(20)) }
}

// MARK: - Registration and push (10.3)

@MainActor
struct RegistrationTests {
    @Test func registrationPayloadMatchesTheReadmeTable() async throws {
        let store = MemoryStore()
        let r = registrar(store)
        await r.setPushToken("a1b2c3", tokens: nil) // the token can arrive before sign-in
        await r.register(testTokens)

        let req = try #require(r.sent.last)
        #expect(req.httpMethod == "POST")
        #expect(req.url?.absoluteString == "http://hub.test:8123/api/mobile_app/registrations")
        #expect(req.value(forHTTPHeaderField: "Authorization") == "Bearer token-abc")
        let b = try #require(body(req))
        #expect(b["app_id"]?.stringValue == "smarterhomes")
        #expect(b["app_data"]?["push_token"]?.stringValue == "a1b2c3")
        #expect(b["app_data"]?["push_url"]?.stringValue == r.pushURL)
        #expect(b["app_data"]?.objectValue?.count == 2)
        // Home Assistant's required fields (mobile_app RegistrationsView).
        for key in ["app_name", "app_version", "device_name", "manufacturer", "model", "os_name", "os_version", "device_id"] {
            #expect(b[key]?.stringValue?.isEmpty == false, "missing \(key)")
        }
        #expect(b["supports_encryption"] == .bool(false))
        // The webhook ID is kept in the secure store (the Keychain in the app).
        #expect(r.registration?.webhookId == "hook123")
        let saved = try #require(store.get("mobile_app.registration"))
        #expect(String(decoding: saved, as: UTF8.self).contains("hook123"))
        #expect(MobileAppRegistrar(store: store, transport: FakeTransport()).registration?.webhookId == "hook123")
    }

    @Test func withoutAPushTokenAppDataIsEmpty() {
        // Home Assistant takes both push keys or neither.
        #expect(MobileAppRegistrar.appData(pushToken: nil, pushURL: "http://relay/push") == [:])
        #expect(MobileAppRegistrar.registrationBody(identity, pushToken: nil, pushURL: "x")["app_data"] == [:])
    }

    @Test func pushTokenChangesTriggerReRegistration() async throws {
        let r = registrar()
        await r.register(testTokens)
        #expect(r.sent.count == 1)

        await r.setPushToken("token-one", tokens: testTokens)
        let update = try #require(r.sent.last.flatMap(body))
        #expect(r.sent.last?.url?.absoluteString == "http://hub.test:8123/api/webhook/hook123")
        #expect(update["type"]?.stringValue == "update_registration")
        #expect(update["data"]?["app_data"]?["push_token"]?.stringValue == "token-one")
        #expect(r.registration?.pushToken == "token-one")

        // Same token: nothing sent. A new one: sent again.
        await r.setPushToken("token-one", tokens: testTokens)
        #expect(r.sent.count == 2)
        await r.setPushToken("token-two", tokens: testTokens)
        #expect(r.sent.count == 3)
        #expect(r.sent.last.flatMap(body)?["data"]?["app_data"]?["push_token"]?.stringValue == "token-two")

        // A relaunch with the token unchanged sends nothing.
        await r.register(testTokens)
        #expect(r.sent.count == 3)
    }

    @Test func aRemovedRegistrationIsMadeAgain() async {
        let gone = FakeTransport { req in
            req.url?.path.contains("/api/webhook/") == true ? (Data(), 410)
                : (Data(#"{"webhook_id":"hook456"}"#.utf8), 201)
        }
        let r = registrar(transport: gone)
        await r.register(testTokens)
        await r.setPushToken("t", tokens: testTokens)
        // update_registration answered 410: registered again, with the token.
        #expect(r.sent.last?.url?.path == "/api/mobile_app/registrations")
        #expect(r.sent.last.flatMap(body)?["app_data"]?["push_token"]?.stringValue == "t")
        #expect(r.registration?.webhookId == "hook456")
    }

    @Test func signOutStopsPushAndForgetsTheWebhook() async {
        let store = MemoryStore()
        let r = registrar(store)
        await r.setPushToken("t", tokens: nil)
        await r.register(testTokens)
        let device = r.deviceId
        await r.unregister { _ in false }
        // The hub is told to stop pushing (empty app_data), then the webhook is forgotten.
        #expect(r.sent.last.flatMap(body)?["type"]?.stringValue == "update_registration")
        #expect(r.sent.last.flatMap(body)?["data"]?["app_data"] == [:])
        #expect(r.registration == nil)
        #expect(store.get("mobile_app.registration") == nil)
        // The entry stayed on the hub (not an admin): the next sign-in uses a new device ID.
        #expect(r.deviceId != device)
    }

    @Test func notificationActionsMatchTheirIds() {
        // The hub's buttons (hub-safety report): HOMEDT_CLOSE and HOMEDT_KEEP_OPEN.
        #expect(GarageNotificationAction(actionId: "HOMEDT_CLOSE") == .close)
        #expect(GarageNotificationAction(actionId: "HOMEDT_KEEP_OPEN") == .keepOpen)
        #expect(GarageNotificationAction(actionId: "garage_keep_open") == .keepOpen)
        #expect(GarageNotificationAction(actionId: "com.apple.UNNotificationDefaultActionIdentifier") == nil)
        // The relay's category is the action IDs joined with "+".
        let ids = Set(PushCenter.categories.map(\.identifier))
        #expect(ids.isSuperset(of: ["HOMEDT_CLOSE", "HOMEDT_KEEP_OPEN", "HOMEDT_KEEP_OPEN+HOMEDT_CLOSE"]))
    }

    @Test func notificationActionsFireTheHubsEventThroughTheWebhook() async throws {
        let r = registrar()
        await r.register(testTokens)
        #expect(await r.run(.close, actionId: "HOMEDT_CLOSE", garageEntity: "cover.garage_door"))
        let event = try #require(r.sent.last.flatMap(body))
        #expect(r.sent.count == 2)
        #expect(event["type"]?.stringValue == "fire_event")
        #expect(event["data"]?["event_type"]?.stringValue == "mobile_app_notification_action")
        #expect(event["data"]?["event_data"]?["action"]?.stringValue == "HOMEDT_CLOSE")

        // If the event can't be delivered, the service goes through the webhook itself.
        let failing = registrar(transport: FakeTransport { req in
            if req.url?.path.hasSuffix("/registrations") == true { return (Data(#"{"webhook_id":"h"}"#.utf8), 201) }
            let b = req.httpBody.map { String(decoding: $0, as: UTF8.self) } ?? ""
            return b.contains("fire_event") ? (Data(), 500) : (Data("{}".utf8), 200)
        })
        await failing.register(testTokens)
        #expect(await failing.run(.keepOpen, actionId: "HOMEDT_KEEP_OPEN", garageEntity: "cover.garage_door"))
        let call = try #require(failing.sent.last.flatMap(body))
        #expect(call["type"]?.stringValue == "call_service")
        #expect(call["data"]?["service_data"]?["entity_id"]?.stringValue == GarageScripts.keepOpen)
    }

    @Test func thePushRelayIsTheHubsAddress() {
        #expect(MobileAppRegistrar.defaultPushURL == "http://local-homedt-push:8080/push")
    }
}

// MARK: - Region (10.3)

@MainActor
struct RegionTests {
    @Test func regionEventsPostUpdateLocation() async throws {
        let (model, session, _, location) = await garageRig()
        defer { withExtendedLifetime(model) {} }
        await session.mobileApp.register(testTokens)
        #expect(session.mobileApp.registration?.webhookId == "hook123")
        // Only the warehouse region is watched.
        #expect(location.monitored == model.garage.zone)
        #expect(location.monitored?.radius == DemoHub.zoneRadius)

        let before = session.mobileApp.sent.count
        location.onRegionEvent?(true, fix(north: 30))
        await waitUntil { session.mobileApp.sent.count > before }
        let arrive = try #require(session.mobileApp.sent.last)
        #expect(arrive.url?.absoluteString == "http://hub.test:8123/api/webhook/hook123")
        let a = try #require(body(arrive))
        #expect(a["type"]?.stringValue == "update_location")
        #expect(a["data"]?["in_zones"] == [.string("zone.warehouse")])
        #expect(a["data"]?["location_name"]?.stringValue == "Warehouse")
        #expect(a["data"]?["gps"]?.arrayValue?.count == 2)
        #expect(a["data"]?["gps_accuracy"]?.doubleValue == 8)

        location.onRegionEvent?(false, nil)
        await waitUntil { session.mobileApp.sent.count > before + 1 }
        let l = try #require(session.mobileApp.sent.last.flatMap(body))
        #expect(l["type"]?.stringValue == "update_location")
        #expect(l["data"]?["location_name"]?.stringValue == "not_home")
        #expect(l["data"]?["in_zones"] == [])
        #expect(l["data"]?["gps"] == nil)
    }
}

// MARK: - Near only (10.1 layers 1 and 2, 10.6)

@MainActor
struct NearOnlyTests {
    @Test func theScriptCallCarriesTheFix() async throws {
        let f = fix(north: 25, accuracy: 12.3, age: 4)
        let (model, session, hub, _) = await garageRig(fix: f)
        #expect(model.garage.proximity == .near)
        await model.garage.open(session)
        let calls = scriptCalls(hub, GarageScripts.open)
        #expect(calls.count == 1)
        let v = try #require(calls.first?["variables"])
        #expect(v["latitude"]?.doubleValue == f.latitude)
        #expect(v["longitude"]?.doubleValue == f.longitude)
        #expect(v["accuracy"]?.doubleValue == 12.3)
        let age = try #require(v["fix_age"]?.doubleValue)
        #expect(age >= 4 && age < 10)
        #expect(model.garage.lastTiming != nil)
        // The demo hub's script opened the door.
        await waitUntil { session.info(kind: "garage_door")?.state == "opening" }
        #expect(session.info(kind: "garage_door")?.state == "opening")
    }

    @Test func aStaleOrInaccurateFixNeverReachesTheHub() async {
        for bad in [fix(north: 10, age: 45), fix(north: 10, accuracy: 250), fix(north: 900)] {
            let (model, session, hub, location) = await garageRig(fix: bad)
            await model.garage.open(session)
            #expect(scriptCalls(hub, GarageScripts.open).isEmpty, "sent \(bad)")
            #expect(model.garage.failures == 1)
            #expect(model.garage.checking == false)
            if bad.accuracy <= 100, bad.age() > 30 { #expect(location.refreshes >= 1) }
        }
    }

    @Test func checkingWaitsForAFreshFixThenOpens() async {
        let (model, session, hub, location) = await garageRig(fix: fix(north: 10, age: 40))
        location.onRefresh = { fix(north: 12, age: 0) }
        await model.garage.open(session)
        #expect(location.refreshes == 1)
        let age = scriptCalls(hub, GarageScripts.open).first?["variables"]?["fix_age"]?.doubleValue
        #expect(age != nil && age! < 2)
    }

    @Test func slideStartRefreshesAFixOlderThanTwentySeconds() async {
        let (model, _, _, location) = await garageRig(fix: fix(north: 10, age: 5))
        model.garage.slideStarted()
        #expect(location.refreshes == 0)
        location.set(fix(north: 10, age: 25))
        model.garage.slideStarted()
        #expect(location.refreshes == 1)
    }

    @Test func nearOrAwayIsDecidedFromTheCachedFixAndTheRegion() async {
        let (model, _, _, location) = await garageRig()
        #expect(model.garage.proximity == .unknown)
        location.setRegion(.inside)
        #expect(model.garage.proximity == .near) // the region at launch, before the first fix
        location.set(fix(north: 2000))
        #expect(model.garage.proximity == .away)
        location.set(fix(north: 40))
        #expect(model.garage.proximity == .near)
        location.set(fix(north: 400))
        #expect(model.garage.awayTransitions == 2)
        location.auth = .denied
        location.set(nil)
        #expect(model.garage.proximity == .noPermission)
    }

    @Test func gpsRelaxesOnlyFarFromTheWarehouse() {
        #expect(CoreLocationSource.tier(metersOutside: nil).accuracy == kCLLocationAccuracyBest)
        #expect(CoreLocationSource.tier(metersOutside: -20).filter == 10)
        #expect(CoreLocationSource.tier(metersOutside: 1900).accuracy == kCLLocationAccuracyBest)
        #expect(CoreLocationSource.tier(metersOutside: 2500) == (kCLLocationAccuracyHundredMeters, 100))
    }

    @Test func foregroundUpdatesStopInTheBackground() async {
        let (model, _, _, location) = await garageRig()
        model.garage.setActive(true)
        #expect(location.running)
        model.garage.setActive(false)
        #expect(!location.running)
    }

    @Test func aRefusalForThisUserShowsAndOneForAnotherUserDoesNot() async {
        let (model, session, hub, _) = await garageRig(fix: fix(north: 10))
        hub.inner.apply(.garageRefused)
        await model.garage.open(session)
        await waitUntil { model.garage.refused }
        #expect(model.garage.refused)
        #expect(model.garage.refusedReason == "tracker_far")
        #expect(model.banner(session) == .garageRefused)
        #expect(session.info(kind: "garage_door")?.state == "closed")

        model.garage.clearRefused()
        hub.inner.emitForTest(.fired(GarageScripts.refusedEvent, ["reason": "outside_zone", "user_id": "someone-else"]))
        #expect(!model.garage.refused)
    }

    @Test func aDoorThatDoesNotMoveCountsAsRefused() async {
        let (model, session, hub, _) = await garageRig(fix: fix(north: 10))
        hub.inner.silentOpens = true // the script runs but the door never moves
        await model.garage.open(session)
        await waitUntil(2) { model.garage.refused }
        #expect(model.garage.refused)
        #expect(model.garage.refusedReason == nil)
    }
}

// MARK: - Remote open (10.2)

@MainActor
struct RemoteOpenTests {
    @Test func remoteOpenNeedsTheWordThenStartsTheCountdown() async throws {
        let (model, session, hub, _) = await garageRig(fix: fix(north: 3000))
        #expect(model.garage.proximity == .away)
        await model.garage.remoteOpenTapped()
        #expect(model.garage.showRemoteSheet)

        #expect(await model.garage.confirmRemote("OPNE", session: session) == false)
        #expect(scriptCalls(hub, GarageScripts.remoteOpen).isEmpty)

        #expect(await model.garage.confirmRemote(" open ", session: session))
        #expect(scriptCalls(hub, GarageScripts.remoteOpen).first?["variables"]?["confirm"]?.stringValue == "OPEN")
        #expect(!model.garage.showRemoteSheet)
        let left = (model.garage.autoCloseAt?.timeIntervalSinceNow ?? 0)
        #expect(left > 295 && left <= 300)

        // The ring follows the hub's timer.
        let timerEnd = try #require(session.hub.states[GarageScripts.autoCloseTimer]?.attributes["finishes_at"]?.stringValue)
        #expect(session.hub.states[GarageScripts.autoCloseTimer]?.state == "active")
        #expect(abs((model.garage.autoCloseAt?.timeIntervalSince1970 ?? 0) - (ISO8601DateFormatter().date(from: timerEnd)?.timeIntervalSince1970 ?? 0)) < 1.5)

        await model.garage.keepOpen(session)
        #expect(scriptCalls(hub, GarageScripts.keepOpen).count == 1)
        await waitUntil { model.garage.autoCloseAt == nil }
        #expect(session.hub.states[GarageScripts.autoCloseTimer]?.state == "idle")
        #expect(model.garage.autoCloseAt == nil)
    }

    @Test func aRefusedKeepOpenKeepsTheCountdown() async {
        // The hub can refuse Keep open (not at the warehouse): its timer keeps running, and so does the ring.
        let (model, session, hub, _) = await garageRig(fix: fix(north: 3000))
        _ = await model.garage.confirmRemote("OPEN", session: session)
        hub.inner.silentKeepOpen = true
        await model.garage.keepOpen(session)
        #expect(model.garage.autoCloseAt != nil)
    }

    @Test func faceIDFailureNeverShowsTheSheet() async {
        let (model, _, _, _) = await garageRig(fix: fix(north: 3000))
        model.garage.authenticate = { _ in false }
        await model.garage.remoteOpenTapped()
        #expect(!model.garage.showRemoteSheet)
        #expect(model.garage.failures == 1)
    }
}

// MARK: - Never cover.open_cover (10.1 layer 2)

@MainActor
struct NoOpenCoverTests {
    @Test func noCodePathCallsOpenCover() async throws {
        // 1. Behavior: every garage path against a recording hub.
        let (model, session, hub, location) = await garageRig(fix: fix(north: 10))
        await model.garage.open(session)
        await waitUntil(10) { session.info(kind: "garage_door")?.state == "open" }
        await model.garage.close(session)
        location.set(fix(north: 3000))
        await model.garage.remoteOpenTapped()
        _ = await model.garage.confirmRemote("OPEN", session: session)
        await model.garage.keepOpen(session)
        await session.mobileApp.register(testTokens)
        for action in GarageNotificationAction.allCases {
            await session.mobileApp.run(action, actionId: action.rawValue, garageEntity: "cover.garage_door")
        }
        #expect(!hub.calls.isEmpty)
        #expect(!hub.calls.contains { $0.hasPrefix("cover.open_cover") || $0.hasPrefix("cover.toggle") || $0.hasPrefix("cover.set_cover_position") })
        let webhookBodies = session.mobileApp.sent.compactMap { $0.httpBody.map { String(decoding: $0, as: UTF8.self) } }
        #expect(!webhookBodies.contains { $0.contains("open_cover") })

        // 2. Source: no app file names the service. DemoHub is the hub stand-in, so it answers the call itself.
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().appending(path: "HomeDT")
        let files = try #require(FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil)?.allObjects)
        var hits: [String] = []
        var scanned = 0
        for case let url as URL in files where url.pathExtension == "swift" && url.lastPathComponent != "DemoHub.swift" {
            scanned += 1
            let text = try String(contentsOf: url, encoding: .utf8)
            for bad in ["\"open_cover\"", "\"set_cover_position\""] where text.contains(bad) { hits.append("\(url.lastPathComponent): \(bad)") }
        }
        #expect(scanned > 30)
        #expect(hits.isEmpty, "\(hits)")
    }
}

// MARK: - Cloudflare Access (10.1 layer 4)

@MainActor
struct AccessHeaderTests {
    private let creds = AccessCredentials(clientId: "id.access", clientSecret: "s3cret")

    @Test func accessHeadersAreAttachedWhenSetAndAbsentWhenEmpty() async throws {
        let access = HubAccess()
        let url = URL(string: "https://hub.example.com/api/states")!

        var req = access.request(url)
        #expect(req.value(forHTTPHeaderField: "CF-Access-Client-Id") == nil)
        #expect(req.value(forHTTPHeaderField: "CF-Access-Client-Secret") == nil)

        access.use(creds)
        req = access.request(url)
        #expect(req.value(forHTTPHeaderField: "CF-Access-Client-Id") == "id.access")
        #expect(req.value(forHTTPHeaderField: "CF-Access-Client-Secret") == "s3cret")
        // The websocket handshake.
        let ws = HAClient.websocketRequest(URL(string: "wss://hub.example.com/api/websocket")!, access: access)
        #expect(ws.value(forHTTPHeaderField: "CF-Access-Client-Id") == "id.access")
        // Registration and webhooks.
        let r = registrar(access: access)
        await r.register(testTokens)
        await r.postLocation(entered: true, fix: nil, zone: nil)
        #expect(r.sent.count == 2)
        for sent in r.sent {
            #expect(sent.value(forHTTPHeaderField: "CF-Access-Client-Id") == "id.access")
            #expect(sent.value(forHTTPHeaderField: "CF-Access-Client-Secret") == "s3cret")
        }

        // Half a token is no token.
        access.use(AccessCredentials(clientId: "id.access", clientSecret: ""))
        req = access.request(url)
        #expect(req.value(forHTTPHeaderField: "CF-Access-Client-Id") == nil)
        access.use(.empty)
        #expect(HAClient.websocketRequest(url, access: access).value(forHTTPHeaderField: "CF-Access-Client-Secret") == nil)
    }

    @Test func theTokenIsKeptInTheKeychainAndEmptyDeletesIt() {
        let store = MemoryStore()
        let access = HubAccess()
        access.save(AccessCredentials(clientId: " id.access ", clientSecret: "s3cret\n"), to: store)
        #expect(access.credentials == creds)
        let other = HubAccess()
        other.load(from: store)
        #expect(other.credentials == creds)
        access.save(.empty, to: store)
        #expect(store.get(HubAccess.keychainKey) == nil)
        #expect(access.credentials.isEmpty)
    }
}

// MARK: - Demo location (crash on launch, 2026-11-29)

@MainActor
struct DemoLocationTests {
    /// The demo launch crashed: the garage re-watched the region on every fix, the demo source answered a watch
    /// with a fix, and the two called each other until the stack ran out. This binds the real demo source.
    @Test func theDemoSourceSettlesWithoutLooping() async {
        let devices = Contracts.loadDevices(includeSaved: false)
        let hub = SpyHub(devices: devices)
        let session = Session(store: MemoryStore(), demoAuth: false, fresh: true, hub: hub, transport: FakeTransport())
        let garage = GarageController()
        let source = DemoLocationSource(spot: .near)
        var changes = 0
        garage.bind(session, location: source)
        let forward = source.onChange
        source.onChange = { changes += 1; forward?() }
        source.refresh()
        #expect(changes == 1)
        #expect(garage.proximity == .near)
        // Watching the same zone again delivers nothing.
        source.monitor(garage.zone)
        #expect(changes == 1)
        // The real app path: AppModel binds the demo source itself.
        let model = AppModel()
        model.bind(session)
        #expect(model.garage.proximity == .near)
    }

    @Test func eachDemoSpotGivesItsState() {
        let zone = WarehouseZone(latitude: DemoHub.zoneCenter.latitude, longitude: DemoHub.zoneCenter.longitude, radius: DemoHub.zoneRadius)
        for (spot, inside) in [(DemoLocationSource.Spot.near, true), (.away, false)] {
            let s = DemoLocationSource(spot: spot)
            s.monitor(zone)
            #expect(s.latest.map(zone.contains) == inside)
        }
        let none = DemoLocationSource(spot: .none)
        none.monitor(zone)
        #expect(none.latest == nil)
    }
}

// MARK: - Region monitor (crash on a signed-in launch with Always location, 2026-11-29)

@MainActor
struct RegionWatcherTests {
    /// The live app aborted in CLMonitor.init ("Monitor name is not valid": the name had a dot). This makes the
    /// real monitor and changes its zone a few times, as sign-in, reconnects and sign-out do.
    @Test func theRealMonitorStartsAndKeepsOneInstance() async {
        let watcher = RegionWatcher.shared
        #expect(RegionWatcher.name.allSatisfy { $0.isLetter || $0.isNumber })
        let a = WarehouseZone(latitude: DemoHub.zoneCenter.latitude, longitude: DemoHub.zoneCenter.longitude, radius: 150)
        var b = a
        b.radius = 200
        watcher.watch(a)
        watcher.watch(nil)
        await watcher.watch(b).value
        #expect(watcher.watching == b)
        #expect(watcher.created == 1)
        await watcher.watch(nil).value
        #expect(watcher.watching == nil)
    }
}
