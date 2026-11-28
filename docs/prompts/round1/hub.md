# Brief: hub (Round 1)

Branch `hub/dev-parity`, worktree `WarehouseDT-hub`. Read `docs/prompts/round1/README.md` first (shared rules), then `CLAUDE.md`, `hub/README.md`, `hub/dev/`, `hub/packages/homedt.yaml` and `contracts/devices.json`.

## Context

Until the real warehouse hub exists, the app is built and tested against a **dev hub**: Home Assistant in Docker on the Mac. Today it uses HA's demo integration, whose entity IDs don't match the real ones, so the app needs an override map. Your job: make the dev hub expose the **exact production entity IDs** from `contracts/devices.json`, with realistic attributes and behavior, so the app works identically against dev and production. Plus a script that proves it.

## 1. Run the dev hub

- Docker on the Mac: OrbStack is lighter than Docker Desktop; either works.
- `cd hub/dev && docker compose up -d`, open `http://localhost:8123`, finish onboarding (owner account for Aayush; he types the password, never stored in git).
- Keep `configuration.yaml` the only tracked file in `hub/dev/config/`; everything else HA generates stays gitignored.

## 2. Simulated devices with production entity IDs

Recommended approach (choose another only if it is clearly simpler and covers every attribute):

- Add a **Mosquitto** broker and a small **simulator** service to `hub/dev/docker-compose.yml`.
- The simulator (`hub/dev/simulator/`, Python, `paho-mqtt`) publishes MQTT discovery configs for every device in `contracts/devices.json` (read the file at startup so new devices appear automatically) and keeps their state alive:
  - `light.*` (incl. `light.tv_stand_strip`): JSON schema lights with brightness, color temp, `rgb` color and an effect list (`Rainbow`, `Pulse`, `Chase`, `None`); commands update state immediately.
  - `cover.garage_door`: position 0 to 100; `open` and `close` move 2% every 120 ms, publishing `opening` and `closing` and `current_position`, ending in `open` or `closed`.
  - `climate.vine_thermostat`: modes `heat` and `off`, target temp, current temp drifting toward the target when heating, `hvac_action` `heating` or `idle`.
  - `media_player` (TV and soundbar): MQTT has no media player, so use HA's **universal** or **template** media player backed by MQTT switches and a number for volume, keeping entity IDs `media_player.samsung_tv` and `media_player.soundbar`. Must support on/off and `volume_level`.
  - Kidde: `sensor.kidde_co_level` (ppm), `sensor.kidde_indoor_air_quality` (score), `sensor.kidde_co2_level` (ppm), `sensor.kidde_humidity` (%), with slow realistic drift; a simulator command or HA button to force a CO spike to 45 ppm for testing alerts.
  - `sensor.tv_stand_temperature` and `sensor.tv_stand_humidity`.
  - `binary_sensor.parking_motion`: triggers for 10 s about every minute.
  - `camera.garage`: MQTT camera fed a still image (a dark warehouse photo or generated frame) refreshed every few seconds.
- Make the entity IDs exact by setting each discovery config's default entity ID field (check which field your HA version uses: `default_entity_id` in current releases, `object_id` in older ones) and confirm in the entity registry.
- Remove `demo:` from `configuration.yaml` once parity works, so nothing else clutters the entity list.

## 3. Verify script

`hub/dev/verify.sh`:
- Reads `HA_URL` (default `http://localhost:8123`) and `HA_TOKEN` (a long-lived token Aayush creates; never written to disk by the script, never committed).
- For every device in `contracts/devices.json` (and every `related` entity), calls `GET /api/states/<entity_id>` and checks it exists, isn't `unavailable`, and has its key attributes (lights: `supported_color_modes`; strip: `effect_list`; cover: `current_position`; climate: `hvac_action`, `temperature`, `current_temperature`; media: `volume_level` when on; sensors: numeric state and unit).
- Calls a service on three devices (toggle the strip, open the garage, set the thermostat) and checks the state changed within 10 s.
- Prints `PASS` or `FAIL` per entity and check, exits non-zero on any failure, writes the same output to `hub/dev/verify.log` (no token in the log).

## 4. Package and users

- Confirm `hub/packages/homedt.yaml` loads cleanly: run HA's config check inside the container (`python -m homeassistant --script check_config -c /config`) and save the result to `hub/dev/check_config.log`.
- Trigger each automation once (garage left open with the alert time set to 5 min or a test override, CO spike, motion while Away) and confirm a persistent notification appears; note results in the report.
- Create a second admin user for app testing with two-factor (TOTP) enabled. Aayush sets the password and scans the code; nothing goes in git. Tell the ios session (through your report and Aayush) that it's ready.

## 5. Docs

Update `hub/README.md`: how to start the dev hub, how to create a token and run `verify.sh`, how to force a CO spike, and that the dev hub now mirrors production entity IDs.

## Done when

- [ ] Dev hub runs with Mosquitto and the simulator; `demo:` removed.
- [ ] `verify.sh` passes every entity and all three service checks; `verify.log` committed.
- [ ] `check_config.log` clean; each HomeDT automation fired once.
- [ ] Test user with two-factor exists (no credentials in git).
- [ ] Contract request in your report: empty `contracts/devices.dev.json` overrides (no longer needed).
- [ ] Report at `docs/reports/hub.md`.

Commit on `hub/dev-parity` only. Never push. Stop and report when done or blocked.
