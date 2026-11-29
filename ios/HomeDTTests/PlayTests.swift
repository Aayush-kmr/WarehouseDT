import Foundation
import Testing
import UIKit
@testable import HomeDT

// Round 3: bridge 1.3 from the app side (design.md 9, contracts/bridge-protocol.md 1.3).

/// A hub that records every service call and otherwise behaves like DemoHub.
@MainActor
@Observable
final class SpyHub: HomeHub {
    let inner: DemoHub
    private(set) var calls: [String] = []
    /// The data of each call, in the same order.
    private(set) var payloads: [[String: JSONValue]] = []

    init(devices: [Device]) { inner = DemoHub(devices: devices, timeline: false) }

    var status: HubStatus { inner.status }
    var states: [String: HAEntityState] { inner.states }
    var latencyMs: Int? { inner.latencyMs }
    var userId: String? { inner.userId }
    func start() { inner.start() }
    func stop() { inner.stop() }
    func retry() {}
    @discardableResult func addListener(_ fn: @escaping (HubEvent) -> Void) -> UUID { inner.addListener(fn) }
    func removeListener(_ id: UUID) { inner.removeListener(id) }
    func callService(_ domain: String, _ service: String, entityId: String, data: [String: JSONValue]) async throws {
        calls.append("\(domain).\(service) \(entityId)")
        payloads.append(data)
        try await inner.callService(domain, service, entityId: entityId, data: data)
    }
    func history(_ entityId: String, hours: Int) async throws -> [HistoryPoint] { [] }
    func snapshot(_ entityId: String) async -> UIImage? { nil }
}

/// Collects what the app hands the twin.
@MainActor
final class Outbox {
    private(set) var messages: [[String: Any]] = []
    init(_ bridge: TwinBridge) {
        bridge.onOutgoing = { [weak self] json in
            if let obj = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any] { self?.messages.append(obj) }
        }
    }
    func of(_ type: String) -> [[String: Any]] { messages.filter { $0["type"] as? String == type } }
    func clear() { messages = [] }
}

@MainActor
final class FakeMotion: MotionSource {
    var isAvailable = true
    private(set) var running = false
    private(set) var starts = 0
    private var handler: (@MainActor (Double, Double) -> Void)?
    func start(_ handler: @escaping @MainActor (Double, Double) -> Void) { running = true; starts += 1; self.handler = handler }
    func stop() { running = false; handler = nil }
    func emit(_ pitch: Double, _ roll: Double) { handler?(pitch, roll) }
}

@MainActor
private func signedIn() -> (AppModel, Session, SpyHub, Outbox) {
    let devices = Contracts.loadDevices(includeSaved: false)
    let hub = SpyHub(devices: devices)
    let session = Session(store: MemoryStore(), demoAuth: false, fresh: true, hub: hub)
    let model = AppModel()
    model.bind(session)
    let outbox = Outbox(model.bridge)
    return (model, session, hub, outbox)
}

// MARK: - Sheet drives zoom (9.2)

@MainActor
struct SheetZoomTests {
    @Test func dragSendsInteractiveViewportsThenOneFalse() {
        let (model, session, _, outbox) = signedIn()
        defer { withExtendedLifetime(session) {} }
        let h: CGFloat = 874
        // Peek (608) up toward half, then the rubber band below peek, every frame.
        let path: [CGFloat] = Array(stride(from: 608, through: 340, by: -12)) + [420, 520, 610, 630, 645]
        for top in path { model.sheetDragged(top: top, screenHeight: h, interactive: true) }
        // Release: the snap target once with interactive false, then the sheet's own top change for the same detent.
        model.sheetDragged(top: 608, screenHeight: h, interactive: false)
        model.sheetMoved(top: 608, screenHeight: h)

        let viewports = outbox.of("viewport")
        #expect(viewports.count == path.count + 1)
        #expect(viewports.dropLast().allSatisfy { $0["interactive"] as? Bool == true })
        #expect(viewports.filter { $0["interactive"] as? Bool == false }.count == 1)
        #expect(viewports.last?["interactive"] as? Bool == false)
        #expect((viewports.last?["insetBottom"] as? NSNumber)?.doubleValue == 266, "\(viewports.last ?? [:])")
        // The rubber band below peek reaches the twin (it zooms the model in up to 1.15x).
        let bottoms = viewports.compactMap { $0["insetBottom"] as? Double }
        #expect(bottoms.contains(874 - 645))
        #expect(viewports.allSatisfy { $0["insetTop"] as? Double == Double(DS.Frame.safeTop) })
    }

    @Test func detentChangesWithoutADragStayPlain() {
        let (model, _, _, outbox) = signedIn()
        model.sheetMoved(top: 335, screenHeight: 874)
        model.sheetMoved(top: 335, screenHeight: 874)
        model.sheetMoved(top: 608, screenHeight: 874)
        let viewports = outbox.of("viewport")
        #expect(viewports.count == 2)
        #expect(viewports.allSatisfy { $0["interactive"] == nil })
    }

    @Test func appLaunchesAtPeek() {
        #expect(AppModel().detent == .peek)
    }
}

