import SwiftUI

struct RootView: View {
    var body: some View {
        TabView {
            TwinView()
                .tabItem { Label("Warehouse", systemImage: "cube.transparent") }
            LightsView()
                .tabItem { Label("Lights", systemImage: "lightbulb.2") }
            ScenesView()
                .tabItem { Label("Scenes", systemImage: "sparkles") }
            ClimateView()
                .tabItem { Label("Climate", systemImage: "thermometer.medium") }
            SecurityView()
                .tabItem { Label("Security", systemImage: "door.garage.closed") }
        }
    }
}

/// Shared wrapper so any entity can drive a `.sheet(item:)`.
struct EntityRef: Identifiable, Hashable {
    let id: String
}

/// Connection banner shown at the top of each tab while not connected.
struct ConnectionBanner: View {
    @Environment(Session.self) private var session

    var body: some View {
        switch session.client.status {
        case .connected:
            EmptyView()
        case .idle, .connecting:
            Label("Connecting to the hub...", systemImage: "antenna.radiowaves.left.and.right")
                .font(.footnote).foregroundStyle(.secondary)
        case .failed(let msg):
            Label(msg, systemImage: "exclamationmark.triangle")
                .font(.footnote).foregroundStyle(.orange)
        }
    }
}
