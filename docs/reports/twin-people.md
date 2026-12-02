# twin-people report
Date: 2026-12-02
Branch / last commit: `twin/people` (see `git log twin/people`)

Status: **done**. The new layout is built, and Aayush and Sid live in the twin as toy brick figures. They pick activities, walk around the cars and furniture, arrive, leave, greet at the garage and talk bridge 1.4. Everything is checked by `npm run verify`, which passes: 38/38 people tests, 95/95 bridge tests, all budgets.

## Done-when checklist
- [x] **Aayush approved the look.** It took three directions, all on 2026-12-02. Sims-like bodies were dropped ("stiff and pokey"), then storybook figures, then toy brick figures. On the brick figures he asked for a short swept-up hair piece that stops above the ear and a tight curly piece for Sid, then said to carry on. Shots are in `twin/shots/people/`.
- [x] **New layout built.**
  - The BMWs moved back, and the Lamborghini sits at x 9.1 (from `main`).
  - Two tall warm-wood tool cabinets (drawers under a work ledge, doors above) and the parts table as a standing desk (steel top, black drawers edge to edge, monitor, keyboard, mug, shop rag) line the right wall.
  - The PS5 sits on the stand: its body is static decor and its light bar is the `ps5` device, which glows when the console is on (`game_console` view).
  - The shop pieces and the PS5 body use the existing vertex-colored decor material, so they add no draw calls.
  - `check:contracts` validates `people.json` against its schema and cross-checks it: unique ids, spots inside the building, known people, spots and `needs`.
- [x] **Both avatars animate and pick activities as in 11.3; tests pass.** The brain and path tests are `npm run test:people` (38 checks). The bridge tests cover people (95 checks in `npm run test`).
- [x] **Bridge 1.4 handled; shots and clips exist.** See Evidence below.
- [x] **Phone tier budgets still met; `npm run build:ios` works.** See Budgets below.
- [x] Report written.

## The look (design.md 11.1)
- **Toy brick figures, built in code** (`twin/src/people/minifig.ts`), with no brand name, logo or lettering anywhere.
  - Shape: a cylinder head with a stud and a printed face, a trapezoid torso with printed clothes, arms that swing at the shoulder, claw hands that roll at the wrist, block legs that swing at the hip, molded hair. Glossy plastic with small bevels.
  - Each figure is one skinned mesh, one material and one 512 px print texture drawn pixel by pixel as distance fields (no canvas, so no WebKit speckle). That's one draw call each: Aayush about 4.0k triangles, Sid about 5.1k.
- **Aayush:** a short swept-up wavy hair piece above the ears; printed thick dark glasses, short full beard with mustache, and a smile; a grey quarter-zip with the white tee at the collar, a zipper and a tan pull; dark legs with printed white sneakers.
- **Sid:** a tight curly hair piece; a printed smile; a black overshirt open over a maroon shirt, with buttons, a chest pocket and a thin silver chain; dark legs and shoes; a little shorter.
  - His skin was matched to his photo under neutral light. The cheeks in the photo measure about #a66561 under warm city light; I estimated the neutral tone at about #a06c54, and the figure renders about #a2735d in the warehouse.
- **Self-light:** the figures add a small neutral share of their own color as light, so they read true at phone size in the dim, warm corners.
- **Swappable bodies:** `bodies.ts` is the one interface for bodies (a generic pose, prop sockets, seat and lie heights). `?avatar=storybook` brings back the earlier rounded figures (`figure.ts`). The Blender and Quaternius pipeline from the first two looks was removed; nothing is downloaded.

## Animations (11.4)
`twin/src/people/moves.ts` poses every move from one shared pose, and `avatars.ts` cross-fades between moves in 0.35 s. The moves:
- idle (a breathing bob and a slow look around)
- a stiff walk with a hop, and a carry walk with the toolbox
- sit, and sit-and-chat (turned toward the other person)
- typing on the sticker laptop, on the lap or at the standing desk
- holding a controller (thumbs and leaning in)
- watching TV (leaning back)
- napping (reclined)
- the creeper (flat on the back under a car, arms up, wrench turning)
- a wrench at a wheel
- sorting parts on the cabinet ledge
- looking at a light with the toolbox
- wave, dance, chat

The props live in `props.ts`, all in one shared material: the sticker laptop, a controller, a wrench, the creeper board and a toolbox. Reduce Motion replaces walking with a quick fade between spots and keeps the idle loops subtle.

## The brain (11.3, 11.2)
`brain.ts` and `paths.ts` are pure logic with unit tests.
- **Priority.** The override comes first, then after 1 AM (napping), the party mood (dancing), the PS5 on (gaming; the bubble shows the game title when known), and the TV on (watching). Otherwise each person follows their routine:
  - Aayush mostly codes on the couch, sometimes works at the desk, and chills.
  - Sid fixes a car (a random bay; on the creeper or at a wheel), sorts parts, is handy (strolls with the toolbox) and chills.
