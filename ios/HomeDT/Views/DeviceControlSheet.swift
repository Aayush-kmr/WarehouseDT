import SwiftUI

/// Control card for one entity, chosen by its HA domain.
struct DeviceControlSheet: View {
    @Environment(Session.self) private var session
    let entityId: String

    var body: some View {
        NavigationStack {
            Group {
                if let s = session.hub.states[entityId] {
                    Form { controls(for: s) }
                } else {
                    ContentUnavailableView(
                        "Not found",
                        systemImage: "questionmark.circle",
                        description: Text("\(entityId) isn't on the hub yet. Update contracts/devices.json with the real entity ID.")
                    )
                }
            }
            .navigationTitle(session.hub.states[entityId]?.name ?? entityId)
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    @ViewBuilder
    private func controls(for s: HAEntityState) -> some View {
        switch s.domain {
        case "light", "switch": LightControls(state: s)
        case "cover": GarageControls(state: s)
        case "climate": ClimateControls(state: s)
        case "media_player": MediaControls(state: s)
        case "camera": Section { CameraSnapshot(entityId: s.entityId) }
        default:
            Section {
                LabeledContent("State", value: "\(s.state) \(s.unit)")
            }
        }
    }
}

// MARK: - Lights

struct LightControls: View {
    @Environment(Session.self) private var session
    let state: HAEntityState
    @State private var brightness: Double = 0
    @State private var color: Color = .white

    var body: some View {
        Section {
            Toggle("On", isOn: Binding(get: { state.state == "on" }, set: { on in
                run(state.domain, on ? "turn_on" : "turn_off")
            }))
        }
        if state.domain == "light", state.state == "on" {
            Section("Brightness") {
                Slider(value: $brightness, in: 1...100, step: 1, onEditingChanged: { editing in
                    if !editing { run("light", "turn_on", ["brightness_pct": JSONValue(Int(brightness))]) }
                })
            }
            if supportsColor {
                Section("Color") {
                    ColorPicker("Color", selection: $color, supportsOpacity: false)
                        .onChange(of: color) { _, c in
                            let rgb = UIColor(c).rgb
                            run("light", "turn_on", ["rgb_color": [JSONValue(rgb.r), JSONValue(rgb.g), JSONValue(rgb.b)]])
                        }
                }
            }
            if let effects = state.attributes["effect_list"]?.arrayValue?.compactMap(\.stringValue), !effects.isEmpty {
                Section("Effect") {
                    Picker("Effect", selection: Binding(
                        get: { state.attributes["effect"]?.stringValue ?? "" },
                        set: { run("light", "turn_on", ["effect": .string($0)]) }
                    )) {
                        ForEach(effects, id: \.self) { Text($0).tag($0) }
                    }
                }
            }
        }
    }

    private var supportsColor: Bool {
        let modes = state.attributes["supported_color_modes"]?.arrayValue?.compactMap(\.stringValue) ?? []
        return modes.contains { ["hs", "rgb", "rgbw", "rgbww", "xy"].contains($0) }
    }

    private func run(_ domain: String, _ service: String, _ data: [String: JSONValue] = [:]) {
        Task { try? await session.hub.callService(domain, service, entityId: state.entityId, data: data) }
    }

    init(state: HAEntityState) {
        self.state = state
        _brightness = State(initialValue: (state.attributes["brightness"]?.doubleValue ?? 255) / 255 * 100)
        if let rgb = state.attributes["rgb_color"]?.arrayValue?.compactMap(\.doubleValue), rgb.count == 3 {
            _color = State(initialValue: Color(red: rgb[0] / 255, green: rgb[1] / 255, blue: rgb[2] / 255))
        }
    }
}

private extension UIColor {
    var rgb: (r: Int, g: Int, b: Int) {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        getRed(&r, green: &g, blue: &b, alpha: &a)
        let clamp = { (v: CGFloat) in Int((min(max(v, 0), 1) * 255).rounded()) }
        return (clamp(r), clamp(g), clamp(b))
    }
}

// MARK: - Garage

struct GarageControls: View {
    @Environment(Session.self) private var session
    let state: HAEntityState
    @State private var denied = false

    var body: some View {
        Section {
            LabeledContent("Status", value: state.state.capitalized)
                .accessibilityIdentifier("garage.status")
            Button {
                Task {
                    // The demo has no real door to protect, and simulators fall back to a passcode prompt.
                    let confirmed = session.isDemo ? true : await Biometrics.confirm("Open the garage door")
                    guard confirmed else { denied = true; return }
                    try? await session.hub.callService("cover", "open_cover", entityId: state.entityId)
                }
            } label: { Label("Open", systemImage: "door.garage.open") }
            .disabled(state.state == "open" || state.state == "opening")

            Button {
                Task { try? await session.hub.callService("cover", "close_cover", entityId: state.entityId) }
            } label: { Label("Close", systemImage: "door.garage.closed") }
            .disabled(state.state == "closed" || state.state == "closing")
        } footer: {
            if denied { Text("Face ID didn't confirm, so the door stayed shut.") }
        }
    }
}

// MARK: - Climate

struct ClimateControls: View {
    @Environment(Session.self) private var session
    let state: HAEntityState

    var body: some View {
        let current = state.attributes["current_temperature"]?.doubleValue
        let target = state.attributes["temperature"]?.doubleValue
        Section {
            if let current { LabeledContent("Now", value: "\(Int(current))°") }
            if let target {
                Stepper("Set to \(Int(target))°", onIncrement: { set(target + 1) }, onDecrement: { set(target - 1) })
            }
            if let action = state.attributes["hvac_action"]?.stringValue {
                LabeledContent("Activity", value: action.capitalized)
            }
        }
        if let modes = state.attributes["hvac_modes"]?.arrayValue?.compactMap(\.stringValue) {
            Section("Mode") {
                Picker("Mode", selection: Binding(get: { state.state }, set: { mode in
                    Task { try? await session.hub.callService("climate", "set_hvac_mode", entityId: state.entityId, data: ["hvac_mode": .string(mode)]) }
                })) {
                    ForEach(modes, id: \.self) { Text($0.capitalized).tag($0) }
                }
                .pickerStyle(.segmented)
            }
        }
    }

    private func set(_ temp: Double) {
        Task { try? await session.hub.callService("climate", "set_temperature", entityId: state.entityId, data: ["temperature": JSONValue(temp)]) }
    }
}

// MARK: - Media

struct MediaControls: View {
    @Environment(Session.self) private var session
    let state: HAEntityState
    @State private var volume: Double

    init(state: HAEntityState) {
        self.state = state
        _volume = State(initialValue: state.attributes["volume_level"]?.doubleValue ?? 0.3)
    }

    var body: some View {
        Section {
            Toggle("Power", isOn: Binding(get: { state.state != "off" && state.state != "standby" }, set: { on in
                Task { try? await session.hub.callService("media_player", on ? "turn_on" : "turn_off", entityId: state.entityId) }
            }))
            if let title = state.attributes["media_title"]?.stringValue {
                LabeledContent("Playing", value: title)
            }
        }
        if state.attributes["volume_level"] != nil {
            Section("Volume") {
                Slider(value: $volume, in: 0...1, onEditingChanged: { editing in
                    if !editing {
                        Task { try? await session.hub.callService("media_player", "volume_set", entityId: state.entityId, data: ["volume_level": JSONValue(volume)]) }
                    }
                })
            }
        }
    }
}

// MARK: - Camera

/// Snapshot from HA's camera proxy. Live WebRTC view comes later.
struct CameraSnapshot: View {
    @Environment(Session.self) private var session
    let entityId: String
    @State private var image: UIImage?
    @State private var failed = false

    var body: some View {
        ZStack {
            if let image {
                Image(uiImage: image).resizable().scaledToFit()
            } else if failed {
                Label("No snapshot", systemImage: "video.slash").foregroundStyle(.secondary)
            } else {
                ProgressView()
            }
        }
        .frame(maxWidth: .infinity, minHeight: 180)
        .task(id: entityId) {
            while !Task.isCancelled {
                await load()
                try? await Task.sleep(for: .seconds(3))
            }
        }
    }

    private func load() async {
        if let demo = session.hub as? DemoHub {
            image = demo.cameraSnapshot(entityId)
            return
        }
        do {
            let t = try await session.validTokens()
            var req = URLRequest(url: t.baseURL.appending(path: "api/camera_proxy/\(entityId)"))
            req.setValue("Bearer \(t.accessToken)", forHTTPHeaderField: "Authorization")
            let (data, _) = try await URLSession.shared.data(for: req)
            if let img = UIImage(data: data) { image = img; failed = false } else { failed = image == nil }
        } catch {
            failed = image == nil
        }
    }
}
