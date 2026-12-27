import SwiftUI
import Charts

// MARK: - ThermostatDial (3.12)

/// 260 x 260, 270 degree arc with the gap at the bottom, 50° to 85°. Drag snaps to whole degrees and
/// sends 1.0 s after the last change; plus and minus step by one.
struct ThermostatDial: View {
    let info: DeviceInfo
    @Environment(Session.self) private var session
    @Environment(AppModel.self) private var model
    @Environment(\.reduceMotion) private var reduceMotion
    @State private var pending: Double?
    @State private var sendTask: Task<Void, Never>?
    @State private var detentTick = 0
    @State private var edgeTick = 0
    @GestureState private var touching = false
    @State private var ended = false
    @State private var error: String?

    static let range: ClosedRange<Double> = 50...85
    private let size: CGFloat = 260
    private let track: CGFloat = 14

    private var target: Double { min(max(pending ?? info.targetTemp ?? 68, Self.range.lowerBound), Self.range.upperBound) }
    private var off: Bool { info.thermostatOff }
    /// What the thermostat accepts, inside the dial's range.
    private var allowed: ClosedRange<Double> {
        let lo = max(Self.range.lowerBound, info.attributes["min_temp"]?.doubleValue ?? Self.range.lowerBound)
        let hi = min(Self.range.upperBound, info.attributes["max_temp"]?.doubleValue ?? Self.range.upperBound)
        return lo < hi ? lo...hi : Self.range
    }

    var body: some View {
        VStack(spacing: 8) {
            ZStack {
                dial
                center
            }
            .frame(width: size, height: size)
            .contentShape(Circle())
            .gesture(off ? nil : drag)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Target temperature")
            .accessibilityValue(off ? "Off" : "\(Int(target.rounded())) degrees, \(stateWord.lowercased())")
            .accessibilityAdjustableAction { dir in
                switch dir {
                case .increment: step(1)
                case .decrement: step(-1)
                @unknown default: break
                }
            }
            .accessibilityIdentifier("thermostat.dial")

            HStack {
                IconButton(symbol: "minus", label: "Lower temperature") { step(-1) }
                Spacer()
                IconButton(symbol: "plus", label: "Raise temperature") { step(1) }
            }
            .frame(width: size + 20)
            .padding(.top, -52)
            .disabled(off)
            .opacity(off ? 0.4 : 1)
            CardError(text: error)
        }
        .sensoryFeedback(Haptics.light, trigger: detentTick)
        .sensoryFeedback(Haptics.rigid, trigger: edgeTick)
        .dragCancelled(touching, ended: $ended) { model.controlDragging = false }
        .animation(Motion.dim, value: off)
    }

    private var stateWord: String { off ? "Off" : info.heating ? "Heating" : "Idle" }

    private func angle(_ v: Double) -> Angle {
        .degrees(135 + (v - Self.range.lowerBound) / (Self.range.upperBound - Self.range.lowerBound) * 270)
    }

    private func point(_ v: Double, radius r: CGFloat) -> CGPoint {
        let a = angle(v).radians
        return CGPoint(x: size / 2 + r * cos(a), y: size / 2 + r * sin(a))
    }

    private var dial: some View {
        let r = size / 2 - track / 2
        return ZStack {
            ArcShape(from: angle(Self.range.lowerBound), to: angle(Self.range.upperBound))
                .stroke(DS.Colors.fill2, style: StrokeStyle(lineWidth: track, lineCap: .round))
            ArcShape(from: angle(Self.range.lowerBound), to: angle(target))
                .stroke(
                    info.heating
                        ? AnyShapeStyle(AngularGradient(colors: [DS.Colors.idleCool, DS.Colors.heat], center: .center,
                                                         startAngle: angle(Self.range.lowerBound), endAngle: angle(Self.range.upperBound)))
                        : AnyShapeStyle(DS.Colors.idleCool.opacity(0.7)),
                    style: StrokeStyle(lineWidth: track, lineCap: .round)
                )
                .animation(Motion.arcColor, value: info.heating)
            Canvas { ctx, _ in
                for i in 0...35 {
                    let major = i % 5 == 0
                    let v = Self.range.lowerBound + Double(i)
                    let outer = r - track / 2 - 6
                    let inner = outer - (major ? 10 : 6)
                    var p = Path()
                    p.move(to: point(v, radius: outer))
                    p.addLine(to: point(v, radius: inner))
                    ctx.stroke(p, with: .color(major ? DS.Colors.textTertiary : DS.Colors.strokeStrong), lineWidth: major ? 1.5 : 1)
                }
            }
            if let current = info.currentTemp, Self.range.contains(current) {
                Circle().fill(DS.Colors.textPrimary).frame(width: 8, height: 8).position(point(current, radius: r))
            }
            Circle().fill(.white).frame(width: 30, height: 30)
                .shadow(color: .black.opacity(0.4), radius: 3)
                .position(point(target, radius: r))
                .animation(reduceMotion ? nil : Motion.dialSnap, value: target)
        }
        .opacity(off ? 0.3 : 1)
    }

