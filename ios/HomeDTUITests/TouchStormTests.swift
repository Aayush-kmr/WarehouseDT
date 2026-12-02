import XCTest

/// Repro for the touch abort (`insertObject:atIndex:` nil in `-[UIGestureRecognizer _delayTouchesForEvent:inPhase:]`):
/// fast taps, drags, pinches, twists and long presses over the model, the pins, the sheet, the tab bar and the
/// garage slide, while the app itself (`-touchStorm`) switches tabs, detents, cards, 2D and banners and reloads the
/// twin at random. `-touchProbe` counts recognizers removed while they hold a touch; the test fails on any that
/// delays touches (UIKit aborts on those), or if the app dies.
///
/// Rounds come from HOMEDT_STORM_ROUNDS (default 2, for check.sh); scripts/touch-storm.sh runs 200 on the phone.
/// The app is relaunched every HOMEDT_STORM_PER_LAUNCH rounds (default 10), so the launch path is covered too.
@MainActor
final class TouchStormTests: XCTestCase {
    private var rng = SystemRandomNumberGenerator()

    func testTouchStorm() throws {
        let env = ProcessInfo.processInfo.environment
        let rounds = Int(env["HOMEDT_STORM_ROUNDS"] ?? "") ?? 2
        let perLaunch = max(1, Int(env["HOMEDT_STORM_PER_LAUNCH"] ?? "") ?? 10)
        let gestures = Int(env["HOMEDT_STORM_GESTURES"] ?? "") ?? 24
        // HOMEDT_STORM_ARGS replaces the app's side: "" for gestures only, "-touchStorm -stormNoReload".
        let extra = (env["HOMEDT_STORM_ARGS"] ?? "-touchStorm").split(separator: " ").map(String.init)
        var app = XCUIApplication()
        for round in 1...rounds {
            if (round - 1) % perLaunch == 0 {
                app = App.launch(["-touchProbe"] + extra, appDefault: true)
                // Touches while the app starts: the loading state, the twin's first load, the pins popping.
                for _ in 0..<6 { gesture(app) }
                XCTAssertTrue(app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'pin.'")).firstMatch
                    .waitForExistence(timeout: 40), "the model never showed its pins")
            }
            for _ in 0..<gestures { gesture(app) }
            let alive = app.state == .runningForeground
            let hazards = alive ? hazardCount(app) : (count: -1, all: -1, twin: -1, last: "app not running")
            print("HOMEDT_STORM_ROUND \(round) alive=\(alive) risky=\(hazards.count) hazards=\(hazards.all) twin=\(hazards.twin) \(hazards.last)")
            fflush(stdout)
            XCTAssertTrue(alive, "the app died in round \(round)")
            if !alive { return }
            // HOMEDT_STORM_KEEP_GOING=1 (crash hunting): carry on past hazards until the app dies.
            if env["HOMEDT_STORM_KEEP_GOING"] == "1" { continue }
            XCTAssertEqual(hazards.count, 0, "a recognizer that delays touches was removed while holding one: \(hazards.last)")
            if hazards.count > 0 { return }
        }
    }

    /// Risky hazards (the recognizer delays touches, so UIKit would abort on it), all hazards, the twin's
    /// recognizers that left the window at all, the last hazard.
    private func hazardCount(_ app: XCUIApplication) -> (count: Int, all: Int, twin: Int, last: String) {
        guard let v = screen(app).hazards else { return (0, 0, 0, "no marker") }
        let parts = v.split(separator: " ", maxSplits: 3).map(String.init)
        func int(_ i: Int) -> Int { parts.count > i ? Int(parts[i].replacingOccurrences(of: "twin=", with: "")) ?? 0 : 0 }
        return (int(0), int(1), int(2), parts.count > 3 ? parts[3] : "")
    }

    // MARK: - Gestures

    /// What one accessibility snapshot shows. Elements come and go faster than XCTest resolves queries while the
    /// app storms, so every gesture reads one snapshot and then touches coordinates only.
    private struct Screen {
        var size = CGSize(width: 393, height: 852)
        var sheetTop: CGFloat?
        var pins: [CGPoint] = []
        var slide: CGRect?
        var hazards: String?
    }

