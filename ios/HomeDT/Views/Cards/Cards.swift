import SwiftUI

/// Card header (2.4): icon tile 44 (the pin morphs into it), name, state, close button.
struct CardHeader: View {
    let info: DeviceInfo
    let morph: Namespace.ID
    @Environment(AppModel.self) private var model

    var body: some View {
        HStack(spacing: 12) {
            IconTile(symbol: info.symbol, color: info.color, on: info.isOn || !info.hasToggle, size: 44, dimmed: !info.isAvailable)
                .matchedGeometryEffect(id: "pin.\(info.id)", in: morph, properties: .frame)
            VStack(alignment: .leading, spacing: 1) {
                Text(info.name).ds(.title).foregroundStyle(DS.Colors.textPrimary).lineLimit(1).minimumScaleFactor(0.8)
                    .accessibilityAddTraits(.isHeader)
                if info.kind != "light_strip" || !info.isAvailable {
                    Text(info.rowState).ds(.subhead).secondaryText().lineLimit(1)
                        .contentTransition(.opacity).animation(Motion.crossfade, value: info.rowState)
                }
            }
            Spacer(minLength: 4)
            if info.kind == "light_strip", info.isAvailable {
                PowerToggle(info: info)
            }
            IconButton(symbol: "xmark", label: "Close", size: 36) {
                withAnimation(Motion.cardDismiss) { model.closeCard() }
            }
            .accessibilityIdentifier("card.close")
        }
        .padding(.leading, DS.Space.margin)
        .padding(.trailing, 16)
        .frame(minHeight: 64)
        .accessibilityAction(.escape) { model.closeCard() }
    }
}

/// The card body for a device (3.7).
struct CardHost: View {
    let info: DeviceInfo

    /// Sheet heights from design.md 2.4.
    static func height(for info: DeviceInfo) -> CGFloat {
        switch info.kind {
        case "light_strip": 520
        case "light": !info.supportsBrightness ? 280 : info.supportsColor ? 560 : info.hasWarmth ? 430 : 330
        case "thermostat": 540
        case "tv", "soundbar": 340
        case "garage_door": 440
        case "camera": 420
        case "temp_sensor", "motion_sensor": 300
        case "game_console": 280
        default: 330
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: DS.Space.s6) {
            if !info.isAvailable {
                Text("This device isn't responding. Check its power and Wi-Fi.")
                    .ds(.body).secondaryText().padding(.horizontal, DS.Space.margin)
            } else {
                switch info.kind {
                case "light_strip": StripCard(info: info)
                case "light": LightCard(info: info)
                case "thermostat": ThermostatCard(info: info)
                case "tv", "soundbar": MediaCard(info: info)
                case "garage_door": GarageCard(info: info)
                case "camera": CameraCard(info: info)
                case "temp_sensor": SensorCard(info: info)
                case "motion_sensor": MotionCard(info: info)
                case "game_console": ConsoleCard(info: info)
                default: EmptyView()
                }
            }
            if info.kind != "garage_door" {
                Text(info.updatedLine).ds(.footnote).foregroundStyle(DS.Colors.textTertiary)
                    .padding(.horizontal, DS.Space.margin)
            }
        }
        .padding(.top, 8)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("card.\(info.id)")
    }
}

/// Runs a call and, if it fails, reports "Couldn't reach {device}. Try again." (6.3) and drops the device's
/// live preview so the model returns to the last real state (9.5).
@MainActor
func attempt(_ info: DeviceInfo, _ errorText: Binding<String?>, model: AppModel? = nil, _ work: @escaping () async throws -> Void) {
    Task {
        do {
            try await work()
            errorText.wrappedValue = nil
        } catch {
            model?.clearPreview(info)
            errorText.wrappedValue = "Couldn't reach \(info.name). Try again."
            HapticCenter.shared.play(.warning)
        }
    }
}

/// The on and off switch in a light's card. It stays where you put it until the light reports back.
struct PowerToggle: View {
    let info: DeviceInfo
    var error: Binding<String?> = .constant(nil)
    @Environment(Session.self) private var session
    @State private var pendingOn: Bool?

