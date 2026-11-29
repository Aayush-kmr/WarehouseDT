import Foundation
import Security

/// Where the session keeps its tokens and the remembered username.
protocol SecureStore: AnyObject {
    func get(_ key: String) -> Data?
    func set(_ data: Data, for key: String)
    func delete(_ key: String)
}

/// The Keychain, for the app.
final class KeychainStore: SecureStore {
    private let service = "com.aayushkumar.homedt"

    private func base(_ key: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
        ]
    }

    func set(_ data: Data, for key: String) {
        SecItemDelete(base(key) as CFDictionary)
        var add = base(key)
        add[kSecValueData as String] = data
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        SecItemAdd(add as CFDictionary, nil)
    }

    func get(_ key: String) -> Data? {
        var query = base(key)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &out) == errSecSuccess else { return nil }
        return out as? Data
    }

    func delete(_ key: String) {
        SecItemDelete(base(key) as CFDictionary)
    }
}

/// In memory, for unit tests.
final class MemoryStore: SecureStore {
    private var items: [String: Data] = [:]
    func get(_ key: String) -> Data? { items[key] }
    func set(_ data: Data, for key: String) { items[key] = data }
    func delete(_ key: String) { items.removeValue(forKey: key) }
}

/// The Home Assistant login username, kept on the device next to the tokens (it is not a secret)
/// so the sign-in screen can greet the user. It is the username exactly as typed at sign-in,
/// never the account's display name, first name or last name.
struct AccountStore {
    let store: SecureStore
    /// Demo sign-ins use their own keys so they never touch a real session on the same simulator.
    var prefix = ""

    private var key: String { prefix + "ha.username" }

    var username: String? {
        store.get(key).map { String(decoding: $0, as: UTF8.self) }.flatMap { $0.isEmpty ? nil : $0 }
    }

    func remember(_ username: String) { store.set(Data(username.utf8), for: key) }
    func forget() { store.delete(key) }

    /// `Welcome` on first sign-in, `Welcome, {username}` once a username is remembered (design.md 6.8).
    static func greeting(for username: String?) -> String {
        guard let username, !username.isEmpty else { return "Welcome" }
        return "Welcome, \(username)"
    }
}
