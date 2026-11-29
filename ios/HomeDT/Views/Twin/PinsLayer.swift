import SwiftUI

/// Native glass pins over the model, from the twin's `anchors` (design.md 2.3, 3.1, 5.2).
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
        let items = layout()
        GlassEffectContainer(spacing: 16) {
            ZStack(alignment: .topLeading) {
                Color.clear
                ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
                    let waiting = unpopped?.contains(item.id) == true
                    pin(item)
                        .scaleEffect(waiting && !reduceMotion ? 0.3 : 1)
                        .opacity(waiting ? 0 : 1)
                        .animation(popAnimation(index), value: waiting)
                        .position(x: item.x, y: item.y)
                        .accessibilitySortPriority(Double(items.count - index))
                }
            }
        }
        .opacity(model.bridge.isShown ? 1 : 0)
        .animation(Motion.tabEmphasis, value: tab)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Warehouse model")
        // Pop on the first show of the model and whenever the tab's pin set changes (this layer is rebuilt per tab).
        .onAppear { popPending = true; pop(items) }
        .onChange(of: model.bridge.isShown) { pop(items) }
        .onChange(of: items.map(\.id)) { pop(items) }
        .onChange(of: pinSet) { popPending = true; pop(items) }
    }

    /// The devices this tab shows pins for, whether or not they are on screen now.
    private var pinSet: [String] { session.devices.filter { tab.showsPin($0.kind) }.map(\.id) }

    /// Staggered pin pop: 30 ms apart, spring (0.35, 0.6). Reduce Motion: one 0.2 s fade, no stagger.
    private func popAnimation(_ index: Int) -> Animation? {
        guard unpopped == nil else { return nil } // hiding is instant
        return reduceMotion ? .easeInOut(duration: 0.2) : Motion.pinPop.delay(Double(index) * 0.03)
    }

    private func pop(_ items: [PinItem]) {
        guard popPending, model.bridge.isShown, !items.isEmpty else { return }
        popPending = false
        unpopped = Set(items.map(\.id))
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(32))
            unpopped = nil
        }
    }

    @ViewBuilder
    private func pin(_ item: PinItem) -> some View {
        if item.members.count > 1 {
            ClusterPin(count: item.members.count)
                .onTapGesture { model.zoom(into: item.members.map(\.id)) }
                .accessibilityElement()
                .accessibilityLabel("\(item.members.count) devices")
                .accessibilityValue(item.members.map(\.name).joined(separator: ", "))
                .accessibilityHint("Double tap to zoom in.")
                .accessibilityAddTraits(.isButton)
                .accessibilityAction { model.zoom(into: item.members.map(\.id)) }
                .accessibilityIdentifier("pin.cluster")
        } else if let info = item.members.first {
            let selected = model.selection == info.id
            PinView(info: info, selected: selected, reduceMotion: reduceMotion)
                .matchedGeometryEffect(id: selected ? "selected.\(info.id)" : "pin.\(info.id)", in: morph, properties: .frame, isSource: !selected)
                .onTapGesture { open(info.id) }
                .accessibilityElement()
                .accessibilityLabel(info.name)
                .accessibilityValue(info.spokenState)
                .accessibilityHint("Double tap to open.")
                .accessibilityAddTraits(.isButton)
                .accessibilityAction { open(info.id) }
                .accessibilityShowsLargeContentViewer { Label(info.name, systemImage: info.symbol) }
                .accessibilityIdentifier("pin.\(info.id)")
        }
    }

    private func open(_ id: String) {
        withAnimation(reduceMotion ? Motion.reducedCard : Motion.cardOpen) { model.select(id) }
    }

    // MARK: - Layout

    struct PinItem: Identifiable {
        var id: String
        var x: Double
        var y: Double
        var members: [DeviceInfo]
    }

    /// Visible pins for this tab, inside the band between the status bar and the sheet, with pins closer
    /// than 44 pt merged into clusters. The selected pin never clusters. Ordered by zone, then name.
    private func layout() -> [PinItem] {
        let anchors = model.bridge.anchors
        let top = DS.Frame.safeTop + 16
        // Read here, not passed in: it changes every frame of a sheet drag, and only the pins need it.
        let band = top...max(top, model.sheetTop - 34)
        let infos = session.orderedDevices
            .filter { tab.showsPin($0.kind) }
            .sorted { ($0.zone.rawValue == $1.zone.rawValue) ? $0.name < $1.name : Zone.allCases.firstIndex(of: $0.zone)! < Zone.allCases.firstIndex(of: $1.zone)! }
        var items: [PinItem] = []
        for info in infos {
            guard let a = anchors[info.id], a.visible, band.contains(a.y) else { continue }
            if model.selection != info.id,
               let i = items.firstIndex(where: { $0.id != model.selection && hypot($0.x - a.x, $0.y - a.y) < 44 }) {
                items[i].members.append(info)
                let n = Double(items[i].members.count)
                items[i].x += (a.x - items[i].x) / n
                items[i].y += (a.y - items[i].y) / n
                items[i].id = "cluster." + items[i].members.map(\.id).joined(separator: ".")
            } else {
                items.append(PinItem(id: info.id, x: a.x, y: a.y, members: [info]))
            }
        }
        return items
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
