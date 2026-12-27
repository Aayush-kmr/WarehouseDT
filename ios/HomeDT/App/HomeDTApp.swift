import SwiftUI

@main
struct HomeDTApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @State private var session: Session
    @State private var model: AppModel

    init() {
        #if DEBUG
        TouchProbe.shared.install()
        #endif
        let session = Session()
        let model = AppModel()
        // Bound here too, not only when the UI appears: a region event can launch the app in the background.
        model.bind(session)
        PushCenter.shared.attach(
            token: { token in Task { await session.pushTokenChanged(token) } },
            action: { action, id in await Self.run(action, actionId: id, session: session, model: model) }
        )
        _session = State(initialValue: session)
        _model = State(initialValue: model)
    }

    /// Close or Keep open from a notification, without opening the app (design.md 10.3).
    private static func run(_ action: GarageNotificationAction, actionId: String, session: Session, model: AppModel) async {
        guard let garage = session.devices.first(where: { $0.kind == "garage_door" }) else { return }
        let entity = session.entityId(for: garage)
        let ok = await session.mobileApp.run(action, actionId: actionId, garageEntity: entity)
        if !ok, session.hub.status == .connected {
            // No webhook yet: the websocket, if it's up.
            if action == .close {
                try? await session.hub.callService("cover", "close_cover", entityId: entity)
            } else {
                try? await session.hub.callService("script", "turn_on", entityId: GarageScripts.keepOpen)
            }
        }
        if action == .keepOpen { model.garage.keptOpen() }
    }

    var body: some Scene {
        WindowGroup {
            AppRoot()
                .environment(session)
                .environment(model)
                .environment(\.accent, model.accent)
                .tint(model.accent.color)
                .preferredColorScheme(.dark)
                .hapticSink()
                .modifier(ReduceMotionSource())
        }
    }
}

/// Sign-in until a session exists (and its hand-off has played), then the tabs.
struct AppRoot: View {
    @Environment(Session.self) private var session
    @Environment(AppModel.self) private var model
    @Environment(\.reduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @State private var showLogin: Bool?

    var body: some View {
        ZStack {
            DS.Colors.canvas.ignoresSafeArea()
            if showLogin ?? !session.isSignedIn {
                LoginScreen { withAnimation(Motion.modelFadeUp) { showLogin = false } }
                    .transition(.opacity)
            } else {
                MainShell()
                    .transition(.opacity)
                    .task { await applyLaunchOptions() }
                    .task(id: session.isSignedIn) { await askPermissions() }
                    .onAppear { model.bridge.sendLaunchCamera() }
            }
        }
        .onAppear {
            showLogin = !session.isSignedIn
            model.bind(session)
            model.bridge.sendPrefs(reduceMotion: reduceMotion)
            PerfProbe.shared.start(bridge: model.bridge)
            #if DEBUG
            model.bridge.watchDebugTargets()
            #endif
        }
        .onChange(of: session.hubGeneration) { model.bind(session) }
        .onChange(of: session.hub.status) { _, s in model.hubStatusChanged(s) }
        .onChange(of: session.isSignedIn) { _, signedIn in
            if !signedIn {
                model.garage.stopMonitoring()
                withAnimation(Motion.crossfade) { showLogin = true }
            }
        }
        .onChange(of: reduceMotion) { _, r in model.bridge.sendPrefs(reduceMotion: r) }
        // Tilt runs only while the app is active (bridge 1.3).
        .onChange(of: scenePhase, initial: true) { _, phase in
            model.bridge.setAppActive(phase == .active)
            // The warm fix runs only in the foreground (10.6).
            model.garage.setActive(phase == .active)
            if phase == .active { session.hub.wake() }
        }
    }

    /// After sign-in (10.3): notifications and Apple push, then Always location for the warehouse region.
    /// Demo mode and UI test runs never ask.
    private func askPermissions() async {
        guard session.isSignedIn, !session.isDemo, !LaunchOptions.uiTest, !LaunchOptions.unitTestHost else { return }
        await PushCenter.shared.requestPermission()
        model.garage.requestLocationPermission()
    }

    /// Debug launch options that open a screen directly, for screenshots.
    private func applyLaunchOptions() async {
        if LaunchOptions.scenario == .moodMovie {
            try? await Task.sleep(for: .milliseconds(300))
            model.runMood(.movie, session: session, origin: CGPoint(x: 201, y: 500))
        }
        #if DEBUG
        if LaunchOptions.openSettings { model.openSettings() }
        if let search = LaunchOptions.search {
            model.detent = .full
            model.searchText = search
            model.searchActive = true
        }
        if let id = LaunchOptions.openDevice {
            try? await Task.sleep(for: .milliseconds(200))
            withAnimation(Motion.cardOpen) { model.select(id) }
        }
        TouchProbe.shared.runStorm(model: model, session: session)
        #endif
        if let egg = LaunchOptions.egg {
            // Once the model is on screen, give the twin the same input the real trigger would.
            while !model.bridge.isShown { try? await Task.sleep(for: .milliseconds(100)) }
            try? await Task.sleep(for: .seconds(LaunchOptions.eggDelay))
            model.runDemoEgg(egg)
        }
    }
}
