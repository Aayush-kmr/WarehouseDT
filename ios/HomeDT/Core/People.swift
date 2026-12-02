import Foundation
import Observation
import SwiftUI

// People and avatars (design.md 11, contracts/people.json, bridge 1.4). The twin owns the avatars and picks
// activities; the app tells it who is here (`people`) and shows what it hears back (`personActivity`).

// MARK: - Contract

/// contracts/people.json. Field names follow the contract.
struct PeopleFile: Codable, Sendable {
    var version: Int
    var people: [Person]
    var spots: [Spot]
    var activities: [Activity]

    struct Person: Codable, Identifiable, Equatable, Sendable {
        var id: String
        var name: String
        var personEntity: String
        var activityEntity: String
        var ghostEntity: String
        var homeSpot: String
        var markerColor: String

        enum CodingKeys: String, CodingKey {
            case id, name
            case personEntity = "person_entity"
            case activityEntity = "activity_entity"
            case ghostEntity = "ghost_entity"
            case homeSpot = "home_spot"
            case markerColor = "marker_color"
        }

        /// `#A259FF` as a color.
        var color: Color {
            let hex = UInt32(markerColor.trimmingCharacters(in: ["#"]), radix: 16) ?? 0xA259FF
            return Color(rgb: RGB(hex: hex))
        }

        var initial: String { String(name.prefix(1)) }
    }

    struct Spot: Codable, Equatable, Sendable {
        var id: String
        var position: [Double]
    }

    struct Activity: Codable, Identifiable, Equatable, Sendable {
        var id: String
        var label: String
        var who: [String]
        var spots: [String]
        var needs: String?
    }

    static let empty = PeopleFile(version: 1, people: [], spots: [], activities: [])

    /// The bundled contract.
    static let bundled: PeopleFile = {
        guard let url = Bundle.main.url(forResource: "people", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let file = try? JSONDecoder().decode(PeopleFile.self, from: data) else { return .empty }
        return file
    }()

    func person(_ id: String) -> Person? { people.first { $0.id == id } }
    func activity(_ id: String) -> Activity? { activities.first { $0.id == id } }

    /// What the long-press picker offers this person (design.md 11.5), in the design's order, only activities
    /// the contract lets them do. "Automatic" (nil) comes first and isn't listed here.
    func pickerActivities(for personId: String) -> [Activity] {
        let order = ["coding", "working", "gaming", "watching_tv", "fixing_car", "chilling"]
        return order.compactMap { id in activities.first { $0.id == id && $0.who.contains(personId) } }
    }
}

// MARK: - Presence

/// One person as the app and the twin see them: the bridge `people` entry (1.4) plus what the twin last said.
struct PersonStatus: Equatable, Sendable {
    var id: String
    /// Their person entity is in the warehouse zone. Only "here or not" leaves the hub, never a location.
    var present: Bool
    /// Ghost mode: everyone sees them as away.
    var ghost: Bool
    /// The activity they set by long-press, or nil for automatic.
    var override: String?
    /// When they arrived (the person entity's `last_changed`), ISO 8601, while present.
    var since: String?

    /// What everyone else sees: here only if present and not in Ghost mode.
    var shownHere: Bool { present && !ghost }

    var sinceDate: Date? {
        guard let since else { return nil }
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.date(from: since) ?? ISO8601DateFormatter().date(from: since)
    }
}

enum Presence {
    /// Activity entity values that mean "let the twin decide".
    static let automatic = "automatic"

    /// Reads one person from the hub's states. `zoneName` is the warehouse zone's display name: a person entity's
    /// state is that name while they're inside it.
    static func status(of person: PeopleFile.Person, states: [String: HAEntityState], zoneName: String,
                       activities: [PeopleFile.Activity]) -> PersonStatus {
        let entity = states[person.personEntity]
        let present = entity.map { isInZone($0.state, zoneName: zoneName) } ?? false
        let ghost = states[person.ghostEntity]?.state == "on"
        let raw = states[person.activityEntity]?.state
        // Only an activity this person may do counts; "automatic", unknown or unavailable means none.
        let override = raw.flatMap { value in
            activities.first { $0.id == value && $0.who.contains(person.id) }?.id
        }
        return PersonStatus(id: person.id, present: present, ghost: ghost, override: override,
                            since: present ? entity?.lastChanged : nil)
    }

