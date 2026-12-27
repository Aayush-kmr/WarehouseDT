# hub

Home Assistant (HA) is the hub between the devices and the app. The app only talks to HA.

## Dev hub (no hardware needed)

Runs HA in Docker on the Mac with simulated devices that use the **same entity IDs as production** (`contracts/devices.json`), so the app works the same against dev and the real hub. No override map is needed.

Four containers: `homeassistant`, `mosquitto` (MQTT broker), `simulator` (`dev/simulator/`, Python) and `local-homedt-push` (the push relay, `push/`, in log mode). The simulator reads `contracts/devices.json` at startup, so a new device there appears after `docker compose restart simulator`.

### First run

```bash
cp hub/secrets.example.yaml hub/dev/config/secrets.yaml   # fake warehouse coordinates
cd hub/dev && docker compose up -d --build                 # OrbStack or Docker Desktop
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
| `media_player.77_oled_qn77s85faexza`, `media_player.q_series_soundbar` | Universal media players (in `configuration.yaml`) over a simulated power switch and volume number |
| `sensor.mancave_carbon_*`, `sensor.living_room_*` | Slow realistic drift |
| `binary_sensor.living_room_mancave_inside_motion_sensor_motion` | On for 10 s about once a minute |
| `camera.garage` | Generated frame every 3 s; shows the garage door position |
| `media_player.ps5` | Read-only, like the PlayStation Network player: `off`, `on`, or `playing` with `media_title`, `media_content_id` and `media_content_type: game`. A template media player (in `configuration.yaml`) over the simulator's `sensor.ps5_session`; set it with `people.sh ps5` or MQTT `homedt/sim/ps5/set` (`off`, `on`, or `{"state": "playing", "title": "..."}`) |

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

### People (design.md section 11, `contracts/people.json`)

| Name | What it is |
| --- | --- |
| Accounts | Owner (Aayush), Sid (admin, two-factor; username `bigdawg` on the dev hub) and `homedt-test` (admin, two-factor, for scripted tests). Scripts find Sid's account through `person.sid`, so the username can be anything |
| `person.aayush`, `person.sid` | Linked to the owner and Sid's accounts. State is `Warehouse` (the zone's name) when there |
| `device_tracker.homedt_aayush_phone`, `device_tracker.homedt_sid_phone` | Dev hub fake phones (`PHONE=aayush` or `PHONE=sid` with `fake-phone.sh`), one on each person |
| `input_select.homedt_activity_aayush`, `..._sid` | The long-press override: `automatic` or an activity id from `people.json` (all ids for both; the twin applies `who`). Back to `automatic` when the person leaves the zone. In `packages/homedt.yaml`, so both hubs have them |
| `input_boolean.homedt_ghost_aayush`, `..._sid` | Ghost mode: shown as away to everyone |

`dev/people.sh` drives them for shots and tests (the owner's token; `setup` once on a new dev hub):

```bash
export HA_TOKEN=$(security find-generic-password -s homedt-ha-token -w)
dev/people.sh setup                     # Sid's account if missing, person.sid, both fake phones
dev/people.sh in|out aayush|sid|both    # zone center, or 500 m away
dev/people.sh activity sid fixing_car   # override; `automatic` clears it
dev/people.sh ghost aayush on|off|toggle
dev/people.sh ps5 play "Gran Turismo 7" # also ps5 on, ps5 off
dev/people.sh status [--json]           # --json prints the bridge `people` message
dev/people.sh reset                     # both here, automatic, ghost off, PS5 off
```

On a new dev hub, `setup` creates Sid's account (username `sid`) with a random password nobody knows; set it in Settings > People > Users > Sid > Change password, then sign in as Sid (private window) and add the authenticator app in the profile > Security. Both fake phones register with the caller's token (HA can't make a token for another user), so `setup` then moves Sid's tracker to `person.sid`.

**Prove it:** `HA_TOKEN=<owner token> dev/verify-people.sh` (about 1 minute) checks the accounts and two-factor, the persons and trackers, in and out of the zone, the helpers against `people.json`, the override reset on leaving, Ghost mode, the PS5 and the `status --json` shape. Output in `dev/verify-people.log`; it puts things back as it found them. `verify-safety.sh` moves both people's phones out of the zone first (it needs the test phone alone there); `people.sh reset` brings them back.

## Garage safety (design.md section 10)

All in `packages/homedt.yaml`, so the dev hub and the real hub run the same rules.

| Name | What it does |
| --- | --- |
| `zone.warehouse` | 150 m circle; center from `secrets.yaml` (`warehouse_latitude`, `warehouse_longitude`), never in git |
| `script.homedt_garage_open` | Fields `latitude`, `longitude`, `accuracy` (m), `fix_age` (s). Opens only if the fix is in the zone, accuracy is 100 m or better, the fix is 30 s old or less, and the caller's person has no tracker report more than 1 km away in the last 10 minutes. Templates only, no waits (about 5 ms). On a refusal it fires `homedt_garage_refused` (`reason`: `outside_zone`, `inaccurate`, `stale_fix`, `tracker_far`; `user_id`), writes the logbook and the HA log, and leaves the door alone. Returns `{"opened": true}` or `{"opened": false, "reason": ...}` when called with `return_response` |
| `script.homedt_garage_remote_open` | `confirm` must be `OPEN`. Opens, logs "opened remotely by {name}", notifies every phone, starts `timer.homedt_garage_auto_close` (5 min; `finishes_at` drives the countdown) and a warning 30 s before it |
| `script.homedt_garage_keep_open` | Cancels the auto-close. Refused (`tracker_far`) when the caller's tracker is more than 1 km away |
| `notify.homedt_everyone` | Every phone the app registered (mobile_app's `notify.notify` fans out to each `notify.mobile_app_<phone>`) |
| Watchdog | Door opens with no script approval in the last 15 s: "Garage opened from the wall button or another app". Door open 2 min with nobody in `zone.warehouse`: "Garage opened and nobody is there". Both with a Close button |
| Buttons | The app fires `mobile_app_notification_action` (`HOMEDT_CLOSE`, `HOMEDT_KEEP_OPEN`) through its webhook; the package closes the door or runs keep open |
| Login alerts | HA's "Login attempt failed" and IP ban notices go to every phone. Bans after 5 failed logins (`configuration.yaml`); unban by deleting `config/ip_bans.yaml` and restarting |

**Push relay** (`push/`): HA's mobile_app notify posts each notification to the `push_url` the app registered, `http://local-homedt-push:8080/push` on both hubs. The relay signs an APNs token from the `.p8` key and sends to Apple; `data.actions` become the iOS category (action IDs joined with `+`, so `HOMEDT_CLOSE` or `HOMEDT_KEEP_OPEN`). On the dev hub it runs in log mode: no Apple call; each push is printed (`docker logs local-homedt-push`) and shown in HA as a "Push: ..." notification.

