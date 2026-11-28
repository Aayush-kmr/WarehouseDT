# ios

SwiftUI app (iOS 17+). Signs in to Home Assistant with the user's own account, keeps a live websocket connection, and hosts the 3D twin in a `WKWebView`.

## Build

```bash
brew install xcodegen                         # once
cd twin && npm install && npm run build:ios   # bundles the twin into ios/HomeDT/Resources/twin
cd ../ios && xcodegen && open HomeDT.xcodeproj
```

Set your team under Signing & Capabilities, then run on the Simulator against the dev hub (`hub/dev`, `http://localhost:8123`, "Dev hub" toggle on).

## Install on a phone (Sideloadly, until the developer account)

1. Product > Archive in Xcode, or build for "Any iOS Device".
2. Put `HomeDT.app` in a folder named `Payload`, zip it, rename to `HomeDT.ipa`.
3. Sideload with Sideloadly. A free Apple ID expires the install after 7 days.

## Layout

- `Core/HAAuth.swift`: HA login flow (username, password, two-factor) and token refresh.
- `Core/HAClient.swift`: websocket connection, live states, service calls.
- `Core/Session.swift`: signed-in state, Keychain, device map, dev entity overrides.
- `Views/TwinView.swift`: the twin host and bridge (`contracts/bridge-protocol.md`).
- `Views/DeviceControlSheet.swift`: control card per HA domain.
- `Views/Tabs.swift`: Lights, Scenes, Climate and air, Security, Settings.
