# Round 4: shared rules

Two sessions at once, both from `main` after Round 3 is merged: **hub-safety** and **ios-safety**. Together they build `docs/design.md` section 10, the garage safety layers, against the dev hub, and prepare the real hub install. The real install at the warehouse (Pi or spare computer, real devices, Cloudflare) is Round 5.

| Session | Branch | Folder | Writes only to |
| --- | --- | --- | --- |
| hub-safety | `hub/safety` | `WarehouseDT-hub` | `hub/` |
| ios-safety | `ios/safety` | `WarehouseDT-ios` | `ios/` |

Plus one file each: `docs/reports/<session>.md`. Don't edit `docs/`, `contracts/` or the other session's folder. Contract requests go in your report.

## The interface between you

There is no bridge change this round. The app talks to Home Assistant only through these, which hub-safety creates and ios-safety calls:

| Name | Kind | Contract |
| --- | --- | --- |
| `zone.warehouse` | zone | `latitude`, `longitude`, `radius` (m). The app reads it; nothing else knows the location |
| `script.homedt_garage_open` | script | Fields `latitude`, `longitude`, `accuracy` (m), `fix_age` (s). Opens `cover.garage_door` only when every check in design.md 10.1 layer 2 passes. Otherwise it does nothing and fires event `homedt_garage_refused` with `reason` (`outside_zone`, `inaccurate`, `stale_fix`, `tracker_far`) and the caller's `user_id` |
| `script.homedt_garage_remote_open` | script | Field `confirm` must equal `OPEN`. Opens, notifies every phone, auto-closes after 5 min unless `script.homedt_garage_keep_open` runs, with a 30 s warning |
| `script.homedt_garage_keep_open` | script | Cancels the pending auto-close |
| `cover.garage_door` | cover | Closing stays a direct `cover.close_cover` from anywhere |
| `mobile_app` registration | HA API | The app registers each phone with `/api/mobile_app/registrations` (`app_id` `smarterhomes`, `app_data` with `push_token` (APNs token) and `push_url` (the hub's push relay)). HA then creates `device_tracker.<phone>` and `notify.mobile_app_<phone>`, and posts notifications to `push_url`. Location arrives through the registration's webhook (`update_location`) |
| Push relay | hub service | `hub/push/`: receives HA's mobile_app notify posts at `push_url`, signs with the APNs key and sends to Apple (sandbox or production). Notification `data.actions` become iOS categories. On the dev hub it runs in log mode and writes each push to a persistent notification |
| `notify.homedt_everyone` | notify group | Every registered phone |

The app learns a refusal by listening for `homedt_garage_refused` events with its own `user_id` on the websocket (or by the cover not moving within 3 s).

## Rules

- Never commit the warehouse location, tokens, the Cloudflare token or any password. Use `secrets.yaml` (gitignored) and placeholders.
- Commit early on your branch. **Never push, never open a PR, never touch `main`. No `Co-Authored-By` or "Generated with" lines.**
- Evidence by script. If a step needs Aayush (a code, his phone, the warehouse), stop at that step, say exactly what's needed, and finish the rest.
- Keep the dev hub running for the other session.
