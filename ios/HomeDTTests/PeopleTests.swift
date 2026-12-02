import Foundation
import Testing
@testable import HomeDT

// Round 6: people (design.md 11, contracts/people.json, bridge 1.4), the PS5 and Place devices.

/// Serialized: two tests write the saved positions file.
@MainActor
@Suite(.serialized)
struct PeopleTests {
    let contract = PeopleFile.bundled
    let devices = Contracts.loadDevices(includeSaved: false)

    private func state(_ id: String, _ value: String, _ attrs: [String: JSONValue] = [:], changed: String = "2026-11-28T19:14:00Z") -> HAEntityState {
        HAEntityState(entityId: id, state: value, attributes: attrs, lastChanged: changed)
    }

    private func states(_ list: [HAEntityState]) -> [String: HAEntityState] {
        Dictionary(list.map { ($0.entityId, $0) }, uniquingKeysWith: { _, b in b })
    }

    private var aayush: PeopleFile.Person { contract.person("aayush")! }
    private var sid: PeopleFile.Person { contract.person("sid")! }

    // MARK: Contract

    @Test func theBundledContractHasBothPeopleAndTheirEntities() {
        #expect(contract.people.map(\.id) == ["aayush", "sid"])
        #expect(aayush.personEntity == "person.aayush")
        #expect(sid.activityEntity == "input_select.homedt_activity_sid")
        #expect(sid.ghostEntity == "input_boolean.homedt_ghost_sid")
        #expect(contract.activity("fixing_car")?.label == "Fixing car")
    }

    @Test func thePickerOffersOnlyWhatThatPersonCanDo() {
        let mine = contract.pickerActivities(for: "aayush").map(\.id)
        let his = contract.pickerActivities(for: "sid").map(\.id)
        #expect(mine == ["coding", "working", "gaming", "watching_tv", "chilling"])
        #expect(his == ["working", "gaming", "watching_tv", "fixing_car", "chilling"])
    }

    // MARK: Presence mapping

    @Test func presenceIsThePersonEntityInTheWarehouseZone() {
        let acts = contract.activities
        let here = Presence.status(of: aayush, states: states([state("person.aayush", "Warehouse")]), zoneName: "Warehouse", activities: acts)
        #expect(here.present)
        #expect(here.since == "2026-11-28T19:14:00Z")
        let away = Presence.status(of: aayush, states: states([state("person.aayush", "not_home")]), zoneName: "Warehouse", activities: acts)
        #expect(!away.present)
        #expect(away.since == nil, "no arrival time while away")
        let elsewhere = Presence.status(of: aayush, states: states([state("person.aayush", "Work")]), zoneName: "Warehouse", activities: acts)
        #expect(!elsewhere.present, "another zone is away: only here or not is shared")
        let missing = Presence.status(of: aayush, states: [:], zoneName: "Warehouse", activities: acts)
        #expect(!missing.present)
        // The zone's display name from the hub, whatever it is.
        let zone = state(WarehouseZone.entityId, "1", ["latitude": 1, "longitude": 2, "radius": 100, "friendly_name": "Sid's shop"])
        let custom = states([zone, state("person.aayush", "Sid's shop")])
        #expect(Presence.zoneName(custom) == "Sid's shop")
        #expect(Presence.status(of: aayush, states: custom, zoneName: Presence.zoneName(custom), activities: acts).present)
    }

    @Test func overridesReadOnlyActivitiesThatPersonCanDo() {
        let acts = contract.activities
        func override(_ p: PeopleFile.Person, _ value: String) -> String? {
            Presence.status(of: p, states: states([state(p.personEntity, "Warehouse"), state(p.activityEntity, value)]),
                            zoneName: "Warehouse", activities: acts).override
        }
        #expect(override(aayush, "automatic") == nil)
        #expect(override(aayush, "coding") == "coding")
        #expect(override(aayush, "fixing_car") == nil, "not one of Aayush's")
        #expect(override(sid, "fixing_car") == "fixing_car")
        #expect(override(sid, "unavailable") == nil)
        #expect(override(sid, "juggling") == nil)
    }