    private var center: some View {
        VStack(spacing: 0) {
            Text("Set to").ds(.caption).secondaryText()
            if off {
                Text("Off").ds(.valueHero).foregroundStyle(DS.Colors.textPrimary)
            } else {
                Text("\(Int(target.rounded()))°")
                    .ds(.valueHero)
                    .foregroundStyle(DS.Colors.textPrimary)
                    .numberRoll()
                    .overlay(alignment: .bottom) {
                        if pending != nil {
                            Line().stroke(DS.Colors.textSecondary, style: StrokeStyle(lineWidth: 1, dash: [3, 3]))
                                .frame(height: 1).offset(y: -6).padding(.horizontal, 6)
                        }
                    }
            }
            Text(off ? "Turn to set" : stateWord)
                .ds(.subhead)
                .foregroundStyle(info.heating && !off ? DS.Colors.heat : DS.Colors.textSecondary)
                .contentTransition(.opacity)
                .animation(Motion.arcColor, value: stateWord)
        }
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
    }

    private var drag: some Gesture {
        DragGesture(minimumDistance: 0)
            .updating($touching) { _, state, _ in state = true }
            .onChanged { v in
                model.controlDragging = true
                let dx = v.location.x - size / 2, dy = v.location.y - size / 2
                var deg = atan2(dy, dx) * 180 / .pi
                if deg < 0 { deg += 360 }
                // Map the angle onto the arc (135 ... 405); the bottom gap clamps to the nearer end.
                var a = deg < 90 ? deg + 360 : deg
                if a < 135 { a = a < 112.5 ? 405 : 135 }
                let raw = Self.range.lowerBound + (a - 135) / 270 * (Self.range.upperBound - Self.range.lowerBound)
                set(raw.rounded())
            }
            .onEnded { _ in
                ended = true
                model.controlDragging = false
            }
    }

    private func step(_ d: Double) { set(target.rounded() + d) }

    private func set(_ v: Double) {
        let next = min(max(v, allowed.lowerBound), allowed.upperBound)
        guard next != target || pending == nil && next != info.targetTemp else { return }
        if next != target {
            if next == allowed.lowerBound || next == allowed.upperBound { edgeTick += 1 } else { detentTick += 1 }
        }
        withAnimation(Motion.dialSnap) { pending = next }
        // The heater glow follows the target in the model at once; the hub gets it 1 s after the last change.
        model.preview(info, PreviewAttributes.thermostat(next))
        sendTask?.cancel()
        sendTask = Task {
            try? await Task.sleep(for: .seconds(1))
            guard !Task.isCancelled else { return }
            do {
                try await session.setTarget(info, next)
                error = nil
            } catch is CancellationError {
                return
            } catch let failure {
                guard !Task.isCancelled else { return }
                model.clearPreview(info)
                error = "The thermostat didn't take \(Int(next.rounded()))°. \(failure.localizedDescription)"
                HapticCenter.shared.play(.warning)
            }
            // A newer change is on its way: leave its number up.
            guard !Task.isCancelled else { return }
            withAnimation(Motion.crossfade) { pending = nil }
        }
    }
}

struct ArcShape: Shape {
    var from: Angle
    var to: Angle
    var animatableData: Double {
        get { to.degrees }
        set { to = .degrees(newValue) }
    }

