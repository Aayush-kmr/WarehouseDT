import SwiftUI

enum AppTab: String, CaseIterable, Hashable, Sendable {
    case devices, glow, moods, climate

    var title: String {
        switch self {
        case .devices: "Devices"
        case .glow: "Glow"
        case .moods: "Moods"
        case .climate: "Climate"
        }
    }

    var symbol: String {
        switch self {
        case .devices: "square.grid.2x2.fill"
        case .glow: "lightbulb.led.fill"
        case .moods: "sparkles"
        case .climate: "thermometer.medium"
        }
    }

    /// Which pins this tab shows (design.md 5.2).
    func showsPin(_ kind: String) -> Bool {
        switch self {
        case .devices: true
        case .glow: kind == "light" || kind == "light_strip"
        case .moods: false
        case .climate: kind == "thermostat" || kind == "air_quality" || kind == "temp_sensor"
        }
    }
}

enum SheetDetent: String, Sendable {
    case peek, half, full
}

/// Top banners (design.md 3.19), most important first.
enum BannerKind: Equatable {
    case coDanger(Int)
    case offline
    case reconnecting
    case backOnline
    case garageRefused
    case coElevated(Int)

    var title: String {
        switch self {
        case .coDanger(let ppm): "CO is high: \(ppm) ppm"
        case .offline: "Hub offline"
        case .reconnecting: "Reconnecting"
        case .backOnline: "Back online"
        case .garageRefused: "The hub couldn't confirm you're at the warehouse."
        case .coElevated(let ppm): "CO is elevated: \(ppm) ppm"
        }
    }

    var detail: String? {
        switch self {
        case .coDanger: "Leave the building and call 911."
        case .offline: "Showing last known states."
        case .coElevated: "Open the garage door and let fresh air in."
        case .garageRefused: "Try again closer to the door."
        case .reconnecting, .backOnline: nil
        }
    }

    var tint: Color {
        switch self {
        case .coDanger, .offline: DS.Colors.danger
        case .reconnecting, .coElevated, .garageRefused: DS.Colors.warn
        case .backOnline: DS.Colors.good
        }
    }

    var symbol: String? {
        switch self {
        case .coDanger: "exclamationmark.triangle.fill"
        case .offline: "wifi.exclamationmark"
        case .reconnecting: nil // spinner
        case .backOnline: "checkmark.circle.fill"
        case .coElevated: "aqi.high"
        case .garageRefused: "location.slash.fill"
        }
    }

    /// A stable identity for transitions: the ppm can change without a new banner sliding in.
    var family: String {
        switch self {
        case .coDanger: "co-danger"
        case .coElevated: "co-elevated"
        case .offline, .reconnecting, .backOnline: "connection"
        case .garageRefused: "garage-refused"
        }
    }
}

struct MoodWave: Equatable {
    var mood: Mood
    var tick: Int
    /// The card center in screen points.
    var origin: CGPoint
}

/// UI state shared by every tab: selected tab, sheet detent, open card, settings, search, banners, accent.
@MainActor
@Observable
final class AppModel {
    enum ContentPhase { case shown, leaving, entering }

    private(set) var tab: AppTab
    private(set) var contentPhase: ContentPhase = .shown
    var detent: SheetDetent
    /// The device whose card is open.
    private(set) var selection: String?
    /// The person whose card is open (design.md 11.5).
    private(set) var personSelection: String?
    /// Settings > Place devices: the twin is in edit mode (design.md 11.6).
    private(set) var placing = false
    /// The device the next floor tap moves, while placing.
    private(set) var placingDevice: String?
    private(set) var detentBeforeCard: SheetDetent = .half
    private(set) var showSettings = false
    var searchText = ""
    var searchActive = false
    /// Bumps to scroll Climate to its Air section.
    private(set) var airScrollRequest = 0
    private(set) var is2D = false
    /// A one-finger drag on the model turns the view instead of moving it. Remembered.
    private(set) var dragTurns = false
    /// "Drag to move" over the model, until the first time the camera is moved.
    private(set) var showDragHint = false
    private(set) var accent: AccentPalette = .default
    /// A control is being dragged: hold the accent still (1.1.1).
    var controlDragging = false {
        didSet { if !controlDragging, let session { refreshAccent(session) } }
    }
    /// The sheet's top edge in screen points, for the twin's viewport insets and pin culling.
    private(set) var sheetTop: CGFloat = 335
    private(set) var screenHeight: CGFloat = 874
    private(set) var connectionBanner: BannerKind?
    /// Bumps when the mood wave should play across the screen.
    private(set) var moodWave: MoodWave?

    let moods = MoodEngine()
    let garage = GarageController()
    let bridge = TwinBridge()
    let people = PeopleModel()