    var body: some View {
        Toggle(info.name, isOn: Binding(get: { pendingOn ?? info.isOn }, set: { on in
            HapticCenter.shared.play(on ? .medium : .light)
            pendingOn = on
            attempt(info, error) {
                defer { if pendingOn == on { pendingOn = nil } }
                try await session.setPowerAndWait(info, on: on)
            }
        }))
        .labelsHidden()
        .tint(info.color)
        .accessibilityIdentifier("toggle.\(info.entityId)")
    }
}

struct CardError: View {
    let text: String?
    var body: some View {
        if let text {
            Label(text, systemImage: "exclamationmark.triangle.fill").ds(.footnote).foregroundStyle(DS.Colors.dangerText)
                .padding(.horizontal, DS.Space.margin)
        }
    }
}

// MARK: - LED strip

struct StripCard: View {
    let info: DeviceInfo
    @Environment(Session.self) private var session
    @Environment(AppModel.self) private var model
    @Environment(\.reduceMotion) private var reduceMotion
    @State private var error: String?
    @State private var ripple: (color: RGB, point: CGPoint, tick: Int)?
    @State private var rippleScale: CGFloat = 0
    @State private var rippleOpacity: Double = 0

    var body: some View {
        VStack(alignment: .leading, spacing: DS.Space.s6) {
            VStack(alignment: .leading, spacing: 10) {
                SectionLabel(text: "Color")
                // Usable while the strip is off: picking a color turns it on.
                ColorWheelPicker(color: info.lightColor) { c, _ in
                    attempt(info, $error, model: model) { try await session.setColor(info, c) }
                } onRipple: { c, p in
                    playRipple(c, at: p == .zero ? CGPoint(x: 260, y: 84) : p)
                } onPreview: { c in
                    model.preview(info, PreviewAttributes.color(c))
                } onCancel: {
                    model.clearPreview(info)
                }
            }
            .padding(.horizontal, DS.Space.margin)
            VStack(alignment: .leading, spacing: 10) {
                SectionLabel(text: "Brightness")
                LevelPill(label: "Brightness", value: info.brightnessPct, fill: info.color, fillLuminance: info.lightColor.luminance,
                          display: { $0 == 0 ? "Off" : "\($0)%" },
                          onPreview: { model.preview(info, PreviewAttributes.brightness(pct: $0)) },
                          onCancel: { model.clearPreview(info) }) { pct in
                    attempt(info, $error, model: model) { try await session.setBrightness(info, pct: pct) }
                }
            }
            .padding(.horizontal, DS.Space.margin)
            VStack(alignment: .leading, spacing: 10) {
                SectionLabel(text: "Effect").padding(.horizontal, DS.Space.margin)
                EffectChips(effects: info.effectList, selected: info.effect) { e in
                    attempt(info, $error) { try await session.setEffect(info, e) }
                }
            }
            CardError(text: error)
        }
        .overlay(alignment: .topLeading) {
            // Motion 16: the new color spreads from the touch point at 35%, then fades.
            if let ripple {
                Circle().fill(Color(rgb: ripple.color))
                    .frame(width: 900, height: 900)
                    .scaleEffect(rippleScale)
                    .opacity(rippleOpacity)
                    .position(x: ripple.point.x + DS.Space.margin, y: ripple.point.y + 30)
                    .allowsHitTesting(false)
            }
        }
    }

    private func playRipple(_ c: RGB, at p: CGPoint) {
        guard !reduceMotion else { return }
        ripple = (c, p, (ripple?.tick ?? 0) + 1)
        rippleScale = 0
        rippleOpacity = 0.35
        withAnimation(Motion.ripple) {
            rippleScale = 1
            rippleOpacity = 0
        }
    }
}

// MARK: - Light

/// What a light's card shows follows what the light can do: color, warmth, brightness, or only on and off.
struct LightCard: View {
    let info: DeviceInfo

    var body: some View {
        if info.supportsBrightness { DimmableLightCard(info: info) } else { SwitchedLightCard(info: info) }
    }
}

/// A light behind a smart wall switch (the man cave main light): one big power button, no sliders.
struct SwitchedLightCard: View {
    let info: DeviceInfo
    @Environment(Session.self) private var session
    @State private var error: String?
    @State private var pendingOn: Bool?