    static func isInZone(_ state: String, zoneName: String) -> Bool {
        let s = state.lowercased()
        return s == zoneName.lowercased() || s == "warehouse"
    }

    /// The warehouse zone's name from the hub, or "Warehouse".
    static func zoneName(_ states: [String: HAEntityState]) -> String {
        WarehouseZone(states[WarehouseZone.entityId])?.name ?? "Warehouse"
    }

    /// The person whose person entity belongs to the signed-in Home Assistant user (`user_id`).
    static func me(_ people: [PeopleFile.Person], states: [String: HAEntityState], userId: String?) -> PeopleFile.Person? {
        guard let userId, !userId.isEmpty else { return nil }
        return people.first { states[$0.personEntity]?.attributes["user_id"]?.stringValue == userId }
    }

    /// Only the signed-in person can set their own activity or Ghost mode.
    static func canEdit(_ personId: String, me: PeopleFile.Person?) -> Bool { me?.id == personId }
}

// MARK: - Model

/// What the twin last said one avatar is doing (`personActivity`, 1.4).
struct AvatarActivity: Equatable, Sendable {
    var activity: String
    var spot: String?
    var with: String?
}

/// People for the UI: presence from the hub, activities from the twin, and the writes for your own override and
/// Ghost mode.
@MainActor
@Observable
final class PeopleModel {
    let contract: PeopleFile
    private(set) var statuses: [PersonStatus] = []
    private(set) var activities: [String: AvatarActivity] = [:]
    /// The signed-in user's person, if their Home Assistant user is linked to one.
    private(set) var me: PeopleFile.Person?

    @ObservationIgnored private weak var session: Session?
    @ObservationIgnored private var listener: UUID?
    @ObservationIgnored private weak var listenedHub: (any HomeHub)?
    /// Sends the bridge `people` message.
    @ObservationIgnored var onChange: (([PersonStatus]) -> Void)?

    init(contract: PeopleFile = .bundled) {
        self.contract = contract
    }

    var people: [PeopleFile.Person] { contract.people }

    /// Every entity people depend on, so the bridge and the hub listener know what to watch.
    var entities: Set<String> {
        var ids: Set<String> = [WarehouseZone.entityId]
        for p in people { ids.formUnion([p.personEntity, p.activityEntity, p.ghostEntity]) }
        return ids
    }

    func bind(_ session: Session) {
        self.session = session
        if let listener, let listenedHub { listenedHub.removeListener(listener) }
        listenedHub = session.hub
        let watched = entities
        listener = session.hub.addListener { [weak self] event in
            guard let self else { return }
            switch event {
            case .changed(let s) where watched.contains(s.entityId): self.refresh()
            case .removed(let id) where watched.contains(id): self.refresh()
            case .reset: self.refresh()
            default: break
            }
        }
        refresh()
    }

    /// Re-reads presence, Ghost mode and overrides; tells the twin if anything changed.
    func refresh() {
        guard let session else { return }
        let states = session.hub.states
        let zone = Presence.zoneName(states)
        let next = people.map { Presence.status(of: $0, states: states, zoneName: zone, activities: contract.activities) }
        let nextMe = Presence.me(people, states: states, userId: session.hub.userId)
        if nextMe != me { me = nextMe }
        guard next != statuses else { return }
        for s in next where !s.present {
            // Away: no activities (11.2).
            activities.removeValue(forKey: s.id)
        }
        statuses = next
        onChange?(next)
    }

    func status(_ id: String) -> PersonStatus? { statuses.first { $0.id == id } }
    func person(_ id: String) -> PeopleFile.Person? { contract.person(id) }

    /// Someone is here (not in Ghost mode): the peek strip shows the faces.
    var anyoneHere: Bool { statuses.contains { $0.shownHere } }

    func isMe(_ id: String) -> Bool { me?.id == id }

    /// The twin's `personActivity`.
    func avatarStarted(id: String, activity: String, spot: String?, with: String?) {
        guard contract.person(id) != nil else { return }
        let next = AvatarActivity(activity: activity, spot: spot, with: with)
        if activities[id] != next { activities[id] = next }
    }

