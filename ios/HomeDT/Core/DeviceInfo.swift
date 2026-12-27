import SwiftUI

/// Zones as the app groups them (design.md 6.2).
enum Zone: String, CaseIterable, Sendable {
    case manCave = "man_cave", parking, whole

    var title: String {
        switch self {
        case .manCave: "Man cave"
        case .parking: "Parking"
        case .whole: "Whole warehouse"
        }
    }
}

/// CO level bands (design.md 1.1, 3.14).
enum COLevel: Int, Comparable, Sendable {
    case good, elevated, danger

    init(ppm: Double) {
        self = ppm >= 30 ? .danger : ppm >= 9 ? .elevated : .good
    }

    var word: String {
        switch self {
        case .good: "Good"
        case .elevated: "Elevated"
        case .danger: "Danger"
        }
    }

    var color: Color {
        switch self {
        case .good: DS.Colors.good
        case .elevated: DS.Colors.warn
        case .danger: DS.Colors.danger
        }
    }

    static func < (a: COLevel, b: COLevel) -> Bool { a.rawValue < b.rawValue }
}

/// The eight swatches of the color picker (3.10), also used to name a strip's color.
enum Swatch: CaseIterable {
    case purple, pink, red, amber, green, teal, blue, warmWhite

    var name: String {
        switch self {
        case .purple: "Purple"
        case .pink: "Pink"
        case .red: "Red"
        case .amber: "Amber"
        case .green: "Green"
        case .teal: "Teal"
        case .blue: "Blue"
        case .warmWhite: "Warm white"
        }
    }

    var rgb: RGB {
        switch self {
        case .purple: RGB(hex: 0xA259FF)
        case .pink: RGB(hex: 0xFF3DA6)
        case .red: RGB(hex: 0xFF4D4D)
        case .amber: RGB(hex: 0xFFB020)
        case .green: RGB(hex: 0x34D399)
        case .teal: RGB(hex: 0x2DD4E0)
        case .blue: RGB(hex: 0x4A6BFF)
        case .warmWhite: RGB(hex: 0xFFF4E5)
        }
    }

    /// Nearest swatch by hue (and saturation, for warm white).
    static func nearest(_ c: RGB) -> Swatch {
        let o = OKLCH(c)
        if o.c < 0.05 { return .warmWhite }
        return allCases.filter { $0 != .warmWhite }.min { a, b in
            hueDistance(OKLCH(a.rgb).h, o.h) < hueDistance(OKLCH(b.rgb).h, o.h)
        } ?? .purple
    }

    private static func hueDistance(_ a: Double, _ b: Double) -> Double {
        let d = abs(a - b).truncatingRemainder(dividingBy: 360)
        return min(d, 360 - d)
    }
}

/// Everything the UI shows about one device, derived from the device map and the hub's live states.
struct DeviceInfo: Identifiable {
    let device: Device
    let entity: HAEntityState?
    /// Related entities (humidity, CO2, air quality) by their key in devices.json.
    let related: [String: HAEntityState]
    /// The hub is offline: show last known states.
    var offline = false
    var now: Date = AppClock.now

    var id: String { device.id }
    var kind: String { device.kind }
    var entityId: String { device.entityId }

    init(device: Device, states: [String: HAEntityState], entityId: String? = nil, offline: Bool = false) {
        self.device = device
        entity = states[entityId ?? device.entityId]
        var rel: [String: HAEntityState] = [:]
        for (k, v) in device.related ?? [:] { rel[k] = states[v] }
        related = rel
        self.offline = offline
    }

    // MARK: Names and zones

    /// Display names from design.md 6.2, keyed by device ID; anything new falls back to devices.json.
    var name: String {
        switch device.id {
        case "parking_light_left": "Parking light 1"
        case "parking_light_right": "Parking light 2"
        case "tv_stand_sensor": "TV stand sensor"
        case "air_monitor": "Air monitor"
        default: device.name
        }
    }

    var zone: Zone {
        if let z = device.zone.flatMap(Zone.init(rawValue:)) { return z }
        switch device.kind {
        case "garage_door", "camera", "motion_sensor": return .parking
        default: return .whole
        }
    }

    // MARK: State

    var isAvailable: Bool { entity?.isAvailable ?? false }
    var state: String { entity?.state ?? "unavailable" }
    var attributes: [String: JSONValue] { entity?.attributes ?? [:] }

    var isLight: Bool { kind == "light" || kind == "light_strip" }
    var isMedia: Bool { kind == "tv" || kind == "soundbar" }
    var hasToggle: Bool { isLight || isMedia }

