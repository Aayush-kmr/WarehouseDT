import Foundation
import Observation
import os
import UIKit

/// Near or away, decided on the device from the cached fix before the slide is touched (design.md 10.6).
enum GarageProximity: Equatable, Sendable {
    /// Inside `zone.warehouse`: the slide.
    case near
    /// Outside: "Get closer to open" and Remote open.
    case away
    /// No fix and no region state yet: the slide, with "Finding you".
    case unknown
    /// Location is off for the app: "Turn on location to open".
    case noPermission
}

/// Release to hub for the last open, in milliseconds (10.6 budget: 1.5 s, Face ID included).
struct GarageOpenTiming: Equatable, Sendable {
    /// Release to the start of Face ID: the app's own work (and the rare wait for a fix).
    var beforeFaceID: Int
    var faceID: Int
    /// Face ID done to the hub's reply to the script call.
    var hubCall: Int
    var total: Int { beforeFaceID + faceID + hubCall }

    var line: String { "garage open timing: release->hub \(total) ms (before Face ID \(beforeFaceID), Face ID \(faceID), hub call \(hubCall))" }
}

/// The garage's safety rules on the app side (design.md 10): near-only open behind Face ID through
/// `script.homedt_garage_open`, the remote emergency flow, and the hub's refusals. Closing never asks for anything.
/// Shared by the accessory and the card.
@MainActor
@Observable
final class GarageController {
    private(set) var confirming = false
    private(set) var faceIDFailed = false
    /// Bumps on a failed Face ID, a refusal or a failed call, to shake (motion 28).
    private(set) var failures = 0
    /// Bumps when the knob should return to the start.
    private(set) var resets = 0
    /// Released with no fresh fix: the knob holds at the end with a spinner while one arrives (10.5).
    private(set) var checking = false
    private(set) var proximity: GarageProximity = .unknown
    /// The hub turned the last open down (10.4).
    private(set) var refused = false
    private(set) var refusedReason: String?
    /// Bumps once each time a fix moves from inside the zone to outside (warning haptic, 10.5).
    private(set) var awayTransitions = 0
    /// After a remote open: when the hub closes the door again unless someone keeps it open (10.2).
    private(set) var autoCloseAt: Date?
    /// The remote open sheet (after Face ID).
    var showRemoteSheet = false
    private(set) var remoteBusy = false
    private(set) var lastTiming: GarageOpenTiming?

    /// Clears the garage's live preview when opening doesn't go ahead (design.md 9.5).
    @ObservationIgnored weak var bridge: TwinBridge?
    /// The warehouse region was entered or left (with Always permission): the session tells the hub.
    @ObservationIgnored var onRegionEvent: ((Bool, LocationFix?) -> Void)?
    /// Face ID. Demo mode and tests replace it.
    @ObservationIgnored var authenticate: (String) async -> Bool = { await Biometrics.confirm($0) }
    @ObservationIgnored var now: () -> Date = { Date() }
    /// How long a refusal waits for the door to move before calling it refused (README: 3 s).
    @ObservationIgnored var movementTimeout: Duration = .seconds(3)
    @ObservationIgnored var fixWait: Duration = .seconds(2)

    @ObservationIgnored private(set) var location: LocationSource?
    @ObservationIgnored private(set) var zone: WarehouseZone?
    @ObservationIgnored private weak var session: Session?
    @ObservationIgnored private var listener: UUID?
    @ObservationIgnored private weak var listenedHub: (any HomeHub)?
    @ObservationIgnored private var liveLocation: CoreLocationSource?
    @ObservationIgnored private var active = false
    @ObservationIgnored private var lastAuth: LocationAuth?
    @ObservationIgnored private var pendingOpen: Date?
    @ObservationIgnored private var movementWatch: Task<Void, Never>?
    @ObservationIgnored private var refusedClear: Task<Void, Never>?
    @ObservationIgnored private let log = Logger(subsystem: "com.aayushkumar.homedt", category: "garage")

    // MARK: - Binding