// MARK: - Live previews (9.5)

@MainActor
struct PreviewTests {
    @Test func garageSlidePreviewsUpToFifteenPercentAndClearsOnShortRelease() {
        let (model, session, hub, outbox) = signedIn()
        defer { withExtendedLifetime(session) {} }
        for i in 0...20 { model.garageSlideMoved(progress: Double(i) / 20) }
        model.garageSlideCancelled()

        let previews = outbox.of("preview")
        let lifts = previews.compactMap { ($0["attributes"] as? [String: Any])?["current_position"] as? Double }.map { $0 / 100 }
        #expect(lifts.count == 21)
        #expect(lifts.first == 0)
        #expect(lifts.last == 0.15)
        #expect(lifts.allSatisfy { (0...0.15).contains($0) })
        #expect(zip(lifts, lifts.dropFirst()).allSatisfy { $0 <= $1 })
        #expect(previews.allSatisfy { $0["deviceId"] as? String == "garage_door" })
        #expect(previews.last?["clear"] as? Bool == true)
        #expect(previews.filter { $0["clear"] != nil }.count == 1)
        #expect(hub.calls.isEmpty)
    }

    @Test func attributesUseHomeAssistantShapes() {
        #expect(PreviewAttributes.brightness(pct: 100)["brightness"] as? Int == 255)
        #expect(PreviewAttributes.brightness(pct: 50)["brightness"] as? Int == 128)
        #expect(PreviewAttributes.color(RGB(hex: 0xFF3DA6))["rgb_color"] as? [Int] == [255, 61, 166])
        #expect(PreviewAttributes.kelvin(3200)["color_temp_kelvin"] as? Int == 3200)
        #expect(PreviewAttributes.thermostat(72)["temperature"] as? Double == 72)
        #expect(PreviewAttributes.volume(35)["volume_level"] as? Double == 0.35)
        #expect(PreviewAttributes.garage(progress: 2)["current_position"] as? Double == 15)
    }

    @Test func clearIsSentOnlyForAPreviewedDevice() {
        let (model, session, _, outbox) = signedIn()
        let light = session.info(id: "man_cave_light")!
        model.clearPreview(light)
        #expect(outbox.of("preview").isEmpty)
        model.preview(light, PreviewAttributes.brightness(pct: 40))
        model.clearPreview(light)
        model.clearPreview(light)
        #expect(outbox.of("preview").count == 2)
    }
}

// MARK: - Twin -> app (1.3)

@MainActor
struct TwinMessageTests {
    @Test func hapticStylesMapToFeedback() {
        #expect(TwinHaptics.kind(for: "light")?.feedback == .impact(.light))
        #expect(TwinHaptics.kind(for: "medium")?.feedback == .impact(.medium))
        #expect(TwinHaptics.kind(for: "heavy")?.feedback == .impact(.heavy))
        #expect(TwinHaptics.kind(for: "soft")?.feedback == .impact(.soft))
        #expect(TwinHaptics.kind(for: "rigid")?.feedback == .impact(.rigid))
        #expect(TwinHaptics.kind(for: "success")?.feedback == .notification(.success))
        #expect(TwinHaptics.kind(for: "warning")?.feedback == .notification(.warning))
        #expect(TwinHaptics.kind(for: "boom") == nil)
    }

    @Test func hapticPlaysCountTimesIntervalApart() async throws {
        let bridge = TwinBridge(motion: FakeMotion())
        var played: [(TwinHaptics.Kind, TimeInterval)] = []
        let start = ProcessInfo.processInfo.systemUptime
        bridge.haptics.player = { played.append(($0, ProcessInfo.processInfo.systemUptime - start)) }

        // Car rev: heavy x3, 90 ms apart.
        bridge.handle(["type": "haptic", "style": "heavy", "count": 3, "interval": 90])
        try await Task.sleep(for: .milliseconds(450))
        #expect(played.map(\.0) == [.heavy, .heavy, .heavy])
        if played.count == 3 {
            #expect(played[1].1 - played[0].1 >= 0.08)
            #expect(played[2].1 - played[1].1 >= 0.08)
        }

        played = []
        bridge.handle(["type": "haptic", "style": "success"])
        bridge.handle(["type": "haptic", "style": "nope"])
        try await Task.sleep(for: .milliseconds(50))
        #expect(played.map(\.0) == [.success])
    }

    @Test func tiltStartsAndStopsWithWant() {
        let motion = FakeMotion()
        let bridge = TwinBridge(motion: motion)
        let outbox = Outbox(bridge)
        var clock: TimeInterval = 100
        bridge.tilt.now = { clock }

        motion.emit(0.1, 0.1)
        #expect(!motion.running)
        bridge.handle(["type": "want", "tilt": true])
        #expect(motion.running)
        motion.emit(0.1, -0.2)
        clock += 0.01
        motion.emit(0.2, -0.2) // within 1/30 s: dropped
        clock += 0.034
        motion.emit(0.3, -0.1)
        let tilts = outbox.of("tilt")
        #expect(tilts.count == 2)
        #expect(tilts.first?["pitch"] as? Double == 0.1)
        #expect(tilts.first?["roll"] as? Double == -0.2)

        // Background stops it; coming back resumes while the twin still wants it.
        bridge.setAppActive(false)
        #expect(!motion.running)
        bridge.setAppActive(true)
        #expect(motion.running)

        bridge.handle(["type": "want", "tilt": false])
        #expect(!motion.running)
        clock += 1
        motion.emit(0.5, 0.5)
        #expect(outbox.of("tilt").count == 2)
        bridge.setAppActive(true)
        #expect(!motion.running)
    }