    /// On, playing, open, detected or heating: drives the tile tint and the active pin pulse.
    var isOn: Bool {
        guard isAvailable else { return false }
        switch kind {
        case "light", "light_strip": return state == "on"
        case "tv", "soundbar": return state != "off" && state != "standby"
        case "garage_door": return state != "closed"
        case "thermostat": return attributes["hvac_action"]?.stringValue == "heating"
        case "motion_sensor": return state == "on"
        case "game_console": return isConsoleOn
        case "camera": return true
        case "air_quality": return coLevel > .good
        default: return false
        }
    }

    var brightnessPct: Int {
        guard state == "on", let b = attributes["brightness"]?.doubleValue else { return state == "on" ? 100 : 0 }
        return max(1, Int((b / 255 * 100).rounded()))
    }

    var rgb: RGB? { RGB(ha: attributes["rgb_color"]) }
    var kelvin: Double? { attributes["color_temp_kelvin"]?.doubleValue }
    var colorMode: String? { attributes["color_mode"]?.stringValue }
    private var colorModes: [String] { (attributes["supported_color_modes"]?.arrayValue ?? []).compactMap(\.stringValue) }
    var supportsColorTemp: Bool { colorModes.contains("color_temp") }
    /// Any color mode: the light gets the color wheel, whatever its kind.
    var supportsColor: Bool { colorModes.contains { ["hs", "rgb", "rgbw", "rgbww", "xy"].contains($0) } }
    /// False for a light behind a plain wall switch (`onoff` only), like the man cave main light.
    var supportsBrightness: Bool { colorModes.isEmpty || colorModes.contains { $0 != "onoff" } }
    /// The man cave light gets the warmth slider; parking lights are brightness only (design.md 3.7).
    var hasWarmth: Bool { kind == "light" && zone != .parking && supportsColorTemp }

    var effect: String? {
        guard let e = attributes["effect"]?.stringValue, !["none", "solid", "off"].contains(e.lowercased()) else { return nil }
        return e
    }

    var effectList: [String] {
        (attributes["effect_list"]?.arrayValue ?? []).compactMap(\.stringValue)
            .filter { !["none", "solid", "off"].contains($0.lowercased()) }
    }

    /// The light's current color: RGB if in a color mode, else its color temperature.
    var lightColor: RGB {
        if colorMode == "color_temp" || rgb == nil, let k = kelvin { return .colorTemp(k) }
        return rgb ?? .colorTemp(3000)
    }

    var isColorTempOnly: Bool { colorMode == "color_temp" || (rgb == nil && kelvin != nil) }

    var coPPM: Double { Double(state) ?? 0 }
    var coLevel: COLevel { COLevel(ppm: coPPM) }

    var temperature: Double? { kind == "temp_sensor" ? Double(state) : nil }
    var humidity: Double? { related["humidity"].flatMap { Double($0.state) } }

    var targetTemp: Double? { attributes["temperature"]?.doubleValue }
    var currentTemp: Double? { attributes["current_temperature"]?.doubleValue }
    var heating: Bool { attributes["hvac_action"]?.stringValue == "heating" }
    var thermostatOff: Bool { state == "off" }

    var garagePosition: Int {
        if let p = attributes["current_position"]?.doubleValue { return Int(p.rounded()) }
        return state == "open" ? 100 : 0
    }

    /// The PS5 (`game_console`, read-only): on unless off, standby or unknown.
    var isConsoleOn: Bool { isAvailable && !["off", "standby", "unknown"].contains(state) }
    /// The game playing, from `media_title`.
    var gameTitle: String? {
        guard isConsoleOn, let t = attributes["media_title"]?.stringValue, !t.isEmpty else { return nil }
        return t
    }

    var volume: Int { Int(((attributes["volume_level"]?.doubleValue ?? 0) * 100).rounded()) }
    var muted: Bool { attributes["is_volume_muted"]?.boolValue ?? false }

    var lastChanged: Date? {
        guard let s = entity?.lastChanged else { return nil }
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.date(from: s) ?? ISO8601DateFormatter().date(from: s)
    }

    var minutesSinceChange: Int {
        guard let d = lastChanged else { return 0 }
        return max(0, Int(now.timeIntervalSince(d) / 60))
    }

    // MARK: Look

    var symbol: String {
        switch kind {
        case "light_strip": "light.strip.2"
        case "light": zone == .parking ? "light.recessed.fill" : "lightbulb.fill"
        case "tv": "tv.fill"
        case "soundbar": "hifispeaker.fill"
        case "garage_door": state == "closed" || !isAvailable ? "door.garage.closed" : "door.garage.open"
        case "thermostat": heating ? "thermometer.sun.fill" : "thermometer.medium"
        case "air_quality": "aqi.medium"
        case "temp_sensor": "humidity.fill"
        case "camera": "video.fill"
        case "motion_sensor": "figure.walk.motion"
        case "game_console": "gamecontroller.fill"
        default: "circle.fill"
        }
    }

