# hub-people report (Round 6)
Date: 2026-12-01
Branch / last commit: `hub/people` (see `git log`); status: **done except one step that needs Aayush**: Sid's password (if not set yet) and authenticator app (below)

## Done-when checklist
- [ ] `sid` account exists (set up by Aayush), both people with movable fake phones.
  - Done: Sid's account (name Sid, administrator, active, password login) was created by `people.sh setup` as `sid` with a random password nobody saw (generated inside the HA container, never printed or stored). While I was working, the username changed to **`bigdawg`** (your change, I assume), so the scripts now find Sid's account through `person.sid` instead of by username. `person.sid` is linked to it; `person.aayush` to the owner account; `homedt-test` kept.
  - Done: fake phones `device_tracker.homedt_aayush_phone` on `person.aayush` only and `device_tracker.homedt_sid_phone` on `person.sid` only; `people.sh in` / `out` moves them to the zone center or 500 m away, and the person goes `Warehouse` / `not_home`.
  - **Waiting on Aayush:** Sid's two-factor (the brief says Aayush does it himself). `verify-people.sh` fails exactly one check until then: `bigdawg two-factor  authenticator app enrolled: no`.
- [x] Helpers and the simulated PS5 exist and match the contracts. `input_select.homedt_activity_aayush` / `_sid` options are `automatic` plus every activity id in `people.json`, in contract order; `input_boolean.homedt_ghost_aayush` / `_sid`. `media_player.ps5` (devices.json `game_console`) is off / on / playing with `media_title`.
- [x] `people.sh` works; verify passes; `check_config` clean. `verify-people.sh`: `RESULT  FAIL  (1 of 38 checks failed)`, the one being Sid's two-factor; every people, helper, PS5 and script check passes. `verify.sh`: `RESULT  PASS  (39 checks)` (the PS5 is the new entity). `verify-safety.sh` (as `homedt-test`, after the people changes): `RESULT  PASS  (45 checks)`. `check_config.log` exit 0, no errors.
- [x] This report.

## What changed
- `hub/packages/homedt.yaml` (both hubs):
  - `input_select.homedt_activity_aayush`, `input_select.homedt_activity_sid`: `automatic`, `chilling`, `coding`, `working`, `gaming`, `watching_tv`, `fixing_car`, `parts_bench`, `being_handy`, `dancing`, `sleeping` (one YAML anchor, so both lists stay equal). Both people get every id; the twin applies `who` (see Notes 1).
  - `input_boolean.homedt_ghost_aayush`, `input_boolean.homedt_ghost_sid`.
  - Automation `homedt_activity_reset_on_leave`: when `person.aayush` or `person.sid` goes from the zone's name to anything but `unavailable` / `unknown`, their activity goes back to `automatic` (design.md 11: an override lasts "until changed or they leave"), so both phones agree.
