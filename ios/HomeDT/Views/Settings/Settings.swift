import SwiftUI

/// Settings tiles inside the sheet at full (design.md 3.22, 6.9). No grouped form.
struct SettingsView: View {
    @Environment(Session.self) private var session
    @Environment(AppModel.self) private var model
    @State private var confirmReset = false
    @State private var confirmSignOut = false
    @State private var showAdvanced = false

    private var username: String { session.displayUsername }

    var body: some View {
        VStack(spacing: DS.Space.s4) {
            account
            if let me = model.people.me { GhostModeTile(person: me) }
            hub
            #if DEBUG
            devHub
            #endif
            VStack(spacing: 12) {
                WideButton(title: "Place devices", symbol: "mappin.and.ellipse", role: .neutral) {
                    withAnimation(Motion.cardOpen) { model.startPlacing() }
                }
                .accessibilityHint("Move pins to where the devices really are.")
                .accessibilityIdentifier("placeDevices")
                WideButton(title: "Reset device positions", symbol: "arrow.counterclockwise", role: .neutral) { confirmReset = true }
                    .confirmationDialog("Reset all pins to their default spots?", isPresented: $confirmReset, titleVisibility: .visible) {
                        Button("Reset", role: .destructive) { model.resetDevicePositions() }
                        Button("Cancel", role: .cancel) {}
                    }
                    .accessibilityIdentifier("resetPositions")
                WideButton(title: "Sign out", symbol: "rectangle.portrait.and.arrow.right", role: .destructive) { confirmSignOut = true }
                    .confirmationDialog("Sign out of \(username)?", isPresented: $confirmSignOut, titleVisibility: .visible) {
                        Button("Sign out", role: .destructive) {
                            model.closeSettings()
                            Task { await session.signOut() }
                        }
                        Button("Cancel", role: .cancel) {}
                    }
                    .accessibilityIdentifier("signout")
            }
            .padding(.top, 8)
            Text(version).ds(.caption).foregroundStyle(DS.Colors.textTertiary).padding(.top, 4)
        }
        .padding(.horizontal, DS.Space.margin)
        .padding(.top, 8)
        .accessibilityIdentifier("settings")
    }

    private var account: some View {
        HStack(spacing: 14) {
            ProfileBadge(username: username, size: 52)
            VStack(alignment: .leading, spacing: 2) {
                Text(username).ds(.headline).foregroundStyle(DS.Colors.textPrimary)
                Text("Signed in").ds(.subhead).secondaryText()
            }
            Spacer()
        }
        .padding(.horizontal, 18)
        .frame(maxWidth: .infinity, minHeight: 88)
        .background(DS.Colors.fill1, in: RoundedRectangle(cornerRadius: DS.Radius.group, style: .continuous))
        .accessibilityElement(children: .combine)
    }

    private var hub: some View {
        let online = session.hub.status == .connected
        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Text("Hub").ds(.caption).secondaryText()
                Spacer()
            }
            HStack(spacing: 8) {
                Circle().fill(online ? DS.Colors.good : DS.Colors.danger).frame(width: 8, height: 8)
                Text(online ? "Connected" : "Offline").ds(.headline).foregroundStyle(DS.Colors.textPrimary)
                Spacer()
                if online, let ms = session.hub.latencyMs {
                    Text("\(ms) ms").ds(.caption).secondaryText()
                }
            }
            Text(session.hubAddress).font(.system(.footnote, design: .monospaced)).secondaryText().lineLimit(1).truncationMode(.middle)
            HStack(spacing: 8) {
                Chip(title: "Change hub", symbol: "arrow.left.arrow.right") {
                    model.closeSettings()
                    Task { await session.signOut(keepUsername: true) }
                }
                Chip(title: "Advanced", selected: showAdvanced, symbol: "slider.horizontal.3") {
                    withAnimation(Motion.crossfade) { showAdvanced.toggle() }
                }
                .accessibilityIdentifier("hub.advanced")
            }
            if showAdvanced {
                HubAdvancedForm()
                    .padding(.top, 6)
                    .transition(.opacity)
            }
        }
        .padding(18)
        .frame(maxWidth: .infinity, minHeight: 132, alignment: .leading)
        .background(DS.Colors.fill1, in: RoundedRectangle(cornerRadius: DS.Radius.group, style: .continuous))
        .accessibilityElement(children: .contain)
    }

    #if DEBUG
    private var devHub: some View {
        HStack(spacing: 12) {
            Image(systemName: "wrench").font(.system(size: 17, weight: .semibold)).foregroundStyle(DS.Colors.warn)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text("Dev hub").ds(.headline).foregroundStyle(DS.Colors.textPrimary)
                    Text("DEBUG").font(.system(size: 11, weight: .bold)).foregroundStyle(DS.Colors.warn)
                        .padding(.horizontal, 6).padding(.vertical, 2)
                        .background(DS.Colors.warn.opacity(0.16), in: Capsule())
                }
                Text("Use the local test hub instead of the warehouse").ds(.footnote).secondaryText()
            }
            Spacer(minLength: 4)
            Toggle("Dev hub", isOn: Binding(get: { session.useDevHub }, set: { session.setUseDevHub($0) }))
                .labelsHidden()
                .accessibilityIdentifier("devhub.toggle")
        }
        .padding(.horizontal, 16)
        .frame(maxWidth: .infinity, minHeight: 64)
        .background(DS.Colors.fill1, in: RoundedRectangle(cornerRadius: DS.Radius.group, style: .continuous))
    }
    #endif

    private var version: String {
        let v = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?"
        let b = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "?"
        return "Version \(v) (\(b))"
    }
}
