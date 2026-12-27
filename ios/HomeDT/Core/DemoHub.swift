import Foundation
import Observation
import UIKit

/// A hub with no network. Serves every device in devices.json (real entity IDs) with believable states,
/// applies service calls after a short animation-friendly delay, and runs a scripted timeline so
/// screenshots and recordings have life. Selected with the `-demo` launch argument.
@MainActor
@Observable
final class DemoHub: HomeHub {
    private(set) var status: HubStatus = .idle
    private(set) var states: [String: HAEntityState] = [:]
    private(set) var latencyMs: Int? = 12
    let userId: String? = DemoHub.demoUserId

    /// Seconds the garage takes from closed to open.
    static let garageTravel: Double = 6
    /// Delay before a service call takes effect, so UI and twin animations have time to start.
    static let responseDelay: Double = 0.3
    static let awayModeEntity = "input_boolean.homedt_away_mode"
    static let stripEffects = ["Rainbow", "Fire", "Pulse"]
    static let demoUserId = "demo-user"
    /// A made-up spot for the demo's `zone.warehouse` (the real one lives only on the hub).
    static let zoneCenter = (latitude: 40.0, longitude: -100.0)
    static let zoneRadius = 150.0

    @ObservationIgnored private let devices: [Device]
    @ObservationIgnored private let speed: Double
    @ObservationIgnored private let runsTimeline: Bool
    @ObservationIgnored private var listeners: [UUID: (HubEvent) -> Void] = [:]
    @ObservationIgnored private var timeline: Task<Void, Never>?
    @ObservationIgnored private var coverMoves: [String: Task<Void, Never>] = [:]
    @ObservationIgnored private var scripts: [Task<Void, Never>] = []
    /// Holds CO at a scenario value instead of the timeline drift.
    @ObservationIgnored private var coOverride: Int?
    /// `garage_refused`: the open script's tracker check fails.
    @ObservationIgnored private var refuseOpens = false
    /// Tests: the open script passes but the door never moves.
    @ObservationIgnored var silentOpens = false
    /// Tests: Keep open is refused (the timer keeps running).
    @ObservationIgnored var silentKeepOpen = false
    @ObservationIgnored private var autoClose: Task<Void, Never>?
    /// Every `homedt_garage_open` call's fields, for tests.
    @ObservationIgnored private(set) var openCalls: [[String: JSONValue]] = []
    /// Demo seconds since `start()`. The timeline is a pure function of this, so runs are repeatable.
    @ObservationIgnored private(set) var elapsed = 0

    /// - Parameters:
    ///   - speed: time multiplier (tests use > 1 so the garage doesn't take 6 real seconds).
    ///   - timeline: run the scripted timeline on a timer. Tests turn it off and call `advance(seconds:)`.
    init(devices: [Device], speed: Double = 1, timeline: Bool = true) {
        self.devices = devices
        self.speed = max(speed, 0.01)
        self.runsTimeline = timeline
    }

    // MARK: - HomeHub

