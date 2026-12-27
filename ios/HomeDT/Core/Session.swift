import Foundation
import Observation

/// Signed-in state: tokens, the remembered username, the hub (live HA connection or demo) and the device map.
@MainActor
@Observable
final class Session {
    private(set) var tokens: HATokens?
    private(set) var devices: [Device]
    /// The hub every view reads from: `HAClient` when signed in, `DemoHub` in demo mode.
    private(set) var hub: any HomeHub
    private(set) var isDemo: Bool
    /// The Home Assistant login username exactly as typed at sign-in. Nil until someone signs in.
    private(set) var username: String?
    /// Debug: point the app at the local dev hub (`hub/dev`, http://localhost:8123).
    private(set) var useDevHub: Bool
    /// Changes whenever `hub` is replaced, so views that hold hub listeners rebuild.
    private(set) var hubGeneration = 0

    static let devHubURL = "http://localhost:8123"

    @ObservationIgnored private let client = HAClient()
    /// Counts on and off requests per device, so a newer tap retires the one still waiting (`setPowerAndWait`).
    @ObservationIgnored var powerRequests: [String: Int] = [:]
    /// This phone's own Home Assistant registration (mobile_app): tracker, notify service, webhook.
    @ObservationIgnored let mobileApp: MobileAppRegistrar
    @ObservationIgnored private let store: SecureStore
    @ObservationIgnored private let account: AccountStore
    @ObservationIgnored private let demoAuth: Bool
    @ObservationIgnored private var pendingUsername: String?

    private let tokensKey: String
    private static let devHubKey = "debug.useDevHub"
    private static let demoKey = "debug.demoMode"

    /// `hub` runs the session on that hub as if in demo mode (tests).
    init(store: SecureStore = KeychainStore(), demoAuth: Bool = LaunchOptions.demoAuth, fresh: Bool = LaunchOptions.uiTest,
         hub injected: (any HomeHub)? = nil, transport: HubTransport = URLSessionTransport()) {
        self.store = store
        self.demoAuth = demoAuth
        let prefix = demoAuth ? "demo." : ""
        tokensKey = prefix + "ha.tokens"
        account = AccountStore(store: store, prefix: prefix)
        mobileApp = MobileAppRegistrar(store: store, transport: transport)
        if !fresh, !demoAuth, injected == nil { HubAccess.shared.load(from: store) }
        let devices = Contracts.loadDevices(includeSaved: !fresh)
        self.devices = devices
        useDevHub = !fresh && UserDefaults.standard.bool(forKey: Self.devHubKey)
        var demo = LaunchOptions.demo && !demoAuth
        #if DEBUG
        if !fresh, !demoAuth, UserDefaults.standard.bool(forKey: Self.demoKey) { demo = true }
        if LaunchOptions.resetUser { account.forget() }
        #endif
        if injected != nil { demo = true }
        isDemo = demo
        // A UI test run starts signed out of the live hub, but a demo sign-in keeps its remembered username
        // across launches so the remembered greeting can be shown.
        if !fresh || demoAuth { username = account.username }
        if !fresh, !demoAuth, let data = store.get(tokensKey) {
            tokens = try? JSONDecoder().decode(HATokens.self, from: data)
        }
        hub = injected ?? (demo ? Self.makeDemoHub(devices) : client)
        client.tokensProvider = { [weak self] in
            guard let self else { throw HAClientError.notConnected }
            return try await self.validTokens()
        }
        client.onAuthInvalid = { [weak self] in
            Task { await self?.signOut(keepUsername: true) }
        }
        if isSignedIn { startHub() }
        if tokens != nil, !isDemo, !LaunchOptions.unitTestHost { Task { await registerDevice() } }
    }

    var isSignedIn: Bool { isDemo || tokens != nil }

    /// The username shown in the profile button and Settings. A plain `-demo` run has no sign-in, so it shows "demo".
    var displayUsername: String { username ?? (isDemo ? "demo" : "") }

    /// The greeting for the sign-in screen (design.md 3.23, 6.8).
    var greeting: String { AccountStore.greeting(for: username) }

    /// The hub address shown in Settings and on the connecting step.
    var hubAddress: String {
        if let tokens { return tokens.baseURL.absoluteString }
        return isDemo ? "Demo hub" : ""
    }

    /// Device ID -> entity ID overrides in effect: only against the dev hub (contracts/devices.dev.json, empty now).
    var entityOverrides: [String: String] { useDevHub && !isDemo ? Contracts.devOverrides() : [:] }

    func entityId(for device: Device) -> String { entityOverrides[device.id] ?? device.entityId }

    /// Points sign-in at the dev hub (debug builds). Switching hubs needs a sign-in on that hub,
    /// so a live session on another address goes back to the sign-in screen with the username kept.
    func setUseDevHub(_ on: Bool) {
        guard on != useDevHub else { return }
        useDevHub = on
        UserDefaults.standard.set(on, forKey: Self.devHubKey)
        if on, let tokens, tokens.baseURL.absoluteString.trimmingCharacters(in: ["/"]) != Self.devHubURL {
            Task { await signOut(keepUsername: true) }
        }
    }