    @Test func tiltHeldStillSendsNothing() {
        let motion = FakeMotion()
        let bridge = TwinBridge(motion: motion)
        let outbox = Outbox(bridge)
        var clock: TimeInterval = 100
        bridge.tilt.now = { clock }
        bridge.handle(["type": "want", "tilt": true])

        motion.emit(0.2, 0.1)
        for i in 1...30 { // a second of sensor noise under the dead band
            clock += 0.034
            motion.emit(0.2 + (i.isMultiple(of: 2) ? 0.003 : -0.003), 0.1 + 0.002)
        }
        #expect(outbox.of("tilt").count == 1)
        clock += 0.034
        motion.emit(0.215, 0.1) // a real tilt goes through
        #expect(outbox.of("tilt").count == 2)
    }

    @Test func aDeadWebContentProcessReloadsTheTwin() {
        let bridge = TwinBridge(motion: FakeMotion())
        bridge.handle(["type": "ready"])
        bridge.handle(["type": "anchors", "anchors": ["light.a": [10, 20, true]]])
        #expect(bridge.isReady && !bridge.anchors.isEmpty)
        bridge.webContentDied()
        #expect(!bridge.isReady)
        #expect(bridge.anchors.isEmpty)
        #expect(bridge.reloads == 1)
    }

    @Test func cameraMovedAndEggsUpdateTheApp() {
        let bridge = TwinBridge(motion: FakeMotion())
        #expect(!bridge.cameraMoved)
        bridge.handle(["type": "cameraMoved", "moved": true])
        #expect(bridge.cameraMoved)
        bridge.handle(["type": "cameraMoved", "moved": false])
        #expect(!bridge.cameraMoved)

        bridge.handle(["type": "egg", "name": "diorama", "active": true])
        #expect(bridge.dioramaActive)
        bridge.handle(["type": "egg", "name": "party", "active": true])
        #expect(bridge.activeEggs == ["diorama", "party"])
        bridge.handle(["type": "egg", "name": "diorama", "active": false])
        #expect(!bridge.dioramaActive)
        #expect(TwinBridge.eggAnnouncement["party"] == "Party mode")
        #expect(TwinBridge.eggAnnouncement["diorama"] == "Toy mode")
        bridge.handle(["type": "mystery", "x": 1]) // unknown messages are ignored
    }
}

// MARK: - Play never changes a real device

@MainActor
struct NoServiceCallTests {
    @Test func eggsPreviewsAndPlayNeverCallTheHub() async throws {
        let (model, session, hub, outbox) = signedIn()
        let before = hub.states

        // Every preview the controls send, then their clears.
        for id in ["man_cave_light", "tv_stand_strip", "thermostat", "soundbar", "tv"] {
            guard let info = session.info(id: id) else { continue }
            model.preview(info, PreviewAttributes.brightness(pct: 30))
            model.preview(info, PreviewAttributes.color(RGB(hex: 0x2DD4E0)))
            model.preview(info, PreviewAttributes.kelvin(4000))
            model.preview(info, PreviewAttributes.thermostat(80))
            model.preview(info, PreviewAttributes.volume(70))
            model.clearPreview(info)
        }
        for i in 0...10 { model.garageSlideMoved(progress: Double(i) / 10) }
        model.garageSlideCancelled()

        // Easter eggs and play, from both directions.
        for egg in ["car_rev", "comfy_couch", "party", "diorama"] {
            model.runDemoEgg(egg)
            model.bridge.handle(["type": "egg", "name": egg, "active": true])
            model.bridge.handle(["type": "haptic", "style": "heavy", "count": 2, "interval": 20])
            model.bridge.handle(["type": "egg", "name": egg, "active": false])
        }
        model.bridge.sendShake()
        model.bridge.handle(["type": "want", "tilt": true])
        model.bridge.handle(["type": "cameraMoved", "moved": true])
        model.bridge.handle(["type": "want", "tilt": false])
        for top: CGFloat in [608, 500, 400, 650] { model.sheetDragged(top: top, screenHeight: 874, interactive: true) }
        model.sheetDragged(top: 608, screenHeight: 874, interactive: false)

        try await Task.sleep(for: .milliseconds(300))
        #expect(hub.calls.isEmpty, "\(hub.calls)")
        #expect(hub.states == before)
        let types = Set(outbox.messages.compactMap { $0["type"] as? String })
        #expect(types.isSubset(of: ["preview", "shake", "log", "viewport", "tilt"]), "\(types)")
        #expect(outbox.of("shake").count == 2) // the party demo hook and the real shake
    }
}