    func start() {
        guard status != .connected else { return }
        elapsed = 0
        let all = Self.initialStates(for: devices)
        states = Dictionary(all.map { ($0.entityId, $0) }, uniquingKeysWith: { _, b in b })
        status = .connected
        emit(.reset(all))
        guard runsTimeline else { return }
        let tick = Duration.seconds(1 / speed)
        timeline = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: tick)
                guard let self, !Task.isCancelled else { return }
                self.advance(seconds: 1)
            }
        }
    }

    func stop() {
        scripts.forEach { $0.cancel() }
        scripts = []
        timeline?.cancel()
        timeline = nil
        coverMoves.values.forEach { $0.cancel() }
        coverMoves = [:]
        autoClose?.cancel()
        autoClose = nil
        status = .idle
        states = [:]
    }

    @discardableResult
    func addListener(_ fn: @escaping (HubEvent) -> Void) -> UUID {
        let id = UUID()
        listeners[id] = fn
        return id
    }

    func removeListener(_ id: UUID) {
        listeners.removeValue(forKey: id)
    }

    func retry() {
        guard status != .connected, !states.isEmpty else { return }
        status = .connecting
        run(after: 1.2) { $0.status = .connected }
    }

    /// A drop in the connection: states are kept as last known, as with the live hub.
    func setOffline(_ offline: Bool) {
        status = offline ? .failed("Hub offline") : .connected
    }

    func history(_ entityId: String, hours: Int) async throws -> [HistoryPoint] {
        Self.series(for: entityId, current: states[entityId].flatMap { Double($0.state) }, hours: hours, now: AppClock.now)
    }

    func snapshot(_ entityId: String) async -> UIImage? { cameraSnapshot(entityId) }

    func callService(_ domain: String, _ service: String, entityId: String, data: [String: JSONValue]) async throws {
        guard status == .connected else { throw HAClientError.notConnected }
        guard states[entityId] != nil else { throw HAClientError.failed("\(entityId) isn't in the demo.") }
        try await Task.sleep(for: .seconds(Self.responseDelay / speed))
        guard let s = states[entityId] else { throw HAClientError.notConnected }
        guard s.domain == domain || domain == "homeassistant" else {
            throw HAClientError.failed("\(domain).\(service) doesn't apply to \(entityId).")
        }
        try apply(service, to: s, data: data)
    }

    // MARK: - Timeline

    /// Steps the scripted timeline: motion every 45 s for 10 s, CO drifting 0 to 4 ppm,
    /// the TV strip cycling effects while on, and the thermostat flipping heating every 2 minutes.
    func advance(seconds: Int) {
        for _ in 0..<max(seconds, 0) {
            elapsed += 1
            tick(elapsed)
        }
    }

    private func tick(_ t: Int) {
        for d in devices {
            let id = d.entityId
            guard let s = states[id] else { continue }
            switch d.kind {
            case "motion_sensor":
                let detected = t % 45 >= 3 && t % 45 < 13
                let next = detected ? "on" : "off"
                if s.state != next { update(id, state: next) }

            case "air_quality":
                let co = coOverride ?? Self.coLevel(at: t)
                if s.state != String(co) { update(id, state: String(co)) }
                if let co2 = d.related?["co2"], t % 5 == 0 {
                    update(co2, state: String(Int((610 + 35 * sin(Double(t) / 40)).rounded())))
                }

            case "light_strip":
                guard s.state == "on", t % 10 == 0 else { continue }
                let effect = Self.stripEffects[(t / 10) % Self.stripEffects.count]
                if s.attributes["effect"]?.stringValue != effect { update(id, attributes: ["effect": .string(effect)]) }

            case "thermostat":
                guard s.state == "heat" else { continue }
                let heating = (t / 120) % 2 == 0
                let current = s.attributes["current_temperature"]?.doubleValue ?? 66
                let target = s.attributes["temperature"]?.doubleValue ?? 68
                var attrs: [String: JSONValue] = [:]
                if t % 10 == 0 {
                    let drift = heating ? 0.2 : -0.2
                    attrs["current_temperature"] = JSONValue(((min(max(current + drift, target - 4), target + 1)) * 10).rounded() / 10)
                }
                let action = heating ? "heating" : "idle"
                if s.attributes["hvac_action"]?.stringValue != action { attrs["hvac_action"] = .string(action) }
                if !attrs.isEmpty { update(id, attributes: attrs) }

            default:
                break
            }
        }
    }

    /// CO in ppm at demo second `t`: a slow integer drift between 0 and 4.
    static func coLevel(at t: Int) -> Int {
        Int((2 + 2 * sin(Double(t) * 2 * .pi / 150)).rounded())
    }

    // MARK: - Services

    private func apply(_ service: String, to s: HAEntityState, data: [String: JSONValue]) throws {
        let id = s.entityId
        switch (s.domain, service) {
        case ("light", "turn_on"), ("switch", "turn_on"), ("input_boolean", "turn_on"):
            update(id, state: "on", attributes: lightAttributes(from: data, current: s))
        case ("light", "turn_off"), ("switch", "turn_off"), ("input_boolean", "turn_off"):
            update(id, state: "off")
        case ("light", "toggle"), ("switch", "toggle"), ("input_boolean", "toggle"):
            update(id, state: s.state == "on" ? "off" : "on")

        case ("cover", "open_cover"): moveCover(id, to: 100)
        case ("cover", "close_cover"): moveCover(id, to: 0)
        case ("cover", "toggle"): moveCover(id, to: s.state == "open" || s.state == "opening" ? 0 : 100)
        case ("cover", "set_cover_position"):
            moveCover(id, to: Int(data["position"]?.doubleValue ?? 0))
        case ("cover", "stop_cover"):
            coverMoves.removeValue(forKey: id)?.cancel()
            let pos = Int(s.attributes["current_position"]?.doubleValue ?? 0)
            update(id, state: pos == 0 ? "closed" : "open")

        case ("climate", "set_temperature"):
            guard let temp = data["temperature"]?.doubleValue else { throw HAClientError.failed("Missing temperature.") }
            update(id, attributes: ["temperature": JSONValue(temp)])
        case ("climate", "set_hvac_mode"):
            guard let mode = data["hvac_mode"]?.stringValue else { throw HAClientError.failed("Missing mode.") }
            update(id, state: mode, attributes: ["hvac_action": .string(Self.hvacAction(mode: mode, phase: elapsed))])
        case ("climate", "turn_off"):
            update(id, state: "off", attributes: ["hvac_action": "off"])
        case ("climate", "turn_on"):
            update(id, state: "heat", attributes: ["hvac_action": .string(Self.hvacAction(mode: "heat", phase: elapsed))])

        case ("media_player", "turn_on"):
            update(id, state: s.attributes["media_title"] != nil ? "playing" : "on")
        case ("media_player", "turn_off"):
            update(id, state: "off")
        case ("media_player", "toggle"):
            try apply(s.state == "off" ? "turn_on" : "turn_off", to: s, data: data)
        case ("media_player", "volume_set"):
            guard let v = data["volume_level"]?.doubleValue else { throw HAClientError.failed("Missing volume.") }
            update(id, attributes: ["volume_level": JSONValue(min(max(v, 0), 1))])
        case ("media_player", "volume_mute"):
            update(id, attributes: ["is_volume_muted": data["is_volume_muted"] ?? true])
        case ("media_player", "media_play"): update(id, state: "playing")
        case ("media_player", "media_pause"): update(id, state: "paused")
        case ("media_player", "media_play_pause"): update(id, state: s.state == "playing" ? "paused" : "playing")

        case ("script", "turn_on"):
            runScript(id, variables: data["variables"]?.objectValue ?? [:])

        case ("input_select", "select_option"):
            guard let option = data["option"]?.stringValue,
                  (s.attributes["options"]?.arrayValue ?? []).contains(.string(option)) else {
                throw HAClientError.failed("Not an option of \(id).")
            }
            update(id, state: option)

        default:
            throw HAClientError.failed("The demo doesn't support \(s.domain).\(service).")
        }
    }

    private func lightAttributes(from data: [String: JSONValue], current s: HAEntityState) -> [String: JSONValue] {
        var attrs: [String: JSONValue] = [:]
        guard s.domain == "light" else { return attrs }
        if let pct = data["brightness_pct"]?.doubleValue {
            attrs["brightness"] = JSONValue(Int((min(max(pct, 0), 100) * 255 / 100).rounded()))
        } else if let b = data["brightness"]?.doubleValue {
            attrs["brightness"] = JSONValue(Int(min(max(b, 0), 255)))
        } else if s.attributes["brightness"] == nil || s.attributes["brightness"] == .null {
            attrs["brightness"] = 255
        }
        if let rgb = data["rgb_color"] { attrs["rgb_color"] = rgb; attrs["color_mode"] = "rgb" }
        if let kelvin = data["color_temp_kelvin"] { attrs["color_temp_kelvin"] = kelvin; attrs["color_mode"] = "color_temp" }
        if let effect = data["effect"] { attrs["effect"] = effect }
        return attrs
    }

    private static func hvacAction(mode: String, phase t: Int) -> String {
        switch mode {
        case "heat": return (t / 120) % 2 == 0 ? "heating" : "idle"
        case "cool": return "cooling"
        case "off": return "off"
        default: return "idle"
        }
    }

    /// Moves a cover toward `target` percent, reporting `current_position` every half-second step,
    /// at the speed of a full travel in `garageTravel` seconds.
    private func moveCover(_ id: String, to target: Int) {
        coverMoves.removeValue(forKey: id)?.cancel()
        guard let s = states[id] else { return }
        let target = min(max(target, 0), 100)
        let start = Int(s.attributes["current_position"]?.doubleValue ?? (s.state == "open" ? 100 : 0))
        guard start != target else {
            update(id, state: target == 0 ? "closed" : "open", attributes: ["current_position": JSONValue(target)])
            return
        }
        let moving = target > start ? "opening" : "closing"
        let steps = 12
        let perStep = 100.0 / Double(steps)
        let stepDelay = Duration.seconds(Self.garageTravel / Double(steps) / speed)
        update(id, state: moving, attributes: ["current_position": JSONValue(start)])
        coverMoves[id] = Task { [weak self] in
            var pos = Double(start)
            while !Task.isCancelled {
                try? await Task.sleep(for: stepDelay)
                guard let self, !Task.isCancelled else { return }
                pos += target > start ? perStep : -perStep
                let reached = target > start ? pos >= Double(target) - 0.5 : pos <= Double(target) + 0.5
                if reached {
                    let end = target == 0 ? "closed" : "open"
                    self.update(id, state: end, attributes: ["current_position": JSONValue(target)])
                    self.coverMoves[id] = nil
                    return
                }
                self.update(id, state: moving, attributes: ["current_position": JSONValue(Int(pos.rounded()))])
            }
        }
    }

    // MARK: - Garage scripts (Round 4 interface table, design.md 10)

    private var garageId: String? { devices.first { $0.kind == "garage_door" }?.entityId }

    private func runScript(_ id: String, variables v: [String: JSONValue]) {
        update(id, state: "on", attributes: ["last_triggered": .string(AppClock.now.ISO8601Format())])
        switch id {
        case GarageScripts.open:
            openCalls.append(v)
            update(id, state: "off")
            if let reason = openRefusal(v) {
                emit(.fired(GarageScripts.refusedEvent, ["reason": .string(reason), "user_id": .string(Self.demoUserId)]))
            } else if let garageId, !silentOpens {
                moveCover(garageId, to: 100)
            }
        case GarageScripts.remoteOpen:
            guard v["confirm"]?.stringValue == "OPEN", let garageId else { update(id, state: "off"); return }
            moveCover(garageId, to: 100)
            update(id, state: "off")
            // The hub's timer: active with finishes_at while the auto-close counts down.
            let seconds = GarageScripts.autoClose / speed
            update(GarageScripts.autoCloseTimer, state: "active", attributes: [
                // A real countdown, so the real clock even when UI tests freeze the demo's.
                "finishes_at": .string(Date().addingTimeInterval(seconds).ISO8601Format()),
            ])
            autoClose?.cancel()
            autoClose = Task { [weak self] in
                try? await Task.sleep(for: .seconds(seconds))
                guard let self, !Task.isCancelled else { return }
                self.update(GarageScripts.autoCloseTimer, state: "idle", attributes: ["finishes_at": .null])
                self.moveCover(garageId, to: 0)
            }
        case GarageScripts.keepOpen:
            guard !silentKeepOpen else { update(id, state: "off"); return }
            autoClose?.cancel()
            autoClose = nil
            update(GarageScripts.autoCloseTimer, state: "idle", attributes: ["finishes_at": .null])
            run(after: 0.2) { $0.update(id, state: "off") }
        default:
            update(id, state: "off")
        }
    }

    /// The hub's checks (10.1 layer 2): inside the zone, 100 m accuracy, 30 s fix age, and the tracker.
    private func openRefusal(_ v: [String: JSONValue]) -> String? {
        guard let lat = v["latitude"]?.doubleValue, let lon = v["longitude"]?.doubleValue,
              let zone = WarehouseZone(states[WarehouseZone.entityId]) else { return "outside_zone" }
        let fix = LocationFix(latitude: lat, longitude: lon, accuracy: v["accuracy"]?.doubleValue ?? 9999, timestamp: AppClock.now)
        if !zone.contains(fix) { return "outside_zone" }
        if fix.accuracy > LocationFix.maxAccuracy { return "inaccurate" }
        if (v["fix_age"]?.doubleValue ?? 9999) > LocationFix.maxAge { return "stale_fix" }
        if refuseOpens { return "tracker_far" }
        return nil
    }

    // MARK: - State

    private func update(_ id: String, state: String? = nil, attributes: [String: JSONValue] = [:]) {
        guard let s = states[id] else { return }
        let next = HAEntityState(
            entityId: id,
            state: state ?? s.state,
            attributes: s.attributes.merging(attributes) { _, b in b },
            lastChanged: state != nil && state != s.state ? AppClock.now.ISO8601Format() : s.lastChanged
        )
        guard next != s else { return }
        states[id] = next
        emit(.changed(next))
    }

    /// Tests: an event as if the hub fired it.
    func emitForTest(_ event: HubEvent) { emit(event) }

    private func emit(_ event: HubEvent) {
        for fn in listeners.values { fn(event) }
    }

    static func initialStates(for devices: [Device]) -> [HAEntityState] {
        let now = AppClock.now
        func st(_ id: String, _ name: String, _ state: String, _ attrs: [String: JSONValue] = [:], minutesAgo: Double = 0) -> HAEntityState {
            var a = attrs
            a["friendly_name"] = .string(name)
            return HAEntityState(entityId: id, state: state, attributes: a, lastChanged: now.addingTimeInterval(-minutesAgo * 60).ISO8601Format())
        }
        var out: [HAEntityState] = []
        for d in devices {
            let e = d.entityId
            switch d.kind {
            case "light":
                let on = d.zone == "man_cave"
                // Like the real hub: the sofa and bathroom bulbs do color.
                let color = d.id.hasPrefix("sofa_light") || d.id == "bathroom_light"
                out.append(st(e, d.name, on ? "on" : "off", [
                    "brightness": on ? 178 : .null,
                    "color_mode": "color_temp",
                    "color_temp_kelvin": 3000,
                    "supported_color_modes": color ? ["color_temp", "hs"] : ["color_temp"],
                    "min_color_temp_kelvin": 2700,
                    "max_color_temp_kelvin": 6500,
                ]))
            case "light_strip":
                out.append(st(e, d.name, "on", [
                    "brightness": 230,
                    "rgb_color": [170, 60, 255],
                    "color_mode": "rgb",
                    "supported_color_modes": ["rgb"],
                    "effect": .string(stripEffects[0]),
                    "effect_list": .array((["None"] + stripEffects).map { .string($0) }),
                ]))
            case "switch":
                out.append(st(e, d.name, "off"))
            case "garage_door":
                out.append(st(e, d.name, "closed", ["current_position": 0, "device_class": "garage"], minutesAgo: 2))
            case "tv":
                out.append(st(e, d.name, "playing", [
                    "media_title": "Monday Night Football",
                    "source": "Live TV",
                    "volume_level": 0.25,
                    "device_class": "tv",
                ]))
            case "soundbar":
                out.append(st(e, d.name, "on", ["volume_level": 0.4, "source": "TV", "device_class": "speaker"]))
            case "thermostat":
                out.append(st(e, d.name, "heat", [
                    "current_temperature": 66.4,
                    "temperature": 68,
                    "hvac_action": "heating",
                    "hvac_modes": ["off", "heat", "cool", "heat_cool"],
                    "min_temp": 45,
                    "max_temp": 90,
                ]))
            case "air_quality":
                out.append(st(e, d.name, String(coLevel(at: 0)), ["unit_of_measurement": "ppm", "device_class": "carbon_monoxide"]))
                let related: [String: (String, String, [String: JSONValue])] = [
                    "iaq": ("Indoor air quality", "42", ["unit_of_measurement": "IAQ"]),
                    "co2": ("CO2", "610", ["unit_of_measurement": "ppm", "device_class": "carbon_dioxide"]),
                    "humidity": ("Humidity", "39", ["unit_of_measurement": "%", "device_class": "humidity"]),
                ]
                for (key, rid) in (d.related ?? [:]).sorted(by: { $0.key < $1.key }) {
                    if let (name, value, attrs) = related[key] { out.append(st(rid, name, value, attrs)) }
                }
            case "temp_sensor":
                out.append(st(e, d.name, "70.2", ["unit_of_measurement": "°F", "device_class": "temperature"]))
                if let h = d.related?["humidity"] {
                    out.append(st(h, "Humidity", "41", ["unit_of_measurement": "%", "device_class": "humidity"]))
                }
            case "camera":
                out.append(st(e, d.name, "idle", ["brand": "Demo"]))
            case "motion_sensor":
                out.append(st(e, d.name, "off", ["device_class": "motion"], minutesAgo: 12))
            case "contact_sensor":
                out.append(st(e, d.name, "off", ["device_class": "door"]))
            case "game_console":
                // Shaped like the PlayStation Network integration's media player.
                out.append(st(e, d.name, "off", ["media_content_type": "game", "source_list": ["PlayStation 5"]], minutesAgo: 40))
            default:
                out.append(st(e, d.name, "on"))
            }
        }
        out.append(st(awayModeEntity, "Away mode", "off"))
        out.append(st(WarehouseZone.entityId, "Warehouse", "0", [
            "latitude": JSONValue(zoneCenter.latitude), "longitude": JSONValue(zoneCenter.longitude),
            "radius": JSONValue(zoneRadius), "passive": false, "icon": "mdi:warehouse",
        ]))
        for (id, name) in [(GarageScripts.open, "Open garage"), (GarageScripts.remoteOpen, "Remote open garage"), (GarageScripts.keepOpen, "Keep garage open")] {
            out.append(st(id, name, "off", ["last_triggered": .null, "mode": "single"]))
        }
        out.append(st(GarageScripts.autoCloseTimer, "Garage auto-close", "idle", ["duration": "0:05:00"]))
        out += peopleStates(st)
        return out
    }

    /// The demo's people (contracts/people.json): Aayush (the demo user) here since 2:14 PM, Sid since 1:05 PM,
    /// both automatic, no Ghost mode.
    private static func peopleStates(_ st: (String, String, String, [String: JSONValue], Double) -> HAEntityState) -> [HAEntityState] {
        let contract = PeopleFile.bundled
        var out: [HAEntityState] = []
        let options: [JSONValue] = [.string(Presence.automatic)] + contract.activities.map { .string($0.id) }
        for p in contract.people {
            let user = p.id == "aayush" ? demoUserId : "demo-\(p.id)"
            let minutes: Double = p.id == "aayush" ? 17 : 86
            out.append(st(p.personEntity, p.name, "Warehouse", ["user_id": .string(user), "id": .string(p.id)], minutes))
            out.append(st(p.activityEntity, "\(p.name) activity", Presence.automatic, ["options": .array(options)], 60))
            out.append(st(p.ghostEntity, "\(p.name) ghost mode", "off", [:], 60))
        }
        return out
    }

    private func person(_ id: String) -> PeopleFile.Person? { PeopleFile.bundled.person(id) }

    /// Puts a person at the warehouse or away, as their phone's tracker would.
    func setPresent(_ id: String, _ here: Bool) {
        guard let p = person(id) else { return }
        update(p.personEntity, state: here ? "Warehouse" : "not_home")
    }

    // MARK: - Scenarios

    /// Puts the hub into a known state for screenshots and recordings (`-scenario <name>`).
    func apply(_ scenario: DemoScenario) {
        let byKind = { (kind: String) in self.devices.filter { $0.kind == kind }.map(\.entityId) }
        let co = byKind("air_quality").first
        let garage = byKind("garage_door").first
        let lights = byKind("light") + byKind("light_strip")
        let media = byKind("tv") + byKind("soundbar")
        switch scenario {
        case .coElevated:
            coOverride = 14
            if let co { update(co, state: "14") }
        case .coDanger:
            coOverride = 42
            if let co { update(co, state: "42") }
        case .offline:
            setOffline(true)
        case .reconnecting:
            status = .connecting
        case .garageOpening:
            if let garage { update(garage, state: "opening", attributes: ["current_position": 42]) }
        case .garageOpen:
            if let garage { update(garage, state: "open", attributes: ["current_position": 100]) }
        case .garageUnavailable:
            if let garage { update(garage, state: "unavailable") }
        case .allOn:
            for id in lights { update(id, state: "on", attributes: ["brightness": 230]) }
            for id in media { update(id, state: "on") }
        case .allOff:
            for id in lights + media { update(id, state: "off") }
        case .moodMovie:
            break // the app runs the Movie mood itself (moods live in the app)
        case .coRise:
            guard let co else { return }
            coOverride = 2
            update(co, state: "2")
            for (t, v) in [(2.0, 6), (3.5, 14), (6.5, 22), (8.0, 42), (12.0, 12), (15.0, 3)] {
                run(after: t) { hub in
                    hub.coOverride = v
                    hub.update(co, state: String(v))
                }
            }
        case .offlineReconnect:
            run(after: 2) { $0.setOffline(true) }
            run(after: 7) { $0.status = .connecting }
            run(after: 9) { $0.status = .connected }
        case .garageRefused:
            refuseOpens = true
        case .garageNear, .garageAway, .garageRemote, .garageNoPermission, .garageChecking:
            break // the simulated phone's spot (DemoLocationSource)
        case .peopleAway:
            setPresent("aayush", false)
            setPresent("sid", false)
        case .sidAway:
            setPresent("sid", false)
        case .sidArrives:
            setPresent("sid", false)
            run(after: 9) { $0.setPresent("sid", true) }
        case .ghost:
            if let p = person("aayush") { update(p.ghostEntity, state: "on") }
        case .ps5Playing:
            if let ps5 = byKind("game_console").first {
                update(ps5, state: "playing", attributes: ["media_title": "Gran Turismo 7", "media_content_type": "game"])
            }
        }
    }

    private func run(after seconds: Double, _ body: @escaping @MainActor (DemoHub) -> Void) {
        scripts.append(Task { [weak self] in
            try? await Task.sleep(for: .seconds(seconds))
            guard let self, !Task.isCancelled else { return }
            body(self)
        })
    }

    /// A believable 24 h series ending at the current value: a daily curve plus small deterministic ripples.
    static func series(for entityId: String, current: Double?, hours: Int, now: Date) -> [HistoryPoint] {
        let steps = hours * 4
        if entityId.contains("motion") {
            // Motion: short detections scattered through the day.
            return (0...steps).map { i in
                HistoryPoint(date: now.addingTimeInterval(-Double(steps - i) * 900), value: [7, 19, 23, 41, 52, 66, 71, 80, 88].contains(i) ? 1 : 0)
            }
        }
        let isHumidity = entityId.contains("humidity")
        let end = current ?? (isHumidity ? 41 : 70.2)
        let amplitude = isHumidity ? 4.0 : 3.0
        func shape(_ i: Int) -> Double {
            let x = Double(i) / Double(steps)
            return amplitude * sin(x * 2 * .pi - 1.2) + 0.6 * sin(Double(i) * 0.9) + 0.3 * cos(Double(i) * 2.3)
        }
        let offset = end - shape(steps)
        return (0...steps).map { i in
            HistoryPoint(
                date: now.addingTimeInterval(-Double(steps - i) * 900),
                value: ((offset + shape(i)) * 10).rounded() / 10
            )
        }
    }

    // MARK: - Camera

    /// A drawn stand-in for a camera snapshot: the garage door at its current position.
    func cameraSnapshot(_ entityId: String) -> UIImage {
        let size = CGSize(width: 640, height: 360)
        let garage = devices.first { $0.kind == "garage_door" }.flatMap { states[$0.entityId] }
        let open = (garage?.attributes["current_position"]?.doubleValue ?? 0) / 100
        let name = states[entityId]?.name ?? "Camera"
        let motion = devices.contains { $0.kind == "motion_sensor" && states[$0.entityId]?.state == "on" }
        return UIGraphicsImageRenderer(size: size).image { ctx in
            let cg = ctx.cgContext
            UIColor(white: 0.08, alpha: 1).setFill()
            cg.fill(CGRect(origin: .zero, size: size))
            // Floor
            UIColor(white: 0.16, alpha: 1).setFill()
            cg.fill(CGRect(x: 0, y: 270, width: 640, height: 90))
            // Door opening, then the door panel rolling up into it.
            let opening = CGRect(x: 170, y: 60, width: 300, height: 210)
            UIColor(red: 0.95, green: 0.8, blue: 0.55, alpha: 0.35).setFill()
            cg.fill(opening)
            UIColor(white: 0.55, alpha: 1).setFill()
            let panelHeight = opening.height * (1 - open)
            cg.fill(CGRect(x: opening.minX, y: opening.minY, width: opening.width, height: panelHeight))
            UIColor(white: 0.4, alpha: 1).setStroke()
            for i in stride(from: opening.minY + 35, to: opening.minY + panelHeight, by: 35) {
                cg.stroke(CGRect(x: opening.minX, y: i, width: opening.width, height: 0.5))
            }
            let label = "\(name.uppercased())  DEMO\(motion ? "  MOTION" : "")"
            (label as NSString).draw(at: CGPoint(x: 16, y: 14), withAttributes: [
                .font: UIFont.monospacedSystemFont(ofSize: 15, weight: .semibold),
                .foregroundColor: UIColor(white: 1, alpha: 0.85),
            ])
        }
    }
}