**Fake phone** (dev hub): `dev/fake-phone.sh register` makes a mobile_app registration like the app's (`device_tracker.homedt_test_phone`, `notify.mobile_app_homedt_test_phone`); `center`, `away <m>` and `at <lat> <lon>` post `update_location` to its webhook; `action HOMEDT_CLOSE` taps a notification button.

**Prove it:** `HA_TOKEN=<homedt-test token> hub/dev/verify-safety.sh` (about 6 minutes) checks every case: inside, outside, inaccurate, stale, tracker 5 km away, remote open, keep open, a 40 s auto-close (test-only `input_number.homedt_garage_auto_close_seconds`, dev hub only), both watchdog alerts, the buttons, the failed-login alert, the pushes and the relay's APNs path. Output in `dev/verify-safety.log`. Run it as `homedt-test` so the scripts see that user:

```bash
security add-generic-password -U -s homedt-test-token -a "$USER" -w "$(pbpaste)"   # homedt-test token on the clipboard
HA_TOKEN=$(security find-generic-password -s homedt-test-token -w) hub/dev/verify-safety.sh
```

## Real hub (warehouse)

Steps marked **(in person)** need Aayush at the warehouse or with his phone, accounts or keys. Everything else can be done from the Mac on the warehouse network.

### 1. Hardware (in person)

- **Raspberry Pi 5 or 4, 4 GB RAM or more**, official power supply, and a 64 GB or larger SSD over USB (or an A2 microSD card). Or a **spare x86-64 computer** (4 GB RAM or more, 64 GB disk, wired Ethernet).
- Wired to the warehouse router. Put the hub and the router on a small UPS.

### 2. Install Home Assistant OS (in person)

- **Pi:** on the Mac, Raspberry Pi Imager > Choose OS > Other specific-purpose OS > Home assistants and home automation > Home Assistant > the image for your Pi. Write it to the SSD or card, plug it in, connect Ethernet, power on.
- **x86:** download the Generic x86-64 image from home-assistant.io/installation/generic-x86-64. In the BIOS, turn on UEFI and turn off Secure Boot. Boot a live Ubuntu USB, then write the image to the internal disk (Disks > Restore Disk Image). Remove the USB and reboot.

