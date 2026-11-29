import SwiftUI

@main
struct HomeDTApp: App {
    @State private var session = Session()
    @State private var model = AppModel()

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
                    .onAppear { model.bridge.sendLaunchCamera() }
            }
        }
        .onAppear {
            showLogin = !session.isSignedIn
            model.bind(session)
            model.bridge.sendPrefs(reduceMotion: reduceMotion)
            #if DEBUG
            model.bridge.watchDebugTargets()
            #endif
        }
        .onChange(of: session.hubGeneration) { model.bind(session) }
        .onChange(of: session.hub.status) { _, s in model.hubStatusChanged(s) }
        .onChange(of: session.isSignedIn) { _, signedIn in
            if !signedIn { withAnimation(Motion.crossfade) { showLogin = true } }
        }
        .onChange(of: reduceMotion) { _, r in model.bridge.sendPrefs(reduceMotion: r) }
        // Tilt runs only while the app is active (bridge 1.3).
        .onChange(of: scenePhase, initial: true) { _, phase in model.bridge.setAppActive(phase == .active) }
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
        if let egg = LaunchOptions.egg {
            // Once the model is on screen, give the twin the same input the real trigger would.
            while !model.bridge.isShown { try? await Task.sleep(for: .milliseconds(100)) }
            try? await Task.sleep(for: .seconds(LaunchOptions.eggDelay))
            model.runDemoEgg(egg)
        }
        #endif
    }
}