    var body: some View {
        let on = pendingOn ?? info.isOn
        VStack(alignment: .leading, spacing: DS.Space.s6) {
            HStack(spacing: 18) {
                PowerButton(on: on, color: info.color) {
                    let next = !on
                    HapticCenter.shared.play(next ? .medium : .light)
                    pendingOn = next
                    attempt(info, $error) {
                        defer { if pendingOn == next { pendingOn = nil } }
                        try await session.setPowerAndWait(info, on: next)
                    }
                }
                VStack(alignment: .leading, spacing: 4) {
                    Text(on ? "On" : "Off").ds(.valueLarge).foregroundStyle(DS.Colors.textPrimary)
                        .contentTransition(.opacity).animation(Motion.crossfade, value: on)
                    Text("On a wall switch: on and off only.").ds(.subhead).secondaryText()
                }
            }
            CardError(text: error)
        }
        .padding(.horizontal, DS.Space.margin)
    }
}

struct DimmableLightCard: View {
    let info: DeviceInfo
    @Environment(Session.self) private var session
    @Environment(AppModel.self) private var model
    @State private var error: String?

    var body: some View {
        let on = info.state == "on"
        VStack(alignment: .leading, spacing: DS.Space.s6) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .firstTextBaseline) {
                    SectionLabel(text: "Brightness")
                    Spacer()
                    PowerToggle(info: info, error: $error)
                }
                // The pill shows the level too, so a color light leaves this out to fit its wheel.
                if !info.supportsColor {
                    Text(on ? "\(info.brightnessPct)%" : "Off").ds(.valueLarge).foregroundStyle(DS.Colors.textPrimary).numberRoll()
                        .animation(Motion.pillSettle, value: info.brightnessPct)
                        .accessibilityHidden(true)
                }
                LevelPill(label: "Brightness", value: info.brightnessPct, fill: brightnessFill, fillLuminance: info.lightColor.luminance,
                          display: { $0 == 0 ? "Off" : "\($0)%" },
                          onPreview: { model.preview(info, PreviewAttributes.brightness(pct: $0)) },
                          onCancel: { model.clearPreview(info) }) { pct in
                    attempt(info, $error, model: model) { try await session.setBrightness(info, pct: pct) }
                }
            }
            if info.supportsColor {
                VStack(alignment: .leading, spacing: 10) {
                    SectionLabel(text: "Color")
                    ColorWheelPicker(color: info.lightColor) { c, _ in
                        attempt(info, $error, model: model) { try await session.setColor(info, c) }
                    } onPreview: { c in
                        model.preview(info, PreviewAttributes.color(c))
                    } onCancel: {
                        model.clearPreview(info)
                    }
                }
            }
            if info.hasWarmth {
                VStack(alignment: .leading, spacing: 10) {
                    SectionLabel(text: "Warmth")
                    ColorTempSlider(kelvin: info.kelvin ?? 3000, range: kelvinRange,
                                    onPreview: { model.preview(info, PreviewAttributes.kelvin($0)) },
                                    onCancel: { model.clearPreview(info) }) { k in
                        attempt(info, $error, model: model) { try await session.setKelvin(info, k) }
                    }
                }
            }
            CardError(text: error)
        }
        .padding(.horizontal, DS.Space.margin)
    }

    /// Lights fill with their color, or `lightWarm` to `lightCool` by temperature (3.8).
    private var brightnessFill: Color { Color(rgb: info.lightColor) }

    private var kelvinRange: ClosedRange<Double> {
        let lo = info.attributes["min_color_temp_kelvin"]?.doubleValue ?? 2700
        let hi = info.attributes["max_color_temp_kelvin"]?.doubleValue ?? 6500
        return max(lo, 2700)...max(min(hi, 6500), max(lo, 2700) + 100)
    }
}

// MARK: - Thermostat

struct ThermostatCard: View {
    let info: DeviceInfo

    var body: some View {
        VStack(spacing: 14) {
            ThermostatDial(info: info)
            ModeSwitch(info: info)
            Text(info.thermostatOff ? "Off" : "Now \(degrees(info.currentTemp)), \(info.heating ? "heating" : "idle")")
                .ds(.subhead).secondaryText()
        }
        .frame(maxWidth: .infinity)
    }
}

// MARK: - TV / Soundbar

struct MediaCard: View {
    let info: DeviceInfo
    @Environment(Session.self) private var session
    @Environment(AppModel.self) private var model
    @State private var error: String?
    @State private var pendingOn: Bool?

