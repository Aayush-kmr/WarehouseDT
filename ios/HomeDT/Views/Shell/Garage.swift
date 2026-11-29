import SwiftUI

/// The garage in the system bottom accessory slot (design.md 3.17, 6.7, 10.4, 10.5).
struct GarageAccessory: View {
    @Environment(Session.self) private var session
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var dynamicType
    @Environment(\.accent) private var accent

    var body: some View {
        if let info = session.info(kind: "garage_door") {
            content(info)
        }
    }

    /// What the closed door's trailing slot shows: decided before any touch from the cached fix (10.6).
    private var closedMode: GarageProximity { model.garage.proximity }

    private func content(_ info: DeviceInfo) -> some View {
        let garage = model.garage
        let large = dynamicType.isAccessibilitySize
        return HStack(spacing: 10) {
            Button { withAnimation(Motion.cardOpen) { model.select(info.id) } } label: {
                HStack(spacing: 10) {
                    Circle().fill(info.isAvailable ? info.color.opacity(0.22) : DS.Colors.fill2)
                        .frame(width: 30, height: 30)
                        .overlay {
                            Image(systemName: info.symbol).font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(info.isAvailable ? info.color : DS.Colors.textTertiary)
                        }
                        .overlay { if let end = garage.autoCloseAt { CountdownRing(end: end, lineWidth: 2.5).frame(width: 34, height: 34) } }
                    VStack(alignment: .leading, spacing: 0) {
                        Text(title(info))
                            .ds(.headline, size: 15)
                            .foregroundStyle(DS.Colors.textPrimary)
                            .contentTransition(.opacity)
                        if !large { subline(info) }
                    }
                    .animation(Motion.crossfade, value: title(info))
                    Spacer(minLength: 4)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHidden(true)

            trailing(info, large: large)
                .animation(Motion.crossfade, value: closedMode)
        }
        .padding(.leading, 9)
        .padding(.trailing, 7)
        .frame(maxHeight: .infinity)
        .overlay(alignment: .bottom) { progressLine(info) }
        .shake(garage.failures, cornerRadius: 24)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Garage door")
        .accessibilityValue(spokenValue(info))
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { model.select(info.id) }
        .accessibilityActions {
            if info.state == "closed" {
                switch closedMode {
                case .near, .unknown: Button("Open") { Task { await garage.open(session) } }
                case .away: Button("Remote open") { Task { await garage.remoteOpenTapped() } }
                case .noPermission: Button("Turn on location to open") { garage.fixPermission() }
                }
            } else if info.state == "open" {
                if garage.autoCloseAt != nil { Button("Keep open") { Task { await garage.keepOpen(session) } } }
                Button("Close") { Task { await garage.close(session) } }
            }
        }
        .accessibilityShowsLargeContentViewer { Label("Garage door, \(info.garageWord)", systemImage: info.symbol) }
        .accessibilityIdentifier("garage.accessory")
        // The accessory slot is a fixed 48 pt; past AX1 the Large Content Viewer shows it bigger (7.2).
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .sensoryFeedback(Haptics.success, trigger: info.state) { old, new in
            (old == "opening" && new == "open") || (old == "closing" && new == "closed")
        }
    }

    /// 10.4: the location states read "Garage door" with the reason underneath.
    private func title(_ info: DeviceInfo) -> String {
        guard info.isAvailable else { return "Garage door" }
        if info.state == "closed", locationLine != nil { return "Garage door" }
        return info.garageWord
    }

    /// The closed door's location line, if it has one.
    private var locationLine: String? {
        let garage = model.garage
        if garage.checking { return "Finding you" }
        if garage.confirming || garage.faceIDFailed { return nil }
        switch closedMode {
        case .away: return "Get closer to open"
        case .noPermission: return "Turn on location to open"
        case .unknown: return "Finding you"
        case .near: return nil
        }
    }

    @ViewBuilder
    private func subline(_ info: DeviceInfo) -> some View {
        let garage = model.garage
        if info.state != "closed", info.isAvailable, let end = garage.autoCloseAt {
            CountdownText(end: end).ds(.caption).foregroundStyle(DS.Colors.warn)
        } else {
            Text(sublineText(info))
                .ds(.caption)
                .foregroundStyle(garage.confirming || (info.state == "closed" && closedMode == .noPermission) ? accent.textColor : DS.Colors.textSecondary)
                .lineLimit(1)
                .minimumScaleFactor(0.85)
                .contentTransition(.opacity)
                .animation(Motion.crossfade, value: sublineText(info))
        }
    }

    private func sublineText(_ info: DeviceInfo) -> String {
        if !info.isAvailable { return "Unavailable" }
        if model.garage.confirming { return "Confirm with Face ID" }
        if info.state == "closed" {
            if let line = locationLine { return line }
            if model.garage.faceIDFailed { return "Face ID didn't match" }
        }
        return "Garage door"
    }

    private func spokenValue(_ info: DeviceInfo) -> String {
        guard info.isAvailable else { return "Unavailable" }
        switch info.state {
        case "opening", "closing": return "\(info.garageWord), \(info.garagePosition) percent"
        case "closed":
            if let line = locationLine { return "Closed. \(line)" }
            return info.garageWord
        case "open":
            if let end = model.garage.autoCloseAt { return "Open. Closes in \(CountdownText.spoken(end))" }
            return info.garageWord
        default: return info.garageWord
        }
    }

    @ViewBuilder
    private func trailing(_ info: DeviceInfo, large: Bool) -> some View {
        let garage = model.garage
        if info.isAvailable {
            switch info.state {
            case "opening", "closing":
                Text("\(info.garagePosition)%")
                    .ds(.valueSmall)
                    .foregroundStyle(DS.Colors.warn)
                    .numberRoll()
                    .animation(Motion.garageProgress, value: info.garagePosition)
                    .padding(.trailing, 8)
            case "open":
                HStack(spacing: 8) {
                    if garage.autoCloseAt != nil {
                        Button { Task { await garage.keepOpen(session) } } label: {
                            Text("Keep open").ds(.headline, size: 15).foregroundStyle(DS.Colors.textPrimary)
                                .lineLimit(1)
                                .frame(width: 96, height: 34)
                                .dsGlass(.tinted(DS.Colors.warn), in: Capsule())
                        }
                        .buttonStyle(PressStyle())
                        .accessibilityIdentifier("garage.keepopen")
                        .transition(.opacity)
                    }
                    Button { Task { await garage.close(session) } } label: {
                        Text("Close").ds(.headline, size: 15).foregroundStyle(DS.Colors.textPrimary)
                            .frame(width: garage.autoCloseAt != nil ? 72 : 84, height: 34)
                            .dsGlass(.tinted(DS.Colors.garage), in: Capsule())
                    }
                    .buttonStyle(PressStyle())
                    .accessibilityIdentifier("garage.close")
                }
                .animation(Motion.crossfade, value: garage.autoCloseAt == nil)
            default:
                closedTrailing(large: large)
            }
        }
    }

    @ViewBuilder
    private func closedTrailing(large: Bool) -> some View {
        let garage = model.garage
        switch closedMode {
        case .away where !garage.checking:
            SmallGlassButton(title: "Remote open", tint: DS.Colors.warn, id: "garage.remote") {
                Task { await garage.remoteOpenTapped() }
            }
            .transition(.opacity)
        case .noPermission where !garage.checking:
            IconButton(symbol: "location.fill", label: "Turn on location to open", size: 36, variant: .tinted()) { garage.fixPermission() }
                .accessibilityIdentifier("garage.permission")
                .padding(.trailing, 2)
                .transition(.opacity)
        default:
            if large {
                Button { Task { await garage.open(session) } } label: {
                    Text("Open").ds(.headline, size: 15).foregroundStyle(DS.Colors.textPrimary)
                        .padding(.horizontal, 16).frame(minHeight: 34)
                        .dsGlass(.tinted(DS.Colors.garage), in: Capsule())
                }
                .buttonStyle(PressStyle())
            } else {
                SlideToOpen(width: 150, height: 36, knob: 32, labelStyle: .caption, confirming: garage.confirming, checking: garage.checking,
                            resets: garage.resets,
                            onStart: { garage.slideStarted() },
                            onProgress: { model.garageSlideMoved(progress: $0) },
                            onCancel: { model.garageSlideCancelled() }) {
                    Task { await garage.open(session) }
                }
                .transition(.opacity)
            }
        }
    }

    @ViewBuilder
    private func progressLine(_ info: DeviceInfo) -> some View {
        if info.state == "opening" || info.state == "closing" {
            GeometryReader { geo in
                Capsule().fill(DS.Colors.warn)
                    .frame(width: max(2, (geo.size.width - 36) * CGFloat(info.garagePosition) / 100), height: 2)
                    .padding(.leading, 18)
                    .animation(Motion.garageProgress, value: info.garagePosition)
            }
            .frame(height: 2)
            .padding(.bottom, 1)
            .transition(.opacity)
        }
    }
}

/// A 34 high glass capsule for the accessory's secondary actions (Remote open, location Settings).
struct SmallGlassButton: View {
    let title: String
    var symbol: String?
    var tint: Color = DS.Colors.garage
    let id: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if let symbol { Image(systemName: symbol).font(.system(size: 13, weight: .semibold)) }
                Text(title).ds(.headline, size: 15).lineLimit(1)
            }
            .foregroundStyle(DS.Colors.textPrimary)
            .padding(.horizontal, 14)
            .frame(height: 34)
            .dsGlass(.tinted(tint), in: Capsule())
        }
        .buttonStyle(PressStyle())
        .accessibilityIdentifier(id)
    }
}

