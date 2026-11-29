import SwiftUI

/// The top banner slot: CO danger, connection, CO elevated (design.md 3.19; motions 35, 37, 38).
struct BannerLayer: View {
    @Environment(Session.self) private var session
    @Environment(AppModel.self) private var model

    var body: some View {
        let banner = model.banner(session)
        ZStack {
            if let banner {
                BannerView(kind: banner) { session.hub.retry() }
                    .id(banner.family)
                    .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .animation(Motion.bannerIn, value: banner?.family)
        .animation(Motion.bannerTint, value: banner)
        .onChange(of: banner?.title) { _, title in
            guard let banner, let title else { return }
            var text = AttributedString([title, banner.detail].compactMap(\.self).joined(separator: ". "))
            if case .coDanger = banner { text.accessibilitySpeechAnnouncementPriority = .high }
            AccessibilityNotification.Announcement(text).post()
        }
    }
}

struct BannerView: View {
    let kind: BannerKind
    var onRetry: () -> Void

    var body: some View {
        HStack(spacing: 12) {
            Group {
                if let symbol = kind.symbol {
                    Image(systemName: symbol).font(.system(size: 18, weight: .semibold))
                        .contentTransition(.symbolEffect(.replace))
                } else {
                    ProgressView().tint(.white).controlSize(.small)
                }
            }
            .frame(width: 24)
            VStack(alignment: .leading, spacing: 1) {
                Text(kind.title).ds(.subhead, weight: .semibold).numberRoll()
                if let detail = kind.detail {
                    Text(detail).ds(.footnote).foregroundStyle(.white.opacity(0.8)).lineLimit(2)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if kind == .offline {
                Button("Retry", action: onRetry)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 12)
                    .frame(height: 28)
                    .background(.white.opacity(0.16), in: Capsule())
                    .pressable()
                    .frame(minHeight: 44)
            }
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 16)
        .frame(minHeight: DS.Frame.bannerHeight)
        .dsGlass(.alert(kind.tint), in: Capsule())
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("banner")
    }
}