- **Timing:** plans are reconsidered every 4 to 10 minutes, or right away when something changes.
- **Together:** when both are here, chilling is three times as likely if the other is on the couch. Couch activities done together set `with`, and Aayush may stand by Sid's car job and chat.
- **Spot reservation:** two people never share a spot. An away person's home spot stays free, so Aayush only works at the desk while Sid is here.
- **Paths:** a visibility graph around the cars, the U couch (its pit is walkable), the cabinets, the desk, the bathroom, the TV wall and the small props, searched with A*. Seats and desks have approach points.
- **Garage greeting:** when the garage opens, whoever is nearest walks to the door, waves and goes back.
- **Arrive:** the avatar fades up at the door, waves and walks to its plan. **Leave:** it walks to the door, waves, fades out and rests at home. **Away:** 40% opacity and desaturated at the home spot, with an "Away" bubble. Ghost mode counts as away.
- **Nothing is drawn while nobody is here:** away avatars are static, so render on demand is unchanged.

## Bridge 1.4
- `people` is handled.
- `personActivity { id, activity, spot, with? }` is sent on every plan change.
- `personTap` and `personLongPress` come from taps on an avatar, picked against a capsule; people are picked before devices. A tap selects the avatar's name tag, and a tap elsewhere clears it.
- Avatars are not in `anchors`, which are unchanged (tested).
- Bridge types are in `twin/src/bridge.ts`.

## Markers and bubbles (11.1)
In `hud.ts`:
- **Marker:** a soft floor disc in the marker color. All markers and bubbles are one instanced mesh, so they cost one draw call together.
- **Emote bubble:** a sprite with a glyph drawn in code: laptop, controller, wrench, TV, music note, zzz, heart (together), a mug (chilling alone) or "Away". It pops in for 3 s, then shrinks to a small dot.
- **Name tag:** an HTML label shown while the avatar is selected. Like the zone labels, it doesn't appear in shots. The game title also shows as an HTML label.

## Mock panel
- Each person has a row with Away/Here, Ghost and an override picker (Automatic or any activity).
- A House row has a PS5 toggle (with a game title), a time-of-day slider and a button back to local time.

## Evidence
- **Layout shots:** `twin/shots/layout-cabinets.png`, `layout-bmws.png`.
- **People shots:** `twin/shots/people-aayush-coding.png`, `people-sid-under-car.png`, `people-both-couch.png`, `people-both-gaming.png`, `people-away-faded.png`, `people-party-dance.png`.
- **Look test:** `twin/shots/people/`: each avatar front, three-quarter and head, plus both together.
- **Clips** in `twin/shots/motion/`:
  - `people-arrive.webm` (15 s): Aayush fades up at the door, waves, walks around the BMW and opens the laptop on the couch.
  - `people-day.webm` (60 s): a sped-up hour with both here. The brain runs 60x and walks 3x faster: routines, a PS5 session from 24 to 38 s, then the garage greeting.
  - `people-leave.webm` (22 s): Sid walks from the parts bench to the door, waves, fades out and rests faded at his desk.
- **Test results:** `twin/shots/people-tests.json` (38/38) and `twin/shots/tests.json` (95/95).
- Shots and clips are deterministic: the stage resets the brain and its seed.

## Budgets (phone tier, `npm run verify`)
Budgets from Round 5 still hold.

| Check | Round 5 (`main`) | Now | Budget |
| --- | --- | --- | --- |
| Phone draw calls (max over shots) | 121 | 124 | 125 |
| Phone draw calls, party egg | 116 | 119 | 125 |
| Phone triangles (max) | | 347,912 | 400,000 |
| Phone shader programs | | 60 | 60 |
| Full tier draw calls (max) | 177 | 184 | 185 |
| Frames over 50 ms | none | none (worst 12 ms) | none |
| Draws while idle | 0 | 0 | 0 |

The per-scenario frame cost is also checked (phone at most 60% of full, e.g. idle 2.98 ms vs 8.33 ms headless). `npm run build:ios` works.

What it took:
- **Draw calls.** Each person is one draw call. Both people's markers and bubbles share one instanced mesh (one draw call). The shop pieces and the PS5 body went into the decor material.
- **Shadows.** Avatars don't cast shadow maps on the full tier; the marker disc grounds them.
- **Shaders.** Every people material is compiled at load, including the faded variant; the bridge tests check that no flow compiles a shader later.
- **Headroom is thin:** one draw call left on the phone, one on the full tier, and no shader programs left. Anything new in the scene should replace something.

## Notes for ios-people
- `personActivity.spot` is always a spot id from `people.json`. When Aayush watches Sid's car job, the spot is Sid's car spot and `with` is `sid`.
- `personLongPress` is sent for either avatar. The app decides whether to show the picker (own avatar only), as the contract says.
- The game title comes from the PS5's `media_title` attribute.

## Contract requests
None needed. Two observations:
- `people.json` lists gaming in Sid's free time, but gaming `needs` the PS5 on, so the brain only games while the PS5 is on.
- The away home spot for Sid is the standing desk (no stool any more), so away Sid stands faded at the desk.
