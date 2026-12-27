import Foundation
import Observation
import UIKit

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
final class HAClient: HomeHub {
    private(set) var status: HubStatus = .idle
    private(set) var states: [String: HAEntityState] = [:]
    private(set) var latencyMs: Int?
    /// The signed-in Home Assistant user's ID (`auth/current_user`), to match events meant for this user.
    private(set) var userId: String?

    /// Supplies a valid (refreshed if needed) token before each connect.
    @ObservationIgnored var tokensProvider: (() async throws -> HATokens)?
    /// Called when the hub rejects the token even after a refresh.
    @ObservationIgnored var onAuthInvalid: (() -> Void)?

    @ObservationIgnored private var task: URLSessionWebSocketTask?
    @ObservationIgnored private var nextID = 1
    @ObservationIgnored private var pending: [Int: CheckedContinuation<JSONValue?, Error>] = [:]
    @ObservationIgnored private var listeners: [UUID: (HubEvent) -> Void] = [:]
    @ObservationIgnored private var shouldRun = false
    @ObservationIgnored private var attempt = 0
    @ObservationIgnored private var reconnectTask: Task<Void, Never>?
    @ObservationIgnored private var pingTask: Task<Void, Never>?

    // MARK: - Lifecycle

    func start() {
        guard !shouldRun else { return }
        shouldRun = true
        Task { await connect() }
    }

    func stop() {
        shouldRun = false
        reconnectTask?.cancel()
        pingTask?.cancel()
        task?.cancel(with: .goingAway, reason: nil)
        task = nil
        failPending(HAClientError.notConnected)
        status = .idle
        states = [:]
    }

    func retry() {
        // A connect already on its way must not be cancelled by asking again.
        guard shouldRun, task == nil, status != .connecting else { return }
        reconnectTask?.cancel()
        attempt = 0
        Task { await connect() }
    }

    /// The app came to the foreground: iOS may have dropped the connection without telling it. Reconnect at once
    /// if it's gone, or check it with a short ping.
    func wake() {
        guard shouldRun else { return }
        guard let t = task else { return retry() }
        guard status == .connected else { return }
        Task { if await !check(t, timeout: 3) { retry() } }
    }

    /// Pings; a connection that doesn't answer is dropped and reopened.
    private func check(_ t: URLSessionWebSocketTask, timeout: Double) async -> Bool {
        do {
            _ = try await call(["type": "ping"], timeout: timeout)
            return true
        } catch {
            guard task === t else { return false }
            teardown(error)
            status = .failed("Connection lost. Reconnecting...")
            retry()
            return false
        }
    }

    // MARK: - Listening

    @discardableResult
    func addListener(_ fn: @escaping (HubEvent) -> Void) -> UUID {
        let id = UUID()
        listeners[id] = fn
        return id
    }

    func removeListener(_ id: UUID) {
        listeners.removeValue(forKey: id)
    }

    // MARK: - Commands

    func callService(_ domain: String, _ service: String, entityId: String, data: [String: JSONValue]) async throws {
        _ = try await call([
            "type": "call_service",
            "domain": .string(domain),
            "service": .string(service),
            "service_data": .object(data),
            "target": ["entity_id": .string(entityId)],
        ])
    }

    /// Sends one websocket command and waits for its result, at most `timeout` seconds. Without the limit a
    /// connection that died quietly (Wi-Fi change, app in the background) left every control waiting forever.
    func call(_ payload: [String: JSONValue], timeout: Double = 20) async throws -> JSONValue? {
        guard let task else { throw HAClientError.notConnected }
        let id = nextID
        nextID += 1
        var msg = payload
        msg["id"] = JSONValue(id)
        let text = String(decoding: try JSONEncoder().encode(msg), as: UTF8.self)
        let timer = Task { [weak self] in
            try? await Task.sleep(for: .seconds(timeout))
            guard !Task.isCancelled else { return }
            self?.pending.removeValue(forKey: id)?.resume(throwing: HAClientError.failed("The hub didn't answer."))
        }
        defer { timer.cancel() }
        return try await withCheckedThrowingContinuation { cont in
            pending[id] = cont
            task.send(.string(text)) { [weak self] error in
                guard let error else { return }
                Task { @MainActor [weak self] in
                    self?.pending.removeValue(forKey: id)?.resume(throwing: error)
                }
            }
        }
    }

    /// Hub events the app listens for besides state changes (Round 4 interface table).
    static let subscribedEvents = ["homedt_garage_refused"]

    /// The websocket handshake request, with the Access headers when set.
    nonisolated static func websocketRequest(_ url: URL, access: HubAccess = .shared) -> URLRequest {
        access.request(url, timeout: 30)
    }

    // MARK: - Connection