/// The remote open countdown: a `warn` ring that drains over 5:00 (10.5).
struct CountdownRing: View {
    let end: Date
    var lineWidth: CGFloat = 3
    @Environment(\.reduceMotion) private var reduceMotion

    var body: some View {
        TimelineView(.periodic(from: .now, by: reduceMotion ? 1 : 0.25)) { ctx in
            let left = max(0, end.timeIntervalSince(ctx.date))
            ZStack {
                Circle().stroke(DS.Colors.warn.opacity(0.22), lineWidth: lineWidth)
                Circle()
                    .trim(from: 0, to: CGFloat(left / GarageScripts.autoClose))
                    .stroke(DS.Colors.warn, style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))
                    .rotationEffect(.degrees(-90))
                    .animation(reduceMotion ? nil : .linear(duration: 0.25), value: left)
            }
        }
        .accessibilityHidden(true)
        .accessibilityIdentifier("garage.countdown")
    }
}

/// `4:59`, counting down to the auto-close.
struct CountdownText: View {
    let end: Date

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { ctx in
            Text(Self.format(end.timeIntervalSince(ctx.date))).monospacedDigit()
        }
    }

    static func format(_ seconds: TimeInterval) -> String {
        let s = max(0, Int(seconds.rounded(.up)))
        return "\(s / 60):" + String(format: "%02d", s % 60)
    }

    static func spoken(_ end: Date) -> String {
        let s = max(0, Int(end.timeIntervalSinceNow.rounded(.up)))
        return s >= 60 ? "\(s / 60) minutes \(s % 60) seconds" : "\(s) seconds"
    }
}

