import UIKit

/// Counts the fingers on the screen without taking part in any gesture, so work that would pull recognizers out
/// from under a finger waits until the screen is free (the touch abort: a twin reload makes WebKit reinstall its
/// text interaction recognizers, and UIKit aborts if one of them was delaying a touch).
///
/// One per window. It never recognizes, never delays and never cancels touches, and nothing can prevent it from
/// seeing them.
@MainActor
final class TouchTracker: UIGestureRecognizer {
    static let shared = TouchTracker()

    /// Fingers down right now, in any view of the window.
    private(set) var down = 0
    private var waiting: [() -> Void] = []
    /// Bumps on every new finger, so a settle timer started before it doesn't fire.
    private var generation = 0

    /// How long the screen stays free before waiting work runs. A lifted finger's event stays open in UIKit while
    /// double-tap and tap-and-a-half recognizers wait for a second tap (they delay "ended"); WebKit's text
    /// interaction ones still hold it then.
    static let settle: Duration = .milliseconds(700)

    private init() {
        super.init(target: nil, action: nil)
        cancelsTouchesInView = false
        delaysTouchesBegan = false
        delaysTouchesEnded = false
        requiresExclusiveTouchType = false
        name = "homedt.touchTracker"
    }

    /// Adds the tracker to `window` (once; it follows the app's one window).
    static func install(on window: UIWindow) {
        let t = shared
        guard t.view !== window else { return }
        t.view?.removeGestureRecognizer(t)
        window.addGestureRecognizer(t)
    }

    var isIdle: Bool { down == 0 }

    /// Runs `work` once no finger has been down for `settle`.
    func whenIdle(_ work: @escaping () -> Void) {
        waiting.append(work)
        if down == 0 { scheduleFlush() }
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        down += touches.count
        generation += 1
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { lifted(touches.count) }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { lifted(touches.count) }

    /// UIKit resets the recognizer once every touch of the sequence is gone: nothing can still be down.
    override func reset() {
        super.reset()
        down = 0
        if !waiting.isEmpty { scheduleFlush() }
    }

    override func canPrevent(_ preventedGestureRecognizer: UIGestureRecognizer) -> Bool { false }
    override func canBePrevented(by preventingGestureRecognizer: UIGestureRecognizer) -> Bool { false }

    private func lifted(_ n: Int) {
        down = max(0, down - n)
        // Don't change state here (that would end the sequence for us early); the work waits for the settle.
        if down == 0, !waiting.isEmpty { scheduleFlush() }
    }

    private func scheduleFlush() {
        let gen = generation
        Task { @MainActor [weak self] in
            try? await Task.sleep(for: Self.settle)
            guard let self, self.down == 0, self.generation == gen else { return }
            self.flush()
        }
    }

    private func flush() {
        let work = waiting
        waiting = []
        work.forEach { $0() }
    }
}
