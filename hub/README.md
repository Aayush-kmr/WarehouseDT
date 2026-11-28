# hub

Home Assistant (HA) is the hub between the devices and the app. The app only talks to HA.

## Dev hub (no hardware needed)

Runs HA in Docker on the Mac with simulated devices that use the **same entity IDs as production** (`contracts/devices.json`), so the app works the same against dev and the real hub. No override map is needed.

Three containers: `homeassistant`, `mosquitto` (MQTT broker) and `simulator` (`dev/simulator/`, Python). The simulator reads `contracts/devices.json` at startup, so a new device there appears after `docker compose restart simulator`.

### First run

```bash
cd hub/dev && docker compose up -d --build     # OrbStack or Docker Desktop
```

1. Open `http://localhost:8123` and create the owner account.
2. Settings > Devices & services > Add integration > **MQTT**: broker `mosquitto`, port `1883`, no username.
3. The devices appear under the MQTT integration with their production entity IDs.

- iOS Simulator reaches the hub at `http://localhost:8123`; a physical iPhone needs the Mac's LAN IP.
- Only `dev/config/configuration.yaml` is tracked; HA's generated files stay gitignored.

### What is simulated

| Entity | Behavior |
| --- | --- |
| `light.*` | Brightness, color temp, RGB, effects `Rainbow`, `Pulse`, `Chase`, `None` |
| `cover.garage_door` | Moves 2% every 120 ms (`opening`/`closing`, then `open`/`closed`) |
| `climate.vine_thermostat` | `heat`/`off`; current temp drifts toward the target while `heating` |
| `media_player.samsung_tv`, `media_player.soundbar` | Universal media players (in `configuration.yaml`) over a simulated power switch and volume number |
| `sensor.kidde_*`, `sensor.tv_stand_*` | Slow realistic drift |
| `binary_sensor.parking_motion` | On for 10 s about once a minute |
| `camera.garage` | Generated frame every 3 s; shows the garage door position |

### Force a CO spike (tests the CO alert)

Press **Simulate CO spike** (`button.kidde_simulate_co_spike`) in HA, or:

```bash
docker exec homedt-dev-mqtt mosquitto_pub -t homedt/sim/kidde/co_spike -m 45
```

CO holds at 45 ppm for 2 minutes, then decays. To fire parking motion now: `mosquitto_pub -t homedt/sim/motion/trigger -m 1`.

### Verify

Create a token in HA (profile > Security > Long-lived access tokens), then:

```bash
HA_TOKEN=<token> hub/dev/verify.sh            # HA_URL defaults to http://localhost:8123
```

It checks every entity in `contracts/devices.json` (and its related entities) for its key attributes, calls three services (strip toggle, garage open, thermostat target) and puts everything back. Output goes to the terminal and `hub/dev/verify.log`; it exits non-zero on any failure. The token is never printed or saved. To keep it out of shell history, store it in Keychain and read it inline:

```bash
security add-generic-password -U -s homedt-ha-token -a "$USER" -w "$(pbpaste)"   # token on the clipboard
HA_TOKEN=$(security find-generic-password -s homedt-ha-token -w) hub/dev/verify.sh
```

Use `$(pbpaste)` rather than the interactive `-w` prompt: the prompt cuts input at 128 characters, which breaks HA tokens.

Config check: `docker exec homedt-dev-ha python -m homeassistant --script check_config -c /config` (last result in `dev/check_config.log`).

## Real hub (warehouse)

1. **Hardware:** Home Assistant Green or a Raspberry Pi 5, wired to the warehouse router, on a small UPS with the router.
2. **Install** Home Assistant OS and create the owner account.
3. **Integrations, in this order:**
   1. TP-Link Smart Home (Tapo): lights, strips, plugs, hub sensors, cameras. Enable a camera account in the Tapo app for live view.
   2. Aladdin Connect (garage).
   3. Samsung TV (local). Soundbar: local if the model supports it, otherwise SmartThings (paid Developer Plan from Dec 2026).
   4. HACS, then **Kidde-HomeSafe** (`snell-evan-itt/Kidde-HomeSafe`) and **vine-local** (`bryanthaboi/vine-local`, preview, ST300 tested only).
4. **Remote access:** Nabu Casa, or the Cloudflare Tunnel add-on with your own domain. No VPN on the phone.
5. **Users:** one account per person, admin rights, two-factor on.
6. **Package:** copy `hub/packages/` to `/config/packages/` and add to `configuration.yaml`:
   ```yaml
   homeassistant:
     packages: !include_dir_named packages
   ```
7. **Contracts:** replace placeholder entity IDs in `contracts/devices.json` with the real ones, then run `npm run check:contracts` in `twin/`.

Keep the Kidde app installed: it is the CO alarm of record. HomeDT only displays the data.
