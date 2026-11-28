import SwiftUI

/// Every design value in one place. Placeholder values: the design session replaces them in Round 2.
enum Tokens {
    enum Colors {
        static let canvas = Color(red: 0.04, green: 0.04, blue: 0.06)
        static let surface = Color(red: 0.11, green: 0.11, blue: 0.14)
        static let textPrimary = Color.white
        static let textSecondary = Color.white.opacity(0.6)
        static let accent = Color(red: 0.62, green: 0.42, blue: 1.0)
        static let good = Color(red: 0.30, green: 0.85, blue: 0.55)
        static let warning = Color(red: 1.0, green: 0.72, blue: 0.25)
        static let danger = Color(red: 1.0, green: 0.36, blue: 0.36)

        static let all: [(name: String, color: Color)] = [
            ("canvas", canvas), ("surface", surface), ("textPrimary", textPrimary), ("textSecondary", textSecondary),
            ("accent", accent), ("good", good), ("warning", warning), ("danger", danger),
        ]
    }

    enum Typography {
        static let display = Font.system(size: 40, weight: .bold, design: .rounded)
        static let title = Font.system(size: 22, weight: .semibold)
        static let body = Font.system(size: 17, weight: .regular)
        static let caption = Font.system(size: 13, weight: .medium)
        /// SF Pro Rounded with tabular digits, for live readings that change in place.
        static let number = Font.system(size: 34, weight: .semibold, design: .rounded).monospacedDigit()

        static let all: [(name: String, font: Font)] = [
            ("display", display), ("title", title), ("body", body), ("caption", caption), ("number", number),
        ]
    }

    enum Spacing {
        static let xxs: CGFloat = 4
        static let xs: CGFloat = 8
        static let sm: CGFloat = 12
        static let md: CGFloat = 16
        static let lg: CGFloat = 24
        static let xl: CGFloat = 32

        static let all: [(name: String, value: CGFloat)] = [
            ("xxs", xxs), ("xs", xs), ("sm", sm), ("md", md), ("lg", lg), ("xl", xl),
        ]
    }

    enum Radius {
        static let sm: CGFloat = 10
        static let md: CGFloat = 16
        static let lg: CGFloat = 24
        static let card: CGFloat = 28

        static let all: [(name: String, value: CGFloat)] = [("sm", sm), ("md", md), ("lg", lg), ("card", card)]
    }
}
