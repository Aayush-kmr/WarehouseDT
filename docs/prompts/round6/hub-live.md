# hub-live (Round 6)

Branch `hub/live`, folder `WarehouseDT-hub`. Write only in `hub/` and `docs/reports/hub-live.md`.

Take Home Assistant from the dev hub to the real hub, with Aayush doing the hands-on parts. Follow `hub/README.md` "Real hub" (you wrote it in Round 4) and improve it as you go.

## Read first

`CLAUDE.md`, `docs/prompts/round6/README.md`, `hub/README.md`, `docs/reports/hub-safety.md`, `docs/design.md` section 10, `contracts/devices.json`.

## Before Aayush starts (on the Mac)

1. **Ask Aayush** what the hub will run on (Raspberry Pi model and RAM, or the spare computer's make and model) and what storage it has. Pick the install path (Home Assistant OS on the Pi with Raspberry Pi Imager, or HA OS generic x86-64 on the computer) and give him the exact download and flashing steps.
2. **`hub/real/deploy.sh`:** copies `hub/packages/` and the push relay add-on to the real hub over the Terminal & SSH add-on (SSH key in the Mac's Keychain or `~/.ssh`, never in git), then runs `check_config` and restarts. Idempotent, safe to rerun.
3. **`hub/real/inventory.sh`:** reads every entity from the real hub (token from Keychain `homedt-real-token`) and writes `hub/real/inventory.md`: integration, device, entity ID, state, key attributes. No secrets or coordinates in it.

## At home, with Aayush (one step at a time, check each)

4. Flash, first boot, onboarding: owner account `aayush` (or the username he picks) with two-factor, a second account for his friend (ask for the username) with two-factor, both administrators. No `homedt-test` on the real hub.
5. Network basics: a fixed address (DHCP reservation on his router), Home Assistant updated, backups on (and a first backup).
6. HACS, then the cloud brands: Aladdin Connect (built in), SmartThings (TV and soundbar), Kidde HomeSafe (HACS), and the Vine thermostat through Tuya if it pairs with Smart Life (if it doesn't, note it and leave the thermostat out for now). Verify each shows live states.
7. `deploy.sh`, then the package's `secrets.yaml` on the hub with a **placeholder** zone at his home for testing (the real warehouse coordinates come at the warehouse visit).
8. **Entity mapping:** run `inventory.sh`. Propose a mapping from the real entities to `contracts/devices.json`, show it to Aayush, then rename entities in Home Assistant to match the contract IDs where the device is the same. Devices he has that the contract lacks, and contract devices he doesn't have, go under Contract requests with the exact new `devices.json` (positions estimated; he'll place pins at the warehouse).
9. **Cloudflare:** a free Cloudflare account, his domain's DNS on Cloudflare (ask which domain; if none, stop and ask), the Cloudflared add-on with a tunnel to `https://home.<domain>`, `use_x_forwarded_for` and `trusted_proxies` on, an Access application with a service token for the app (the token goes to Keychain items for ios-live, never in git), and a check that no router port is open (check from outside with his phone on cellular).
10. **APNs:** once Aayush has the paid Apple account, he creates the APNs key in the developer portal; install it in the push relay add-on on the hub only; switch the relay to APNs mode (sandbox for development builds, production for TestFlight).
11. Run `verify.sh` against the real hub in a read-only mode (add `--readonly`: existence and attributes only, no service calls except a light toggle Aayush approves).

## At the warehouse visit (checklist for Aayush, with you on call)

12. Write the checklist into `hub/README.md`: plug in and join the warehouse network; add the Tapo devices (TP-Link integration); rerun `inventory.sh` and finish the mapping; set the real zone (stand at the garage door, read the phone's coordinates, set `zone.warehouse` center and 150 m radius in `secrets.yaml`); test the garage near-only open, refusal from outside the zone, remote open, Keep open, auto-close, and both watchdog alerts, each only when Aayush says go and confirms the door area is clear.

## Done when

- [ ] The real hub runs Home Assistant OS, updated, with backups, two accounts with two-factor.
- [ ] Every brand that can connect from home shows live states; Vine status recorded.
- [ ] Entities renamed to the contract IDs; Contract requests list the real device list.
- [ ] `https://home.<domain>` works from cellular only with the Access service token; no open ports.
- [ ] Push relay installed (APNs mode once the key exists).
- [ ] `verify.sh --readonly` passes against the real hub.
- [ ] The warehouse checklist is in `hub/README.md`.
- [ ] `docs/reports/hub-live.md` written (no secrets, no coordinates).

Then stop and report. Commit on your branch only; never push; no AI attribution lines.
