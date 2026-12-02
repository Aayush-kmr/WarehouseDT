import SwiftUI

/// Native glass pins over the model, from the twin's `anchors` (design.md 2.3, 3.1, 5.2).
///
/// Every pin of the tab stays mounted with the device's ID, whether it is on screen, under the sheet or folded
/// into a cluster: those are hidden, not removed. Anchors arrive up to 30 times a second, and a view (with its
/// tap gesture) removed while a finger is on it made UIKit abort delivering the touch ("insertObject: object
/// cannot be nil" in `_delayTouchesForEvent`). A cluster is drawn by its first member's slot.
struct PinsLayer: View {
    let tab: AppTab
    let morph: Namespace.ID
    @Environment(Session.self) private var session
    @Environment(AppModel.self) private var model
    @Environment(\.reduceMotion) private var reduceMotion
    /// Pins waiting for their staggered pop (9.7). Nil once every pin has popped.
    @State private var unpopped: Set<String>?
    @State private var popPending = true

    var body: some View {
        let infos = tabInfos
        let placed = layout(infos)
        let shown = infos.map(\.id).filter { placed[$0] != nil }
        GlassEffectContainer(spacing: 16) {
            ZStack(alignment: .topLeading) {
                Color.clear
                ForEach(Array(infos.enumerated()), id: \.element.id) { index, info in
                    slot(info, placed[info.id], index: index, count: infos.count)
                }
            }
        }
        .opacity(model.bridge.isShown ? 1 : 0)
        .animation(Motion.tabEmphasis, value: tab)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Warehouse model")
        // Pop on the first show of the model and whenever the tab's pin set changes (this layer is rebuilt per tab).
        .onAppear { popPending = true; pop(shown) }
        .onChange(of: model.bridge.isShown) { pop(shown) }
        .onChange(of: shown) { pop(shown) }
        .onChange(of: pinSet) { popPending = true; pop(shown) }
    }

    /// The devices this tab shows pins for, whether or not they are on screen now.
    private var pinSet: [String] { session.devices.filter { tab.showsPin($0.kind) }.map(\.id) }

    /// This tab's devices, ordered by zone, then name.
    private var tabInfos: [DeviceInfo] {
        session.orderedDevices
            .filter { tab.showsPin($0.kind) }
            .sorted { ($0.zone.rawValue == $1.zone.rawValue) ? $0.name < $1.name : Zone.allCases.firstIndex(of: $0.zone)! < Zone.allCases.firstIndex(of: $1.zone)! }
    }

    /// Staggered pin pop: 30 ms apart, spring (0.35, 0.6). Reduce Motion: one 0.2 s fade, no stagger.
    private func popAnimation(_ index: Int) -> Animation? {
        guard unpopped == nil else { return nil } // hiding is instant
        return reduceMotion ? .easeInOut(duration: 0.2) : Motion.pinPop.delay(Double(index) * 0.03)
    }

