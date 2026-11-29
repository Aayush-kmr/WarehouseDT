import XCTest

/// Drives the phases scripts/device-perf.sh measures on a real iPhone, with real touches: idle, orbit, sheet drag,
/// the party egg. The app runs with `-perf` (PerfProbe writes one sample a second) and the script records
/// Instruments alongside. Each phase prints `HOMEDT_PHASE <name> <start> <end>` in seconds since 1970, the same
/// clock as the samples. Skips unless HOMEDT_PERF is set.
@MainActor
final class PerfTests: XCTestCase {
    /// The party egg fires this long after the model shows (`-eggDelay`), lined up with the schedule below.
    private static let partyAt: TimeInterval = 40

    func testDevicePhases() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["HOMEDT_PERF"] == "1", "run via scripts/device-perf.sh")
        let app: XCUIApplication
        if ProcessInfo.processInfo.environment["HOMEDT_PERF_ATTACHED"] == "1" {
            // device-perf.sh PROFILE=1: Instruments launched the app under Time Profiler; drive that process.
            app = XCUIApplication(bundleIdentifier: "com.aayushkumar.homedt")
            app.activate()
        } else {
            app = XCUIApplication()
            app.launchArguments = ["-demo", "-perf", "-egg", "party", "-eggDelay", "\(Int(Self.partyAt))"]
            app.launch()
            App.allowSystemPrompt()
        }

        // The model is up once its pins pop (within half a second of `shown`).
        let pin = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'pin.'")).firstMatch
        XCTAssertTrue(pin.waitForExistence(timeout: 40), "the model never showed its pins")
        // Attached (PROFILE=1) the test can get here before the sheet is up.
        XCTAssertTrue(app.staticTexts["sheet.title"].waitForExistence(timeout: 20), "no sheet")
        let t0 = Date()
        let sheetTop = App.sheetTop(app)
        let width = app.frame.width

        phase("idle", until: t0 + 12) {}
        phase("orbit", until: t0 + 24) {
            // Back and forth across the model band, released fast so momentum runs too.
            let y = sheetTop * 0.55
            let a = App.clearOfPins(app, CGPoint(x: 40, y: y)), b = App.clearOfPins(app, CGPoint(x: width - 60, y: y + 20))
            App.pan(app, from: a, to: b, velocity: .fast)
            App.pan(app, from: b, to: a, velocity: .fast)
        }
        phase("sheet", until: t0 + 36) {
            App.dragSheet(app, toY: sheetTop - 280)
            App.dragSheet(app, toY: sheetTop)
        }
        phase("settle", until: t0 + Self.partyAt) {}
        phase("party", until: t0 + Self.partyAt + 11) {}
        phase("after", until: t0 + Self.partyAt + 17) {}
    }

    /// Twin experiments (scripts/device-perf.sh with TWIN_JS, a Debug build): the script switches the twin's
    /// passes and pixel ratio every 8 s and labels each sample; this holds the model at rest for one cycle of the
    /// variants, then orbits through a second.
    func testTwinVariants() throws {
        let env = ProcessInfo.processInfo.environment
        try XCTSkipUnless(env["HOMEDT_PERF"] == "1" && !(env["HOMEDT_TWIN_JS"] ?? "").isEmpty, "run via scripts/device-perf.sh with TWIN_JS")
        let app = XCUIApplication()
        app.launchArguments = ["-demo", "-perf"]
        app.launchEnvironment["HOMEDT_TWIN_JS"] = env["HOMEDT_TWIN_JS"]
        app.launch()
        App.allowSystemPrompt()
        let pin = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'pin.'")).firstMatch
        XCTAssertTrue(pin.waitForExistence(timeout: 40), "the model never showed its pins")
        let t0 = Date(), cycle = Double(env["HOMEDT_VARIANTS"] ?? "7")! * 8
        let y = App.sheetTop(app) * 0.55, width = app.frame.width
        phase("rest", until: t0 + cycle) {}
        phase("orbit", until: t0 + 2 * cycle) {
            let a = App.clearOfPins(app, CGPoint(x: 40, y: y)), b = App.clearOfPins(app, CGPoint(x: width - 60, y: y + 20))
            App.pan(app, from: a, to: b, velocity: .fast)
            App.pan(app, from: b, to: a, velocity: .fast)
        }
    }

    /// Repeats `body` until `end`, then prints the phase's wall-clock span.
    private func phase(_ name: String, until end: Date, _ body: () -> Void) {
        let start = Date()
        repeat { body(); if Date() < end { Thread.sleep(forTimeInterval: min(0.2, max(0, end.timeIntervalSinceNow))) } } while Date() < end
        print("HOMEDT_PHASE \(name) \(start.timeIntervalSince1970) \(Date().timeIntervalSince1970)")
        fflush(stdout)
    }
}