    @ObservationIgnored private weak var session: Session?
    @ObservationIgnored private var listener: UUID?
    @ObservationIgnored private weak var listenedHub: (any HomeHub)?
    @ObservationIgnored private var bannerTimer: Task<Void, Never>?
    @ObservationIgnored private var everConnected = false
    @ObservationIgnored private var lastCOLevel: COLevel = .good
    @ObservationIgnored private var tabTask: Task<Void, Never>?

    init() {
        tab = LaunchOptions.tab ?? .devices
        // The model sits in the band above the sheet: launch at peek (design.md 9.1).
        detent = LaunchOptions.detent ?? .peek
        bridge.onTap = { [weak self] id in
            guard let self else { return }
            // Placing: a device tap picks the device to move, it doesn't open its card.
            if self.placing { self.pickForPlacing(id) } else { self.select(id) }
        }
        bridge.onPersonTap = { [weak self] id in self?.openPerson(id) }
        bridge.onPersonLongPress = { [weak self] id in self?.openPerson(id) }
        bridge.onPersonActivity = { [weak self] id, activity, spot, with in
            self?.people.avatarStarted(id: id, activity: activity, spot: spot, with: with)
        }
        bridge.onPlaced = { [weak self] id, position in self?.placed(id, position) }
        if !LaunchOptions.uiTest, !LaunchOptions.unitTestHost {
            dragTurns = UserDefaults.standard.bool(forKey: Self.dragTurnsKey)
            showDragHint = !UserDefaults.standard.bool(forKey: Self.dragHintSeenKey)
        }
        bridge.sendDragMode(turns: dragTurns)
        people.onChange = { [weak bridge] statuses in bridge?.sendPeople(statuses) }
        garage.bridge = bridge
    }

    // MARK: - Hub

    /// Follows the session's hub: mood tracking, accent, banners and the twin's state feed.
    func bind(_ session: Session) {
        self.session = session
        bridge.bind(session)
        people.bind(session)
        garage.bind(session)
        garage.onRegionEvent = { [weak self, weak session] entered, fix in
            guard let session, let zone = self?.garage.zone else { return }
            Task { await session.mobileApp.postLocation(entered: entered, fix: fix, zone: zone) }
        }
        if let listener, let listenedHub { listenedHub.removeListener(listener) }
        listenedHub = session.hub
        listener = session.hub.addListener { [weak self, weak session] event in
            guard let self, let session else { return }
            self.moods.observe(event)
            self.refreshAccent(session)
            self.checkCO(session)
        }
        refreshAccent(session)
        hubStatusChanged(session.hub.status)
        checkCO(session)
    }

    func hubStatusChanged(_ status: HubStatus) {
        bridge.sendStatus(online: status == .connected)
        bannerTimer?.cancel()
        switch status {
        case .connected:
            if connectionBanner == .offline || connectionBanner == .reconnecting {
                setConnectionBanner(.backOnline)
                HapticCenter.shared.play(.success)
                bannerTimer = Task { [weak self] in
                    try? await Task.sleep(for: .seconds(1.5))
                    guard !Task.isCancelled else { return }
                    self?.setConnectionBanner(nil)
                }
            } else {
                setConnectionBanner(nil)
            }
            everConnected = true
            if let session { refreshAccent(session) }
        case .connecting, .failed:
            // Lost a connection we had: last known states are still on screen.
            guard everConnected || session?.hub.states.isEmpty == false else { return }
            if connectionBanner == .offline || connectionBanner == .reconnecting {
                setConnectionBanner(status == .connecting ? .reconnecting : .offline)
                return
            }
            // Only after the websocket has been lost for 3 s (motion 37).
            bannerTimer = Task { [weak self] in
                try? await Task.sleep(for: .seconds(3))
                guard let self, !Task.isCancelled, let hub = self.session?.hub, hub.status != .connected else { return }
                self.setConnectionBanner(hub.status == .connecting ? .reconnecting : .offline)
                HapticCenter.shared.play(.warning)
                if let session = self.session { self.refreshAccent(session) }
            }
        case .idle:
            setConnectionBanner(nil)
        }
    }

    private func setConnectionBanner(_ b: BannerKind?) {
        guard b != connectionBanner else { return }
        withAnimation(b == nil || b == .backOnline ? Motion.bannerOut : Motion.bannerIn) { connectionBanner = b }
    }

    /// The banner to show now: CO danger, then the connection, then a garage refusal, then CO elevated.
    func banner(_ session: Session) -> BannerKind? {
        let air = session.info(kind: "air_quality")
        let ppm = Int((air?.coPPM ?? 0).rounded())
        if air?.coLevel == .danger { return .coDanger(ppm) }
        if let connectionBanner { return connectionBanner }
        if garage.refused { return .garageRefused }
        if air?.coLevel == .elevated { return .coElevated(ppm) }
        return nil
    }

