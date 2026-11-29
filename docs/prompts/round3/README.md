# Round 3: shared rules

Two sessions at once, both starting from `main` after Round 2 is merged: **ios-play** (the app side) and **twin-play** (the model side). Together they build `docs/design.md` section 9: model on top, sheet drives zoom, play gestures, tab camera moves, live previews, four easter eggs and a premium motion pass.

| Session | Branch | Folder | Writes only to |
| --- | --- | --- | --- |
| ios-play | `ios/play` | `WarehouseDT-ios` | `ios/` |
| twin-play | `twin/play` | `WarehouseDT-twin` | `twin/` |

Plus one file each: `docs/reports/<session>.md`. Don't edit `docs/design.md`, `docs/STATUS.md`, `docs/DECISIONS.md`, `contracts/` or the other session's folder. Contract changes go under **Contract requests** in your report.

## Sources of truth

- `docs/design.md` section 9 (new), plus sections 1 to 8.
- `contracts/bridge-protocol.md` version **1.3**. Build against the protocol text, not the other session's code. Unknown messages are ignored on both sides.

## Rules

- **Easter eggs and previews never change a real device.** They are visual and haptic only.
- Every new motion has a Reduce Motion version (section 9 lists them).
- Keep Round 2's budgets: 200 draw calls, 1.2M triangles, 40 MB folder, first frame under 2 s.
- Commit early and often on your branch. **Never push, never open a PR, never touch `main`. No `Co-Authored-By` or "Generated with" lines.** No secrets in git.
- Make evidence with scripts so the lead can rerun it. If a step needs Aayush (a code, his iPhone), stop at that step, say exactly what you need, and finish the rest.
- Don't stop the dev hub (it runs from `WarehouseDT-hub`).

## Report

`docs/reports/<session>.md`, same shape as before: Done-when checklist with proof, What changed, How to rerun, Contract requests, Blockers and questions for Aayush.