    private func pop(_ shown: [String]) {
        guard popPending, model.bridge.isShown, !shown.isEmpty else { return }
        popPending = false
        unpopped = Set(shown)
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(32))
            unpopped = nil
        }
    }

    /// One device's slot: its pin, the cluster it leads, or nothing (hidden, still mounted). Only position, opacity
    /// and hit testing change as the camera moves; the face (glyph, tap, VoiceOver strings) is skipped unless the
    /// device, its cluster or the selection changes. Building every pin's spoken state on each anchors update was
    /// the pins' main cost on the iPhone (6 to 12% of the main thread while orbiting or dragging the sheet).
    private func slot(_ info: DeviceInfo, _ place: Placement?, index: Int, count: Int) -> some View {
        let waiting = unpopped?.contains(info.id) == true
        let members = place?.members ?? [info]
        return PinFace(info: info, members: members, selected: (model.selection ?? model.placingDevice) == info.id, reduceMotion: reduceMotion, morph: morph) {
            if members.count > 1 { model.zoom(into: members.map(\.id)) } else { open(info.id) }
        }
        .equatable()
        .scaleEffect(waiting && !reduceMotion ? 0.3 : 1)
        .opacity(place == nil || waiting ? 0 : 1)
        .animation(popAnimation(index), value: waiting)
        .position(x: place?.x ?? -100, y: place?.y ?? -100)
        .allowsHitTesting(place != nil)
        .accessibilitySortPriority(Double(count - index))
        .accessibilityHidden(place == nil)
    }

    private func open(_ id: String) {
        // Place devices: a pin picks the device to move.
        if model.placing { model.pickForPlacing(id); return }
        withAnimation(reduceMotion ? Motion.reducedCard : Motion.cardOpen) { model.select(id) }
    }

    // MARK: - Layout

    struct Placement: Equatable {
        var x: Double
        var y: Double
        var members: [DeviceInfo]
        static func == (a: Self, b: Self) -> Bool { a.x == b.x && a.y == b.y && a.members.map(\.id) == b.members.map(\.id) }
    }

    /// Where each shown pin goes, by the ID of the device whose slot draws it: visible pins inside the band between
    /// the status bar and the sheet, with pins closer than 44 pt merged into a cluster drawn by its first member.
    /// The selected pin never clusters. Devices missing from the result are hidden.
    private func layout(_ infos: [DeviceInfo]) -> [String: Placement] {
        PerfProbe.count("pins.layout")
        let top = DS.Frame.safeTop + 16
        // Read here, not passed in: it changes every frame of a sheet drag, and only the pins need it.
        return Self.place(infos, anchors: model.bridge.anchors, band: top...max(top, model.sheetTop - 34), selection: model.selection ?? model.placingDevice)
    }

    static func place(_ infos: [DeviceInfo], anchors: [String: PinAnchor], band: ClosedRange<Double>, selection: String?) -> [String: Placement] {
        var order: [String] = []
        var placed: [String: Placement] = [:]
        for info in infos {
            guard let a = anchors[info.id], a.visible, band.contains(a.y) else { continue }
            if selection != info.id,
               let lead = order.first(where: { $0 != selection && hypot(placed[$0]!.x - a.x, placed[$0]!.y - a.y) < 44 }) {
                var p = placed[lead]!
                p.members.append(info)
                let n = Double(p.members.count)
                p.x += (a.x - p.x) / n
                p.y += (a.y - p.y) / n
                placed[lead] = p
            } else {
                order.append(info.id)
                placed[info.id] = Placement(x: a.x, y: a.y, members: [info])
            }
        }
        return placed
    }
}

/// A pin slot's face: the pin or the cluster it leads, its tap and its VoiceOver strings. Equal while the device's
/// entities, the cluster's members and the selection stay the same, so moving the camera doesn't rebuild it.
private struct PinFace: View, @MainActor Equatable {
    let info: DeviceInfo
    let members: [DeviceInfo]
    let selected: Bool
    let reduceMotion: Bool
    let morph: Namespace.ID
    let onTap: () -> Void

    static func == (a: Self, b: Self) -> Bool {
        let sameDevice: Bool = a.info.device == b.info.device && a.info.entity == b.info.entity
        let sameRelated: Bool = a.info.related == b.info.related && a.info.offline == b.info.offline
        let sameCluster: Bool = a.members.map(\.id) == b.members.map(\.id)
        let sameLook: Bool = a.selected == b.selected && a.reduceMotion == b.reduceMotion && a.morph == b.morph
        return sameDevice && sameRelated && sameCluster && sameLook
    }

    var body: some View {
        let cluster = members.count > 1
        let label: String = cluster ? "\(members.count) devices" : info.name
        let value: String = cluster ? members.map(\.name).joined(separator: ", ") : info.spokenState
        let hint: String = cluster ? "Double tap to zoom in." : "Double tap to open."
        let symbol: String = cluster ? "circle.grid.2x2" : info.symbol
        let identifier: String = cluster ? "pin.cluster" : "pin.\(info.id)"
        return ZStack {
            if cluster {
                ClusterPin(count: members.count)
            } else {
                PinView(info: info, selected: selected, reduceMotion: reduceMotion)
                    .matchedGeometryEffect(id: selected ? "selected.\(info.id)" : "pin.\(info.id)", in: morph, properties: .frame, isSource: !selected)
            }
        }
        .onTapGesture(perform: onTap)
        .accessibilityElement()
        .accessibilityLabel(label)
        .accessibilityValue(value)
        .accessibilityHint(hint)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { onTap() }
        .accessibilityShowsLargeContentViewer { Label(label, systemImage: symbol) }
        .accessibilityIdentifier(identifier)
    }
}

