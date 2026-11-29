import SwiftUI

/// The six glass variants (design.md 1.5). Reduce Transparency turns each into `canvasRaised` at 96%
/// with a 0.5 pt `strokeStrong` edge; Increase Contrast adds the `strokeStrong` edge on glass.
enum GlassVariant {
    /// The sheet.
    case sheet
    /// Pins, floating buttons, close buttons, chips.
    case control
    /// Selected pin, primary buttons, active mood. `nil` tint uses the accent.
    case tinted(Color? = nil)
    /// Alert pins and banners, tinted `warn` or `danger`.
    case alert(Color)
    /// Recenter and layer buttons over the model.
    case clear
}

extension View {
    func dsGlass<S: Shape>(_ variant: GlassVariant, in shape: S) -> some View {
        modifier(GlassModifier(variant: variant, shape: shape))
    }

    func dsGlass(_ variant: GlassVariant, cornerRadius: CGFloat) -> some View {
        dsGlass(variant, in: RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
    }
}

private struct GlassModifier<S: Shape>: ViewModifier {
    let variant: GlassVariant
    let shape: S
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorSchemeContrast) private var contrast
    @Environment(\.accent) private var accent

    func body(content: Content) -> some View {
        if reduceTransparency || LaunchOptions.reduceTransparency {
            content
                .background(solid)
                .overlay(shape.stroke(DS.Colors.strokeStrong, lineWidth: 0.5))
        } else {
            content
                .glassEffect(glass, in: shape)
                .overlay {
                    if contrast == .increased { shape.stroke(DS.Colors.strokeStrong, lineWidth: 0.5) }
                }
        }
    }

    private var glass: Glass {
        switch variant {
        // The sheet picks up the room's dominant light: accent at 6% (design.md 9.7).
        case .sheet: .regular.tint(accent.color.opacity(0.06))
        case .control: .regular.interactive()
        case .tinted(let c): .regular.tint((c ?? accent.color).opacity(0.35)).interactive()
        case .alert(let c): .regular.tint(c.opacity(0.45))
        case .clear: .clear.interactive()
        }
    }

    private var tint: Color? {
        switch variant {
        case .sheet: accent.color.opacity(0.06)
        case .tinted(let c): (c ?? accent.color).opacity(0.35)
        case .alert(let c): c.opacity(0.45)
        default: nil
        }
    }

    /// Solid fallback: `canvasRaised` at 96%, with the variant's tint washed over it.
    private var solid: some View {
        ZStack {
            shape.fill(DS.Colors.canvasRaised.opacity(0.96))
            if let tint { shape.fill(tint) }
        }
    }
}
