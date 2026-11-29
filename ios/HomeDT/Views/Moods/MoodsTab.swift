import SwiftUI

struct MoodsStrip: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let mood = model.moods.active
        StatusCell(
            icon: mood?.symbol ?? "sparkles",
            label: "Active mood",
            value: mood?.title ?? "None",
            valueColor: mood?.color ?? DS.Colors.textPrimary
        )
        .animation(Motion.crossfade, value: mood)
        .padding(.horizontal, DS.Space.margin)
        .accessibilityIdentifier("strip.moods")
    }
}

struct MoodsList: View {
    @Environment(Session.self) private var session
    @Environment(AppModel.self) private var model
    @State private var confirmAway = false
    @State private var awayOrigin: CGPoint = .zero

    var body: some View {
        VStack(spacing: 10) {
            ForEach(Mood.allCases) { mood in
                MoodCard(mood: mood) { origin in
                    if mood == .away, let g = session.info(kind: "garage_door"), g.state != "closed" {
                        awayOrigin = origin
                        confirmAway = true
                    } else {
                        model.runMood(mood, session: session, origin: origin)
                    }
                }
            }
        }
        .padding(.horizontal, DS.Space.margin)
        .padding(.top, 12)
        .confirmationDialog("Away will close the garage door. Continue?", isPresented: $confirmAway, titleVisibility: .visible) {
            Button("Set Away") { model.runMood(.away, session: session, origin: awayOrigin) }
            Button("Cancel", role: .cancel) {}
        }
    }
}

/// 346 x 104 mood card (3.16).
struct MoodCard: View {
    let mood: Mood
    let onTap: (CGPoint) -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var dynamicType
    @State private var center: CGPoint = .zero

    var body: some View {
        let engine = model.moods
        let active = engine.active == mood
        let applying = engine.applying == mood
        let failed = engine.failed == mood
        Button { onTap(center) } label: {
            HStack(spacing: 14) {
                Circle().fill(mood.color.opacity(0.25)).frame(width: 52, height: 52)
                    .overlay { Image(systemName: mood.symbol).font(.system(size: 24, weight: .semibold)).foregroundStyle(mood.color) }
                VStack(alignment: .leading, spacing: 2) {
                    Text(mood.title).ds(.title).foregroundStyle(DS.Colors.textPrimary)
                    Text(applying ? "Setting \(mood.title)" : failed ? "Couldn't set \(mood.title). Some devices didn't respond." : mood.description)
                        .ds(.subhead).secondaryText()
                        .lineLimit(dynamicType.isAccessibilitySize ? nil : 2)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 4)
                Group {
                    if applying {
                        ProgressView().controlSize(.small).frame(width: 18, height: 18)
                    } else if active {
                        Text("On").ds(.caption, size: 13, weight: .semibold).foregroundStyle(DS.Colors.canvas)
                            .padding(.horizontal, 10).frame(height: 24)
                            .background(mood.color, in: Capsule())
                    } else if failed {
                        Image(systemName: "exclamationmark.triangle.fill").font(.system(size: 18)).foregroundStyle(DS.Colors.warn)
                    }
                }
                .transition(.scale(scale: 0.8).combined(with: .opacity))
            }
            .padding(16)
            .frame(maxWidth: .infinity, minHeight: 104, alignment: .leading)
            .background {
                RoundedRectangle(cornerRadius: DS.Radius.card, style: .continuous)
                    .fill(LinearGradient(colors: [mood.color.opacity(0.30), mood.color.opacity(0.08)], startPoint: .topLeading, endPoint: .bottomTrailing))
            }
            .overlay {
                RoundedRectangle(cornerRadius: DS.Radius.card, style: .continuous)
                    .stroke(active ? mood.color : DS.Colors.stroke, lineWidth: active ? 2 : 0.5)
            }
            .shadow(color: active ? mood.color.opacity(0.4) : .clear, radius: 12)
            .contentShape(RoundedRectangle(cornerRadius: DS.Radius.card, style: .continuous))
        }
        .buttonStyle(MoodPressStyle())
        .disabled(engine.applying != nil)
        .shake(failed ? engine.failures : 0, cornerRadius: DS.Radius.card)
        .animation(Motion.crossfade, value: active)
        .animation(Motion.crossfade, value: applying)
        .onGeometryChange(for: CGPoint.self) { g in
            let f = g.frame(in: .global)
            return CGPoint(x: f.midX, y: f.midY)
        } action: { center = $0 }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(mood.title)
        .accessibilityValue(active ? "\(mood.description) Active" : mood.description)
        .accessibilityHint("Double tap to set.")
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { onTap(center) }
        .accessibilityIdentifier("mood.\(mood.rawValue)")
    }
}

/// Mood card press: scale 0.97, (0.2, 0.7) (motion 21).
struct MoodPressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(Motion.moodPress, value: configuration.isPressed)
    }
}
