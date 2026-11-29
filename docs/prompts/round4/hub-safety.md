# hub-safety (Round 4)

Branch `hub/safety`, folder `WarehouseDT-hub`. Write only in `hub/` and `docs/reports/hub-safety.md`.

Build the hub half of the garage safety rules and the push relay (`docs/design.md` section 10) in the HomeDT package, prove them on the dev hub, and write the guide Aayush will follow to install the real hub on a Raspberry Pi or a spare computer.

## Read first

`CLAUDE.md`, `docs/prompts/round4/README.md` (the interface table is your contract), `docs/design.md` section 10, `hub/README.md`, `hub/packages/homedt.yaml`, `docs/reports/hub.md`.

## Steps

1. **Zone.** `zone.warehouse` with radius 150 m, center from `secrets.yaml` (`warehouse_latitude`, `warehouse_longitude`). Commit only `secrets.example.yaml` with fake coordinates.
2. **Open script** `script.homedt_garage_open` per the README table: fix inside the zone (`distance()`), accuracy 100 m or better, fix age 30 s or less, and the caller's person tracker not more than 1 km away in the last 10 minutes (map `context.user_id` to its `person`). On pass: record an approval timestamp, then open. No delays or waits in the script: it must finish its checks in 100 ms or less (measure it in the tests). On fail: fire `homedt_garage_refused` with `reason` and `user_id`, and log it.
3. **Push relay** in `hub/push/` (one small container, added to the dev compose and to the real hub guide): accepts Home Assistant `mobile_app` notify posts at `push_url`, signs an APNs JWT from a `.p8` key (path, key ID, team ID and bundle ID from secrets, never in git), sends to the sandbox or production endpoint, maps `data.actions` to an iOS category, and logs failures. Log mode for the dev hub: no Apple call, write the push to a persistent notification instead. Verify the exact `mobile_app` notify payload against Home Assistant's code and note it in the report.
4. **Remote open** `script.homedt_garage_remote_open` and `script.homedt_garage_keep_open` per 10.2: notify every phone through `notify.homedt_everyone` (a group of the `notify.mobile_app_*` services the app registers), 30 s warning with a Keep open action, auto-close after 5 minutes, logbook entry with the username.
5. **Watchdog** (10.1 layer 5): garage opens without an approval in the last 15 s, so alert "Garage opened from the wall button or another app"; garage open while no person is in `zone.warehouse` for 2 minutes, so alert "Garage opened and nobody is there" with a Close action that runs `cover.close_cover`. Handle the actionable notification events.
6. **Hardening** in `configuration.yaml`: `ip_ban_enabled` with `login_attempts_threshold: 5`; `use_x_forwarded_for` and `trusted_proxies` ready for cloudflared (commented for the dev hub); forward HA's failed-login and ban notifications to the phones.
7. **Dev hub simulation.** A script-made `mobile_app` registration for a fake phone (so `device_tracker` and `notify.mobile_app_*` exist before the real app registers), with a helper to post `update_location` to its webhook; link it to `person` for `homedt-test`. The push relay in log mode so tests can read every push.
8. **Tests:** `hub/dev/verify-safety.sh` (reads `HA_TOKEN` like `verify.sh`) that calls the scripts as `homedt-test` with a fix inside, outside, inaccurate, stale, and with the tracker set 5 km away, and checks the door and the refusal reasons; runs remote open, keep open, and a shortened auto-close (a test-only `input_number` for the delay); triggers both watchdog alerts; checks each push reached the relay with the right title and actions. Writes `hub/dev/verify-safety.log`.
9. **Real hub guide** in `hub/README.md` (no new files): install Home Assistant OS on a Raspberry Pi 4 or 5 (4 GB+) or a spare x86 computer; first boot; two accounts with two-factor; HACS; the integrations for each brand (TP-Link for Tapo, SmartThings for the TV and soundbar, Aladdin Connect, Kidde HomeSafe from HACS, Tuya for the Vine thermostat if it pairs with Smart Life); entity renames to match `contracts/devices.json`; copying the HomeDT package; setting the zone; the push relay with Aayush's APNs key; Cloudflare tunnel with Access (service token for the app; the app sends it on webhooks too, so no bypass rule), and checking no router port is open. Mark every step that needs Aayush in person.

## Done when

- [ ] `verify-safety.sh` passes every case; `verify-safety.log` committed; the existing `verify.sh` still passes.
- [ ] `check_config` is clean with the new package.
- [ ] No coordinates, tokens or passwords in git (`git grep` for the secret names shows only placeholders).
- [ ] The real hub guide is complete and marks the in-person steps.
- [ ] `docs/reports/hub-safety.md` written.

Then stop and report. Commit on your branch only; never push; no AI attribution lines.
