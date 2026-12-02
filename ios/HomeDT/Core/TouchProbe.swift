#if DEBUG
import ObjectiveC
import SwiftUI
import UIKit
import WebKit

/// Debug tooling for the touch abort (`-[UIGestureRecognizer _delayTouchesForEvent:inPhase:]` inserting nil).
///
/// UIKit clears a recognizer's delayed-touch dispatcher when the recognizer leaves its view or container. If that
/// happens while the recognizer still holds an active touch, the next delay for that touch inserts nil and the app
/// aborts. `-touchProbe` reports every recognizer removed while it holds a touch (a "hazard"): its class, view,
/// delay flags and the call stack, to `Documents/touch-probe.log` and the UI test marker `touch.hazards`.
/// `-touchStorm` changes tabs, detents, device and person cards, 2D and banners and reloads the twin at random while a UI test
/// keeps fingers on the screen (`TouchStormTests`).
@MainActor
@Observable
final class TouchProbe {
    static let shared = TouchProbe()
    static let enabled = LaunchOptions.arguments.contains("-touchProbe")
    static let storm = LaunchOptions.arguments.contains("-touchStorm")
    /// `-stormNoReload`: the storm never reloads the twin.
    static let stormReloads = !LaunchOptions.arguments.contains("-stormNoReload")

    private(set) var hazards = 0
    /// Hazards whose recognizer delays touches: the ones that can abort.
    private(set) var risky = 0
    private(set) var lastHazard = ""
    /// Recognizers of the twin's web view that left the gesture environment at all, touch or not. WebKit
    /// reinstalls its text interaction ones on every page commit (each twin reload); none of them may hold a touch.
    private(set) var twinRemovals = 0
    /// The twin's web view, to tell its recognizers apart.
    @ObservationIgnored weak var twin: UIView?
    @ObservationIgnored private var installed = false
    @ObservationIgnored private weak var removingFrom: UIView?
    @ObservationIgnored private let logURL = URL.documentsDirectory.appending(path: "touch-probe.log")

    func install() {
        guard Self.enabled, !installed else { return }
        installed = true
        try? Data().write(to: logURL)
        // Scripted touches don't count as use: keep the phone from locking during a long run.
        UIApplication.shared.isIdleTimerDisabled = true
        guard let env = NSClassFromString("UIGestureEnvironment"),
              let method = class_getInstanceMethod(env, NSSelectorFromString("removeGestureRecognizer:")) else {
            append("probe: UIGestureEnvironment removeGestureRecognizer: not found")
            return
        }
        typealias Remove = @convention(c) (AnyObject, Selector, UIGestureRecognizer) -> Void
        let original = unsafeBitCast(method_getImplementation(method), to: Remove.self)
        let selector = NSSelectorFromString("removeGestureRecognizer:")
        let block: @convention(block) (AnyObject, UIGestureRecognizer) -> Void = { environment, recognizer in
            MainActor.assumeIsolated { TouchProbe.shared.removing(recognizer) }
            original(environment, selector, recognizer)
        }
        method_setImplementation(method, imp_implementationWithBlock(block))
        // Which view a recognizer leaves: UIView's removeGestureRecognizer: runs first and clears `view`.
        if let viewMethod = class_getInstanceMethod(UIView.self, selector) {
            typealias ViewRemove = @convention(c) (UIView, Selector, UIGestureRecognizer) -> Void
            let originalView = unsafeBitCast(method_getImplementation(viewMethod), to: ViewRemove.self)
            let viewBlock: @convention(block) (UIView, UIGestureRecognizer) -> Void = { view, recognizer in
                MainActor.assumeIsolated { TouchProbe.shared.removingFrom = view }
                originalView(view, selector, recognizer)
                MainActor.assumeIsolated { TouchProbe.shared.removingFrom = nil }
            }
            method_setImplementation(viewMethod, imp_implementationWithBlock(viewBlock))
        }
        // Recognizers added to the twin's views, and whether a finger is down at the time.
        let addSel = NSSelectorFromString("addGestureRecognizer:")
        if let addMethod = class_getInstanceMethod(UIView.self, addSel) {
            typealias Add = @convention(c) (UIView, Selector, UIGestureRecognizer) -> Void
            let originalAdd = unsafeBitCast(method_getImplementation(addMethod), to: Add.self)
            let addBlock: @convention(block) (UIView, UIGestureRecognizer) -> Void = { view, recognizer in
                originalAdd(view, addSel, recognizer)
                MainActor.assumeIsolated { TouchProbe.shared.added(recognizer, to: view) }
            }
            method_setImplementation(addMethod, imp_implementationWithBlock(addBlock))
        }
        NSSetUncaughtExceptionHandler { exception in
            // The abort happens on the main thread, inside UIKit's event handling.
            MainActor.assumeIsolated { TouchProbe.shared.uncaught(exception) }
        }
        append("probe: installed")
    }

