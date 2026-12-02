# Decisions

Newest first. One line of why per decision.

| Date | Decision | Why |
| --- | --- | --- |
| 2026-12-02 | Avatars are toy brick figures (blocky head with a printed face, printed clothes, glossy plastic), our own design with no brand marks; the rest of the app keeps its style | Aayush found realistic bodies stiff and storybook figures plain; a toy look is clean and charming |
| 2026-12-02 | Round 6 is People: Sims-like avatars for Aayush and Sid driven by presence, devices and time; the polish round is merged as it stands; go-live (Pi, Cloudflare, push) moves to Round 7 | Aayush wants the avatars in this build; the server work waits for hardware |
| 2026-12-02 | The twin owns the avatar brain (activity choice from people.json, states, time); the app sends presence and overrides and shows cards | One place decides, testable in the twin's tests |
| 2026-12-02 | Away avatars sit faded at their home spot; Ghost mode hides presence; only here or not is shared | Aayush's choice; privacy |
| 2026-12-02 | Layout: BMWs about 1 m back; tool cabinet, parts-table desk and tool cabinet along the right wall behind the Lamborghini into the back corner; PS5 on the TV stand, connected through Home Assistant | Matches Sid's warehouse |
| 2026-11-29 | Polish before going live: fix the touch crash, lag and long frames, tidy the code. Target phones iPhone 15 Pro to 18 Pro; perf measured on the 15 Pro | Aayush's call |
| 2026-11-29 | Real hub set up at home first (cloud brands, Cloudflare, accounts, TestFlight), then one warehouse visit (Tapo, zone, garage tests, pin placement) | Most of the work doesn't need the warehouse network |
| 2026-11-29 | Notifications and the logbook use the person's display name; the login username is only for the in-app greeting (`Welcome, {username}`) | Aayush's call |
| 2026-11-29 | Hub hardware: a Raspberry Pi or a spare computer at the warehouse, running Home Assistant OS | Free; Tapo is local and needs the warehouse network |
| 2026-11-29 | Garage opens only near the warehouse (150 m zone from HA), checked in the app and again in a hub script; remote open is an emergency action with Face ID, typed confirmation, notifications to everyone and a 5 minute auto-close | Aayush's safety rule; no single check can open the door |
| 2026-11-29 | Remote access through a Cloudflare tunnel with Cloudflare Access service tokens; no open router ports | Only the app can even reach the hub from outside |
| 2026-11-29 | Paid Apple developer account; the app does its own push (APNs through a small relay on the hub) and its own location (registers with HA's `mobile_app` API, watches only the warehouse region). No companion app | One app for everything; also gives TestFlight and no 7-day re-signing |
| 2026-11-29 | The warehouse location lives only in Home Assistant (`zone.warehouse`), never in git or the app bundle | Keeps the address private |
| 2026-11-28 | Round 3 "play": model on top, sheet drives zoom, play gestures, tab camera moves, live previews, four easter eggs (car rev, comfy couch, shake for party, toy diorama); bridge 1.3 | Aayush wants the model to feel premium and fun, and the menu and model to feel like one surface |
| 2026-11-28 | Easter eggs and previews are visual only and never call a service | Play must never open the garage or change a light by accident |
| 2026-11-28 | Cars park nose out, facing the garage door | Aayush's call |
| 2026-11-28 | Art direction: cute, cozy, comfy over exact scale; layout stays estimated | No measurements available; the model should feel like a warm hangout |
| 2026-11-28 | Home screen name `SmarterHomes`; still no app name inside the app | Aayush's call |
| 2026-11-28 | No AI attribution in commits or PRs (no `Co-Authored-By` Claude lines) | Aayush's call; history was rewritten before pushing |
| 2026-11-28 | Bridge 1.2: `viewport` insets, `prefs.reduceMotion`, `status`, `top` preset, `shown` first-frame message | The model must frame inside the band above the sheet, follow Reduce Motion, show offline, and let the app hold a native loading state |
| 2026-11-28 | Moods run in the app as service-call sequences (design.md 6.5), not as HA scripts | Works on the dev hub and the real hub with no hub changes; can move to HA scripts later |
| 2026-11-28 | `devices.dev.json` overrides emptied; the dev hub uses production entity IDs | The MQTT simulator replaced HA's demo integration |
| 2026-11-28 | Garage skips Face ID in demo mode only; a live hub always asks | Lets screenshot tests run; no shortcut on real hardware |
| 2026-11-28 | Taycan: free older-generation model, scaled uniformly (about 7% wide for its length) | No paid models; keeping its own shape beats stretching it per axis to hit the spec |
| 2026-11-28 | No app name in the UI; greet with the HA login username (`Welcome, {username}`) | Aayush's call; username, never first or last name |
| 2026-11-28 | Dev hub = HA + Mosquitto + an MQTT device simulator with production entity IDs (replaces the demo integration) | Same entity IDs as the real hub, realistic attributes, scriptable CO and motion events |
| 2026-11-28 | Twin ships as a folder (page + compressed models) served to WKWebView via a custom URL scheme | Detailed car models are too big for one HTML file |
| 2026-11-28 | Cars: BMW M5, BMW X5, Porsche Taycan, Lamborghini Revuelto from licensed models, 150k triangles each max | Aayush's cars; licensed models, not hand-built |
| 2026-11-28 | 3D is detailed meshes only, no Gaussian splats; Blender-built warehouse, studio lighting, animation for every device change | Aayush wants a full mesh model, not a scan |
| 2026-11-28 | v2 redesign: Find My layout (3D model always on screen, draggable glass sheet), tabs Devices, Glow, Moods, Climate + Garage accessory; Liquid Glass, iOS 26+ | v1 UI and blockout model weren't good enough |
| 2026-11-28 | Sessions commit on branches and never push; Aayush pushes | He reviews everything before it reaches GitHub |
| 2026-11-28 | Bridge protocol 1.1: camera, select, mood, layer, anchors | Native glass chips and moods need them |
| 2026-11-28 | Separate git worktree and branch per session; sessions meet through `contracts/` | Parallel work without merge fights |
| 2026-11-28 | (Superseded by the MQTT simulator) Dev hub = HA in Docker with the demo integration, mapped via `devices.dev.json` | Build and test the app before any hub hardware exists |
| 2026-11-28 | Alerts as HA persistent notifications, read by the app | Works without APNs; push comes later |
| 2026-11-28 | Native HA login flow (username, password, two-factor) instead of long-lived tokens | Each person signs in with their own account |
| 2026-11-28 | (Superseded by the folder build) Twin builds to one self-contained HTML file loaded from the app bundle | `file://` pages in WKWebView can't load separate module scripts |
| 2026-11-28 | SwiftUI shell + three.js twin in WKWebView; XcodeGen for the project file | Reuses the existing three.js/Spark twin stack; no generated project in git |
| 2026-11-28 | Layout in meters, origin front-left corner, z toward the back | One coordinate system for twin, app and contracts |
| 2026-11-28 | Floor plan: garage door front left, Cars 1-2 nose to tail on the left, man cave front right with the U couch opening toward the garage door, Cars 3-4 behind it, bathroom back left | Matches the warehouse |
| 2026-11-28 | Test installs via Sideloadly, then the $99/year Apple Developer account for TestFlight | Free installs expire after 7 days |
| 2026-11-28 | One account type, full permissions, one login per person, two-factor on | Simple to run; everyone may change settings |
| 2026-11-28 | Remote access via Nabu Casa or Cloudflare Tunnel, not Tailscale | The other user should need nothing but the app |
| 2026-11-28 | Home Assistant as the single hub for Tapo, Kidde, Vine, Samsung, Aladdin Connect | Community integrations exist for all five; app stays vendor-agnostic |
