# twin-polish (Round 5)

Branch `twin/polish`, folder `WarehouseDT-twin`. Write only in `twin/` and `docs/reports/twin-polish.md`.

## Read first

`CLAUDE.md`, `docs/prompts/round5/README.md` (targets), `docs/STATUS.md` (Open issues), `docs/reports/twin-perf.md`, and the "For the twin" part of `docs/reports/ios-safety.md`.

## Where it stands (in the app, iPhone 15 Pro, phone cool)

Idle asleep (good). Orbit 54 fps (GPU about 17 ms), sheet drag 50 with one 555 ms frame at the start, party 40 (GPU about 33 ms). Dynamic resolution fell to 0.85x. 128 draw calls, 341k triangles, 60 programs on the phone tier.

## Steps

1. **No long frames.** Find and remove the 555 ms frame at the start of a sheet drag and any other frame over 50 ms (shader compile, texture or buffer upload, resize, first use of a material or pass). Precompile and pre-upload everything at load or during idle time, without delaying `shown` past 2 s.
2. **Orbit and sheet at 60** with resolution at 1.0x or above: cut overdraw (surroundings, transparent fades, large emissive quads), bloom cost, and per-frame CPU work (anchors projection, matrix updates for static objects).
3. **Party and eggs at 55+:** disco spots, rainbow chase and light count; use cheaper tricks (projected texture, fewer real lights) that look the same.
4. **Merge static meshes** where the egg shader patches allow (split egg-animated parts from the rest), to cut draw calls.
5. **Adaptive quality** never drops below 1.0x; if a frame budget is missed, shed effects (bloom, surroundings detail) before resolution.
6. **Thermal:** keep the GPU idle whenever nothing changes (already asleep), and cap frame rate at 60 even on 120 Hz phones.
7. **Tidy:** dead code from earlier rounds, unused assets and scripts, consistent names, `twin/README.md` up to date with every script and URL flag.
8. **Measure** on the 15 Pro in Safari with `?perf=1` (orbit, sheet sweep from the mock panel, each egg) and headless; compare the look with shots before and after.

## Done when

- [ ] On the 15 Pro: orbit and sheet 60, eggs 55+, no frame over 50 ms, resolution 1.0x or above, idle asleep.
- [ ] Look unchanged (shots compared; any change explained).
- [ ] `npm run verify` passes; budgets updated; README current; dead code gone.
- [ ] `npm run build:ios` works.
- [ ] `docs/reports/twin-polish.md` with before and after numbers.

Then stop and report. Commit on your branch only; never push; no AI attribution lines.
