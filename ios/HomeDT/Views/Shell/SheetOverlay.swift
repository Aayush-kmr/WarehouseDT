import SwiftUI

/// Sheet heights for one screen size (design.md 2.2).
struct SheetMetrics {
    var size: CGSize
    /// Measured grabber + header + strip; peek grows to fit it with Dynamic Type.
    var topBlock: CGFloat = 116

    var bottom: CGFloat { size.height - DS.Frame.sheetBottomGap }
    var width: CGFloat { size.width - DS.Frame.sideInset * 2 }
    var peekHeight: CGFloat { max(DS.Frame.peek, topBlock + 4) }
    var halfHeight: CGFloat { (size.height * DS.Frame.halfFraction).rounded() }
    var fullHeight: CGFloat { bottom - DS.Frame.fullTop }

    func height(_ d: SheetDetent) -> CGFloat {
        switch d {
        case .peek: peekHeight
        case .half: max(halfHeight, peekHeight)
        case .full: fullHeight
        }
    }

    func top(_ d: SheetDetent) -> CGFloat { bottom - height(d) }
    func top(height h: CGFloat) -> CGFloat { bottom - min(h, fullHeight) }
}

/// What the sheet is showing, which decides how it can be dragged.
enum SheetMode: Equatable {
    /// Tab content with the peek, half and full detents.
    case detents
    /// A fixed height (device card, Settings): drag down to dismiss.
    case fixed(CGFloat)
}

/// The custom Find My style sheet: floats with 8 pt side insets, all corners `rSheet`, follows the finger
/// 1:1 with a 0.35x rubber band, snaps to the nearest detent from the projected position (motions 1, 2).
struct SheetOverlay<Top: View, Content: View>: View {
    @Binding var detent: SheetDetent
    var mode: SheetMode = .detents
    var metrics: SheetMetrics
    /// What the sheet shows ("tab", "card", "settings"). A change resets the drag and scrolls to the top; the sheet
    /// and its scroll view stay the same views.
    var contentKey = ""
    /// Scroll to this ID inside the content when `tick` changes.
    var scrollRequest: (id: String, tick: Int)?
    var onDismiss: (() -> Void)?
    var onTopBlock: ((CGFloat) -> Void)?
    var onTopChange: ((CGFloat) -> Void)?
    /// The sheet top on every frame of a drag (`true`), then once on release with the snap target (`false`).
    var onDrag: ((CGFloat, Bool) -> Void)?
    /// Hides the grabber hint (the toy diorama egg owns the screen, 9.6).
    var grabberHidden = false
    @ViewBuilder var top: Top
    @ViewBuilder var content: Content

    @Environment(\.reduceMotion) private var reduceMotion
    @State private var dragTop: CGFloat?
    @State private var dragStart: CGFloat?
    @State private var scrollOffset: CGFloat = 0
    @State private var contentDragActive = false
    @State private var detentTick = 0

    private var targetTop: CGFloat {
        switch mode {
        case .detents: metrics.top(detent)
        case .fixed(let h): metrics.top(height: h)
        }
    }

    private var currentTop: CGFloat { dragTop ?? targetTop }
    private static var topAnchor: String { "sheet.top" }
    private var scrollEnabled: Bool { mode != .detents || detent == .full }

