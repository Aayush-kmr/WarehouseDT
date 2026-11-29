import Foundation
import Synchronization

/// The Cloudflare Access service token for a hub behind a Cloudflare tunnel (design.md 10.1 layer 4).
/// Entered once in Settings > Hub (advanced) and kept in the Keychain. Empty means no headers (the dev hub).
struct AccessCredentials: Codable, Equatable, Sendable {
    var clientId = ""
    var clientSecret = ""

    static let empty = AccessCredentials()

    var isEmpty: Bool { clientId.isEmpty || clientSecret.isEmpty }

    /// Adds `CF-Access-Client-Id` and `CF-Access-Client-Secret`, or removes them when the token is empty.
    func apply(to request: inout URLRequest) {
        let set = !isEmpty
        request.setValue(set ? clientId : nil, forHTTPHeaderField: "CF-Access-Client-Id")
        request.setValue(set ? clientSecret : nil, forHTTPHeaderField: "CF-Access-Client-Secret")
    }

    func trimmed() -> AccessCredentials {
        AccessCredentials(clientId: clientId.trimmingCharacters(in: .whitespacesAndNewlines),
                          clientSecret: clientSecret.trimmingCharacters(in: .whitespacesAndNewlines))
    }
}

/// The one place every request to the hub is made: REST, the websocket handshake and mobile_app webhooks.
/// It carries the Access headers when they are set.
final class HubAccess: Sendable {
    static let shared = HubAccess()
    static let keychainKey = "cf.access"

    private let current = Mutex(AccessCredentials.empty)

    var credentials: AccessCredentials { current.withLock { $0 } }

    /// Loads the saved token (at launch).
    func load(from store: SecureStore) {
        let saved = store.get(Self.keychainKey).flatMap { try? JSONDecoder().decode(AccessCredentials.self, from: $0) }
        current.withLock { $0 = saved ?? .empty }
    }

    /// Saves the token, or deletes it when empty.
    func save(_ creds: AccessCredentials, to store: SecureStore) {
        let c = creds.trimmed()
        if c.isEmpty {
            store.delete(Self.keychainKey)
        } else if let data = try? JSONEncoder().encode(c) {
            store.set(data, for: Self.keychainKey)
        }
        current.withLock { $0 = c.isEmpty ? .empty : c }
    }

    /// Sets the token in memory only (tests).
    func use(_ creds: AccessCredentials) { current.withLock { $0 = creds } }

    /// A request to the hub with the Access headers applied.
    func request(_ url: URL, method: String = "GET", timeout: TimeInterval = 15) -> URLRequest {
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.timeoutInterval = timeout
        credentials.apply(to: &req)
        return req
    }
}