    /// Follows the session's hub: the zone, the door, the scripts and refusals. Demo mode uses the simulated spot.
    func bind(_ session: Session, location injected: LocationSource? = nil) {
        self.session = session
        if let listener, let listenedHub { listenedHub.removeListener(listener) }
        listenedHub = session.hub
        listener = session.hub.addListener { [weak self] event in self?.observe(event) }
        let source: LocationSource
        if let injected {
            source = injected
        } else if session.isDemo {
            source = Self.demoSource()
            authenticate = { _ in
                // Demo mode has no real door: it shows the confirming step, then carries on (Round 1 decision).
                if LaunchOptions.holdFaceID { try? await Task.sleep(for: .seconds(3600)) }
                try? await Task.sleep(for: .seconds(1))
                return true
            }
        } else {
            source = liveLocation ?? CoreLocationSource()
            liveLocation = source as? CoreLocationSource
            authenticate = { await Biometrics.confirm($0) }
        }
        if source !== location { location?.stopUpdates() }
        location = source
        lastAuth = source.auth
        source.onChange = { [weak self] in self?.locationChanged() }
        source.onRegionEvent = { [weak self] entered, fix in self?.onRegionEvent?(entered, fix) }
        readZone()
        source.monitor(zone)
        if active { source.startUpdates() }
        updateProximity(initial: true)
    }

    private static func demoSource() -> DemoLocationSource {
        switch LaunchOptions.scenario {
        case .garageAway, .garageRemote: DemoLocationSource(spot: .away)
        case .garageChecking: DemoLocationSource(spot: .none)
        case .garageNoPermission: DemoLocationSource(spot: .near, auth: .denied)
        default: DemoLocationSource(spot: .near)
        }
    }

    /// Warm fix while the app is in the foreground; only the region monitor runs in the background (10.6).
    func setActive(_ on: Bool) {
        guard on != active else { return }
        active = on
        if on { location?.startUpdates() } else { location?.stopUpdates() }
    }

    /// After sign-in, once notifications are settled: Always, for the region (10.3).
    func requestLocationPermission() { location?.requestAlways() }

    /// "Turn on location to open": the system prompt if it was never asked, Settings otherwise.
    func fixPermission() {
        if location?.auth == .notDetermined {
            location?.requestAlways()
        } else if let url = URL(string: UIApplication.openSettingsURLString) {
            UIApplication.shared.open(url)
        }
    }

    /// Sign out: stop watching the region.
    func stopMonitoring() { location?.monitor(nil) }

    // MARK: - Hub events

    private func observe(_ event: HubEvent) {
        switch event {
        case .reset:
            readZone()
            if let timer = session?.hub.states[GarageScripts.autoCloseTimer] { timerChanged(timer) }
        case .changed(let s):
            if s.entityId == WarehouseZone.entityId { readZone() }
            if s.entityId == garageEntity { garageChanged(s) }
            if s.entityId == GarageScripts.remoteOpen, s.state == "on", autoCloseAt == nil {
                // A remote open from any phone starts the countdown here too.
                autoCloseAt = Self.date(s.attributes["last_triggered"]?.stringValue).map { $0.addingTimeInterval(GarageScripts.autoClose) }
                    ?? now().addingTimeInterval(GarageScripts.autoClose)
            }
            if s.entityId == GarageScripts.keepOpen, s.state == "on", !hubHasTimer { autoCloseAt = nil }
            if s.entityId == GarageScripts.autoCloseTimer { timerChanged(s) }
        case .fired(let type, let data):
            guard type == GarageScripts.refusedEvent else { return }
            let mine = data["user_id"]?.stringValue
            let me = session?.hub.userId
            guard mine == me || (me == nil && pendingOpen != nil) else { return }
            markRefused(data["reason"]?.stringValue)
        case .removed:
            break
        }
    }

    /// The hub's own countdown, when it has one: the ring follows it, so every phone shows the same time.
    private var hubHasTimer: Bool { session?.hub.states[GarageScripts.autoCloseTimer] != nil }

    private func timerChanged(_ s: HAEntityState) {
        if s.state == "active", let end = Self.date(s.attributes["finishes_at"]?.stringValue) {
            autoCloseAt = end
        } else if s.state != "active", autoCloseAt != nil {
            autoCloseAt = nil
        }
    }

    private var garageEntity: String? {
        guard let session, let d = session.devices.first(where: { $0.kind == "garage_door" }) else { return nil }
        return session.entityId(for: d)
    }

    private func garageChanged(_ s: HAEntityState) {
        if s.state == "opening" || s.state == "open" {
            pendingOpen = nil
            movementWatch?.cancel()
            clearRefused()
        }
        if s.state == "closed" || s.state == "closing" { autoCloseAt = nil }
    }

    /// Read on every connect and every change; never stored.
    private func readZone() {
        let next = WarehouseZone(session?.hub.states[WarehouseZone.entityId])
        guard next != zone else { return }
        zone = next
        location?.monitor(next)
        updateProximity()
    }

