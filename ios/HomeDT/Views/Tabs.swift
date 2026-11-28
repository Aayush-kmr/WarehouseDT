import SwiftUI

// MARK: - Lights

struct LightsView: View {
    @Environment(Session.self) private var session
    @State private var selected: EntityRef?

    private var lights: [HAEntityState] {
        session.hub.states.values
            .filter { $0.domain == "light" }
            .sorted { $0.name < $1.name }
    }

    var body: some View {
        NavigationStack {
            List {
                ConnectionBanner()
                ForEach(lights) { s in
                    HStack {
                        Image(systemName: s.state == "on" ? "lightbulb.fill" : "lightbulb")
                            .foregroundStyle(s.state == "on" ? .yellow : .secondary)
                        Button(s.name) { selected = EntityRef(id: s.entityId) }
                            .buttonStyle(.plain)
                        Spacer()
                        Toggle("", isOn: Binding(get: { s.state == "on" }, set: { on in
                            Task { try? await session.hub.callService("light", on ? "turn_on" : "turn_off", entityId: s.entityId) }
                        }))
                        .labelsHidden()
                        .accessibilityLabel(s.name)
                        .accessibilityIdentifier("toggle.\(s.entityId)")
                    }
                }
            }
            .navigationTitle("Lights")
            .sheet(item: $selected) { DeviceControlSheet(entityId: $0.id).presentationDetents([.medium, .large]) }
        }
    }
}

// MARK: - Scenes

struct ScenesView: View {
    @Environment(Session.self) private var session

    var body: some View {
        NavigationStack {
            List {
                ConnectionBanner()
                if let away = session.hub.states["input_boolean.homedt_away_mode"] {
                    Toggle("Away mode", isOn: Binding(get: { away.state == "on" }, set: { on in
                        Task { try? await session.hub.callService("input_boolean", on ? "turn_on" : "turn_off", entityId: away.entityId) }
                    }))
                }
                Section {
                    Text("Party, Movie, Focus and Night scenes land in phase 4.")
                        .foregroundStyle(.secondary)
                }
            }
            .navigationTitle("Scenes")
        }
    }
}

// MARK: - Climate and air

struct ClimateView: View {
    @Environment(Session.self) private var session
    @State private var selected: EntityRef?

    private var entities: [HAEntityState] {
        let kinds: Set<String> = ["thermostat", "air_quality", "temp_sensor"]
        var ids: [String] = []
        for d in session.devices where kinds.contains(d.kind) {
            ids.append(session.entityId(for: d))
            ids.append(contentsOf: (d.related ?? [:]).values.sorted())
        }
        return ids.compactMap { session.hub.states[$0] }
    }

    var body: some View {
        NavigationStack {
            List {
                ConnectionBanner()
                ForEach(entities) { s in
                    Button {
                        selected = EntityRef(id: s.entityId)
                    } label: {
                        LabeledContent(s.name, value: value(s))
                    }
                    .foregroundStyle(.primary)
                }
            }
            .navigationTitle("Climate and air")
            .sheet(item: $selected) { DeviceControlSheet(entityId: $0.id).presentationDetents([.medium]) }
        }
    }

    private func value(_ s: HAEntityState) -> String {
        if s.domain == "climate" {
            let cur = s.attributes["current_temperature"]?.stringValue ?? "--"
            return "\(cur)° · \(s.attributes["hvac_action"]?.stringValue ?? s.state)"
        }
        return "\(s.state) \(s.unit)"
    }
}

// MARK: - Security

struct SecurityView: View {
    @Environment(Session.self) private var session
    @State private var selected: EntityRef?

    private func states(_ kinds: Set<String>) -> [HAEntityState] {
        session.devices
            .filter { kinds.contains($0.kind) }
            .compactMap { session.hub.states[session.entityId(for: $0)] }
    }

    var body: some View {
        NavigationStack {
            List {
                ConnectionBanner()
                Section("Garage") {
                    ForEach(states(["garage_door"])) { s in
                        Button { selected = EntityRef(id: s.entityId) } label: {
                            LabeledContent(s.name, value: s.state.capitalized)
                        }
                        .foregroundStyle(.primary)
                    }
                }
                Section("Cameras") {
                    ForEach(states(["camera"])) { s in
                        CameraSnapshot(entityId: s.entityId)
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                    }
                }
                Section("Sensors") {
                    ForEach(states(["motion_sensor", "contact_sensor"])) { s in
                        LabeledContent(s.name, value: s.state == "on" ? "Detected" : "Clear")
                    }
                }
            }
            .navigationTitle("Security")
            .sheet(item: $selected) { DeviceControlSheet(entityId: $0.id).presentationDetents([.medium]) }
        }
    }
}

// MARK: - Settings

struct SettingsView: View {
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section("Hub") {
                    LabeledContent("Address", value: session.isDemo ? "Demo, no hub" : session.tokens?.baseURL.absoluteString ?? "-")
                    LabeledContent("Status", value: statusText)
                }
                Section {
                    Toggle("Dev hub (demo devices)", isOn: Binding(
                        get: { session.useDevEntityMap },
                        set: { session.setUseDevEntityMap($0) }
                    ))
                    .disabled(session.isDemo)
                    Button("Reset device positions") { session.resetDevicePositions() }
                }
                #if DEBUG
                Section("Debug") {
                    Toggle("Demo hub", isOn: Binding(get: { session.isDemo }, set: { session.setDemoMode($0) }))
                    NavigationLink("Design system") { DesignSystemPreview() }
                }
                #endif
                Section {
                    Button(session.isDemo ? "Leave demo" : "Sign out", role: .destructive) {
                        Task { await session.signOut(); dismiss() }
                    }
                }
            }
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done") { dismiss() } }
        }
    }

    private var statusText: String {
        switch session.hub.status {
        case .connected: return "Connected"
        case .connecting, .idle: return "Connecting"
        case .failed(let msg): return msg
        }
    }
}
