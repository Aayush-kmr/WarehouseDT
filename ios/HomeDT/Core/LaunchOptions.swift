import Foundation

/// Launch arguments that change how the app starts.
///   -demo           run on DemoHub with no hub and no sign-in
///   -uitest         deterministic start for UI tests: ignore saved tokens, settings and device positions
///   -realhub        UI test against the signed-in real hub: test markers on, saved session kept
///   -open <entity>  (DEBUG) open that entity's control card on the Warehouse tab at launch
///   -focus <device> (DEBUG) fly the twin camera to that device once it loads, so tests can tap it at the center
enum LaunchOptions {
    static let arguments = ProcessInfo.processInfo.arguments
    static let demo = arguments.contains("-demo")
    static let uiTest = arguments.contains("-uitest")
    static let realHub = arguments.contains("-realhub")
    /// Invisible accessibility markers that UI tests wait on (for example, the twin's `ready`).
    static let testMarkers = uiTest || realHub
    static let openEntity = value(after: "-open")
    static let focusDevice = value(after: "-focus")

    private static func value(after flag: String) -> String? {
        guard let i = arguments.firstIndex(of: flag), arguments.indices.contains(i + 1) else { return nil }
        return arguments[i + 1]
    }
}
