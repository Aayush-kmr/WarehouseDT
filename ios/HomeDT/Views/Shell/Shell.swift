import SwiftUI

/// The signed-in app: system tab bar with four tabs and the garage accessory, the model full screen
/// behind each tab, and the custom sheet over it (design.md 2.1, 3.24).
struct MainShell: View {
    @Environment(AppModel.self) private var model
    @Environment(\.reduceMotion) private var reduceMotion

    var body: some View {
        TabView(selection: Binding(get: { model.tab }, set: { model.requestTab($0, reduceMotion: reduceMotion) })) {
            ForEach(AppTab.allCases, id: \.self) { tab in
                Tab(tab.title, systemImage: tab.symbol, value: tab) {
                    TabStage(tab: tab)
                }
                .accessibilityIdentifier("tab.\(tab.rawValue)")
            }
        }
        .tabViewBottomAccessory { GarageAccessory() }
        .sheet(isPresented: Binding(get: { model.garage.showRemoteSheet }, set: { model.garage.showRemoteSheet = $0 })) {
            RemoteOpenSheet()
        }
        .tabBarMinimizeBehavior(.never)
        // Shake for party (design.md 9.6): anywhere in the main UI, never on the sign-in screen.
        .onReceive(NotificationCenter.default.publisher(for: .deviceShaken)) { _ in model.bridge.sendShake() }
        .onAppear { UIApplication.shared.applicationSupportsShakeToEdit = false }
    }
}

/// One tab's screen: twin, pins, floating buttons, banner and sheet.
struct TabStage: View {
    let tab: AppTab
    @Environment(Session.self) private var session
    @Environment(AppModel.self) private var model
    @Environment(\.reduceMotion) private var reduceMotion
    @Namespace private var morph
    @State private var topBlock: CGFloat = 116

    private var isCurrent: Bool { model.tab == tab }

    var body: some View {
        GeometryReader { geo in
            let metrics = SheetMetrics(size: geo.size, topBlock: topBlock)
            ZStack(alignment: .topLeading) {
                TwinSlot(bridge: model.bridge, active: isCurrent)
                    .accessibilityHidden(true)
                TwinLoadingCover()
                if isCurrent, LaunchOptions.testMarkers {
                    // UI tests center pinches and twists on this, so both fingers stay on the model above the sheet.
                    // It takes no touches: they still reach the web view.
                    Color.clear
                        .frame(width: geo.size.width, height: max(1, model.sheetTop - DS.Frame.safeTop))
                        .offset(y: DS.Frame.safeTop)
                        .allowsHitTesting(false)
                        .accessibilityElement()
                        .accessibilityLabel("Model band")
                        .accessibilityIdentifier("twin.band")
                }
                if isCurrent {
                    PinsLayer(tab: tab, morph: morph)
                    MoodWaveLayer(size: geo.size)
                }
                if model.detent != .full || model.selection != nil, !model.showSettings {
                    FloatingButtons()
                        .position(x: geo.size.width - DS.Frame.floatingTrailing - 22,
                                  y: DS.Frame.floatingTop + 22 + 52 + (model.banner(session) == nil ? 0 : DS.Frame.bannerHeight + 4))
                        .animation(Motion.bannerIn, value: model.banner(session) == nil)
                        .transition(.opacity)
                }
                if isCurrent, model.showDragHint, model.bridge.isShown, model.selection == nil, model.personSelection == nil,
                   !model.placing, model.detent != .full, !model.showSettings {
                    DragHint()
                        .position(x: geo.size.width / 2, y: model.sheetTop - 36)
                        .transition(.opacity)
                }
                BannerLayer()
                    .frame(width: geo.size.width - 16)
                    .position(x: geo.size.width / 2, y: DS.Frame.bannerTop + DS.Frame.bannerHeight / 2)
                sheet(metrics)
            }
            .animation(Motion.searchReveal, value: model.detent)
        }
        .ignoresSafeArea()
        .background(DS.Colors.canvas)
        .onAppear { if isCurrent { model.bridge.sendTab(tab) } }
    }

