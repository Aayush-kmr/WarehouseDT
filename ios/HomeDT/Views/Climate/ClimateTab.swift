import SwiftUI

struct ClimateStrip: View {
    @Environment(Session.self) private var session

    var body: some View {
        let t = session.info(kind: "thermostat")
        let air = session.info(kind: "air_quality")
        StripLayout {
            StatusCell(icon: "thermometer.medium", label: "Now", value: degrees(t?.currentTemp),
                       spoken: t?.currentTemp.map { "\(Int($0.rounded())) degrees" })
        } b: {
            StatusCell(icon: "target", label: "Set to", value: t?.thermostatOff == true ? "Off" : degrees(t?.targetTemp),
                       spoken: t?.targetTemp.map { "\(Int($0.rounded())) degrees" })
        } c: {
            StatusCell(icon: "aqi.medium", label: "CO", value: air.map { "\(Int($0.coPPM.rounded()))" } ?? "--",
                       valueColor: air?.coLevel.color ?? DS.Colors.textPrimary, unit: "ppm",
                       spoken: air.map { "\(Int($0.coPPM.rounded())) parts per million, \($0.coLevel.word.lowercased())" })
        }
        .accessibilityIdentifier("strip.climate")
    }
}

/// Climate: thermostat, air and the 24 hour charts (design.md 3.12 to 3.15, 6.6).
struct ClimateContent: View {
    @Environment(Session.self) private var session

    var body: some View {
        VStack(spacing: DS.Space.s6) {
            if let t = session.info(kind: "thermostat") {
                VStack(spacing: 14) {
                    ThermostatDial(info: t)
                    ModeSwitch(info: t)
                }
                .padding(.top, 12)
            }
            if let air = session.info(kind: "air_quality") {
                VStack(alignment: .leading, spacing: 12) {
                    Text("Air").ds(.zone).secondaryText().accessibilityAddTraits(.isHeader)
                        .padding(.leading, 4)
                    HStack(alignment: .top, spacing: 16) {
                        AirRing(info: air)
                        AirStats(info: air)
                    }
                    if air.coLevel == .elevated {
                        Text("CO is elevated. Open the garage door and let fresh air in.").ds(.subhead, weight: .semibold).foregroundStyle(DS.Colors.warn)
                    } else if air.coLevel == .danger {
                        Text("CO is high. Leave the building and call 911. Follow your Kidde alarm.").ds(.subhead, weight: .semibold).foregroundStyle(DS.Colors.dangerText)
                    }
                    KiddeNote()
                }
                .id("air")
            }
            if let sensor = session.info(kind: "temp_sensor") {
                Sparkline(title: "Temperature, last 24 hours", entityId: sensor.entityId, color: DS.Colors.heat) { "\(Int($0.rounded()))°" }
                if let h = sensor.device.related?["humidity"] {
                    Sparkline(title: "Humidity, last 24 hours", entityId: h, color: DS.Colors.sensor) { "\(Int($0.rounded()))%" }
                }
            }
        }
        .padding(.horizontal, DS.Space.margin)
    }
}
