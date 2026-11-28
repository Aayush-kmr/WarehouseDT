import Foundation
import Observation

enum HAClientError: LocalizedError {
    case notConnected
    case authInvalid
    case failed(String)

    var errorDescription: String? {
        switch self {
        case .notConnected: return "Not connected to the hub."
        case .authInvalid: return "Your session expired. Sign in again."
        case .failed(let msg): return msg
        }
    }
}

/// Live connection to Home Assistant's websocket API: keeps every entity's state current
/// and sends service calls. https://developers.home-assistant.io/docs/api/websocket
@MainActor
@Observable
final class HAClient {
    enum Status: Equatable {
        case idle, connecting, connected
        case failed(String)
    }

    enum Event {
        case changed(HAEntityState)
        case removed(String)
        case reset([HAEntityState])
    }

    private(set) var status: Status = .idle
    private(set) var states: [String: HAEntityState] = [:]

    /// Supplies a valid (refreshed if needed) token before each connect.
    @ObservationIgnored var tokensProvider: (() async throws -> HATokens)?
    /// Called when the hub rejects the token even after a refresh.
    @ObservationIgnored var onAuthInvalid: (() -> Void)?

    @ObservationIgnored private var task: URLSessionWebSocketTask?
    @ObservationIgnored private var nextID = 1
    @ObservationIgnored private var pending: [Int: CheckedContinuation<JSONValue?, Error>] = [:]
    @ObservationIgnored private var listeners: [UUID: (Event) -> Void] = [:]
    @ObservationIgnored private var shouldRun = false
    @ObservationIgnored private var attempt = 0

    // MARK: - Lifecycle

    func start() {
        guard !shouldRun else { return }
        shouldRun = true
        Task { await connect() }
    }

    func stop() {
        shouldRun = false
        task?.cancel(with: .goingAway, reason: nil)
        task = nil
        failPending(HAClientError.notConnected)
        status = .idle
        states = [:]
    }

    // MARK: - Listening

    @discardableResult
    func addListener(_ fn: @escaping (Event) -> Void) -> UUID {
        let id = UUID()
        listeners[id] = fn
        return id
    }

    func removeListener(_ id: UUID) {
        listeners.removeValue(forKey: id)
    }

    // MARK: - Commands

    func callService(_ domain: String, _ service: String, entityId: String, data: [String: Any] = [:]) async throws {
        _ = try await call([
            "type": "call_service",
            "domain": domain,
            "service": service,
            "service_data": data,
            "target": ["entity_id": entityId],
        ])
    }

    /// Sends one websocket command and waits for its result.
    func call(_ payload: [String: Any]) async throws -> JSONValue? {
        guard let task else { throw HAClientError.notConnected }
        let id = nextID
        nextID += 1
        var msg = payload
        msg["id"] = id
        let text = String(decoding: try JSONSerialization.data(withJSONObject: msg), as: UTF8.self)
        return try await withCheckedThrowingContinuation { cont in
            pending[id] = cont
            task.send(.string(text)) { error in
                guard let error else { return }
                Task { @MainActor [weak self] in
                    self?.pending.removeValue(forKey: id)?.resume(throwing: error)
                }
            }
        }
    }

    // MARK: - Connection

    private func connect() async {
        guard shouldRun, task == nil, let tokensProvider else { return }
        status = .connecting
        do {
            let tokens = try await tokensProvider()
            guard var comps = URLComponents(url: tokens.baseURL.appending(path: "api/websocket"), resolvingAgainstBaseURL: false) else {
                throw HAClientError.failed("Bad hub address.")
            }
            comps.scheme = comps.scheme == "https" ? "wss" : "ws"
            guard let url = comps.url else { throw HAClientError.failed("Bad hub address.") }

            let t = URLSession.shared.webSocketTask(with: url)
            t.maximumMessageSize = 16 * 1024 * 1024 // get_states can be large
            task = t
            t.resume()

            // Handshake: auth_required -> auth -> auth_ok | auth_invalid
            _ = try await receiveMessage(t)
            let auth = try JSONSerialization.data(withJSONObject: ["type": "auth", "access_token": tokens.accessToken])
            try await t.send(.string(String(decoding: auth, as: UTF8.self)))
            let reply = try await receiveMessage(t)
            guard reply.type == "auth_ok" else { throw HAClientError.authInvalid }

            status = .connected
            attempt = 0
            Task { await receiveLoop(t) }

            _ = try await call(["type": "subscribe_events", "event_type": "state_changed"])
            let result = try await call(["type": "get_states"])
            let all = (result?.arrayValue ?? []).compactMap { try? $0.decode(HAEntityState.self) }
            states = Dictionary(all.map { ($0.entityId, $0) }, uniquingKeysWith: { _, b in b })
            emit(.reset(all))
        } catch HAClientError.authInvalid {
            teardown(HAClientError.authInvalid)
            status = .failed("Signed out by the hub.")
            shouldRun = false
            onAuthInvalid?()
        } catch {
            teardown(error)
            status = .failed(error.localizedDescription)
            scheduleReconnect()
        }
    }

    private func receiveLoop(_ t: URLSessionWebSocketTask) async {
        while task === t {
            do {
                handle(try await receiveMessage(t))
            } catch {
                guard task === t else { return }
                teardown(error)
                status = .failed("Connection lost. Reconnecting...")
                scheduleReconnect()
                return
            }
        }
    }

    private func handle(_ msg: HAMessage) {
        switch msg.type {
        case "result":
            guard let id = msg.id, let cont = pending.removeValue(forKey: id) else { return }
            if msg.success == true {
                cont.resume(returning: msg.result)
            } else {
                cont.resume(throwing: HAClientError.failed(msg.error?["message"]?.stringValue ?? "Command failed."))
            }
        case "event":
            guard msg.event?["event_type"]?.stringValue == "state_changed",
                  let data = msg.event?["data"],
                  let entityId = data["entity_id"]?.stringValue else { return }
            if let newState = data["new_state"], newState != .null, let s = try? newState.decode(HAEntityState.self) {
                states[entityId] = s
                emit(.changed(s))
            } else {
                states.removeValue(forKey: entityId)
                emit(.removed(entityId))
            }
        default:
            break
        }
    }

    private func receiveMessage(_ t: URLSessionWebSocketTask) async throws -> HAMessage {
        let raw = try await t.receive()
        let data: Data
        switch raw {
        case .string(let s): data = Data(s.utf8)
        case .data(let d): data = d
        @unknown default: throw HAClientError.failed("Unknown websocket frame.")
        }
        return try JSONDecoder().decode(HAMessage.self, from: data)
    }

    private func emit(_ event: Event) {
        for fn in listeners.values { fn(event) }
    }

    private func teardown(_ error: Error) {
        task?.cancel(with: .goingAway, reason: nil)
        task = nil
        failPending(error)
    }

    private func failPending(_ error: Error) {
        let all = pending
        pending = [:]
        for cont in all.values { cont.resume(throwing: error) }
    }

    private func scheduleReconnect() {
        guard shouldRun else { return }
        attempt += 1
        let delay = min(30.0, pow(2.0, Double(attempt)))
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(delay))
            await self?.connect()
        }
    }
}

private struct HAMessage: Decodable {
    let type: String
    let id: Int?
    let success: Bool?
    let result: JSONValue?
    let event: JSONValue?
    let error: JSONValue?
}
