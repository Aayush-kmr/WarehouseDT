import Foundation
import Testing
@testable import HomeDT

@MainActor
struct DemoHubTests {
    let devices = Contracts.loadDevices(includeSaved: false)

    private func makeHub(speed: Double = 50) -> DemoHub {
        let hub = DemoHub(devices: devices, speed: speed, timeline: false)
        hub.start()
        return hub
    }

    @Test func servesEveryDeviceWithRealEntityIDs() {
        let hub = makeHub()
        #expect(!devices.isEmpty)
        #expect(hub.status == .connected)
        for d in devices {
            #expect(hub.states[d.entityId] != nil, "missing \(d.entityId)")
            for id in (d.related ?? [:]).values { #expect(hub.states[id] != nil, "missing \(id)") }
        }
    }

    @Test func lightToggles() async throws {
        let hub = makeHub()
        let id = try #require(devices.first { $0.kind == "light" && $0.zone == "parking" }).entityId
        #expect(hub.states[id]?.state == "off")

        try await hub.callService("light", "turn_on", entityId: id, data: ["brightness_pct": 50])
        #expect(hub.states[id]?.state == "on")
        #expect(hub.states[id]?.attributes["brightness"]?.doubleValue == 128)

        try await hub.callService("light", "toggle", entityId: id)
        #expect(hub.states[id]?.state == "off")
    }

    @Test func garagePassesThroughOpeningToOpenWithIncreasingPosition() async throws {
        let speed = 10.0
        let hub = makeHub(speed: speed)
        let id = try #require(devices.first { $0.kind == "garage_door" }).entityId
        let seen = Recorder()
        hub.addListener { event in
            if case .changed(let s) = event, s.entityId == id {
                seen.items.append((s.state, s.attributes["current_position"]?.doubleValue ?? -1))
            }
        }

        let clock = ContinuousClock()
        let started = clock.now
        try await hub.callService("cover", "open_cover", entityId: id)
        for _ in 0..<100 where hub.states[id]?.state != "open" {
            try await Task.sleep(for: .milliseconds(20))
        }
        let took = (clock.now - started) / .seconds(1)

        #expect(hub.states[id]?.state == "open")
        #expect(hub.states[id]?.attributes["current_position"]?.doubleValue == 100)
        let opening = seen.items.filter { $0.state == "opening" }.map(\.position)
        #expect(opening.count >= 10)
        #expect(zip(opening, opening.dropFirst()).allSatisfy { $0 < $1 }, "positions: \(opening)")
        #expect(seen.items.last?.state == "open")
        // A full travel is 6 s at real speed.
        #expect(DemoHub.garageTravel == 6)
        #expect(took >= DemoHub.garageTravel / speed * 0.9)
    }

    @Test func coSensorStaysInRange() throws {
        let hub = makeHub()
        let id = try #require(devices.first { $0.kind == "air_quality" }).entityId
        var levels: Set<Double> = []
        for _ in 0..<900 {
            hub.advance(seconds: 1)
            let ppm = try #require(hub.states[id].flatMap { Double($0.state) })
            levels.insert(ppm)
        }
        #expect(levels.allSatisfy { (0...4).contains($0) }, "levels: \(levels.sorted())")
        #expect(levels.count >= 3, "CO should drift, saw \(levels.sorted())")
    }

    @Test func timelineTriggersMotionAndFlipsHeating() throws {
        let hub = makeHub()
        let motion = try #require(devices.first { $0.kind == "motion_sensor" }).entityId
        let thermostat = try #require(devices.first { $0.kind == "thermostat" }).entityId

        hub.advance(seconds: 5)
        #expect(hub.states[motion]?.state == "on")
        hub.advance(seconds: 10)
        #expect(hub.states[motion]?.state == "off")
        hub.advance(seconds: 35) // t = 50, 5 s into the second 45 s cycle
        #expect(hub.states[motion]?.state == "on")

        #expect(hub.states[thermostat]?.attributes["hvac_action"]?.stringValue == "heating")
        hub.advance(seconds: 75) // t = 125, second 2-minute phase
        #expect(hub.states[thermostat]?.attributes["hvac_action"]?.stringValue == "idle")
        hub.advance(seconds: 120) // t = 245, third phase
        #expect(hub.states[thermostat]?.attributes["hvac_action"]?.stringValue == "heating")
    }

    @Test func unknownServiceThrows() async throws {
        let hub = makeHub()
        let id = try #require(devices.first { $0.kind == "garage_door" }).entityId
        await #expect(throws: HAClientError.self) {
            try await hub.callService("cover", "explode", entityId: id)
        }
    }
}

@MainActor
private final class Recorder {
    var items: [(state: String, position: Double)] = []
}

@MainActor
struct TwinSchemeHandlerTests {
    @Test func servesFilesInsideTheFolderOnly() throws {
        let root = FileManager.default.temporaryDirectory.appending(path: "twin-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: root.appending(path: "assets"), withIntermediateDirectories: true)
        try Data("<html></html>".utf8).write(to: root.appending(path: "index.html"))
        try Data([0x67, 0x6C, 0x54, 0x46]).write(to: root.appending(path: "assets/car.glb"))
        defer { try? FileManager.default.removeItem(at: root) }

        let handler = TwinSchemeHandler(root: root)
        let url = { (s: String) in URL(string: s)! }
        #expect(handler.fileURL(for: url("homedt://twin/index.html"))?.lastPathComponent == "index.html")
        #expect(handler.fileURL(for: url("homedt://twin/"))?.lastPathComponent == "index.html")
        #expect(handler.fileURL(for: url("homedt://twin/assets/car.glb"))?.lastPathComponent == "car.glb")
        #expect(handler.fileURL(for: url("homedt://twin/missing.js")) == nil)
        #expect(handler.fileURL(for: url("homedt://twin/../../etc/hosts")) == nil)
        #expect(handler.fileURL(for: url("homedt://other/index.html")) == nil)
    }

    @Test func mimeTypes() {
        let expected = [
            "html": "text/html", "js": "text/javascript", "css": "text/css", "json": "application/json",
            "glb": "model/gltf-binary", "ktx2": "image/ktx2", "wasm": "application/wasm",
            "png": "image/png", "jpg": "image/jpeg", "hdr": "image/vnd.radiance",
        ]
        for (ext, mime) in expected {
            #expect(TwinSchemeHandler.mimeType(forExtension: ext).hasPrefix(mime), "\(ext)")
        }
    }
}
