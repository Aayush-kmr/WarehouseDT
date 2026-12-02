# Running parallel sessions

Five workstreams, each in its own Claude Code session, its own git worktree and its own branch. They meet only through `contracts/`, so they can run at the same time.

| Session | Owns | Runs where | Needs |
| --- | --- | --- | --- |
| **lead** | `contracts/`, `docs/`, verifying each round | Claude (this project) | Nothing local |
| **design** | Mockups and `docs/design.md` | Claude (this project), Claude Design | Nothing local |
| **hub** | `hub/` | Claude Code on the Mac | Docker (Docker Desktop or OrbStack) |
| **twin-scene** | `twin/` except `twin/cars/` | Claude Code on the Mac | Node 22+, Blender |
| **twin-cars** | `twin/cars/`, car scripts in `twin/scripts/` | Claude Code on the Mac | Node 22+, licensed car models |
| **ios** | `ios/` | Claude Code on the Mac | Xcode 16+, XcodeGen |

## One-time setup on the Mac

```bash
cd ~/Documents/GitHub
git clone https://github.com/Aayush-kmr/WarehouseDT.git
cd WarehouseDT

# One worktree per parallel session (siblings of the main checkout)
git worktree add ../WarehouseDT-hub  -b hub/dev-parity
git worktree add ../WarehouseDT-twin -b twin/scene
git worktree add ../WarehouseDT-cars -b twin/cars
git worktree add ../WarehouseDT-ios  -b ios/foundation
```

Open each folder in its own terminal and run `claude` there. Each session reads `CLAUDE.md` automatically.

## Order

1. **hub** and **twin** can start now.
2. **ios** can start now too, but its first real test needs the dev hub running (hub step 1).
3. **lead** merges PRs, keeps `contracts/` and `docs/STATUS.md` current, and starts the next round of prompts.

## Handoff protocol

- Start: read `docs/prompts/<round>/README.md`, your brief, and `docs/STATUS.md`.
- End: write `docs/reports/<session>.md`, commit on your branch. Never push; Aayush reviews and pushes. The lead folds reports into STATUS and DECISIONS.
- Need something from another workstream: write it under Blockers in your report. Don't edit their folders.
- Contract change: request it in your report; the lead applies it to `contracts/` and both consumers between rounds.

## Kickoff prompts

Each session gets a one-line kickoff that points at its full brief in `docs/prompts/round1/`:

| Session | Where | Kickoff |
| --- | --- | --- |
| design | New chat in the HomeDT Claude project | Paste the whole of `docs/prompts/round1/design.md` |
| twin-scene | `WarehouseDT-twin` | `Read docs/prompts/round1/README.md and docs/prompts/round1/twin-scene.md, then do the brief.` |
| twin-cars | `WarehouseDT-cars` | `Read docs/prompts/round1/README.md and docs/prompts/round1/twin-cars.md, then do the brief.` |
| ios-foundation | `WarehouseDT-ios` | `Read docs/prompts/round1/README.md and docs/prompts/round1/ios-foundation.md, then do the brief.` |
| hub | `WarehouseDT-hub` | `Read docs/prompts/round1/README.md and docs/prompts/round1/hub.md, then do the brief.` |

## Round 2

Two sessions. Reuse the Round 1 folders (they keep `node_modules`, the simulator and build caches). Leave `WarehouseDT-hub` alone: the dev hub runs from it.

```bash
cd ~/Documents/GitHub/WarehouseDT-ios  && git switch -c ios/screens main
cd ~/Documents/GitHub/WarehouseDT-twin && git switch -c twin/integration main
```

| Session | Where | Kickoff |
| --- | --- | --- |
| ios-screens | `WarehouseDT-ios` | `Read docs/prompts/round2/README.md and docs/prompts/round2/ios-screens.md, then do the brief.` |
| twin-integration | `WarehouseDT-twin` | `Read docs/prompts/round2/README.md and docs/prompts/round2/twin-integration.md, then do the brief.` |

## Round 3

After Round 2 is merged into `main`:

```bash
cd ~/Documents/GitHub/WarehouseDT-ios  && git switch -c ios/play main
cd ~/Documents/GitHub/WarehouseDT-twin && git switch -c twin/play main
```

| Session | Where | Kickoff |
| --- | --- | --- |
| ios-play | `WarehouseDT-ios` | `Read docs/prompts/round3/README.md and docs/prompts/round3/ios-play.md, then do the brief.` |
| twin-play | `WarehouseDT-twin` | `Read docs/prompts/round3/README.md and docs/prompts/round3/twin-play.md, then do the brief.` |

## Round 4

After Round 3 is merged into `main`. The hub folder gets a new branch (its dev hub keeps running).

```bash
cd ~/Documents/GitHub/WarehouseDT-hub && git switch -c hub/safety main
cd ~/Documents/GitHub/WarehouseDT-ios && git switch -c ios/safety main
```

| Session | Where | Kickoff |
| --- | --- | --- |
| hub-safety | `WarehouseDT-hub` | `Read docs/prompts/round4/README.md and docs/prompts/round4/hub-safety.md, then do the brief.` |
| ios-safety | `WarehouseDT-ios` | `Read docs/prompts/round4/README.md and docs/prompts/round4/ios-safety.md, then do the brief.` |

## Round 5 (polish)

```bash
cd ~/Documents/GitHub/WarehouseDT-ios  && git switch -c ios/polish main
cd ~/Documents/GitHub/WarehouseDT-twin && git switch -c twin/polish main
```

| Session | Where | Kickoff |
| --- | --- | --- |
| ios-polish | `WarehouseDT-ios` | `Read docs/prompts/round5/README.md and docs/prompts/round5/ios-polish.md, then do the brief.` |
| twin-polish | `WarehouseDT-twin` | `Read docs/prompts/round5/README.md and docs/prompts/round5/twin-polish.md, then do the brief.` |

## Round 7 (go live)

```bash
cd ~/Documents/GitHub/WarehouseDT-hub && git switch -c hub/live main
cd ~/Documents/GitHub/WarehouseDT-ios && git switch -c ios/live main
```

| Session | Where | Kickoff |
| --- | --- | --- |
| hub-live | `WarehouseDT-hub` | `Read docs/prompts/round7/README.md and docs/prompts/round7/hub-live.md, then do the brief.` |
| ios-live | `WarehouseDT-ios` | `Read docs/prompts/round7/README.md and docs/prompts/round7/ios-live.md, then do the brief.` |

## Round 6 (people)

Polish is merged as it stands first (see STATUS). Then:

```bash
cd ~/Documents/GitHub/WarehouseDT-hub  && git switch -c hub/people main
cd ~/Documents/GitHub/WarehouseDT-ios  && git switch -c ios/people && git merge main
cd ~/Documents/GitHub/WarehouseDT-twin && git switch -c twin/people main
```

| Session | Where | Kickoff |
| --- | --- | --- |
| hub-people | `WarehouseDT-hub` | `Read docs/prompts/round6/README.md and docs/prompts/round6/hub-people.md, then do the brief.` |
| ios-people | `WarehouseDT-ios` | `Read docs/prompts/round6/README.md and docs/prompts/round6/ios-people.md, then do the brief.` |
| twin-people | `WarehouseDT-twin` | `Read docs/prompts/round6/README.md and docs/prompts/round6/twin-people.md, then do the brief.` |