    private func connect() async {
        guard shouldRun, task == nil, status != .connecting, let tokensProvider else { return }
        status = .connecting
        do {
            let tokens = try await tokensProvider()
            // Stopped, or started again, while the token was refreshed: that run owns the connection now.
            guard shouldRun, task == nil, status == .connecting else { return }
            guard var comps = URLComponents(url: tokens.baseURL.appending(path: "api/websocket"), resolvingAgainstBaseURL: false) else {
                throw HAClientError.failed("Bad hub address.")
            }
            comps.scheme = comps.scheme == "https" ? "wss" : "ws"
            guard let url = comps.url else { throw HAClientError.failed("Bad hub address.") }

            let t = URLSession.shared.webSocketTask(with: Self.websocketRequest(url))
            t.maximumMessageSize = 16 * 1024 * 1024 // get_states can be large
            task = t
            t.resume()

            // Handshake: auth_required -> auth -> auth_ok | auth_invalid
            _ = try await receiveMessage(t)
            let auth = try JSONEncoder().encode(["type": "auth", "access_token": tokens.accessToken])
            try await t.send(.string(String(decoding: auth, as: UTF8.self)))
            let reply = try await receiveMessage(t)
            guard reply.type == "auth_ok" else { throw HAClientError.authInvalid }

            status = .connected
            attempt = 0
            Task { await receiveLoop(t) }
            startPinging(t)

            _ = try await call(["type": "subscribe_events", "event_type": "state_changed"])
            for type in Self.subscribedEvents {
                _ = try await call(["type": "subscribe_events", "event_type": .string(type)])
            }
            userId = try await call(["type": "auth/current_user"])?["id"]?.stringValue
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
        case "result", "pong":
            guard let id = msg.id, let cont = pending.removeValue(forKey: id) else { return }
            if msg.type == "pong" || msg.success == true {
                cont.resume(returning: msg.result)
            } else {
                cont.resume(throwing: HAClientError.failed(msg.error?["message"]?.stringValue ?? "Command failed."))
            }
        case "event":
            if let type = msg.event?["event_type"]?.stringValue, Self.subscribedEvents.contains(type) {
                emit(.fired(type, msg.event?["data"] ?? .null))
                return
            }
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

    private func emit(_ event: HubEvent) {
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

    /// Pings every 10 s, for the latency shown in Settings and to notice a dead connection.
    private func startPinging(_ t: URLSessionWebSocketTask) {
        pingTask?.cancel()
        pingTask = Task { [weak self] in
            while !Task.isCancelled {
                guard let self, self.task === t else { return }
                let start = Date()
                guard await self.check(t, timeout: 8) else { return }
                self.latencyMs = max(1, Int(Date().timeIntervalSince(start) * 1000))
                try? await Task.sleep(for: .seconds(10))
            }
        }
    }

    private func scheduleReconnect() {
        guard shouldRun else { return }
        attempt += 1
        let delay = min(10.0, pow(2.0, Double(attempt)))
        reconnectTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(delay))
            guard !Task.isCancelled else { return }
            await self?.connect()
        }
    }
}

// MARK: - REST

extension HAClient {
    private func authorized(_ path: String, query: [URLQueryItem] = []) async throws -> URLRequest {
        guard let tokensProvider else { throw HAClientError.notConnected }
        let t = try await tokensProvider()
        var comps = URLComponents(url: t.baseURL.appending(path: path), resolvingAgainstBaseURL: false)
        if !query.isEmpty { comps?.queryItems = query }
        guard let url = comps?.url else { throw HAClientError.failed("Bad hub address.") }
        var req = HubAccess.shared.request(url)
        req.setValue("Bearer \(t.accessToken)", forHTTPHeaderField: "Authorization")
        return req
    }

    /// GET /api/history/period/<start>: numeric states of one entity, oldest first.
    func history(_ entityId: String, hours: Int) async throws -> [HistoryPoint] {
        let start = Date().addingTimeInterval(-Double(hours) * 3600)
        let req = try await authorized("api/history/period/\(start.ISO8601Format())", query: [
            URLQueryItem(name: "filter_entity_id", value: entityId),
            URLQueryItem(name: "minimal_response", value: nil),
            URLQueryItem(name: "no_attributes", value: nil),
        ])
        let (data, response) = try await URLSession.shared.data(for: req)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw HAClientError.failed("History unavailable.") }
        let series = try JSONDecoder().decode([[HistoryRow]].self, from: data).first ?? []
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let plain = ISO8601DateFormatter()
        return series.compactMap { row in
            let v = Double(row.state) ?? (row.state == "on" ? 1 : row.state == "off" ? 0 : nil)
            guard let v, let s = row.lastChanged,
                  let d = iso.date(from: s) ?? plain.date(from: s) else { return nil }
            return HistoryPoint(date: d, value: v)
        }
    }

    /// Sign out: removes this phone's mobile_app entry from the hub. Needs an admin account; returns false otherwise.
    func removeMobileAppEntry(deviceId: String) async -> Bool {
        guard let devices = try? await call(["type": "config/device_registry/list"])?.arrayValue else { return false }
        let entry = devices.first { d in
            (d["identifiers"]?.arrayValue ?? []).contains { $0.arrayValue?.compactMap(\.stringValue) == ["mobile_app", deviceId] }
        }?["config_entries"]?.arrayValue?.first?.stringValue
        guard let entry, var req = try? await authorized("api/config/config_entries/entry/\(entry)") else { return false }
        req.httpMethod = "DELETE"
        guard let (_, response) = try? await URLSession.shared.data(for: req) else { return false }
        return (response as? HTTPURLResponse)?.statusCode == 200
    }

    /// GET /api/camera_proxy/<entity>.
    func snapshot(_ entityId: String) async -> UIImage? {
        guard let req = try? await authorized("api/camera_proxy/\(entityId)"),
              let (data, _) = try? await URLSession.shared.data(for: req) else { return nil }
        return UIImage(data: data)
    }
}

private struct HistoryRow: Decodable {
    let state: String
    let lastChanged: String?
    enum CodingKeys: String, CodingKey { case state, lastChanged = "last_changed" }
}

private struct HAMessage: Decodable {
    let type: String
    let id: Int?
    let success: Bool?
    let result: JSONValue?
    let event: JSONValue?
    let error: JSONValue?
}