    func path(in rect: CGRect) -> Path {
        var p = Path()
        let r = min(rect.width, rect.height) / 2 - 7
        p.addArc(center: CGPoint(x: rect.midX, y: rect.midY), radius: r, startAngle: from, endAngle: max(to, from + .degrees(0.01)), clockwise: false)
        return p
    }
}

private struct Line: Shape {
    func path(in rect: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: rect.minX, y: rect.midY))
        p.addLine(to: CGPoint(x: rect.maxX, y: rect.midY))
        return p
    }
}

// MARK: - ModeSwitch (3.13)

struct ModeSwitch: View {
    let info: DeviceInfo
    @Environment(Session.self) private var session
    @Namespace private var segment
    @State private var pendingHeat: Bool?
    @State private var failures = 0

    var body: some View {
        let heat = pendingHeat ?? !info.thermostatOff
        HStack(spacing: 0) {
            segmentButton("Heat", selected: heat) { set(true) }
            segmentButton("Off", selected: !heat) { set(false) }
        }
        .padding(3)
        .frame(width: 200, height: 40)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .background(DS.Colors.fill1, in: Capsule())
        .shake(failures, cornerRadius: 20)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Thermostat mode")
        .accessibilityValue(heat ? "Heat" : "Off")
        .accessibilityAdjustableAction { _ in set(!heat) }
        .accessibilityIdentifier("thermostat.mode")
    }

    private func segmentButton(_ title: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).ds(.headline, size: 15).foregroundStyle(DS.Colors.textPrimary)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background {
                    if selected {
                        Group {
                            if title == "Heat" {
                                Capsule().fill(.clear).dsGlass(.tinted(DS.Colors.heat), in: Capsule())
                            } else {
                                Capsule().fill(DS.Colors.fill2)
                            }
                        }
                        .matchedGeometryEffect(id: "segment", in: segment)
                    }
                }
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
    }

    private func set(_ heat: Bool) {
        guard heat != (pendingHeat ?? !info.thermostatOff) else { return }
        HapticCenter.shared.play(.light)
        withAnimation(Motion.modeChange) { pendingHeat = heat }
        Task {
            do {
                try await session.setHVACMode(info, heat: heat)
            } catch {
                failures += 1
                HapticCenter.shared.play(.warning)
            }
            pendingHeat = nil
        }
    }
}

// MARK: - AirRing (3.14)

struct AirRing: View {
    let info: DeviceInfo

    var body: some View {
        let ppm = info.coPPM
        let level = info.coLevel
        ZStack {
            ZStack {
                Circle().trim(from: 0, to: 0.18).stroke(DS.Colors.good.opacity(0.18), lineWidth: 14)
                Circle().trim(from: 0.18, to: 0.6).stroke(DS.Colors.warn.opacity(0.18), lineWidth: 14)
                Circle().trim(from: 0.6, to: 1).stroke(DS.Colors.danger.opacity(0.18), lineWidth: 14)
                Circle().trim(from: 0, to: max(0.005, min(ppm, 50) / 50))
                    .stroke(level.color, style: StrokeStyle(lineWidth: 14, lineCap: .round))
                    .animation(Motion.coRing, value: ppm)
                    .animation(Motion.coColor, value: level)
            }
            .rotationEffect(.degrees(-90))
            .padding(7)
            VStack(spacing: 0) {
                Text("CO").ds(.caption).secondaryText()
                Text("\(Int(ppm.rounded()))").ds(.valueLarge, size: 56).foregroundStyle(DS.Colors.textPrimary).numberRoll()
                    .animation(Motion.coRing, value: ppm)
                Text("ppm").ds(.caption).secondaryText()
                Text(level.word).ds(.headline).foregroundStyle(level.color).contentTransition(.opacity)
                    .animation(Motion.coColor, value: level)
            }
            .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        }
        .frame(width: 180, height: 180)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Carbon monoxide")
        .accessibilityValue("\(Int(ppm.rounded())) parts per million, \(level.word.lowercased())")
        .accessibilityIdentifier("air.ring")
    }
}

struct AirStats: View {
    let info: DeviceInfo
    @Environment(Session.self) private var session

