import SwiftUI

/// OKLCH color (L 0 to 1, C chroma, H degrees).
struct OKLCH: Equatable, Sendable {
    var l: Double
    var c: Double
    var h: Double

    init(l: Double, c: Double, h: Double) { self.l = l; self.c = c; self.h = h }

    init(_ rgb: RGB) {
        func lin(_ c: Double) -> Double { c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4) }
        let r: Double = lin(rgb.r), g: Double = lin(rgb.g), b: Double = lin(rgb.b)
        let lc: Double = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b
        let mc: Double = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b
        let sc: Double = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b
        let l_ = cbrt(lc), m_ = cbrt(mc), s_ = cbrt(sc)
        let L = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_
        let A = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_
        let B = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_
        var h = atan2(B, A) * 180 / .pi
        if h < 0 { h += 360 }
        self.init(l: L, c: (A * A + B * B).squareRoot(), h: h)
    }

    /// Linear-light sRGB, possibly out of gamut.
    private var linear: (Double, Double, Double) {
        let A = c * cos(h * .pi / 180), B = c * sin(h * .pi / 180)
        let l_ = l + 0.3963377774 * A + 0.2158037573 * B
        let m_ = l - 0.1055613458 * A - 0.0638541728 * B
        let s_ = l - 0.0894841775 * A - 1.2914855480 * B
        let L = l_ * l_ * l_, M = m_ * m_ * m_, S = s_ * s_ * s_
        return (
            4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
            -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
            -0.0041960863 * L - 0.7034186147 * M + 1.7076147010 * S
        )
    }

    private var inGamut: Bool {
        let (r, g, b) = linear
        return [r, g, b].allSatisfy { $0 >= -0.0001 && $0 <= 1.0001 }
    }

    /// sRGB, with chroma reduced until the color fits the gamut (hue and lightness kept).
    var rgb: RGB {
        var x = self
        var lo = 0.0, hi = c
        if !x.inGamut {
            for _ in 0..<24 {
                x.c = (lo + hi) / 2
                if x.inGamut { lo = x.c } else { hi = x.c }
            }
            x.c = lo
        }
        func enc(_ v: Double) -> Double {
            let v = min(max(v, 0), 1)
            return v <= 0.0031308 ? 12.92 * v : 1.055 * pow(v, 1 / 2.4) - 0.055
        }
        let (r, g, b) = x.linear
        return RGB(enc(r), enc(g), enc(b))
    }
}

/// The dynamic accent (design.md 1.1.1).
struct AccentPalette: Equatable, Sendable {
    var accent: RGB
    var accentText: RGB

    static let `default` = AccentPalette(accent: RGB(hex: 0xA259FF), accentText: RGB(hex: 0xBB8CFF))

    var color: Color { Color(rgb: accent) }
    var textColor: Color { Color(rgb: accentText) }
    var soft: Color { color.opacity(0.18) }

    /// One light's input: its color, brightness 0 to 1, and whether it is a color temperature only light.
    struct Input: Sendable {
        var color: RGB
        var brightness: Double
        var colorTempOnly: Bool
    }

    /// Weighted circular mean of hue over every light that is on.
    /// Weight is brightness (x 0.5 for color temperature only lights). The hue vector is also scaled by
    /// chroma, so a near-white light, whose hue is undefined, barely pulls the mean; chroma itself is the
    /// plain weighted mean. Empty input (nothing on, or hub offline) gives the default.
    static func compute(_ inputs: [Input]) -> AccentPalette {
        var x = 0.0, y = 0.0, cSum = 0.0, wSum = 0.0
        for i in inputs where i.brightness > 0 {
            let w = i.brightness * (i.colorTempOnly ? 0.5 : 1)
            let o = OKLCH(i.color)
            x += w * o.c * cos(o.h * .pi / 180)
            y += w * o.c * sin(o.h * .pi / 180)
            cSum += w * o.c
            wSum += w
        }
        guard wSum > 0, (x * x + y * y) > 1e-9 else { return .default }
        var h = atan2(y, x) * 180 / .pi
        if h < 0 { h += 360 }
        let c = max(0.14, cSum / wSum)
        return AccentPalette(accent: OKLCH(l: 0.63, c: c, h: h).rgb, accentText: OKLCH(l: 0.75, c: c, h: h).rgb)
    }
}

extension EnvironmentValues {
    @Entry var accent: AccentPalette = .default
}
