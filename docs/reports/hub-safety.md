# hub-safety report (Round 4)
Date: 2026-11-29
Branch / last commit: `hub/safety` (see `git log`); status: **done, one step needs Aayush** (rerun `verify-safety.sh` with a `homedt-test` token; see Blockers 1)

## Done-when checklist
- [x] `verify-safety.sh` passes every case; `verify-safety.log` committed. `RESULT  PASS  (45 checks)`: inside opens; outside, inaccurate, stale and tracker 5 km away are each refused with the right `reason` and the caller's `user_id` in the `homedt_garage_refused` event, and the door does not move in 3 s; remote open (wrong word refused, OPEN opens, everyone notified, logbook has the name, auto-close pending); keep open by script and by the notification button; keep open refused with the tracker 5 km away; 40 s auto-close (warning push 10 s after open, door closed at 46 s); both watchdog alerts (other source within a second, nobody there 121 s after open) and their Close buttons; failed-login push; payload shape; log-mode persistent notifications; APNs path against Apple's sandbox. Caller in the committed run: the owner account (`king`, person Aayush), because only the owner token is in the Keychain (Blockers 1). Timing: the open script ran in 2 to 9 ms on the hub (script on to off, from HA's changed states) against the 100 ms budget; REST round trip 9 to 20 ms, 98 ms on the first call of the run (connection setup).
- [x] The existing `verify.sh` still passes: `RESULT  PASS  (37 checks)` (`hub/dev/verify.log`, run after the safety changes).
- [x] `check_config` is clean with the new package (`hub/dev/check_config.log`, exit 0, no errors).
- [x] No coordinates, tokens or passwords in git. `git grep` for `warehouse_latitude`, `warehouse_longitude`, `key_id`, `team_id`, `tunnel_token`, `password`, `token` in `hub/` shows only names, placeholders and the fake coordinates in `hub/secrets.example.yaml`. The dev hub's `secrets.yaml` and the fake phone's webhook ID live in `hub/dev/config/` (gitignored).
- [x] Real hub guide in `hub/README.md` (Real hub, steps 1 to 11), in-person steps marked.
- [x] This report.

## What changed
- `hub/packages/homedt.yaml` (shared by both hubs):
  - `zone.warehouse`: 150 m, center from `!secret warehouse_latitude` / `warehouse_longitude`.
  - `script.homedt_garage_open`: one template computes the reason in this order: `stale_fix` (fix_age missing, negative or over 30 s), `inaccurate` (over 100 m), `outside_zone` (fix center more than the zone radius from the zone center, or the zone is missing), `tracker_far` (any tracker of the caller's person with a report in the last 10 minutes more than 1 km from the zone center; person found by `attributes.user_id == context.user_id`). Pass: sets `input_datetime.homedt_garage_approved_at`, then `cover.open_cover`. Fail: event `homedt_garage_refused` `{reason, user_id}`, logbook entry on `cover.garage_door`, warning in the HA log (`homedt.garage`). No delays or waits. Returns a response (see Contract requests).
  - `script.homedt_garage_remote_open`: `confirm` must be `OPEN` (otherwise nothing happens, response `not_confirmed`, logbook entry). Sets the approval, opens, starts `timer.homedt_garage_auto_close` (5 min) and `timer.homedt_garage_close_warning` (4:30), logbook "opened remotely by {name}", persistent notification and push "Garage opened remotely by {name}".
  - `script.homedt_garage_keep_open`: cancels both timers, logbook "kept open by {name}".
  - Automations: 30 s warning push ("Garage closes in 30 seconds", Keep open button), auto-close on the timer, watchdog "Garage opened from the wall button or another app" (closed or closing to opening or open with no approval in 15 s), watchdog "Garage opened and nobody is there" (open or opening and `zone.warehouse` at 0 for 2 min), notification buttons (`mobile_app_notification_action` `HOMEDT_CLOSE` closes, `HOMEDT_KEEP_OPEN` runs keep open as the phone's user), failed login and IP ban forwarding (`persistent_notification` triggers on `http-login` and `ip-ban`). The existing clear-on-close automation now also cancels the timers and clears the safety notifications.
  - `notify.homedt_everyone`: notify group over `notify.notify` (see Notes 1).
- `hub/push/`: `relay.py` (stdlib HTTP server, `httpx[http2]`, `PyJWT[crypto]`), `Dockerfile`, and `config.yaml` so the same folder installs as a Home Assistant OS local add-on. Settings from `/data/options.json` (add-on) or the environment; key path, key ID, team ID and bundle ID are never in git. JWT ES256 cached 40 min; sandbox or production, with one retry on the other endpoint for `BadDeviceToken`; failures logged and returned to HA as errors with a `message`.
- `hub/dev/docker-compose.yml`: `push` service (`local-homedt-push`, log mode, no published port).
- `hub/dev/config/configuration.yaml`: `ip_ban_enabled`, `login_attempts_threshold: 5`, commented `use_x_forwarded_for` / `trusted_proxies` for cloudflared; dev-only `input_number.homedt_garage_auto_close_seconds` (35 to 300 s, resets to 300 on restart; the real hub has none, so it is always 5 min); dev-only webhook automation that turns each relay push into a "Push: ..." persistent notification.
- `hub/dev/fake-phone.sh`: mobile_app registration like the app's (`app_id` `smarterhomes`, `push_url` the relay), plus `center`, `away <m>`, `at <lat> <lon>` (`update_location`) and `action <ID>` (`fire_event`).
- `hub/dev/verify-safety.sh` and `hub/dev/verify-safety.log`.
- `hub/secrets.example.yaml`: fake coordinates. `hub/README.md`: garage safety section and the full real hub guide.

## mobile_app notify payload (checked against Home Assistant 2026.11.3)
From `homeassistant/components/mobile_app/notify.py` (`_send_message`), HA posts this JSON to `app_data.push_url` with a 10 s timeout:
```json
{"message": "Tap Close to close it.",
 "title": "Garage opened from the wall button or another app",
 "data": {"tag": "homedt_garage_watchdog", "actions": [{"action": "HOMEDT_CLOSE", "title": "Close"}]},
 "push_token": "<app_data.push_token>",
 "registration_info": {"app_id": "smarterhomes", "app_version": "...", "webhook_id": "...", "os_version": "..."}}
```
`title` is left out when not set; `data` only when given; `os_version` only if registered. HA reads the response as JSON: 200, 201 or 202 is success; any other status is logged using the body's `message`; 429 is logged as a rate limit. The relay log of every push in the run shows exactly the keys `data, message, push_token, registration_info, title` and `registration_info` keys `app_id, app_version, os_version, webhook_id`. For Apple registrations HA may add `live_activity_token` when `data.tag` matches a Live Activity the app registered; the relay ignores it. `supports_push` needs both `push_token` and `push_url` in `app_data`.

## How to rerun the proof
```bash
cd hub/dev && docker compose up -d --build
HA_TOKEN=$(security find-generic-password -s homedt-test-token -w) ./verify-safety.sh   # about 6 min
HA_TOKEN=$(security find-generic-password -s homedt-ha-token -w) ./verify.sh
docker exec homedt-dev-ha python -m homeassistant --script check_config -c /config
```

## Contract requests
1. Add to the README interface table (additive, nothing breaks):
   - `script.homedt_garage_open` also returns `{"opened": true}` or `{"opened": false, "reason": "<reason>"}` when called with `return_response` (REST `POST /api/services/script/homedt_garage_open?return_response`, or websocket `call_service` with `return_response: true`). The app can learn a refusal in the same round trip (about 10 ms on the dev hub) instead of waiting for the event or 3 s.
   - `script.homedt_garage_remote_open` returns `{"opened": true, "closes_in": 300}` or `{"opened": false, "reason": "not_confirmed"}`.
   - `script.homedt_garage_keep_open` returns `{"kept_open": true}`, or `{"kept_open": false, "reason": "tracker_far"}` plus a `homedt_garage_refused` event when the caller's tracker reported more than 1 km away in the last 10 minutes (design 10.2 says someone in the zone keeps it open).
   - `timer.homedt_garage_auto_close`: `active` with `finishes_at` while a remote open counts down; drives the 5:00 ring (design 10.5).
   - `push_url` is `http://local-homedt-push:8080/push` on both hubs (HA calls it, so it is HA's view of the network, not the phone's).
   - Notification categories: `HOMEDT_CLOSE` (button `HOMEDT_CLOSE`, Close) and `HOMEDT_KEEP_OPEN` (button `HOMEDT_KEEP_OPEN`, Keep open). The relay sets `aps.category` to the action IDs joined with `+` and also sends the actions under `homedt.actions`. A tapped button should fire `mobile_app_notification_action` with `{"action": "<ID>"}` through the registration webhook (`fire_event`); the hub does the rest as that phone's user.
2. For ios-safety: on the dev hub, `zone.warehouse` is at the fake coordinates in `hub/secrets.example.yaml` (0.5123, -0.4321). Set the simulator's location there (Features > Location > Custom), or the simulator's own tracker (once the app registers as `homedt-test`) will report far away and opens will be refused `tracker_far`. `person.homedt_test` now exists, so the app's registration links its tracker to it automatically.

## Notes
1. `notify.homedt_everyone` wraps `notify.notify`, which is mobile_app's legacy service: with no target it sends to every push-enabled mobile_app registration, so new phones are included without editing the group. If another legacy notify integration without a name is added later it could take over `notify.notify`; then list the `notify.mobile_app_<phone>` services in the group instead.
2. Layer 2's tracker rule is read as "the latest tracker report, if it is from the last 10 minutes, is within 1 km". A strict "any report in the last 10 minutes" would refuse for up to 10 minutes after driving in, since the region monitor reports arrival right after a far report.
3. The watchdog also fires on direct `cover.open_cover` calls (as `verify.sh` makes); that is by design, since only the scripts record an approval.
4. The relay has no authentication of its own: on the real hub it is only reachable from Home Assistant on the Supervisor's internal network (no port), and on the dev hub only inside the compose network.
5. The failed-login test sends one bad token from inside the HA container and then a good websocket login from the same address, which resets the counter, so repeated runs never come near a ban. If a ban ever happens on the dev hub: delete `hub/dev/config/ip_bans.yaml` and restart HA.
6. The relay's APNs path was checked against Apple's sandbox with a throwaway key generated inside the container: Apple answered `403 InvalidProviderToken`, the relay logged it and returned 500 to HA. A real send needs Aayush's key (Round 5).

## Blockers and questions for Aayush
1. **Needs you: a `homedt-test` token.** The Keychain token (`homedt-ha-token`) belongs to the owner account, and I can't sign in as `homedt-test` (password and authenticator code). The committed log was run with the owner token, so the scripts saw Aayush as the caller and the fake phone's tracker sits on `person.aayush`. To get the run as `homedt-test`: sign in to `http://localhost:8123` as `homedt-test`, profile > Security > Long-lived access tokens > Create, copy it, then
   ```bash
   security add-generic-password -U -s homedt-test-token -a "$USER" -w "$(pbpaste)"
   HA_TOKEN=$(security find-generic-password -s homedt-test-token -w) hub/dev/verify-safety.sh
   ```
   The script moves the fake phone's tracker to `person.homedt_test` and rewrites `verify-safety.log`; commit it on `hub/safety`.
2. Real hub (Round 5): every step marked "(in person)" in `hub/README.md`, including the APNs key, the Cloudflare account and the warehouse coordinates.
