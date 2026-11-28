#if DEBUG
import SwiftUI

/// Every token and component on one screen, so screenshots can verify them. DEBUG only, from Settings.
struct DesignSystemPreview: View {
    @State private var pulse = false
    @State private var hapticTrigger = 0
    @State private var hapticIndex = 0

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Tokens.Spacing.lg) {
                section("Colors") {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 76), spacing: Tokens.Spacing.sm)], spacing: Tokens.Spacing.sm) {
                        ForEach(Tokens.Colors.all, id: \.name) { item in
                            VStack(spacing: Tokens.Spacing.xxs) {
                                RoundedRectangle(cornerRadius: Tokens.Radius.sm)
                                    .fill(item.color)
                                    .frame(height: 44)
                                    .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.sm).stroke(.white.opacity(0.15)))
                                Text(item.name).font(Tokens.Typography.caption).foregroundStyle(Tokens.Colors.textSecondary)
                            }
                        }
                    }
                }

                section("Type") {
                    ForEach(Tokens.Typography.all, id: \.name) { item in
                        HStack(alignment: .firstTextBaseline) {
                            Text(item.name == "number" ? "68.4°" : "Warehouse").font(item.font)
                            Spacer()
                            Text(item.name).font(Tokens.Typography.caption).foregroundStyle(Tokens.Colors.textSecondary)
                        }
                    }
                }

                section("Spacing") {
                    ForEach(Tokens.Spacing.all, id: \.name) { item in
                        HStack {
                            Rectangle().fill(Tokens.Colors.accent).frame(width: item.value * 4, height: 10)
                            Text("\(item.name) \(Int(item.value))").font(Tokens.Typography.caption)
                        }
                    }
                }

                section("Radii") {
                    HStack(spacing: Tokens.Spacing.sm) {
                        ForEach(Tokens.Radius.all, id: \.name) { item in
                            VStack {
                                RoundedRectangle(cornerRadius: item.value).fill(Tokens.Colors.surface).frame(width: 64, height: 64)
                                Text("\(item.name) \(Int(item.value))").font(Tokens.Typography.caption)
                            }
                        }
                    }
                }

                section("Glass card") {
                    GlassCard {
                        VStack(alignment: .leading, spacing: Tokens.Spacing.xs) {
                            Text("Man cave").font(Tokens.Typography.title)
                            Text("70.2°").font(Tokens.Typography.number)
                            Text("2 lights on").font(Tokens.Typography.caption).foregroundStyle(Tokens.Colors.textSecondary)
                        }
                    }
                }

                section("Motion") {
                    HStack(spacing: Tokens.Spacing.md) {
                        ForEach(Motion.all, id: \.name) { item in
                            VStack {
                                Circle().fill(Tokens.Colors.accent).frame(width: 28, height: 28)
                                    .offset(y: pulse ? -16 : 0)
                                    .motion(item.animation, value: pulse)
                                Text(item.name).font(Tokens.Typography.caption)
                            }
                        }
                        Spacer()
                        Button("Play") { pulse.toggle() }.buttonStyle(.glass)
                    }
                }

                section("Haptics") {
                    HStack {
                        ForEach(Array(Haptics.all.enumerated()), id: \.element.name) { i, item in
                            Button(item.name) { hapticIndex = i; hapticTrigger += 1 }
                                .font(Tokens.Typography.caption)
                                .buttonStyle(.glass)
                        }
                    }
                    .sensoryFeedback(trigger: hapticTrigger) { _, _ in Haptics.all[hapticIndex].feedback }
                }
            }
            .padding(Tokens.Spacing.md)
        }
        .background(Tokens.Colors.canvas)
        .foregroundStyle(Tokens.Colors.textPrimary)
        .navigationTitle("Design system")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func section<C: View>(_ title: String, @ViewBuilder _ content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: Tokens.Spacing.sm) {
            Text(title.uppercased()).font(Tokens.Typography.caption).foregroundStyle(Tokens.Colors.textSecondary)
            content()
        }
    }
}
#endif
