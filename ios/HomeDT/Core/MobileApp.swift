import Foundation
import UIKit

/// HTTP to the hub, swappable in tests.
protocol HubTransport: Sendable {
    /// Sends the request; returns the body and the HTTP status.
    func send(_ request: URLRequest) async throws -> (Data, Int)
}

struct URLSessionTransport: HubTransport {
    func send(_ request: URLRequest) async throws -> (Data, Int) {
        let (data, response) = try await URLSession.shared.data(for: request)
        return (data, (response as? HTTPURLResponse)?.statusCode ?? 0)
    }
}

/// What this phone tells Home Assistant about itself.
struct MobileAppIdentity: Equatable, Sendable {
    var deviceId: String
    var deviceName: String
    var model: String
    var osVersion: String
    var appVersion: String
    var appName: String

    @MainActor
    static func current(deviceId: String) -> MobileAppIdentity {
        var sys = utsname()
        uname(&sys)
        let machine = withUnsafeBytes(of: &sys.machine) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
        let info = Bundle.main.infoDictionary ?? [:]
        return MobileAppIdentity(
            deviceId: deviceId,
            deviceName: UIDevice.current.name,
            model: machine.isEmpty ? UIDevice.current.model : machine,
            osVersion: UIDevice.current.systemVersion,
            appVersion: "\(info["CFBundleShortVersionString"] as? String ?? "2.0") (\(info["CFBundleVersion"] as? String ?? "1"))",
            // The home screen name, read from the bundle so it never appears as a string in the code.
            appName: info["CFBundleDisplayName"] as? String ?? info["CFBundleName"] as? String ?? "App"
        )
    }
}

/// A saved registration: the webhook Home Assistant gave this phone. Kept in the Keychain.
struct MobileAppRegistration: Codable, Equatable, Sendable {
    var webhookId: String
    var baseURL: URL
    var pushToken: String?
    var pushURL: String?
}

/// The two actions the garage notifications carry (design.md 10.4), handled in the background.
enum GarageNotificationAction: String, CaseIterable, Sendable {
    case close = "HOMEDT_CLOSE"
    case keepOpen = "HOMEDT_KEEP_OPEN"

    var title: String { self == .close ? "Close" : "Keep open" }

    /// Matches the action ID the hub sent, also when it isn't exactly ours (`CLOSE`, `garage_keep_open`, ...).
    init?(actionId: String) {
        let id = actionId.uppercased()
        if let exact = Self(rawValue: id) { self = exact; return }
        if id.contains("KEEP") { self = .keepOpen } else if id.contains("CLOSE") { self = .close } else { return nil }
    }
}

/// The app's own Home Assistant registration (`mobile_app`): no companion app on the phone (design.md 10.3).
/// https://developers.home-assistant.io/docs/api/native-app-integration/setup
@MainActor
final class MobileAppRegistrar {
    static let appId = "smarterhomes"
    /// Where Home Assistant posts this phone's notifications: the push relay on the hub (`hub/push/`), the same on
    /// both hubs. Home Assistant itself calls it from inside the hub, so it is the hub's view of the network.
    static let defaultPushURL = "http://local-homedt-push:8080/push"

    private static let registrationKey = "mobile_app.registration"
    private static let deviceIdKey = "mobile_app.device_id"
    private static let pushURLKey = "mobile_app.push_url"

    private let store: SecureStore
    private let transport: HubTransport
    private let access: HubAccess
    private let identityProvider: @MainActor (String) -> MobileAppIdentity
    private(set) var registration: MobileAppRegistration?
    private(set) var pushToken: String?
    /// Every request this registrar sent, newest last (DEBUG builds and tests).
    private(set) var sent: [URLRequest] = []

    init(store: SecureStore, transport: HubTransport = URLSessionTransport(), access: HubAccess = .shared,
         identity: @escaping @MainActor (String) -> MobileAppIdentity = { MobileAppIdentity.current(deviceId: $0) }) {
        self.store = store
        self.transport = transport
        self.access = access
        identityProvider = identity
        registration = store.get(Self.registrationKey).flatMap { try? JSONDecoder().decode(MobileAppRegistration.self, from: $0) }
        pushToken = registration?.pushToken
    }

    var identity: MobileAppIdentity { identityProvider(deviceId) }