### 3. First boot (in person)

1. Wait 5 to 20 minutes, then open `http://homeassistant.local:8123` on the Mac (or the hub's IP from the router).
2. Create the owner account (Aayush). Set the home location to the warehouse, time zone, and units.
3. In the router, give the hub a fixed IP (DHCP reservation).
4. Settings > System > Updates: install any updates.

### 4. Two accounts with two-factor (in person, each person on their own phone)

1. Settings > People > Add person for Sid: name `Sid` (so it is `person.sid`), allow login, a username and password of his choice, administrator. The owner's person must be `person.aayush` (rename it in Settings > People if onboarding made another ID).
2. Each person signs in, opens their profile > Security > Multi-factor authentication > **Authenticator app**, scans the code with their authenticator and enters a code.
3. Profile > turn on **Advanced mode** for the owner (needed for local add-ons).

### 5. File access and HACS

1. Settings > Add-ons > Add-on store: install **Samba share**, set a username and password in its Configuration, start it. On the Mac, Finder > Go > Connect to Server `smb://homeassistant.local` shows `config`, `addons` and `ssl`.
2. **HACS (in person: GitHub sign-in):** Add-on store > menu > Repositories, add `https://github.com/hacs/addons`, install **Get HACS**, start it, follow its log, restart Home Assistant. Then Settings > Devices & services > Add integration > HACS and sign in with GitHub.

### 6. Integrations (in person: each brand's account)

| Brand | Integration | Notes |
| --- | --- | --- |
| Tapo lights, strip, plugs, hub sensors, camera | **TP-Link Smart Home** (built in) | Sign in with the TP-Link account. For the camera, set a Camera Account in the Tapo app (camera > Advanced settings) and enter it when asked |
| Samsung TV and soundbar | **Samsung Smart TV** and **Google Cast** (built in) | Turning the TV on needs the wake automation in `hub/real/homedt_real.yaml`, `tv_mac` in `secrets.yaml`, and Power On with Mobile on the TV. Cast can't power the soundbar; SmartThings can, with the Samsung account that owns it |
| Garage door | **Aladdin Connect** (built in) | Sign in with the Aladdin account |
| Kidde CO and air | **Kidde HomeSafe** from HACS | HACS > search Kidde HomeSafe (or add `https://github.com/snell-evan-itt/Kidde-HomeSafe` as a custom Integration repository), download, restart, add the integration with the Kidde account |
| PS5 | **PlayStation Network** (built in) | Needs the PSN account's NPSSO token: sign in at playstation.com, then follow the link in the integration's dialog to copy it (signing out of playstation.com invalidates it). Gives a read-only media player per console (`off`, `on`, `playing` with the game title and art), polled every 30 s. In the console's privacy settings, online status and Now Playing must be visible. Power control would need the **PS5-MQTT** add-on; the app doesn't need it (the PS5 card is read-only) |
| Vine thermostat | **vine-local** (`bryanthaboi/vine-local`, copied to `config/custom_components/`) with `hub/real/vine_local.patch` applied | Add integration > Vine Local, sign in with the Vine account. The patch fixes three things: Fahrenheit targets rejected by a thermostat set to Celsius, the device going unavailable after a command, and its low alarm setting read as the lowest target. Apply it again after updating the add-on: `patch -p1 < vine_local.patch` in `custom_components/` |

Keep the Kidde app installed: it is the CO alarm of record. HomeDT only displays the data.

### 7. Rename entities to match `contracts/devices.json`

Settings > Devices & services > Entities, open each one > settings > Entity ID:

| Device | Entity ID |
| --- | --- |
| Garage door | `cover.garage_door` |
| TV / Soundbar | `media_player.77_oled_qn77s85faexza` / `media_player.q_series_soundbar` |
| TV stand LEDs | `light.mancave_tv_light` |
| Sofa lights | `light.sofa_light_left`, `light.sofa_light_right` |
| Bathroom light | `light.bathroom_light` |
| Man cave light | `light.man_cave` (template over `switch.mancave_main_light_switch`; copy `hub/real/homedt_real.yaml` to `config/packages/`, real hub only) |
| Parking lights | `light.parking_left`, `light.parking_right` |
| TV stand sensor | `sensor.living_room_mancave_weather_sensor_temperature`, `sensor.living_room_mancave_weather_sensor_humidity` |
| Inside sensor | `sensor.living_room_inside_thermostat_temperature`, `sensor.living_room_inside_thermostat_humidity` |
| Thermostat | `climate.vine_thermostat` |
| Kidde | `sensor.mancave_carbon_co_ppm`, `sensor.mancave_carbon_indoor_air_quality`, `sensor.mancave_carbon_humidity` (this model has no CO2) |
| Garage camera | `camera.garage` |
| Man cave motion | `binary_sensor.living_room_mancave_inside_motion_sensor_motion` |
| PS5 | `media_player.ps5` (the integration names it `media_player.playstation_5`) |

If a device has no matching entity, keep its real ID and update `contracts/devices.json` (then `npm run check:contracts` in `twin/`).

### 8. HomeDT package, zone and hardening

1. Through Samba, copy `hub/packages/homedt.yaml` to `config/packages/homedt.yaml`.
2. **Zone (in person):** in Apple Maps, stand at the garage door, drop a pin and copy its coordinates. Create `config/secrets.yaml` from `hub/secrets.example.yaml` with them. Never commit this file.
3. Add to `config/configuration.yaml`:
   ```yaml
   homeassistant:
     packages: !include_dir_named packages

   http:
     ip_ban_enabled: true
     login_attempts_threshold: 5
     use_x_forwarded_for: true      # behind the Cloudflared add-on (step 10)
     trusted_proxies:
       - 172.30.33.0/24
   ```
4. Developer tools > YAML > Check configuration, then Restart.
5. Settings > Areas, labels & zones: check the Warehouse circle covers the garage and the lot.

### 9. Push relay (in person: Apple developer account)

1. **APNs key:** developer.apple.com > Certificates, Identifiers & Profiles > Keys > +, name it HomeDT push, enable Apple Push Notifications service, Continue, Register, **Download** the `AuthKey_<KEYID>.p8` (Apple allows one download). Note the Key ID and the Team ID (Membership details).
2. Through Samba, copy the `hub/push/` folder to `addons/homedt_push/`, and the key to `ssl/homedt/AuthKey.p8`. Keep the key out of git and out of the Mac's synced folders.
3. Settings > Add-ons > Add-on store > menu > Check for updates. Under Local add-ons, open **HomeDT push relay** > Install.
4. Configuration: `key_id`, `team_id`, `bundle_id` `com.aayushkumar.homedt`, `apns_env` `sandbox` for apps installed from Xcode or `production` for TestFlight (a token from the other kind is retried on the other endpoint). Save, turn on Start on boot and Watchdog, Start. The log shows `mode apns`.
5. Home Assistant reaches it at `http://local-homedt-push:8080/push`, which is the `push_url` the app registers. No port is opened.

### 10. Cloudflare tunnel with Access (in person: Cloudflare account and domain)

1. Cloudflare dashboard > Zero Trust > Networks > Tunnels > Create a tunnel (Cloudflared), name `homedt`, copy the tunnel token.
2. Add-on store > Repositories, add `https://github.com/brenner-tobias/ha-addons`, install **Cloudflared**. Configuration: `tunnel_token` = the token. Start, Start on boot.
3. In the tunnel > Public hostname: `hub.<your domain>` to service `http://homeassistant:8123`.
4. Zero Trust > Access > Service credentials > Service Tokens > Create `homedt-app`. Copy the Client ID and Client Secret (shown once). They go into the app at sign-in (stored in the Keychain), never in git.
5. Zero Trust > Access > Applications > Add a self-hosted app for `hub.<your domain>`. Policy: action **Service Auth**, include Service Token `homedt-app`. The app sends the token on every request, websocket and webhooks included, so **no Bypass rule**. Optional second policy for browser use: action Allow, include your email (one-time PIN).
6. **Check no router port is open (in person):** in the router, port forwarding has no rules and UPnP is off. On a phone on cellular, `http://<warehouse public IP>:8123` must not load, and `https://hub.<your domain>` without the service token must show the Cloudflare Access page.

### 11. Phones (in person, each phone)

1. Install HomeDT, sign in with `https://hub.<your domain>`, username, password, authenticator code and the service token.
2. Allow notifications and location (**Always** lets the watchdog know who is there).
3. In Home Assistant, Settings > People: each person shows their phone's tracker (the app's registration adds it). `person.aayush` and `person.sid` should each list only their own phone; the activity and Ghost helpers come with the package. Developer tools > Actions > `notify.homedt_everyone` with a title sends a test push to every phone.
4. At the warehouse: open the garage from the app (opens), walk 200 m away and try again (Get closer to open), press the wall button (watchdog alert on both phones).