    // MARK: - Proximity

    private func locationChanged() {
        // Permission can turn into Always later: start the region then. Only on a permission change,
        // because a source may report a fix from `monitor`, which would call back here.
        if let auth = location?.auth, auth != lastAuth {
            lastAuth = auth
            location?.monitor(zone)
        }
        updateProximity()
    }

    private func updateProximity(initial: Bool = false) {
        let next = computeProximity()
        guard next != proximity else { return }
        if next == .away, proximity == .near, !initial {
            awayTransitions += 1
            HapticCenter.shared.play(.warning)
        }
        proximity = next
    }

    /// The cached fix decides while updates run (a 10 m filter means it is where the phone is);
    /// the region monitor decides before the first fix; otherwise it's unknown.
    func computeProximity() -> GarageProximity {
        guard let location else { return .unknown }
        switch location.auth {
        case .denied, .notDetermined: return .noPermission
        case .whenInUse, .always: break
        }
        guard let zone else { return .unknown }
        if let fix = location.latest, fix.accuracy <= LocationFix.maxAccuracy * 2 {
            return zone.contains(fix) || LaunchOptions.skipNearCheck ? .near : .away
        }
        switch location.region {
        case .inside: return .near
        case .outside: return .away
        case .unknown: return .unknown
        }
    }

    /// A fix that may go to the hub: fresh and accurate. Anything else never leaves the phone.
    func usableFix() -> LocationFix? {
        guard let fix = location?.latest, fix.isUsable(at: now()) else { return nil }
        return fix
    }

    // MARK: - Open (near)

    /// The knob started moving: refresh a fix older than 20 s so it's ready on release (10.6).
    func slideStarted() {
        guard let fix = location?.latest else { location?.refresh(); return }
        if fix.age(at: now()) > LocationFix.refreshAge || fix.accuracy > LocationFix.maxAccuracy { location?.refresh() }
    }

    func open(_ session: Session) async {
        guard !confirming, !checking, let garage = session.info(kind: "garage_door") else { return }
        let released = now()
        clearRefused()
        let clearPreview: () -> Void = { [weak self] in self?.bridge?.clearPreview(garage.id) }

        // Layer 1: a fresh, accurate fix inside the zone. Normally already here; rarely, wait up to 2 s.
        guard let fix = await freshFix(), let zone, zone.contains(fix) || LaunchOptions.skipNearCheck else {
            fail(clearPreview)
            updateProximity()
            return
        }

        // Layer 3: Face ID, every time.
        let faceStart = now()
        confirming = true
        let ok = await authenticate("Open the garage door")
        confirming = false
        let faceEnd = now()
        guard ok else {
            resets += 1
            faceIDFailed = true
            fail(clearPreview)
            return
        }
        faceIDFailed = false
        // Face ID can outlast the fix: a stale one is replaced, never sent.
        guard let send = await freshFix() else {
            resets += 1
            fail(clearPreview)
            return
        }
        resets += 1
        HapticCenter.shared.play(.success)

        // Layer 2: the hub checks the fix again and opens, or refuses.
        pendingOpen = now()
        do {
            try await session.hub.callService("script", "turn_on", entityId: GarageScripts.open, data: [
                "variables": Self.openFields(send, now: now()),
            ])
            let done = now()
            let timing = GarageOpenTiming(beforeFaceID: Self.ms(released, faceStart), faceID: Self.ms(faceStart, faceEnd), hubCall: Self.ms(faceEnd, done))
            lastTiming = timing
            log.notice("\(timing.line, privacy: .public)")
            #if DEBUG
            print("HOMEDT_TIMING \(timing.line)")
            #endif
            watchForMovement(session, clearPreview)
        } catch {
            pendingOpen = nil
            fail(clearPreview)
        }
    }

    /// The fields `script.homedt_garage_open` takes: the fix, its accuracy (m) and its age (s).
    static func openFields(_ fix: LocationFix, now: Date) -> JSONValue {
        [
            "latitude": JSONValue(fix.latitude),
            "longitude": JSONValue(fix.longitude),
            "accuracy": JSONValue((fix.accuracy * 10).rounded() / 10),
            "fix_age": JSONValue((fix.age(at: now) * 10).rounded() / 10),
        ]
    }