    var body: some View {
        let on = pendingOn ?? info.isOn
        VStack(alignment: .leading, spacing: DS.Space.s6) {
            HStack(spacing: 18) {
                PowerButton(on: on, color: info.color) {
                    let next = !on
                    HapticCenter.shared.play(next ? .medium : .light)
                    pendingOn = next
                    attempt(info, $error) {
                        defer { if pendingOn == next { pendingOn = nil } }
                        try await session.setPowerAndWait(info, on: next)
                    }
                }
                VStack(alignment: .leading, spacing: 8) {
                    detail("Input", on ? (info.attributes["source"]?.stringValue ?? "On") : "Off")
                    detail("Now playing", on ? (info.attributes["media_title"]?.stringValue ?? "Nothing playing") : "Nothing playing")
                }
            }
            VStack(alignment: .leading, spacing: 10) {
                SectionLabel(text: "Volume")
                HStack(spacing: 10) {
                    IconButton(symbol: "minus", label: "Volume down") { volume(info.volume - 2) }
                    LevelPill(label: "Volume", value: info.volume, range: 0...100, width: 238, height: 44, symbol: "speaker.wave.2.fill",
                              fill: info.color.opacity(0.55), enabled: on, accessibilityStep: 2,
                              spoken: { "\($0)" }, display: { "\($0)" },
                              onPreview: { model.preview(info, PreviewAttributes.volume($0)) },
                              onCancel: { model.clearPreview(info) }) { volume($0) }
                    IconButton(symbol: "plus", label: "Volume up") { volume(info.volume + 2) }
                }
                .disabled(!on)
                if info.kind == "soundbar" {
                    Chip(title: info.muted ? "Unmute" : "Mute", selected: info.muted, symbol: info.muted ? "speaker.slash.fill" : "speaker.fill") {
                        attempt(info, $error) { try await session.setMuted(info, !info.muted) }
                    }
                    .disabled(!on)
                    .accessibilityLabel(info.muted ? "Unmute" : "Mute")
                }
            }
            CardError(text: error)
        }
        .padding(.horizontal, DS.Space.margin)
    }

    private func detail(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(label).ds(.caption).secondaryText()
            Text(value).ds(.headline).foregroundStyle(DS.Colors.textPrimary).lineLimit(1)
        }
        .accessibilityElement(children: .combine)
    }

    private func volume(_ v: Int) {
        attempt(info, $error, model: model) { try await session.setVolume(info, v) }
    }
}

// MARK: - Garage

struct GarageCard: View {
    let info: DeviceInfo
    @Environment(Session.self) private var session
    @Environment(AppModel.self) private var model

