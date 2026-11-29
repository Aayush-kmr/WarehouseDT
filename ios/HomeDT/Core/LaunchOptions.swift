import Foundation

/// Launch arguments that change how the app starts.
///   -demo               run on DemoHub with no hub and no sign-in
///   -uitest             deterministic start for UI tests: ignore saved tokens, settings and device positions,
///                       and freeze the demo timeline so screenshots match run to run
///   -realhub            UI test against the signed-in real hub: test markers on, saved session kept
///   -scenario <name>    put DemoHub into a known state (see `DemoScenario`)
///   -perf               sample frame rate, memory and the twin's stats to Documents/perf.jsonl (`PerfProbe`,
///                       scripts/device-perf.sh); with it, -egg and -eggDelay work in Release too
///   (DEBUG only)
///   -demoAuth           the sign-in screen talks to a fake hub (see `DemoAuth`), so login can be screenshotted
///   -resetUser          forget the remembered username before starting
///   -tab <tab>          start on devices, glow, moods or climate
///   -detent <d>         start the sheet at peek, half or full
///   -open <device id>   open that device's card at launch
///   -settings           open Settings at launch
///   -search <text>      open the Devices search with this text
///   -focus <device id>  fly the twin camera to that device once it loads
///   -holdLoading        keep the native loading state up (for the loading screenshot)
///   -holdFaceID         keep the garage in its Face ID confirming state (screenshot)
///   -skipNearCheck      turn off the app's own near check (layer 1) so a fix from outside reaches the hub and
///                       its refusal can be proven end to end (realhub.sh). Face ID still runs. Never in Release.
///   -holdChecking       keep the garage knob holding with its spinner while it looks for a fix (screenshot)
///   -loginStep connecting  hold the login connecting step (screenshot)
///   -reduceMotion       force the Reduce Motion fallbacks (same reason)
///   -reduceTransparency force the Reduce Transparency fallbacks (the simulator has no CLI switch for it)
///   -egg <name>         once the model shows, give the twin the input that triggers that easter egg
///                       (party: `shake`; the touch eggs are scripted by MotionScenarios)
///   -eggDelay <s>       wait this long after the model shows before the -egg input (default 1.5)
enum LaunchOptions {
    static let arguments = ProcessInfo.processInfo.arguments
    static let demo = arguments.contains("-demo")
    static let uiTest = arguments.contains("-uitest")
    static let realHub = arguments.contains("-realhub")
    /// Invisible accessibility markers that UI tests wait on (for example, the twin's `ready`).
    static let testMarkers = uiTest || realHub
    /// The app is hosting the unit tests: no permission prompts, no registration with the hub.
    static let unitTestHost = ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil
    static let scenario = value(after: "-scenario").flatMap(DemoScenario.init(rawValue:))
    static let perf = arguments.contains("-perf")

    #if DEBUG
    static let demoAuth = arguments.contains("-demoAuth")
    static let resetUser = arguments.contains("-resetUser")
    static let tab = value(after: "-tab").flatMap(AppTab.init(rawValue:))
    static let detent = value(after: "-detent").flatMap(SheetDetent.init(rawValue:))
    static let openDevice = value(after: "-open")
    static let openSettings = arguments.contains("-settings")
    static let search = value(after: "-search")
    static let focusDevice = value(after: "-focus")
    static let holdLoading = arguments.contains("-holdLoading")
    static let holdFaceID = arguments.contains("-holdFaceID")
    static let holdChecking = arguments.contains("-holdChecking")
    static let skipNearCheck = arguments.contains("-skipNearCheck")
    static let loginStep = value(after: "-loginStep")
    static let reduceTransparency = arguments.contains("-reduceTransparency")
    static let reduceMotion = arguments.contains("-reduceMotion")
    static let egg = value(after: "-egg")
    static let eggDelay = value(after: "-eggDelay").flatMap(Double.init) ?? 1.5
    #else
    static let demoAuth = false
    static let resetUser = false
    static let tab: AppTab? = nil
    static let detent: SheetDetent? = nil
    static let openDevice: String? = nil
    static let openSettings = false
    static let search: String? = nil
    static let focusDevice: String? = nil
    static let holdLoading = false
    static let holdFaceID = false
    static let holdChecking = false
    static let skipNearCheck = false
    static let loginStep: String? = nil
    static let reduceTransparency = false
    static let reduceMotion = false
    // Release: only for device-perf.sh, which needs the party egg on a schedule.
    static let egg = perf ? value(after: "-egg") : nil
    static let eggDelay = perf ? value(after: "-eggDelay").flatMap(Double.init) ?? 1.5 : 1.5
    #endif

    private static func value(after flag: String) -> String? {
        guard let i = arguments.firstIndex(of: flag), arguments.indices.contains(i + 1) else { return nil }
        return arguments[i + 1]
    }
}