    /// The app is about to abort: name every recognizer in the current touches whose delayed-touch dispatcher is
    /// gone (the one UIKit tried to delay a touch for), with the hazard that removed it.
    private func uncaught(_ exception: NSException) {
        var lines = ["uncaught \(exception.name.rawValue): \(exception.reason ?? "")"]
        let app = UIApplication.shared
        let touchesSel = NSSelectorFromString("_touchesEvent"), forWindow = NSSelectorFromString("_gestureRecognizersForWindow:")
        if app.responds(to: touchesSel), let event = app.perform(touchesSel)?.takeUnretainedValue() as? UIEvent {
            let windows = app.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
            var recognizers: [UIGestureRecognizer] = []
            for w in windows where event.responds(to: forWindow) {
                recognizers += Self.objects(event.perform(forWindow, with: w)?.takeUnretainedValue()).compactMap { $0 as? UIGestureRecognizer }
            }
            for t in event.allTouches ?? [] {
                recognizers += t.gestureRecognizers ?? []
                lines.append("  touch phase=\(t.phase.rawValue) at=\(t.location(in: nil)) view=\(t.view.map { String(describing: type(of: $0)) } ?? "nil")")
            }
            var seen = Set<ObjectIdentifier>()
            for r in recognizers where seen.insert(ObjectIdentifier(r)).inserted {
                guard Self.ivar(r, "_delayedEventComponentDispatcher") == nil else { continue }
                lines.append("  culprit: \(Self.describe(r)) removed by hazard \(removedBy[ObjectIdentifier(r)].map(String.init) ?? "?")")
            }
        }
        append(lines.joined(separator: "\n"))
    }

    private static func describe(_ r: UIGestureRecognizer) -> String {
        "\(type(of: r)) name=\(r.name ?? "-") state=\(r.state.rawValue) delaysBegan=\(r.delaysTouchesBegan) "
            + "delaysEnded=\(r.delaysTouchesEnded) delayed=\(count(ivar(r, "_delayedTouches"))) "
            + "view=\(r.view.map { String(describing: type(of: $0)) } ?? "nil") delegate=\(r.delegate.map { String(describing: type(of: $0)) } ?? "nil")"
    }

    /// Hazard number by recognizer, so the crash handler can point at the removal.
    @ObservationIgnored private var removedBy: [ObjectIdentifier: Int] = [:]

    /// A recognizer is leaving the gesture environment. A hazard if it still holds a touch.
    private func removing(_ recognizer: UIGestureRecognizer) {
        if let twin, let v = recognizer.view ?? removingFrom, v === twin || v.isDescendant(of: twin) {
            twinRemovals += 1
            append("twin recognizer left: \(type(of: recognizer)) from \(type(of: v)) inWindow=\(v.window != nil)")
        }
        let active = Self.activeEventCount(recognizer)
        let touches = recognizer.numberOfTouches
        guard active > 0 || touches > 0 else { return }
        hazards += 1
        removedBy[ObjectIdentifier(recognizer)] = hazards
        // UIKit delays touches for a recognizer that is possible or blocked by a failure requirement, if it delays
        // touches began, has delayed touches already, or delays touches ended. Without its dispatcher, that aborts.
        let danger = recognizer.delaysTouchesBegan || recognizer.delaysTouchesEnded || Self.count(Self.ivar(recognizer, "_delayedTouches")) > 0
        if danger { risky += 1 }
        let container = Self.ivar(recognizer, "_container").map { String(describing: type(of: $0)) } ?? "nil"
        let summary = (danger ? "DANGER " : "") + "\(type(of: recognizer)) name=\(recognizer.name ?? "-") state=\(recognizer.state.rawValue) "
            + "touches=\(touches) activeEvents=\(active) delaysBegan=\(recognizer.delaysTouchesBegan) "
            + "delaysEnded=\(recognizer.delaysTouchesEnded) view=\(recognizer.view.map { String(describing: type(of: $0)) } ?? "nil") "
            + "container=\(container) delayed=\(Self.count(Self.ivar(recognizer, "_delayedTouches")))"
        lastHazard = summary
        let webTouchable = (twin as? WKWebView)?.isUserInteractionEnabled.description ?? "?"
        append("  fingers down (tracker): \(TouchTracker.shared.down), web view takes touches: \(webTouchable)")
        var where_ = ""
        if let v = removingFrom {
            let chain = sequence(first: v, next: \.superview).prefix(5).map { String(describing: type(of: $0)) }.joined(separator: " < ")
            where_ = "  from \(chain) frame=\(v.convert(v.bounds, to: nil).integral) inWindow=\(v.window != nil)\n"
        }
        for case let event as UIEvent in Self.objects(Self.ivar(recognizer, "_activeEvents")) {
            for t in event.allTouches ?? [] {
                where_ += "  touch phase=\(t.phase.rawValue) at=\(t.location(in: nil)) view=\(t.view.map { String(describing: type(of: $0)) } ?? "nil")\n"
            }
        }
        append("hazard \(hazards): \(summary)\n" + where_ + Thread.callStackSymbols.prefix(48).joined(separator: "\n"))
    }

