import Foundation
import Observation

enum HubStatus: Equatable, Sendable {
    case idle, connecting, connected
    case failed(String)
}

enum HubEvent: Sendable {
    case changed(HAEntityState)
    case removed(String)
    case reset([HAEntityState])
}

/// Anything that serves Home Assistant entity states and takes service calls:
/// the live `HAClient`, or `DemoHub` for running with no hub.
@MainActor
protocol HomeHub: AnyObject, Observable {
    var status: HubStatus { get }
    var states: [String: HAEntityState] { get }
    func start()
    func stop()
    @discardableResult func addListener(_ fn: @escaping (HubEvent) -> Void) -> UUID
    func removeListener(_ id: UUID)
    func callService(_ domain: String, _ service: String, entityId: String, data: [String: JSONValue]) async throws
}

extension HomeHub {
    func callService(_ domain: String, _ service: String, entityId: String) async throws {
        try await callService(domain, service, entityId: entityId, data: [:])
    }
}
