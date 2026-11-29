import SwiftUI

/// Named springs and curves from the motion table (design.md section 4). Numbers in comments are the row.
enum Motion {
    static let sheetDrag = Animation.interactiveSpring(response: 0.18, dampingFraction: 0.9)    // 1
    static let sheetSnap = Animation.spring(response: 0.42, dampingFraction: 0.86)              // 2
    static let tabOut = Animation.easeIn(duration: 0.14)                                         // 4
    static let tabIn = Animation.easeOut(duration: 0.22)                                         // 4
    static let tabEmphasis = Animation.easeInOut(duration: 0.6)                                  // 5
    static let cardOpen = Animation.spring(response: 0.48, dampingFraction: 0.82)               // 6
    static let cardDismiss = Animation.spring(response: 0.4, dampingFraction: 0.9)              // 8
    static let pinSelect = Animation.spring(response: 0.35, dampingFraction: 0.7)               // 9
    static let pulse = Animation.easeOut(duration: 2.4).repeatForever(autoreverses: false)      // 10
    static let toggleKnob = Animation.spring(response: 0.3, dampingFraction: 0.7)               // 12
    static let tileTint = Animation.easeInOut(duration: 0.2)                                     // 12
    static let toggleBack = Animation.spring(response: 0.3, dampingFraction: 0.6)               // 13
    static let pillDrag = Animation.interactiveSpring(response: 0.15, dampingFraction: 1.0)     // 14
    static let pillSettle = Animation.spring(response: 0.3, dampingFraction: 0.85)              // 14
    static let ripple = Animation.easeOut(duration: 0.5)                                         // 16
    static let fillCrossfade = Animation.easeInOut(duration: 0.3)                                // 16
    static let accentShift = Animation.easeInOut(duration: 0.8)                                  // 18
    static let tempDetent = Animation.spring(response: 0.25, dampingFraction: 0.8)              // 19
    static let chipSelect = Animation.spring(response: 0.3, dampingFraction: 0.8)               // 20
    static let moodPress = Animation.spring(response: 0.2, dampingFraction: 0.7)                // 21
    static let moodWave = Animation.easeInOut(duration: 0.9)                                     // 22
    static let moodWaveFade = Animation.easeOut(duration: 0.4)                                   // 22
    static let garageDrag = Animation.interactiveSpring(response: 0.15, dampingFraction: 1.0)   // 24
    static let garageReturn = Animation.spring(response: 0.4, dampingFraction: 0.75)            // 25, 28
    static let garageSnap = Animation.spring(response: 0.35, dampingFraction: 0.8)              // 26
    static let crossfade = Animation.easeInOut(duration: 0.25)                                   // 27, 43
    static let garageClose = Animation.spring(response: 0.25, dampingFraction: 0.7)             // 29
    static let garageProgress = Animation.linear(duration: 1.0)                                  // 30
    static let dialSnap = Animation.spring(response: 0.2, dampingFraction: 0.85)                // 32
    static let arcColor = Animation.easeInOut(duration: 0.4)                                     // 33
    static let modeChange = Animation.spring(response: 0.3, dampingFraction: 0.8)               // 34
    static let dim = Animation.easeInOut(duration: 0.25)                                         // 34
    static let coRing = Animation.spring(response: 0.6, dampingFraction: 0.9)                   // 35
    static let coColor = Animation.easeInOut(duration: 0.6)                                      // 35
    static let sparkline = Animation.easeOut(duration: 0.6)                                      // 36
    static let bannerIn = Animation.spring(response: 0.45, dampingFraction: 0.85)               // 37
    static let bannerOut = Animation.spring(response: 0.4, dampingFraction: 0.9)                // 38
    static let bannerTint = Animation.easeInOut(duration: 0.3)                                   // 38
    static let loginStep = Animation.spring(response: 0.4, dampingFraction: 0.88)               // 39
    static let greeting = Animation.easeInOut(duration: 0.3)                                     // 41
    static let loginCardOut = Animation.easeInOut(duration: 0.35)                                // 41
    static let modelFadeUp = Animation.easeOut(duration: 0.8)                                    // 41
    static let searchReveal = Animation.spring(response: 0.35, dampingFraction: 0.85)           // 42
    static let press = Animation.spring(response: 0.2, dampingFraction: 0.7)                    // 44
    static let twinFade = Animation.easeInOut(duration: 0.4)                                     // loading -> twin
    static let pinPop = Animation.spring(response: 0.35, dampingFraction: 0.6)                  // 9.7, 30 ms stagger

    // Reduce Motion (4.2)
    static let reducedSnap = Animation.spring(response: 0.3, dampingFraction: 1.0)
    static let reducedTab = Animation.easeInOut(duration: 0.2)
    static let reducedCard = Animation.easeInOut(duration: 0.25)
    static let reducedFade = Animation.easeInOut(duration: 0.3)
    static let reducedMood = Animation.easeInOut(duration: 0.4)
}

extension EnvironmentValues {
    /// iOS Reduce Motion, or the `-reduceMotion` launch flag (the simulator has no switch for it).
    @Entry var reduceMotion = false
}

/// Publishes the system Reduce Motion setting (plus the launch flag) as `\.reduceMotion`.
struct ReduceMotionSource: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var system
    func body(content: Content) -> some View {
        content.environment(\.reduceMotion, system || LaunchOptions.reduceMotion)
    }
}

extension View {
    /// Shake 3 x 6 pt over 0.36 s each time `trigger` changes (motions 13, 28, 40).
    /// With Reduce Motion the shake becomes a `danger` border flash for 0.6 s.
    func shake<S: Shape>(_ trigger: Int, flash shape: S) -> some View {
        modifier(ShakeModifier(trigger: trigger, shape: shape))
    }

    func shake(_ trigger: Int, cornerRadius: CGFloat) -> some View {
        shake(trigger, flash: RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
    }

    /// Pressed scale 0.96 for anything tappable (motion 44).
    func pressable(scale: CGFloat = 0.96) -> some View {
        buttonStyle(PressStyle(scale: scale))
    }
}

struct PressStyle: ButtonStyle {
    var scale: CGFloat = 0.96
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .contentShape(Rectangle())
            .scaleEffect(configuration.isPressed ? scale : 1)
            .animation(Motion.press, value: configuration.isPressed)
    }
}

private struct ShakeModifier<S: Shape>: ViewModifier {
    let trigger: Int
    let shape: S
    @Environment(\.reduceMotion) private var reduceMotion
    @State private var progress: CGFloat = 0
    @State private var flash = false

    func body(content: Content) -> some View {
        content
            .modifier(ShakeEffect(progress: progress))
            .overlay {
                shape.stroke(DS.Colors.danger, lineWidth: 2).opacity(flash ? 1 : 0).allowsHitTesting(false)
            }
            .onChange(of: trigger) {
                if reduceMotion {
                    withAnimation(.easeOut(duration: 0.1)) { flash = true }
                    withAnimation(.easeIn(duration: 0.3).delay(0.3)) { flash = false }
                } else {
                    progress = 0
                    withAnimation(.linear(duration: 0.36)) { progress = 1 }
                }
            }
    }
}

private struct ShakeEffect: GeometryEffect {
    var progress: CGFloat
    var animatableData: CGFloat {
        get { progress }
        set { progress = newValue }
    }

    func effectValue(size: CGSize) -> ProjectionTransform {
        let x = 6 * sin(progress * 3 * 2 * .pi)
        return ProjectionTransform(CGAffineTransform(translationX: x, y: 0))
    }
}