    private func screen(_ app: XCUIApplication) -> Screen {
        var s = Screen()
        func ok(_ r: CGRect) -> Bool { !r.isNull && [r.minX, r.minY, r.width, r.height].allSatisfy(\.isFinite) && r.width > 0 }
        func walk(_ e: XCUIElementSnapshot) {
            switch e.identifier {
            case "sheet.title" where ok(e.frame): s.sheetTop = min(s.sheetTop ?? .infinity, e.frame.minY - 20)
            case "garage.slide" where ok(e.frame) && e.frame.width > 40: s.slide = e.frame
            case "touch.hazards": s.hazards = e.value as? String
            case let id where id.hasPrefix("pin.") && ok(e.frame): s.pins.append(CGPoint(x: e.frame.midX, y: e.frame.midY))
            default: break
            }
            e.children.forEach(walk)
        }
        if let root = try? app.snapshot() {
            if ok(root.frame) { s.size = root.frame.size }
            walk(root)
        }
        return s
    }

    private func gesture(_ app: XCUIApplication) {
        let s = screen(app)
        let size = s.size
        // A card header has no `sheet.title`: then the sheet is somewhere in the lower half.
        let sheetTop = max(200, s.sheetTop ?? size.height * 0.55)
        func model() -> CGPoint {
            CGPoint(x: .random(in: 30...(size.width - 30), using: &rng), y: .random(in: 90...max(100, sheetTop - 20), using: &rng))
        }
        func at(_ p: CGPoint) -> XCUICoordinate { App.point(app, p.x, p.y) }
        let short: TimeInterval = 0.02
        // Two-finger gestures go to the window, centered: the model at peek, the sheet at half and full.
        let window = app.windows.firstMatch
        switch Int.random(in: 0..<14, using: &rng) {
        case 0: at(model()).tap()
        case 1: at(model()).doubleTap()
        case 2: at(model()).press(forDuration: short, thenDragTo: at(model()), withVelocity: .fast, thenHoldForDuration: 0)
        case 3: at(model()).press(forDuration: 0.7)
        case 4:
            let out = Bool.random(using: &rng)
            window.pinch(withScale: out ? 1.7 : 0.6, velocity: out ? 2 : -2)
        case 5:
            let r = CGFloat.random(in: 0.2...0.8, using: &rng) * (Bool.random(using: &rng) ? 1 : -1)
            window.rotate(r, withVelocity: r > 0 ? 2 : -2)
        case 6: window.pinch(withScale: 1.3, velocity: 8)
        case 7, 8:
            // A pin: tap it, or press and slide off it while the camera and pins move.
            guard let p = s.pins.randomElement(using: &rng) else { return }
            if Bool.random(using: &rng) { at(p).tap() } else {
                at(p).press(forDuration: 0.25, thenDragTo: at(model()), withVelocity: .fast, thenHoldForDuration: 0)
            }
        case 9, 10:
            // The sheet: from its header or its content, up or down, fast or slow.
            let x = CGFloat.random(in: 60...(size.width - 60), using: &rng)
            let y = min(size.height - 140, sheetTop + .random(in: 14...120, using: &rng))
            let to = CGFloat.random(in: 140...(size.height - 160), using: &rng)
            at(CGPoint(x: x, y: y)).press(forDuration: short, thenDragTo: at(CGPoint(x: x, y: to)),
                                          withVelocity: Bool.random(using: &rng) ? .fast : .slow, thenHoldForDuration: 0)
        case 11:
            // The tab bar: a tap, or a press dragged up onto the sheet.
            let x = CGFloat.random(in: 40...(size.width - 40), using: &rng), y = size.height - 50
            if Bool.random(using: &rng) { at(CGPoint(x: x, y: y)).tap() } else {
                at(CGPoint(x: x, y: y)).press(forDuration: 0.1, thenDragTo: at(CGPoint(x: x, y: y - 200)), withVelocity: .fast, thenHoldForDuration: 0)
            }
        case 12:
            // The garage slide, never far enough to open (that would ask for Face ID).
            guard let f = s.slide else { return }
            at(CGPoint(x: f.minX + f.height / 2, y: f.midY)).press(forDuration: 0.1,
                thenDragTo: at(CGPoint(x: f.minX + f.width * .random(in: 0.2...0.5, using: &rng), y: f.midY - .random(in: 0...60, using: &rng))),
                withVelocity: .fast, thenHoldForDuration: 0)
        default:
            // Quick taps anywhere: model, sheet, buttons.
            for _ in 0..<4 { at(CGPoint(x: .random(in: 20...(size.width - 20), using: &rng), y: .random(in: 70...(size.height - 110), using: &rng))).tap() }
        }
    }
}
