import Foundation

/// A device from contracts/devices.json. Field names follow the contract.
struct Device: Codable, Identifiable, Equatable, Sendable {
    var id: String
    var name: String
    var kind: String
    var entityId: String
    var related: [String: String]?
    var zone: String?
    var position: [Double]
    var facing: [Double]?
    var length: Double?
    var axis: String?
    var placeholder: Bool?

    enum CodingKeys: String, CodingKey {
        case id, name, kind, related, zone, position, facing, length, axis, placeholder
        case entityId = "entity_id"
    }
}

struct DeviceFile: Codable, Sendable {
    var version: Int
    var devices: [Device]
}

/// Loads the bundled contracts. Device positions moved in the app (Place devices) are saved to Application Support
/// as positions only, laid over the bundled devices, so devices added to the contract later still appear.
enum Contracts {
    private static var savedURL: URL {
        URL.applicationSupportDirectory.appending(path: "devices.json")
    }

    static func bundledDevices() -> [Device] {
        guard let url = Bundle.main.url(forResource: "devices", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let file = try? JSONDecoder().decode(DeviceFile.self, from: data) else { return [] }
        return file.devices
    }

    static func loadDevices(includeSaved: Bool = true) -> [Device] {
        var devices = bundledDevices()
        guard includeSaved else { return devices }
        let saved = savedPositions()
        for i in devices.indices {
            if let p = saved[devices[i].id], p.count == 3 {
                devices[i].position = p
                devices[i].placeholder = false
            }
        }
        return devices
    }

    /// Device id to the position the user gave it. Reads both this format and the full device file of Round 5.
    static func savedPositions() -> [String: [Double]] {
        guard let data = try? Data(contentsOf: savedURL) else { return [:] }
        if let file = try? JSONDecoder().decode(SavedPositions.self, from: data) { return file.positions }
        guard let old = try? JSONDecoder().decode(DeviceFile.self, from: data) else { return [:] }
        let bundled = Dictionary(bundledDevices().map { ($0.id, $0.position) }, uniquingKeysWith: { a, _ in a })
        return Dictionary(old.devices.filter { bundled[$0.id] != nil && bundled[$0.id] != $0.position }.map { ($0.id, $0.position) },
                          uniquingKeysWith: { a, _ in a })
    }

    /// Saves the positions that differ from the contract.
    static func saveDevices(_ devices: [Device]) {
        let bundled = Dictionary(bundledDevices().map { ($0.id, $0.position) }, uniquingKeysWith: { a, _ in a })
        let moved = Dictionary(devices.filter { bundled[$0.id] != $0.position }.map { ($0.id, $0.position) }, uniquingKeysWith: { a, _ in a })
        try? FileManager.default.createDirectory(at: URL.applicationSupportDirectory, withIntermediateDirectories: true)
        if let data = try? JSONEncoder().encode(SavedPositions(version: 2, positions: moved)) {
            try? data.write(to: savedURL, options: .atomic)
        }
    }

    static func clearSavedDevices() {
        try? FileManager.default.removeItem(at: savedURL)
    }

    private struct SavedPositions: Codable {
        var version: Int
        var positions: [String: [Double]]
    }

    static func devOverrides() -> [String: String] {
        struct File: Decodable { let overrides: [String: String] }
        guard let url = Bundle.main.url(forResource: "devices.dev", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let file = try? JSONDecoder().decode(File.self, from: data) else { return [:] }
        return file.overrides
    }
}