    // MARK: Writes (your own only)

    /// Sets your activity (nil for automatic): `input_select.select_option` on your `activity_entity`, so both
    /// phones agree. Refuses anyone else's.
    func setOverride(_ activity: String?, for personId: String) async throws {
        guard let session, Presence.canEdit(personId, me: me), let p = person(personId) else { throw PeopleError.notYours }
        try await session.hub.callService("input_select", "select_option", entityId: p.activityEntity,
                                          data: ["option": .string(activity ?? Presence.automatic)])
    }

    /// Your Ghost mode: `input_boolean.turn_on` or `turn_off` on your `ghost_entity`. Refuses anyone else's.
    func setGhost(_ on: Bool, for personId: String) async throws {
        guard let session, Presence.canEdit(personId, me: me), let p = person(personId) else { throw PeopleError.notYours }
        try await session.hub.callService("input_boolean", on ? "turn_on" : "turn_off", entityId: p.ghostEntity)
    }

    // MARK: Copy

    /// "Fixing the M5 · here since 2:14 PM", "Here since 2:14 PM" or "Away" (design.md 11.5), as others see it.
    /// Your own card shows Ghost mode instead of hiding you from yourself.
    func statusLine(_ id: String, session: Session) -> String {
        guard let s = status(id) else { return "Away" }
        let mine = isMe(id)
        guard s.present, !s.ghost || mine else { return "Away" }
        var parts: [String] = []
        if s.ghost { parts.append("Ghost mode") }
        if let doing = doingLine(id, session: session) { parts.append(doing) }
        if let d = s.sinceDate {
            let since = "since \(d.formatted(date: .omitted, time: .shortened))"
            parts.append(parts.isEmpty ? "Here \(since)" : "here \(since)")
        } else if parts.isEmpty {
            parts.append("Here now")
        }
        return parts.joined(separator: " · ")
    }

    /// What they're doing in a few words, from the twin (or their override until the twin says).
    func doingLine(_ id: String, session: Session) -> String? {
        let a = activities[id]
        guard let activityId = a?.activity ?? status(id)?.override else { return nil }
        var line: String
        switch activityId {
        case "fixing_car":
            line = Self.carName(spot: a?.spot).map { "Fixing the \($0)" } ?? "Fixing a car"
        case "gaming":
            line = session.info(kind: "game_console")?.gameTitle.map { "Playing \($0)" } ?? "Gaming"
        default:
            line = contract.activity(activityId)?.label ?? activityId.replacingOccurrences(of: "_", with: " ").capitalized
        }
        if let other = a?.with.flatMap(person) { line += " with \(other.name)" }
        return line
    }

    /// The car at a `car_N_side` spot (contracts/layout.json parking).
    static func carName(spot: String?) -> String? {
        guard let spot, spot.hasPrefix("car_"), spot.hasSuffix("_side") else { return nil }
        let car = String(spot.dropLast("_side".count))
        return LayoutFile.bundled.carNames[car]
    }
}

enum PeopleError: Error {
    /// Only the signed-in person can change their own activity or Ghost mode.
    case notYours
}

/// The parts of contracts/layout.json the app reads: which car stands in which bay.
struct LayoutFile: Decodable, Sendable {
    struct Bay: Decodable, Sendable {
        var id: String
        var model: String?
    }

    var parking: [Bay]

    static let bundled: LayoutFile = {
        guard let url = Bundle.main.url(forResource: "layout", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let file = try? JSONDecoder().decode(LayoutFile.self, from: data) else { return LayoutFile(parking: []) }
        return file
    }()

    /// Bay id to a short car name ("M5", "Taycan").
    var carNames: [String: String] {
        var out: [String: String] = [:]
        for bay in parking {
            guard let m = bay.model else { continue }
            out[bay.id] = Self.shortNames[m] ?? m.split(separator: "_").last.map { $0.capitalized }
        }
        return out
    }

    private static let shortNames = [
        "bmw_m5": "M5", "bmw_x5": "X5", "porsche_taycan": "Taycan", "lamborghini_revuelto": "Revuelto",
    ]
}