/// One device pin: idle, active (pulse), selected (52 pt, label), alert, unavailable (3.1).
struct PinView: View {
    let info: DeviceInfo
    let selected: Bool
    let reduceMotion: Bool

    enum Look { case idle, active, selected, alert(Color, Double), unavailable }

    var look: Look {
        if !info.isAvailable { return .unavailable }
        if selected { return .selected }
        if info.kind == "air_quality", info.coLevel > .good {
            return info.coLevel == .danger ? .alert(DS.Colors.danger, 0.9) : .alert(DS.Colors.warn, 1.6)
        }
        return info.isOn ? .active : .idle
    }

    var body: some View {
        let size: CGFloat = selected ? 52 : 40
        ZStack {
            // Stem: 14 long below the pin, ending in a 6 pt floor dot (2 pt when selected).
            VStack(spacing: 0) {
                Rectangle().fill(DS.Colors.stroke.opacity(3)).frame(width: selected ? 2 : 1, height: 14)
                Circle().fill(DS.Colors.textPrimary.opacity(0.5)).frame(width: 6, height: 6)
            }
            .offset(y: size / 2 + 10)

            ring(size: size)

            Image(systemName: info.symbol)
                .font(.system(size: selected ? 22 : 17, weight: .semibold))
                .foregroundStyle(symbolColor)
                .frame(width: size, height: size)
                .dsGlass(glass, in: Circle())
                .overlay(alignment: .topTrailing) {
                    if case .unavailable = look {
                        Image(systemName: "exclamationmark")
                            .font(.system(size: 9, weight: .bold))
                            .foregroundStyle(DS.Colors.canvas)
                            .frame(width: 14, height: 14)
                            .background(DS.Colors.warn, in: Circle())
                            .offset(x: 2, y: -2)
                    }
                }

            if selected {
                Text("\(info.name), \(info.rowState)")
                    .ds(.caption)
                    .foregroundStyle(DS.Colors.textPrimary)
                    .lineLimit(1)
                    .padding(.horizontal, 12)
                    .frame(height: 28)
                    .dsGlass(.control, in: Capsule())
                    .fixedSize()
                    .offset(y: size / 2 + 6 + 14)
                    .transition(.scale(scale: 0.8).combined(with: .opacity))
            }
        }
        .frame(width: 56, height: 56) // hit area
        .contentShape(Circle())
        .animation(Motion.pinSelect, value: selected)
    }

    private var glass: GlassVariant {
        switch look {
        case .selected: .tinted(info.color)
        case .alert(let c, _): .alert(c)
        default: .control
        }
    }

    private var symbolColor: Color {
        switch look {
        case .idle, .selected, .alert: DS.Colors.textPrimary.opacity(0.85)
        case .active: info.color
        case .unavailable: DS.Colors.textTertiary
        }
    }

    @ViewBuilder
    private func ring(size: CGFloat) -> some View {
        switch look {
        case .active: PulseRing(color: info.color, size: size, period: 2.4, reduceMotion: reduceMotion)
        case .alert(let c, let period): PulseRing(color: c, size: size, period: period, reduceMotion: reduceMotion)
        default: EmptyView()
        }
    }
}

/// Ring from pin size to 1.8x, 2 pt, opacity 0.6 to 0, looping (motions 10, 11). Reduce Motion: static at 1.4x, 60%.
struct PulseRing: View {
    let color: Color
    let size: CGFloat
    let period: Double
    let reduceMotion: Bool

    var body: some View {
        if reduceMotion || LaunchOptions.uiTest {
            Circle().stroke(color, lineWidth: 2).frame(width: size, height: size).scaleEffect(1.4).opacity(0.6)
        } else {
            Circle().stroke(color, lineWidth: 2).frame(width: size, height: size)
                .phaseAnimator([false, true]) { v, out in
                    v.scaleEffect(out ? 1.8 : 1).opacity(out ? 0 : 0.6)
                } animation: { out in
                    out ? .easeOut(duration: period) : nil
                }
        }
    }
}

struct ClusterPin: View {
    let count: Int
    var body: some View {
        Text("\(count)")
            .ds(.headline)
            .foregroundStyle(DS.Colors.textPrimary)
            .frame(width: 40, height: 40)
            .dsGlass(.control, in: Circle())
            .frame(width: 56, height: 56)
            .contentShape(Circle())
    }
}
