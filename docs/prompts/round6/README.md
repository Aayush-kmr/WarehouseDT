# Round 6: go live

Two sessions, both from `main`. This round is hands-on: Aayush does the physical steps (flashing the hub, signing in to each brand, the warehouse visit), and the sessions guide him one step at a time, check each step, and automate everything else. Work in this order: **at home first** (hub, cloud brands, Cloudflare, accounts, TestFlight), **then one warehouse visit** (Tapo, the zone, garage tests, pin placement).

| Session | Branch | Folder | Writes only to |
| --- | --- | --- | --- |
| hub-live | `hub/live` | `WarehouseDT-hub` | `hub/` |
| ios-live | `ios/live` | `WarehouseDT-ios` | `ios/` |

Plus one file each: `docs/reports/<session>.md`. Contract changes (the real device list) go under **Contract requests** in your report with the exact JSON.

## Rules

- **Guide, don't assume.** Before each physical step, tell Aayush exactly what to click or type and what he should see, then wait for him and check the result yourself (API call, screenshot, log). One step at a time.
- **Secrets never in git or chat logs:** HA tokens, passwords, the APNs key, the Cloudflare token and Access secrets, the warehouse coordinates. Use the Mac's Keychain and Home Assistant's `secrets.yaml` on the hub. Never print a secret.
- **The garage is real now.** Never open it from a script unless Aayush is at the warehouse and says go. Closing tests are fine only when he confirms nothing is under the door.
- Known issues are in `docs/STATUS.md` under Backlog (an occasional touch crash, perf below 60 in some cases). Don't fix them this round unless they block going live; note anything new.
- Commit on your branch. **Never push, never open a PR, never touch `main`. No `Co-Authored-By` or "Generated with" lines.**
- Keep the dev hub running for tests until the real hub is up; don't delete it.
