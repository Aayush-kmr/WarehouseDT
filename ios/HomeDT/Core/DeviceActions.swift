import Foundation

/// Service calls the UI makes on a device.
extension Session {
    private func call(_ info: DeviceInfo, _ domain: String, _ service: String, _ data: [String: JSONValue] = [:]) async throws {
        try await hub.callService(domain, service, entityId: entityId(for: info.device), data: data)
    }

    /// Lights, LED strips, TV and soundbar.
    func setPower(_ info: DeviceInfo, on: Bool) async throws {
        let domain = info.isMedia ? "media_player" : "light"
        try await call(info, domain, on ? "turn_on" : "turn_off")
    }

    /// `setPower`, then waits for the device to report it, so a toggle doesn't flick back in between.
    /// A TV or soundbar that never comes on is an error: waking one is only a request, and it can be ignored.
    func setPowerAndWait(_ info: DeviceInfo, on: Bool) async throws {
        let mine = (powerRequests[info.id] ?? 0) + 1
        powerRequests[info.id] = mine
        try await setPower(info, on: on)
        let waking = info.isMedia && on
        let deadline = Date().addingTimeInterval(waking ? 15 : 3)
        while Date() < deadline {
            if powerRequests[info.id] != mine || self.info(id: info.id)?.isOn == on { return }
            try? await Task.sleep(for: .milliseconds(100))
        }
        if waking { throw HAClientError.failed("\(info.name) didn't turn on.") }
    }

    func setBrightness(_ info: DeviceInfo, pct: Int) async throws {
        try await call(info, "light", "turn_on", ["brightness_pct": JSONValue(min(max(pct, 1), 100))])
    }

    func setColor(_ info: DeviceInfo, _ rgb: RGB) async throws {
        try await call(info, "light", "turn_on", ["rgb_color": rgb.ha])
    }

    func setKelvin(_ info: DeviceInfo, _ kelvin: Int) async throws {
        try await call(info, "light", "turn_on", ["color_temp_kelvin": JSONValue(kelvin)])
    }

    /// `nil` is Solid: the light's "None" (Tapo: "Off") effect.
    func setEffect(_ info: DeviceInfo, _ effect: String?) async throws {
        let all = (info.attributes["effect_list"]?.arrayValue ?? []).compactMap(\.stringValue)
        let name = effect ?? all.first { ["none", "solid", "off"].contains($0.lowercased()) } ?? "None"
        try await call(info, "light", "turn_on", ["effect": .string(name)])
    }

    func setTarget(_ info: DeviceInfo, _ temp: Double) async throws {
        try await call(info, "climate", "set_temperature", ["temperature": JSONValue(temp)])
    }

    func setHVACMode(_ info: DeviceInfo, heat: Bool) async throws {
        try await call(info, "climate", "set_hvac_mode", ["hvac_mode": heat ? "heat" : "off"])
    }

    func setVolume(_ info: DeviceInfo, _ volume: Int) async throws {
        try await call(info, "media_player", "volume_set", ["volume_level": JSONValue(Double(min(max(volume, 0), 100)) / 100)])
    }

    func setMuted(_ info: DeviceInfo, _ muted: Bool) async throws {
        try await call(info, "media_player", "volume_mute", ["is_volume_muted": .bool(muted)])
    }

    /// Turns every light and LED strip on or off (Glow).
    func setAllLights(on: Bool) async {
        let lights = devices.filter { $0.kind == "light" || $0.kind == "light_strip" }.map(info).filter(\.isAvailable)
        let runs = lights.map { i in Task { @MainActor in try? await self.setPower(i, on: on) } }
        for run in runs { await run.value }
    }
}
