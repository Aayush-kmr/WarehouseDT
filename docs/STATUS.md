# Status

Each session updates its own row at the end of every session. Newest information wins; keep rows short.

| Workstream | Done | Next | Blockers |
| --- | --- | --- | --- |
| **lead** | Repo structure, contracts (bridge 1.1), v2 plan and Round 1 prompts | Verify Round 1 evidence; real dimensions and device list into contracts | Need warehouse dimensions and device positions from Aayush |
| **design** | Nothing yet | Round 1: Find My style mockups and docs/design.md | None |
| **hub** | Dev hub compose file with demo devices; `homedt` package (garage, CO and motion alerts); real hub setup guide | Round 1: dev hub with production entity IDs, verify.sh, test user | Real hub hardware not bought yet (HA Green or Pi 5) |
| **twin** | v1 blockout (to be replaced by the detailed mesh scene): warehouse from `layout.json`; live visuals for lights, strip effects, garage door, TV, soundbar, thermostat heat glow, CO fog, camera cone, motion ripple; tap and edit-mode placement over the bridge; mock panel; builds to one HTML file | Round 1: twin-scene (Blender warehouse, lighting, animations, shots) and twin-cars (four licensed cars) | None |
| **ios** | Swift written, not yet compiled: HA login flow with two-factor, token refresh, Keychain, websocket client, twin host and bridge, control cards (light, garage with Face ID, climate, media, camera snapshot), Lights, Scenes, Climate, Security, Settings tabs | Round 1: compile, iOS 26 + Swift 6, DemoHub, design system base, screenshot tests | Needs the Mac (Xcode) |

## Not started (later phases)

- In-app alert banner from HA persistent notifications
- Scenes (Party, Movie, Focus, Night) once real entity IDs exist
- Live camera view (WebRTC via HA's go2rtc)
- Optional headset (Quest) view of the same mesh scene
- Widgets, Live Activity, Siri shortcuts
- Push notifications for the custom app (needs APNs relay; decide later)
