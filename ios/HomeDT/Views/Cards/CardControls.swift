import SwiftUI

// MARK: - LevelPill (BrightnessPill 3.8, also the volume pill)

/// A horizontal level pill: relative drag at `pointsPerStep` per 1%, tap jumps, value rolls.
/// Sends at most every 150 ms while dragging and the final value on release (motions 14, 15).
struct LevelPill: View {
    let label: String
    let value: Int
    var range: ClosedRange<Int> = 1...100
    var width: CGFloat = 346
    var height: CGFloat = 56
    var symbol = "sun.min.fill"
    var fill: Color
    var fillLuminance: Double = 0.5
    var enabled = true
    var accessibilityStep = 10
    var spoken: (Int) -> String = { "\($0) percent" }
    var display: (Int) -> String = { "\($0)%" }
    /// Every value while dragging, unthrottled, for the live preview in the model (design.md 9.5).
    var onPreview: (Int) -> Void = { _ in }
    /// The drag was cancelled: drop the preview.
    var onCancel: () -> Void = {}
    let onChange: (Int) -> Void

    @Environment(AppModel.self) private var model
    @State private var dragValue: Int?
    @State private var start: Int?
    @State private var lastSent = Date.distantPast
    @State private var edgeTick = 0
    @GestureState private var touching = false
    @State private var ended = false

    private var shown: Int { dragValue ?? value }
    private var fraction: CGFloat { CGFloat(shown) / CGFloat(max(range.upperBound, 1)) }
    private var pointsPerStep: CGFloat { width / CGFloat(range.upperBound - range.lowerBound + 1) }

    var body: some View {
        let dark = enabled && fillLuminance > 0.6
        ZStack(alignment: .leading) {
            Capsule().fill(DS.Colors.fill2)
            if enabled, shown > 0 {
                Capsule().fill(fill)
                    .frame(width: max(height, width * fraction))
                    .animation(dragValue == nil ? Motion.pillSettle : Motion.pillDrag, value: shown)
                    .animation(Motion.fillCrossfade, value: fill)
            }
            HStack {
                Image(systemName: symbol).font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(dark && fraction > 0.12 ? DS.Colors.canvas : DS.Colors.textPrimary)
                Spacer()
                Text(display(shown)).ds(.valueSmall)
                    .foregroundStyle(dark && fraction > 0.8 ? DS.Colors.canvas : DS.Colors.textPrimary)
                    .numberRoll()
            }
            .padding(.horizontal, 18)
        }
        .frame(width: width, height: height)
        .scaleEffect(x: 1, y: dragValue == nil ? 1 : 1.03)
        .opacity(enabled ? 1 : 0.4)
        .contentShape(Capsule())
        .gesture(enabled ? drag : nil)
        .sensoryFeedback(Haptics.rigid, trigger: edgeTick)
        .dragCancelled(touching, ended: $ended) {
            start = nil
            model.controlDragging = false
            withAnimation(Motion.pillSettle) { dragValue = nil }
            onCancel()
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
        .accessibilityValue(spoken(shown))
        .accessibilityIdentifier(label.lowercased())
        .accessibilityAdjustableAction { dir in
            guard dir == .increment || value > range.lowerBound else { return }
            let next = dir == .increment ? value + accessibilityStep : value - accessibilityStep
            onChange(min(max(next, range.lowerBound), range.upperBound))
        }
    }

    private var drag: some Gesture {
        DragGesture(minimumDistance: 0)
            .updating($touching) { _, state, _ in state = true }
            .onChanged { v in
                model.controlDragging = true
                if start == nil { start = value }
                guard let start else { return }
                // Nothing is sent until the finger moves: a light that is off must not come on at 1% on touch-down.
                guard dragValue != nil || abs(v.translation.width) > 4 else { return }
                let next = start + Int((v.translation.width / pointsPerStep).rounded())
                set(min(max(next, range.lowerBound), range.upperBound), final: false)
            }
            .onEnded { v in
                ended = true
                let tapped = abs(v.translation.width) <= 4 && abs(v.translation.height) <= 4
                if tapped {
                    let pct = Int((v.location.x / width * CGFloat(range.upperBound - range.lowerBound + 1)).rounded(.up)) + range.lowerBound - 1
                    set(min(max(pct, range.lowerBound), range.upperBound), final: true)
                } else if let dragValue {
                    set(dragValue, final: true)
                }
                start = nil
                model.controlDragging = false
                Task {
                    try? await Task.sleep(for: .seconds(0.6))
                    withAnimation(Motion.pillSettle) { dragValue = nil }
                }
            }
    }

    private func set(_ v: Int, final: Bool) {
        if v != shown, v == range.lowerBound || v == range.upperBound { edgeTick += 1 }
        withAnimation(Motion.pillDrag) { dragValue = v }
        onPreview(v)
        if final || Date().timeIntervalSince(lastSent) > 0.15 {
            lastSent = Date()
            onChange(v)
        }
    }
}

// MARK: - ColorTempSlider (3.9)

struct ColorTempSlider: View {
    let kelvin: Double
    var range: ClosedRange<Double> = 2700...6500
    var enabled = true
    var onPreview: (Int) -> Void = { _ in }
    var onCancel: () -> Void = {}
    let onChange: (Int) -> Void