    var body: some View {
        let garage = model.garage
        VStack(alignment: .leading, spacing: DS.Space.s6) {
            HStack(spacing: 20) {
                DoorIllustration(position: info.garagePosition)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Position").ds(.caption).secondaryText()
                    Text("\(info.garagePosition)%").ds(.valueLarge).foregroundStyle(DS.Colors.textPrimary).numberRoll()
                        .animation(Motion.garageProgress, value: info.garagePosition)
                    Text("Last change \(info.lastChanged?.formatted(date: .omitted, time: .shortened) ?? "--")")
                        .ds(.footnote).secondaryText()
                }
                .accessibilityElement(children: .combine)
            }
            Group {
                if info.state == "closed" {
                    closedControl(garage)
                } else {
                    VStack(spacing: 12) {
                        if let end = garage.autoCloseAt, info.state == "open" || info.state == "opening" {
                            HStack(spacing: 14) {
                                CountdownRing(end: end, lineWidth: 4).frame(width: 44, height: 44)
                                CountdownText(end: end).ds(.valueSmall).foregroundStyle(DS.Colors.warn)
                                Spacer()
                            }
                            .accessibilityElement(children: .combine)
                            WideButton(title: "Keep open", symbol: "hand.raised.fill") { Task { await garage.keepOpen(session) } }
                                .accessibilityIdentifier("card.keepopen")
                        }
                        WideButton(title: "Close door", symbol: "door.garage.closed") { Task { await garage.close(session) } }
                            .disabled(info.state == "closing")
                            .opacity(info.state == "closing" ? 0.5 : 1)
                    }
                }
            }
            .animation(Motion.crossfade, value: garage.proximity)
            if garage.refused {
                Label("The hub couldn't confirm you're at the warehouse. Try again closer to the door.", systemImage: "location.slash.fill")
                    .ds(.footnote).foregroundStyle(DS.Colors.warn)
                    .transition(.opacity)
            }
            Label("Opening asks for Face ID. Closing does not.", systemImage: "faceid")
                .ds(.footnote).foregroundStyle(DS.Colors.textTertiary)
        }
        .padding(.horizontal, DS.Space.margin)
    }

    /// The closed door: the slide near the warehouse, the away state and Remote open elsewhere (10.2),
    /// or the permission button.
    @ViewBuilder
    private func closedControl(_ garage: GarageController) -> some View {
        switch garage.checking ? .near : garage.proximity {
        case .away:
            VStack(spacing: 12) {
                Text("Get closer to open").ds(.headline).secondaryText()
                    .frame(maxWidth: .infinity, minHeight: 64)
                    .background(DS.Colors.fill2, in: Capsule())
                    .accessibilityIdentifier("card.away")
                Chip(title: "Remote open", symbol: "antenna.radiowaves.left.and.right") { Task { await garage.remoteOpenTapped() } }
                    .accessibilityIdentifier("card.remote")
            }
            .shake(garage.failures, cornerRadius: 32)
        case .noPermission:
            WideButton(title: "Turn on location to open", symbol: "location.fill") { garage.fixPermission() }
        case .near, .unknown:
            SlideToOpen(width: 346, height: 64, knob: 56, labelStyle: .headline, confirming: garage.confirming, checking: garage.checking,
                        resets: garage.resets,
                        onStart: { garage.slideStarted() },
                        onProgress: { model.garageSlideMoved(progress: $0) },
                        onCancel: { model.garageSlideCancelled() }) {
                Task { await garage.open(session) }
            }
            .shake(garage.failures, cornerRadius: 32)
        }
    }
}

/// 160 x 120: five panels that slide up with the door position.
struct DoorIllustration: View {
    let position: Int

    var body: some View {
        let open = CGFloat(position) / 100
        ZStack(alignment: .top) {
            RoundedRectangle(cornerRadius: 10, style: .continuous).fill(DS.Colors.lightWarm.opacity(0.18 * open + 0.04))
            VStack(spacing: 2) {
                ForEach(0..<5, id: \.self) { _ in
                    RoundedRectangle(cornerRadius: 3, style: .continuous).fill(DS.Colors.garage.opacity(0.35)).frame(height: 21)
                }
            }
            .padding(.horizontal, 6)
            .padding(.top, 6)
            .offset(y: -113 * open)
            .animation(Motion.garageProgress, value: position)
        }
        .frame(width: 160, height: 120)
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(DS.Colors.strokeStrong, lineWidth: 1))
        .accessibilityHidden(true)
    }
}

// MARK: - Camera

struct CameraCard: View {
    let info: DeviceInfo
    @Environment(Session.self) private var session
    @State private var image: UIImage?
    @State private var snapshotAt: Date?
    @State private var fullScreen = false

