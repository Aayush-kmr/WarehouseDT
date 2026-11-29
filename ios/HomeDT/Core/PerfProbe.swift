import Darwin
import QuartzCore
import UIKit

/// Frame and memory sampling for `scripts/device-perf.sh` (launch argument `-perf`, any build configuration).
/// Once a second it appends one JSON line to `Documents/perf.jsonl`: the main thread's frame rate and hitches
/// (a `CADisplayLink`), the twin's own frame rate (a `requestAnimationFrame` counter in the page) and renderer
/// stats, anchor messages and pin layouts per second, the app's memory footprint and the thermal state.
/// Off without `-perf`: nothing runs and nothing is counted.
@MainActor
final class PerfProbe {
    static let shared = PerfProbe()

    /// Injected into the twin page with `-perf`: counts animation frames and the longest gap between two.
    static let pageCounter = """
    (function(){var p=window.__perf={n:0,last:0,worst:0};function f(t){if(p.last){var d=t-p.last;if(d>p.worst)p.worst=d;}\
    p.last=t;p.n++;requestAnimationFrame(f);}requestAnimationFrame(f);})()
    """
    private static let pageRead = """
    (function(){var p=window.__perf||{};var r={n:p.n||0,worst:p.worst||0,v:p.variant,c:p.cycle,vis:document.visibilityState};\
    try{var c=document.querySelector('canvas');var g=c&&(c.getContext('webgl2')||c.getContext('webgl'));r.lost=g?g.isContextLost():null;}catch(e){}p.n=0;p.worst=0;\
    try{r.s=window.__twin.debug.stats();}catch(e){}return JSON.stringify(r);})()
    """

    private var link: CADisplayLink?
    private var lastFrame: CFTimeInterval = 0
    private var frames = 0
    private var hitches = 0
    private var worst: CFTimeInterval = 0
    private var counts: [String: Int] = [:]
    private var file: FileHandle?
    private weak var bridge: TwinBridge?
    private var experimentRan = false

    /// Counts one event of `name` for the current second (pin layouts, anchor messages). Free without `-perf`.
    static func count(_ name: String) {
        guard LaunchOptions.perf else { return }
        shared.counts[name, default: 0] += 1
    }

    func start(bridge: TwinBridge) {
        guard LaunchOptions.perf, link == nil else { return }
        self.bridge = bridge
        let url = URL.documentsDirectory.appending(path: "perf.jsonl")
        FileManager.default.createFile(atPath: url.path(), contents: nil)
        file = try? FileHandle(forWritingTo: url)
        let link = CADisplayLink(target: LinkTarget { [weak self] l in self?.frame(l) }, selector: #selector(LinkTarget.tick(_:)))
        link.add(to: .main, forMode: .common)
        self.link = link
        Task { [weak self] in
            while let self {
                try? await Task.sleep(for: .seconds(1))
                await self.sample()
            }
        }
    }

    private func frame(_ l: CADisplayLink) {
        if lastFrame > 0 {
            let gap = l.timestamp - lastFrame
            // A hitch: a frame that took more than one and a half frame intervals.
            if gap > l.duration * 1.5 { hitches += 1 }
            worst = max(worst, gap)
        }
        lastFrame = l.timestamp
        frames += 1
    }

    private func sample() async {
        var line: [String: Any] = [
            "t": Date().timeIntervalSince1970,
            "fps": frames,
            "hitches": hitches,
            "worstMs": (worst * 1000).rounded(),
            "memMB": Self.footprintMB(),
            "availMB": Double(os_proc_available_memory()) / 1_048_576,
            "thermal": ProcessInfo.processInfo.thermalState.rawValue,
            "counts": counts,
        ]
        frames = 0; hitches = 0; worst = 0; counts = [:]
        if let bridge {
            #if DEBUG
            // Twin experiments: run once the model shows (device-perf.sh TWIN_JS, Debug builds only).
            if bridge.isShown, !experimentRan, let js = ProcessInfo.processInfo.environment["HOMEDT_TWIN_JS"], !js.isEmpty {
                experimentRan = true
                line["experiment"] = (try? await bridge.webView.evaluateJavaScript(js)).map { "\($0)" } ?? "ran"
            }
            #endif
            line["eggs"] = Array(bridge.activeEggs)
            line["shown"] = bridge.isShown
            if let json = try? await bridge.webView.evaluateJavaScript(Self.pageRead) as? String,
               let twin = try? JSONSerialization.jsonObject(with: Data(json.utf8)) {
                line["twin"] = twin
            }
        }
        guard let data = try? JSONSerialization.data(withJSONObject: line, options: .sortedKeys) else { return }
        file?.write(data + Data("\n".utf8))
    }

    /// The app's physical footprint, the number jetsam compares with its limit.
    private static func footprintMB() -> Double {
        var info = task_vm_info_data_t()
        var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<integer_t>.size)
        let result = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
                task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
            }
        }
        return result == KERN_SUCCESS ? (Double(info.phys_footprint) / 1_048_576).rounded() : -1
    }
}

/// `CADisplayLink` retains its target; this keeps the probe out of that. The link runs on the main run loop.
@MainActor
private final class LinkTarget: NSObject {
    let onTick: @MainActor (CADisplayLink) -> Void
    init(_ onTick: @escaping @MainActor (CADisplayLink) -> Void) { self.onTick = onTick }
    @objc func tick(_ link: CADisplayLink) { onTick(link) }
}
