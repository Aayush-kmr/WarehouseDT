import SwiftUI

/// Sign in, two-factor and connecting, over the model (design.md 3.23, 6.8; motions 39 to 41).
/// No app name anywhere: the greeting is `Welcome`, or `Welcome, {username}` once a username is remembered.
struct LoginScreen: View {
    let onFinished: () -> Void

    @Environment(Session.self) private var session
    @Environment(AppModel.self) private var model
    @Environment(\.accent) private var accent
    @Environment(\.reduceMotion) private var reduceMotion

    enum Step: Int { case signIn, twoFactor, connecting }
    enum Field: Hashable { case hub, username, password, code }

    @AppStorage("hubURL") private var hubURL = ""
    @State private var username = ""
    @State private var password = ""
    @State private var code = ""
    @State private var showPassword = false
    @State private var step: Step = .signIn
    @State private var forward = true
    @State private var flowId: String?
    @State private var busy = false
    @State private var error: (field: Field, text: String)?
    @State private var shakes = 0
    @State private var leaving = false
    @State private var greetingName: String?
    @State private var showAdvanced = false
    @FocusState private var focus: Field?

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .top) {
                TwinSlot(bridge: model.bridge).ignoresSafeArea().accessibilityHidden(true)
                    .opacity(leaving ? 1 : 0.999)
                LinearGradient(stops: [
                    .init(color: DS.Colors.canvas.opacity(0.55), location: 0),
                    .init(color: DS.Colors.canvas.opacity(0.35), location: 0.45),
                    .init(color: DS.Colors.canvas.opacity(0.85), location: 1),
                ], startPoint: .top, endPoint: .bottom)
                .ignoresSafeArea()
                .opacity(leaving ? 0 : 1)
                .allowsHitTesting(false)
                TwinLoadingCover()

                greeting
                    .padding(.top, 118 - geo.safeAreaInsets.top)

                VStack {
                    Spacer()
                    card
                        .scaleEffect(leaving ? 0.94 : 1)
                        .opacity(leaving ? 0 : 1)
                        .padding(.horizontal, 8)
                        .padding(.bottom, max(26 - geo.safeAreaInsets.bottom, 0) + 26)
                }
                .ignoresSafeArea(.container, edges: .bottom)
            }
        }
        .onAppear {
            if LaunchOptions.resetUser { hubURL = "" }
            if hubURL.isEmpty, session.useDevHub { hubURL = Session.devHubURL }
            if let u = session.username, username.isEmpty { username = u }
        }
        .onChange(of: session.isSignedIn) { _, signedIn in
            if signedIn { connect() }
        }
    }

    // MARK: - Greeting

    private var greetingText: String {
        if let greetingName { return AccountStore.greeting(for: greetingName) }
        return session.greeting
    }

    private var greeting: some View {
        VStack(spacing: 10) {
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .fill(accent.color.opacity(0.26))
                .frame(width: 64, height: 64)
                .overlay { Image(systemName: "cube").font(.system(size: 32, weight: .semibold)).foregroundStyle(accent.textColor) }
                .accessibilityHidden(true)
            Text(greetingText)
                .font(.system(size: 34, weight: .bold))
                .foregroundStyle(DS.Colors.textPrimary)
                .multilineTextAlignment(.center)
                .contentTransition(reduceMotion ? .opacity : .numericText())
                .animation(Motion.greeting, value: greetingText)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("login.greeting")
            Text("Your warehouse, live.").ds(.body).foregroundStyle(DS.Colors.taglineText)
        }
        .padding(.horizontal, 20)
        .frame(maxWidth: .infinity)
    }

    // MARK: - Card

    private var card: some View {
        ZStack {
            switch step {
            case .signIn: signInStep.transition(stepTransition)
            case .twoFactor: twoFactorStep.transition(stepTransition)
            case .connecting: connectingStep.transition(stepTransition)
            }
        }
        .padding(.vertical, 24)
        .padding(.horizontal, 20)
        .frame(maxWidth: .infinity)
        .dsGlass(.sheet, cornerRadius: DS.Radius.sheet)
        .shake(shakes, cornerRadius: DS.Radius.sheet)
        .clipped()
    }

    private var stepTransition: AnyTransition {
        if reduceMotion { return .opacity }
        return .asymmetric(
            insertion: .offset(x: forward ? 40 : -40).combined(with: .opacity),
            removal: .offset(x: forward ? -40 : 40).combined(with: .opacity)
        )
    }

    private var signInStep: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Sign in").ds(.title).foregroundStyle(DS.Colors.textPrimary).accessibilityAddTraits(.isHeader)
            InputField(label: "Hub address", symbol: "network", text: $hubURL, prompt: "home.example.com",
                       error: error?.field == .hub ? error?.text : nil, focused: focus == .hub)
                .focused($focus, equals: .hub)
                .keyboardType(.URL)
                .textContentType(.URL)
                .submitLabel(.next)
                .onSubmit { focus = .username }
                .accessibilityIdentifier("login.hub")
            InputField(label: "Username", symbol: "person.fill", text: $username,
                       error: error?.field == .username ? error?.text : nil, focused: focus == .username)
                .focused($focus, equals: .username)
                .textContentType(.username)
                .submitLabel(.next)
                .onSubmit { focus = .password }
                .accessibilityIdentifier("login.username")
            InputField(label: "Password", symbol: "lock.fill", text: $password, secure: !showPassword,
                       error: error?.field == .password ? error?.text : nil, focused: focus == .password) {
                Button { showPassword.toggle() } label: {
                    Image(systemName: showPassword ? "eye.slash" : "eye").font(.system(size: 15)).foregroundStyle(DS.Colors.textTertiary)
                        .frame(width: 44, height: 44)
                }
                .accessibilityLabel(showPassword ? "Hide password" : "Show password")
            }
            .focused($focus, equals: .password)
            .textContentType(.password)
            .submitLabel(.go)
            .onSubmit(signIn)
            .accessibilityIdentifier("login.password")
            PrimaryButton(title: "Sign in", busy: busy, enabled: canSignIn, action: signIn)
                .padding(.top, 4)
                .accessibilityIdentifier("login.signin")
            // A hub behind Cloudflare Access needs its token before the first sign-in (10.1 layer 4).
            Button("Advanced") { showAdvanced = true }
                .ds(.footnote)
                .foregroundStyle(DS.Colors.textTertiary)
                .frame(maxWidth: .infinity, minHeight: 32)
                .accessibilityIdentifier("login.advanced")
                .sheet(isPresented: $showAdvanced) {
                    ScrollView {
                        HubAdvancedForm(showsPushRelay: false) { showAdvanced = false }
                            .padding(DS.Space.margin)
                    }
                    .presentationDetents([.medium])
                    .presentationBackground(DS.Colors.canvasRaised)
                    .preferredColorScheme(.dark)
                }
        }
    }

    private var twoFactorStep: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                IconButton(symbol: "chevron.left", label: "Back", size: 36) { back() }
                Text("Enter your code").ds(.title).foregroundStyle(DS.Colors.textPrimary).accessibilityAddTraits(.isHeader)
            }
            Text("Open your authenticator app and enter the 6-digit code for Home Assistant.")
                .ds(.body).secondaryText().fixedSize(horizontal: false, vertical: true)
            CodeField(code: $code, error: error?.field == .code ? error?.text : nil) { verify() }
                .focused($focus, equals: .code)
            PrimaryButton(title: "Verify", busy: busy, enabled: code.count == 6, action: verify)
                .accessibilityIdentifier("login.verify")
            Button("Back") { back() }
                .ds(.headline)
                .foregroundStyle(accent.textColor)
                .frame(maxWidth: .infinity, minHeight: 44)
        }
    }

    private var connectingStep: some View {
        let progress: Double = model.bridge.isShown && session.hub.status == .connected ? 1 : session.hub.status == .connected ? 0.7 : 0.3
        return VStack(spacing: 14) {
            ZStack {
                Circle().stroke(DS.Colors.fill2, lineWidth: 4)
                Circle().trim(from: 0, to: 0.28).stroke(accent.color, style: StrokeStyle(lineWidth: 4, lineCap: .round))
                    .rotationEffect(.degrees(reduceMotion ? 0 : -90))
                    .phaseAnimator([0.0, 360.0]) { v, a in v.rotationEffect(.degrees(reduceMotion ? 0 : a)) } animation: { a in
                        a == 360 ? .linear(duration: 1.1) : nil
                    }
            }
            .frame(width: 56, height: 56)
            .accessibilityHidden(true)
            VStack(spacing: 2) {
                Text(AccountStore.greeting(for: greetingName ?? session.username)).ds(.headline).foregroundStyle(DS.Colors.textPrimary)
                Text("Loading your warehouse").ds(.subhead).secondaryText()
            }
            ZStack(alignment: .leading) {
                Capsule().fill(DS.Colors.fill2)
                Capsule().fill(accent.color).frame(width: 200 * progress)
                    .animation(.easeInOut(duration: 0.5), value: progress)
            }
            .frame(width: 200, height: 4)
            .accessibilityElement()
            .accessibilityLabel("Loading your warehouse")
            .accessibilityValue("\(Int(progress * 100)) percent")
            Text(session.hubAddress).font(.system(.footnote, design: .monospaced)).foregroundStyle(DS.Colors.textTertiary)
        }
        .frame(maxWidth: .infinity)
        .accessibilityIdentifier("login.connecting")
    }

    // MARK: - Actions

    private var canSignIn: Bool { !username.isEmpty && !password.isEmpty && !hubURL.trimmingCharacters(in: .whitespaces).isEmpty }

    private var baseURL: URL? {
        var t = hubURL.trimmingCharacters(in: .whitespacesAndNewlines)
        if !t.contains("://") { t = "https://" + t }
        guard let url = URL(string: t), url.scheme == "http" || url.scheme == "https", url.host() != nil else { return nil }
        return url
    }

    private func go(_ next: Step, forward f: Bool = true) {
        forward = f
        withAnimation(reduceMotion ? Motion.reducedFade : Motion.loginStep) { step = next }
    }

    private func fail(_ field: Field, _ text: String) {
        withAnimation(Motion.crossfade) { error = (field, text) }
        shakes += 1
        HapticCenter.shared.play(.warning)
    }

    private func signIn() {
        guard canSignIn, !busy else { return }
        guard let url = baseURL else { fail(.hub, "Can't reach the hub. Check the address and try again."); return }
        busy = true
        error = nil
        focus = nil
        // The username exactly as typed, never the account's display name.
        let typed = username
        Task {
            defer { busy = false }
            do {
                switch try await session.signIn(baseURL: url, username: typed, password: password) {
                case .needsMFA(let id):
                    flowId = id
                    code = ""
                    go(.twoFactor)
                    try? await Task.sleep(for: .milliseconds(450))
                    focus = .code
                case .success:
                    greetingName = typed
                }
            } catch let e as HAAuthError {
                switch e {
                case .invalidAuth: fail(.password, "Wrong username or password.")
                case .invalidCode: fail(.code, "That code didn't work. Try the next one.")
                default: fail(.password, "Something went wrong. Try again.")
                }
            } catch is URLError {
                fail(.hub, "Can't reach the hub. Check the address and try again.")
            } catch {
                fail(.password, "Something went wrong. Try again.")
            }
        }
    }

    private func verify() {
        guard code.count == 6, !busy, let url = baseURL, let flowId else { return }
        busy = true
        error = nil
        let typed = username
        Task {
            defer { busy = false }
            do {
                if case .success = try await session.submitMFA(baseURL: url, flowId: flowId, code: code) {
                    greetingName = typed
                }
            } catch HAAuthError.invalidCode {
                code = ""
                fail(.code, "That code didn't work. Try the next one.")
            } catch is URLError {
                fail(.code, "Can't reach the hub. Check the address and try again.")
            } catch {
                fail(.code, "Something went wrong. Try again.")
            }
        }
    }

    private func back() {
        error = nil
        code = ""
        go(.signIn, forward: false)
    }

    /// Motion 41: the greeting rolls to the username, the card scales to 0.94 and fades, the model fades up.
    private func connect() {
        focus = nil
        greetingName = greetingName ?? session.username
        go(.connecting)
        Task {
            let deadline = Date().addingTimeInterval(10)
            while Date() < deadline, !(session.hub.status == .connected && model.bridge.isShown) {
                try? await Task.sleep(for: .milliseconds(150))
            }
            if LaunchOptions.loginStep == "connecting" { return }
            try? await Task.sleep(for: .milliseconds(700))
            HapticCenter.shared.play(.success)
            // One continuous shot (9.7): the camera dollies from its high wide pose into the Devices framing
            // while the card fades and the model fades up.
            model.loginHandoff(screen: model.bridge.webView.bounds.size)
            withAnimation(Motion.loginCardOut) { leaving = true }
            try? await Task.sleep(for: .milliseconds(350))
            onFinished()
        }
    }
}