    private static func activeEventCount(_ recognizer: UIGestureRecognizer) -> Int {
        count(ivar(recognizer, "_activeEvents"))
    }

    private static func count(_ collection: Any?) -> Int { objects(collection).count }

    private static func objects(_ collection: Any?) -> [Any] {
        switch collection {
        case let s as NSSet: s.allObjects
        case let a as NSArray: a as [AnyObject]
        case let o as NSOrderedSet: o.array
        case let t as NSHashTable<AnyObject>: t.allObjects
        default: []
        }
    }

    private static func ivar(_ object: AnyObject, _ name: String) -> Any? {
        guard let iv = class_getInstanceVariable(UIGestureRecognizer.self, name) else { return nil }
        return object_getIvar(object, iv)
    }

    private func added(_ recognizer: UIGestureRecognizer, to view: UIView) {
        guard let twin, view === twin || view.isDescendant(of: twin) else { return }
        let app = UIApplication.shared
        let touchesSel = NSSelectorFromString("_touchesEvent")
        let down = (app.responds(to: touchesSel) ? (app.perform(touchesSel)?.takeUnretainedValue() as? UIEvent) : nil)?
            .allTouches?.filter { $0.phase != .ended && $0.phase != .cancelled }.count ?? 0
        append("twin recognizer added: \(type(of: recognizer)) name=\(recognizer.name ?? "-") to \(type(of: view)) "
            + "delaysBegan=\(recognizer.delaysTouchesBegan) delaysEnded=\(recognizer.delaysTouchesEnded) touchesDown=\(down)")
    }

    /// A line in the probe log (only with `-touchProbe`).
    func note(_ line: String) {
        guard Self.enabled else { return }
        append(line)
    }

    private func append(_ line: String) {
        print("[touch-probe]", line)
        guard let h = try? FileHandle(forWritingTo: logURL) else { return }
        h.seekToEndOfFile()
        h.write(Data((line + "\n").utf8))
        try? h.close()
    }

    // MARK: - Storm

    /// Random UI changes every 0.15 to 0.6 s, for as long as the app runs.
    func runStorm(model: AppModel, session: Session) {
        guard Self.storm else { return }
        Task { @MainActor in
            while !model.bridge.isShown { try? await Task.sleep(for: .milliseconds(100)) }
            var rng = SystemRandomNumberGenerator()
            var reloadAt = Date().addingTimeInterval(6)
            let pinIds = session.devices.map(\.id)
            while true {
                try? await Task.sleep(for: .milliseconds(Int.random(in: 150...600, using: &rng)))
                // Settings holds Sign out: a stray tap there would end the run. Keep it closed.
                if model.showSettings { model.closeSettings(); continue }
                if Self.stormReloads, Date() > reloadAt {
                    reloadAt = Date().addingTimeInterval(.random(in: 6...12, using: &rng))
                    model.bridge.webContentDied()
                    continue
                }
                switch Int.random(in: 0..<10, using: &rng) {
                case 0, 1: model.requestTab(AppTab.allCases.randomElement(using: &rng)!)
                case 2, 3:
                    withAnimation(Motion.sheetSnap) { model.detent = [.peek, .half, .full].randomElement(using: &rng)! }
                case 4: withAnimation(Motion.cardOpen) { model.select(pinIds.randomElement(using: &rng)) }
                case 5: withAnimation(Motion.cardDismiss) { model.closeCard() }
                case 6: withAnimation(Motion.cardOpen) { model.select(pinIds.randomElement(using: &rng)) }
                case 7: model.toggle2D()
                case 8: withAnimation(Motion.cardOpen) { model.openPerson(model.people.people.randomElement(using: &rng)?.id ?? "") }
                default: model.hubStatusChanged(Bool.random(using: &rng) ? .connected : .connecting)
                }
            }
        }
    }
}

/// `touch.hazards`: risky hazards, all hazards, and the last one.
struct TouchProbeMarker: View {
    var body: some View {
        if TouchProbe.enabled {
            Text("Touch hazards").accessibilityIdentifier("touch.hazards")
                .accessibilityValue("\(TouchProbe.shared.risky) \(TouchProbe.shared.hazards) twin=\(TouchProbe.shared.twinRemovals) \(TouchProbe.shared.lastHazard)")
                .font(.system(size: 1)).foregroundStyle(.clear).allowsHitTesting(false)
        }
    }
}
#endif
