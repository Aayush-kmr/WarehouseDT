# WarehouseDT

**HomeDT**: one iPhone app to control the warehouse (Tapo lights, cameras and sensors, Kidde CO and air monitor, Vine thermostat, Samsung TV and soundbar, Aladdin Connect garage) with a live 3D model of the space.

```
Devices ──> Home Assistant hub (warehouse) ──> Nabu Casa / Cloudflare ──> HomeDT iPhone app
                                                                           ├─ SwiftUI controls
                                                                           └─ 3D twin (three.js in WKWebView)
```

| Folder | Contents |
| --- | --- |
| [`hub/`](hub/README.md) | Dev hub with demo devices, real hub setup, HA package (alerts, helpers) |
| [`twin/`](twin/README.md) | 3D twin: warehouse blockout, live device visuals, bridge to the app |
| [`ios/`](ios/README.md) | SwiftUI app: login, live state, tabs, device controls, twin host |
| [`contracts/`](contracts) | Layout, device map and bridge protocol shared by twin and app |
| [`docs/`](docs) | How to run parallel sessions, status board, decision log |

Start here: [`docs/SESSIONS.md`](docs/SESSIONS.md). Full plan: the HomeDT plan doc in the Claude project.
