# Round 5: polish

Two sessions at once, both from `main`: **ios-polish** and **twin-polish**. No new features. Make what exists solid, smooth and tidy before going live (Round 6).

**Target phones: iPhone 15 Pro, 16 Pro, 17 Pro and 18 Pro** (and their Pro Max sizes). Performance is measured on Aayush's **iPhone 15 Pro**, the slowest of them: if it holds there, it holds everywhere. Layout and copy are checked on every size in the Simulator.

| Session | Branch | Folder | Writes only to |
| --- | --- | --- | --- |
| ios-polish | `ios/polish` | `WarehouseDT-ios` | `ios/` |
| twin-polish | `twin/polish` | `WarehouseDT-twin` | `twin/` |

Plus one file each: `docs/reports/<session>.md`. No contract changes this round.

## Shared targets (iPhone 15 Pro, Release, phone cool, thermal Nominal or Fair)

| Case | Target |
| --- | --- |
| Native UI (sheet, cards, tab switches) | 120 Hz on ProMotion, no hitch over 1 frame during a sheet drag |
| 3D idle | asleep (no frames drawn) |
| 3D orbit, pinch, sheet drag | 60 fps steady |
| 3D party and other eggs | 55 fps or better |
| Any single frame, any time | 50 ms or less (no compile or upload stalls) |
| 3D resolution | never below 1.0x |
| Crashes | none in a 30 minute soak (`-perf` stress run) |
| Thermal | Fair or better after 10 minutes of use |

Measure with `ios/scripts/device-perf.sh` (in the app) and `?perf=1` in Safari (3D alone). Report before and after.

## Rules

- **Look stays the same.** Compare shots before and after; any visible change needs a reason in the report.
- **Tidy means:** remove dead code, unused files and assets, duplicate helpers and stale comments; make names consistent; every script listed in the folder README with one line; tests stay green. No new dependencies.
- Commit early on your branch. **Never push, never open a PR, never touch `main`. No `Co-Authored-By` or "Generated with" lines.**
- If a step needs Aayush (the phone plugged in and unlocked, a sign-in), say exactly what and wait.
