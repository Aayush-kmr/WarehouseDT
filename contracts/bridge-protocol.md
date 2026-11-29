# Bridge protocol: iOS app <-> 3D twin

The twin (`twin/`) runs inside a `WKWebView` in the iOS app. It never talks to Home Assistant. The app owns the HA connection and pushes state in; the twin sends user intent out. Version: **1.2** (1.1 added `tab`, `camera`, `select`, `mood`, `layer` and `anchors`; 1.2 adds `viewport`, `prefs`, `status`, the `top` camera preset and `shown`; all additive).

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
| `camera` | `preset: "overview" \| "man_cave" \| "garage" \| "parking" \| "top"` | Animate to a camera preset. `overview` is also Recenter. `top` is the 2D view: top-down orthographic, same pins. (1.1; `top` 1.2) |
| `select` | `deviceId: string \| null` | Highlight one device, or clear. (1.1) |
| `mood` | `name: string`, `color: [r, g, b]` | Play a color ripple across the model for a scene. (1.1) |
| `layer` | `security: boolean` | Show or hide the security overlay (camera cones, motion). (1.1) |
| `viewport` | `insetTop: number`, `insetBottom: number` | CSS points of the web view covered by native UI (status bar, sheet). The twin frames the building, presets and fly-tos inside the visible band between them, and eases the framing when the insets change (design.md motion 3). Sent on every sheet detent change. (1.2) |
| `prefs` | `reduceMotion: boolean` | Mirrors iOS Reduce Motion. The twin swaps camera flights, waves, pulses and shimmer for the fades in design.md 4.2. (1.2) |
| `status` | `online: boolean` | Hub connection. Offline desaturates the scene 40% and holds device lights at their last state (design.md 5.3). (1.2) |

`HAState` is Home Assistant's state object as-is: `{ entity_id, state, attributes, last_changed }`.

## Twin -> app

The twin calls `window.webkit.messageHandlers.homedt.postMessage(<object>)`.

| `type` | Fields | Meaning |
| --- | --- | --- |
| `ready` | `version: 1` | Twin loaded; app should send `init`. |
| `tap` | `deviceId`, `entityId` | User tapped a device. App opens its control card. |
| `placed` | `deviceId`, `position: [x, y, z]` | Device moved in edit mode. App persists it. |
| `log` | `level`, `message` | Debug logging. |
| `anchors` | `anchors: { [deviceId]: [x, y, visible] }` | Pin positions in CSS points of the web view: each device's point 0.9 m above its position, projected. `visible` is false when off screen or behind the inset bands. Sent once after `init`, then at most 30 times a second while the camera, insets or devices move. (1.1) |
| `shown` | `ms: number` | The first full frame with the warehouse and cars is on screen; `ms` since page load. The app fades from its native loading state to the web view on this, not on `ready`. (1.2) |

## Rules

- Coordinates are layout coordinates in meters (see `layout.json` note).
- Unknown message types are ignored on both sides, so either side can ship first.
- Breaking changes bump the version and update both `twin/src/bridge.ts` and `ios/HomeDT/Views/TwinView.swift` in the same PR.
