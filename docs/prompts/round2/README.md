# Round 2: shared rules for every session

Two sessions run at the same time: **ios-screens** builds the redesigned app, **twin-integration** finishes the 3D model. Read this, then your own brief.

## Who owns what

| Session | Branch | Folder (worktree) | Writes only to |
| --- | --- | --- | --- |
| ios-screens | `ios/screens` | `WarehouseDT-ios` | `ios/` |
| twin-integration | `twin/integration` | `WarehouseDT-twin` | `twin/` |

Everyone may also write **one** file: `docs/reports/<session>.md`. Do not edit `docs/STATUS.md`, `docs/DECISIONS.md`, `docs/design.md`, `contracts/` or the other session's folder.

## Sources of truth

- `docs/design.md`: every size, color, spring, haptic, copy string and 3D behavior. Where it is silent, follow Apple's iOS 26 conventions and say what you chose in your report.
- `contracts/bridge-protocol.md` version **1.2**: the only interface between the app and the twin. Both sessions implement 1.2 against the protocol text, not against each other's code. Unknown messages are ignored on both sides, so neither session waits for the other.
- `contracts/devices.json` and `contracts/layout.json`: device IDs, entity IDs, positions, car bays and colors.

`contracts/` is frozen for this round. Need a change? Put the exact text under **Contract requests** in your report, work around it, keep going.

## Git

- Commit early and often on your branch with clear messages.
- **Never push, never open a PR, never touch `main`.** Aayush reviews and pushes.
- **No AI attribution:** no `Co-Authored-By` lines, no "Generated with" footers, in any commit message.
- Never commit secrets: HA tokens, passwords, `.env`, purchased source assets.

## Proof

Your brief lists the evidence. Make it with scripts so the lead can rerun it. Evidence goes in your own folder (`ios/shots/`, `twin/shots/`). If a step needs Aayush (a two-factor code, a device, a team ID), stop at that step, say exactly what you need, and finish everything else.

## Shared Mac

Both sessions share one M1 Pro with the dev hub (Docker, run from `WarehouseDT-hub`). Don't stop the dev hub. Don't leave long renders or simulator runs going while idle.

## Report file: `docs/reports/<session>.md`

Same shape as Round 1: Done-when checklist with one line of proof per item, What changed, How to rerun the proof, Contract requests, Blockers and questions for Aayush.