    var body: some View {
        let live = session.hub.status == .connected && image != nil
        VStack(alignment: .leading, spacing: 12) {
            ZStack {
                RoundedRectangle(cornerRadius: 24, style: .continuous).fill(DS.Colors.fill1)
                if let image {
                    Image(uiImage: image).resizable().scaledToFill()
                } else {
                    Text("Camera offline").ds(.subhead).secondaryText()
                }
            }
            .frame(width: 346, height: 195)
            .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
            .overlay(alignment: .topLeading) {
                HStack(spacing: 6) {
                    if live { Circle().fill(DS.Colors.danger).frame(width: 6, height: 6) }
                    Text(live ? "Live" : "Snapshot \(snapshotAt?.formatted(date: .omitted, time: .shortened) ?? "--")").ds(.caption)
                }
                .foregroundStyle(.white)
                .padding(.horizontal, 10).frame(height: 24)
                .background(.black.opacity(0.45), in: Capsule())
                .padding(12)
            }
            .overlay(alignment: .topTrailing) {
                IconButton(symbol: "arrow.up.left.and.arrow.down.right", label: "Full screen", size: 36) { fullScreen = true }
                    .padding(6)
            }
            .accessibilityElement(children: .contain)
            .accessibilityLabel(live ? "Garage camera, live" : "Garage camera")

            if let motion = session.info(kind: "motion_sensor") {
                HStack(spacing: 12) {
                    IconTile(symbol: motion.symbol, color: motion.color, on: motion.isOn)
                    VStack(alignment: .leading, spacing: 0) {
                        Text("Parking motion").ds(.headline).foregroundStyle(DS.Colors.textPrimary)
                        Text(motion.state == "on" ? "Motion now" : "Last motion \(motion.minutesSinceChange) min ago").ds(.subhead).secondaryText()
                    }
                    Spacer()
                    StateChip(text: motion.state == "on" ? "Motion" : "Clear", color: motion.state == "on" ? DS.Colors.motion : DS.Colors.textSecondary)
                }
                .padding(.horizontal, 14)
                .frame(minHeight: 56)
                .background(DS.Colors.fill1, in: RoundedRectangle(cornerRadius: DS.Radius.cell, style: .continuous))
                .accessibilityElement(children: .combine)
            }
        }
        .padding(.horizontal, DS.Space.margin)
        .task(id: info.entityId) {
            while !Task.isCancelled {
                if let img = await session.hub.snapshot(info.entityId) {
                    image = img
                    snapshotAt = AppClock.now
                }
                try? await Task.sleep(for: .seconds(3))
            }
        }
        .fullScreenCover(isPresented: $fullScreen) {
            ZStack(alignment: .topTrailing) {
                Color.black.ignoresSafeArea()
                if let image { Image(uiImage: image).resizable().scaledToFit().frame(maxWidth: .infinity, maxHeight: .infinity) }
                IconButton(symbol: "xmark", label: "Close") { fullScreen = false }.padding(16)
                    .accessibilityAction(.escape) { fullScreen = false }
            }
        }
    }
}

// MARK: - Sensor and motion

struct SensorCard: View {
    let info: DeviceInfo

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 16) {
                bigValue("Temperature", degrees(info.temperature))
                bigValue("Humidity", info.humidity.map { "\(Int($0.rounded()))%" } ?? "--")
            }
            Sparkline(title: "Last 24 hours", entityId: info.entityId, color: DS.Colors.heat) { "\(Int($0.rounded()))°" }
        }
        .padding(.horizontal, DS.Space.margin)
    }
}

struct MotionCard: View {
    let info: DeviceInfo

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 16) {
                bigValue("Status", info.state == "on" ? "Motion detected" : "Clear", style: .valueMedium,
                         color: info.state == "on" ? DS.Colors.motion : DS.Colors.textPrimary)
                bigValue("Last motion", info.state == "on" ? "Now" : "\(info.minutesSinceChange) min ago", style: .valueMedium)
            }
            Sparkline(title: "Last 24 hours", entityId: info.entityId, color: DS.Colors.motion) { $0 >= 0.5 ? "Motion" : "Clear" }
        }
        .padding(.horizontal, DS.Space.margin)
    }
}

/// The PS5 (design.md 11.6): read-only, On or Off and the game playing.
struct ConsoleCard: View {
    let info: DeviceInfo

    var body: some View {
        HStack(alignment: .top, spacing: 16) {
            bigValue("Status", info.isConsoleOn ? "On" : "Off", style: .valueMedium,
                     color: info.isConsoleOn ? DS.Colors.textPrimary : DS.Colors.textSecondary)
            bigValue("Playing", info.gameTitle ?? (info.isConsoleOn ? "Nothing yet" : "Nothing"), style: .valueMedium,
                     color: info.gameTitle == nil ? DS.Colors.textSecondary : DS.Colors.textPrimary)
        }
        .padding(.horizontal, DS.Space.margin)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("card.console")
    }
}

@MainActor
private func bigValue(_ label: String, _ value: String, style: TypeStyle = .valueLarge, color: Color = DS.Colors.textPrimary) -> some View {
    VStack(alignment: .leading, spacing: 0) {
        Text(label).ds(.caption).secondaryText()
        Text(value).ds(style).foregroundStyle(color).numberRoll().lineLimit(1).minimumScaleFactor(0.6)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .accessibilityElement(children: .combine)
}