    @Test func ghostModeShowsYouAsAwayToEveryone() {
        let s = Presence.status(of: sid, states: states([state("person.sid", "Warehouse"), state("input_boolean.homedt_ghost_sid", "on")]),
                                zoneName: "Warehouse", activities: contract.activities)
        #expect(s.present)
        #expect(s.ghost)
        #expect(!s.shownHere)
    }

    @Test func theSignedInUserIsMappedByUserId() {
        let st = states([state("person.aayush", "Warehouse", ["user_id": "u-aayush"]), state("person.sid", "not_home", ["user_id": "u-sid"])])
        #expect(Presence.me(contract.people, states: st, userId: "u-sid")?.id == "sid")
        #expect(Presence.me(contract.people, states: st, userId: "u-aayush")?.id == "aayush")
        #expect(Presence.me(contract.people, states: st, userId: "someone-else") == nil)
        #expect(Presence.me(contract.people, states: st, userId: nil) == nil)
    }

    // MARK: The model against DemoHub (the demo user is Aayush)

    private func makeApp() -> (AppModel, Session, SpyHub, () -> [String]) {
        let hub = SpyHub(devices: devices)
        let session = Session(store: MemoryStore(), demoAuth: false, fresh: true, hub: hub)
        let model = AppModel()
        var sent: [String] = []
        model.bridge.onOutgoing = { sent.append($0) }
        model.bind(session)
        return (model, session, hub, { sent })
    }

    private func lastPeople(_ sent: [String]) throws -> [[String: Any]] {
        let json = try #require(sent.last { $0.contains(#""type":"people""#) })
        let obj = try #require(try JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        return try #require(obj["people"] as? [[String: Any]])
    }

    @Test func peopleIsSentOnEveryChange() async throws {
        let (model, session, hub, sent) = makeApp()
        defer { withExtendedLifetime(session) {} }
        #expect(model.people.me?.id == "aayush")
        var people = try lastPeople(sent())
        #expect(people.map { $0["id"] as? String } == ["aayush", "sid"])
        #expect(people.allSatisfy { $0["present"] as? Bool == true })
        #expect(people.allSatisfy { $0["since"] is String })

        hub.inner.setPresent("sid", false)
        people = try lastPeople(sent())
        #expect(people[1]["present"] as? Bool == false)
        #expect(people[1]["since"] is NSNull)

        try await model.people.setGhost(true, for: "aayush")
        people = try lastPeople(sent())
        #expect(people[0]["ghost"] as? Bool == true)

        try await model.people.setOverride("coding", for: "aayush")
        people = try lastPeople(sent())
        #expect(people[0]["override"] as? String == "coding")
        try await model.people.setOverride(nil, for: "aayush")
        people = try lastPeople(sent())
        #expect(people[0]["override"] is NSNull, "automatic goes as null")
    }

    @Test func youCanOnlySetYourOwnActivityAndGhostMode() async throws {
        let (model, session, hub, _) = makeApp()
        defer { withExtendedLifetime(session) {} }
        try await model.people.setOverride("gaming", for: "aayush")
        #expect(hub.calls.last == "input_select.select_option input_select.homedt_activity_aayush")
        #expect(hub.payloads.last?["option"] == "gaming")

        let before = hub.calls.count
        await #expect(throws: PeopleError.self) { try await model.people.setOverride("fixing_car", for: "sid") }
        await #expect(throws: PeopleError.self) { try await model.people.setGhost(true, for: "sid") }
        #expect(hub.calls.count == before, "nothing was sent for someone else")

        try await model.people.setGhost(true, for: "aayush")
        #expect(hub.calls.last == "input_boolean.turn_on input_boolean.homedt_ghost_aayush")
        try await model.people.setGhost(false, for: "aayush")
        #expect(hub.calls.last == "input_boolean.turn_off input_boolean.homedt_ghost_aayush")
    }

    @Test func avatarTapsOpenCardsAndOnlyYourOwnHasThePicker() {
        let (model, session, _, _) = makeApp()
        defer { withExtendedLifetime(session) {} }
        model.bridge.handle(["type": "personTap", "id": "sid"])
        #expect(model.personSelection == "sid")
        #expect(!model.people.isMe("sid"), "Sid's card has no picker for Aayush")
        model.bridge.handle(["type": "personLongPress", "id": "aayush"])
        #expect(model.personSelection == "aayush")
        #expect(model.people.isMe("aayush"))
        model.bridge.handle(["type": "personTap", "id": "nobody"])
        #expect(model.personSelection == "aayush", "unknown ids are ignored")
        model.closeCard()
        #expect(model.personSelection == nil)
    }

