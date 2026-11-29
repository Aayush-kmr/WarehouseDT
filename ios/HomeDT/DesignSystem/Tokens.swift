import SwiftUI

/// Every design value from docs/design.md section 1. Change values here only.
enum DS {
    // MARK: 1.1 Colors

    enum Colors {
        static let canvas = Color(hex: 0x0B0F1A)
        static let canvasRaised = Color(hex: 0x121829)
        static let modelFloor = Color(hex: 0x141B2D)
        static let modelWall = Color(hex: 0x1A2236)
        static let textPrimary = Color(hex: 0xF4F6FB)
        static let textSecondary = Color(hex: 0xA3ABC2)
        /// `textSecondary` under Increase Contrast (7.4).
        static let textSecondaryHigh = Color(hex: 0xC3C9DA)
        static let textTertiary = Color(hex: 0x7A83A0)
        static let fill1 = Color.white.opacity(0.06)
        static let fill2 = Color.white.opacity(0.10)
        static let stroke = Color.white.opacity(0.08)
        static let strokeStrong = Color.white.opacity(0.18)
        static let accentDefault = Color(hex: 0xA259FF)
        static let accentTextDefault = Color(hex: 0xBB8CFF)
        static let good = Color(hex: 0x34D399)
        static let warn = Color(hex: 0xFFB020)
        static let danger = Color(hex: 0xFF4D5E)
        static let dangerText = Color(hex: 0xFF6B78)
        static let heat = Color(hex: 0xFF8A3D)
        static let idleCool = Color(hex: 0x6FA8FF)
        static let lightWarm = Color(hex: 0xFFC37A)
        static let lightCool = Color(hex: 0xD6E6FF)
        static let garage = Color(hex: 0x5AC8FA)
        static let moodParty = Color(hex: 0xFF3DA6)
        static let moodParty2 = Color(hex: 0x7A5CFF)
        static let moodMovie = Color(hex: 0x4A5BFF)
        static let moodFocus = Color(hex: 0x9FD4FF)
        static let moodNight = Color(hex: 0xFF8A3D)
        static let moodAway = Color(hex: 0x8A93A8)
        static let taglineText = Color(hex: 0xC3C9DA)

        // Device colors for non-light devices (1.1).
        static let media = Color(hex: 0x7C8CFF)
        static let sensor = Color(hex: 0x5EE6C8)
        static let camera = Color(hex: 0xC9D1E6)
        static let motion = Color(hex: 0xFFD166)
    }

    // MARK: 1.3 Spacing

    enum Space {
        static let s1: CGFloat = 4
        static let s2: CGFloat = 8
        static let s3: CGFloat = 12
        static let s4: CGFloat = 16
        static let s5: CGFloat = 20
        static let s6: CGFloat = 24
        static let s7: CGFloat = 32
        static let s8: CGFloat = 40
        /// Screen and sheet content margin.
        static let margin: CGFloat = s5
    }

    // MARK: 1.4 Radii

    enum Radius {
        static let small: CGFloat = 11
        static let cell: CGFloat = 16
        static let group: CGFloat = 22
        static let card: CGFloat = 28
        static let sheet: CGFloat = 40
    }

    // MARK: 2.1 Screen frame (iPhone 17 Pro, 402 x 874)

    enum Frame {
        static let safeTop: CGFloat = 62
        static let bannerTop: CGFloat = 66
        static let bannerHeight: CGFloat = 52
        static let sideInset: CGFloat = 8
        static let floatingTop: CGFloat = 70
        static let floatingTrailing: CGFloat = 16
        static let floatingSize: CGFloat = 44
        /// Distance from the sheet's bottom edge (y 728) to the screen bottom (874).
        static let sheetBottomGap: CGFloat = 146
        static let peek: CGFloat = 120
        static let halfFraction: CGFloat = 0.45
        /// Sheet top at full: 44 pt of model between the status bar and the sheet.
        static let fullTop: CGFloat = 106
    }
}

extension Color {
    /// `Color(hex: 0xA259FF)`.
    init(hex: UInt32, opacity: Double = 1) {
        self.init(
            .sRGB,
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255,
            opacity: opacity
        )
    }

    init(rgb: RGB) {
        self.init(.sRGB, red: rgb.r, green: rgb.g, blue: rgb.b)
    }
}

/// An sRGB color with components 0 to 1.
struct RGB: Equatable, Sendable {
    var r: Double
    var g: Double
    var b: Double

    init(_ r: Double, _ g: Double, _ b: Double) { self.r = r; self.g = g; self.b = b }

    init(hex: UInt32) {
        self.init(Double((hex >> 16) & 0xFF) / 255, Double((hex >> 8) & 0xFF) / 255, Double(hex & 0xFF) / 255)
    }

    /// From Home Assistant's `rgb_color` (0 to 255).
    init?(ha value: JSONValue?) {
        guard let a = value?.arrayValue, a.count == 3, let r = a[0].doubleValue, let g = a[1].doubleValue, let b = a[2].doubleValue else { return nil }
        self.init(r / 255, g / 255, b / 255)
    }

    var ha: JSONValue { [JSONValue(Int((r * 255).rounded())), JSONValue(Int((g * 255).rounded())), JSONValue(Int((b * 255).rounded()))] }
    var bytes: [Int] { [r, g, b].map { Int(($0 * 255).rounded()) } }

    /// Relative luminance (WCAG).
    var luminance: Double {
        func lin(_ c: Double) -> Double { c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4) }
        return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
    }

    func mixed(with other: RGB, _ t: Double) -> RGB {
        RGB(r + (other.r - r) * t, g + (other.g - g) * t, b + (other.b - b) * t)
    }

    /// Approximate sRGB color of a black-body white at `kelvin`, mapped onto the design's
    /// `lightWarm` (2700 K) to `lightCool` (6500 K) range so the UI matches the tokens.
    static func colorTemp(_ kelvin: Double) -> RGB {
        let t = min(max((kelvin - 2700) / (6500 - 2700), 0), 1)
        return RGB(hex: 0xFFC37A).mixed(with: RGB(hex: 0xD6E6FF), t)
    }

    /// HSV hue (0 to 1) and saturation, for the color wheel.
    var hueSaturation: (h: Double, s: Double) {
        let mx = max(r, g, b), mn = min(r, g, b), d = mx - mn
        guard d > 0.0001 else { return (0, 0) }
        var h: Double
        if mx == r { h = (g - b) / d }
        else if mx == g { h = 2 + (b - r) / d }
        else { h = 4 + (r - g) / d }
        h /= 6
        if h < 0 { h += 1 }
        return (h, mx == 0 ? 0 : d / mx)
    }

    static func hsv(_ h: Double, _ s: Double, _ v: Double = 1) -> RGB {
        let i = Int(h * 6) % 6
        let f = h * 6 - Double(Int(h * 6))
        let p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s)
        switch i {
        case 0: return RGB(v, t, p)
        case 1: return RGB(q, v, p)
        case 2: return RGB(p, v, t)
        case 3: return RGB(p, q, v)
        case 4: return RGB(t, p, v)
        default: return RGB(v, p, q)
        }
    }

    func distance(to o: RGB) -> Double { abs(r - o.r) + abs(g - o.g) + abs(b - o.b) }
}
