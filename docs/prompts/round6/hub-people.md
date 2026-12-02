# hub-people (Round 6)

Branch `hub/people`, folder `WarehouseDT-hub`. Write only in `hub/` and `docs/reports/hub-people.md`.

Set up the dev hub so the app and the twin can show people: two accounts, two people with phones, their helpers, and a PS5.

## Read first

`CLAUDE.md`, `docs/prompts/round6/README.md`, `contracts/people.json`, `contracts/devices.json`, `hub/README.md`.

## Steps

1. **Accounts:** a dev account `sid` (admin, two-factor) next to the owner account; ask Aayush to set Sid's password and scan the two-factor code himself (never store it). Keep `homedt-test`.
2. **People:** `person.aayush` (linked to the owner account) and `person.sid` (linked to `sid`), each with a fake phone tracker you can move in and out of `zone.warehouse` from a script (extend the fake phone from Round 4).
3. **Helpers** in the HomeDT package: `input_select.homedt_activity_aayush` and `..._sid` with options matching the activity ids in `people.json` plus `automatic`; `input_boolean.homedt_ghost_aayush` and `..._sid`.
4. **PS5:** a simulated `media_player.ps5` in the simulator (off, on, playing with a `media_title`), shaped like Home Assistant's PlayStation Network integration's media player; note in the README which real integration to add in Round 7.
5. **Script** `hub/dev/people.sh`: put Aayush, Sid or both in or out of the zone, set an override, toggle ghost, turn the PS5 on with a game. Used by the other sessions' shots.
6. **Tests:** extend `verify.sh` (or a `verify-people.sh`) for the new entities and the script; `check_config` clean.

## Done when

- [ ] `sid` account exists (set up by Aayush), both people with movable fake phones.
- [ ] Helpers and the simulated PS5 exist and match the contracts.
- [ ] `people.sh` works; verify passes; `check_config` clean.
- [ ] `docs/reports/hub-people.md` written.

Then stop and report. Commit on your branch only; never push; no AI attribution lines.
