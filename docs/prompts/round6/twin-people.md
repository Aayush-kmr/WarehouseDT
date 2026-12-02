# twin-people (Round 6)

Branch `twin/people`, folder `WarehouseDT-twin`. Write only in `twin/` and `docs/reports/twin-people.md`.

## Read first

`CLAUDE.md`, `docs/prompts/round6/README.md`, `docs/design.md` section 11 (and 5, 9), `contracts/people.json`, `contracts/layout.json`, `contracts/bridge-protocol.md` (1.4), `twin/README.md`.

## Steps

1. **Layout.** Rebuild the warehouse from the new `layout.json`: BMWs in their new bays (still nose out), the two tool cabinets and the parts-table desk along the right wall behind the Lamborghini into the back corner (red mechanic cabinets with drawers, a heavy steel table top used as a desk with a monitor or laptop, a stool), and the PS5 on the TV stand. Same cozy style. Add `people.json` to `scripts/check-contracts.mjs`.
2. **Avatars, look test.** Make two tiny storybook characters (design.md 11.1) from the descriptions in `people.json` and the reference photos in `twin/people/reference/` (gitignored: `aayush.jpg`, the man with the laptop; `sid-middle.jpg`, Sid is the middle of the three): believable proportions, stylized, soft warm shading, readable faces at phone scale. Use free, scriptable tools (for example Blender with the MPFB2 MakeHuman add-on, CC0 assets) and free animation sets (for example Quaternius' CC0 animation library) retargeted to the rig, or anything else free. Budget about 15k triangles and one or two materials per avatar for the phone tier. Render turnaround shots (front, three-quarter, side, back) of each in the warehouse lighting into `twin/shots/people/`, then **stop and ask Aayush to approve or adjust** before going on.
3. **Animations** (11.4): idle, walk, sit, type on the sticker laptop, gamepad, watch TV, creeper under a car, wrench at a wheel, parts at the bench, carry a tool, wave, dance, nap, chat. Blend between them.
4. **The brain** (11.3) in its own module with unit tests: activity choice from presence, overrides, device states (PS5, TV, moods, garage), time of day and togetherness; spot reservation so two people don't sit in the same spot; a path graph between spots around cars and furniture; arrive and leave sequences; away avatars faded at home spots (11.2).
5. **Bridge 1.4:** handle `people`; send `personActivity` on every change, `personTap` and `personLongPress` from touches on an avatar (picking against a simple capsule). Avatars are never anchors-pinned devices; keep anchors unchanged.
6. **Markers and bubbles** (11.1): the colored floor disc, name tag when selected, the emote bubble.
7. **Mock panel:** controls for each person's presence, ghost, override, and a time-of-day slider, so every state can be shown in `npm run dev` and the scripts.
8. **Evidence:** shots `people-aayush-coding`, `people-sid-under-car`, `people-both-couch`, `people-both-gaming`, `people-away-faded`, `people-party-dance`, `layout-cabinets`, `layout-bmws`; clips `people-arrive`, `people-day` (a sped-up hour with both present), `people-leave`. Brain tests in `npm run verify`.

## Done when

- [ ] Aayush approved the look.
- [ ] New layout built; check:contracts covers people.json.
- [ ] Both avatars animate and pick activities as in 11.3; tests pass.
- [ ] Bridge 1.4 handled; shots and clips exist.
- [ ] Phone tier budgets still met; `npm run build:ios` works.
- [ ] `docs/reports/twin-people.md` written.

Then stop and report. Commit on your branch only; never push; no AI attribution lines.