    var body: some View {
        let states = session.hub.states
        func value(_ key: String) -> String {
            guard let id = info.device.related?[key], let s = states[id], s.isAvailable, let v = Double(s.state) else { return "--" }
            return "\(Int(v.rounded()))"
        }
        return VStack(spacing: 12) {
            StatusCell(label: "Air quality", value: value("iaq"), valueStyle: .valueSmall)
            // Only for monitors that measure it.
            if info.device.related?["co2"] != nil {
                StatusCell(label: "CO2", value: value("co2"), valueStyle: .valueSmall, unit: "ppm")
            }
            StatusCell(label: "Humidity", value: value("humidity"), valueStyle: .valueSmall, unit: "%")
        }
    }
}

struct KiddeNote: View {
    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "exclamationmark.triangle").font(.system(size: 16)).secondaryText()
            Text("The Kidde app and alarm are the official CO alarm. This app shows readings but does not sound an alarm.")
                .ds(.footnote).secondaryText()
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.vertical, 12)
        .padding(.horizontal, 14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(DS.Colors.fill1, in: RoundedRectangle(cornerRadius: DS.Radius.cell, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("kidde.note")
    }
}

// MARK: - Sparkline (3.15)

/// 24 h line in a `fill1` card; touch and hold scrubs. Live hub: HA history API. DemoHub: generated series.
struct Sparkline: View {
    let title: String
    let entityId: String
    let color: Color
    let format: (Double) -> String
    @Environment(Session.self) private var session
    @Environment(\.reduceMotion) private var reduceMotion
    @State private var series = SparkSeries()
    @State private var drawn: CGFloat = 0
    @State private var scrub: HistoryPoint?

    @MainActor private static var animated: Set<String> = []

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(title).ds(.subhead, weight: .semibold).foregroundStyle(DS.Colors.textPrimary)
                Spacer()
                Text(scrub.map { "\(format($0.value)), \($0.date.formatted(date: .omitted, time: .shortened))" }
                     ?? currentValue.map(format) ?? "--")
                    .ds(.subhead, weight: .semibold).foregroundStyle(DS.Colors.textPrimary).numberRoll()
            }
            HStack(spacing: 6) {
                // Equatable: a hub state change re-renders this card (the live value), not the chart.
                SparkChart(series: series, color: color, drawn: drawn, scrub: scrub) { scrub = $0 }
                    .equatable()
                VStack(alignment: .trailing) {
                    Text(series.points.isEmpty ? "" : format(series.high))
                    Spacer()
                    Text(series.points.isEmpty ? "" : format(series.low))
                }
                .ds(.caption).foregroundStyle(DS.Colors.textTertiary)
                .frame(height: 72)
            }
        }
        .padding(14)
        .background(DS.Colors.fill1, in: RoundedRectangle(cornerRadius: DS.Radius.group, style: .continuous))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(title)
        .accessibilityValue(spokenSummary)
        .accessibilityChartDescriptor(SparkDescriptor(title: title, points: series.points))
        .task(id: entityId) { await load() }
    }

    /// The live value; on/off sensors count as 1 and 0.
    private var currentValue: Double? {
        guard let s = session.hub.states[entityId]?.state else { return nil }
        return Double(s) ?? (s == "on" ? 1 : s == "off" ? 0 : nil)
    }

    private var spokenSummary: String {
        guard let now = series.points.last?.value else { return "No data" }
        return "Low \(format(series.low)), high \(format(series.high)), now \(format(now))"
    }

    private func load() async {
        series = SparkSeries((try? await session.hub.history(entityId, hours: 24)) ?? [])
        if Self.animated.contains(entityId) || reduceMotion || LaunchOptions.uiTest {
            drawn = 1
        } else {
            Self.animated.insert(entityId)
            withAnimation(Motion.sparkline) { drawn = 1 }
        }
    }
}

/// A day of history thinned to what 72 pt can show, with its range worked out once per load.
struct SparkSeries: Equatable {
    /// Above this, buckets keep their lowest and highest point (in time order), so spikes survive.
    static let maxPoints = 160
    private(set) var points: [HistoryPoint] = []
    private(set) var low: Double = 0
    private(set) var high: Double = 1

    init(_ raw: [HistoryPoint] = []) {
        points = Self.thin(raw)
        low = points.map(\.value).min() ?? 0
        high = points.map(\.value).max() ?? 1
    }

