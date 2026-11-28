import SwiftUI
import WebKit

/// The 3D twin tab. Hosts twin/ (built into Resources/twin) and implements contracts/bridge-protocol.md.
struct TwinView: View {
    @Environment(Session.self) private var session
    @State private var selected: EntityRef?
    @State private var editing = false
    @State private var placing: String?
    @State private var showSettings = false

    var body: some View {
        NavigationStack {
            TwinWebView(session: session, editing: editing, placing: placing) { message in
                switch message {
                case .tap(let entityId):
                    if !editing { selected = EntityRef(id: entityId) }
                case .placed(let deviceId, let position):
                    session.updatePosition(deviceId: deviceId, position: position)
                    placing = nil
                }
            }
            .ignoresSafeArea(edges: .bottom)
            .overlay(alignment: .top) { ConnectionBanner().padding(.top, 4) }
            .overlay(alignment: .bottom) {
                if let placing, let name = session.devices.first(where: { $0.id == placing })?.name {
                    Text("Tap the floor to place \(name)")
                        .font(.footnote.weight(.semibold))
                        .padding(.horizontal, 14).padding(.vertical, 8)
                        .background(.ultraThinMaterial, in: Capsule())
                        .padding(.bottom, 16)
                }
            }
            .navigationTitle("Warehouse")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { showSettings = true } label: { Image(systemName: "gearshape") }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    if editing {
                        Menu("Place") {
                            ForEach(session.devices) { d in
                                Button(d.name) { placing = d.id }
                            }
                        }
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button(editing ? "Done" : "Edit") {
                        editing.toggle()
                        placing = nil
                    }
                }
            }
            .sheet(item: $selected) { ref in
                DeviceControlSheet(entityId: ref.id)
                    .presentationDetents([.medium, .large])
            }
            .sheet(isPresented: $showSettings) { SettingsView() }
        }
    }
}

enum TwinMessage {
    case tap(entityId: String)
    case placed(deviceId: String, position: [Double])
}

struct TwinWebView: UIViewRepresentable {
    let session: Session
    let editing: Bool
    let placing: String?
    let onMessage: (TwinMessage) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(session: session, onMessage: onMessage) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.userContentController.add(WeakHandler(context.coordinator), name: "homedt")
        let web = WKWebView(frame: .zero, configuration: config)
        web.isOpaque = false
        web.backgroundColor = .black
        web.scrollView.isScrollEnabled = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        #if DEBUG
        if #available(iOS 16.4, *) { web.isInspectable = true }
        #endif
        context.coordinator.web = web
        if let url = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "twin") {
            web.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
        }
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {
        let c = context.coordinator
        c.onMessage = onMessage
        if c.lastEditing != editing {
            c.lastEditing = editing
            c.send(["type": "mode", "mode": editing ? "edit" : "view"])
        }
        if c.lastPlacing != placing {
            c.lastPlacing = placing
            if let placing { c.send(["type": "place", "deviceId": placing]) }
        }
    }

    static func dismantleUIView(_ web: WKWebView, coordinator: Coordinator) {
        web.configuration.userContentController.removeScriptMessageHandler(forName: "homedt")
        coordinator.detach()
    }

    @MainActor
    final class Coordinator: NSObject, WKScriptMessageHandler {
        let session: Session
        var onMessage: (TwinMessage) -> Void
        weak var web: WKWebView?
        var lastEditing = false
        var lastPlacing: String?
        private var ready = false
        private var listener: UUID?

        init(session: Session, onMessage: @escaping (TwinMessage) -> Void) {
            self.session = session
            self.onMessage = onMessage
            super.init()
            listener = session.client.addListener { [weak self] event in self?.forward(event) }
        }

        func detach() {
            if let listener { session.client.removeListener(listener) }
            listener = nil
        }

        /// Entities the twin cares about, so we don't push every state in the hub.
        private var watched: Set<String> {
            var ids = Set<String>()
            for d in session.devices {
                ids.insert(session.entityId(for: d))
                d.related?.values.forEach { ids.insert($0) }
            }
            return ids
        }

        private func forward(_ event: HAClient.Event) {
            guard ready else { return }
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
            let ids = watched
            let states = session.client.states.values.filter { ids.contains($0.entityId) }
            sendEncodable(InitMessage(
                states: Array(states),
                devices: DeviceFile(version: 1, devices: session.devices),
                entityOverrides: session.entityOverrides
            ))
        }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
            switch type {
            case "ready":
                ready = true
                sendInit()
                send(["type": "mode", "mode": lastEditing ? "edit" : "view"])
            case "tap":
                if let entityId = body["entityId"] as? String { onMessage(.tap(entityId: entityId)) }
            case "placed":
                if let id = body["deviceId"] as? String, let pos = body["position"] as? [Double], pos.count == 3 {
                    onMessage(.placed(deviceId: id, position: pos))
                }
            case "log":
                print("[twin]", body["level"] ?? "", body["message"] ?? "")
            default:
                break
            }
        }

        func send(_ dict: [String: Any]) {
            guard let data = try? JSONSerialization.data(withJSONObject: dict) else { return }
            evaluate(String(decoding: data, as: UTF8.self))
        }

        private func sendEncodable<T: Encodable>(_ value: T) {
            guard let data = try? JSONEncoder().encode(value) else { return }
            evaluate(String(decoding: data, as: UTF8.self))
        }

        private func evaluate(_ json: String) {
            web?.evaluateJavaScript("window.homedt && window.homedt.receive(\(json))", completionHandler: nil)
        }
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
private final class WeakHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(controller, didReceive: message)
    }
}