// MARK: - Inputs (3.21)

/// 56 high, `fill1`, `rCell`, floating label inside, leading symbol; focus and error borders.
struct InputField<Trailing: View>: View {
    let label: String
    let symbol: String
    @Binding var text: String
    var prompt: String = ""
    var secure = false
    var error: String?
    var focused = false
    @ViewBuilder var trailing: Trailing
    @Environment(\.accent) private var accent
    @FocusState private var inner: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 12) {
                Image(systemName: symbol).font(.system(size: 17)).foregroundStyle(DS.Colors.textTertiary).frame(width: 22)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 1) {
                    Text(label).ds(.caption).secondaryText().accessibilityHidden(true)
                    Group {
                        if secure {
                            SecureField("", text: $text, prompt: Text(prompt).foregroundStyle(DS.Colors.textTertiary))
                        } else {
                            TextField("", text: $text, prompt: Text(prompt).foregroundStyle(DS.Colors.textTertiary))
                        }
                    }
                    .ds(.body)
                    .foregroundStyle(DS.Colors.textPrimary)
                    .focused($inner)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .accessibilityLabel(label)
                    .accessibilityValue(error.map { "\(text). \($0)" } ?? text)
                }
                trailing
            }
            .padding(.leading, 14)
            .padding(.trailing, 4)
            .frame(minHeight: 56)
            .background(DS.Colors.fill1, in: RoundedRectangle(cornerRadius: DS.Radius.cell, style: .continuous))
            .contentShape(Rectangle())
            .onTapGesture { inner = true }
            .overlay {
                RoundedRectangle(cornerRadius: DS.Radius.cell, style: .continuous)
                    .stroke(error != nil ? DS.Colors.danger : (focused || inner) ? accent.color : .clear, lineWidth: 1)
            }
            if let error {
                ErrorLine(text: error)
            }
        }
    }
}