    static func thin(_ raw: [HistoryPoint]) -> [HistoryPoint] {
        guard raw.count > maxPoints else { return raw }
        let buckets = maxPoints / 2
        var out: [HistoryPoint] = []
        out.reserveCapacity(maxPoints)
        for b in 0..<buckets {
            let slice = raw[(b * raw.count / buckets)..<((b + 1) * raw.count / buckets)]
            guard let lo = slice.min(by: { $0.value < $1.value }), let hi = slice.max(by: { $0.value < $1.value }) else { continue }
            if lo.date == hi.date { out.append(lo) } else { out += lo.date < hi.date ? [lo, hi] : [hi, lo] }
        }
        return out
    }
}

/// The chart itself. Skipped by SwiftUI unless its data changes (`.equatable()`).
private struct SparkChart: View, @MainActor Equatable {
    let series: SparkSeries
    let color: Color
    let drawn: CGFloat
    let scrub: HistoryPoint?
    let onScrub: (HistoryPoint?) -> Void

    static func == (a: Self, b: Self) -> Bool {
        a.series == b.series && a.color == b.color && a.drawn == b.drawn && a.scrub == b.scrub
    }

    var body: some View {
        let lowBound = series.low - 0.5, highBound = series.high + 0.5
        PerfProbe.count("sparkline.chart")
        return Chart(series.points, id: \.date) { p in
            AreaMark(x: .value("Time", p.date), yStart: .value("Low", lowBound), yEnd: .value("Value", p.value))
                .foregroundStyle(LinearGradient(colors: [color.opacity(0.18), color.opacity(0)], startPoint: .top, endPoint: .bottom))
                .interpolationMethod(.catmullRom)
            LineMark(x: .value("Time", p.date), y: .value("Value", p.value))
                .foregroundStyle(color)
                .lineStyle(StrokeStyle(lineWidth: 2, lineCap: .round))
                .interpolationMethod(.catmullRom)
            if let scrub, scrub.date == p.date {
                RuleMark(x: .value("Time", p.date)).foregroundStyle(DS.Colors.textSecondary)
                PointMark(x: .value("Time", p.date), y: .value("Value", p.value)).foregroundStyle(color)
            }
        }
        .chartXAxis(.hidden)
        .chartYAxis(.hidden)
        .chartYScale(domain: lowBound...highBound)
        .chartLegend(.hidden)
        .frame(height: 72)
        .mask(alignment: .leading) {
            GeometryReader { g in Rectangle().frame(width: g.size.width * drawn) }
        }
        .chartOverlay { proxy in
            Rectangle().fill(.clear).contentShape(Rectangle())
                .gesture(
                    LongPressGesture(minimumDuration: 0.25).sequenced(before: DragGesture(minimumDistance: 0))
                        .onChanged { v in
                            guard case .second(true, let drag?) = v, let date: Date = proxy.value(atX: drag.location.x) else { return }
                            onScrub(series.points.min { abs($0.date.timeIntervalSince(date)) < abs($1.date.timeIntervalSince(date)) })
                        }
                        .onEnded { _ in onScrub(nil) }
                )
        }
    }
}

private struct SparkDescriptor: AXChartDescriptorRepresentable {
    let title: String
    let points: [HistoryPoint]

    func makeChartDescriptor() -> AXChartDescriptor {
        let lo = points.map(\.value).min() ?? 0, hi = points.map(\.value).max() ?? 1
        let x = AXNumericDataAxisDescriptor(title: "Hours ago", range: 0...24, gridlinePositions: []) { "\(Int($0)) hours ago" }
        let y = AXNumericDataAxisDescriptor(title: title, range: lo...max(hi, lo + 0.1), gridlinePositions: []) { "\(Int($0.rounded()))" }
        let now = points.last?.date ?? .now
        let series = AXDataSeriesDescriptor(name: title, isContinuous: true, dataPoints: points.map {
            AXDataPoint(x: now.timeIntervalSince($0.date) / 3600, y: $0.value)
        })
        return AXChartDescriptor(title: title, summary: nil, xAxis: x, yAxis: y, additionalAxes: [], series: [series])
    }
}