    @Environment(AppModel.self) private var model
    @State private var drag: Double?
    @State private var detentTick = 0
    @State private var lastSent = Date.distantPast
    @GestureState private var touching = false
    @State private var ended = false
    private let width: CGFloat = 346

    private var shown: Double { min(max(drag ?? kelvin, range.lowerBound), range.upperBound) }
    private var x: CGFloat { CGFloat((shown - range.lowerBound) / (range.upperBound - range.lowerBound)) * (width - 30) + 15 }

    var body: some View {
        VStack(spacing: 6) {
            ZStack(alignment: .leading) {
                Capsule().fill(LinearGradient(colors: [DS.Colors.lightWarm, DS.Colors.lightCool], startPoint: .leading, endPoint: .trailing))
                Circle().fill(.white).frame(width: 30, height: 30)
                    .overlay(Circle().stroke(DS.Colors.canvas, lineWidth: 2))
                    .position(x: x, y: 18)
                    .animation(Motion.tempDetent, value: shown)
            }
            .frame(width: width, height: 36)
            .contentShape(Capsule())
            .gesture(enabled ? gesture : nil)
            .opacity(enabled ? 1 : 0.4)
            HStack {
                Text("Warm")
                Spacer()
                Text("Cool")
            }
            .ds(.caption).secondaryText()
            .frame(width: width)
            .accessibilityHidden(true)
        }
        .sensoryFeedback(Haptics.light, trigger: detentTick)
        .dragCancelled(touching, ended: $ended) {
            model.controlDragging = false
            drag = nil
            onCancel()
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Warmth")
        .accessibilityValue("\(shown < 4600 ? "Warm" : "Cool"), \(Int(shown)) kelvin")
        .accessibilityAdjustableAction { dir in
            onChange(Int(min(max(kelvin + (dir == .increment ? 500 : -500), range.lowerBound), range.upperBound)))
        }
        .accessibilityIdentifier("warmth")
    }

    private var gesture: some Gesture {
        DragGesture(minimumDistance: 0)
            .updating($touching) { _, state, _ in state = true }
            .onChanged { v in
                model.controlDragging = true
                let t = Double(min(max((v.location.x - 15) / (width - 30), 0), 1))
                let k = ((range.lowerBound + t * (range.upperBound - range.lowerBound)) / 100).rounded() * 100
                if Int(k / 500) != Int(shown / 500) { detentTick += 1 }
                drag = k
                onPreview(Int(k))
                if Date().timeIntervalSince(lastSent) > 0.15 { lastSent = Date(); onChange(Int(k)) }
            }
            .onEnded { _ in
                ended = true
                if let drag { onChange(Int(drag)) }
                model.controlDragging = false
                Task {
                    try? await Task.sleep(for: .seconds(0.6))
                    drag = nil
                }
            }
    }
}

// MARK: - ColorPicker (3.10)

/// Wheel (hue around, saturation along the radius) plus eight swatches, kept in sync.
struct ColorWheelPicker: View {
    let color: RGB
    var enabled = true
    /// The picked color and where it was picked (card coordinates), for the ripple.
    let onPick: (RGB, Bool) -> Void
    var onRipple: (RGB, CGPoint) -> Void = { _, _ in }
    /// The color under the thumb (or a tapped swatch) at once, for the live preview (design.md 9.5).
    var onPreview: (RGB) -> Void = { _ in }
    var onCancel: () -> Void = {}

    @Environment(AppModel.self) private var model
    @State private var drag: RGB?
    @State private var lastSent = Date.distantPast
    @GestureState private var touching = false
    @State private var ended = false
    private let wheel: CGFloat = 168

    private var shown: RGB { drag ?? color }

    var body: some View {
        HStack(alignment: .center, spacing: 18) {
            wheelView
            LazyVGrid(columns: Array(repeating: GridItem(.fixed(34), spacing: 8), count: 4), spacing: 9) {
                ForEach(Swatch.allCases, id: \.self) { s in
                    swatch(s)
                }
            }
            .frame(width: 160)
        }
        .frame(width: 346)
        .opacity(enabled ? 1 : 0.4)
        .disabled(!enabled)
    }