extension InputField where Trailing == EmptyView {
    init(label: String, symbol: String, text: Binding<String>, prompt: String = "", secure: Bool = false, error: String? = nil, focused: Bool = false) {
        self.init(label: label, symbol: symbol, text: text, prompt: prompt, secure: secure, error: error, focused: focused) { EmptyView() }
    }
}

struct ErrorLine: View {
    let text: String
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 5) {
            Image(systemName: "exclamationmark.triangle.fill").font(.system(size: 13))
            Text(text).ds(.footnote)
        }
        .foregroundStyle(DS.Colors.dangerText)
        .transition(.opacity)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("login.error")
    }
}

/// Six boxes 46 x 56 over one hidden one-time-code field; submits on the sixth digit (3.21).
struct CodeField: View {
    @Binding var code: String
    var error: String?
    let onComplete: () -> Void
    @FocusState private var focused: Bool
    @Environment(\.accent) private var accent

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ZStack {
                TextField("", text: $code)
                    .keyboardType(.numberPad)
                    .textContentType(.oneTimeCode)
                    .focused($focused)
                    .foregroundStyle(.clear)
                    .tint(.clear)
                    .frame(width: 1, height: 1)
                    .opacity(0.02)
                    .accessibilityLabel("Two-factor code")
                    .accessibilityValue("\(code.count) of 6 digits")
                    .accessibilityIdentifier("login.code")
                    .onChange(of: code) { _, v in
                        let digits = String(v.filter(\.isNumber).prefix(6))
                        if digits != v { code = digits }
                        if digits.count == 6 { onComplete() }
                    }
                HStack(spacing: 8) {
                    ForEach(0..<6, id: \.self) { i in
                        let chars = Array(code)
                        Text(i < chars.count ? String(chars[i]) : "")
                            .ds(.valueMedium)
                            .foregroundStyle(DS.Colors.textPrimary)
                            .frame(width: 46, height: 56)
                            .background(DS.Colors.fill1, in: RoundedRectangle(cornerRadius: DS.Radius.cell, style: .continuous))
                            .overlay {
                                RoundedRectangle(cornerRadius: DS.Radius.cell, style: .continuous)
                                    .stroke(error != nil ? DS.Colors.danger : (focused && i == min(code.count, 5)) ? accent.color : .clear, lineWidth: 1)
                            }
                    }
                }
                .frame(maxWidth: .infinity)
                .contentShape(Rectangle())
                .onTapGesture { focused = true }
                .accessibilityHidden(true)
            }
            if let error { ErrorLine(text: error) }
        }
        .onAppear { focused = true }
    }
}
