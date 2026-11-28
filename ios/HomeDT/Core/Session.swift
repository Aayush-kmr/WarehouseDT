import Foundation
import Observation

/// Signed-in state: tokens, the hub (live HA connection or demo) and the device map.
@MainActor
@Observable
final class Session {
    private(set) var tokens: HATokens?
    private(set) var devices: [Device]
    /// The hub every view reads from: `HAClient` when signed in, `DemoHub` in demo mode.
    private(set) var hub: any HomeHub
    private(set) var isDemo: Bool
    /// Dev hub: remap device entity IDs to the demo integration (contracts/devices.dev.json).
    private(set) var useDevEntityMap: Bool
    /// Changes whenever `hub` is replaced, so views that hold hub listeners rebuild.
    private(set) var hubGeneration = 0

    @ObservationIgnored private let client = HAClient()

    private static let tokensKey = "ha.tokens"
    private static let devMapKey = "useDevEntityMap"
    private static let demoKey = "debug.demoMode"

    init() {
        let fresh = LaunchOptions.uiTest
        let devices = Contracts.loadDevices(includeSaved: !fresh)
        self.devices = devices
        useDevEntityMap = !fresh && UserDefaults.standard.bool(forKey: Self.devMapKey)
        var demo = LaunchOptions.demo
        #if DEBUG
        if !fresh, UserDefaults.standard.bool(forKey: Self.demoKey) { demo = true }
        #endif
        isDemo = demo
        if !fresh, let data = Keychain.get(Self.tokensKey) {
            tokens = try? JSONDecoder().decode(HATokens.self, from: data)
        }
        hub = demo ? DemoHub(devices: devices) : client
        client.tokensProvider = { [weak self] in
            guard let self else { throw HAClientError.notConnected }
            return try await self.validTokens()
        }
        client.onAuthInvalid = { [weak self] in
            Task { await self?.signOut() }
        }
        if isSignedIn { hub.start() }
    }

    var isSignedIn: Bool { isDemo || tokens != nil }

    /// Device ID -> entity ID overrides currently in effect. The demo always uses the real entity IDs.
    var entityOverrides: [String: String] { useDevEntityMap && !isDemo ? Contracts.devOverrides() : [:] }

    func entityId(for device: Device) -> String { entityOverrides[device.id] ?? device.entityId }

    func setUseDevEntityMap(_ on: Bool) {
        guard on != useDevEntityMap else { return }
        useDevEntityMap = on
        UserDefaults.standard.set(on, forKey: Self.devMapKey)
        if tokens != nil, !isDemo { client.stop(); client.start() } // reconnect so the twin re-inits with the new map
    }

    /// Switches between the demo hub and the live client.
    func setDemoMode(_ on: Bool) {
        guard on != isDemo else { return }
        #if DEBUG
        if !LaunchOptions.uiTest { UserDefaults.standard.set(on, forKey: Self.demoKey) }
        #endif
        hub.stop()
        isDemo = on
        hub = on ? DemoHub(devices: devices) : client
        hubGeneration += 1
        if isSignedIn { hub.start() }
    }

    // MARK: - Auth

    func signIn(baseURL: URL, username: String, password: String) async throws -> LoginResult {
        let result = try await HAAuth.login(baseURL: baseURL, username: username, password: password)
        if case .success(let t) = result { store(t) }
        return result
    }

    func submitMFA(baseURL: URL, flowId: String, code: String) async throws -> LoginResult {
        let result = try await HAAuth.submitMFA(baseURL: baseURL, flowId: flowId, code: code)
        if case .success(let t) = result { store(t) }
        return result
    }

    /// Signs out of the hub. In demo mode this leaves the demo instead.
    func signOut() async {
        if isDemo { setDemoMode(false); return }
        client.stop()
        if let tokens { await HAAuth.revoke(tokens) }
        Keychain.delete(Self.tokensKey)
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

    private func store(_ t: HATokens) {
        save(t)
        guard !isDemo else { return }
        client.stop()
        client.start()
    }

    private func save(_ t: HATokens) {
        tokens = t
        if let data = try? JSONEncoder().encode(t) { Keychain.set(data, for: Self.tokensKey) }
    }
}
