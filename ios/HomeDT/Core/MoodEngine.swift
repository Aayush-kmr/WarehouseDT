import SwiftUI

/// The five moods (design.md 3.16, 6.5). Moods live in the app: each is a sequence of service calls
/// on the devices in devices.json (docs/DECISIONS.md).
enum Mood: String, CaseIterable, Identifiable, Sendable {
    case party, movie, focus, night, away

    var id: String { rawValue }

    var title: String {
        switch self {
        case .party: "Party"
        case .movie: "Movie"
        case .focus: "Focus"
        case .night: "Night"
        case .away: "Away"
        }
    }

    var description: String {
        switch self {
        case .party: "Party LEDs, lights at 60%, soundbar up."
        case .movie: "Lights off, LEDs dim purple, TV on."
        case .focus: "Cool white at full. LEDs and TV off."
        case .night: "Warm lights at 10%. All else off."
        case .away: "All off, garage closed, heat to 55°."
        }
    }

    var symbol: String {
        switch self {
        case .party: "party.popper.fill"
        case .movie: "film.fill"
        case .focus: "scope"
        case .night: "moon.stars.fill"
        case .away: "figure.walk.departure"
        }
    }

    var rgb: RGB {
        switch self {
        case .party: RGB(hex: 0xFF3DA6)
        case .movie: RGB(hex: 0x4A5BFF)
        case .focus: RGB(hex: 0x9FD4FF)
        case .night: RGB(hex: 0xFF8A3D)
        case .away: RGB(hex: 0x8A93A8)
        }
    }

    var color: Color { Color(rgb: rgb) }

    /// Colors of the screen wave (motion 22); Party has a second stop.
    var waveColors: [Color] { self == .party ? [DS.Colors.moodParty, DS.Colors.moodParty2] : [color] }
}

/// One service call of a mood, plus what the device should look like afterwards, so the app can tell
/// when someone changes it by hand.
struct MoodStep: Equatable, Sendable {
    var domain: String
    var service: String
    var entityId: String
    var data: [String: JSONValue] = [:]
    var expect: Expectation

    enum Expectation: Equatable, Sendable {
        /// Off (lights, media) or closed (garage, closing counts).
        case off
        /// On, optionally at a brightness percent.
        case on(brightnessPct: Int?)
        /// Media on (any state but off) at an optional volume 0 to 1.
        case playing(volume: Double?)
        case closed
        case target(Double)
    }

    func holds(on s: HAEntityState) -> Bool {
        switch expect {
        case .off:
            return s.state == "off" || s.state == "standby"
        case .on(let pct):
            guard s.state == "on" else { return false }
            guard let pct, let b = s.attributes["brightness"]?.doubleValue else { return true }
            return abs(b / 255 * 100 - Double(pct)) <= 2
        case .playing(let volume):
            guard s.state != "off", s.state != "standby", s.isAvailable else { return false }
            guard let volume, let v = s.attributes["volume_level"]?.doubleValue else { return true }
            return abs(v - volume) <= 0.02
        case .closed:
            return s.state == "closed" || s.state == "closing"
        case .target(let t):
            // Within a degree: a Celsius thermostat rounds to its own half-degree steps.
            guard let now = s.attributes["temperature"]?.doubleValue else { return false }
            return abs(now - t) <= 1
        }
    }
}

