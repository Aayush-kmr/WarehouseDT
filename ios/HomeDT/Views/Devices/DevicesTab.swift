import SwiftUI

// MARK: - StatusStrip (3.2)

/// One status cell: icon and label, then a value. 56 high, `fill1`, `rCell`.
struct StatusCell: View {
    var icon: String?
    let label: String
    let value: String
    var valueColor: Color = DS.Colors.textPrimary
    var valueStyle: TypeStyle = .valueSmall
    var unit: String?
    var spoken: String?
    var action: (() -> Void)?

    var body: some View {
        let cell = VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 4) {
                if let icon { Image(systemName: icon).font(.system(size: 12, weight: .semibold)) }
                Text(label).ds(.caption)
            }
            .secondaryText()
            HStack(alignment: .firstTextBaseline, spacing: 2) {
                Text(value).ds(valueStyle).foregroundStyle(valueColor).numberRoll().lineLimit(1).minimumScaleFactor(0.6)
                if let unit { Text(unit).ds(.caption).secondaryText() }
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, minHeight: 56, alignment: .leading)
        .background(DS.Colors.fill1, in: RoundedRectangle(cornerRadius: DS.Radius.cell, style: .continuous))

        if let action {
            Button(action: action) { cell }
                .buttonStyle(PressStyle())
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(label)
                .accessibilityValue(spoken ?? value)
                .accessibilityHint("Double tap for details.")
                .accessibilityAddTraits(.isButton)
        } else {
            cell
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(label)
                .accessibilityValue(spoken ?? value)
        }
    }
}

/// Three cells in a row, or 2 + 1 from Dynamic Type xxLarge (7.2).
struct StripLayout<A: View, B: View, C: View>: View {
    @ViewBuilder var a: A
    @ViewBuilder var b: B
    @ViewBuilder var c: C
    @Environment(\.dynamicTypeSize) private var dynamicType

    var body: some View {
        Group {
            if dynamicType >= .xxLarge {
                VStack(spacing: 8) {
                    HStack(spacing: 8) { a; b }
                    c
                }
            } else {
                HStack(spacing: 8) { a; b; c }
            }
        }
        .padding(.horizontal, DS.Space.margin)
    }
}

struct DevicesStrip: View {
    @Environment(Session.self) private var session
    @Environment(AppModel.self) private var model

    var body: some View {
        let air = session.info(kind: "air_quality")
        let inside = session.info(kind: "temp_sensor")
        let garage = session.info(kind: "garage_door")
        let moving = garage?.state == "opening" || garage?.state == "closing"
        StripLayout {
            StatusCell(icon: "aqi.medium", label: "Air", value: air?.coLevel.word ?? "--", valueColor: air?.coLevel.color ?? DS.Colors.textPrimary) {
                model.showAir()
            }
        } b: {
            StatusCell(icon: "thermometer.medium", label: "Inside", value: degrees(inside?.temperature),
                       spoken: inside?.temperature.map { "\(Int($0.rounded())) degrees" }) {
                model.requestTab(.climate)
            }
        } c: {
            StatusCell(icon: "door.garage.closed", label: "Garage", value: garage?.garageWord ?? "--",
                       valueColor: moving ? DS.Colors.warn : DS.Colors.textPrimary) {
                if let garage { withAnimation(Motion.cardOpen) { model.select(garage.id) } }
            }
        }
        .accessibilityIdentifier("strip.devices")
    }
}

// MARK: - List

struct DevicesList: View {
    @Environment(Session.self) private var session
    @Environment(AppModel.self) private var model
    @FocusState private var searchFocused: Bool

    var body: some View {
        @Bindable var model = model
        let query = model.searchText.trimmingCharacters(in: .whitespaces)
        let all = session.orderedDevices.filter { d in
            query.isEmpty || d.name.localizedCaseInsensitiveContains(query) || d.zone.title.localizedCaseInsensitiveContains(query)
        }
        VStack(alignment: .leading, spacing: 0) {
            if model.detent == .full {
                SearchField(text: $model.searchText, focused: $searchFocused)
                    .padding(.horizontal, DS.Space.margin)
                    .padding(.top, 8)
                    .transition(.opacity.combined(with: .scale(scale: 1, anchor: .top)).combined(with: .move(edge: .top)))
            }
            if query.isEmpty { HereNowSection() }
            if all.isEmpty {
                Text("No devices match \"\(query)\"")
                    .ds(.subhead).secondaryText()
                    .frame(maxWidth: .infinity)
                    .padding(.top, 32)
            }
            ForEach(Zone.allCases, id: \.self) { zone in
                let rows = all.filter { $0.zone == zone }
                if !rows.isEmpty {
                    ZoneHeader(title: zone.title, trailing: zoneCount(rows))
                    RowGroup(rows: rows)
                }
            }
        }
        .padding(.top, 8)
        .animation(Motion.searchReveal, value: model.detent == .full)
        .onAppear { if model.searchActive { searchFocused = true } }
        .onChange(of: searchFocused) { _, f in model.searchActive = f }
    }

