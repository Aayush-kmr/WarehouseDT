# WarehouseDT (HomeDT app)

One iPhone app that controls every smart device in the warehouse and shows them in a live 3D model. Home Assistant (HA) is the hub; the app only talks to HA.

## Repo map and ownership

| Folder | What | Owner session | Branch prefix |
| --- | --- | --- | --- |
| `contracts/` | Layout, device map, bridge protocol: the interfaces between workstreams | lead | `lead/` |
| `docs/` | Session guide, status board, decision log | lead | `lead/` |
| `hub/` | HA dev hub (Docker, demo devices), real hub setup, HA packages | hub | `hub/` |
| `twin/` | three.js 3D twin (detailed meshes, no splats), bundled into the app as a folder served by a custom URL scheme; `twin/cars/` holds the car pipeline and the four car `.glb` files | twin | `twin/` |
| `ios/` | SwiftUI app (XcodeGen), HA login, websocket, tabs, twin host | ios | `ios/` |

Work only inside your session's folders. Need a change elsewhere? Put it in your report under Contract requests or Blockers.

## Rules

- **Contracts are the API.** A change to `contracts/` updates both sides (twin and iOS) in the same PR and runs `npm run check:contracts` in `twin/`.
- **Coordinates:** meters; origin at the front-left floor corner seen from outside; x along the front wall to the right, z toward the back, y up.
- **No AI attribution:** commit messages and PRs carry no `Co-Authored-By` Claude lines and no "Generated with Claude Code" footer.
- **Secrets never go in git:** no HA tokens, passwords, hub URLs with credentials, or `.env` files.
- **Keep it lean:** no new docs or helper files unless they earn their place. One README per folder, plus `docs/`.
- **User-facing copy:** short, plain, no em dashes.
- **Safety:** the Kidde app stays the CO alarm of record. HomeDT displays CO data and alerts but never claims to replace it.
- **Briefs:** each session's full brief is in `docs/prompts/<round>/<session>.md`; shared rules in that folder's `README.md`.
- **End of session:** write `docs/reports/<session>.md` (the only file outside your folder you may touch), commit on your branch. **Never push or open PRs**; Aayush reviews and pushes. The lead folds reports into `docs/STATUS.md` and `docs/DECISIONS.md`.
- **Prove it:** finish with the evidence your prompt asks for (screenshots, recordings, logs from scripts), committed on your branch.

## Commands

```bash
# twin
cd twin && npm install
npm run dev                # browser preview with a mock control panel
npm run build              # typecheck + build the twin folder into twin/dist/
npm run build:ios          # build, then copy the folder into ios/HomeDT/Resources/twin (served as homedt://twin/)
npm run verify             # typecheck, build, contract check, shots and stats
npm run check:contracts    # validate contracts/

# hub (Mac, Docker)
cd hub/dev && docker compose up -d     # dev HA + MQTT simulator at http://localhost:8123
HA_TOKEN=$(security find-generic-password -s homedt-ha-token -w) ./verify.sh

# ios (Mac, Xcode)
cd ios && xcodegen && open HomeDT.xcodeproj
```

The Swift code cannot be compiled in a Linux cloud session; iOS work that needs a build runs on the Mac.