    /// A random ID per install, kept until a sign-out that couldn't remove the old registration from the hub.
    var deviceId: String {
        if let d = store.get(Self.deviceIdKey).map({ String(decoding: $0, as: UTF8.self) }), !d.isEmpty { return d }
        let d = UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
        store.set(Data(d.utf8), for: Self.deviceIdKey)
        return d
    }

    /// Settings > Hub (advanced) can point at another relay address; empty means the default.
    var pushURL: String {
        get { UserDefaults.standard.string(forKey: Self.pushURLKey).flatMap { $0.isEmpty ? nil : $0 } ?? Self.defaultPushURL }
        set {
            let v = newValue.trimmingCharacters(in: .whitespacesAndNewlines)
            UserDefaults.standard.set(v == Self.defaultPushURL ? "" : v, forKey: Self.pushURLKey)
        }
    }

    var webhookURL: URL? { registration.map { $0.baseURL.appending(path: "api/webhook/\($0.webhookId)") } }

    // MARK: - Payloads (README interface table)

    static func appData(pushToken: String?, pushURL: String) -> JSONValue {
        // Home Assistant wants both push keys or neither.
        guard let pushToken, !pushToken.isEmpty else { return [:] }
        return ["push_token": .string(pushToken), "push_url": .string(pushURL)]
    }

    static func registrationBody(_ id: MobileAppIdentity, pushToken: String?, pushURL: String) -> JSONValue {
        [
            "device_id": .string(id.deviceId),
            "app_id": .string(appId),
            "app_name": .string(id.appName),
            "app_version": .string(id.appVersion),
            "device_name": .string(id.deviceName),
            "manufacturer": "Apple",
            "model": .string(id.model),
            "os_name": "iOS",
            "os_version": .string(id.osVersion),
            "supports_encryption": false,
            "app_data": appData(pushToken: pushToken, pushURL: pushURL),
        ]
    }

    static func updateBody(_ id: MobileAppIdentity, pushToken: String?, pushURL: String) -> JSONValue {
        webhook("update_registration", [
            "app_version": .string(id.appVersion),
            "device_name": .string(id.deviceName),
            "manufacturer": "Apple",
            "model": .string(id.model),
            "os_version": .string(id.osVersion),
            "app_data": appData(pushToken: pushToken, pushURL: pushURL),
        ])
    }

    /// Arriving or leaving the warehouse region. The fix goes along when there is one, so the hub's
    /// "tracker not far away" check (10.1 layer 2) has a spot; the zone membership is explicit either way.
    static func locationBody(entered: Bool, fix: LocationFix?, zone: WarehouseZone?) -> JSONValue {
        var data: [String: JSONValue] = [
            "location_name": .string(entered ? (zone?.name ?? "Warehouse") : "not_home"),
            "in_zones": entered ? [.string(WarehouseZone.entityId)] : [],
        ]
        if let fix {
            data["gps"] = [JSONValue(fix.latitude), JSONValue(fix.longitude)]
            data["gps_accuracy"] = JSONValue(max(0, fix.accuracy.rounded()))
        }
        return webhook("update_location", .object(data))
    }

    static func serviceBody(_ domain: String, _ service: String, entityId: String) -> JSONValue {
        webhook("call_service", ["domain": .string(domain), "service": .string(service), "service_data": ["entity_id": .string(entityId)]])
    }

    static func actionEventBody(_ actionId: String) -> JSONValue {
        webhook("fire_event", ["event_type": "mobile_app_notification_action", "event_data": ["action": .string(actionId)]])
    }

    private static func webhook(_ type: String, _ data: JSONValue) -> JSONValue {
        ["type": .string(type), "data": data]
    }

    // MARK: - Lifecycle

    /// At sign-in (and each launch while signed in): registers this phone with the hub once, or brings the
    /// saved registration up to date. A registration for another hub address is replaced.
    func register(_ tokens: HATokens) async {
        if let r = registration, r.baseURL == tokens.baseURL {
            if r.pushToken != pushToken || r.pushURL != pushURL { await update(tokens: tokens) }
            return
        }
        await create(tokens)
    }

    /// The APNs token arrived or changed: Home Assistant gets it through `update_registration`, so the
    /// phone keeps its webhook, tracker and notify service. A registration the hub has removed is made again.
    func setPushToken(_ token: String?, tokens: HATokens?) async {
        guard token != pushToken else { return }
        pushToken = token
        if registration != nil {
            await update(tokens: tokens)
        } else if let tokens {
            await create(tokens)
        }
    }

