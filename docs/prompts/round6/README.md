# Round 6: people

Three sessions at once: **twin-people**, **ios-people** and **hub-people**. They bring Aayush and Sid into the warehouse as toy brick figure avatars that show who is there and what they're doing (`docs/design.md` section 11), plus the layout changes, the PS5, Place devices and the app icon. Go-live (Pi, Cloudflare, push) is Round 7.

| Session | Branch | Folder | Writes only to |
| --- | --- | --- | --- |
| twin-people | `twin/people` | `WarehouseDT-twin` | `twin/` |
| ios-people | `ios/people` (from `ios/polish`, with `main` merged) | `WarehouseDT-ios` | `ios/` |
| hub-people | `hub/people` | `WarehouseDT-hub` | `hub/` |

Plus one file each: `docs/reports/<session>.md`.

## Contracts (already on `main`)

- `contracts/people.json` (new, schema in `contracts/schema/people.schema.json`): the two people, their entities, home spots, spots and activities.
- `contracts/layout.json`: BMWs moved back; new furniture `tool_cabinet_front`, `workbench_desk`, `tool_cabinet_back`, `ps5` (types `tool_cabinet`, `workbench_desk`, `console`).
- `contracts/devices.json`: new device `ps5` (kind `game_console`, `media_player.ps5`).
- `contracts/bridge-protocol.md` 1.4: `people` (app to twin); `personActivity`, `personTap`, `personLongPress` (twin to app).

Build against these texts, not each other's code. Unknown messages are ignored both ways.

## Rules

- **Reference photos** of Aayush and Sid are in `twin/people/reference/` on the Mac, gitignored. Never commit them, never ship them in the app, never upload them anywhere. Sid has agreed to his photo being used as the reference.
- **Look test first:** twin-people shows Aayush turnaround shots of both avatars and waits for his approval before building animations.
- Performance is not the focus this round, but don't make it worse: the phone tier budgets from Round 5 still apply (draw calls, triangles, no frames over 50 ms in the headless checks).
- Commit early on your branch. **Never push, never open a PR, never touch `main`. No `Co-Authored-By` or "Generated with" lines.** No secrets in git.
- If a step needs Aayush (approving the look, a sign-in, the phone), stop at that step and say exactly what you need.
