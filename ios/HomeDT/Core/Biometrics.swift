import LocalAuthentication

enum Biometrics {
    /// Face ID / Touch ID / passcode check. Returns true if the device has no passcode set.
    static func confirm(_ reason: String) async -> Bool {
        let ctx = LAContext()
        var error: NSError?
        guard ctx.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else { return true }
        return (try? await ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)) ?? false
    }
}