    /// Device color (design.md 1.1): lights use their current color.
    var colorRGB: RGB {
        switch kind {
        case "light", "light_strip": return lightColor
        case "tv", "soundbar", "game_console": return RGB(hex: 0x7C8CFF)
        case "thermostat": return heating ? RGB(hex: 0xFF8A3D) : RGB(hex: 0x6FA8FF)
        case "air_quality":
            switch coLevel {
            case .good: return RGB(hex: 0x34D399)
            case .elevated: return RGB(hex: 0xFFB020)
            case .danger: return RGB(hex: 0xFF4D5E)
            }
        case "temp_sensor": return RGB(hex: 0x5EE6C8)
        case "camera": return RGB(hex: 0xC9D1E6)
        case "motion_sensor": return RGB(hex: 0xFFD166)
        case "garage_door":
            switch state {
            case "opening", "closing": return RGB(hex: 0xFFB020)
            case "open": return RGB(hex: 0x34D399)
            default: return RGB(hex: 0x5AC8FA)
            }
        default: return RGB(hex: 0xC9D1E6)
        }
    }

    var color: Color { Color(rgb: colorRGB) }

    /// The tint for toggles: device color for lights, accent for media (3.5). Nil means accent.
    var toggleTint: Color? { isLight ? color : nil }

    // MARK: Copy (design.md 6.2)

    var garageWord: String {
        switch state {
        case "open": "Open"
        case "opening": "Opening"
        case "closing": "Closing"
        case "closed": "Closed"
        default: "Unavailable"
        }
    }

    var rowState: String {
        guard isAvailable else { return "Unavailable" }
        switch kind {
        case "light_strip":
            guard state == "on" else { return "Off" }
            return "\(effect ?? Swatch.nearest(lightColor).name), \(brightnessPct)%"
        case "light":
            guard state == "on" else { return "Off" }
            if !supportsBrightness { return "On" }
            if supportsColor, !isColorTempOnly { return "\(Swatch.nearest(lightColor).name), \(brightnessPct)%" }
            if hasWarmth, isColorTempOnly, let k = kelvin { return "\(k < 4600 ? "Warm" : "Cool"), \(brightnessPct)%" }
            return "On, \(brightnessPct)%"
        case "tv":
            if state == "off" || state == "standby" { return "Off" }
            if state == "playing", let t = attributes["media_title"]?.stringValue { return "Playing \(t)" }
            return attributes["source"]?.stringValue ?? "On"
        case "soundbar":
            if state == "off" || state == "standby" { return "Off" }
            return "Volume \(volume)"
        case "garage_door":
            switch state {
            case "opening", "closing": return "\(garageWord), \(garagePosition)%"
            default: return updatedLine
            }
        case "thermostat":
            if thermostatOff { return "Off" }
            return "\(degrees(currentTemp)) now, \(heating ? "heating" : "idle")"
        case "air_quality":
            return "CO \(Int(coPPM.rounded())) ppm, air \(coLevel.word.lowercased())"
        case "temp_sensor":
            return humidity.map { "\(Int($0.rounded()))% humidity" } ?? "Humidity unknown"
        case "camera":
            return "Live"
        case "motion_sensor":
            return state == "on" ? "Motion now" : "Clear, \(minutesSinceChange) min ago"
        case "game_console":
            guard isConsoleOn else { return "Off" }
            return gameTitle.map { "Playing \($0)" } ?? "On"
        default:
            return state.capitalized
        }
    }

    /// "Updated just now" / "Updated 3 min ago".
    var updatedLine: String {
        let m = minutesSinceChange
        return m < 1 ? "Updated just now" : "Updated \(m) min ago"
    }

    /// VoiceOver value for rows and pins.
    var spokenState: String {
        rowState.replacingOccurrences(of: "°", with: " degrees").replacingOccurrences(of: "%", with: " percent")
    }
}

func degrees(_ v: Double?) -> String {
    guard let v else { return "--°" }
    return "\(Int(v.rounded()))°"
}

extension Session {
    func info(_ device: Device) -> DeviceInfo {
        DeviceInfo(device: device, states: hub.states, entityId: entityId(for: device), offline: hub.status != .connected)
    }

    func info(id: String) -> DeviceInfo? {
        devices.first { $0.id == id }.map(info)
    }

    func info(kind: String) -> DeviceInfo? {
        devices.first { $0.kind == kind }.map(info)
    }

    /// Devices in display order: by zone (Man cave, Parking, Whole warehouse), then as listed in devices.json.
    var orderedDevices: [DeviceInfo] {
        let all = devices.map(info)
        return Zone.allCases.flatMap { z in all.filter { $0.zone == z } }
    }
}
