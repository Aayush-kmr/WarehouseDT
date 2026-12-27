import Foundation
import Observation
import UIKit

enum HubStatus: Equatable, Sendable {
    case idle, connecting, connected
    case failed(String)
}

enum HubEvent: Sendable {
    case changed(HAEntityState)
    case removed(String)
    case reset([HAEntityState])
    /// A hub event the app subscribed to (for example `homedt_garage_refused`), with its data.
    case fired(String, JSONValue)
}

/// One point of a numeric history series.
struct HistoryPoint: Equatable, Sendable {
    var date: Date
    var value: Double
}

/// Anything that serves Home Assistant entity states and takes service calls:
/// the live `HAClient`, or `DemoHub` for running with no hub.
@MainActor
protocol HomeHub: AnyObject, Observable, Sendable {
    var status: HubStatus { get }
    var states: [String: HAEntityState] { get }
    /// Round trip of the last websocket ping, in milliseconds.
    var latencyMs: Int? { get }
    /// The signed-in user's Home Assistant ID, once known.
    var userId: String? { get }
    func start()
    func stop()
    /// Reconnect now instead of waiting for the next backoff step.
    func retry()
    /// The app came to the foreground: make sure the connection is really alive.
    func wake()
    @discardableResult func addListener(_ fn: @escaping (HubEvent) -> Void) -> UUID
    func removeListener(_ id: UUID)
    func callService(_ domain: String, _ service: String, entityId: String, data: [String: JSONValue]) async throws
    /// Numeric history of one entity over the last `hours`, oldest first.
    func history(_ entityId: String, hours: Int) async throws -> [HistoryPoint]
    /// The latest camera frame.
    func snapshot(_ entityId: String) async -> UIImage?
}

extension HomeHub {
    func wake() {}

    func callService(_ domain: String, _ service: String, entityId: String) async throws {
        try await callService(domain, service, entityId: entityId, data: [:])
    }
}
