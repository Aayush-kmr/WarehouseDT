import SwiftUI

/// Named haptics for `.sensoryFeedback(Haptics.medium, trigger: value)`.
enum Haptics {
    static let light = SensoryFeedback.impact(weight: .light)
    static let medium = SensoryFeedback.impact(weight: .medium)
    static let rigid = SensoryFeedback.impact(flexibility: .rigid)
    static let success = SensoryFeedback.success
    static let warning = SensoryFeedback.warning

    static let all: [(name: String, feedback: SensoryFeedback)] = [
        ("light", light), ("medium", medium), ("rigid", rigid), ("success", success), ("warning", warning),
    ]
}
