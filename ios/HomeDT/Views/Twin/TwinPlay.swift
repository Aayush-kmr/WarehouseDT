import CoreMotion
import UIKit

// Bridge 1.3 support: the twin's haptics, the tilt feed, preview attributes and device shake (design.md 9).
// None of this talks to the hub: play and easter eggs are visual and haptic only.

// MARK: - Haptics from the twin

/// Plays the twin's `haptic` messages: `style`, `count` times, `interval` ms apart.
@MainActor
struct TwinHaptics {
    enum Kind: String, CaseIterable, Sendable {
        case light, medium, heavy, soft, rigid, success, warning
    }

    /// Plays one haptic. Tests swap it for a recorder.
    var player: @MainActor (Kind) -> Void = TwinHaptics.playOnDevice

    /// The style names in bridge 1.3. Unknown styles play nothing.
    static func kind(for style: String) -> Kind? { Kind(rawValue: style) }

    func play(style: String, count: Int = 1, intervalMs: Double = 100) {
        guard let kind = Self.kind(for: style) else { return }
        let n = min(max(count, 1), 10)
        let gap = min(max(intervalMs, 20), 1000)
        let player = self.player
        player(kind)
        guard n > 1 else { return }
        Task { @MainActor in
            for _ in 1..<n {
                try? await Task.sleep(for: .milliseconds(Int(gap)))
                player(kind)
            }
        }
    }

    static func playOnDevice(_ kind: Kind) {
        switch kind.feedback {
        case .impact(let style): UIImpactFeedbackGenerator(style: style).impactOccurred()
        case .notification(let type): UINotificationFeedbackGenerator().notificationOccurred(type)
        }
    }
}

extension TwinHaptics.Kind {
    enum Feedback: Equatable {
        case impact(UIImpactFeedbackGenerator.FeedbackStyle)
        case notification(UINotificationFeedbackGenerator.FeedbackType)
    }

    /// The UIKit generator each bridge style plays.
    var feedback: Feedback {
        switch self {
        case .light: .impact(.light)
        case .medium: .impact(.medium)
        case .heavy: .impact(.heavy)
        case .soft: .impact(.soft)
        case .rigid: .impact(.rigid)
        case .success: .notification(.success)
        case .warning: .notification(.warning)
        }
    }
}

// MARK: - Tilt

/// Where attitude samples come from: Core Motion on the phone, a fake in tests.
@MainActor
protocol MotionSource: AnyObject {
    var isAvailable: Bool { get }
    /// Calls `handler` with pitch and roll in radians, about 30 times a second.
    func start(_ handler: @escaping @MainActor (Double, Double) -> Void)
    func stop()
}

@MainActor
final class CoreMotionSource: MotionSource {
    private let manager = CMMotionManager()
    private var reference: CMAttitude?
    private var handler: (@MainActor (Double, Double) -> Void)?

    var isAvailable: Bool { manager.isDeviceMotionAvailable }

    func start(_ handler: @escaping @MainActor (Double, Double) -> Void) {
        guard manager.isDeviceMotionAvailable, !manager.isDeviceMotionActive else { return }
        self.handler = handler
        reference = nil
        manager.deviceMotionUpdateInterval = 1.0 / 30
        manager.startDeviceMotionUpdates(to: .main) { [weak self] motion, _ in
            guard let motion else { return }
            MainActor.assumeIsolated { self?.receive(motion) }
        }
    }

    private func receive(_ motion: CMDeviceMotion) {
        let attitude = motion.attitude
        // Relative to the attitude when tilt started (bridge 1.3).
        guard let reference else {
            reference = attitude.copy() as? CMAttitude
            handler?(0, 0)
            return
        }
        attitude.multiply(byInverseOf: reference)
        handler?(attitude.pitch, attitude.roll)
    }

    func stop() {
        manager.stopDeviceMotionUpdates()
        handler = nil
    }
}

/// Runs the motion source while the twin wants tilt and the app is active, and sends at most 30 samples a second.
@MainActor
final class TiltFeed {
    private let source: any MotionSource
    private var lastSent: TimeInterval = 0
    private(set) var isRunning = false
    var onSample: ((Double, Double) -> Void)?
    /// Injected clock for tests.
    var now: () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }

    /// The twin's `want {tilt}`.
    var wanted = false { didSet { update() } }
    /// False in the background: no motion updates there.
    var appActive = true { didSet { update() } }

    init(source: any MotionSource) { self.source = source }

    private func update() {
        let run = wanted && appActive
        guard run != isRunning else { return }
        isRunning = run
        if run {
            lastSent = 0
            lastValue = nil
            source.start { [weak self] pitch, roll in self?.sample(pitch, roll) }
        } else {
            source.stop()
        }
    }

    /// Smaller changes than this (radians) aren't sent: at the twin's 6 pt of parallax per 0.35 rad it is about
    /// 0.14 pt, invisible. A phone lying still or held steady then sends nothing, instead of 30 JavaScript calls a
    /// second that each move the camera and bring 30 anchor updates back.
    static let deadBand = 0.008
    private var lastValue: (pitch: Double, roll: Double)?

    private func sample(_ pitch: Double, _ roll: Double) {
        guard isRunning else { return }
        let t = now()
        guard t - lastSent >= 1.0 / 30 - 0.002 else { return }
        if let last = lastValue, abs(pitch - last.pitch) < Self.deadBand, abs(roll - last.roll) < Self.deadBand { return }
        lastSent = t
        lastValue = (pitch, roll)
        onSample?(pitch, roll)
    }
}

// MARK: - Preview attributes (design.md 9.5)

/// Home Assistant attribute shapes for `preview`, so the twin reads them like a real state.
enum PreviewAttributes {
    /// The garage slide lifts the door up to 15% with the knob: `current_position` 0 to 15.
    static let garageMaxLift = 15.0

    static func garage(progress: Double) -> [String: Any] {
        ["current_position": (min(max(progress, 0), 1) * garageMaxLift * 10).rounded() / 10]
    }

    static func brightness(pct: Int) -> [String: Any] {
        ["brightness": Int((Double(min(max(pct, 1), 100)) * 255 / 100).rounded())]
    }

    static func color(_ rgb: RGB) -> [String: Any] { ["rgb_color": rgb.bytes] }

    static func kelvin(_ k: Int) -> [String: Any] { ["color_temp_kelvin": k] }

    static func thermostat(_ target: Double) -> [String: Any] { ["temperature": target] }

    static func volume(_ v: Int) -> [String: Any] { ["volume_level": Double(min(max(v, 0), 100)) / 100] }
}

// MARK: - Shake

extension Notification.Name {
    /// The phone was shaken (`motionEnded(.motionShake)`).
    static let deviceShaken = Notification.Name("homedt.deviceShaken")
}

extension UIWindow {
    /// Motion events end at the window when nothing else handles them, so every screen hears a shake.
    /// MainShell listens and forwards it to the twin; the sign-in screen doesn't.
    open override func motionEnded(_ motion: UIEvent.EventSubtype, with event: UIEvent?) {
        if motion == .motionShake { NotificationCenter.default.post(name: .deviceShaken, object: nil) }
        super.motionEnded(motion, with: event)
    }
}
