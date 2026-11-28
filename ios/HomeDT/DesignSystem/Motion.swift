import SwiftUI

/// Named springs, so every animation in the app comes from one of a few curves.
enum Motion {
    /// Quick UI feedback: toggles, chips, selection.
    static let snappy = Animation.spring(response: 0.25, dampingFraction: 0.9)
    /// Larger moves: sheets, cards, camera-driven layout.
    static let smooth = Animation.spring(response: 0.45, dampingFraction: 1.0)
    /// Playful arrivals with a little overshoot.
    static let bouncy = Animation.spring(response: 0.5, dampingFraction: 0.68)

    static let all: [(name: String, animation: Animation)] = [("snappy", snappy), ("smooth", smooth), ("bouncy", bouncy)]

    /// With Reduce Motion on, springs become a short cross-fade friendly ease.
    static func resolved(_ animation: Animation, reduceMotion: Bool) -> Animation {
        reduceMotion ? .easeInOut(duration: 0.2) : animation
    }
}

extension View {
    /// `.animation(_:value:)` that respects Reduce Motion.
    func motion<V: Equatable>(_ animation: Animation, value: V) -> some View {
        modifier(MotionModifier(animation: animation, value: value))
    }
}

private struct MotionModifier<V: Equatable>: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let animation: Animation
    let value: V

    func body(content: Content) -> some View {
        content.animation(Motion.resolved(animation, reduceMotion: reduceMotion), value: value)
    }
}