/// Remote open (10.2): what happens, type OPEN, then Open remotely. Shown after Face ID.
struct RemoteOpenSheet: View {
    @Environment(Session.self) private var session
    @Environment(AppModel.self) private var model
    @Environment(\.accent) private var accent
    @State private var word = ""
    @State private var shakes = 0
    @FocusState private var focused: Bool

    var body: some View {
        let garage = model.garage
        VStack(alignment: .leading, spacing: DS.Space.s4) {
            HStack(spacing: 12) {
                Circle().fill(DS.Colors.warn.opacity(0.22)).frame(width: 44, height: 44)
                    .overlay { Image(systemName: "door.garage.open").font(.system(size: 20, weight: .semibold)).foregroundStyle(DS.Colors.warn) }
                Text("Open from here?").ds(.title).foregroundStyle(DS.Colors.textPrimary).accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("remote.sheet")
                Spacer()
                IconButton(symbol: "xmark", label: "Cancel", size: 36) { garage.showRemoteSheet = false }
            }
            Text("You're not at the warehouse. The door will open, everyone gets a notification, and it closes again in 5 minutes unless someone there keeps it open.")
                .ds(.body).secondaryText()
                .fixedSize(horizontal: false, vertical: true)
            VStack(alignment: .leading, spacing: 4) {
                Text("Type OPEN to confirm").ds(.caption).secondaryText().accessibilityHidden(true)
                TextField("", text: $word, prompt: Text("OPEN").foregroundStyle(DS.Colors.textTertiary))
                    .ds(.headline)
                    .foregroundStyle(DS.Colors.textPrimary)
                    .textInputAutocapitalization(.characters)
                    .autocorrectionDisabled()
                    .submitLabel(.go)
                    .focused($focused)
                    .onSubmit(confirm)
                    .accessibilityLabel("Type OPEN to confirm")
                    .accessibilityIdentifier("remote.field")
            }
            .padding(.horizontal, 14)
            .frame(maxWidth: .infinity, minHeight: 56, alignment: .leading)
            .background(DS.Colors.fill1, in: RoundedRectangle(cornerRadius: DS.Radius.cell, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: DS.Radius.cell, style: .continuous).stroke(focused ? accent.color : .clear, lineWidth: 1)
            }
            .shake(shakes, cornerRadius: DS.Radius.cell)
            PrimaryButton(title: "Open remotely", busy: garage.remoteBusy, enabled: !word.isEmpty, action: confirm)
                .accessibilityIdentifier("remote.open")
            Spacer(minLength: 0)
        }
        .padding(.horizontal, DS.Space.margin)
        .padding(.top, DS.Space.s6)
        .presentationDetents([.medium])
        .presentationDragIndicator(.visible)
        .presentationBackground(DS.Colors.canvasRaised)
        .preferredColorScheme(.dark)
        .onAppear { word = ""; focused = true }
    }

