import SwiftUI
import WebKit

/// One pin position from the twin's `anchors` message, in web view points.
struct PinAnchor: Equatable, Sendable {
    var x: Double
    var y: Double
    var visible: Bool
}

/// The app side of contracts/bridge-protocol.md 1.3. Owns the one `WKWebView` the whole app shares:
/// each screen hosts it in a `TwinSlot`, so the model stays on screen behind every tab and the login.
@MainActor
@Observable
final class TwinBridge: NSObject, WKScriptMessageHandler {
    /// The twin said `ready`; `init` has been sent.
    private(set) var isReady = false
    /// The native loading state can fade out: the twin sent `shown`, or a fallback fired.
    private(set) var isShown = false
    /// How the loading state ended: "shown", "ready+1.5s" or "timeout". UI tests read it.
    private(set) var shownReason: String?
    /// The URL the twin reported `ready` from.
    private(set) var loadedURL: String?
    private(set) var anchors: [String: PinAnchor] = [:]
    /// The camera has left the current tab's default framing (`cameraMoved`, 1.3). Recenter shows only then.
    private(set) var cameraMoved = false
    /// Easter eggs the twin says are running (`egg`, 1.3).
    private(set) var activeEggs: Set<String> = []
    var dioramaActive: Bool { activeEggs.contains("diorama") }

    /// A device was tapped in the model.
    @ObservationIgnored var onTap: ((String) -> Void)?
    /// An avatar was tapped or long-pressed (`personTap`, `personLongPress`, 1.4).
    @ObservationIgnored var onPersonTap: ((String) -> Void)?
    @ObservationIgnored var onPersonLongPress: ((String) -> Void)?
    /// An avatar started an activity (`personActivity`, 1.4): id, activity, spot, with.
    @ObservationIgnored var onPersonActivity: ((String, String, String?, String?) -> Void)?
    /// Edit mode moved a device (`placed`): id, position.
    @ObservationIgnored var onPlaced: ((String, [Double]) -> Void)?
    /// Every message the app hands to the twin, as JSON, whether or not the twin is ready yet. Tests read it.
    @ObservationIgnored var onOutgoing: ((String) -> Void)?
    /// Plays the twin's `haptic` messages.
    @ObservationIgnored var haptics: TwinHaptics = TwinHaptics()
    /// Core Motion attitude for `tilt`, started and stopped by the twin's `want`.
    @ObservationIgnored let tilt: TiltFeed

    @ObservationIgnored let webView: WKWebView
    @ObservationIgnored private weak var session: Session?
    @ObservationIgnored private var hub: (any HomeHub)?
    @ObservationIgnored private var listener: UUID?
    @ObservationIgnored private var last: [String: String] = [:]
    @ObservationIgnored private var fallbacks: [Task<Void, Never>] = []
    @ObservationIgnored private var lastViewport: (top: Double, bottom: Double, interactive: Bool)?
    @ObservationIgnored private var previewing: Set<String> = []
    @ObservationIgnored private var launchCameraSent = false
    @ObservationIgnored private var pendingLaunchCamera = false
    @ObservationIgnored private var navigation: TwinNavigation?
    /// Times the web content process died and the twin was reloaded (iOS ends it under memory pressure, often
    /// while the app is in the background; the model would otherwise stay blank).
    @ObservationIgnored private(set) var reloads = 0
    @ObservationIgnored private var reloadPending = false