    func postLocation(entered: Bool, fix: LocationFix?, zone: WarehouseZone?) async {
        _ = await postWebhook(Self.locationBody(entered: entered, fix: fix, zone: zone))
    }

    /// A Close or Keep open tap on a notification, in the background, through the webhook (no access token needed):
    /// Home Assistant's usual action event, which the hub handles as this phone's user. If the event can't be
    /// delivered, the service itself goes through the webhook instead. Returns false if neither got through.
    @discardableResult
    func run(_ action: GarageNotificationAction, actionId: String, garageEntity: String) async -> Bool {
        if await postWebhook(Self.actionEventBody(action.rawValue)) { return true }
        let body = action == .close
            ? Self.serviceBody("cover", "close_cover", entityId: garageEntity)
            : Self.serviceBody("script", "turn_on", entityId: GarageScripts.keepOpen)
        return await postWebhook(body)
    }

    /// Sign out: the hub stops pushing to this phone, the registration is removed when the account may
    /// (admins), and the webhook is forgotten. `removeEntry` deletes the hub's entry for this device ID.
    func unregister(removeEntry: (String) async -> Bool) async {
        guard registration != nil else { return }
        pushToken = nil
        _ = await postWebhook(Self.updateBody(identity, pushToken: nil, pushURL: pushURL))
        let removed = await removeEntry(deviceId)
        // A registration left on the hub keeps its device ID; the next sign-in registers under a new one.
        if !removed { store.delete(Self.deviceIdKey) }
        registration = nil
        store.delete(Self.registrationKey)
    }

    // MARK: - Private

    private func create(_ tokens: HATokens) async {
        let id = identity
        let url = pushURL
        let token = pushToken
        var req = access.request(tokens.baseURL.appending(path: "api/mobile_app/registrations"), method: "POST")
        req.setValue("Bearer \(tokens.accessToken)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONEncoder().encode(Self.registrationBody(id, pushToken: token, pushURL: url))
        guard let (data, status) = await send(req), status == 201 || status == 200,
              let webhook = (try? JSONDecoder().decode(JSONValue.self, from: data))?["webhook_id"]?.stringValue else { return }
        save(MobileAppRegistration(webhookId: webhook, baseURL: tokens.baseURL, pushToken: token, pushURL: url))
    }

    private func update(tokens: HATokens? = nil) async {
        guard var r = registration else { return }
        let token = pushToken
        let url = pushURL
        guard let (_, status) = await sendWebhook(Self.updateBody(identity, pushToken: token, pushURL: url)) else { return }
        if status == 410 {
            // The hub removed this phone: register again.
            registration = nil
            store.delete(Self.registrationKey)
            if let tokens { await create(tokens) }
            return
        }
        guard (200..<300).contains(status) else { return }
        r.pushToken = token
        r.pushURL = url
        save(r)
    }

    private func postWebhook(_ body: JSONValue) async -> Bool {
        guard let (_, status) = await sendWebhook(body) else { return false }
        return (200..<300).contains(status)
    }

    private func sendWebhook(_ body: JSONValue) async -> (Data, Int)? {
        guard let url = webhookURL else { return nil }
        var req = access.request(url, method: "POST")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONEncoder().encode(body)
        return await send(req)
    }

    private func send(_ req: URLRequest) async -> (Data, Int)? {
        sent.append(req)
        return try? await transport.send(req)
    }

    private func save(_ r: MobileAppRegistration) {
        registration = r
        if let data = try? JSONEncoder().encode(r) { store.set(data, for: Self.registrationKey) }
    }
}

/// The hub scripts the app calls (Round 4 interface table). Opening never goes through `cover.open_cover`.
enum GarageScripts {
    static let open = "script.homedt_garage_open"
    static let remoteOpen = "script.homedt_garage_remote_open"
    static let keepOpen = "script.homedt_garage_keep_open"
    static let refusedEvent = "homedt_garage_refused"
    /// The hub's auto-close countdown: `active` with `finishes_at` while a remote open counts down.
    static let autoCloseTimer = "timer.homedt_garage_auto_close"
    /// 10.2: the hub closes the door again 5 minutes after a remote open.
    static let autoClose: TimeInterval = 300
}