    private func checkCO(_ session: Session) {
        guard let level = session.info(kind: "air_quality")?.coLevel else { return }
        if level > lastCOLevel { HapticCenter.shared.play(.warning) } // entering amber or red; none when improving
        lastCOLevel = level
    }

    // MARK: - Accent (1.1.1)

    func refreshAccent(_ session: Session) {
        guard !controlDragging else { return }
        var inputs: [AccentPalette.Input] = []
        if session.hub.status == .connected {
            for d in session.devices where d.kind == "light" || d.kind == "light_strip" {
                let i = session.info(d)
                guard i.isAvailable, i.state == "on" else { continue }
                inputs.append(.init(color: i.lightColor, brightness: Double(i.brightnessPct) / 100, colorTempOnly: i.isColorTempOnly))
            }
        }
        let next = AccentPalette.compute(inputs)
        guard next != accent else { return }
        withAnimation(Motion.accentShift) { accent = next }
    }

    // MARK: - Tabs (motion 4)

    func requestTab(_ next: AppTab, reduceMotion: Bool = false) {
        guard next != tab else { return }
        tabTask?.cancel()
        HapticCenter.shared.play(.light)
        if selection != nil || personSelection != nil { closeCard(animated: false) }
        showSettings = false
        searchActive = false
        if reduceMotion {
            tab = next
            contentPhase = .entering
            withAnimation(Motion.reducedTab) { contentPhase = .shown }
            bridge.sendTab(next)
            return
        }
        withAnimation(Motion.tabOut) { contentPhase = .leaving }
        tabTask = Task { [weak self] in
            // Out runs 0.14 s; in starts 0.05 s before it ends.
            try? await Task.sleep(for: .seconds(0.09))
            guard let self, !Task.isCancelled else { return }
            self.tab = next
            self.contentPhase = .entering
            self.bridge.sendTab(next)
            try? await Task.sleep(for: .milliseconds(16))
            withAnimation(Motion.tabIn) { self.contentPhase = .shown }
        }
    }

    // MARK: - Cards (motions 6 to 9)

    func select(_ id: String?) {
        guard let id else { closeCard(); return }
        guard selection != id else { return }
        if session?.devices.first(where: { $0.id == id })?.kind == "air_quality" {
            // The air monitor has no card: Climate, scrolled to Air (2.4).
            if selection != nil { closeCard(animated: false) }
            if tab != .climate { requestTab(.climate) }
            airScrollRequest += 1
            return
        }
        HapticCenter.shared.play(.light)
        showSettings = false
        if selection == nil, personSelection == nil { detentBeforeCard = detent }
        personSelection = nil
        selection = id
        bridge.sendSelect(id)
    }

    func closeCard(animated: Bool = true) {
        guard selection != nil || personSelection != nil else { return }
        let device = selection != nil
        selection = nil
        personSelection = nil
        detent = detentBeforeCard
        guard device else { return }
        bridge.sendSelect(nil)
        bridge.sendCamera(is2D ? "top" : "overview")
    }

    /// A person's card, from their avatar or the Here now strip. Yours has the activity picker.
    func openPerson(_ id: String) {
        guard people.person(id) != nil, !placing else { return }
        HapticCenter.shared.play(.light)
        if selection != nil {
            selection = nil
            bridge.sendSelect(nil)
        } else if personSelection == nil, !showSettings {
            detentBeforeCard = detent
        }
        showSettings = false
        personSelection = id
    }

    // MARK: - Place devices (design.md 11.6)

    /// Settings > Place devices: Settings closes to the device list, the twin goes into edit mode.
    func startPlacing() {
        showSettings = false
        placing = true
        placingDevice = nil
        detent = .half
        bridge.sendMode(edit: true)
    }

    /// The device the next floor tap moves.
    func pickForPlacing(_ id: String) {
        guard placing else { return }
        HapticCenter.shared.play(.light)
        placingDevice = id
        bridge.sendSelect(id)
        bridge.sendPlace(id)
    }

    func stopPlacing() {
        guard placing else { return }
        placing = false
        placingDevice = nil
        bridge.sendSelect(nil)
        bridge.sendMode(edit: false)
        detent = detentBeforeCard
    }

    /// The twin moved a device (`placed`): saved on the phone. Placing goes on with nothing picked.
    func placed(_ id: String, _ position: [Double]) {
        session?.updatePosition(deviceId: id, position: position)
        HapticCenter.shared.play(.success)
        if placingDevice == id {
            placingDevice = nil
            bridge.sendSelect(nil)
        }
    }

    func resetDevicePositions() {
        session?.resetDevicePositions()
        bridge.devicesChanged()
    }

    func openSettings() {
        if selection != nil || personSelection != nil { closeCard(animated: false) }
        detentBeforeCard = detent
        showSettings = true
        detent = .full
    }