extension Mood {
    /// The service calls for this mood on these devices.
    func steps(for devices: [Device], states: [String: HAEntityState]) -> [MoodStep] {
        func ids(_ kind: String) -> [String] { devices.filter { $0.kind == kind }.map(\.entityId) }
        let lights = ids("light"), strips = ids("light_strip"), tvs = ids("tv"), bars = ids("soundbar")
        let garages = ids("garage_door"), thermostats = ids("thermostat")

        func off(_ ids: [String], _ domain: String) -> [MoodStep] {
            ids.map { MoodStep(domain: domain, service: "turn_off", entityId: $0, expect: .off) }
        }
        func on(_ ids: [String], pct: Int, extra: [String: JSONValue] = [:]) -> [MoodStep] {
            ids.map { id in
                var data = extra
                data["brightness_pct"] = JSONValue(pct)
                return MoodStep(domain: "light", service: "turn_on", entityId: id, data: data, expect: .on(brightnessPct: pct))
            }
        }
        /// "None" (Tapo: "Off") stops an effect where the strip offers it.
        func solid(_ id: String) -> [String: JSONValue] {
            let list = (states[id]?.attributes["effect_list"]?.arrayValue ?? []).compactMap(\.stringValue)
            if let none = list.first(where: { ["none", "solid", "off"].contains($0.lowercased()) }) { return ["effect": .string(none)] }
            return [:]
        }
        func partyEffect(_ id: String) -> [String: JSONValue] {
            let list = (states[id]?.attributes["effect_list"]?.arrayValue ?? []).compactMap(\.stringValue)
                .filter { !["none", "solid", "off"].contains($0.lowercased()) }
            return list.first.map { ["effect": .string($0)] } ?? [:]
        }

        switch self {
        case .party:
            return strips.flatMap { id in
                on([id], pct: 100, extra: ["rgb_color": RGB(hex: 0xFF3DA6).ha])
                    + (partyEffect(id).isEmpty ? [] : [MoodStep(domain: "light", service: "turn_on", entityId: id, data: partyEffect(id), expect: .on(brightnessPct: nil))])
            }
                + on(lights, pct: 60)
                + bars.flatMap { id in [
                    MoodStep(domain: "media_player", service: "turn_on", entityId: id, expect: .playing(volume: nil)),
                    MoodStep(domain: "media_player", service: "volume_set", entityId: id, data: ["volume_level": 0.6], expect: .playing(volume: 0.6)),
                ] }
        case .movie:
            return off(lights, "light")
                + strips.flatMap { id in
                    on([id], pct: 20, extra: ["rgb_color": RGB(hex: 0xA259FF).ha])
                        + (solid(id).isEmpty ? [] : [MoodStep(domain: "light", service: "turn_on", entityId: id, data: solid(id), expect: .on(brightnessPct: 20))])
                }
                + tvs.map { MoodStep(domain: "media_player", service: "turn_on", entityId: $0, expect: .playing(volume: nil)) }
        case .focus:
            return on(lights, pct: 100, extra: ["color_temp_kelvin": 6500])
                + off(strips, "light") + off(tvs, "media_player")
        case .night:
            return on(lights, pct: 10, extra: ["color_temp_kelvin": 2700])
                + off(strips, "light") + off(tvs, "media_player") + off(bars, "media_player")
        case .away:
            return off(lights + strips, "light") + off(tvs + bars, "media_player")
                + garages.map { MoodStep(domain: "cover", service: "close_cover", entityId: $0, expect: .closed) }
                + thermostats.map { id -> MoodStep in
                    // 55, or the lowest this thermostat takes.
                    let t = max(55, states[id]?.attributes["min_temp"]?.doubleValue ?? 55)
                    return MoodStep(domain: "climate", service: "set_temperature", entityId: id, data: ["temperature": JSONValue(t)], expect: .target(t))
                }
        }
    }
}

/// Runs moods and tracks the active one until one of its devices is changed by hand (3.16).
@MainActor
@Observable
final class MoodEngine {
    private(set) var active: Mood?
    private(set) var applying: Mood?
    private(set) var failed: Mood?
    /// Bumps on each failure so the card can shake.
    private(set) var failures = 0
    /// Bumps when Home Assistant confirms a mood (success haptic).
    private(set) var confirmations = 0

    @ObservationIgnored private var expected: [String: MoodStep] = [:]

    /// Applies a mood: every call in order. If any fails, the mood is marked failed, not active.
    func apply(_ mood: Mood, hub: any HomeHub, devices: [Device]) async {
        guard applying == nil else { return }
        applying = mood
        failed = nil
        active = nil
        let steps = mood.steps(for: devices, states: hub.states)
        // Devices change together; calls for one device stay in order.
        var order: [String] = []
        var byEntity: [String: [MoodStep]] = [:]
        for step in steps {
            if byEntity[step.entityId] == nil { order.append(step.entityId) }
            byEntity[step.entityId, default: []].append(step)
        }
        let runs = order.map { id in
            let calls = byEntity[id] ?? []
            return Task { @MainActor in
                for step in calls {
                    do {
                        try await hub.callService(step.domain, step.service, entityId: step.entityId, data: step.data)
                    } catch {
                        return false
                    }
                }
                return true
            }
        }
        var ok = true
        for run in runs where await !run.value { ok = false }
        // The last expectation per entity is what it should end up as.
        expected = Dictionary(steps.map { ($0.entityId, $0) }, uniquingKeysWith: { _, b in b })
        applying = nil
        if ok {
            active = mood
            confirmations += 1
        } else {
            failed = mood
            failures += 1
        }
    }

    /// Call on every hub change. A mood device that no longer looks the way the mood left it ends the mood.
    func observe(_ event: HubEvent) {
        guard applying == nil, active != nil else { return }
        guard case .changed(let s) = event, let step = expected[s.entityId] else { return }
        if !step.holds(on: s) {
            active = nil
            expected = [:]
        }
    }

    func clear() {
        active = nil
        failed = nil
        expected = [:]
    }
}
