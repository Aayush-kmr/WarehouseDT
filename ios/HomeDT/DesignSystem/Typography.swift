import SwiftUI

/// Type styles from design.md 1.2. Each one scales with Dynamic Type through its text style.
enum TypeStyle: CaseIterable {
    case valueHero, valueLarge, valueMedium, valueSmall
    case titleLarge, title, headline, body, subhead, zone, footnote, caption, tabLabel

    var size: CGFloat {
        switch self {
        case .valueHero: 64
        case .valueLarge: 44
        case .valueMedium: 28
        case .valueSmall: 20
        case .titleLarge: 28
        case .title: 22
        case .headline: 17
        case .body: 17
        case .subhead: 15
        case .zone: 15
        case .footnote: 13
        case .caption: 12
        case .tabLabel: 10
        }
    }

    var weight: Font.Weight {
        switch self {
        case .valueHero, .valueLarge, .valueMedium, .valueSmall, .title, .headline, .zone: .semibold
        case .titleLarge: .bold
        case .body, .subhead, .footnote: .regular
        case .caption, .tabLabel: .medium
        }
    }

    var rounded: Bool {
        switch self {
        case .valueHero, .valueLarge, .valueMedium, .valueSmall: true
        default: false
        }
    }

    var textStyle: Font.TextStyle {
        switch self {
        case .valueHero, .valueLarge: .largeTitle
        case .valueMedium, .titleLarge: .title
        case .valueSmall: .title3
        case .title: .title2
        case .headline: .headline
        case .body: .body
        case .subhead, .zone: .subheadline
        case .footnote: .footnote
        case .caption: .caption
        case .tabLabel: .caption2
        }
    }

    /// AX4 and AX5 clamp at AX3 for the two hero styles (7.2).
    var clampsAtAX3: Bool { self == .valueHero || self == .valueLarge }
}

extension View {
    /// Applies a design type style: size scaled for Dynamic Type, weight, rounded digits for numbers.
    func ds(_ style: TypeStyle, size: CGFloat? = nil, weight: Font.Weight? = nil) -> some View {
        modifier(TypeStyleModifier(style: style, size: size ?? style.size, weight: weight ?? style.weight))
    }
}

private struct TypeStyleModifier: ViewModifier {
    let style: TypeStyle
    let weight: Font.Weight
    @ScaledMetric private var size: CGFloat
    @Environment(\.dynamicTypeSize) private var dynamicType

    init(style: TypeStyle, size: CGFloat, weight: Font.Weight) {
        self.style = style
        self.weight = weight
        _size = ScaledMetric(wrappedValue: size, relativeTo: style.textStyle)
    }

    func body(content: Content) -> some View {
        let font = Font.system(size: resolvedSize, weight: weight, design: style.rounded ? .rounded : .default)
        if style.rounded {
            content.font(font.monospacedDigit())
        } else {
            content.font(font)
        }
    }

    /// ScaledMetric keeps scaling past AX3; the hero styles stop there.
    private var resolvedSize: CGFloat {
        guard style.clampsAtAX3, dynamicType > .accessibility3 else { return size }
        return style.size * 2.35 // the largeTitle multiplier at AX3 (34 pt -> 80 pt)
    }
}