    func closeSettings() {
        showSettings = false
        detent = detentBeforeCard
    }

    func showAir() {
        if tab != .climate { requestTab(.climate) }
        airScrollRequest += 1
    }

    // MARK: - Camera

    func recenter() { bridge.sendCamera(is2D ? "top" : "overview") }

    private static let dragTurnsKey = "twin.dragTurns"
    private static let dragHintSeenKey = "twin.dragHintSeen"

    func toggleDragMode() {
        dragTurns.toggle()
        UserDefaults.standard.set(dragTurns, forKey: Self.dragTurnsKey)
        HapticCenter.shared.play(.light)
        bridge.sendDragMode(turns: dragTurns)
    }

    func dismissDragHint() {
        guard showDragHint else { return }
        showDragHint = false
        UserDefaults.standard.set(true, forKey: Self.dragHintSeenKey)
    }

    func toggle2D() {
        is2D.toggle()
        bridge.sendCamera(is2D ? "top" : "overview")
    }

    /// A cluster pin: move the camera closer so its pins separate (2.3). Zone presets get closest.
    func zoom(into ids: [String]) {
        guard let session else { return }
        let zones = Set(ids.compactMap { id in session.info(id: id)?.zone })
        if zones.count == 1, let z = zones.first, z != .whole {
            bridge.sendCamera(z == .manCave ? "man_cave" : "parking")
        } else if let first = ids.first {
            bridge.sendFocus(first)
        }
    }

    // MARK: - Sheet geometry

    func sheetMoved(top: CGFloat, screenHeight h: CGFloat) {
        // @Observable notifies on every write, equal or not, and the pins re-lay out on each one.
        if sheetTop != top { sheetTop = top }
        if screenHeight != h { screenHeight = h }
        bridge.sendViewport(top: DS.Frame.safeTop, bottom: max(0, h - top))
    }

    /// Sheet drives zoom (design.md 9.2): every frame of a drag sends the insets with `interactive: true`,
    /// rubber band below peek included; the release sends the snap target once with `interactive: false`.
    func sheetDragged(top: CGFloat, screenHeight h: CGFloat, interactive: Bool) {
        // @Observable notifies on every write, equal or not, and the pins re-lay out on each one.
        if sheetTop != top { sheetTop = top }
        if screenHeight != h { screenHeight = h }
        bridge.sendViewport(top: DS.Frame.safeTop, bottom: max(0, h - top), interactive: interactive)
    }

    /// Motion 41 as one shot (9.7): as the sign-in card fades, the twin gets the Devices insets at peek and
    /// glides from its high wide pose to the overview.
    func loginHandoff(screen: CGSize) {
        let metrics = SheetMetrics(size: screen)
        let top = metrics.top(detent)
        sheetTop = top
        bridge.sendViewport(top: DS.Frame.safeTop, bottom: max(0, screen.height - top))
        bridge.sendLaunchCamera() // the hand-off is the first camera move: don't send it again when the tabs appear
    }

    // MARK: - Live previews (design.md 9.5): visual only, never a service call

    func preview(_ info: DeviceInfo, _ attributes: [String: Any]) { bridge.sendPreview(info.id, attributes) }
    func clearPreview(_ info: DeviceInfo) { bridge.clearPreview(info.id) }

    /// The garage slide's knob moved: the door lifts up to 15% with it.
    func garageSlideMoved(progress: Double) {
        guard let id = garageDeviceId else { return }
        bridge.sendPreview(id, PreviewAttributes.garage(progress: progress))
    }

    /// The slide was released short of the threshold or the drag was cancelled: the door drops back.
    func garageSlideCancelled() {
        guard let id = garageDeviceId else { return }
        bridge.clearPreview(id)
    }

    private var garageDeviceId: String? { session?.devices.first { $0.kind == "garage_door" }?.id }

    // MARK: - Easter egg demo hooks (-egg)

    /// Gives the twin the same input a real trigger would. Shake is the party trigger. The others are touches on
    /// the model, so here they go through the twin's debug hook (DEBUG builds); UI tests also script the real touches.
    func runDemoEgg(_ name: String) {
        switch name {
        case "party": bridge.sendShake()
        default:
            #if DEBUG
            bridge.debugEgg(name)
            #endif
        }
    }

    // MARK: - Moods

    func runMood(_ mood: Mood, session: Session, origin: CGPoint) {
        guard moods.applying == nil else { return }
        HapticCenter.shared.play(.medium)
        moodWave = MoodWave(mood: mood, tick: (moodWave?.tick ?? 0) + 1, origin: origin)
        bridge.sendMood(mood)
        Task {
            await moods.apply(mood, hub: session.hub, devices: session.devices)
            if moods.active == mood { HapticCenter.shared.play(.success) } else { HapticCenter.shared.play(.warning) }
        }
    }
}
