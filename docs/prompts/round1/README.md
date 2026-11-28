# Round 1: shared rules for every session

Five sessions run at the same time. These rules keep them from colliding. Read this before your own brief.

## Who owns what

| Session | Branch | Folder (worktree) | Writes only to |
| --- | --- | --- | --- |
| design | none (Claude chat) | none | Claude Design mockups; `docs/design.md` text handed to Aayush |
| twin-scene | `twin/scene` | `WarehouseDT-twin` | `twin/` except `twin/cars/` |
| twin-cars | `twin/cars` | `WarehouseDT-cars` | `twin/cars/` (its own `package.json` lives there) |
| ios-foundation | `ios/foundation` | `WarehouseDT-ios` | `ios/` |
| hub | `hub/dev-parity` | `WarehouseDT-hub` | `hub/` |

Everyone may also write **one** file: `docs/reports/<session>.md`. Do not edit `docs/STATUS.md`, `docs/DECISIONS.md`, `contracts/` or another session's folder. The lead merges reports into STATUS and applies contract changes, so five branches never conflict on the same lines.

## Contract changes

`contracts/` is frozen for Round 1. If you need a change, write it under **Contract requests** in your report (exact JSON or text you want), work around it locally, and keep going.

## Git

- Commit early and often on your branch with clear messages.
- **Never push, never open a PR, never touch `main`.** Aayush reviews and pushes.
- Never commit secrets: tokens, passwords, `.env`, purchased source assets.

## Proof

Your brief lists the evidence to commit (screenshots, clips, logs, stats). Produce it with scripts, not by hand, so the lead can rerun them. Evidence goes in your own folder (`twin/shots/`, `ios/shots/`, `hub/dev/verify.log`).

## Report file: `docs/reports/<session>.md`

```markdown
# <session> report
Date:
Branch / last commit:

## Done-when checklist
- [x] item, one line of proof (file or command output)
- [ ] item, why not yet

## What changed
Short list of files and what they do now.

## How to rerun the proof
Exact commands.

## Contract requests
None, or exact changes wanted and why.

## Blockers and questions for Aayush
```

## When to stop

Stop and report when every Done-when item passes, or when you are blocked on something only Aayush can do (a purchase, a password, a choice). Don't drift into another session's work.

## Mac resources

All five sessions share one M1 Pro. Blender bakes, Xcode builds, Docker and headless Chrome are heavy. Don't leave long jobs running when idle, and prefer bake and render settings that finish in minutes, not hours.
