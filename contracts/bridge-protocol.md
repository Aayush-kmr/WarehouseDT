# Bridge protocol: iOS app <-> 3D twin

The twin (`twin/`) runs inside a `WKWebView` in the iOS app. It never talks to Home Assistant. The app owns the HA connection and pushes state in; the twin sends user intent out. Version: **1.5** (1.5 adds `dragMode`; 1.4 added `people`, `personActivity`, `personTap` and `personLongPress`; 1.1 added `tab`, `camera`, `select`, `mood`, `layer` and `anchors`; 1.2 added `viewport`, `prefs`, `status`, the `top` camera preset and `shown`; 1.3 added `viewport.interactive`, `preview`, `tilt`, `shake`, `haptic`, `want`, `egg` and `cameraMoved`; all additive).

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
| `viewport` (1.3) | adds `interactive?: boolean` | `true` while the user drags the sheet: apply the insets at once with no easing; may arrive every frame. The last message of a drag has `interactive: false` and the twin settles with the normal spring (design.md 9.2). |
| `preview` | `deviceId: string`, `attributes: object` or `clear: true` | Show a state in the model before Home Assistant confirms it, while a control is being dragged (garage slider, brightness, color, warmth, thermostat). Visual only. Cleared by `clear: true` or replaced when a real `state` for that device arrives (design.md 9.5). (1.3) |
| `tilt` | `pitch: number`, `roll: number` (radians, from Core Motion attitude, relative to when tilt started) | Sent at most 30 times a second, only while the twin has asked for it with `want`. (1.3) |
| `shake` | none | The phone was shaken (design.md 9.6, Shake for party). (1.3) |
| `people` | `people: [{ id, present: boolean, ghost: boolean, override: string \| null, since: string \| null }]` | Who is at the warehouse (from each `person_entity` in `contracts/people.json`), Ghost mode, the activity a person set by long-press (`override`, an activity id, or null for automatic) and when they arrived (ISO time). Sent after `init` and on every change. The twin owns the avatars and picks activities (design.md 11). (1.4) |
| `dragMode` | `mode: "pan" \| "orbit"` | What a one-finger drag on the model does: `pan` moves across the floor, `orbit` turns and tilts the model. Two-finger gestures are the same in both (design.md 9.3). `pan` until the app sends one; it stays set across tabs and presets. Unknown values are ignored. (1.5) |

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
| `haptic` | `style: "light" \| "medium" \| "heavy" \| "soft" \| "rigid" \| "success" \| "warning"`, `count?: number`, `interval?: number` (ms) | Play a haptic on the phone, `count` times `interval` apart (zoom limits, easter eggs). (1.3) |
| `want` | `tilt: boolean` | Start or stop `tilt` messages (toy diorama, parallax). (1.3) |
| `egg` | `name: "car_rev" \| "comfy_couch" \| "party" \| "diorama"`, `active: boolean` | An easter egg started or ended. The app may announce it to VoiceOver and hides the sheet's grabber hint during `diorama`. Easter eggs never change real devices. (1.3) |
| `personActivity` | `id`, `activity`, `spot`, `with?: string` | An avatar started an activity (ids from `people.json`); `with` names the other person when they do it together. The app shows it on the person's card and in the Here now strip. (1.4) |
| `personTap` | `id` | The user tapped an avatar; the app opens that person's card. (1.4) |
| `personLongPress` | `id` | The user long-pressed an avatar; the app shows the activity picker, but only for the signed-in person's own avatar. (1.4) |
| `cameraMoved` | `moved: boolean` | The camera left (or returned to) the current tab's default framing. The app shows the Recenter button only while `moved` is true. (1.3) |
| `shown` | `ms: number` | The first full frame with the warehouse and cars is on screen; `ms` since page load. The app fades from its native loading state to the web view on this, not on `ready`. (1.2) |

## Rules

- Coordinates are layout coordinates in meters (see `layout.json` note).
- Unknown message types are ignored on both sides, so either side can ship first.
- Breaking changes bump the version and update both `twin/src/bridge.ts` and `ios/HomeDT/Views/TwinView.swift` in the same PR.
