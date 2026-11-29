import SwiftUI

/// Glow: lights and LED strips by zone, with All off and All on (design.md 6.4).
/// "Match the TV" ships hidden: the TV doesn't expose picture colors to Home Assistant (design.md 8).
struct GlowStrip: View {
    @Environment(Session.self) private var session
    @State private var busy = false

    var body: some View {
        let lights = session.orderedDevices.filter(\.isLight)
        let on = lights.filter(\.isOn).count
        StripLayout {
            StatusCell(icon: "lightbulb.led.fill", label: "Lights", value: "\(on) on", spoken: "\(on) on")
        } b: {
            stripButton("All off", symbol: "lightbulb.slash") { await session.setAllLights(on: false) }
        } c: {
            stripButton("All on", symbol: "lightbulb.max.fill") { await session.setAllLights(on: true) }
        }
        .accessibilityIdentifier("strip.glow")
    }

    private func stripButton(_ title: String, symbol: String, _ run: @escaping () async -> Void) -> some View {
        Button {
            HapticCenter.shared.play(.medium)
            Task { busy = true; await run(); busy = false }
        } label: {
            VStack(alignment: .leading, spacing: 2) {
                Image(systemName: symbol).font(.system(size: 12, weight: .semibold)).secondaryText()
                Text(title).ds(.headline).foregroundStyle(DS.Colors.textPrimary).lineLimit(1).minimumScaleFactor(0.7)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, minHeight: 56, alignment: .leading)
            .background(DS.Colors.fill2, in: RoundedRectangle(cornerRadius: DS.Radius.cell, style: .continuous))
        }
        .buttonStyle(PressStyle())
        .disabled(busy)
        .accessibilityLabel(title)
    }
}

struct GlowList: View {
    @Environment(Session.self) private var session

    var body: some View {
        let lights = session.orderedDevices.filter(\.isLight)
        VStack(alignment: .leading, spacing: 0) {
            if !lights.contains(where: \.isOn) {
                Text("All lights are off")
                    .ds(.subhead).secondaryText()
                    .padding(.horizontal, DS.Space.margin + 4)
                    .padding(.top, 12)
            }
            ForEach(Zone.allCases, id: \.self) { zone in
                let rows = lights.filter { $0.zone == zone }
                if !rows.isEmpty {
                    let on = rows.filter(\.isOn).count
                    ZoneHeader(title: zone.title, trailing: session.hub.status != .connected ? "Last known" : on == 0 ? "All off" : "\(on) on")
                    RowGroup(rows: rows)
                }
            }
        }
        .padding(.top, 8)
    }
}
