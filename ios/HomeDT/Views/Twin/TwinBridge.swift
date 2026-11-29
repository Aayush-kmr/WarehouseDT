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

    init(motion: any MotionSource = CoreMotionSource()) {
        tilt = TiltFeed(source: motion)
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(TwinSchemeHandler(), forURLScheme: TwinSchemeHandler.scheme)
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
        #endif
        webView = web
        super.init()
        tilt.onSample = { [weak self] pitch, roll in
            self?.send(["type": "tilt", "pitch": pitch, "roll": roll])
        }
        // Touches on the model belong to the twin: no text selection, callouts, link previews or page zoom,
        // so long presses and pinches reach its gesture code (design.md 9.3).
        config.userContentController.addUserScript(WKUserScript(source: """
        (function(){var s=document.createElement('style');s.id='homedt-touch';\
        s.textContent='html,body,canvas{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;touch-action:none;-webkit-tap-highlight-color:transparent}';\
        (document.head||document.documentElement).appendChild(s);})()
        """, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        web.allowsLinkPreview = false
        web.scrollView.pinchGestureRecognizer?.isEnabled = false
        web.scrollView.bouncesZoom = false
        web.scrollView.minimumZoomScale = 1
        web.scrollView.maximumZoomScale = 1
        config.userContentController.add(WeakHandler(self), name: "homedt")
        web.load(URLRequest(url: TwinSchemeHandler.indexURL))
        // Hard fallback: never hold the loading state longer than 8 s.
        after(8) { $0.markShown("timeout") }
    }

    // MARK: - Hosting

    /// Moves the shared web view into `container`.
    func host(in container: UIView) {
        guard webView.superview !== container else { return }
        webView.removeFromSuperview()
        webView.frame = container.bounds
        container.addSubview(webView)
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
        case .removed:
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

    /// Hides the twin's own text labels (its `.labels` layer) while the model is a backdrop: the login
    /// shows no pins (design.md 3.23). The bridge has no message for this, so the app sets a class on the
    /// page and a style rule hides the layer. Reapplied after `ready` in case the page reloaded.
    @ObservationIgnored var twinLabelsHidden = false {
        didSet { if twinLabelsHidden != oldValue { applyLabels() } }
    }

    private func applyLabels() {
        webView.evaluateJavaScript("""
        (function(){var d=document;if(!d.getElementById('homedt-backdrop')){var s=d.createElement('style');\
        s.id='homedt-backdrop';s.textContent='html.homedt-backdrop .labels{display:none!important}';\
        (d.head||d.documentElement).appendChild(s);}\
        d.documentElement.classList.toggle('homedt-backdrop',\(twinLabelsHidden));})()
        """, completionHandler: nil)
    }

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
            evaluate(#"{"type":"mode","mode":"view"}"#)
            for json in last.sorted(by: { $0.key < $1.key }).map(\.value) { evaluate(json) }
            applyLabels()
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
            if let id = body["deviceId"] as? String, let pos = body["position"] as? [Double], pos.count == 3 {
                session?.updatePosition(deviceId: id, position: pos)
            }
        case "anchors":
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
                if let words = Self.eggAnnouncement[name] { AccessibilityNotification.Announcement(words).post() }
            } else {
                activeEggs.remove(name)
            }
        default:
            break // unknown messages are ignored (protocol rule)
        }
    }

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

/// Hosts the shared twin web view while `active`. Only one slot is active at a time.
struct TwinSlot: UIViewRepresentable {
    let bridge: TwinBridge
    var active = true

    func makeUIView(context: Context) -> UIView {
        let v = UIView()
        v.backgroundColor = UIColor(red: 0x0B / 255, green: 0x0F / 255, blue: 0x1A / 255, alpha: 1)
        if active { bridge.host(in: v) }
        return v
    }

    func updateUIView(_ v: UIView, context: Context) {
        if active { bridge.host(in: v) }
    }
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

/// WKUserContentController retains its handlers; this breaks the cycle.
@MainActor
private final class WeakHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(controller, didReceive: message)
    }
}