    private func confirm() {
        Task {
            if await !model.garage.confirmRemote(word, session: session) { shakes += 1 }
        }
    }
}

/// Slide to open: drag the knob past 85% of the track (motions 24 to 26; checking spinner 10.5).
struct SlideToOpen: View {
    let width: CGFloat
    let height: CGFloat
    let knob: CGFloat
    var labelStyle: TypeStyle = .caption
    let confirming: Bool
    var checking = false
    let resets: Int
    /// The knob started moving: refresh an old fix while the finger moves (10.6).
    var onStart: () -> Void = {}
    /// Knob progress 0 to 1 while dragging, for the live preview in the model (design.md 9.5).
    var onProgress: (Double) -> Void = { _ in }
    /// Released short of the threshold, or the drag was cancelled: the preview drops back.
    var onCancel: () -> Void = {}
    let onComplete: () -> Void

    @Environment(\.accent) private var accent
    @Environment(\.reduceMotion) private var reduceMotion
    @State private var offset: CGFloat = 0
    @State private var crossed = 0
    @State private var past = false
    @State private var started = false
    @GestureState private var touching = false
    @State private var ended = false

    private var inset: CGFloat { (height - knob) / 2 }
    private var travel: CGFloat { width - knob - inset * 2 }
    private var progress: CGFloat { travel > 0 ? offset / travel : 0 }
    private var busy: Bool { confirming || checking }

    var body: some View {
        ZStack(alignment: .leading) {
            Capsule().fill(confirming ? accent.color.opacity(0.3) : DS.Colors.fill2)
            if confirming {
                HStack(spacing: 6) {
                    Image(systemName: "faceid").font(.system(size: 16, weight: .semibold))
                    Text("Face ID").ds(labelStyle)
                }
                .foregroundStyle(DS.Colors.textPrimary)
                .padding(.leading, inset + 10)
                .transition(.opacity)
            } else if !checking {
                Text("Slide to open")
                    .ds(labelStyle)
                    .secondaryText()
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                    .frame(maxWidth: .infinity)
                    .padding(.leading, knob + inset)
                    .opacity(max(0, 1 - progress * 1.5))
            }
            Circle().fill(.white)
                .frame(width: knob, height: knob)
                .overlay {
                    if checking {
                        ProgressView().controlSize(.small).tint(DS.Colors.canvas)
                            .accessibilityIdentifier("garage.checking")
                    } else {
                        Image(systemName: "chevron.right")
                            .font(.system(size: knob * 0.42, weight: .bold))
                            .foregroundStyle(DS.Colors.canvas)
                    }
                }
                .shadow(color: .black.opacity(0.25), radius: 3, y: 1)
                .offset(x: inset + offset)
                .gesture(drag)
        }
        .frame(width: width, height: height)
        .sensoryFeedback(Haptics.rigid, trigger: crossed)
        .dragCancelled(touching, ended: $ended) {
            // The system took the touch: treat it as a short release.
            guard !busy else { return }
            withAnimation(Motion.garageReturn) { offset = 0 }
            past = false
            started = false
            onCancel()
        }
        .onChange(of: resets) { withAnimation(Motion.garageReturn) { offset = 0 } }
        .onAppear { if busy { offset = travel } }
        .accessibilityElement()
        .accessibilityLabel("Open garage door")
        .accessibilityHint("Double tap to confirm with Face ID.")
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { onComplete() }
        .accessibilityIdentifier("garage.slide")
    }

    private var drag: some Gesture {
        DragGesture(minimumDistance: 0)
            .updating($touching) { _, state, _ in state = true }
            .onChanged { v in
                guard !busy else { return }
                if !started { started = true; onStart() }
                withAnimation(Motion.garageDrag) { offset = min(max(0, v.translation.width), travel) }
                onProgress(Double(progress))
                let isPast = progress >= 0.85
                if isPast != past { past = isPast; if isPast { crossed += 1 } }
            }
            .onEnded { _ in
                ended = true
                started = false
                guard !busy else { return }
                if progress >= 0.85 {
                    withAnimation(reduceMotion ? Motion.reducedFade : Motion.garageSnap) { offset = travel }
                    // The door holds at the full preview lift until Face ID and the hub take over.
                    onProgress(1)
                    onComplete()
                } else {
                    withAnimation(Motion.garageReturn) { offset = 0 }
                    onCancel()
                }
                past = false
            }
    }
}