    private func zoneCount(_ rows: [DeviceInfo]) -> String? {
        if session.hub.status != .connected { return "Last known" }
        let toggles = rows.filter(\.hasToggle)
        guard !toggles.isEmpty else { return nil }
        let on = toggles.filter(\.isOn).count
        return on == 0 ? "All off" : "\(on) on"
    }
}

/// `zone` text at x 20, 36 high with 12 top padding; trailing on-count (3.3).
struct ZoneHeader: View {
    let title: String
    var trailing: String?

    var body: some View {
        HStack {
            Text(title).ds(.zone).secondaryText().accessibilityAddTraits(.isHeader)
            Spacer()
            if let trailing { Text(trailing).ds(.caption).secondaryText() }
        }
        .padding(.horizontal, DS.Space.margin + 4)
        .padding(.top, 12)
        .frame(minHeight: 36, alignment: .bottom)
        .padding(.bottom, 6)
    }
}

/// Rows in a `fill1` `rGroup` with 0.5 pt separators inset 64.
struct RowGroup: View {
    let rows: [DeviceInfo]

    var body: some View {
        VStack(spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.element.id) { i, info in
                DeviceRow(info: info)
                if i < rows.count - 1 { Hairline(leading: 64) }
            }
        }
        .background(DS.Colors.fill1, in: RoundedRectangle(cornerRadius: DS.Radius.group, style: .continuous))
        .clipShape(RoundedRectangle(cornerRadius: DS.Radius.group, style: .continuous))
        .padding(.horizontal, DS.Space.margin)
    }
}

/// A device row (3.4): 60 high, icon tile, name and state, trailing control by device.
struct DeviceRow: View {
    let info: DeviceInfo
    @Environment(Session.self) private var session
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var dynamicType
    @State private var failures = 0
    @State private var pendingOn: Bool?
    @State private var slow = false