    /// One sheet for the tab, a card and Settings. It is the same view (and the same scroll view) whichever it
    /// shows: swapping in a new one while a finger was on the old one's scroll view pulled that scroll view's
    /// recognizers out mid-touch (the touch abort).
    private func sheet(_ metrics: SheetMetrics) -> some View {
        @Bindable var model = model
        let card = model.selection.flatMap { session.info(id: $0) }
        let person = card == nil ? model.personSelection.flatMap { model.people.person($0) } : nil
        let settings = card == nil && person == nil && model.showSettings
        let placing = card == nil && person == nil && !settings && model.placing
        let mode: SheetMode = if let card { .fixed(CardHost.height(for: card)) }
            else if let person { .fixed(PersonCard.height(mine: model.people.isMe(person.id))) }
            else if settings { .fixed(metrics.fullHeight) }
            else if placing { .fixed(metrics.halfHeight) }
            else { .detents }
        let key = card != nil ? "card" : person != nil ? "person" : settings ? "settings" : placing ? "placing" : "tab"
        return SheetOverlay(
            detent: $model.detent,
            mode: mode,
            metrics: metrics,
            contentKey: key,
            scrollRequest: key == "tab" && tab == .climate ? ("air", model.airScrollRequest) : nil,
            onDismiss: {
                withAnimation(Motion.cardDismiss) {
                    if model.selection != nil || model.personSelection != nil { model.closeCard() }
                    else if model.placing { model.stopPlacing() }
                    else { model.closeSettings() }
                }
            },
            onTopBlock: { if key == "tab" { topBlock = $0 } },
            onTopChange: { model.sheetMoved(top: $0, screenHeight: metrics.size.height) },
            onDrag: { model.sheetDragged(top: $0, screenHeight: metrics.size.height, interactive: $1) },
            grabberHidden: model.bridge.dioramaActive
        ) {
            if let card {
                CardHeader(info: card, morph: morph)
            } else if let person {
                PersonCardHeader(person: person)
            } else if placing {
                SheetHeader(title: "Place devices") {
                    Button("Done") { withAnimation(Motion.cardDismiss) { model.stopPlacing() } }
                        .ds(.headline)
                        .foregroundStyle(model.accent.textColor)
                        .frame(minWidth: 44, minHeight: 44)
                        .accessibilityIdentifier("placing.done")
                }
            } else if settings {
                SheetHeader(title: "Settings") {
                    IconButton(symbol: "xmark", label: "Close", size: 36) {
                        withAnimation(Motion.cardDismiss) { model.closeSettings() }
                    }
                    .accessibilityAction(.escape) { model.closeSettings() }
                }
            } else {
                TabSheetTop(tab: tab).tabContentPhase(model.contentPhase, reduceMotion: reduceMotion)
            }
        } content: {
            if let card {
                CardHost(info: card)
                    .transition(.opacity.animation(.easeOut(duration: 0.2).delay(0.1)))
            } else if let person {
                PersonCard(person: person)
            } else if placing {
                PlaceDevicesList()
            } else if settings {
                SettingsView()
            } else {
                TabSheetBody(tab: tab).tabContentPhase(model.contentPhase, reduceMotion: reduceMotion)
            }
        }
    }
}

/// The always visible part of each tab's sheet: header and strip.
struct TabSheetTop: View {
    let tab: AppTab
    @Environment(Session.self) private var session
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(spacing: 2) {
            SheetHeader(title: tab.title) {
                HStack(spacing: 10) {
                    if tab == .devices { HereNowFaces() }
                    ProfileButton(username: session.displayUsername) {
                        withAnimation(Motion.cardOpen) { model.openSettings() }
                    }
                }
                .animation(Motion.crossfade, value: model.people.anyoneHere)
            }
            switch tab {
            case .devices: DevicesStrip()
            case .glow: GlowStrip()
            case .moods: MoodsStrip()
            case .climate: ClimateStrip()
            }
        }
        .padding(.bottom, 4)
    }
}

struct TabSheetBody: View {
    let tab: AppTab
    var body: some View {
        switch tab {
        case .devices: DevicesList()
        case .glow: GlowList()
        case .moods: MoodsList()
        case .climate: ClimateContent()
        }
    }
}

extension View {
    /// Motion 4: old content fades out and up 6 pt, new fades in from 6 pt below. Reduce Motion: fade only.
    func tabContentPhase(_ phase: AppModel.ContentPhase, reduceMotion: Bool) -> some View {
        opacity(phase == .shown ? 1 : 0)
            .offset(y: reduceMotion ? 0 : phase == .leaving ? -6 : phase == .entering ? 6 : 0)
    }
}

