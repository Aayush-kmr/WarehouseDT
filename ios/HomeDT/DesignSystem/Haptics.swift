import SwiftUI

/// Named haptics for `.sensoryFeedback(Haptics.medium, trigger: value)` (design.md, top).
enum Haptics {
    static let light = SensoryFeedback.impact(weight: .light)
    static let medium = SensoryFeedback.impact(weight: .medium)
    static let rigid = SensoryFeedback.impact(flexibility: .rigid)
    static let success = SensoryFeedback.success
    static let warning = SensoryFeedback.warning
}

/// One place to fire a haptic from code that isn't tied to a single view value.
/// Views attach `.hapticSink()` once at the root; anything can then call `HapticCenter.shared.play(.light)`.
@MainActor
@Observable
final class HapticCenter {
    static let shared = HapticCenter()
    enum Kind: Equatable { case light, medium, rigid, success, warning }
    private(set) var last: (kind: Kind, tick: Int) = (.light, 0)

    func play(_ kind: Kind) { last = (kind, last.tick + 1) }
}

extension View {
    func hapticSink() -> some View { modifier(HapticSink()) }
}

private struct HapticSink: ViewModifier {
    @State private var center = HapticCenter.shared
    func body(content: Content) -> some View {
        content.sensoryFeedback(trigger: center.last.tick) { _, _ in
            switch center.last.kind {
            case .light: Haptics.light
            case .medium: Haptics.medium
            case .rigid: Haptics.rigid
            case .success: Haptics.success
            case .warning: Haptics.warning
            }
        }
    }
}