    private var wheelView: some View {
        let hs = shown.hueSaturation
        let r = wheel / 2
        let angle = hs.h * 2 * .pi
        let thumb = CGPoint(x: r + cos(angle) * hs.s * (r - 16), y: r + sin(angle) * hs.s * (r - 16))
        return ZStack {
            Circle().fill(AngularGradient(colors: stride(from: 0.0, through: 1.0, by: 1 / 12).map { Color(rgb: .hsv($0, 1)) }, center: .center))
            Circle().fill(RadialGradient(colors: [.white, .white.opacity(0)], center: .center, startRadius: 0, endRadius: r))
            Circle().fill(Color(rgb: shown)).frame(width: 32, height: 32)
                .overlay(Circle().stroke(.white, lineWidth: 3))
                .shadow(color: .black.opacity(0.35), radius: 3)
                .position(thumb)
        }
        .frame(width: wheel, height: wheel)
        .contentShape(Circle())
        .gesture(
            DragGesture(minimumDistance: 0)
                .updating($touching) { _, state, _ in state = true }
                .onChanged { v in
                    model.controlDragging = true
                    let c = colorAt(v.location)
                    drag = c
                    onPreview(c)
                    if Date().timeIntervalSince(lastSent) > 0.15 { lastSent = Date(); onPick(c, false) }
                }
                .onEnded { v in
                    ended = true
                    let c = colorAt(v.location)
                    onPick(c, true)
                    onRipple(c, v.location)
                    model.controlDragging = false
                    Task {
                        try? await Task.sleep(for: .seconds(0.6))
                        drag = nil
                    }
                }
        )
        .dragCancelled(touching, ended: $ended) {
            model.controlDragging = false
            drag = nil
            onCancel()
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Color")
        .accessibilityValue(Swatch.nearest(shown).name)
        .accessibilityAdjustableAction { dir in
            let all = Swatch.allCases
            let i = all.firstIndex(of: Swatch.nearest(shown)) ?? 0
            let next = all[(i + (dir == .increment ? 1 : all.count - 1)) % all.count]
            onPick(next.rgb, true)
        }
        .accessibilityIdentifier("color.wheel")
    }

    private func colorAt(_ p: CGPoint) -> RGB {
        let r = wheel / 2
        let dx = p.x - r, dy = p.y - r
        var h = atan2(dy, dx) / (2 * .pi)
        if h < 0 { h += 1 }
        let s = min(1, hypot(dx, dy) / (r - 16))
        return .hsv(h, s)
    }

    private func swatch(_ s: Swatch) -> some View {
        let selected = shown.distance(to: s.rgb) < 0.08
        return Button {
            HapticCenter.shared.play(.light)
            onPreview(s.rgb)
            onPick(s.rgb, true)
            onRipple(s.rgb, .zero)
        } label: {
            RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Color(rgb: s.rgb))
                .frame(width: 34, height: 34)
                .overlay {
                    if selected {
                        RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(.white, lineWidth: 2).padding(-4)
                    }
                }
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(s.name)
        .accessibilityValue(selected ? "Selected" : "")
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

// MARK: - EffectChips (3.11)

struct EffectChips: View {
    let effects: [String]
    let selected: String?
    var enabled = true
    let onSelect: (String?) -> Void
    @Environment(\.accent) private var accent
    @Namespace private var chip

    var body: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                chipView(nil, title: "Solid")
                ForEach(effects, id: \.self) { e in chipView(e, title: e.capitalized) }
            }
            .padding(.horizontal, DS.Space.margin)
        }
        .scrollIndicators(.hidden)
        .opacity(enabled ? 1 : 0.4)
        .disabled(!enabled)
    }

    private func chipView(_ effect: String?, title: String) -> some View {
        let on = effect?.lowercased() == selected?.lowercased()
        return Button {
            HapticCenter.shared.play(.light)
            withAnimation(Motion.chipSelect) { onSelect(effect) }
        } label: {
            Text(title).ds(.caption, size: 13)
                .foregroundStyle(DS.Colors.textPrimary)
                .padding(.horizontal, 14)
                .frame(height: 36)
                .background {
                    Capsule().fill(DS.Colors.fill2)
                    if on {
                        Capsule().fill(accent.soft)
                            .overlay(Capsule().stroke(accent.color, lineWidth: 1))
                            .matchedGeometryEffect(id: "selected", in: chip)
                    }
                }
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel("\(title) effect")
        .accessibilityValue(on ? "Selected" : "")
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

// MARK: - PowerButton (3.20)

struct PowerButton: View {
    let on: Bool
    let color: Color
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Circle().fill(on ? color.opacity(0.3) : DS.Colors.fill2)
                .frame(width: 72, height: 72)
                .overlay {
                    Image(systemName: "power").font(.system(size: 26, weight: .semibold))
                        .foregroundStyle(on ? color : DS.Colors.textSecondary)
                }
                .animation(Motion.tileTint, value: on)
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel("Power")
        .accessibilityValue(on ? "On" : "Off")
        .accessibilityIdentifier("power")
    }
}

/// Section label in `zone` style, sentence case (3.7).
struct SectionLabel: View {
    let text: String
    var body: some View {
        Text(text).ds(.zone).secondaryText().frame(maxWidth: .infinity, alignment: .leading).accessibilityAddTraits(.isHeader)
    }
}

// MARK: - Drag cancel

extension View {
    /// Runs `cancel` when a drag's `@GestureState` resets without its `onEnded` having run (the system took the
    /// touch). Controls set `ended` in `onEnded`; the check waits one turn so either order of the two works.
    func dragCancelled(_ touching: Bool, ended: Binding<Bool>, cancel: @escaping () -> Void) -> some View {
        onChange(of: touching) { _, now in
            guard !now else { ended.wrappedValue = false; return }
            Task { @MainActor in
                if !ended.wrappedValue { cancel() }
                ended.wrappedValue = false
            }
        }
    }
}