- `hub/dev/simulator/simulator.py`: kind `game_console` publishes `sensor.ps5_session` (enum `off` / `on` / `playing`, attributes `title`, `title_id`); command topic `homedt/sim/ps5/set` takes `off`, `on` or `{"state": "playing", "title": "..."}` (default title Gran Turismo 7; title IDs are obviously fake, `SIMUnnnnn_00`).
- `hub/dev/config/configuration.yaml`: template media player `media_player.ps5` over that sensor, shaped like HA's PlayStation Network player (checked against its source in HA 2026.11.3): device class `receiver`, `supported_features` 0 (read-only, no controls), state `off` / `on` / `playing`, `media_content_type` `game`, `media_title`, `media_content_id`. Not simulated: `entity_picture` (the real one is the game's cover art URL).
- `hub/dev/fake-phone.sh`: `PHONE=test|aayush|sid` picks the phone (default `test`, unchanged); each has its own registration and webhook file in `hub/dev/config/` (gitignored).
- `hub/dev/people.sh` (new): `setup`, `in` / `out` `aayush|sid|both`, `activity <who> <id|automatic>`, `ghost <who> on|off|toggle`, `ps5 off|on|play ["title"]`, `status [--json]`, `reset`. Every command waits until HA shows the change, and exits non-zero on a bad name or option. `status --json` prints the bridge 1.4 `people` message (`{id, present, ghost, override, since}`), so the other sessions can paste it into the twin's mock panel.
- `hub/dev/verify-people.sh` (new) and `hub/dev/verify-people.log`.
- `hub/dev/verify.sh`: the PS5 is checked as a read-only receiver instead of being turned on (it has no turn on).
- `hub/dev/verify-safety.sh`: moves the Aayush and Sid fake phones out of the zone first, since it needs the test phone alone there for the counts and the nobody-there alert.
- `hub/README.md`: PS5 in the simulated table; People section (entities, `people.sh`, verify); real hub steps 4 (Sid's account, `person.aayush` / `person.sid` IDs), 6 (PlayStation Network integration), 7 (rename to `media_player.ps5`), 11.

## For twin-people and ios-people
```bash
cd hub/dev && export HA_TOKEN=$(security find-generic-password -s homedt-ha-token -w)
./people.sh reset                      # both here, automatic, ghost off, PS5 off
./people.sh out sid                    # Sid away
./people.sh activity aayush coding     # Aayush's override
./people.sh ghost aayush on
./people.sh ps5 play "Gran Turismo 7"  # PS5 playing; ./people.sh ps5 off
./people.sh status --json              # the bridge people message as the hub sees it now
```
- Present means the person's state equals `zone.warehouse`'s name, `Warehouse`. Away is `not_home` (the fake phone 500 m out).
- `since` is the person entity's `last_changed` while present.
- `input_select` accepts any activity id for either person; writing `automatic` clears the override.

## How to rerun the proof
```bash
cd hub/dev && docker compose up -d --build
export HA_TOKEN=$(security find-generic-password -s homedt-ha-token -w)
./people.sh setup        # only on a new dev hub
./verify-people.sh       # about 1 minute
./verify.sh
HA_TOKEN=$(security find-generic-password -s homedt-test-token -w) ./verify-safety.sh   # about 6 minutes
docker exec homedt-dev-ha python -m homeassistant --script check_config -c /config
```

## Real integration for the PS5 (Round 7)
**PlayStation Network**, built into Home Assistant (cloud polling every 30 s). Add it with the PSN account's NPSSO token, then rename `media_player.playstation_5` to `media_player.ps5`. It gives a read-only player (off, on, playing with title, title ID and cover art), which is all the read-only PS5 card needs. Power control would need the PS5-MQTT add-on; not needed now. Steps in `hub/README.md` real hub 6 and 7.

## Contract requests
None. Everything matches `people.json`, `devices.json` and bridge protocol 1.4 as written.

## Notes
1. The activity helpers list every activity id for both people rather than filtering by `who`, so any id the app writes is accepted. If the lead prefers per-person lists (Aayush without `fixing_car`, `parts_bench`, `being_handy`; Sid without `coding`), it is a two-line change in the package plus the matching check in `verify-people.sh`.
2. Both fake phones register with the caller's token (HA can't mint a token for another user), so `people.sh setup` moves Sid's tracker to `person.sid` afterward. The registration's `user_id` is still the owner's; that only matters if Sid's fake phone taps a garage notification button, which nothing does.
3. Found while proving: after a hub restart, Home Assistant restores every tracker with a fresh `last_reported`. A stale far tracker (here `device_tracker.iphone`, `not_home`, on `person.homedt_test` from an earlier app session) then counts as "reported more than 1 km away in the last 10 minutes" for 10 minutes, and keep open refuses `tracker_far`. My first `verify-safety.sh` run started a few minutes after I restarted HA and failed both keep-open checks for this reason; the script one passed once the 10 minutes were up. On the real hub, a person whose phone was last seen far away can be refused for up to 10 minutes after a hub restart. Not changed this round (garage logic is outside this brief); worth a look in Round 7.
4. Also found: the Round 4 test phone (`HomeDT Test Phone`) is registered to the **owner** account, not `homedt-test` (its tracker was moved to `person.homedt_test` later). So its notification buttons act as Aayush. When `verify-safety.sh` first parked Aayush's new fake phone 5 km away, the Keep open button was refused `tracker_far` for Aayush. Fix: the people phones now park 500 m out (outside the 150 m zone, inside the 1 km rule), in `verify-safety.sh` and in `people.sh out`, so being away in a shot never blocks a garage test. The registration itself is left as is.
5. `verify-safety.sh` must still run as `homedt-test` (as before).

## Blockers and questions for Aayush
1. **Sid's password and two-factor (needed to finish).** I can't see whether the password was changed from the random one. If not: signed in as you, Settings > People > Users tab > Sid > Change password. Then on the dev hub at http://localhost:8123, in a private window, sign in as `bigdawg`. Profile (bottom left) > Security > Multi-factor authentication > **Authenticator app** > Enable; scan the QR code with the authenticator and enter the code. Then rerun `HA_TOKEN=$(security find-generic-password -s homedt-ha-token -w) hub/dev/verify-people.sh` (the `bigdawg two-factor` check flips to PASS) and commit `hub/dev/verify-people.log`, or tell me and I will. Nothing about the password or the code is stored by me or in git.
2. The brief named the account `sid`; you chose `bigdawg`. Nothing depends on the username (the app and scripts go through `person.sid`), so I left it. On the real hub, the username is free too (README step 4).