/// Native loading state until the twin's first frame: canvas color with a quiet indicator (3, bridge 1.2).
struct TwinLoadingCover: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        ZStack {
            if !model.bridge.isShown {
                DS.Colors.canvas
                    .overlay(alignment: .center) {
                        ProgressView().tint(DS.Colors.textTertiary).controlSize(.regular)
                            .offset(y: -140)
                            .accessibilityLabel("Loading")
                    }
                    .transition(.opacity.animation(Motion.twinFade))
            }
            if LaunchOptions.testMarkers {
                VStack {
                    if let url = model.bridge.loadedURL {
                        Text("Twin ready").accessibilityIdentifier("twin.ready").accessibilityValue(url)
                    }
                    if let reason = model.bridge.shownReason {
                        Text("Twin shown").accessibilityIdentifier("twin.shown").accessibilityValue(reason)
                    }
                    #if DEBUG
                    if !model.bridge.eggsSeen.isEmpty {
                        Text("Twin eggs").accessibilityIdentifier("twin.eggs").accessibilityValue(model.bridge.eggsSeen.joined(separator: ","))
                    }
                    if !model.bridge.debugTargets.isEmpty {
                        Text("Twin targets").accessibilityIdentifier("twin.targets").accessibilityValue(model.bridge.debugTargets)
                    }
                    if model.garage.refused {
                        Text("Garage refused").accessibilityIdentifier("garage.refused").accessibilityValue(model.garage.refusedReason ?? "no_movement")
                    }
                    if let timing = model.garage.lastTiming {
                        Text("Garage timing").accessibilityIdentifier("garage.timing").accessibilityValue(timing.line)
                    }
                    TouchProbeMarker()
                    #endif
                }
                .font(.system(size: 1)).foregroundStyle(.clear).allowsHitTesting(false)
            }
        }
        .animation(Motion.twinFade, value: model.bridge.isShown)
        .allowsHitTesting(!model.bridge.isShown)
    }
}

/// First-use hint over the model: how to get around. Goes away for good once the camera has been moved, or on a tap.
struct DragHint: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Button { withAnimation(Motion.crossfade) { model.dismissDragHint() } } label: {
            Text("Drag to move, pinch to zoom, twist to turn")
                .ds(.footnote)
                .foregroundStyle(DS.Colors.textPrimary)
                .padding(.horizontal, 16)
                .frame(minHeight: 36)
                .dsGlass(.clear, in: Capsule())
        }
        .buttonStyle(.plain)
        .onChange(of: model.bridge.cameraMoved) { _, moved in
            guard moved else { return }
            withAnimation(Motion.crossfade) { model.dismissDragHint() }
        }
        .accessibilityIdentifier("drag.hint")
    }
}

/// Recenter, 2D/3D and Move/Turn, stacked with 8 gap, `glassClear` (2.1).
struct FloatingButtons: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        GlassEffectContainer(spacing: 16) {
            VStack(spacing: 8) {
                // Only while the camera is off the tab's default framing (9.3), fading 0.2 s. Glass in a container
                // ignores opacity, so the button is inserted and removed; its slot stays so 2D/3D doesn't jump.
                ZStack {
                    if model.bridge.cameraMoved {
                        IconButton(symbol: "location.fill", label: "Recenter view", variant: .clear) { model.recenter() }
                            .accessibilityIdentifier("recenter")
                            .transition(.opacity)
                    }
                }
                .frame(width: 44, height: 44)
                .animation(.easeInOut(duration: 0.2), value: model.bridge.cameraMoved)
                IconButton(symbol: model.is2D ? "view.3d" : "view.2d", label: model.is2D ? "Switch to 3D" : "Switch to 2D", variant: .clear) {
                    model.toggle2D()
                }
                .accessibilityHint("Top-down view, same pins.")
                .accessibilityIdentifier("viewMode")
                // Shows what a one-finger drag does now; tap to switch. Tall cards reach this high, so it steps aside.
                ZStack {
                    if model.selection == nil, model.personSelection == nil {
                        IconButton(symbol: model.dragTurns ? "rotate.3d" : "arrow.up.and.down.and.arrow.left.and.right",
                                   label: model.dragTurns ? "One-finger drag turns the view" : "One-finger drag moves the view", variant: .clear) {
                            model.toggleDragMode()
                        }
                        .accessibilityHint(model.dragTurns ? "Switches to moving." : "Switches to turning.")
                        .accessibilityIdentifier("dragMode")
                        .transition(.opacity)
                    }
                }
                .frame(width: 44, height: 44)
            }
        }
    }
}

/// Motion 22: a radial gradient of the mood's colors grows from the card over the whole screen
/// behind the glass at 40%, then fades. Off with Reduce Motion.
struct MoodWaveLayer: View {
    let size: CGSize
    @Environment(AppModel.self) private var model
    @Environment(\.reduceMotion) private var reduceMotion
    @State private var radius: CGFloat = 0
    @State private var opacity: Double = 0

    var body: some View {
        let wave = model.moodWave
        RadialGradient(
            colors: (wave?.mood.waveColors ?? [.clear]) + [.clear],
            center: UnitPoint(x: (wave?.origin.x ?? 0) / max(size.width, 1), y: (wave?.origin.y ?? 0) / max(size.height, 1)),
            startRadius: 0,
            endRadius: max(radius, 1)
        )
        .opacity(opacity)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
        .onChange(of: wave?.tick) {
            guard !reduceMotion else { return }
            radius = 0
            opacity = 0.4
            withAnimation(Motion.moodWave) { radius = size.height * 1.3 }
            withAnimation(Motion.moodWaveFade.delay(0.9)) { opacity = 0 }
        }
    }
}
