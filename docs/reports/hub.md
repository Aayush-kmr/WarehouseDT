# hub report
Date: 2026-11-28
Branch / last commit: `hub/dev-parity` (see `git log`); status: **blocked on Aayush** (token, test user)

## Done-when checklist
- [x] Dev hub runs with Mosquitto and the simulator; `demo:` removed. `docker compose ps` shows `homedt-dev-ha`, `homedt-dev-mqtt`, `homedt-dev-sim` up; simulator log: `Loaded 12 devices ... Announced 19 entities`. Garage OPEN over MQTT produced `opening` and positions 2..100; camera topic delivers a 640x360 JPEG.
- [ ] `verify.sh` passes every entity and all three service checks; `verify.log` committed. Not run yet: the Keychain item `homedt-ha-token` holds 128 characters with one dot, and HA returns `401: Unauthorized`. An HA token is a JWT (two dots, about 180 characters), so it was cut short, most likely by the interactive `security ... -w` prompt, which stops at 128 characters. The MQTT integration is also not added yet (needs the API or the UI).
- [ ] `check_config.log` clean; each HomeDT automation fired once. `check_config.log` is clean (exit 0, `packages/homedt.yaml` loaded; the three blueprint files listed are HA's unused defaults). Automations not fired yet: needs a working token and MQTT entities.
- [ ] Test user with two-factor exists. Not yet: `.storage/auth` has one non-system user (the owner, username `king`) and there is no `auth_module.totp` file, so nobody has two-factor set up. Checked by reading usernames and enrollment keys only.
- [x] Contract request below: empty `contracts/devices.dev.json` overrides.
- [x] Report at `docs/reports/hub.md` (this file; updated once the blocked items run).

## What changed
- `hub/dev/docker-compose.yml`: adds `mosquitto` (eclipse-mosquitto:2, `127.0.0.1:1883`) and `simulator` (built from `hub/dev/simulator/`, mounts `contracts/devices.json` read-only).
- `hub/dev/mosquitto/mosquitto.conf`: anonymous dev broker, no persistence.
- `hub/dev/simulator/`: Python (`paho-mqtt` 2.1, Pillow). Publishes MQTT discovery with `default_entity_id` (the field HA 2026.11 uses) for every device and related entity, with retained state, availability (LWT) and rediscovery when HA restarts. Behaviors as in the brief: JSON lights with brightness, Kelvin color temp, RGB and effects; garage at 2%/120 ms; thermostat `heat`/`off` with drift and `heating`/`idle`; Kidde and TV stand sensors with mean-reverting drift; motion for 10 s every 50 to 70 s; camera frame every 3 s that shows the door position and motion. CO spike: `button.kidde_simulate_co_spike` or MQTT `homedt/sim/kidde/co_spike` (45 ppm for 2 min, then decay). `homedt/sim/motion/trigger` fires motion on demand.
- `hub/dev/config/configuration.yaml`: `demo:` removed; `media_player.samsung_tv` and `media_player.soundbar` are universal media players over `switch.<id>_power` and `number.<id>_volume` (on/off, `volume_level` 0 to 1 when on).
- `hub/dev/verify.sh`: checks the brief's attributes per entity, plus the camera snapshot and media `volume_level` (turns a player on if needed, then back off). Service checks: strip toggle, garage open (and reaches open), thermostat target. Restores every device afterward. The token goes through a process-substitution header, never into argv, the log or disk. Bash 3.2 compatible (stock macOS).
- `hub/dev/check_config.log`: HA config check output.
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
1. **Re-store the token** (or make a new one and store that). Copy it from HA, then run: `security add-generic-password -U -s homedt-ha-token -a "$USER" -w "$(pbpaste)"`. It should be about 180 characters with two dots.
2. **Create the test user with two-factor:** Settings > People > Users > add `homedt-test` (or any name), administrator. Log in as it, then profile > Multi-factor authentication > Authenticator app, and scan the code. Then tell the hub session the username; ios-foundation item 7 waits on it.
3. Assumption: Kidde indoor air quality is published as a 0 to 100 score with unit `IAQ` (lower is better). Change it if the real Kidde-HomeSafe sensor differs.
