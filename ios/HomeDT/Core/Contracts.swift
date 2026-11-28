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

/// Loads the bundled contracts. Device positions edited in the app are saved to Application Support
/// and take precedence over the bundled file.
enum Contracts {
    private static var savedURL: URL {
        URL.applicationSupportDirectory.appending(path: "devices.json")
    }

    static func loadDevices(includeSaved: Bool = true) -> [Device] {
        if includeSaved, let data = try? Data(contentsOf: savedURL), let file = try? JSONDecoder().decode(DeviceFile.self, from: data) {
            return file.devices
        }
        guard let url = Bundle.main.url(forResource: "devices", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let file = try? JSONDecoder().decode(DeviceFile.self, from: data) else { return [] }
        return file.devices
    }

    static func saveDevices(_ devices: [Device]) {
        try? FileManager.default.createDirectory(at: URL.applicationSupportDirectory, withIntermediateDirectories: true)
        if let data = try? JSONEncoder().encode(DeviceFile(version: 1, devices: devices)) {
            try? data.write(to: savedURL, options: .atomic)
        }
    }

    static func clearSavedDevices() {
        try? FileManager.default.removeItem(at: savedURL)
    }

    static func devOverrides() -> [String: String] {
        struct File: Decodable { let overrides: [String: String] }
        guard let url = Bundle.main.url(forResource: "devices.dev", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let file = try? JSONDecoder().decode(File.self, from: data) else { return [:] }
        return file.overrides
    }
}