    init(motion: any MotionSource = CoreMotionSource()) {
        tilt = TiltFeed(source: motion)
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(TwinSchemeHandler(), forURLScheme: TwinSchemeHandler.scheme)
        // No text interaction on the model: its loupe, tap-and-a-half and selection recognizers delay touches, and
        // WebKit adds and removes them while a finger is down (part of the touch abort). Nothing in the twin is text
        // to select.
        config.preferences.isTextInteractionEnabled = false
        let web = WKWebView(frame: CGRect(x: 0, y: 0, width: 402, height: 874), configuration: config)
        web.isOpaque = false
        web.backgroundColor = UIColor(red: 0x0B / 255, green: 0x0F / 255, blue: 0x1A / 255, alpha: 1)
        web.scrollView.backgroundColor = web.backgroundColor
        web.scrollView.isScrollEnabled = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        // VoiceOver reads the native pins over the model, not the twin's DOM (design.md 7.1).
        web.accessibilityElementsHidden = true
        #if DEBUG
        web.isInspectable = true
        TouchProbe.shared.twin = web
        #endif
        webView = web
        super.init()
        tilt.onSample = { [weak self] pitch, roll in
            self?.send(["type": "tilt", "pitch": pitch, "roll": roll])
        }
        // Touches on the model belong to the twin: no text selection, callouts, link previews or page zoom,
        // so long presses and pinches reach its gesture code (design.md 9.3).
        // The twin's own text labels (its `.labels` layer: "CO 2 ppm", "70.2°F · 41%") are hidden on every
        // screen: in the app the native pins carry device state, with a label only on the selected pin (2.3, 3.1).
        // The bridge has no message for this; if the twin renames the layer, the labels come back.
        config.userContentController.addUserScript(WKUserScript(source: """
        (function(){var s=document.createElement('style');s.id='homedt-app';\
        s.textContent='*{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}html,body,canvas{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;touch-action:none;-webkit-tap-highlight-color:transparent}.labels{display:none!important}';\
        (document.head||document.documentElement).appendChild(s);})()
        """, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        if LaunchOptions.perf {
            config.userContentController.addUserScript(WKUserScript(source: PerfProbe.pageCounter, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        }
        web.allowsLinkPreview = false
        web.scrollView.pinchGestureRecognizer?.isEnabled = false
        web.scrollView.bouncesZoom = false
        web.scrollView.minimumZoomScale = 1
        web.scrollView.maximumZoomScale = 1
        config.userContentController.add(WeakHandler(self), name: "homedt")
        navigation = TwinNavigation(onTerminate: { [weak self] in self?.webContentDied() },
                                    onLoadEnded: { [weak self] in
                                        self?.webView.isUserInteractionEnabled = true
                                        #if DEBUG
                                        TouchProbe.shared.note("twin reload: load ended, touches on")
                                        #endif
                                    })
        web.navigationDelegate = navigation
        web.uiDelegate = navigation
        // Touches reach the model once the page has committed and finished (see `webContentDied`).
        web.isUserInteractionEnabled = false
        web.load(URLRequest(url: TwinSchemeHandler.indexURL))
        // Hard fallback: never hold the loading state longer than 8 s.
        after(8) { $0.markShown("timeout") }
    }

    /// The web content process ended: load the twin again. `ready` then replays init, tab, viewport and the rest.
    /// Never while a finger is down: committing the new page makes WebKit tear down and reinstall its text
    /// interaction recognizers, and one that was delaying that finger's touch would abort the app.
    func webContentDied() {
        reloads += 1
        isReady = false
        anchors = [:]
        guard !reloadPending else { return }
        reloadPending = true
        TouchTracker.shared.whenIdle { [weak self] in
            guard let self else { return }
            self.reloadPending = false
            // A finger that lands between `load` and the commit would still be under WebKit's reinstall: the web
            // view takes no touches until the new page has finished loading.
            self.webView.isUserInteractionEnabled = false
            self.webView.load(URLRequest(url: TwinSchemeHandler.indexURL))
            #if DEBUG
            TouchProbe.shared.note("twin reload: load (fingers down \(TouchTracker.shared.down))")
            #endif
        }
    }

    // MARK: - Hosting

    // The touch abort (`-[UIGestureRecognizer _delayTouchesForEvent:inPhase:]` inserting nil) came from the web
    // view's own recognizers (its scroll view's pan and delayed-touches, its text interaction) being pulled out of
    // the window's gesture environment while they held a touch: a tab switch took the old tab's slot, web view and
    // all, out of the window, and `removeFromSuperview()` did the same on every re-host.
    //
    // So the web view never leaves the window once it is in one. It moves between slots with `addSubview` only
    // (same window: UIKit keeps its recognizers registered), and a slot that is about to leave the window hands it
    // to another active slot, or to the parking view behind the root view until one appears.

    /// Slots that want the web view, oldest first. The newest one in a window gets it.
    @ObservationIgnored private var slots: [WeakSlot] = []
    /// Where the web view waits, inside the window and behind everything, while no slot can hold it.
    @ObservationIgnored private var parking: UIView?

    func register(_ slot: TwinHostView) {
        slots.removeAll { $0.view == nil || $0.view === slot }
        slots.append(WeakSlot(view: slot))
        relocate()
    }

    func unregister(_ slot: TwinHostView) {
        slots.removeAll { $0.view == nil || $0.view === slot }
        relocate(leaving: slot)
    }

    /// Puts the web view in the newest active slot that is in a window (and isn't `leaving` it), else parks it.
    func relocate(leaving: TwinHostView? = nil) {
        let target = slots.reversed().compactMap(\.view).first { $0 !== leaving && $0.window != nil }
        if let target {
            move(to: target)
            parking?.removeFromSuperview()
            parking = nil
        } else if webView.superview === leaving, let window = leaving?.window {
            // Nowhere to go yet: stay in this window, behind the root view.
            let park = parking ?? UIView()
            park.isUserInteractionEnabled = false
            park.frame = window.bounds
            if park.superview !== window { window.insertSubview(park, at: 0) }
            parking = park
            move(to: park)
        }
    }

    private func move(to container: UIView) {
        guard webView.superview !== container else { return }
        // `addSubview` alone: `removeFromSuperview()` first would take the web view out of the window.
        webView.frame = container.bounds
        container.addSubview(webView)
        #if DEBUG
        TouchProbe.shared.note("twin hosted in \(type(of: container)) inWindow=\(container.window != nil)")
        #endif
    }

    // MARK: - Hub

    /// Follows `session.hub`. Call again whenever the session swaps hubs.
    func bind(_ session: Session) {
        self.session = session
        if let listener, let hub { hub.removeListener(listener) }
        hub = session.hub
        listener = session.hub.addListener { [weak self] event in self?.forward(event) }
        if isReady { sendInit() }
    }

    private var watched: Set<String> {
        guard let session else { return [] }
        var ids = Set<String>()
        for d in session.devices {
            ids.insert(session.entityId(for: d))
            d.related?.values.forEach { ids.insert($0) }
        }
        return ids
    }

    private func forward(_ event: HubEvent) {
        guard isReady else { return }
        switch event {
        case .changed(let s):
            guard watched.contains(s.entityId) else { return }
            sendEncodable(StateMessage(state: s))
        case .removed, .fired:
            break
        case .reset:
            sendInit()
        }
    }

    private func sendInit() {
        guard let session else { return }
        let ids = watched
        let states = session.hub.states.values.filter { ids.contains($0.entityId) }
        sendEncodable(InitMessage(
            states: Array(states),
            devices: DeviceFile(version: 1, devices: session.devices),
            entityOverrides: session.entityOverrides
        ))
    }

    // MARK: - App -> twin (1.2)

    func sendTab(_ tab: AppTab) { sendOnce("tab", ["type": "tab", "tab": tab.rawValue]) }
    func sendCamera(_ preset: String) { send(["type": "camera", "preset": preset]) }
    /// What a one-finger drag on the model does (`dragMode`): move across the floor, or turn the view.
    func sendDragMode(turns: Bool) { sendOnce("dragMode", ["type": "dragMode", "mode": turns ? "orbit" : "pan"]) }
    /// The twin starts in a high, wide pose for the sign-in backdrop and dollies into the tab's framing on its first
    /// `camera` (9.7). A launch that goes straight to the tabs (signed in, or demo) has no hand-off to send it, so this
    /// sends `overview` once the twin is ready, or now if it already is.
    func sendLaunchCamera() {
        guard !launchCameraSent else { return }
        launchCameraSent = true
        if isReady { sendCamera("overview") } else { pendingLaunchCamera = true }
    }
    func sendSelect(_ deviceId: String?) {
        sendOnce("select", ["type": "select", "deviceId": deviceId.map { $0 as Any } ?? NSNull()])
    }
    func sendFocus(_ deviceId: String) { send(["type": "focus", "deviceId": deviceId]) }
    func sendMood(_ mood: Mood) { send(["type": "mood", "name": mood.rawValue, "color": mood.rgb.bytes]) }
    /// Insets of the web view covered by native UI. `interactive` is for a sheet drag (1.3): `true` on every
    /// frame of the drag, then one `false` on release. Without it the twin eases to the new insets (1.2).
    func sendViewport(top: Double, bottom: Double, interactive: Bool? = nil) {
        let t = top.rounded(), b = bottom.rounded()
        if let last = lastViewport, last.top == t, last.bottom == b {
            // Nothing moved: skip, unless this is the release that ends a drag.
            if interactive == nil || (interactive == true && last.interactive) { return }
        }
        if interactive == nil, let last = lastViewport, last.interactive {
            // A plain update straight after a drag still has to end it.
            lastViewport = (t, b, false)
            emit(["type": "viewport", "insetTop": t, "insetBottom": b, "interactive": false], replay: "viewport")
            return
        }
        var msg: [String: Any] = ["type": "viewport", "insetTop": t, "insetBottom": b]
        if let interactive { msg["interactive"] = interactive }
        lastViewport = (t, b, interactive ?? false)
        emit(msg, replay: "viewport")
    }
    /// Who is at the warehouse, Ghost mode, overrides and arrival times (`people`, 1.4). Replayed after `ready`.
    func sendPeople(_ statuses: [PersonStatus]) {
        let list: [[String: Any]] = statuses.map { s in
            ["id": s.id, "present": s.present, "ghost": s.ghost,
             "override": s.override.map { $0 as Any } ?? NSNull(), "since": s.since.map { $0 as Any } ?? NSNull()]
        }
        sendOnce("people", ["type": "people", "people": list])
    }

    /// Edit mode for Place devices (`mode`): the next floor tap after `place` moves that device.
    func sendMode(edit: Bool) { sendOnce("mode", ["type": "mode", "mode": edit ? "edit" : "view"]) }
    func sendPlace(_ deviceId: String) { send(["type": "place", "deviceId": deviceId]) }

    /// The device map changed in the app (Place devices, Reset): the twin gets it with a fresh `init`.
    func devicesChanged() { if isReady { sendInit() } }

    func sendPrefs(reduceMotion: Bool) { sendOnce("prefs", ["type": "prefs", "reduceMotion": reduceMotion]) }
    func sendStatus(online: Bool) { sendOnce("status", ["type": "status", "online": online]) }

    // MARK: - App -> twin (1.3)

    /// Shows `attributes` on one device in the model before Home Assistant confirms (design.md 9.5). Visual only.
    func sendPreview(_ deviceId: String, _ attributes: [String: Any]) {
        previewing.insert(deviceId)
        emit(["type": "preview", "deviceId": deviceId, "attributes": attributes])
    }

    /// Drops a device's preview: the model returns to the last real state. No-op if nothing is previewed.
    func clearPreview(_ deviceId: String) {
        guard previewing.remove(deviceId) != nil else { return }
        emit(["type": "preview", "deviceId": deviceId, "clear": true])
    }

    /// The phone was shaken (design.md 9.6).
    func sendShake() { emit(["type": "shake"]) }

    /// The app went to the background or came back: tilt stops in the background (bridge 1.3).
    func setAppActive(_ active: Bool) { tilt.appActive = active }

    /// Sends a message, and remembers it so it is replayed after `ready` and not repeated when unchanged.
    private func sendOnce(_ key: String, _ dict: [String: Any]) {
        guard let json = Self.json(dict), last[key] != json else { return }
        emit(dict, replay: key)
    }

    func send(_ dict: [String: Any]) { emit(dict) }

    /// Every app -> twin message goes through here. `replay` keeps the latest under that key for after `ready`
    /// (an interactive viewport is replayed as a plain one).
    private func emit(_ dict: [String: Any], replay key: String? = nil) {
        guard let json = Self.json(dict) else { return }
        if let key {
            var stored = dict
            stored.removeValue(forKey: "interactive")
            last[key] = Self.json(stored)
        }
        onOutgoing?(json)
        if isReady { evaluate(json) }
    }

    private static func json(_ dict: [String: Any]) -> String? {
        guard let data = try? JSONSerialization.data(withJSONObject: dict, options: .sortedKeys) else { return nil }
        return String(decoding: data, as: UTF8.self)
    }

    private func sendEncodable<T: Encodable>(_ value: T) {
        guard let data = try? JSONEncoder().encode(value) else { return }
        let json = String(decoding: data, as: UTF8.self)
        onOutgoing?(json)
        evaluate(json)
    }

    private func evaluate(_ json: String) {
        webView.evaluateJavaScript("window.homedt && window.homedt.receive(\(json))", completionHandler: nil)
    }

    // MARK: - Twin -> app

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any] else { return }
        handle(body)
    }

    /// One twin -> app message (the body of `postMessage`).
    func handle(_ body: [String: Any]) {
        guard let type = body["type"] as? String else { return }
        switch type {
        case "ready":
            isReady = true
            // A (re)loaded page starts with no eggs, no tilt and the default framing.
            cameraMoved = false
            activeEggs = []
            tilt.wanted = false
            previewing = []
            loadedURL = webView.url?.absoluteString
            sendInit()
            if last["mode"] == nil { evaluate(#"{"type":"mode","mode":"view"}"#) }
            for json in last.sorted(by: { $0.key < $1.key }).map(\.value) { evaluate(json) }
            if pendingLaunchCamera {
                pendingLaunchCamera = false
                sendCamera("overview")
            }
            #if DEBUG
            if let device = LaunchOptions.focusDevice { sendFocus(device) }
            #endif
            // The Round 1 twin never sends `shown`: accept `ready` plus 1.5 s.
            after(1.5) { $0.markShown("ready+1.5s") }
        case "shown":
            markShown("shown")
        case "tap":
            if let id = body["deviceId"] as? String { onTap?(id) }
        case "placed":
            guard let id = body["deviceId"] as? String, let raw = body["position"] as? [Any], raw.count == 3 else { return }
            let pos = raw.compactMap { ($0 as? NSNumber)?.doubleValue }
            guard pos.count == 3 else { return }
            if let onPlaced { onPlaced(id, pos) } else { session?.updatePosition(deviceId: id, position: pos) }
        case "personTap":
            if let id = body["id"] as? String { onPersonTap?(id) }
        case "personLongPress":
            if let id = body["id"] as? String { onPersonLongPress?(id) }
        case "personActivity":
            guard let id = body["id"] as? String, let activity = body["activity"] as? String else { return }
            onPersonActivity?(id, activity, body["spot"] as? String, body["with"] as? String)
        case "anchors":
            PerfProbe.count("anchors")
            guard let raw = body["anchors"] as? [String: [Any]] else { return }
            var next: [String: PinAnchor] = [:]
            for (id, v) in raw where v.count == 3 {
                guard let x = (v[0] as? NSNumber)?.doubleValue, let y = (v[1] as? NSNumber)?.doubleValue else { continue }
                next[id] = PinAnchor(x: x, y: y, visible: (v[2] as? NSNumber)?.boolValue ?? false)
            }
            if next != anchors { anchors = next }
            #if DEBUG
            if ProcessInfo.processInfo.environment["HOMEDT_LOG_ANCHORS"] != nil { print("[anchors]", next.filter(\.value.visible).count, "/", next.count, next.first.map { "\($0.key)=\($0.value)" } ?? "") }
            #endif
        case "log":
            print("[twin]", body["level"] ?? "", body["message"] ?? "")
        case "cameraMoved":
            let moved = (body["moved"] as? NSNumber)?.boolValue ?? false
            if moved != cameraMoved { cameraMoved = moved }
        case "haptic":
            guard let style = body["style"] as? String else { return }
            haptics.play(style: style, count: (body["count"] as? NSNumber)?.intValue ?? 1,
                         intervalMs: (body["interval"] as? NSNumber)?.doubleValue ?? 100)
        case "want":
            if let wants = (body["tilt"] as? NSNumber)?.boolValue { tilt.wanted = wants }
        case "egg":
            guard let name = body["name"] as? String else { return }
            let active = (body["active"] as? NSNumber)?.boolValue ?? false
            if active {
                guard activeEggs.insert(name).inserted else { return }
                #if DEBUG
                eggsSeen.append(name)
                #endif
                if let words = Self.eggAnnouncement[name] { AccessibilityNotification.Announcement(words).post() }
            } else {
                activeEggs.remove(name)
            }
        default:
            break // unknown messages are ignored (protocol rule)
        }
    }

    // MARK: - Debug (DEBUG builds, UI tests and -egg)

    #if DEBUG
    /// Every easter egg the twin has reported starting, for UI tests (`twin.eggs`).
    private(set) var eggsSeen: [String] = []

    /// Screen points (web view CSS points, which are screen points here) of the four cars and the couch, as JSON,
    /// read from the twin's debug hook so UI tests can trigger the touch eggs with real touches.
    private(set) var debugTargets = ""

    /// Refreshes `debugTargets` twice a second while UI test markers are on.
    func watchDebugTargets() {
        guard LaunchOptions.testMarkers else { return }
        Task { [weak self] in
            while !Task.isCancelled {
                guard let web = self?.webView else { return }
                let json = (try? await web.evaluateJavaScript(Self.targetsJS)) as? String
                if let json, !json.isEmpty, let self, json != self.debugTargets { self.debugTargets = json }
                try? await Task.sleep(for: .milliseconds(500))
            }
        }
    }

    /// Couch points on its back seat and both arms (layout `u_couch` rect 9.0...11.8 x 0.6...4.2, open to -x), and an empty
    /// spot of parking floor in the aisle between the bays (`floor`, for a zone double tap).
    private static let targetsJS = """
    (function(){var d=window.__twin&&window.__twin.debug;if(!d||!d.carScreen)return '';var o={};\
    ['car_1','car_2','car_3','car_4'].forEach(function(id){var p=d.carScreen(id);if(p)o[id]=p.map(Math.round);});\
    [[11.35,2.4],[10.2,0.95],[10.2,3.85]].forEach(function(p,i){o['couch'+(i?'_'+(i+1):'')]=d.screenOf(p[0],0.45,p[1]).map(Math.round);});\
    o.floor=d.screenOf(6.6,0,6.0).map(Math.round);return JSON.stringify(o);})()
    """

    /// Runs an easter egg through the twin's own debug hook (the one its mock panel uses). Visual only.
    func debugEgg(_ name: String) {
        guard Self.eggAnnouncement[name] != nil else { return }
        webView.evaluateJavaScript("window.__twin && window.__twin.debug && window.__twin.debug.egg('\(name)')", completionHandler: nil)
    }
    #endif

    /// What VoiceOver says when an easter egg starts.
    static let eggAnnouncement = [
        "car_rev": "Engine rev",
        "comfy_couch": "Comfy couch",
        "party": "Party mode",
        "diorama": "Toy mode",
    ]

    private func markShown(_ reason: String) {
        guard !isShown, !LaunchOptions.holdLoading else { return }
        shownReason = reason
        isShown = true
    }

    private func after(_ seconds: Double, _ body: @escaping @MainActor (TwinBridge) -> Void) {
        fallbacks.append(Task { [weak self] in
            try? await Task.sleep(for: .seconds(seconds))
            guard let self, !Task.isCancelled else { return }
            body(self)
        })
    }
}

/// Hosts the shared twin web view while `active` (the newest active slot in a window wins).
struct TwinSlot: UIViewRepresentable {
    let bridge: TwinBridge
    var active = true

    func makeUIView(context: Context) -> TwinHostView {
        let v = TwinHostView(bridge: bridge)
        v.active = active
        return v
    }

    func updateUIView(_ v: TwinHostView, context: Context) {
        v.active = active
    }

    static func dismantleUIView(_ v: TwinHostView, coordinator: ()) {
        v.active = false
    }
}

/// A slot's view. It hands the web view on before it leaves the window, never after.
final class TwinHostView: UIView {
    private weak var bridge: TwinBridge?

    var active = false {
        didSet {
            guard active != oldValue, let bridge else { return }
            if active { bridge.register(self) } else { bridge.unregister(self) }
        }
    }

    init(bridge: TwinBridge) {
        self.bridge = bridge
        super.init(frame: .zero)
        backgroundColor = UIColor(red: 0x0B / 255, green: 0x0F / 255, blue: 0x1A / 255, alpha: 1)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    override func willMove(toWindow newWindow: UIWindow?) {
        super.willMove(toWindow: newWindow)
        // Still in the old window here: hand the web view to a slot (or the parking view) that stays in it.
        // Active or not: an old tab's slot can still hold it when its tab leaves before the new one appears.
        if newWindow == nil, let bridge, bridge.webView.superview === self { bridge.relocate(leaving: self) }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        // The web view may arrive while this slot is still zero-sized.
        if let web = bridge?.webView, web.superview === self, web.frame != bounds { web.frame = bounds }
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        guard let window else { return }
        TouchTracker.install(on: window)
        if active { bridge?.relocate() }
    }
}

private struct WeakSlot {
    weak var view: TwinHostView?
}

private struct InitMessage: Encodable {
    let type = "init"
    let states: [HAEntityState]
    let devices: DeviceFile
    let entityOverrides: [String: String]
}

private struct StateMessage: Encodable {
    let type = "state"
    let state: HAEntityState
}

/// The web view's navigation and UI delegate: hears that the web content process ended, and refuses the
/// long-press menu (the twin's long press is its own gesture).
@MainActor
private final class TwinNavigation: NSObject, WKNavigationDelegate, WKUIDelegate {
    let onTerminate: () -> Void
    /// The page finished (or failed) loading: past the commit.
    let onLoadEnded: () -> Void
    init(onTerminate: @escaping () -> Void, onLoadEnded: @escaping () -> Void) {
        self.onTerminate = onTerminate
        self.onLoadEnded = onLoadEnded
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { onTerminate() }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { onLoadEnded() }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error) { onLoadEnded() }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: any Error) { onLoadEnded() }
    func webView(_ webView: WKWebView, contextMenuConfigurationForElement elementInfo: WKContextMenuElementInfo,
                 completionHandler: @escaping @MainActor (UIContextMenuConfiguration?) -> Void) {
        completionHandler(nil)
    }
}

/// WKUserContentController retains its handlers; this breaks the cycle.
@MainActor
private final class WeakHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(controller, didReceive: message)
    }
}
