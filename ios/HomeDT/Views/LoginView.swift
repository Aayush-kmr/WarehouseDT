import SwiftUI

struct LoginView: View {
    @Environment(Session.self) private var session

    @AppStorage("hubURL") private var hubURL = "http://localhost:8123"
    @State private var username = ""
    @State private var password = ""
    @State private var code = ""
    @State private var mfaFlowId: String?
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Hub address", text: $hubURL)
                        .keyboardType(.URL)
                        .textContentType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                } header: {
                    Text("Warehouse hub")
                } footer: {
                    Text("Your Nabu Casa or Cloudflare address, for example https://warehouse.example.com")
                }

                if mfaFlowId == nil {
                    Section("Account") {
                        TextField("Username", text: $username)
                            .textContentType(.username)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                        SecureField("Password", text: $password)
                            .textContentType(.password)
                    }
                } else {
                    Section("Two-factor code") {
                        TextField("6-digit code", text: $code)
                            .keyboardType(.numberPad)
                            .textContentType(.oneTimeCode)
                    }
                }

                if let error {
                    Section { Text(error).foregroundStyle(.red) }
                }

                Section {
                    Button(action: submit) {
                        HStack {
                            Text(mfaFlowId == nil ? "Sign in" : "Verify")
                            Spacer()
                            if busy { ProgressView() }
                        }
                    }
                    .disabled(busy || !canSubmit)
                    if mfaFlowId != nil {
                        Button("Start over", role: .cancel) { mfaFlowId = nil; code = ""; error = nil }
                    }
                }

                Section {
                    Toggle("Dev hub (demo devices)", isOn: Binding(
                        get: { session.useDevEntityMap },
                        set: { session.setUseDevEntityMap($0) }
                    ))
                    #if DEBUG
                    Button("Try the demo, no hub") { session.setDemoMode(true) }
                    #endif
                } footer: {
                    Text("Only for testing against the dev hub in hub/dev.")
                }
            }
            .navigationTitle("HomeDT")
        }
    }

    private var canSubmit: Bool {
        mfaFlowId == nil ? (!username.isEmpty && !password.isEmpty && baseURL != nil) : code.count >= 6
    }

    private var baseURL: URL? {
        let trimmed = hubURL.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: trimmed), url.scheme == "http" || url.scheme == "https", url.host() != nil else { return nil }
        return url
    }

    private func submit() {
        guard let baseURL else { error = "Enter a full address starting with https://"; return }
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do {
                let result: LoginResult
                if let flow = mfaFlowId {
                    result = try await session.submitMFA(baseURL: baseURL, flowId: flow, code: code)
                } else {
                    result = try await session.signIn(baseURL: baseURL, username: username, password: password)
                }
                if case .needsMFA(let flow) = result { mfaFlowId = flow }
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}
