import SwiftUI

/// The base container: content on Liquid Glass, padded and rounded from the tokens.
struct GlassCard<Content: View>: View {
    var padding: CGFloat = Tokens.Spacing.md
    var cornerRadius: CGFloat = Tokens.Radius.card
    @ViewBuilder var content: Content

    var body: some View {
        content
            .padding(padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .glassEffect(.regular, in: .rect(cornerRadius: cornerRadius))
    }
}
