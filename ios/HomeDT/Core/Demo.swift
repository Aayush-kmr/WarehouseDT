import Foundation

/// The app's notion of "now". Fixed in UI test runs so "Updated 2 min ago" and "Snapshot 2:31 PM" match
/// run to run; the real clock otherwise.
enum AppClock {
    static let frozen: Date? = LaunchOptions.uiTest ? fixedDate : nil

    /// 28 Nov 2026, 2:31 PM local time.
    static let fixedDate: Date = {
        var c = DateComponents()
        c.year = 2026; c.month = 11; c.day = 28; c.hour = 14; c.minute = 31
        return Calendar.current.date(from: c) ?? Date(timeIntervalSince1970: 1_795_000_000)
    }()

    static var now: Date { frozen ?? Date() }
}

/// Known DemoHub states for repeatable screenshots and recordings (`-scenario <name>`).
enum DemoScenario: String, CaseIterable, Sendable {
    case coElevated = "co_elevated"
    case coDanger = "co_danger"
    case offline
    case reconnecting
    case garageOpening = "garage_opening"
    case garageOpen = "garage_open"
    case garageUnavailable = "garage_unavailable"
    case moodMovie = "mood_movie"
    case allOn = "all_on"
    case allOff = "all_off"
    /// CO climbs from good through elevated to danger, then recovers (recording).
    case coRise = "co_rise"
    /// The hub drops, the app shows offline, then reconnects (recording).
    case offlineReconnect = "offline_reconnect"
    /// Garage safety (design.md 10): the simulated phone is inside the zone (the default) or 2.4 km away.
    case garageNear = "garage_near"
    case garageAway = "garage_away"
    /// Inside the zone, but the hub refuses (its tracker check fails).
    case garageRefused = "garage_refused"
    /// Away, for the remote open flow.
    case garageRemote = "garage_remote"
    /// Location permission off.
    case garageNoPermission = "garage_no_permission"
    /// No fix arrives.
    case garageChecking = "garage_checking"
    /// People (design.md 11): both away; Sid away; Sid away then arriving after 9 s (recording); Aayush in Ghost
    /// mode; the PS5 playing a game.
    case peopleAway = "people_away"
    case sidAway = "sid_away"
    case sidArrives = "sid_arrives"
    case ghost
    case ps5Playing = "ps5_playing"
}

/// A stand-in for Home Assistant's login flow in Debug builds (`-demoAuth`), so the real sign-in screens
/// can be shown and screenshotted without a hub. Rules:
/// - a hub address containing "unreachable" fails to connect
/// - the password "wrong" is rejected
/// - every sign-in asks for a two-factor code; "000000" is rejected, any other 6 digits pass
enum DemoAuth {
    /// The display name the fake hub reports for every user. The app must never show it.
    static let displayName = "Demo Person"

    static func login(baseURL: URL, username: String, password: String) async throws -> LoginResult {
        try await Task.sleep(for: .milliseconds(400))
        if baseURL.absoluteString.contains("unreachable") { throw URLError(.cannotConnectToHost) }
        guard !username.isEmpty, password != "wrong" else { throw HAAuthError.invalidAuth }
        return .needsMFA(flowId: "demo-flow")
    }

    static func submitMFA(baseURL: URL, code: String) async throws -> LoginResult {
        try await Task.sleep(for: .milliseconds(400))
        guard code.count == 6, code != "000000" else { throw HAAuthError.invalidCode }
        return .success(HATokens(baseURL: baseURL, accessToken: "demo", refreshToken: "demo", expiresAt: .distantFuture))
    }
}
