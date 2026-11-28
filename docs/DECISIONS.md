# Decisions

Newest first. One line of why per decision.

| Date | Decision | Why |
| --- | --- | --- |
| 2026-11-28 | Twin ships as a folder (page + compressed models) served to WKWebView via a custom URL scheme | Detailed car models are too big for one HTML file |
| 2026-11-28 | Cars: BMW M5, BMW X5, Porsche Taycan, Lamborghini Revuelto from licensed models, 150k triangles each max | Aayush's cars; licensed models, not hand-built |
| 2026-11-28 | 3D is detailed meshes only, no Gaussian splats; Blender-built warehouse, studio lighting, animation for every device change | Aayush wants a full mesh model, not a scan |
| 2026-11-28 | v2 redesign: Find My layout (3D model always on screen, draggable glass sheet), tabs Devices, Glow, Moods, Climate + Garage accessory; Liquid Glass, iOS 26+ | v1 UI and blockout model weren't good enough |
| 2026-11-28 | Sessions commit on branches and never push; Aayush pushes | He reviews everything before it reaches GitHub |
| 2026-11-28 | Bridge protocol 1.1: camera, select, mood, layer, anchors | Native glass chips and moods need them |
| 2026-11-28 | Separate git worktree and branch per session; sessions meet through `contracts/` | Parallel work without merge fights |
| 2026-11-28 | Dev hub = HA in Docker with the demo integration, mapped via `devices.dev.json` | Build and test the app before any hub hardware exists |
| 2026-11-28 | Alerts as HA persistent notifications, read by the app | Works without APNs; push comes later |
| 2026-11-28 | Native HA login flow (username, password, two-factor) instead of long-lived tokens | Each person signs in with their own account |
| 2026-11-28 | Twin builds to one self-contained HTML file loaded from the app bundle | `file://` pages in WKWebView can't load separate module scripts |
| 2026-11-28 | SwiftUI shell + three.js twin in WKWebView; XcodeGen for the project file | Reuses the existing three.js/Spark twin stack; no generated project in git |
| 2026-11-28 | Layout in meters, origin front-left corner, z toward the back | One coordinate system for twin, app and contracts |
| 2026-11-28 | Floor plan: garage door front left, Cars 1-2 nose to tail on the left, man cave front right with the U couch opening toward the garage door, Cars 3-4 behind it, bathroom back left | Matches the warehouse |
| 2026-11-28 | Test installs via Sideloadly, then the $99/year Apple Developer account for TestFlight | Free installs expire after 7 days |
| 2026-11-28 | One account type, full permissions, one login per person, two-factor on | Simple to run; everyone may change settings |
| 2026-11-28 | Remote access via Nabu Casa or Cloudflare Tunnel, not Tailscale | The other user should need nothing but the app |
| 2026-11-28 | Home Assistant as the single hub for Tapo, Kidde, Vine, Samsung, Aladdin Connect | Community integrations exist for all five; app stays vendor-agnostic |