    var body: some View {
        let stacked = dynamicType.isAccessibilitySize
        Button { withAnimation(Motion.cardOpen) { model.select(info.id) } } label: {
            HStack(spacing: 14) {
                IconTile(symbol: info.symbol, color: info.color, on: info.isOn, dimmed: !info.isAvailable)
                VStack(alignment: .leading, spacing: 1) {
                    Text(info.name).ds(.headline)
                        .foregroundStyle(info.isAvailable ? DS.Colors.textPrimary : DS.Colors.textTertiary)
                    Text(info.rowState).ds(.subhead)
                        .foregroundStyle(info.isAvailable ? DS.Colors.textSecondary : DS.Colors.textTertiary)
                        .lineLimit(dynamicType >= .xxLarge ? 2 : 1)
                        .truncationMode(.tail)
                        .contentTransition(.opacity)
                        .animation(Motion.crossfade, value: info.rowState)
                    if stacked, info.isAvailable, !info.hasToggle { trailing.padding(.top, 4) }
                }
                Spacer(minLength: 8)
                if !stacked, info.isAvailable, !info.hasToggle { trailing }
                if info.isAvailable, info.hasToggle { Color.clear.frame(width: 51) }
            }
            .padding(.horizontal, 14)
            .frame(minHeight: 60)
            .contentShape(Rectangle())
        }
        .buttonStyle(RowPressStyle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(info.name)
        .accessibilityValue(info.spokenState)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { model.select(info.id) }
        .accessibilityActions {
            if info.isAvailable, info.hasToggle {
                Button(info.isOn ? "Turn off" : "Turn on") { set(!info.isOn) }
            }
        }
        .accessibilityIdentifier("row.\(info.id)")
        .overlay(alignment: .trailing) {
            if info.isAvailable, info.hasToggle { toggle.padding(.trailing, 14) }
        }
        .shake(failures, cornerRadius: DS.Radius.group)
    }

    private var toggle: some View {
        ZStack {
            if slow {
                ProgressView().controlSize(.small).frame(width: 51)
            } else {
                Toggle(info.name, isOn: Binding(get: { pendingOn ?? info.isOn }, set: { set($0) }))
                    .labelsHidden()
                    .tint(info.toggleTint ?? model.accent.color)
                    .accessibilityIdentifier("toggle.\(info.entityId)")
            }
        }
        .frame(width: 64, height: 60, alignment: .trailing)
        .contentShape(Rectangle())
    }

    @ViewBuilder
    private var trailing: some View {
        switch info.kind {
        case "garage_door":
            StateChip(text: info.garageWord, color: info.state == "opening" || info.state == "closing" ? DS.Colors.warn : DS.Colors.textSecondary)
        case "thermostat":
            Text(info.thermostatOff ? "Off" : degrees(info.targetTemp)).ds(.valueSmall).foregroundStyle(DS.Colors.textPrimary).numberRoll()
        case "air_quality":
            StateChip(text: info.coLevel.word, color: info.coLevel.color)
        case "temp_sensor":
            Text(degrees(info.temperature)).ds(.valueSmall).foregroundStyle(DS.Colors.textPrimary).numberRoll()
        case "game_console":
            StateChip(text: info.isConsoleOn ? "On" : "Off", color: info.isConsoleOn ? info.color : DS.Colors.textSecondary)
        case "camera":
            CameraThumb(entityId: info.entityId)
        case "motion_sensor":
            StateChip(text: info.state == "on" ? "Motion" : "Clear", color: info.state == "on" ? DS.Colors.motion : DS.Colors.textSecondary)
        default:
            EmptyView()
        }
    }

    /// Optimistic toggle; on failure it springs back, the row shakes and a warning plays (motion 13).
    private func set(_ on: Bool) {
        HapticCenter.shared.play(on ? .medium : .light)
        withAnimation(Motion.toggleKnob) { pendingOn = on }
        let slowTimer = Task {
            try? await Task.sleep(for: .seconds(1))
            if !Task.isCancelled { slow = true }
        }
        Task {
            do {
                try await session.setPowerAndWait(info, on: on)
                if pendingOn == on { withAnimation(Motion.toggleKnob) { pendingOn = nil } }
            } catch {
                if pendingOn == on { withAnimation(Motion.toggleBack) { pendingOn = nil } }
                failures += 1
                HapticCenter.shared.play(.warning)
            }
            slowTimer.cancel()
            slow = false
        }
    }
}

struct RowPressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(configuration.isPressed ? DS.Colors.fill2 : .clear)
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(Motion.press, value: configuration.isPressed)
    }
}

/// 52 x 32 live thumbnail, radius 8.
struct CameraThumb: View {
    let entityId: String
    @Environment(Session.self) private var session
    @State private var image: UIImage?

    var body: some View {
        RoundedRectangle(cornerRadius: 8, style: .continuous)
            .fill(DS.Colors.fill2)
            .frame(width: 52, height: 32)
            .overlay {
                if let image { Image(uiImage: image).resizable().scaledToFill() }
            }
            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
            .task(id: entityId) {
                while !Task.isCancelled {
                    if let img = await session.hub.snapshot(entityId) { image = img }
                    try? await Task.sleep(for: .seconds(LaunchOptions.uiTest ? 3600 : 5))
                }
            }
            .accessibilityHidden(true)
    }
}

/// 40 high, `fill1`, `rCell`; Cancel appears when focused (3.6).
struct SearchField: View {
    @Binding var text: String
    var focused: FocusState<Bool>.Binding
    @Environment(\.accent) private var accent

    var body: some View {
        HStack(spacing: 8) {
            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass").font(.system(size: 15)).foregroundStyle(DS.Colors.textTertiary)
                TextField("", text: $text, prompt: Text("Search devices").foregroundStyle(DS.Colors.textTertiary))
                    .ds(.body)
                    .foregroundStyle(DS.Colors.textPrimary)
                    .focused(focused)
                    .submitLabel(.search)
                    .autocorrectionDisabled()
                    .accessibilityLabel("Search devices")
                    .accessibilityIdentifier("search")
            }
            .padding(.horizontal, 10)
            .frame(minHeight: 40)
            .background(DS.Colors.fill1, in: RoundedRectangle(cornerRadius: DS.Radius.cell, style: .continuous))
            if focused.wrappedValue || !text.isEmpty {
                Button("Cancel") {
                    text = ""
                    focused.wrappedValue = false
                }
                .ds(.body)
                .foregroundStyle(accent.textColor)
                .transition(.move(edge: .trailing).combined(with: .opacity))
            }
        }
        .animation(Motion.searchReveal, value: focused.wrappedValue)
    }
}