    /// The usable fix now, or one that arrives within 2 s (the knob holds with a spinner meanwhile).
    private func freshFix() async -> LocationFix? {
        if let fix = usableFix() { return fix }
        checking = true
        location?.refresh()
        let deadline = ContinuousClock.now + fixWait
        while usableFix() == nil, ContinuousClock.now < deadline {
            try? await Task.sleep(for: .milliseconds(50))
        }
        #if DEBUG
        if LaunchOptions.holdChecking { try? await Task.sleep(for: .seconds(3600)) }
        #endif
        checking = false
        return usableFix()
    }

    /// README: a refusal also shows as the door not moving within 3 s.
    private func watchForMovement(_ session: Session, _ clearPreview: @escaping () -> Void) {
        movementWatch?.cancel()
        let timeout = movementTimeout
        movementWatch = Task { [weak self] in
            try? await Task.sleep(for: timeout)
            guard let self, !Task.isCancelled, self.pendingOpen != nil else { return }
            let state = session.info(kind: "garage_door")?.state
            if state != "opening" && state != "open" { self.markRefused(nil) }
            self.pendingOpen = nil
        }
    }

    private func markRefused(_ reason: String?) {
        guard pendingOpen != nil || !refused else { return }
        pendingOpen = nil
        movementWatch?.cancel()
        refused = true
        refusedReason = reason
        failures += 1
        if let id = session?.devices.first(where: { $0.kind == "garage_door" })?.id { bridge?.clearPreview(id) }
        HapticCenter.shared.play(.warning)
        refusedClear?.cancel()
        refusedClear = Task { [weak self] in
            try? await Task.sleep(for: .seconds(8))
            guard !Task.isCancelled else { return }
            self?.clearRefused()
        }
    }

    func clearRefused() {
        refusedClear?.cancel()
        refused = false
        refusedReason = nil
    }

    private func fail(_ clearPreview: () -> Void) {
        failures += 1
        clearPreview()
        HapticCenter.shared.play(.warning)
    }

    // MARK: - Remote open (10.2)

    /// Remote open: Face ID first, then the sheet.
    func remoteOpenTapped() async {
        guard !confirming else { return }
        confirming = true
        let ok = await authenticate("Open the garage door from here")
        confirming = false
        guard ok else {
            faceIDFailed = true
            failures += 1
            HapticCenter.shared.play(.warning)
            return
        }
        faceIDFailed = false
        showRemoteSheet = true
    }

    /// The typed word must be OPEN. Returns false for a wrong word or a failed call (the field shakes).
    func confirmRemote(_ word: String, session: Session) async -> Bool {
        guard Self.isOpenWord(word), !remoteBusy else { HapticCenter.shared.play(.warning); return false }
        remoteBusy = true
        defer { remoteBusy = false }
        do {
            try await session.hub.callService("script", "turn_on", entityId: GarageScripts.remoteOpen, data: [
                "variables": ["confirm": "OPEN"],
            ])
            if autoCloseAt == nil { autoCloseAt = now().addingTimeInterval(GarageScripts.autoClose) }
            showRemoteSheet = false
            HapticCenter.shared.play(.success)
            return true
        } catch {
            HapticCenter.shared.play(.warning)
            return false
        }
    }

    static func isOpenWord(_ word: String) -> Bool {
        word.trimmingCharacters(in: .whitespacesAndNewlines).uppercased() == "OPEN"
    }

    func keepOpen(_ session: Session) async {
        HapticCenter.shared.play(.medium)
        do {
            try await session.hub.callService("script", "turn_on", entityId: GarageScripts.keepOpen)
            // With the hub's timer, the ring goes when the timer stops: the hub can refuse (not at the warehouse).
            if !hubHasTimer { autoCloseAt = nil }
        } catch {
            failures += 1
            HapticCenter.shared.play(.warning)
        }
    }

    /// A Keep open from a notification action.
    func keptOpen() { if !hubHasTimer { autoCloseAt = nil } }

    // MARK: - Close (always, from anywhere)

    func close(_ session: Session) async {
        guard let garage = session.info(kind: "garage_door") else { return }
        HapticCenter.shared.play(.medium)
        faceIDFailed = false
        clearRefused()
        try? await session.hub.callService("cover", "close_cover", entityId: session.entityId(for: garage.device))
    }

    // MARK: - Helpers

    private static func ms(_ a: Date, _ b: Date) -> Int { max(0, Int((b.timeIntervalSince(a) * 1000).rounded())) }

    private static func date(_ iso: String?) -> Date? {
        guard let iso else { return nil }
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
    }
}