    @Test func statusLinesFollowTheTwinAndGhostMode() async throws {
        let (model, session, hub, _) = makeApp()
        model.bridge.handle(["type": "personActivity", "id": "sid", "activity": "fixing_car", "spot": "car_1_side"])
        let sinceSid = try #require(model.people.status("sid")?.sinceDate).formatted(date: .omitted, time: .shortened)
        #expect(model.people.statusLine("sid", session: session) == "Fixing the M5 · here since \(sinceSid)")
        model.bridge.handle(["type": "personActivity", "id": "aayush", "activity": "gaming", "spot": "couch_left", "with": "sid"])
        #expect(model.people.doingLine("aayush", session: session) == "Gaming with Sid")

        // Sid turns on Ghost mode: Aayush sees him as away.
        try await hub.callService("input_boolean", "turn_on", entityId: "input_boolean.homedt_ghost_sid")
        #expect(model.people.statusLine("sid", session: session) == "Away")

        // Away clears the activity.
        hub.inner.setPresent("aayush", false)
        #expect(model.people.statusLine("aayush", session: session) == "Away")
        #expect(model.people.activities["aayush"] == nil)
    }

    // MARK: PS5

    @Test func thePS5RowIsReadOnlyOnOffAndTheGame() throws {
        let hub = DemoHub(devices: devices, timeline: false)
        hub.start()
        let ps5 = try #require(devices.first { $0.kind == "game_console" })
        #expect(ps5.entityId == "media_player.ps5")
        var info = DeviceInfo(device: ps5, states: hub.states)
        #expect(info.rowState == "Off")
        #expect(!info.isOn)
        #expect(!info.hasToggle, "read-only: no toggle")
        hub.apply(.ps5Playing)
        info = DeviceInfo(device: ps5, states: hub.states)
        #expect(info.rowState == "Playing Gran Turismo 7")
        #expect(info.isOn)
        #expect(info.gameTitle == "Gran Turismo 7")
        #expect(CardHost.height(for: info) == 280)
    }

    // MARK: Place devices

    @Test func movedPositionsAreSavedOverTheContractAndResetRestoresIt() throws {
        Contracts.clearSavedDevices()
        defer { Contracts.clearSavedDevices() }
        var moved = Contracts.loadDevices()
        let i = try #require(moved.firstIndex { $0.id == "thermostat" })
        moved[i].position = [10, 1.5, 9]
        Contracts.saveDevices(moved)
        #expect(Contracts.savedPositions() == ["thermostat": [10, 1.5, 9]], "only the moved device is saved")
        let loaded = Contracts.loadDevices()
        #expect(loaded.first { $0.id == "thermostat" }?.position == [10, 1.5, 9])
        #expect(loaded.count == devices.count, "devices added to the contract still appear")
        Contracts.clearSavedDevices()
        #expect(Contracts.loadDevices().first { $0.id == "thermostat" }?.position == devices.first { $0.id == "thermostat" }?.position)
    }

    @Test func placedFromTheTwinSavesAndPlacingSendsEditModeAndPlace() throws {
        Contracts.clearSavedDevices()
        defer { Contracts.clearSavedDevices() }
        let (model, session, _, sent) = makeApp()
        model.startPlacing()
        #expect(sent().contains(#"{"mode":"edit","type":"mode"}"#))
        model.pickForPlacing("tv")
        #expect(sent().last == #"{"deviceId":"tv","type":"place"}"#)
        model.bridge.handle(["type": "placed", "deviceId": "tv", "position": [7.0, 1.35, 3.1]])
        #expect(session.devices.first { $0.id == "tv" }?.position == [7.0, 1.35, 3.1])
        #expect(Contracts.savedPositions()["tv"] == [7.0, 1.35, 3.1])
        #expect(model.placingDevice == nil)
        model.stopPlacing()
        #expect(sent().contains(#"{"mode":"view","type":"mode"}"#))
        model.resetDevicePositions()
        #expect(session.devices.first { $0.id == "tv" }?.position == devices.first { $0.id == "tv" }?.position)
    }
}
