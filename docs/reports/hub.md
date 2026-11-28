# hub report
Date: 2026-11-28
Branch / last commit: `hub/dev-parity` (see `git log`); status: **done**, every Done-when item passes

## Done-when checklist
- [x] Dev hub runs with Mosquitto and the simulator; `demo:` removed. `docker compose ps` shows `homedt-dev-ha`, `homedt-dev-mqtt`, `homedt-dev-sim` up; simulator log: `Loaded 12 devices ... Announced 19 entities`. Garage OPEN over MQTT produced `opening` and positions 2..100; camera topic delivers a 640x360 JPEG.
- [x] `verify.sh` passes every entity and all three service checks; `verify.log` committed. `RESULT  PASS  (37 checks)`: all 16 contract entities (12 devices plus 4 related) exist, are available and have their key attributes (including the camera snapshot, and `volume_level` on both media players after turning them on). Strip toggle, garage open (then reaches open) and thermostat target all changed within 10 s. Devices are restored afterward. The token is not in the log (grep for its first 20 characters: 0 matches).
- [x] `check_config.log` clean; each HomeDT automation fired once. `check_config.log` exits 0 with `packages/homedt.yaml` loaded (the three blueprint files listed are HA's unused defaults). Automations, with alert minutes at 5 and checked through the websocket `persistent_notification/get`:
  - `homedt_co_high`: CO spike button pressed, then CO at 45 ppm and notification "Carbon monoxide detected | CO is 45 ppm. Check the Kidde app and ventilate now." (23:03:44 UTC)
  - `homedt_motion_while_away`: Away on and motion triggered, then notification "Motion in the warehouse | Motion detected at 6:03 PM while Away mode is on." (23:03:45 UTC)
  - `homedt_garage_left_open`: garage opened at about 23:03:50 UTC, then notification "Garage door open | The garage door has been open for 5 minutes." at 23:08:51 UTC (5 min later)
  - `homedt_garage_closed` (clear): garage closed, then `homedt_garage_open` dismissed (23:09:42 UTC)
  - Motion while Away also fired again from the simulator's natural motion cycle (6:08 and 6:09 PM), not only from the manual trigger.
  - Afterward: garage closed, Away off. The CO and motion notifications are left in HA for you to see; dismiss them when done.
- [x] Test user with two-factor exists: username **`homedt-test`**, administrator, active, enrolled in the Authenticator app (TOTP) module. Checked in `.storage/auth` and `auth_module.totp` (usernames and enrollment keys only, no secrets). Ready for ios-foundation item 7.
- [x] Contract request below: empty `contracts/devices.dev.json` overrides.
- [x] Report at `docs/reports/hub.md`.

## What changed
- `hub/dev/docker-compose.yml`: adds `mosquitto` (eclipse-mosquitto:2, `127.0.0.1:1883`) and `simulator` (built from `hub/dev/simulator/`, mounts `contracts/devices.json` read-only).
- `hub/dev/mosquitto/mosquitto.conf`: anonymous dev broker, no persistence.
- `hub/dev/simulator/`: Python (`paho-mqtt` 2.1, Pillow). Publishes MQTT discovery with `default_entity_id` (the field HA 2026.11 uses) for every device and related entity, with retained state, availability (LWT) and rediscovery when HA restarts. Behaviors as in the brief: JSON lights with brightness, Kelvin color temp, RGB and effects; garage at 2%/120 ms; thermostat `heat`/`off` with drift and `heating`/`idle`; Kidde and TV stand sensors with mean-reverting drift; motion for 10 s every 50 to 70 s; camera frame every 3 s that shows the door position and motion. CO spike: `button.kidde_simulate_co_spike` or MQTT `homedt/sim/kidde/co_spike` (45 ppm for 2 min, then decay). `homedt/sim/motion/trigger` fires motion on demand.
- `hub/dev/config/configuration.yaml`: `demo:` removed; `media_player.samsung_tv` and `media_player.soundbar` are universal media players over `switch.<id>_power` and `number.<id>_volume` (on/off, `volume_level` 0 to 1 when on).
- `hub/dev/verify.sh`: checks the brief's attributes per entity, plus the camera snapshot and media `volume_level` (turns a player on if needed, then back off). Service checks: strip toggle, garage open (and reaches open), thermostat target. Restores every device afterward. The token goes through a process-substitution header, never into argv, the log or disk. Bash 3.2 compatible (stock macOS).
- `hub/dev/check_config.log`: HA config check output.
- `hub/dev/verify.log`: passing `verify.sh` run.
- `hub/README.md`: dev hub start, MQTT setup, simulated devices, CO spike, token and `verify.sh`.

## How to rerun the proof
```bash
cd hub/dev && docker compose up -d --build
# first run only: onboarding, then add MQTT (broker mosquitto, port 1883)
HA_TOKEN=$(security find-generic-password -s homedt-ha-token -w) ./verify.sh
docker exec homedt-dev-ha python -m homeassistant --script check_config -c /config
```
OrbStack's `docker` was not on PATH on this Mac; it lives at `/Applications/OrbStack.app/Contents/MacOS/xbin` (`docker compose` is `docker-compose` there).

## Contract requests
- `contracts/devices.dev.json`: overrides are no longer needed; the dev hub uses the production entity IDs. Replace with:
  ```json
  {
    "note": "The dev hub (hub/dev) simulates devices with the production entity IDs from devices.json, so no overrides are needed.",
    "overrides": {}
  }
  ```
- Note for the real hub: the dev hub adds helper entities the contract doesn't list (`switch.samsung_tv_power`, `switch.soundbar_power`, `number.samsung_tv_volume`, `number.soundbar_volume`, `button.kidde_simulate_co_spike`). The app should ignore entities outside `devices.json`.

## Blockers and questions for Aayush
None blocking.
1. Assumption: Kidde indoor air quality is published as a 0 to 100 score with unit `IAQ` (lower is better). Change it if the real Kidde-HomeSafe sensor differs.
2. HA shows a "Login attempt failed" notification from the earlier cut-short token (401s from 192.168.97.1, the Docker host). It's harmless; dismiss it in HA.
3. The MQTT integration was added through the API (config flow: broker `mosquitto`, port 1883, MQTT 5). On a fresh dev hub, add it once through the UI as described in `hub/README.md`.
4. Tell ios-foundation the test user is ready: `homedt-test`, administrator, two-factor through an authenticator app.
