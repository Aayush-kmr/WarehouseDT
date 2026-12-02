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

    /// Runs `work` now if no finger is down, else as soon as the last one lifts.
    func whenIdle(_ work: @escaping () -> Void) {
        if down == 0 { work() } else { waiting.append(work) }
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        down += touches.count
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { lifted(touches.count) }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { lifted(touches.count) }

    /// UIKit resets the recognizer once every touch of the sequence is gone: nothing can still be down.
    override func reset() {
        super.reset()
        down = 0
        flush()
    }

    override func canPrevent(_ preventedGestureRecognizer: UIGestureRecognizer) -> Bool { false }
    override func canBePrevented(by preventingGestureRecognizer: UIGestureRecognizer) -> Bool { false }

    private func lifted(_ n: Int) {
        down = max(0, down - n)
        if down == 0 {
            // Don't change state here (that would end the sequence for us early); just run what waited, after
            // UIKit finishes delivering this event.
            DispatchQueue.main.async { [weak self] in
                guard let self, self.down == 0 else { return }
                self.flush()
            }
        }
    }

    private func flush() {
        let work = waiting
        waiting = []
        work.forEach { $0() }
    }
}
