import CoreLocation
import Foundation

/// `zone.warehouse` from the hub's states (design.md 10.1 layer 1). The app never stores it and never ships it.
struct WarehouseZone: Equatable, Sendable {
    static let entityId = "zone.warehouse"

    var latitude: Double
    var longitude: Double
    /// Meters.
    var radius: Double
    /// The zone's display name, the device tracker state while inside.
    var name: String

    init(latitude: Double, longitude: Double, radius: Double, name: String = "Warehouse") {
        self.latitude = latitude
        self.longitude = longitude
        self.radius = radius
        self.name = name
    }

    init?(_ state: HAEntityState?) {
        guard let a = state?.attributes, let lat = a["latitude"]?.doubleValue, let lon = a["longitude"]?.doubleValue else { return nil }
        self.init(latitude: lat, longitude: lon, radius: a["radius"]?.doubleValue ?? 150, name: a["friendly_name"]?.stringValue ?? "Warehouse")
    }

    var center: CLLocationCoordinate2D { CLLocationCoordinate2D(latitude: latitude, longitude: longitude) }

    func distance(to fix: LocationFix) -> Double {
        CLLocation(latitude: latitude, longitude: longitude).distance(from: CLLocation(latitude: fix.latitude, longitude: fix.longitude))
    }

    func contains(_ fix: LocationFix) -> Bool { distance(to: fix) <= radius }
}

/// One GPS fix, held in memory only. Never logged, never stored.
struct LocationFix: Equatable, Sendable {
    var latitude: Double
    var longitude: Double
    /// Horizontal accuracy in meters.
    var accuracy: Double
    var timestamp: Date

    /// 10.1 layer 1: taken in the last 30 s, accuracy 100 m or better.
    static let maxAge: TimeInterval = 30
    static let maxAccuracy: Double = 100
    /// 10.6: a slide that starts with an older fix refreshes it while the finger moves.
    static let refreshAge: TimeInterval = 20

    init(latitude: Double, longitude: Double, accuracy: Double, timestamp: Date) {
        self.latitude = latitude
        self.longitude = longitude
        self.accuracy = accuracy
        self.timestamp = timestamp
    }

    init(_ l: CLLocation) {
        self.init(latitude: l.coordinate.latitude, longitude: l.coordinate.longitude, accuracy: l.horizontalAccuracy, timestamp: l.timestamp)
    }

    func age(at now: Date = Date()) -> TimeInterval { max(0, now.timeIntervalSince(timestamp)) }

    /// Good enough to send to the hub: fresh and accurate.
    func isUsable(at now: Date = Date()) -> Bool {
        accuracy >= 0 && accuracy <= Self.maxAccuracy && age(at: now) <= Self.maxAge
    }
}

enum LocationAuth: Equatable, Sendable {
    case notDetermined, denied, whenInUse, always

    var allowsUse: Bool { self == .whenInUse || self == .always }
}

/// What the warehouse region monitor last said.
enum RegionState: Equatable, Sendable {
    case unknown, inside, outside
}

/// Where fixes and region events come from: Core Location, or the demo's simulated spot.
@MainActor
protocol LocationSource: AnyObject {
    var auth: LocationAuth { get }
    var latest: LocationFix? { get }
    var region: RegionState { get }
    /// A fix, the permission or the region state changed.
    var onChange: (() -> Void)? { get set }
    /// The warehouse region was entered (`true`) or left, with the fix at that moment if there is one.
    var onRegionEvent: ((Bool, LocationFix?) -> Void)? { get set }
    func requestAlways()
    /// Foreground warm fix: best accuracy, 10 m distance filter (10.6).
    func startUpdates()
    func stopUpdates()
    /// One fresh fix now, on top of the running updates.
    func refresh()
    /// Watches only the warehouse region (with Always permission). `nil` stops watching.
    func monitor(_ zone: WarehouseZone?)
}

/// Core Location: `CLLocationManager` for the warm fix and permission, `CLMonitor` for the one region.
@MainActor
final class CoreLocationSource: NSObject, LocationSource, CLLocationManagerDelegate {
    private(set) var auth: LocationAuth = .notDetermined
    private(set) var latest: LocationFix?
    private(set) var region: RegionState = .unknown
    var onChange: (() -> Void)?
    var onRegionEvent: ((Bool, LocationFix?) -> Void)?

