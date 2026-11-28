import Foundation
import Observation

/// Signed-in state: tokens, the live HA connection and the device map.
@MainActor
@Observable
final class Session {
    private(set) var tokens: HATokens?
    let client = HAClient()
    private(set) var devices: [Device]

    /// Dev hub: remap device entity IDs to the demo integration (contracts/devices.dev.json).
    var useDevEntityMap: Bool {
        didSet {
            UserDefaults.standard.set(useDevEntityMap, forKey: Self.devMapKey)
            if tokens != nil { client.stop(); client.start() } // reconnect so the twin re-inits with the new map
        }
    }

    private static let tokensKey = "ha.tokens"
    private static let devMapKey = "useDevEntityMap"

    init() {
        devices = Contracts.loadDevices()
        useDevEntityMap = UserDefaults.standard.bool(forKey: Self.devMapKey)
        if let data = Keychain.get(Self.tokensKey) {
            tokens = try? JSONDecoder().decode(HATokens.self, from: data)
        }
        client.tokensProvider = { [weak self] in
            guard let self else { throw HAClientError.notConnected }
            return try await self.validTokens()
        }
        client.onAuthInvalid = { [weak self] in
            Task { await self?.signOut() }
        }
        if tokens != nil { client.start() }
    }

    var isSignedIn: Bool { tokens != nil }

    /// Device ID -> entity ID overrides currently in effect.
    var entityOverrides: [String: String] { useDevEntityMap ? Contracts.devOverrides() : [:] }

    func entityId(for device: Device) -> String { entityOverrides[device.id] ?? device.entityId }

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

    func signOut() async {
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
        client.stop()
        client.start()
    }

    private func save(_ t: HATokens) {
        tokens = t
        if let data = try? JSONEncoder().encode(t) { Keychain.set(data, for: Self.tokensKey) }
    }
}
