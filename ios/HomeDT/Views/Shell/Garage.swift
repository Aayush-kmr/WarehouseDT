import SwiftUI

/// Opening the garage always asks for Face ID on a live hub; closing never does. Shared by the accessory and the card.
@MainActor
@Observable
final class GarageController {
    private(set) var confirming = false
    private(set) var faceIDFailed = false
    /// Bumps on a failed or cancelled Face ID, to shake (motion 28).
    private(set) var failures = 0
    /// Bumps when the knob should return to the start.
    private(set) var resets = 0
    /// Clears the garage's live preview when opening doesn't go ahead (design.md 9.5).
    @ObservationIgnored weak var bridge: TwinBridge?

    func open(_ session: Session) async {
        guard !confirming, let garage = session.info(kind: "garage_door") else { return }
        confirming = true
        let clearPreview = { [weak self] in self?.bridge?.clearPreview(garage.id) }
        let ok: Bool
        if session.isDemo {
            // Demo mode has no real door: it shows the confirming step, then carries on (Round 1 decision).
            if LaunchOptions.holdFaceID { return }
            try? await Task.sleep(for: .seconds(1))
            ok = true
        } else {
            ok = await Biometrics.confirm("Open the garage door")
        }
        confirming = false
        resets += 1
        guard ok else {
            faceIDFailed = true
            failures += 1
            clearPreview()
            HapticCenter.shared.play(.warning)
            return
        }
        faceIDFailed = false
        HapticCenter.shared.play(.success)
        do {
            try await session.hub.callService("cover", "open_cover", entityId: session.entityId(for: garage.device))
        } catch {
            failures += 1
            clearPreview()
            HapticCenter.shared.play(.warning)
        }
    }

    func close(_ session: Session) async {
        guard let garage = session.info(kind: "garage_door") else { return }
        HapticCenter.shared.play(.medium)
        faceIDFailed = false
        try? await session.hub.callService("cover", "close_cover", entityId: session.entityId(for: garage.device))
    }
}

/// The garage in the system bottom accessory slot (design.md 3.17, 6.7).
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
                    VStack(alignment: .leading, spacing: 0) {
                        Text(info.isAvailable ? info.garageWord : "Garage door")
                            .ds(.headline, size: 15)
                            .foregroundStyle(DS.Colors.textPrimary)
                            .contentTransition(.opacity)
                        if !large {
                            Text(subline(info))
                                .ds(.caption)
                                .foregroundStyle(garage.confirming ? accent.textColor : DS.Colors.textSecondary)
                        }
                    }
                    .animation(Motion.crossfade, value: info.garageWord)
                    Spacer(minLength: 4)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHidden(true)

            trailing(info, large: large)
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
                Button("Open") { Task { await garage.open(session) } }
            } else if info.state == "open" {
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

    private func subline(_ info: DeviceInfo) -> String {
        if !info.isAvailable { return "Unavailable" }
        if model.garage.confirming { return "Confirm with Face ID" }
        if model.garage.faceIDFailed, info.state == "closed" { return "Face ID didn't match" }
        return "Garage door"
    }

    private func spokenValue(_ info: DeviceInfo) -> String {
        guard info.isAvailable else { return "Unavailable" }
        switch info.state {
        case "opening", "closing": return "\(info.garageWord), \(info.garagePosition) percent"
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
                Button { Task { await garage.close(session) } } label: {
                    Text("Close").ds(.headline, size: 15).foregroundStyle(DS.Colors.textPrimary)
                        .frame(width: 84, height: 34)
                        .dsGlass(.tinted(DS.Colors.garage), in: Capsule())
                }
                .buttonStyle(PressStyle())
                .accessibilityIdentifier("garage.close")
            default:
                if large {
                    Button { Task { await garage.open(session) } } label: {
                        Text("Open").ds(.headline, size: 15).foregroundStyle(DS.Colors.textPrimary)
                            .padding(.horizontal, 16).frame(minHeight: 34)
                            .dsGlass(.tinted(DS.Colors.garage), in: Capsule())
                    }
                    .buttonStyle(PressStyle())
                } else {
                    SlideToOpen(width: 150, height: 36, knob: 32, labelStyle: .caption, confirming: garage.confirming, resets: garage.resets,
                                onProgress: { model.garageSlideMoved(progress: $0) },
                                onCancel: { model.garageSlideCancelled() }) {
                        Task { await garage.open(session) }
                    }
                }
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

/// Slide to open: drag the knob past 85% of the track (motions 24 to 26).
struct SlideToOpen: View {
    let width: CGFloat
    let height: CGFloat
    let knob: CGFloat
    var labelStyle: TypeStyle = .caption
    let confirming: Bool
    let resets: Int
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
    @GestureState private var touching = false
    @State private var ended = false

    private var inset: CGFloat { (height - knob) / 2 }
    private var travel: CGFloat { width - knob - inset * 2 }
    private var progress: CGFloat { travel > 0 ? offset / travel : 0 }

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
            } else {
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
                    Image(systemName: "chevron.right")
                        .font(.system(size: knob * 0.42, weight: .bold))
                        .foregroundStyle(DS.Colors.canvas)
                }
                .shadow(color: .black.opacity(0.25), radius: 3, y: 1)
                .offset(x: inset + offset)
                .gesture(drag)
        }
        .frame(width: width, height: height)
        .sensoryFeedback(Haptics.rigid, trigger: crossed)
        .dragCancelled(touching, ended: $ended) {
            // The system took the touch: treat it as a short release.
            guard !confirming else { return }
            withAnimation(Motion.garageReturn) { offset = 0 }
            past = false
            onCancel()
        }
        .onChange(of: resets) { withAnimation(Motion.garageReturn) { offset = 0 } }
        .onAppear { if confirming { offset = travel } }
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
                guard !confirming else { return }
                withAnimation(Motion.garageDrag) { offset = min(max(0, v.translation.width), travel) }
                onProgress(Double(progress))
                let isPast = progress >= 0.85
                if isPast != past { past = isPast; if isPast { crossed += 1 } }
            }
            .onEnded { _ in
                ended = true
                guard !confirming else { return }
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
