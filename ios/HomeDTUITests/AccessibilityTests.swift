import XCTest

/// Walks every tab, every device card and the Settings sheet, and fails on any button or control
/// with an empty accessibility label (scripts/check.sh).
@MainActor
final class AccessibilityTests: XCTestCase {
    private static let controlTypes: Set<XCUIElement.ElementType> = [
        .button, .switch, .toggle, .slider, .textField, .secureTextField, .segmentedControl, .stepper, .link, .menuButton,
    ]

    private var problems: [String] = []

    func testEveryControlHasALabel() throws {
        let app = App.launch()
        App.waitForTwin(app, settle: 1.5)

        for tab in ["Devices", "Glow", "Moods", "Climate"] {
            App.tab(tab, in: app)
            if tab == "Climate" { App.dragSheet(app, toY: 106) }
            audit(app, where: "\(tab) tab")
        }

        App.tab("Devices", in: app)
        App.dragSheet(app, toY: 106)
        let devices = ["tv", "soundbar", "tv_stand_strip", "man_cave_light", "tv_stand_sensor", "parking_light_left",
                       "parking_light_right", "garage_door", "garage_camera", "parking_motion", "thermostat"]
        for id in devices {
            let row = app.buttons["row.\(id)"]
            XCTAssertTrue(row.waitForExistence(timeout: 5), "no row for \(id)")
            if !row.isHittable { app.swipeUp() }
            row.tap()
            XCTAssertTrue(app.buttons["card.close"].waitForExistence(timeout: 5), "\(id) card didn't open")
            App.settle(0.8)
            audit(app, where: "\(id) card")
            app.buttons["card.close"].tap()
            App.settle(0.8)
        }

        app.buttons["Account and settings"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Sign out"].waitForExistence(timeout: 5))
        App.settle(0.6)
        audit(app, where: "Settings")

        XCTAssertTrue(problems.isEmpty, "Controls with no accessibility label:\n" + problems.joined(separator: "\n"))
    }

    private func audit(_ app: XCUIApplication, where place: String) {
        guard let root = try? app.snapshot() else { XCTFail("no snapshot at \(place)"); return }
        // iOS nests the system switch inside each Toggle; VoiceOver reads the labelled toggle, so a control
        // inside a labelled control is covered by it.
        var stack: [(XCUIElementSnapshot, Bool)] = [(root, false)]
        while let (e, insideLabelled) = stack.popLast() {
            let isControl = Self.controlTypes.contains(e.elementType)
            let labelled = !e.label.trimmingCharacters(in: .whitespaces).isEmpty
            stack.append(contentsOf: e.children.map { ($0, insideLabelled || (isControl && labelled)) })
            guard isControl, !insideLabelled, e.frame.width > 1, e.frame.height > 1 else { continue }
            if !labelled {
                problems.append("\(place): \(e.elementType.rawValue) id='\(e.identifier)' frame=\(e.frame)")
            }
        }
    }
}