    /// Switches between the demo hub and the live client.
    func setDemoMode(_ on: Bool) {
        guard on != isDemo else { return }
        #if DEBUG
        if !LaunchOptions.uiTest, !demoAuth { UserDefaults.standard.set(on, forKey: Self.demoKey) }
        #endif
        hub.stop()
        isDemo = on
        hub = on ? Self.makeDemoHub(devices) : client
        hubGeneration += 1
        if isSignedIn { startHub() }
    }

    private static func makeDemoHub(_ devices: [Device]) -> DemoHub {
        // UI test runs freeze the timeline so screenshots match run to run.
        DemoHub(devices: devices, timeline: !LaunchOptions.uiTest)
    }

    private func startHub() {
        hub.start()
        if let demo = hub as? DemoHub, let scenario = LaunchOptions.scenario { demo.apply(scenario) }
    }

    // MARK: - Auth

    func signIn(baseURL: URL, username: String, password: String) async throws -> LoginResult {
        let result = demoAuth
            ? try await DemoAuth.login(baseURL: baseURL, username: username, password: password)
            : try await HAAuth.login(baseURL: baseURL, username: username, password: password)
        pendingUsername = username
        if case .success(let t) = result { finishSignIn(t) }
        return result
    }

    func submitMFA(baseURL: URL, flowId: String, code: String) async throws -> LoginResult {
        let result = demoAuth
            ? try await DemoAuth.submitMFA(baseURL: baseURL, code: code)
            : try await HAAuth.submitMFA(baseURL: baseURL, flowId: flowId, code: code)
        if case .success(let t) = result { finishSignIn(t) }
        return result
    }

    /// Signs out of the hub and forgets the username. In demo mode this leaves the demo instead.
    /// `keepUsername` is for a session the hub ended, or a hub change: the sign-in screen still greets the user.
    func signOut(keepUsername: Bool = false) async {
        if !keepUsername { forgetUsername() }
        if isDemo { setDemoMode(false); tokens = nil; return }
        await mobileApp.unregister { [client] deviceId in await client.removeMobileAppEntry(deviceId: deviceId) }
        client.stop()
        if let tokens, !keepUsername { await HAAuth.revoke(tokens) }
        store.delete(tokensKey)
        tokens = nil
    }

    func validTokens() async throws -> HATokens {
        guard var t = tokens else { throw HAClientError.authInvalid }
        if t.isExpired {
            do {
                t = try await HAAuth.refresh(t)
            } catch HAAuthError.invalidAuth {
                throw HAClientError.authInvalid
            }
            save(t)
        }
        return t
    }

    // MARK: - Phone registration, push, Access (design.md 10.3, 10.1 layer 4)

    /// Registers this phone with the hub, or brings its registration up to date (push token, relay address).
    func registerDevice() async {
        guard !isDemo, tokens != nil, let t = try? await validTokens() else { return }
        await mobileApp.register(t)
    }

    /// APNs gave a new token (or none): Home Assistant gets it.
    func pushTokenChanged(_ token: String?) async {
        guard !isDemo, tokens != nil else { return }
        await mobileApp.setPushToken(token, tokens: try? await validTokens())
    }

    /// The Cloudflare Access token in effect (Settings > Hub, advanced).
    var access: AccessCredentials { HubAccess.shared.credentials }

    /// Saves the Access token to the Keychain and reconnects with it. Empty removes it.
    func saveAccess(_ creds: AccessCredentials) {
        HubAccess.shared.save(creds, to: store)
        if !isDemo, tokens != nil {
            client.stop()
            client.start()
        }
    }

    func setPushURL(_ url: String) async {
        mobileApp.pushURL = url
        await registerDevice()
    }

    // MARK: - Devices

    func updatePosition(deviceId: String, position: [Double]) {
        guard let i = devices.firstIndex(where: { $0.id == deviceId }) else { return }
        devices[i].position = position
        devices[i].placeholder = false
        Contracts.saveDevices(devices)
    }

    func resetDevicePositions() {
        Contracts.clearSavedDevices()
        devices = Contracts.loadDevices()
    }

    // MARK: - Private

    private func finishSignIn(_ t: HATokens) {
        if let name = pendingUsername {
            username = name
            account.remember(name)
        }
        pendingUsername = nil
        if demoAuth {
            tokens = t
            setDemoMode(true)
            return
        }
        save(t)
        client.stop()
        client.start()
        Task { await registerDevice() }
    }

    private func forgetUsername() {
        account.forget()
        username = nil
    }

    private func save(_ t: HATokens) {
        tokens = t
        guard !demoAuth else { return }
        if let data = try? JSONEncoder().encode(t) { store.set(data, for: tokensKey) }
    }
}
