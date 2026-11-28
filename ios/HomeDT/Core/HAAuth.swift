import Foundation

/// Tokens for one Home Assistant user. Stored in the Keychain.
struct HATokens: Codable, Equatable {
    var baseURL: URL
    var accessToken: String
    var refreshToken: String
    var expiresAt: Date

    var isExpired: Bool { Date() > expiresAt.addingTimeInterval(-60) }
}

enum HAAuthError: LocalizedError {
    case invalidAuth
    case invalidCode
    case server(String)
    case unexpected

    var errorDescription: String? {
        switch self {
        case .invalidAuth: return "Wrong username or password."
        case .invalidCode: return "That code didn't work. Try again."
        case .server(let msg): return msg
        case .unexpected: return "Unexpected response from the hub."
        }
    }
}

enum LoginResult {
    case success(HATokens)
    case needsMFA(flowId: String)
}

/// Home Assistant's native login flow: username and password (plus a two-factor code if enabled),
/// exchanged for an access token and a refresh token.
/// https://developers.home-assistant.io/docs/auth_api
enum HAAuth {
    // HA requires a URL client ID. The redirect URI shares its host, so HA accepts it without fetching anything.
    static let clientID = "https://aayush-kmr.github.io/WarehouseDT/"
    static let redirectURI = "https://aayush-kmr.github.io/WarehouseDT/auth"

    static func login(baseURL: URL, username: String, password: String) async throws -> LoginResult {
        let start = try await postJSON(baseURL.appending(path: "auth/login_flow"), [
            "client_id": clientID,
            "handler": ["homeassistant", NSNull()] as [Any],
            "redirect_uri": redirectURI,
        ])
        guard let flowId = start["flow_id"] as? String else { throw HAAuthError.unexpected }
        let step = try await postJSON(baseURL.appending(path: "auth/login_flow/\(flowId)"), [
            "client_id": clientID,
            "username": username,
            "password": password,
        ])
        return try await handle(step, baseURL: baseURL, flowId: flowId)
    }

    static func submitMFA(baseURL: URL, flowId: String, code: String) async throws -> LoginResult {
        let step = try await postJSON(baseURL.appending(path: "auth/login_flow/\(flowId)"), [
            "client_id": clientID,
            "code": code,
        ])
        return try await handle(step, baseURL: baseURL, flowId: flowId)
    }

    static func refresh(_ tokens: HATokens) async throws -> HATokens {
        let json = try await postForm(tokens.baseURL.appending(path: "auth/token"), [
            "grant_type": "refresh_token",
            "refresh_token": tokens.refreshToken,
            "client_id": clientID,
        ])
        guard let access = json["access_token"] as? String else { throw HAAuthError.invalidAuth }
        var next = tokens
        next.accessToken = access
        next.expiresAt = Date().addingTimeInterval(json["expires_in"] as? Double ?? 1800)
        return next
    }

    static func revoke(_ tokens: HATokens) async {
        _ = try? await postForm(tokens.baseURL.appending(path: "auth/revoke"), ["token": tokens.refreshToken])
    }

    // MARK: - Private

    private static func handle(_ step: [String: Any], baseURL: URL, flowId: String) async throws -> LoginResult {
        switch step["type"] as? String {
        case "create_entry":
            guard let code = step["result"] as? String else { throw HAAuthError.unexpected }
            return .success(try await exchange(code: code, baseURL: baseURL))
        case "form":
            if let errors = step["errors"] as? [String: Any], let base = errors["base"] as? String {
                throw base == "invalid_code" ? HAAuthError.invalidCode : HAAuthError.invalidAuth
            }
            if step["step_id"] as? String == "mfa" { return .needsMFA(flowId: flowId) }
            throw HAAuthError.unexpected
        case "abort":
            throw HAAuthError.server("Login stopped: \(step["reason"] as? String ?? "unknown reason").")
        default:
            throw HAAuthError.unexpected
        }
    }

    private static func exchange(code: String, baseURL: URL) async throws -> HATokens {
        let json = try await postForm(baseURL.appending(path: "auth/token"), [
            "grant_type": "authorization_code",
            "code": code,
            "client_id": clientID,
        ])
        guard let access = json["access_token"] as? String, let refresh = json["refresh_token"] as? String else {
            throw HAAuthError.unexpected
        }
        return HATokens(
            baseURL: baseURL,
            accessToken: access,
            refreshToken: refresh,
            expiresAt: Date().addingTimeInterval(json["expires_in"] as? Double ?? 1800)
        )
    }

    private static func postJSON(_ url: URL, _ body: [String: Any]) async throws -> [String: Any] {
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        return try await send(req)
    }

    private static func postForm(_ url: URL, _ fields: [String: String]) async throws -> [String: Any] {
        var allowed = CharacterSet.alphanumerics
        allowed.insert(charactersIn: "-._~")
        let body = fields
            .map { "\($0.key)=\($0.value.addingPercentEncoding(withAllowedCharacters: allowed) ?? "")" }
            .joined(separator: "&")
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        req.httpBody = Data(body.utf8)
        return try await send(req)
    }

    private static func send(_ req: URLRequest) async throws -> [String: Any] {
        let (data, response) = try await URLSession.shared.data(for: req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        if status == 400 || status == 401 || status == 403 {
            if json["error"] as? String == "invalid_grant" { throw HAAuthError.invalidAuth }
        }
        guard (200..<300).contains(status) else {
            let msg = json["message"] as? String ?? json["error_description"] as? String ?? "Hub returned HTTP \(status)."
            throw HAAuthError.server(msg)
        }
        return json
    }
}
