import SwiftUI

/// Settings > Hub (advanced): the Cloudflare Access service token and the push relay address (design.md 10.1, 10.3).
/// The token goes to the Keychain; empty fields mean no headers (the dev hub, or the hub on your own network).
struct HubAdvancedForm: View {
    @Environment(Session.self) private var session
    /// Sign-in shows only the Access token: there is no registration yet.
    var showsPushRelay = true
    var onSave: () -> Void = {}

    @State private var clientId = ""
    @State private var clientSecret = ""
    @State private var pushURL = ""
    @State private var saved = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Cloudflare Access").ds(.caption).secondaryText()
            InputField(label: "Client ID", symbol: "person.badge.key", text: $clientId, prompt: "Optional")
                .accessibilityIdentifier("access.id")
            InputField(label: "Client secret", symbol: "key.fill", text: $clientSecret, prompt: "Optional", secure: true)
                .accessibilityIdentifier("access.secret")
            Text("Only for a hub behind Cloudflare Access. Leave both empty on your own network.")
                .ds(.footnote).foregroundStyle(DS.Colors.textTertiary)
            if showsPushRelay {
                Text("Push relay").ds(.caption).secondaryText().padding(.top, 4)
                InputField(label: "Relay address on the hub", symbol: "bell.badge", text: $pushURL, prompt: MobileAppRegistrar.defaultPushURL)
                    .keyboardType(.URL)
                    .accessibilityIdentifier("access.push")
            }
            HStack {
                Spacer()
                Chip(title: saved ? "Saved" : "Save", symbol: saved ? "checkmark" : nil, action: save)
                    .accessibilityIdentifier("access.save")
            }
        }
        .onAppear {
            let c = session.access
            clientId = c.clientId
            clientSecret = c.clientSecret
            let url = session.mobileApp.pushURL
            pushURL = url == MobileAppRegistrar.defaultPushURL ? "" : url
        }
        .onChange(of: clientId) { saved = false }
        .onChange(of: clientSecret) { saved = false }
        .onChange(of: pushURL) { saved = false }
    }

    private func save() {
        session.saveAccess(AccessCredentials(clientId: clientId, clientSecret: clientSecret))
        if showsPushRelay {
            let url = pushURL
            Task { await session.setPushURL(url) }
        }
        HapticCenter.shared.play(.success)
        withAnimation(Motion.crossfade) { saved = true }
        onSave()
    }
}
