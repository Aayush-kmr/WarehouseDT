# hub

Home Assistant (HA) is the hub between the devices and the app. The app only talks to HA.

## Dev hub (no hardware needed)

Runs HA in Docker on the Mac with demo devices, so the app and twin can be built now.

```bash
cd hub/dev && docker compose up -d     # then open http://localhost:8123 and create the owner account
```

- iOS Simulator reaches it at `http://localhost:8123`; a physical iPhone needs the Mac's LAN IP.
- Demo entity IDs map to HomeDT devices in `contracts/devices.dev.json`. Check them against Settings > Entities on first run.
- If the demo devices don't appear, add **Demo** under Settings > Devices & services.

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
