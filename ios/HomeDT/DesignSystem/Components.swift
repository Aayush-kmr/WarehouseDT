import SwiftUI

// MARK: - Buttons (3.20)

/// Primary: h 52, `glassTinted` accent, `headline`.
struct PrimaryButton: View {
    let title: String
    var busy = false
    var enabled = true
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            ZStack {
                Text(title).ds(.headline).opacity(busy ? 0 : 1)
                if busy { ProgressView().tint(DS.Colors.textPrimary) }
            }
            .foregroundStyle(DS.Colors.textPrimary)
            .frame(maxWidth: .infinity, minHeight: 52)
            .dsGlass(.tinted(), in: Capsule())
            .opacity(enabled ? 1 : 0.5)
        }
        .pressable()
        .disabled(!enabled || busy)
        .accessibilityLabel(title)
    }
}

/// Secondary, Destructive and Neutral wide: h 52, `glassControl`.
struct WideButton: View {
    enum Role { case secondary, destructive, neutral }
    let title: String
    var symbol: String?
    var role: Role = .secondary
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                if let symbol { Image(systemName: symbol).font(.system(size: 17, weight: .semibold)) }
                Text(title).ds(.headline)
            }
            .foregroundStyle(role == .destructive ? DS.Colors.dangerText : DS.Colors.textPrimary)
            .frame(maxWidth: .infinity, minHeight: 52)
            .dsGlass(.control, in: Capsule())
        }
        .pressable()
        .accessibilityLabel(title)
    }
}

/// Icon button: 44 x 44 (36 x 36 in sheet headers), `glassControl`, symbol 17.
struct IconButton: View {
    let symbol: String
    let label: String
    var size: CGFloat = 44
    var variant: GlassVariant = .control
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: size < 40 ? 15 : 17, weight: .semibold))
                .foregroundStyle(DS.Colors.textPrimary)
                .frame(width: size, height: size)
                .dsGlass(variant, in: Circle())
                .frame(minWidth: 44, minHeight: 44)
        }
        .pressable()
        .accessibilityLabel(label)
    }
}

/// Profile: 36 x 36 circle, `accentSoft`, first letter of the username in `accentText`.
struct ProfileButton: View {
    let username: String?
    var size: CGFloat = 36
    let action: () -> Void
    @Environment(\.accent) private var accent

    var body: some View {
        Button(action: action) { ProfileBadge(username: username, size: size) }
            .pressable()
            .frame(minWidth: 44, minHeight: 44)
            .accessibilityLabel("Account and settings")
            .accessibilityIdentifier("profile")
    }
}

struct ProfileBadge: View {
    let username: String?
    var size: CGFloat = 36
    @Environment(\.accent) private var accent

    var body: some View {
        Text(initial)
            .font(.system(size: size * 0.47, weight: .semibold))
            .foregroundStyle(accent.textColor)
            .frame(width: size, height: size)
            .background(accent.soft, in: Circle())
    }

    private var initial: String {
        guard let first = username?.trimmingCharacters(in: .whitespaces).first else { return "" }
        return String(first).uppercased()
    }
}

/// Chip: h 36, capsule, `fill2` at rest, `accentSoft` + `accent` border when selected.
struct Chip: View {
    let title: String
    var selected = false
    var symbol: String?
    let action: () -> Void
    @Environment(\.accent) private var accent

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if let symbol { Image(systemName: symbol).font(.system(size: 13, weight: .semibold)) }
                Text(title).ds(.caption, size: 13)
            }
            .foregroundStyle(DS.Colors.textPrimary)
            .padding(.horizontal, 14)
            .frame(minHeight: 36)
            .background(selected ? accent.soft : DS.Colors.fill2, in: Capsule())
            .overlay(Capsule().stroke(selected ? accent.color : .clear, lineWidth: 1))
        }
        .pressable()
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// Small state chip used in rows (Garage, Air, Motion).
struct StateChip: View {
    let text: String
    var color: Color = DS.Colors.textSecondary

    var body: some View {
        Text(text)
            .ds(.caption)
            .foregroundStyle(color)
            .padding(.horizontal, 10)
            .frame(minHeight: 24)
            .background(color.opacity(0.16), in: Capsule())
    }
}

/// Leading icon tile: `rSmall`, off = `fill2` with `textSecondary` symbol, on = device color at 22%.
struct IconTile: View {
    let symbol: String
    let color: Color
    var on: Bool
    var size: CGFloat = 36
    var dimmed = false

    var body: some View {
        RoundedRectangle(cornerRadius: size > 40 ? 13 : DS.Radius.small, style: .continuous)
            .fill(on ? color.opacity(0.22) : DS.Colors.fill2)
            .frame(width: size, height: size)
            .overlay {
                Image(systemName: symbol)
                    .font(.system(size: size * 0.47, weight: .semibold))
                    .foregroundStyle(dimmed ? DS.Colors.textTertiary : (on ? color : DS.Colors.textSecondary))
                    .contentTransition(.symbolEffect(.replace))
            }
            .animation(Motion.tileTint, value: on)
    }
}

/// A 0.5 pt hairline (1 pt with Increase Contrast).
struct Hairline: View {
    var leading: CGFloat = 0
    @Environment(\.colorSchemeContrast) private var contrast
    var body: some View {
        Rectangle().fill(DS.Colors.stroke)
            .frame(height: contrast == .increased ? 1 : 0.5)
            .padding(.leading, leading)
    }
}

extension View {
    /// `textSecondary`, raised under Increase Contrast.
    func secondaryText() -> some View { modifier(SecondaryText()) }

    /// Number roll, or a plain cross-fade with Reduce Motion (4.2).
    func numberRoll() -> some View { modifier(NumberRoll()) }
}

private struct SecondaryText: ViewModifier {
    @Environment(\.colorSchemeContrast) private var contrast
    func body(content: Content) -> some View {
        content.foregroundStyle(contrast == .increased ? DS.Colors.textSecondaryHigh : DS.Colors.textSecondary)
    }
}

private struct NumberRoll: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    func body(content: Content) -> some View {
        if reduceMotion { content.contentTransition(.opacity) } else { content.contentTransition(.numericText()) }
    }
}