    var body: some View {
        let top = currentTop
        let height = metrics.bottom - top
        VStack(spacing: 0) {
            VStack(spacing: 0) {
                Capsule().fill(DS.Colors.textTertiary).frame(width: 36, height: 5).padding(.top, 6).padding(.bottom, 3)
                    .opacity(grabberHidden ? 0 : 1)
                    .animation(.easeInOut(duration: 0.2), value: grabberHidden)
                    .accessibilityHidden(true)
                self.top
            }
            .fixedSize(horizontal: false, vertical: true)
            .background(scrollOffset > 4 ? DS.Colors.fill1 : .clear)
            .animation(.easeInOut(duration: 0.15), value: scrollOffset > 4)
            .contentShape(Rectangle())
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { onTopBlock?($0) }
            .gesture(drag(fromContent: false))

            ScrollViewReader { proxy in
                ScrollView {
                    VStack(spacing: 0) {
                        Color.clear.frame(height: 0).id(Self.topAnchor)
                        content
                            .frame(maxWidth: .infinity, alignment: .top)
                            .padding(.bottom, 24)
                    }
                }
                .scrollDisabled(!scrollEnabled || contentDragActive)
                .scrollBounceBehavior(.basedOnSize)
                .scrollIndicators(.hidden)
                .onScrollGeometryChange(for: CGFloat.self) { $0.contentOffset.y + $0.contentInsets.top } action: { _, y in
                    scrollOffset = y
                }
                .onChange(of: contentKey) {
                    dragTop = nil
                    reset()
                    proxy.scrollTo(Self.topAnchor, anchor: .top)
                }
                .onChange(of: scrollRequest?.tick) {
                    guard let id = scrollRequest?.id else { return }
                    Task {
                        try? await Task.sleep(for: .milliseconds(350))
                        withAnimation(Motion.sheetSnap) { proxy.scrollTo(id, anchor: .top) }
                    }
                }
            }
            .simultaneousGesture(drag(fromContent: true), including: mode == .detents ? .all : .subviews)
        }
        .frame(width: metrics.width, height: max(height, 0), alignment: .top)
        .clipShape(RoundedRectangle(cornerRadius: DS.Radius.sheet, style: .continuous))
        .dsGlass(.sheet, cornerRadius: DS.Radius.sheet)
        .position(x: metrics.size.width / 2, y: top + height / 2)
        .sensoryFeedback(Haptics.light, trigger: detentTick)
        .onChange(of: targetTop, initial: true) { _, t in onTopChange?(t) }
    }

    // MARK: - Drag

    private func drag(fromContent: Bool) -> some Gesture {
        DragGesture(minimumDistance: 6, coordinateSpace: .global)
            .onChanged { v in
                if fromContent {
                    // Content drags move the sheet at peek and half, and at full only from the scroll top, downward.
                    if dragStart == nil {
                        let pullingDown = v.translation.height > 0
                        let allowed: Bool = switch mode {
                        case .detents: detent != .full || (scrollOffset <= 0.5 && pullingDown)
                        case .fixed: false
                        }
                        guard allowed, abs(v.translation.height) > abs(v.translation.width) else { return }
                        contentDragActive = detent == .full
                    }
                }
                if dragStart == nil { dragStart = targetTop - v.translation.height }
                guard let start = dragStart else { return }
                var t = Transaction(animation: reduceMotion ? nil : Motion.sheetDrag)
                t.disablesAnimations = reduceMotion
                let next = rubberBand(start + v.translation.height)
                withTransaction(t) { dragTop = next }
                onDrag?(next, true)
            }
            .onEnded { v in
                guard let current = dragTop else { reset(); return }
                let projected = current + v.velocity.height * 0.2
                let snap = reduceMotion ? Motion.reducedSnap : Motion.sheetSnap
                switch mode {
                case .detents:
                    let next = [SheetDetent.peek, .half, .full].min { abs(metrics.top($0) - projected) < abs(metrics.top($1) - projected) } ?? detent
                    if next != detent { detentTick += 1 }
                    onDrag?(metrics.top(next), false)
                    withAnimation(snap) {
                        detent = next
                        dragTop = nil
                    }
                case .fixed:
                    onDrag?(targetTop, false)
                    if projected > targetTop + 110 {
                        withAnimation(Motion.cardDismiss) {
                            dragTop = nil
                            onDismiss?()
                        }
                    } else {
                        withAnimation(snap) { dragTop = nil }
                    }
                }
                reset()
            }
    }

    private func reset() {
        dragStart = nil
        contentDragActive = false
    }

    /// Past peek (or the card height) and past full the sheet moves at 0.35x.
    private func rubberBand(_ raw: CGFloat) -> CGFloat {
        let minTop = mode == .detents ? metrics.top(.full) : targetTop
        let maxTop = mode == .detents ? metrics.top(.peek) : metrics.bottom - 40
        if raw < minTop { return minTop - (minTop - raw) * 0.35 }
        if raw > maxTop { return maxTop + (raw - maxTop) * 0.35 }
        if case .fixed = mode, raw < targetTop { return targetTop - (targetTop - raw) * 0.35 }
        return raw
    }
}

/// The sheet header row: title (`titleLarge`) at x 20, trailing control 36 x 36 at trailing 16 (2.2).
struct SheetHeader<Trailing: View>: View {
    let title: String
    @ViewBuilder var trailing: Trailing

    var body: some View {
        HStack {
            Text(title).ds(.titleLarge).foregroundStyle(DS.Colors.textPrimary)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("sheet.title")
            Spacer()
            trailing
        }
        .padding(.leading, 20)
        .padding(.trailing, 16)
        .frame(minHeight: 44)
    }
}
