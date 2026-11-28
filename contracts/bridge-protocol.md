# Bridge protocol: iOS app <-> 3D twin

The twin (`twin/`) runs inside a `WKWebView` in the iOS app. It never talks to Home Assistant. The app owns the HA connection and pushes state in; the twin sends user intent out. Version: **1.1** (1.1 adds `tab`, `camera`, `select`, `mood`, `layer` and `anchors`; all additive).

## App -> twin

The app calls `window.homedt.receive(<json>)` via `evaluateJavaScript`. The argument is an object (or a JSON string of one).

| `type` | Fields | Meaning |
| --- | --- | --- |
| `init` | `states: HAState[]`, `devices?: DeviceFile`, `layout?: Layout`, `entityOverrides?: {deviceId: entityId}` | Sent after the twin says `ready`. `devices`/`layout` replace the bundled contracts (for example after the user moved devices). `entityOverrides` remaps entity IDs (dev hub). |
| `states` | `states: HAState[]` | Bulk state replace or merge. |
| `state` | `state: HAState` | One entity changed. |
| `mode` | `mode: "view" \| "edit"` | Edit mode enables device placement. |
| `place` | `deviceId: string` | Edit mode: the next floor tap moves this device there. |
| `focus` | `deviceId: string` | Fly the camera to a device. |
| `tab` | `tab: "devices" \| "glow" \| "moods" \| "climate"` | The app's current tab; the model changes emphasis (Glow dims all but lights, Climate shows heat and air). (1.1) |
| `camera` | `preset: "overview" \| "man_cave" \| "garage" \| "parking"` | Animate to a camera preset. (1.1) |
| `select` | `deviceId: string \| null` | Highlight one device, or clear. (1.1) |
| `mood` | `name: string`, `color: [r, g, b]` | Play a color ripple across the model for a scene. (1.1) |
| `layer` | `security: boolean` | Show or hide the security overlay (camera cones, motion). (1.1) |

`HAState` is Home Assistant's state object as-is: `{ entity_id, state, attributes, last_changed }`.

## Twin -> app

The twin calls `window.webkit.messageHandlers.homedt.postMessage(<object>)`.

| `type` | Fields | Meaning |
| --- | --- | --- |
| `ready` | `version: 1` | Twin loaded; app should send `init`. |
| `tap` | `deviceId`, `entityId` | User tapped a device. App opens its control card. |
| `placed` | `deviceId`, `position: [x, y, z]` | Device moved in edit mode. App persists it. |
| `log` | `level`, `message` | Debug logging. |
| `anchors` | `anchors: { [deviceId]: [x, y, visible] }` | Device screen positions in CSS points of the web view, so the app can pin native glass chips. Sent at most 30 times a second, only while the camera or devices move. (1.1) |

## Rules

- Coordinates are layout coordinates in meters (see `layout.json` note).
- Unknown message types are ignored on both sides, so either side can ship first.
- Breaking changes bump the version and update both `twin/src/bridge.ts` and `ios/HomeDT/Views/TwinView.swift` in the same PR.
