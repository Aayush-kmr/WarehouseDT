import Foundation
import WebKit

/// Serves the bundled twin (`Resources/twin/`) at `homedt://twin/...`, so the twin can be one HTML file
/// or a folder of HTML, JS, models and decoders, with correct MIME types and no file:// read-access rules.
@MainActor
final class TwinSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "homedt"
    static let host = "twin"
    static let indexURL = URL(string: "homedt://twin/index.html")!

    private let root: URL
    /// Requests WebKit hasn't stopped yet. Responding to a stopped task raises an exception.
    private var active: Set<ObjectIdentifier> = []

    init(root: URL = Bundle.main.bundleURL.appending(path: "twin", directoryHint: .isDirectory)) {
        self.root = root.standardizedFileURL
    }

    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        let key = ObjectIdentifier(task)
        active.insert(key)
        guard let url = task.request.url else {
            task.didFailWithError(URLError(.badURL))
            active.remove(key)
            return
        }
        guard let file = fileURL(for: url) else {
            finish(task, url: url, status: 404, mime: "text/plain", data: Data("Not found".utf8))
            return
        }
        Task {
            let data = await Self.read(file)
            guard self.active.contains(key) else { return }
            if let data {
                self.finish(task, url: url, status: 200, mime: Self.mimeType(forExtension: file.pathExtension), data: data)
            } else {
                self.finish(task, url: url, status: 500, mime: "text/plain", data: Data("Unreadable".utf8))
            }
        }
    }

    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {
        active.remove(ObjectIdentifier(task))
    }

    /// Maps `homedt://twin/<path>` to a file inside the twin folder. Nil for other hosts,
    /// missing files, directories without an index.html, and paths that escape the folder.
    func fileURL(for url: URL) -> URL? {
        guard url.scheme == Self.scheme, url.host() == Self.host else { return nil }
        var path = url.path(percentEncoded: false)
        if path.isEmpty || path.hasSuffix("/") { path += "index.html" }
        let candidate = root.appending(path: path).standardizedFileURL
        guard candidate.path.hasPrefix(root.path + "/") else { return nil }
        var isDir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: candidate.path, isDirectory: &isDir) else { return nil }
        if isDir.boolValue {
            let index = candidate.appending(path: "index.html")
            return FileManager.default.fileExists(atPath: index.path) ? index : nil
        }
        return candidate
    }

    nonisolated static func mimeType(forExtension ext: String) -> String {
        switch ext.lowercased() {
        case "html", "htm": return "text/html; charset=utf-8"
        case "js", "mjs": return "text/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json", "map": return "application/json; charset=utf-8"
        case "glb": return "model/gltf-binary"
        case "gltf": return "model/gltf+json"
        case "ktx2": return "image/ktx2"
        case "wasm": return "application/wasm"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "svg": return "image/svg+xml"
        case "hdr": return "image/vnd.radiance"
        case "txt": return "text/plain; charset=utf-8"
        default: return "application/octet-stream"
        }
    }

    // MARK: - Private

    /// Reads off the main actor so large models don't block the UI.
    @concurrent
    private nonisolated static func read(_ url: URL) async -> Data? {
        try? Data(contentsOf: url, options: .mappedIfSafe)
    }

    private func finish(_ task: any WKURLSchemeTask, url: URL, status: Int, mime: String, data: Data) {
        defer { active.remove(ObjectIdentifier(task)) }
        let headers = [
            "Content-Type": mime,
            "Content-Length": String(data.count),
            "Cache-Control": "no-cache",
            "Access-Control-Allow-Origin": "*",
        ]
        guard let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers) else {
            task.didFailWithError(URLError(.cannotParseResponse))
            return
        }
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }
}