    private let manager = CLLocationManager()
    private var monitorTask: Task<Void, Never>?
    private var monitored: WarehouseZone?
    private static let monitorName = "homedt.warehouse"
    private static let conditionId = "warehouse"

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyBest
        manager.distanceFilter = 10
        auth = Self.map(manager.authorizationStatus)
    }

    func requestAlways() {
        switch manager.authorizationStatus {
        case .notDetermined, .authorizedWhenInUse: manager.requestAlwaysAuthorization()
        default: break
        }
    }

    func startUpdates() {
        guard auth.allowsUse else { return }
        manager.startUpdatingLocation()
    }

    func stopUpdates() { manager.stopUpdatingLocation() }

    func refresh() {
        guard auth.allowsUse else { return }
        // Restarting delivers a new fix promptly; requestLocation can't run next to continuous updates.
        manager.stopUpdatingLocation()
        manager.startUpdatingLocation()
    }

    func monitor(_ zone: WarehouseZone?) {
        let want = auth == .always ? zone : nil
        guard want != monitored else { return }
        monitored = want
        monitorTask?.cancel()
        monitorTask = nil
        region = .unknown
        let name = Self.monitorName, id = Self.conditionId
        monitorTask = Task { [weak self] in
            let monitor = await CLMonitor(name)
            await monitor.remove(id)
            guard let want, !Task.isCancelled else { return }
            let condition = CLMonitor.CircularGeographicCondition(center: want.center, radius: want.radius)
            await monitor.add(condition, identifier: id, assuming: .unknown)
            do {
                for try await event in await monitor.events where event.identifier == id {
                    guard !Task.isCancelled else { return }
                    self?.regionChanged(event.state)
                }
            } catch {}
        }
    }

    private func regionChanged(_ state: CLMonitor.Event.State) {
        let next: RegionState = state == .satisfied ? .inside : state == .unsatisfied ? .outside : .unknown
        guard next != .unknown else { return }
        region = next
        let fix = manager.location.map(LocationFix.init).flatMap { $0.age() <= 120 ? $0 : nil }
        onRegionEvent?(next == .inside, fix)
        onChange?()
    }

    private static func map(_ s: CLAuthorizationStatus) -> LocationAuth {
        switch s {
        case .authorizedAlways: .always
        case .authorizedWhenInUse: .whenInUse
        case .denied, .restricted: .denied
        default: .notDetermined
        }
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        MainActor.assumeIsolated {
            auth = Self.map(status)
            if !auth.allowsUse { latest = nil }
            onChange?()
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let last = locations.last else { return }
        let fix = LocationFix(last)
        MainActor.assumeIsolated {
            latest = fix
            onChange?()
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {}
}

/// The demo's simulated spot (`-scenario garage_near`, `garage_away`, ...). No Core Location at all.
@MainActor
final class DemoLocationSource: LocationSource {
    enum Spot: Equatable { case near, away, none }

    private(set) var auth: LocationAuth
    private(set) var latest: LocationFix?
    private(set) var region: RegionState = .unknown
    var onChange: (() -> Void)?
    var onRegionEvent: ((Bool, LocationFix?) -> Void)?

    private let spot: Spot
    private var zone: WarehouseZone?
    private var running = false

    init(spot: Spot, auth: LocationAuth = .always) {
        self.spot = spot
        self.auth = auth
    }

    func requestAlways() {}
    func startUpdates() { running = true; deliver() }
    func stopUpdates() { running = false }
    func refresh() { deliver() }

    func monitor(_ zone: WarehouseZone?) {
        // Like Core Location: watching the same region again changes nothing.
        guard zone != self.zone else { return }
        self.zone = zone
        deliver()
    }

    /// Inside the zone: 20 m from the center, 8 m accuracy. Away: 2.4 km north.
    private func deliver() {
        guard auth.allowsUse, let zone, spot != .none else { return }
        let north = spot == .near ? 20.0 : 2400.0
        latest = LocationFix(latitude: zone.latitude + north / 111_000, longitude: zone.longitude, accuracy: 8, timestamp: Date())
        region = spot == .near ? .inside : .outside
        onChange?()
    }
}
