# twin

three.js 3D twin of the warehouse. Runs standalone in a browser (with a mock control panel) or inside the iOS app's `WKWebView`.

```bash
npm install
npm run dev              # browser at http://localhost:5173, mock panel bottom left
npm run build            # typecheck + single-file build to dist/index.html
npm run build:ios        # same, written into ios/HomeDT/Resources/twin/
npm run check:contracts  # validate contracts/*.json
```

- Geometry comes from `contracts/layout.json`; devices from `contracts/devices.json`.
- All app communication goes through `src/bridge.ts` (see `contracts/bridge-protocol.md`).
- Each device kind's look and behavior lives in `src/scene/devices.ts`.
- In the browser, tapping a device toggles it; in the app, a tap opens the native control card.
- Next: the twin-scene session replaces the blockout with a detailed Blender-built mesh scene; cars come from `twin/cars/` (twin-cars session).
