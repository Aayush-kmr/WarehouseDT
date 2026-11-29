import UIKit
import UserNotifications

/// Apple push and notification actions (design.md 10.3). The hub's push relay sends the alerts;
/// Close and Keep open run here without opening the app.
final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        center.setNotificationCategories(PushCenter.categories)
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        let hex = deviceToken.map { String(format: "%02x", $0) }.joined()
        MainActor.assumeIsolated { PushCenter.shared.tokenArrived(hex) }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        // No push entitlement yet (Personal Team) or no network: the app registers without a push token.
        MainActor.assumeIsolated { PushCenter.shared.tokenArrived(nil) }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async
        -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let id = response.actionIdentifier
        guard let action = GarageNotificationAction(actionId: id) else { return }
        await PushCenter.shared.run(action, actionId: id)
    }
}

/// Holds the APNs token and hands notification actions to the signed-in session, waiting for it on a cold launch.
@MainActor
final class PushCenter {
    static let shared = PushCenter()

    /// The categories the hub's relay sets from a notification's `data.actions` (contract request in the report).
    nonisolated static var categories: Set<UNNotificationCategory> {
        func action(_ a: GarageNotificationAction) -> UNNotificationAction {
            UNNotificationAction(identifier: a.rawValue, title: a.title, options: a == .close ? [.destructive] : [])
        }
        return [
            UNNotificationCategory(identifier: "HOMEDT_GARAGE_CLOSE", actions: [action(.close)], intentIdentifiers: []),
            UNNotificationCategory(identifier: "HOMEDT_GARAGE_KEEP_OPEN", actions: [action(.keepOpen)], intentIdentifiers: []),
            UNNotificationCategory(identifier: "HOMEDT_GARAGE", actions: [action(.keepOpen), action(.close)], intentIdentifiers: []),
        ]
    }

    private(set) var token: String?
    /// Set by the session: the token changed (or registration failed: nil).
    var onToken: ((String?) -> Void)?
    /// Set by the session: runs a notification action. Returns when the hub has it.
    var onAction: ((GarageNotificationAction, String) async -> Void)?
    private var waiting: [(GarageNotificationAction, String)] = []

    func tokenArrived(_ token: String?) {
        if token != nil || self.token == nil { self.token = token }
        onToken?(self.token)
    }

    func attach(token: @escaping (String?) -> Void, action: @escaping (GarageNotificationAction, String) async -> Void) {
        onToken = token
        onAction = action
        let queued = waiting
        waiting = []
        Task { for (a, id) in queued { await action(a, id) } }
    }

    func run(_ action: GarageNotificationAction, actionId: String) async {
        if let onAction { await onAction(action, actionId) } else { waiting.append((action, actionId)) }
    }

    /// After sign-in (10.3): notifications first, then Apple push. Location comes next, from the garage.
    func requestPermission() async {
        let center = UNUserNotificationCenter.current()
        let granted = (try? await center.requestAuthorization(options: [.alert, .sound, .badge])) ?? false
        if granted { UIApplication.shared.registerForRemoteNotifications() } else { tokenArrived(nil) }
    }
}
